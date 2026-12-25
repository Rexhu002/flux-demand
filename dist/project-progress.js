'use strict';

// One row per visible project. Derive the next item from saved facts and dates,
// without creating a parallel task store or consulting the private assistant.
const projectProgress=(()=>{
  const active=row=>!row.archived&&row.state!=='已结束';
  const join=list=>list.filter(Boolean).join(' · ');
  const earliest=(a,b)=>(a.date||'9999').localeCompare(b.date||'9999');
  const privateRow=row=>row.visibility==='private';
  function tasks(row,notes,refs){
    if(!active(row)||privateRow(row))return [];
    const reviews=refs.filter(r=>r.action&&referenceState(r)!=='done').map(r=>({
      date:r.review,text:r.action,label:'实验复查',owner:assignmentDisplay(r.owner),ref:r
    }));
    const feedback=notes.filter(f=>f.demandId===row.id&&f.status!=='已处理').map(f=>({
      date:f.dueDate,text:f.text,label:'会议反馈',owner:f.owner,feedback:f
    }));
    return [...reviews,...feedback].sort(earliest);
  }
  function checkpoint(row,today,agenda){
    if(!active(row))return null;
    if(agenda){
      const late=agenda.triggers.includes('late')?row.planEnd:agenda.triggers.includes('collect')?row.expEnd:'';
      const todayOnly=agenda.triggers.some(k=>!['paused','queue','late','collect'].includes(k));
      const notes=agenda.notes.map(note=>late&&note.startsWith(late.slice(5)+' ')?note.slice(6):note);
      return {label:'排期',text:notes.join(' · '),date:late||(todayOnly?today:'')};
    }
    const dates=[
      ...(!['实验中','暂停'].includes(row.state)?[[row.planStart,'计划开始研发'],[row.planEnd,'计划结束研发']]:[]),
      [row.sidStart,'SID 切换'],[row.launchDate,'实验上线'],[row.expStart,'实验观察开始'],
      ...(!row.collected?[[row.expEnd,'实验观察结束']]:[])
    ].filter(([date])=>date>today).sort(([a],[b])=>a.localeCompare(b));
    if(dates.length)return {label:'排期',date:dates[0][0],text:dates[0][1]};
    return null;
  }
  function entry(row,today,notes,agenda){
    const refs=privateRow(row)?[]:demandReferences(row);
    const recorded=tasks(row,notes,refs),plan=checkpoint(row,today,agenda);
    const next=recorded[0];
    // Due dates come before future notes. On the same day favor the recorded
    // action over an inferred schedule check. Keep the other items accessible.
    const lead=!next||plan?.date&&earliest(plan,next)<0?plan:next;
    const completed=privateRow(row)?[]:notes.filter(f=>f.demandId===row.id&&f.sourceMemory&&f.status==='已处理');
    return {row,refs,recorded,plan,lead,completed,due:Boolean(lead?.date&&lead.date<=today)};
  }
  function list(records,feedback,today){
    const current=records.filter(active);
    const agenda=new Map(homeAgenda(current,today).map(a=>[a.row.id,a]));
    const notes=new Map();
    for(const f of feedback){
      if(!notes.has(f.demandId))notes.set(f.demandId,[]);
      notes.get(f.demandId).push(f);
    }
    return current.map(row=>entry(row,today,notes.get(row.id)||[],agenda.get(row.id)))
      .sort((a,b)=>Number(b.due)-Number(a.due)||Number(!a.lead)-Number(!b.lead)||
        (a.lead&&b.lead?earliest(a.lead,b.lead):0)||byPoolRank(a.row,b.row));
  }
  function one(row){
    const today=reportToday();
    return entry(row,today,feedbackRecords(),homeAgenda([row],today)[0]);
  }
  function timing(item,today){
    if(!item.date)return '';
    const prefix=item.date<today?'已逾期 · ':item.date===today?'今天 · ':'';
    return prefix+item.date;
  }
  const title=item=>join([item.label,item.owner,item.text]);
  function focus(item,today){
    if(!item)return '';
    const stamp=timing(item,today);
    return (stamp?'<span class="pp-when'+(item.date<=today?' due':'')+'">'+esc(stamp)+'</span>':'')+
      '<span class="pp-text">'+esc(title(item))+'</span>';
  }
  function progressInfo(row){
    const decision=row.experimentDecisions?.at(-1);
    if(decision)return join(['已登记决策',decision.outcome]);
    if(row.collected)return '已回收 · '+row.collected;
    if(row.state==='实验中'){
      if(row.expStart||row.sidStart)return join([row.expStart?'观察起点 '+row.expStart:'切换日 '+row.sidStart,
        !row.expEnd&&'未设观察结束日']);
      return '未登记实验日期';
    }
    return '暂无后续安排';
  }
  function card({row,lead,recorded},today){
    const prd=safeHttpUrl(row.prdUrl);
    const meta=join(['AD-'+row.id,demandOwnerText(row),hasLinkedExperiment(row)&&'第 '+runNumber(row)+' 段',privateRow(row)&&'仅自己可见']);
    return '<li><button type="button" data-id="'+row.id+'" class="pp-name"><strong>'+esc(row.title)+'</strong><small>'+esc(meta)+'</small></button>'+
      '<span>'+pill(row.state,states,stateColors)+'</span>'+
      '<div class="pp-step">'+(lead?focus(lead,today):'<span class="pp-quiet">'+esc(progressInfo(row))+'</span>')+(recorded.length>1?'<small>共 '+recorded.length+' 项跟进</small>':'')+'</div>'+
      '<div class="pp-actions">'+(globalThis.ProjectInbox?.launch(row,true)||'')+(prd?'<a class="scene-link" target="_blank" rel="noopener noreferrer" title="仅打开链接，未读取正文" href="'+esc(prd)+'">PRD ↗</a>':'')+
      (hasLinkedExperiment(row)?'<button class="scene-link" type="button" data-experiment-link="'+row.id+'">看实验</button>':'')+
      '<button class="scene-link" type="button" data-id="'+row.id+'">详情</button></div></li>';
  }
  let returning;
  function show(back){
    if(workspaceState?.access?.restricted||workspaceState?.projection==='home'||view.nav!=='首页')return;
    const today=reportToday(),items=list(rows,feedbackRecords(),today);
    const due=items.filter(i=>i.due).length,withTask=items.filter(i=>i.recorded.length).length;
    const saved=back&&returning?.company===companyId?returning:null;
    openDialog(dhead('项目进展')+'<div class="dbody pp-list">'+
      '<div class="pp-filter"><input type="search" placeholder="搜索需求、负责人或跟进" aria-label="搜索在办项目">'+
      '<select aria-label="筛选在办项目"><option value="all">全部在办 '+items.length+'</option><option value="due">今日及逾期 '+due+'</option>'+
      '<option value="actions">有待办记录 '+withTask+'</option></select></div>'+
      '<p class="pp-quiet">每个需求显示最近一项安排，含暂停项目。打开详情可查看全部跟进与引用。</p>'+
      '<ol></ol><button type="button" class="outline" data-pp-more>显示更多</button></div>');
    const root=dialog.querySelector('.pp-list'),search=root.querySelector('input'),filter=root.querySelector('select');
    const results=root.querySelector('ol'),more=root.querySelector('[data-pp-more]');
    let limit=saved?.limit||40;
    function paint(){
      const q=search.value.trim().toLowerCase();
      const matches=items.filter(({row,recorded,plan,due})=>{
        if(filter.value==='due'&&!due||filter.value==='actions'&&!recorded.length)return false;
        return !q||[row.title,'AD-'+row.id,row.state,demandOwnerText(row),plan?.text,...recorded.map(title)].some(s=>s?.toLowerCase().includes(q));
      });
      more.hidden=matches.length<=limit;
      results.innerHTML=matches.slice(0,limit).map(item=>card(item,today)).join('')||
        '<li class="pp-quiet">'+(items.length?'没有匹配的项目。':'当前没有在办需求。')+'</li>';
    }
    filter.value=saved?.filter||'all';search.value=saved?.search||'';
    search.oninput=filter.onchange=()=>{limit=40;paint();};
    more.onclick=()=>{limit+=40;paint();};
    results.onclick=e=>{
      const button=e.target.closest('[data-id]');
      if(button)returning={company:companyId,id:Number(button.dataset.id),search:search.value,filter:filter.value,scroll:root.scrollTop,limit};
    };
    if(!saved)dialog.addEventListener('close',()=>{returning=null;},{once:true});
    paint();
    if(saved){
      root.scrollTop=saved.scroll;
      (results.querySelector('[data-id="'+saved.id+'"]')||search).focus({preventScroll:true});
    }
  }
  function follow(item,row){
    if(item.ref&&canRecordExperiment(row))return '<button class="scene-link" type="button" data-edit-reference="'+esc(item.ref.id)+'" data-row="'+row.id+'" data-intent="follow">更新跟进</button>';
    if(item.feedback)return '<button class="scene-link" type="button" data-feedback-id="'+esc(item.feedback.id)+'" data-feedback-return="'+row.id+'">'+(typeof view!=='undefined'&&view.nav==='项目空间'?'更新跟进':'查看反馈')+'</button>';
    return '';
  }
  function evidence(row,refs,extra){
    const history=allSegments(row).filter(s=>s.conclusion||s.experimentDecisions?.length);
    if(!history.length&&!refs.length)return '';
    const decisions=history.map(s=>'<section><strong>第 '+s.number+' 段 · 人工记录</strong>'+
      (s.experimentDecisions||[]).map(d=>'<p>'+esc(join([activityDayFormat.format(new Date(d.at)),d.outcome,d.reason]))+'</p>').join('')+
      (s.conclusion?'<p>'+esc(s.conclusion)+'</p>':'')+'</section>').join('');
    const citations=refs.filter(ref=>ref.lines?.length);
    const quotes=[...refs].sort((a,b)=>b.at.localeCompare(a.at)).map(ref=>{
      const anchor=extra?' data-v-review="'+esc(ref.id)+'"':'';
      if(!ref.lines?.length){
        return '<section'+anchor+'><strong>'+esc(join([ref.date,'第 '+ref.segment+' 段','独立跟进']))+'</strong>'+
          '<p>'+esc(join([referenceStatusNames[referenceState(ref)],ref.action,ref.result]))+'</p></section>';
      }
      const links='<a class="scene-link" data-open-reference href="'+esc(referenceLink(row,ref))+'">核对第 '+ref.segment+' 段</a>'+
        (active(row)&&canRecordExperiment(row)?'<button type="button" class="scene-link" data-edit-reference="'+esc(ref.id)+'" data-row="'+row.id+'" data-intent="follow">'+(ref.action?'更新跟进':'补充跟进')+'</button>':'');
      const brief=referenceBrief(ref,links);
      return extra?'<div'+anchor+'>'+brief+extra(ref)+'</div>':brief;
    }).join('');
    const caption=citations.length?'结论与引用 · '+citations.length+' 条引用':'结论与跟进记录';
    return '<details class="pp-evidence"><summary>'+caption+'</summary>'+decisions+
      (citations.length?'<p class="pp-quiet">引用保留当时的快照，打开对应分段可核对最新数据。</p>':'')+quotes+'</details>';
  }
  function detail(row){
    const {lead,plan,recorded,refs}=one(row);
    const all=[...new Set([lead,...recorded,plan].filter(Boolean))];
    const item=t=>'<div class="pp-line"><div>'+focus(t,reportToday())+'</div>'+follow(t,row)+'</div>';
    const facts=evidence(row,refs);
    const back=returning?.company===companyId&&returning.id===row.id;
    const copy=canCopy(row);
    if(!all.length&&!facts&&!copy&&!back)return '';
    return '<section class="pp-summary"><header>'+(back?'<button type="button" class="scene-link" data-project-return>‹ 项目进展</button>':'')+
      '<h3>'+(all.length?'下一步':'项目记录')+'</h3>'+(copy?'<button type="button" class="scene-link" data-copy-project="'+row.id+'">复制项目摘要</button>':'')+'</header>'+
      (lead?item(lead):'')+(all.length>1?'<details><summary>其余 '+(all.length-1)+' 项安排</summary>'+all.slice(1).map(item).join('')+'</details>':'')+facts+'</section>';
  }
  function canCopy(row){
    return !privateRow(row)&&!workspaceState?.access?.restricted&&!workspaceState?.access?.publicReadOnly;
  }
  function copyText(row){
    if(!canCopy(row))return '';
    const {refs,recorded,plan}=one(row),stage=activeSegment(row);
    const ref=[...refs].sort((a,b)=>b.date.localeCompare(a.date)||b.at.localeCompare(a.at)).find(r=>r.lines?.length);
    const decision=stage.experimentDecisions?.at(-1);
    return [join(['AD-'+row.id,row.title,row.state,demandOwnerText(row)]),
      row.demandSummary&&'需求概述　'+row.demandSummary,
      row.metric&&'已填目标　'+row.metric,
      hasLinkedExperiment(row)&&join(['当前实验第 '+stage.number+' 段',demandProfile(row).metricLabel,demandPlacementLabel(row)]),
      plan&&join(['排期',plan.date,plan.text]),
      ...recorded.map(item=>join(['待跟进',item.date,title(item)])),
      decision&&join(['已登记决策',activityDayFormat.format(new Date(decision.at)),decision.outcome,decision.reason]),
      stage.conclusion&&'已填结论　'+stage.conclusion,
      ref&&'最近引用快照　'+referenceText(ref),
      ref&&'核对原引用　'+reportShareLink(referenceLink(row,ref)),
      safeHttpUrl(row.prdUrl)&&'PRD 链接（未读取正文）　'+safeHttpUrl(row.prdUrl)
    ].filter(Boolean).join('\n');
  }
  document.addEventListener('click',async e=>{
    const button=e.target.closest('[data-project-progress],[data-project-return],[data-copy-project]');
    if(!button||workspaceState?.access?.restricted)return;
    if(!button.hasAttribute('data-copy-project'))return show(button.hasAttribute('data-project-return'));
    const row=rows.find(r=>r.id===Number(button.dataset.copyProject));
    if(!row||!canCopy(row))return;
    const notes=button.closest('#project-space')&&globalThis.MemoryPanel?.sharedSummary(row);
    if(await copyReportText(copyText(row)+(notes?'\n\n近期项目手记（按记录来源和版本列出）\n'+notes:'')))toast('已复制项目摘要');
  });
  return {active,list,detail,copyText,one,canCopy,evidence,follow};
})();
