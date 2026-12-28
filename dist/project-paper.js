'use strict';
// A local question about the open reader is different from a question about
// project status. Pin it to the saved edition on screen, never to the first
// item we happen to find in the project's document list.
globalThis.ProjectPaper=(()=>{
  const names={decision:'决定',hypothesis:'待验证',blocker:'阻塞',follow:'待办',progress:'进展'};
  const mark=d=>ProjectDocs.mark([d.id,d.version,d.title,d.body,d.kind,d.assistant]);
  function question(text){
    const q=String(text||'').replace(/\s+/g,'').replace(/[？?。！!]+$/,'');
    if(!/^(?:请问|请|帮我)?(?:找出|看看|查看|梳理|列出|总结|查一下|核对|整理)?(?:这[篇份个张条]|本篇|当前(?:这[篇份个])?|正在[读看]的?)(?:文档|方案|会议纪要|纪要|笔记|报告|分析稿)|^(?:请|帮我)?(?:看看|核对|查看|提取)?(?:本文|这份材料|本次纪要)/.test(q))return '';
    if(q.length>76||/修改|状态改|调流量|改为|切换到|换成|另存|归档|转为|发给|写一|起草/.test(q))return '';
    if(/引用|依据|来源|过期|更新了|原文在哪/.test(q))return 'sources';
    if(/待办|下一步|行动项|跟进|后续|要做|未处理|已处理|没处理|要处理/.test(q))return 'follow';
    if(/决定|决议|拍板/.test(q))return 'decision';
    if(/待验证|假设|猜想/.test(q))return 'hypothesis';
    if(/卡点|阻塞|卡在/.test(q))return 'blocker';
    if(/进展|进度/.test(q))return 'progress';
    if(/要点|重点|主要|总结|概括|讲了什么|写了什么|说了什么|内容|大纲|提纲|摘要/.test(q))return 'summary';
    return '';
  }
  const eligible=row=>!!row&&row.visibility!=='private'&&!row.archived&&!workspaceState.access?.restricted;
  const visible=row=>eligible(row)?reading(row):undefined;
  // Navigation within the reader is also available on personal documents.
  // Project questions and model context continue to require a shared project.
  function reading(row){
    if(!row||workspaceState.access?.restricted)return;
    const route=ProjectSpace.route(location.hash);
    if(route?.[1]!==String(row.id)||route[2]!=='docs')return;
    const target=document.querySelector('[data-paper] > [data-vw-reading]')?.dataset;
    if(!target||target.vwProject!==String(row.id)||route[3]&&route[3]!==target.vwReading)return;
    const d=ProjectWriter.docs(row).find(doc=>doc.id===target.vwReading&&!doc.archived);
    if(d&&mark(d)===target.vwMark&&(!route[4]||+route[4]===d.version))return d;
  }
  function workOf(row){
    return feedbackRecords().filter(f=>f.demandId===row.id);
  }
  function current(row,ref){
    if(!eligible(row)||!ref)return false;
    if(ref.workMark&&FlowMemory.workMark(workOf(row))!==ref.workMark)return false;
    const d=ProjectWriter.docs(row).find(doc=>doc.id===ref.id&&!doc.archived);
    return !!d&&row.id===ref.project&&ref.version===d.version&&ref.mark===mark(d);
  }
  const ref=(row,d)=>({project:row.id,id:d.id,version:d.version,mark:mark(d)});
  const citation=(d,line)=>({type:'docs',id:d.id,version:d.version,...(line?{line}:{})});
  function links(row,d){
    const found=new Map();
    let other=false;
    for(const [i,raw] of d.body.split(/\r?\n/).entries()){
      for(const path of ProjectDocs.localLinks(raw)){
        const link=ProjectCitations.reference(row.id,ProjectSpace.route(path));
        if(!link){other=true;continue;}
        const label=JSON.stringify([link.type,link.id,link.version]);
        if(!found.has(label))found.set(label,{...link,line:i+1});
      }
    }
    return {list:[...found.values()],other};
  }
  function references(d,docs,entries,data,keys){
    const records=[];
    let issues=0;
    for(const link of entries){
      if(link.type!=='docs'&&!keys.has(link.type+'/'+link.id))continue;
      const type={memory:'手记',docs:'项目文档',follow:'跟进'}[link.type];
      const list={memory:data.items,docs,follow:data.feedback}[link.type];
      const head=list.find(i=>i.id===link.id);
      const note=ProjectCitations.describe(link,head);
      if(note&&!note.live)issues++;
      records.push({group:'document',title:type+(link.version?' v'+link.version:'')+(link.line?' · 第 '+link.line+' 行':''),
        text:note?.text||'与当前版本一致',source:citation(d,link.line),changed:!!note&&!note.live});
    }
    records.sort((a,b)=>Number(b.changed)-Number(a.changed));
    return {records,issues};
  }
  const clip=t=>t.length>180?t.slice(0,179)+'…':t;
  function outline(d){
    const result=[];
    let fence='';
    for(const [i,raw] of d.body.split(/\r?\n/).entries()){
      const s=raw.trim(),delimiter=/^(\x60{3,}|~{3,})/.exec(s)?.[1];
      if(delimiter){
        if(!fence)fence=delimiter;
        else if(s.startsWith(fence)&&!s.slice(delimiter.length).trim())fence='';
        continue;
      }
      const title=!fence&&!/^(?: {4}|\t)/.test(raw)&&/^#{1,6}\s+(.+)$/.exec(s);
      if(title)result.push({group:'document',title:'标题 · 第 '+(i+1)+' 行',text:clip(title[1]),source:citation(d,i+1)});
    }
    return result;
  }
  const filters={all:'全部待办',open:'尚未处理',missing:'未关联跟进',done:'已处理'};
  const size=6;
  function filterFor(text){
    if(/未关联|没(?:有)?关联|还没建|未建档|未登记|漏掉|没有登记/.test(text))return 'missing';
    if(/未处理|没(?:有)?处理|没(?:有)?完成|未完成|还没做/.test(text))return 'open';
    return /已处理|已经处理|已完成|已经完成/.test(text)?'done':'all';
  }
  function move(text,paper){
    if(!paper)return;
    const q=text.trim().replace(/\s+/g,'').replace(/[？?。！!]+$/,'');
    if(paper.mode==='follow'&&paper.counts&&/^(?:只看|看看|查一下|切到)(?:全部待办|全部|未关联跟进|没关联的|未登记的|尚未处理|已处理|未处理|没处理)(?:的|事项|待办)?$/.test(q))
      return {filter:filterFor(q),index:0};
    if(/^(?:还有呢|下一页|再看几条|更多待办|接着看|往后翻)$/.test(q)&&paper.total>size*(paper.index+1))
      return {filter:paper.filter,index:paper.index+1};
    if(/^(?:上一页|返回上页)$/.test(q)&&paper.index>0)return {filter:paper.filter,index:paper.index-1};
  }
  function page(result,filter='all',index=0){
    const p=result.paper;
    const full=result.lines;
    const note=[];
    if(p.mode==='follow'&&p.workMark&&full.length){
      const counts={all:full.length,open:0,missing:0,done:0};
      for(const r of full){
        if(r.done)counts.done++;else counts.open++;
        if(!r.task)counts.missing++;
      }
      p.counts=counts;
      if(!Object.hasOwn(filters,filter))filter='all';
      if(filter!=='all'){
        result.lines=full.filter(r=>filter==='open'?!r.done:filter==='missing'?!r.task:r.done);
        note.push(filters[filter]+' '+result.lines.length+' 条。'+(filter==='open'?'含未关联跟进的事项。':''));
      }
    }else filter='all';
    p.total=result.lines.length;
    p.filter=filter;
    p.index=Number.isSafeInteger(index)&&index>0&&index*size<p.total?index:0;
    p.pages=Math.ceil(p.total/size);
    if(p.total>size){
      const start=p.index*size,end=Math.min(start+size,p.total);
      note.push('共 '+p.total+' 条，本页第 '+(start+1)+(end>start+1?'–'+end:'')+' 条。');
      result.lines=result.lines.slice(start,end);
    }
    result.notice=note.join('')+result.notice;
    return result;
  }
  function read(row,d,mode,docs,linked,data,batch,candidates){
    const list=linked.list;
    const generated=ProjectDocs.generated(d),cited=linked.other||list.length>0;
    // Derivative prose could restate a withdrawn decision. In these documents
    // show provenance and changed links, never regenerate the statement.
    const reviewOnly=mode==='sources'||!!generated||cited;
    const paper={...ref(row,d),reviewOnly,mode};
    const result={paper,title:d.title+' · v'+d.version,lines:[]};
    const notes=[];
    if(reviewOnly){
      if(generated)notes.push(generated==='company'?'公司 AI 生成，内容尚需核实。':'助理整理，请核对原始依据。');
      if(cited&&mode!=='sources')notes.push('本文引用了其他记录，仅核对出处，避免复述已变化的内容。');
      const {records,issues}=references(d,docs,list,data,batch.keys);
      if(records.length)notes.push('核对 '+records.length+' 条引用，'+issues+' 条需回看。');
      if(!list.length&&!linked.other)notes.push('没有带版本的项目内引用。');
      if(linked.other||batch.skipped)notes.push('部分链接未核对，请查看原文。');
      if(!records.length)records.push({title:d.kind,text:'查看已保存的原文',source:citation(d)});
      result.lines=records;
      if(records.length>6&&issues)notes.push('需回看的引用排在前面。');
      notes.push('未读取外链正文。');
    }else{
      const items=(candidates||FlowExtract.items(d)).filter(r=>mode==='summary'||r.intent===mode);
      let lines=items.map(i=>({group:'document',title:names[i.intent]+' · 第 '+i.line+' 行',text:clip(i.text),source:citation(d,i.line)}));
      if(!lines.length&&mode==='summary')lines=outline(d);
      if(!lines.length)notes.push(mode==='summary'?'未找到明确标注的要点或标题，请查看原文。':'这版文档未找到明确的'+names[mode]+'。');
      result.lines=lines;
      notes.push('按保存原文摘录。项目状态和跟进以工作台登记为准。');
    }
    result.notice=notes.join(' ');
    return result;
  }
  function attachWork(result,row,d,work,version,create,candidates){
    if(result.paper.reviewOnly)return result;
    const clips=(candidates||FlowExtract.items(d)).filter(c=>c.intent==='follow');
    if(!clips.length)return result;
    const lookup=FlowExtract.taskIndex(row,d,work);
    const pending=new Map(clips.map(c=>[c.line,c]));
    const checks=result.lines.filter(line=>pending.has(line.source.line));
    if(!checks.length)return result;
    if(!version){
      result.notice+=' 暂时无法核对已关联的跟进。';
      return result;
    }
    if(FlowMemory.workMark(work)!==version)throw changed();
    result.paper.workMark=version;
    for(const line of checks){
      const clip=pending.get(line.source.line);
      const tasks=lookup(clip);
      if(!tasks.length){
        line.title+=' · 未关联跟进';
        if(create)line.source.offer=true;
        continue;
      }
      line.done=tasks.every(t=>t.status==='已处理');
      if(tasks.length===1){
        const t=tasks[0];
        line.title+=' · '+t.status;
        line.task={type:'follow',task:'feedback',id:t.id,status:t.status};
        if(t.sourceDoc.version!==d.version)line.title+='（源自 v'+t.sourceDoc.version+'）';
      }else{
        const done=tasks.filter(t=>t.status==='已处理').length;
        line.title+=' · 已处理 '+done+'/'+tasks.length;
        line.task={type:'follow'};
      }
    }
    return result;
  }
  const changed=()=>Object.assign(Error('文档、跟进或可见范围有变化，请重新打开原文。'),{staleWorkspace:true});
  function writable(row){
    return eligible(row)&&row.state!=='已结束'&&!workspaceState.access?.publicReadOnly;
  }
  async function prepare(row,reply,line,active){
    const paper=reply?.paper;
    if(!writable(row)||paper?.reviewOnly||!paper?.workMark||!current(row,paper))throw changed();
    if(!await ProjectContext.verifyPaper(row,reply,active)||!active())return;
    const d=ProjectWriter.docs(row).find(doc=>doc.id===paper.id);
    const item=d&&FlowExtract.items(d).find(i=>i.intent==='follow'&&i.line===line);
    if(!writable(row)||!current(row,paper)||!item||FlowExtract.taskIndex(row,d,workOf(row))(item).length||
       !reply.lines.some(r=>r.source.line===line&&r.source.offer))throw changed();
    return {d,item};
  }
  async function answer(row,mode,prior,{filter='all',index=0,continuing=false}={}){
    const d=visible(row);
    if(!d&&prior)throw changed();
    if(!d||prior&&(prior.id!==d.id||prior.project!==row.id))
      return {title:'请先打开要查看的文档',lines:[],notice:'在项目文档里打开已保存的当前版本，再问本文的要点、待办或依据。草稿和归档文档不参与查阅。'};
    const store=FlowMemoryStore.open(row),paper=ref(row,d);
    if(continuing&&(!prior||!current(row,prior)))throw changed();
    if(!store.current()||!store.expected)throw changed();
    const linked=links(row,d),batch=ProjectCitations.batch(linked.list);
    const candidates=mode==='sources'||linked.list.length||linked.other||ProjectDocs.generated(d)?[]:FlowExtract.items(d);
    const work=(mode==='follow'||mode==='summary')&&candidates.some(c=>c.intent==='follow');
    let data;
    try{data=await store.load({...batch.params,shared:1,...(work?{work:1}:{})});}
    catch(error){
      if([401,403,404].includes(error.status))throw changed();
      throw Error('暂时无法核对文档版本，请稍后重试。');
    }
    const now=visible(row);
    if(!store.current()||data.version!==store.expected||data.personal!==false||data.archived!==false||
       !Array.isArray(data.items)||!Array.isArray(data.feedback)||!now||paper.mark!==mark(now))throw changed();
    const result=read(row,d,mode,ProjectWriter.docs(row),linked,data,batch,candidates);
    if(mode==='sources'&&!demoMode&&d.body?.includes('数据版本')){
      try{
        const mod=await import('/api/workspace-client.mjs');
        if(typeof mod?.workspaceClient==='function'){
          const ws=mod.workspaceClient({company:typeof companyId==='string'?companyId:'default'});
          const check=await ws.checkPrdAnalyses({projectId:row.id});
          const items=(check?.items||[]).filter(entry=>entry.id===d.id);
          if(items.length){
            const changedItems=items.filter(entry=>entry.state==='changed');
            result.notice=result.notice.replace('没有带版本的项目内引用。','').trim();
            if(changedItems.length){
              result.notice=(result.notice?result.notice+' ':'')+'检测到 '+changedItems.length+' 处实验引用已随数据订正变化，请在文档顶部点击「核对实验引用」查看前后对照并确认更新。';
              result.lines=changedItems.map(i=>({title:'实验引用已变化 · 第 '+i.line+' 行',text:i.message||'原口径实验数据已订正，请核对前后差异后确认更新。',source:citation(d,i.line)}));
            }else{
              result.notice=(result.notice?result.notice+' ':'')+'已核对 '+items.length+' 处实验引用，当前结果与方案一致。';
            }
          }
        }
      }catch{}
    }
    if(work)attachWork(result,row,d,workOf(row),data.workMark,writable(row),candidates);
    // Recreate the projection on each page. Keep only the current six
    // items and a fingerprint, never cache an unbounded answer in chat.
    result.paper.listMark=ProjectDocs.mark([result.paper.mark,result.paper.workMark,result.lines]);
    if(continuing&&prior.listMark!==result.paper.listMark)throw changed();
    return page(result,filter,index);
  }
  function focus(row,source){
    const d=reading(row);
    if(!d||d.id!==source.id||source.version!==d.version||source.mark&&source.mark!==mark(d))return false;
    const where=Number.isSafeInteger(source.line)?'[data-vw-line="'+source.line+'"]':source.heading?'h1':'';
    const target=where&&document.querySelector('[data-vw-reading] '+where);
    if(!target)return false;
    target.tabIndex=-1;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
    return true;
  }
  return {question,mark,visible,current,ref,links,read,answer,focus,attachWork,prepare,filters,filterFor,move,page};
})();
