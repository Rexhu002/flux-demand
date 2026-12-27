'use strict';
globalThis.FlowProjectChat=(()=>{
  const visible=rows=>rows.filter(r=>!r.archived&&r.visibility!=='private');
  const arms=row=>row.experimentArms||[];
  const segment=row=>(row.segmentHistory?.length||0)+1;
  const title=row=>'AD-'+row.id+' · '+row.title;
  function experimentWindow(row){
    const first=FlowSegmentModel.ordinaryFirst(row);
    const lines=[['第 '+segment(row)+' 段',row.sidStart&&row.sidStart+' 切换',row.launchDate&&row.launchDate+' 上线',
      first&&'普通实验统计起点 '+first,row.expEnd&&'计划观察至 '+row.expEnd].filter(Boolean).join(' · ')];
    if(row.expStartMode==='inherit'&&first)lines.push('沿用上一段起点，按本段 SID 重新统计，切换日除外。');
    return lines.join('\n');
  }
  function facts(row,{level=null}={}){
    const groups=arms(row).map(a=>level===null?
      a.name+' · SID '+a.sid+' · '+(Number.isFinite(a.share)?Number(a.share.toFixed(2))+'%':'计划流量未填'):
      [a.role==='control'?'对照':a.role==='treatment'?'实验':'',a.name,
        !level&&a.sid?'SID '+a.sid:'',Number.isFinite(a.share)?'计划流量 '+Number(a.share.toFixed(2))+'%':'计划流量未填'].filter(Boolean).join(' · '));
    const lines=[title(row)+' · '+row.state];
    if(row.planStart||row.planEnd)lines.push('研发排期 '+(row.planStart||'未定')+' 至 '+(row.planEnd||'未定'));
    if(groups.length||row.sidStart||row.expStart){
      lines.push(experimentWindow(row),...(level<2?groups:[]));
    }
    const placements=row.trackingPlacements??row.placements;
    if(placements?.length&&level<3)lines.push('版位 '+placements.join('、'));
    return lines.join('\n');
  }
  function address(text,rows,selected,shortcut=false){
    const ids=[...text.matchAll(/\bAD-(\d+)/ig)].map(m=>m[1]);
    const matches=shortcut?[]:rows.filter(r=>[r.title,r.title.split(' · ')[0]].some(t=>t.length>=2&&text.includes(t)));
    const explicit=ids[0]||String(matches[0]?.id||'');
    const row=rows.find(r=>String(r.id)===(explicit||selected));
    if(new Set([...ids,...matches.map(r=>String(r.id))]).size>1||explicit&&!row)
      return {ambiguous:true};
    return {row,explicit};
  }
  function resolve(text,rows,selected,today,shortcut=false){
    text=text.trim();rows=visible(rows);
    const {row,explicit,ambiguous}=address(text,rows,selected,shortcut);
    if(ambiguous)return {reply:'请一次指定一条可见的共享需求。可以用上方的需求选择器。'};
    let command=text.replace(/^(?:请|帮我|麻烦|把|将|给|\s)+/,'').replace(/^AD-\d+\s*/i,'');
    if(row)for(const name of [row.title,row.title.split(' · ')[0]])if(command.startsWith(name))command=command.slice(name.length).trim();
    command=command.replace(/^(?:的|把|将|需求的|这个需求的|当前需求的|\s)+/,'');
    if(row&&/^(?:切换|调|修改|改)(?:到|成|为|至)/.test(command))command=command.replace(/^(?:切换|调|修改|改)(?:到|成|为|至)/,'状态改为');
    // Expand an explicit "today" using the currently selected stage only.
    if(row&&/^今天\s*/.test(command))command=command.replace(/^今天\s*/,'第'+segment(row)+'段 '+today+' ');
    const intent=row&&FlowProjectIntent(command,{demandId:String(row.id),occurredAt:today+'T12:00:00+08:00'});
    if(intent)return {row,intent};
    if(/待确认|如流|未处理/.test(text))return {row,inbox:true};
    // Text editing is an ordinary question. A mixed or incomplete change
    // request must still stay local, even with an editorial suffix.
    const writing=/^(?:(?!改为|改成|调整为|[=＝]).)*(?:改成|改为|调整为)(?:一句话|一段话|一段摘要|摘要|要点|清单|汇报提纲|周报|日报|日会稿)[。！!？?]*$/.test(text)&&
      !/(?:状态|流量|分组|排期|SID)\s*(?:改|调整)|切换到|调整到|改到/i.test(text);
    if(!writing&&/改为|调整为|改成|切换到|切到|[=＝]|改到|调整到|(?:修改|改下|改一下|更新|变更|调整).*(?:状态|SID|流量|排期)/i.test(text))
      return {row,unresolved:true,reply:row?'还没有生成建议。试试「状态改为暂停」，或点下方的变更模板，填好组名、日期和新值后发送。':'请先在上方选择需求，或加上 AD 编号。我不会猜测要改哪一条。'};
    if(row){
      let reply=facts(row);
      if(/进度|进展|最近|下一步|跟进|现状|怎么样|到哪/.test(text)){
        const last=row.logs?.at(-1);
        if(last?.text)reply+='\n最近记录 '+String(last.at||'').slice(0,10)+' · '+last.text;
        reply+='\n建议 '+(row.state==='暂停'?'确认阻塞原因和恢复时间。':row.state==='实验中'?'核对本段完整日和各组数据覆盖，再整理实验结论。':row.state==='已结束'?'检查是否已回收数据并归档结论。':'与负责人核对下一次交付和排期。');
      }else if(/实验效果|表现|涨幅|消耗|效果|数据如何/.test(text)){
        reply+='\n这里没有导入实验结果。请打开实验报告查看当前分段的完整日数据。';
      }else if(!explicit&&!/分组|流量|SID|状态|实验|版位|排期|时间|哪天|进展|详情|几段|情况|介绍/i.test(text))
        reply='当前可查项目进展、研发排期、SID 与计划流量，也能生成待确认建议。试试「最近有什么进展？」或「分组和流量」。';
      return {row,reply};
    }
    const status=FlowProjectStates.find(s=>text.includes(s));
    const list=rows.filter(r=>status?r.state===status:r.state!=='已结束');
    if(status||/项目|需求|进展|进度|在做|跟进|实验|推进|排期/.test(text))
      return {reply:(status||'未结束')+'的共享需求共 '+list.length+' 条'+(list.length>10?'，列出前 10 条':'')+'。'+
        list.slice(0,10).map(r=>'\n'+title(r)+' · '+r.state+(r.planEnd?' · 计划至 '+r.planEnd:'')).join('')};
    return {reply:'可以问我「哪些需求在实验中」，也可以选一个项目追问进度、SID 或计划流量。要调整记录，请先选需求再输入变更。'};
  }
  // A tab-local buffer for text that the person has not sent. Deliberately
  // exclude chat history, source excerpts, model selection and attachments.
  function draftBuffer(){
    const drafts=new Map();
    let owner='';
    function sync(key,projects){
      if(owner!==key){owner=key;drafts.clear();}
      if(!drafts.size)return;
      const current=new Map(visible(projects).map(r=>[String(r.id),r.created]));
      for(const [id,item] of drafts)if(id&&(!current.has(id)||current.get(id)!==item.created))drafts.delete(id);
    }
    function save(id,created,text,link){
      drafts.delete(id);
      if(!text.trim())return;
      const prepared=link?.demandId===id?{id:link.id,version:link.version,demandId:id,status:link.status,stale:!!link.stale}:null;
      drafts.set(id,{created,text,prepared});
      if(drafts.size>12)drafts.delete(drafts.keys().next().value);
    }
    function take(id){const item=drafts.get(id);drafts.delete(id);return item;}
    return {sync,save,take,has:id=>drafts.has(id)};
  }
  function session({host,targets,pending,propose,notice}){
    let selected='',memory=[],draft='',useModel=false,brief=false,request=0,scope='';
    const drafts=draftBuffer();
    let opened;
    let rendered=new WeakMap(),detachView,resetChoices,prepared;
    const inProjects=()=>typeof projectEdition!=='undefined'&&projectEdition&&!!globalThis.ProjectContext;
    const project=r=>inProjects()&&r?rows.find(x=>x.id===r.id&&!x.archived&&x.visibility!=='private'):null;
    const selectedRow=()=>targets().find(r=>String(r.id)===selected);
    function turn(role,content,label='',answer,recall){
      const m={role,content,label,answer};
      if(recall)m.recall=recall;
      if(answer){m.question=memory.at(-1)?.content;m.project=selected;}
      memory.push(m);if(memory.length>30)memory.shift();
      return m;
    }
    const stale='<small>项目手记有更新，原答复已收起。</small><button type="button" class="scene-link" data-pc-check>按原问题重查</button>';
    const stalePaper='<small>文档或相关记录已变化，原答复已收起。</small><button type="button" class="scene-link" data-pc-check>刷新并重查本文</button>';
    const staleModel='<small>项目或手记已更新，原模型回答已收起。请核对最新材料后再提问。</small>';
    const staleQueue='<small>待核对事项有变化，已收起之前的数量。</small><button type="button" class="scene-link" data-pc-check>重新核对</button>';
    const staleWorkspace='<small>项目或跟进有更新，原答复已收起。</small><button type="button" class="scene-link" data-pc-check>刷新项目并重查</button>';
    const staleStatus='<small>状态依据有变化，请重新核对。</small><button type="button" class="scene-link" data-pc-check>重新核对</button>';
    const recheckProject='<button type="button" class="scene-link" data-pc-refresh>刷新项目</button>';
    const expired=m=>m.refreshProject===selected?'<small>'+esc(m.content||'项目已变化，原模型回答已收起。')+'</small>'+recheckProject:
      m.paper?stalePaper:m.modelTurn?staleModel:m.reload?staleWorkspace:m.statusCheck?staleStatus:m.queue?staleQueue:stale;
    function expire(m){
      m.paper=m.answer?.paper||m.paper;
      if(m.paper)m.reload=true;
      m.queue=m.answer?.queue||m.queue;
      m.statusCheck=m.answer?.statusCheck||m.statusCheck;
      m.stale=true;m.content='';m.answer=null;
      const node=rendered.get(m);
      if(node?.isConnected){node.className='pc-assistant';node.innerHTML=expired(m);}
    }
    // One listener for the lifetime of the project inbox session. Never replay
    // a prompt to a company model or turn a question into a change on refresh.
    function expireAttached(id,all=false){
      if(String(id)===selected)resetChoices?.();
      for(const m of memory)if(m.modelTurn?.project===id&&(all||m.modelTurn.references.length||m.modelTurn.document))expire(m);
    }
    document.addEventListener('project-memory-changed',e=>{
      if(!inProjects()||scope!==e.detail?.key||scope!==ProjectSpace.userKey())return;
      expireAttached(e.detail.id);
      for(const m of memory)if(m.answer&&ProjectSync.relevant(m.answer,m.project,e.detail.id))expire(m);
    });
    document.addEventListener('project-topics-changed',()=>{
      if(!inProjects()||scope!==ProjectSpace.userKey())return;
      const row=project(selectedRow());
      for(const m of memory)if(m.answer?.queue&&ProjectIntake.outdated(row,m.answer))expire(m);
    });
    function choose(id,carry=false){
      if(selected===id)return;
      const v2=inProjects(),restore=v2&&drafts.take(id);
      const move=carry&&!selected&&!restore;
      if(v2){
        const previous=selectedRow();
        if(!move&&(!selected||previous&&opened===previous.created))drafts.save(selected,opened,draft,prepared);
        if(restore)notice(carry&&!selected&&draft.trim()?'已恢复项目草稿。另一段文字留在「全部共享需求」。':'已恢复本页未发送的草稿。');
        useModel=false;brief=false;
      }
      selected=id;opened=selectedRow()?.created;
      memory=[];draft=restore?restore.text:move?draft:'';
      prepared=restore?.prepared||null;request++;
    }
    function resetSelection(){
      selected='';opened=undefined;memory=[];draft='';prepared=null;useModel=false;brief=false;request++;
    }
    function show(id,initial=''){
      detachView?.();detachView=null;resetChoices=null;
      const key=inProjects()?ProjectSpace.userKey():companyId;
      if(key!==scope){scope=key;resetSelection();}
      if(inProjects()){
        ProjectSync.connect();
        drafts.sync(scope,targets());
        if(selected&&(!selectedRow()||opened!==selectedRow().created))resetSelection();
      }
      if(id!==undefined)choose(id);
      if(!selectedRow())choose('');
      if(initial&&(!project(selectedRow())||initial.demandId!==selected)){
        initial='';notice('请重新选择要核对的项目。',true);
      }
      const replace=!!initial&&!!draft.trim();
      if(initial&&!replace){prepared=initial;draft='状态改为'+initial.status;useModel=false;}
      const row=selectedRow(),root=host(),companyModel=useModel&&!demoMode;
      const btn=(key,name)=>'<button type="button" data-talk="'+key+'">'+esc(name)+'</button>';
      const canSave=project(row)&&!workspaceState.access.publicReadOnly;
      const prompt='<div class="pc-hello"><strong>'+(row?'想了解这条需求的哪一部分？':'想先看看哪些项目？')+'</strong>'+
        '<p>'+(canSave?'问一句「上次为什么换组？」或写下「今天决定再观察两天」。记录前会请你确认。':
          row?'可以追问进度、查分组，或输入新的状态。修改前会先给你看差异。':'从共享需求里选一个项目，或直接输入 AD 编号。')+'</p></div>';
      const paper=inProjects()&&project(row)&&!prepared?ProjectPaper.visible(project(row)):null;
      const destinations=[];
      function destination(name,route){
        const index=destinations.push(route)-1;
        return '<button type="button" class="scene-link" data-pc-source="'+index+'">'+esc(name)+'</button>';
      }
      function links(answer){
        if(!answer||!inProjects())return '';
        const sources=[],seen=new Set();
        const add=(name,route)=>{
          if(!name||seen.has(route))return;
          seen.add(route);
          sources.push(destination(name,route));
        };
        if(answer.focus)add(row?'查看本项目提醒':'查看项目提醒','attention');
        const projectRow=project(row);
        if(projectRow&&answer.story)add('查看项目脉络',ProjectStory.path(projectRow,answer.filter));
        if(projectRow&&answer.browse)add(answer.browse.kind==='decision'?'查看决定手记':'查看全部匹配',ProjectSpace.listPath(projectRow,answer.browse));
        for(const [pos,{source:s,phase,item,task}] of answer.lines.entries()){
          if(projectRow&&s.type==='intake')add('核对线索','intake/'+(s.origin||'all'));
          if(projectRow&&s.type==='inbox'&&s.receipt)add('处理记录','handled/'+s.id);
          else if(projectRow&&s.type==='inbox')add(!s.status||['pending','stale'].includes(s.status)?'核对变更':'处理记录',
            !s.status||['pending','stale'].includes(s.status)?'inbox':'handled');
          if(s.type==='project'&&rows.some(r=>r.id===s.id&&r.visibility!=='private'))
            add('AD-'+s.id+(s.memory?' · 手记 v'+s.version:s.segment?' · 第 '+s.segment+' 段':''),FlowLessons.path(s));
          if(!projectRow)continue;
          const name={memory:'项目手记',experiments:'实验与分析',overview:'项目概览',docs:'项目文档',history:'变更记录',follow:'跟进记录'}[s.type];
          const caption=s.type==='memory'&&(answer.lines.length>1||answer.inline)?
            (phase==='former'?'旧决定':item?.previousDecision?'新决定':answer.inline?'手记':'手记 '+(pos+1))+' · v'+s.version:name;
          if(s.type==='docs'&&s.line){
            add('定位原文',{line:s,href:FlowEvidence.href(projectRow,s)});
            if(task?.type==='follow')add('查看跟进',FlowEvidence.href(projectRow,task));
            else if(s.offer&&canSave)add('记录跟进',{offer:s.line});
          }
          else if(name)add(caption,FlowEvidence.href(projectRow,s));
          if(sources.length===5)break;
        }
        return sources.length?'<div class="pc-links">'+sources.join('')+'</div>':'';
      }
      function chatTurn(m,i){
        if(m.experiment?.saved)return '<div class="pc-assistant pc-records">'+ProjectExperimentTurn.markup(project(row),m.experiment,i,destination)+'</div>';
        if(m.modelTurn&&!ProjectModelTurn.prior(m.modelTurn,project(row)))expire(m);
        if(m.answer?.library&&!ProjectLibrary.current(project(row),m.answer)){m.reload=true;expire(m);}
        if(m.answer?.paper&&!ProjectPaper.current(project(row),m.answer.paper)){m.reload=true;expire(m);}
        if(m.answer?.statusCheck&&m.answer.registration!==ProjectContext.statusStamp(project(row)))expire(m);
        if(m.stale)return '<div class="pc-assistant">'+expired(m)+'</div>';
        if(m.experiment&&!m.modelTurn)return '<div class="pc-assistant pc-records"><small>'+esc(m.label)+'</small>'+
          ProjectExperimentTurn.markup(project(row),m.experiment,i,destination)+'</div>';
        if(m.journal&&canSave){
          const n=m.journal;
          const source=project(row),existing=ProjectMemoryFollow.linked(source,n);
          const follow=existing?ProjectMemoryFollow.reviewButton(source,n,existing,'scene-link')||
            destination('跟进 · '+existing.status,ProjectMemoryFollow.path(row,existing)):
            !n.resolved&&ProjectMemoryFollow.eligible(source)?'<button type="button" class="scene-link" data-pj-follow="'+i+'">'+ProjectMemoryFollow.label(n)+'</button>':'';
          return '<div class="pc-assistant pj-receipt"><strong>'+(n.resolved?'阻塞已解决':n.replaced?'决定已更新':'已记下 · '+esc(FlowMemory.kinds[n.kind]))+'</strong><small>'+
            esc([n.segment&&'第 '+n.segment+' 段',activityTime(n.at),'手记 v'+n.version].filter(Boolean).join(' · '))+'</small>'+
            '<div class="pc-links">'+destination('查看手记',ProjectSpace.path(row,'memory',n.id,n.version))+follow+
            (n.hint?'<button class="scene-link" type="button" data-pj-status="'+i+'">核对状态 → '+esc(n.hint)+'</button>':'')+'</div></div>';
        }
        if(m.answer?.lessons){
          return '<div class="pc-assistant pc-lessons"><strong>'+esc(m.answer.title)+'</strong>'+
            FlowLessons.display(m.answer,(s,label)=>destination(label+' →',FlowLessons.path(s)))+
            '<small>'+esc(m.answer.notice)+'</small></div>';
        }
        if(m.answer?.focus){
          const a=m.answer;
          return '<div class="pc-assistant pc-focus"><div class="pc-focus-head"><strong>'+esc(a.title)+'</strong>'+
            links({...a,lines:[]})+'</div>'+
            a.lines.map(line=>'<section><div><strong>'+esc(line.title)+'</strong>'+links({lines:[line]})+'</div>'+
              '<p>'+esc(line.text)+'</p></section>').join('')+'<small>'+esc(a.notice)+'</small></div>';
        }
        const save=canSave&&m.role==='assistant'&&(m.label==='公司 AI'||m.answer?.lines.length&&!m.answer.privateOnly&&!ProjectContext.reviewRequired(m.answer));
        const last=inProjects()&&m===memory.at(-1)&&m.answer;
        const suggestion=last?.suggestion;
        const next=last?.statusCheck?'<button type="button" class="scene-link" data-pc-check>重新核对</button>'+
          (last.hasTransition?'<button type="button" class="scene-link" data-vm-continue="上次状态变更">查上次变更</button>':'')+
          (suggestion&&!prepared?'<button type="button" class="scene-link" data-pj-status="'+i+'">核对状态 → '+esc(suggestion.hint)+'</button>':''):
          last?ProjectRecall.controls(m.answer,companyModel):'';
        const actions=next+(save&&m.answer?.update?'<button type="button" class="scene-link" data-pc-share="'+i+'">编辑并复制</button>':'')+
          (save?'<button type="button" class="scene-link vm-draft" data-pc-write="'+i+'">转为文档草稿</button>':'');
        const evidence=m.experiment?'<section><strong>报告原值</strong>'+ProjectExperimentTurn.markup(project(row),m.experiment,i,destination)+'</section>':'';
        if(m.modelTurn)return ProjectModelTurn.markup(m,actions+evidence,(name,r)=>destination(name,
          r.type==='docs'?{line:{...r,line:r.lines[0]},href:FlowEvidence.href(row,r)}:ProjectSpace.path(row,'memory',r.id,r.version)));
        if(inProjects()&&m.answer)return ProjectChatView.reply(m,links,actions);
        return '<div class="pc-'+m.role+'">'+(m.label?'<small>'+esc(m.label)+'</small>':'')+esc(m.content)+links(m.answer)+actions+'</div>';
      }
      const short=inProjects()?ProjectChatView.shortcuts(row,companyModel,!!arms(row||{}).length,btn):
        (row?btn('progress','最近进展')+btn('groups','分组和流量')+btn('status','改状态')+
          (arms(row).length?btn('sid','换 SID')+btn('split','调流量'):''):btn('projects','在推进哪些需求')+btn('experiments','实验中的需求'))+btn('pending','查看待确认');
      root.innerHTML='<div class="pc-shell'+(inProjects()?' pc-project':'')+'"><div class="pc-tools"><select aria-label="对话中的需求" data-talk-scope><option value="">全部共享需求'+(drafts.has('')?' · 草稿':'')+'</option>'+
        targets().map(r=>'<option value="'+r.id+'" '+(row===r?'selected':'')+'>'+esc(title(r))+(drafts.has(String(r.id))?' · 草稿':'')+'</option>').join('')+'</select>'+
        (demoMode?'<small>模拟 · 本地规则</small>':'<select aria-label="回答方式" data-talk-mode><option value="local">本地规则</option><option value="ai" '+(companyModel?'selected':'')+'>公司 AI</option></select>')+
        (memory.length?btn('clear','清空对话'):'')+'</div>'+
        (companyModel?'<div class="pc-ai">'+WorkAssistantAI.controls()+
          (inProjects()&&project(row)?ProjectModelTurn.tools(brief):'<small>发送问题时附带当前项目的状态、排期、分组及最近 3 轮模型对话。修改指令在本地处理。</small>')+'</div>':'')+
        (companyModel&&project(row)?'<details class="pc-context"><summary>'+
          (ProjectPassage.eligible(paper)?'附手记或本文摘录（可选）':'本次附上项目记录（可选，最多 3 条）')+'</summary><div></div></details>':'')+
        (companyModel&&project(row)?'<section class="pc-payload" aria-label="发送给模型的材料" hidden></section>':'')+
        (paper?ProjectChatView.paper(paper):'')+
        '<div class="pc-log" role="log" aria-label="对话记录">'+(memory.length?memory.map(chatTurn).join(''):
          (prepared?'<div class="pc-hello pc-compare"><strong>'+esc(row.state)+' → '+esc(prepared.status)+'</strong>'+
            '<p>'+(prepared.stale?'这条手记已不能代表最新进展。请先查看记录。':'这是手记提到的变化。生成建议后，你还可以核对或忽略。')+'</p></div>':'')+prompt)+'</div>'+
        '<div class="pc-short">'+short+'</div>'+
        (prepared?'<div class="pc-prepared">'+destination('查看手记 v'+prepared.version,ProjectSpace.path(row,'memory',prepared.id,prepared.version))+
          '<small>'+(prepared.stale?'依据已变化，请重新核对':esc(row.state)+' → '+esc(prepared.status)+' · 待核对')+'</small>'+
          '<button type="button" data-pc-discard>取消带入</button></div>':'')+
        '<form class="pc-compose"><textarea '+(inProjects()?'':'maxlength="1000" ')+'aria-label="给项目助理发消息" rows="2" placeholder="'+(project(row)&&hasLinkedExperiment(project(row))?'实验表现怎样？明天提醒我复核重复线索':row?'问进度，或输入「状态改为暂停」':'输入问题，或指定 AD 编号')+'">\n'+esc(draft)+'</textarea>'+
        (canSave?'<button type="button" class="scene-link pj-save" title="先预览手记，确认后保存到当前项目">记一笔</button>':'')+
        '<button type="submit" class="primary">发送</button></form><small class="pc-note">'+(demoMode?inProjects()?'模拟对话。确认的手记留在本浏览器。':'仅操作本页模拟数据，刷新页面可重新体验。':'对话仅在本页保留。变更需要在待确认中核对。')+'</small></div>';
      const input=root.querySelector('textarea'),log=root.querySelector('.pc-log'),form=root.querySelector('form');
      if(inProjects())detachView=ProjectChatView.bind(root);
      const send=form.querySelector('[type=submit]'),journal=form.querySelector('.pj-save');
      const discard=root.querySelector('[data-pc-discard]');
      function release(){
        prepared=null;
        root.querySelector('.pc-compare')?.remove();
        discard?.closest('.pc-prepared')?.remove();
        if(journal)journal.hidden=false;
        notice('');
      }
      if(discard)discard.onclick=()=>{
        if(form.dataset.sending)return;
        release();input.value=draft='';actionLabel();input.focus();
      };
      rendered=new WeakMap();
      memory.forEach((m,i)=>{if(m.answer||m.stale||m.modelTurn)rendered.set(m,log.children[i]);});
      function reading(keep=false){
        form.dataset.sending='true';send.disabled=true;
        if(journal)journal.disabled=true;
        if(!keep)input.value='';
      }
      async function turnPaper(control){
        if(form.dataset.sending||form.inert||control.disabled||scope!==ProjectSpace.userKey())return;
        const target=project(row),m=memory.find(t=>t.answer?.paper&&rendered.get(t)===control.closest('.pc-assistant'));
        if(!target||!m||m.stale||m.project!==selected)return;
        const p=m.answer.paper;
        const filtering=control.hasAttribute('data-pc-paper-filter');
        const view=filtering?{index:0,filter:control.value}:{index:Number(control.dataset.pcPaperPage),filter:p.filter};
        const ticket=++request,outdated=ProjectSync.reading();
        const active=()=>ticket===request&&root.contains(form)&&scope===ProjectSpace.userKey();
        reading(true);control.closest('.pc-paper-nav').inert=true;
        try{
          const answer=await ProjectPaper.answer(target,p.mode,p,{...view,continuing:true});
          if(!active())return;
          if(m.stale||outdated(answer,selected)||!answer.paper)expire(m);
          else{
            m.answer=answer;m.content=FlowEvidence.text(answer);m.paper=answer.paper;
            notice('');
          }
        }catch(error){
          if(!active())return;
          if(error.staleWorkspace)expire(m);
          else notice(error.message,true);
        }
        if(!active())return;
        show();
        const node=rendered.get(m);
        if(!node)return;
        const focus=filtering?node.querySelector('[data-pc-paper-filter]'):
          node.querySelector('[aria-label="'+(view.index>p.index?'下一页':'上一页')+'"]:not(:disabled)')||
          node.querySelector('[data-pc-paper-page]:not(:disabled)');
        focus?.focus({preventScroll:true});
        const area=root.querySelector('.pc-log');
        area.scrollTop+=node.getBoundingClientRect().top-area.getBoundingClientRect().top-4;
      }
      log.addEventListener('change',e=>{
        if(e.target.matches('[data-pc-paper-filter]'))void turnPaper(e.target);
      });
      log.addEventListener('click',async e=>{
        const page=e.target.closest('[data-pc-paper-page]');
        if(page)return turnPaper(page);
        if(e.target.closest('[data-pc-refresh]')){
          if(form.dataset.sending||form.inert||scope!==ProjectSpace.userKey())return;
          const target=project(row);
          if(!target||String(target.id)!==selected)return;
          const ticket=++request,active=()=>ticket===request&&root.contains(form)&&scope===ProjectSpace.userKey();
          reading(true);
          try{
            if(!await ProjectSpace.reload(target,active)||!active())throw Error('项目已变化，请重新打开项目。');
            for(const m of memory)if(m.refreshProject===selected){
              delete m.refreshProject;
              if(!m.modelTurn){m.stale=false;m.content='项目已刷新，问题未自动重发。';}
            }
            notice(project(row)?'项目已刷新，请核对材料后自行发送。':'项目已不可见。');
          }catch(error){if(active())notice(error.message,true);}
          if(active())show();
          return;
        }
        const b=e.target.closest('[data-pc-check]');
        if(!b||form.dataset.sending||form.inert||scope!==ProjectSpace.userKey())return;
        const m=memory.find(t=>(t.stale||t.answer?.statusCheck)&&rendered.get(t)===b.closest('.pc-assistant'));
        if(!m||m.project!==selected)return;
        let target=project(row);
        if(!target&&selected)return notice('项目已不可见，请重新选择。',true);
        const ticket=++request;
        reading(true);notice('正在重新查阅…');
        try{
          if(m.reload){
            const active=()=>ticket===request&&root.contains(form);
            if(!await ProjectSpace.reload(target,active)||!active())throw Error('项目已变化，请重新打开项目。');
            target=project(row);
            if(!target)throw Error('当前项目已不可见，请重新选择。');
          }
          const outdated=ProjectSync.reading();
          const answer=target?(m.paper?await ProjectPaper.answer(target,m.paper.mode,m.paper,{filter:m.paper.filter}):m.recall?await ProjectRecall.read(target,m.recall):
            await ProjectContext.ask(target,m.question)):await ProjectAttention.reply(null);
          if(ticket!==request||!root.contains(form))return;
          if(outdated(answer,m.project))throw Error('查阅时手记再次变化，请重试。');
          if(m.paper&&!answer.paper)throw Error('请重新打开原文档再查阅。');
          m.answer=answer;m.stale=false;m.reload=false;m.content=FlowEvidence.text(answer);notice('');
        }catch(err){
          if(ticket===request){
            if(err.staleWorkspace){m.reload=true;expire(m);}
            notice(err.message,true);
          }
        }
        if(ticket===request&&root.contains(form)){
          show();
          rendered.get(m)?.scrollIntoView({block:'nearest'});
        }
      });
      const context=root.querySelector('.pc-context');
      let preview,attachment;
      if(project(row))ProjectExperimentTurn.bind(root,memory,project(row),()=>show());
      const picker=context&&ProjectAttachments.bind(context,project(row),input,()=>preview?.close(),paper,enabled=>preview?.passage(enabled));
      if(picker){
        preview=ProjectModelTurn.preview(root,context,()=>({row:project(row),turns:memory,notes:picker.selection(),document:picker.document(),brief,
          ...attachment?.selection()}),
          value=>{brief=value;});
        attachment=ProjectExperimentTurn.attachment(root,project(row),preview,notice,actionLabel);
        resetChoices=picker.clear;
        const releaseView=detachView;
        detachView=()=>{picker.dispose();releaseView?.();};
        root.querySelector('.pc-ai')?.addEventListener('change',e=>{
          if(e.target.matches('[data-assistant-model]')){picker.clear('模型已切换');attachment.reset();actionLabel();}
        });
      }
      for(const b of root.querySelectorAll('[data-pc-source]'))b.onclick=async()=>{
        if(scope!==ProjectSpace.userKey()||row&&!project(row))return notice('请重新选择当前项目。',true);
        const destination=destinations[Number(b.dataset.pcSource)];
        if(destination==='inbox')return pending(String(row.id));
        if(destination==='handled')return pending(String(row.id),true);
        if(destination?.offer){
          if(form.dataset.sending||form.inert||b.disabled||!canSave)return;
          const m=memory.find(t=>t.answer?.paper&&rendered.get(t)===b.closest('.pc-assistant'));
          if(!m||m.stale||m.project!==selected)return;
          const ticket=++request,target=project(row);
          const active=()=>ticket===request&&root.contains(form)&&scope===ProjectSpace.userKey();
          reading(true);b.disabled=true;
          try{
            const ready=await ProjectPaper.prepare(target,m.answer,destination.offer,active);
            if(!active()||!ready||m.stale||!b.isConnected||target!==project(row))return;
            root.closest('dialog')?.close();
            ProjectExtract.openTask(target,ready.d,ready.item);
          }catch(error){
            if(!active())return;
            if(error.staleWorkspace||error.staleEvidence)expire(m);
            notice(error.message,true);
          }finally{
            if(active()){b.disabled=false;delete form.dataset.sending;actionLabel();}
          }
          return;
        }
        if(destination?.line){
          root.closest('dialog')?.close();
          ProjectLibrary.go(project(row),destination.line);
          return;
        }
        if(destination?.startsWith('handled/'))return pending(String(row.id),true,destination.slice(8));
        if(destination?.startsWith('intake/'))return ProjectIntake.open(project(row),destination.slice(7));
        root.closest('dialog')?.close();
        if(destination==='attention')return ProjectAttention.goTo(project(row));
        if(destination&&destination===location.hash&&ProjectSpace.route(destination)?.[5])return ProjectSpace.render();
        if(destination)location.hash=destination;
      };
      for(const b of root.querySelectorAll('[data-pc-share]'))b.onclick=()=>{
        const m=memory[Number(b.dataset.pcShare)],target=project(row);
        if(target&&scope===ProjectSpace.userKey()&&m?.project===String(target.id)&&!m.stale&&m.answer?.update)
          ProjectShare.open(target,m.answer);
      };
      for(const b of root.querySelectorAll('[data-pc-write]'))b.onclick=async()=>{
        try{
          const m=memory[Number(b.dataset.pcWrite)],target=project(row);
          if(!target||scope!==ProjectSpace.userKey())throw Error('请重新选择当前项目。');
          if(m.modelTurn){
            if(b.disabled||m.stale)return;
            b.disabled=true;
            try{
              await ProjectModelTurn.check(target,m.modelTurn);
              if(m.experiment)await ProjectExperimentTurn.compare(target,m.experiment);
            }
            catch(error){
              if(error.staleNotes&&scope===m.modelTurn.account){
                if(error.staleProject)m.refreshProject=String(target.id);
                expireAttached(target.id,error.staleProject);
              }
              throw error;
            }
            finally{b.disabled=false;}
            if(!b.isConnected||m.stale||!root.contains(b)||!ProjectModelTurn.prior(m.modelTurn,project(row)))return;
          }
          if(m.answer){
            if(b.disabled||m.stale)return;
            const reply=m.answer,valid=()=>root.contains(b)&&b.isConnected&&scope===ProjectSpace.userKey()&&
              m.answer===reply&&!m.stale&&project(row)===target;
            b.disabled=true;
            try{if(!await ProjectContext.draft(target,reply,valid))return;}
            catch(error){
              if(!valid())return;
              if(error.staleEvidence){m.reload=error.staleWorkspace;expire(m);}
              throw error;
            }finally{b.disabled=false;}
          }else ProjectWriter.assistantDraft(target,target.title+' · 助理讨论',
            m.modelTurn?ProjectModelTurn.draftText(target,m.content,m.modelTurn,m.experiment):m.content,'company');
          root.closest('dialog')?.close();
        }catch(error){notice(error.message,true);}
      };
      for(const b of root.querySelectorAll('[data-pj-follow]'))b.onclick=async()=>{
        const target=project(row),n=memory[Number(b.dataset.pjFollow)]?.journal;
        const current=()=>b.isConnected&&root.contains(b)&&project(row)===target&&scope===ProjectSpace.userKey();
        if(b.disabled||!current())return;
        b.disabled=true;
        try{
          const latest=await ProjectMemoryFollow.verify(target,n);
          if(!current())return;
          root.closest('dialog')?.close();
          ProjectMemoryFollow.draft(target,latest);
        }catch(error){
          if(current())notice(error.message,true);
        }finally{b.disabled=false;}
      };
      for(const b of root.querySelectorAll('[data-pj-status]'))b.onclick=async()=>{
        const item=memory[Number(b.dataset.pjStatus)],n=item?.journal||item?.answer?.suggestion;
        if(b.disabled)return;
        b.disabled=true;
        try{
          const target=project(row);
          if(!n||scope!==ProjectSpace.userKey()||!target)throw Error('请重新选择项目。');
          const evidence=await ProjectAttention.verifyStatus(target,n,n.hint);
          if(!root.contains(b)||!b.isConnected||project(row)!==target||scope!==ProjectSpace.userKey())return;
          ProjectChatView.prefill(root,input,()=>{draft='';show(selected,evidence);},n.hint);
        }catch(error){
          if(!root.contains(b)||!b.isConnected)return;
          if(error.staleStatus){if(item?.answer)expire(item);else{n.hint='';b.remove();}}
          notice(error.message,true);
        }finally{b.disabled=false;}
      };
      if(replace)ProjectChatView.prefill(root,input,()=>{draft='';show(selected,initial);},initial.status);
      else if(initial)input.focus();
      log.scrollTop=log.scrollHeight;
      const last=log.lastElementChild;
      if(last?.classList.contains('pc-assistant')&&last.offsetHeight>log.clientHeight)
        log.scrollTop+=last.getBoundingClientRect().top-log.getBoundingClientRect().top-4;
      function transfer(){
        if(!inProjects())return null;
        return FlowExtract.capture(input.value,{chat:true,write:!workspaceState.access.publicReadOnly});
      }
      const footer=root.querySelector('.pc-note'),originalHint=footer.textContent;
      function actionLabel(){
        if(!inProjects())return;
        const plan=transfer(),lookup=!prepared&&!plan&&project(row);
        const update=lookup&&FlowEvidence.briefQuestion(input.value)==='update';
        const prior=memory.at(-1);
        const period=lookup&&(ProjectPeriod.forProject(input.value,row)||prior?.project===selected&&
          prior?.answer?.period&&ProjectPeriod.move(input.value,prior.answer));
        const paperQuery=lookup&&(ProjectPaper.question(input.value)||ProjectPaper.move(input.value,prior?.answer?.paper));
        const lookupDoc=lookup&&(ProjectLibrary.parse(input.value)||ProjectLibrary.move(input.value,prior?.answer?.library));
        const local=update||period||paperQuery||lookupDoc;
        const experiment=lookup&&!local&&ProjectExperimentTurn.parse(input.value);
        attachment?.sync(experiment);
        form.toggleAttribute('data-minutes',!!plan);
        if(context){
          if(local){context.open=false;preview?.close();}
          context.hidden=!!local;
          root.querySelector('.pc-ai').hidden=!!local;
        }
        send.disabled=!!form.dataset.sending||!!prepared?.stale||plan?.kind==='limit'||!!attachment?.loading();
        if(journal){
          journal.hidden=!!prepared;
          journal.disabled=!!form.dataset.sending||input.value.length>2000;
        }
        send.textContent=prepared?'生成建议':lookupDoc?'找文档':paperQuery?'查本文':update?'写同步稿':period?'查记录':!plan?'发送':plan.kind==='minutes'?'整理纪要':plan.kind==='limit'?'请精简':'转为文档';
        footer.hidden=!!prepared;
        footer.textContent=local?'只在本项目整理，未发给模型或群聊。':!plan?originalHint:plan.hint||'仅将你的文字带入本项目的草稿，保存后逐条确认。不会发送给模型。';
        if(experiment&&companyModel)footer.textContent=attachment?.checked()?'仅本轮附实验结果，复查草稿留在工作台。':'本轮先在本地核对。勾选「附实验结果」后由公司 AI 解读。';
      }
      const matches=intent=>intent?.action==='demand.status'&&intent.target.demandId===prepared.demandId&&intent.values.state===prepared.status;
      input.oninput=event=>{
        draft=input.value;
        root.querySelector('.pc-template-guard')?.remove();
        if(prepared&&!matches(FlowProjectIntent(draft,{demandId:selected})))release();
        actionLabel();if(inProjects())ProjectExtract.keepEnd(input,event);
      };
      actionLabel();
      input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit();}};
      root.querySelector('[data-talk-scope]').onchange=e=>{
        if(inProjects()){
          if(scope!==ProjectSpace.userKey())return show('');
          drafts.sync(scope,targets());
        }
        notice('');choose(e.target.value,true);
        show();
      };
      const mode=root.querySelector('[data-talk-mode]');
      if(mode)mode.onchange=()=>{useModel=mode.value==='ai';memory=[];request++;notice('');show();};
      const ask=async (text,manual=false,shortcut=false)=>{
        if(!text&&!manual||form.dataset.sending||form.inert||attachment?.loading())return;
        if(inProjects()&&scope!==ProjectSpace.userKey()){show('');return;}
        if(context)context.open=false;
        preview?.close();
        notice('');
        const plan=shortcut?null:transfer();
        if(plan?.kind==='limit'||manual&&input.value.length>2000)return;
        if(!manual&&plan){
          const target=project(address(text,visible(targets()),selected).row);
          if(!target||!selected||String(target.id)!==selected||!canSave){
            notice('请先选择与'+(plan.kind==='minutes'?'纪要':'文档')+'内容一致的一条共享需求。',true);
            return;
          }
          try{
            ProjectWriter.inputDraft(target,input.value,plan.kind);
            draft='';request++;root.closest('dialog')?.close();
          }catch(error){notice(error.message,true);}
          return;
        }
        const lookupDoc=!manual&&inProjects()&&ProjectLibrary.parse(text);
        if(lookupDoc&&!project(row))return notice('请先选择一个项目，再查找文档。',true);
        const res=lookupDoc?{row}:resolve(text,targets(),selected,reportToday(),shortcut);
        if(companyModel&&inProjects()&&selected&&res.row&&String(res.row.id)!==selected&&!res.intent&&!manual){
          notice('这次提问指向 AD-'+res.row.id+'。请先从上方切换项目并核对发送材料。',true);
          return;
        }
        // An address in an input can select another project. Do not replace
        // its unfinished text or send it along with this person's message.
        if(inProjects()&&res.row&&String(res.row.id)!==selected&&drafts.has(String(res.row.id))){
          notice('AD-'+res.row.id+' 有未发送的草稿。请先从上方切到该项目核对。',true);
          return;
        }
        const reference=!shortcut&&prepared;
        if(reference){
          if(manual||reference.stale||!matches(res.intent))return;
          const target=project(row),ticket=++request;
          const active=()=>request===ticket&&root.contains(form)&&scope===ProjectSpace.userKey()&&prepared===reference;
          reading(true);input.readOnly=true;
          try{
            if(!target)throw Error('项目已变化，请重新选择。');
            await ProjectAttention.verifyStatus(target,reference,reference.status);
            if(!active()||text!==input.value.trim())return;
            if(project(row)!==target)throw Error('项目已变化，请重新选择。');
          }catch(err){
            if(active()){
              if(err.staleStatus){reference.stale=true;show();}
              notice(err.staleStatus?'状态依据已变化，未生成建议。请核对最新手记。':err.message,true);
            }
            return;
          }finally{
            delete form.dataset.sending;input.readOnly=false;
            if(active())actionLabel();
          }
        }
        const prior=memory.at(-1);
        const lastPaper=inProjects()&&prior?.project===selected&&prior.answer?.paper;
        const move=!manual&&!res.intent&&lastPaper&&ProjectPaper.move(text,lastPaper);
        const inquiry=!lookupDoc&&!manual&&!res.intent&&inProjects()&&(move?lastPaper.mode:ProjectPaper.question(text));
        if(inquiry){
          if(!res.row||!project(row)||String(res.row.id)!==selected||!paper){
            notice('请先在当前项目打开已保存的文档。草稿、旧版本和归档文档不参与查阅。',true);
            return;
          }
          const ticket=++request,outdated=ProjectSync.reading(),target=project(row);
          if(!shortcut)draft='';
          reading(shortcut);
          try{
            const answer=await ProjectPaper.answer(target,inquiry,move?lastPaper:ProjectPaper.ref(target,paper),
              move?{...move,continuing:true}:{filter:ProjectPaper.filterFor(text)});
            if(ticket!==request||!root.contains(form)||scope!==ProjectSpace.userKey())return;
            turn('user',text);
            const t=turn('assistant',FlowEvidence.text(answer),'本地查阅 · '+(answer.paper?.reviewOnly?'引用核对':'文档原文'),answer);
            if(outdated(answer,selected))expire(t);
          }catch(error){
            if(ticket!==request||!root.contains(form))return;
            if(!draft&&!shortcut)draft=text;
            if(error.staleWorkspace){
              turn('user',text);
              const t=turn('assistant','','本地查阅 · 当前文档',{paper:{...(move?lastPaper:ProjectPaper.ref(target,paper)),mode:inquiry,filter:move?.filter||ProjectPaper.filterFor(text)}});
              expire(t);
            }else notice(error.message,true);
          }
          show();root.querySelector('textarea').focus();
          return;
        }
        const experiment=!manual&&!shortcut&&!res.intent&&!res.unresolved&&project(res.row)&&String(res.row.id)===selected&&
          !ProjectPeriod.forProject(text,res.row)&&ProjectExperimentTurn.parse(text);
        const planned=!experiment&&!manual&&!res.intent&&project(res.row)&&String(res.row.id)===selected&&
          ProjectRecall.plan(res.row,text,prior?.role==='assistant'&&prior.project===selected?prior.answer:null);
        const follow=!companyModel||['uses','transition','period','library'].includes(planned?.action)?planned:null;
        if(follow){
          const ticket=++request,outdated=ProjectSync.reading();
          if(!shortcut)draft='';
          reading(shortcut);
          try{
            const answer=await ProjectRecall.read(project(res.row),follow,prior?.answer);
            if(request!==ticket||!root.contains(form))return;
            turn('user',text);
            const t=turn('assistant',FlowEvidence.text(answer),answer.library?'本地查阅 · 项目文档':'本项目 · 本地追问',answer,follow);
            if(outdated(answer,selected))expire(t);
          }catch(error){
            if(request!==ticket||!root.contains(form))return;
            if(follow.action==='library'&&error.staleWorkspace){
              turn('user',text);
              const t=turn('assistant','','本地查阅 · 项目文档',{},follow);
              t.reload=true;expire(t);
            }else{
              if(!draft&&!shortcut)draft=text;
              notice(error.message,true);
            }
          }
          show();root.querySelector('.pc-compose textarea')?.focus();return;
        }
        const note=inProjects()&&!experiment&&ProjectJournal.candidate(text,res.row,manual,!!res.intent);
        if(note){
          const target=project(res.row);
          if(!target||workspaceState.access?.publicReadOnly||selected&&String(target.id)!==selected){
            notice('请先选择一条与内容一致的共享需求，再记入这条手记。',true);return;
          }
          if(!selected){
            draft='';
            choose(String(target.id));draft=text;
            show();
          }
          const ticket=++request;
          const active=()=>ticket===request&&scope===ProjectSpace.userKey();
          const restore=()=>{if(active()){show();root.querySelector('.pc-compose textarea')?.focus();}};
          const receipt=n=>{
            const resolved=n.state==='resolved';
            turn('user',resolved?n.result:n.text,'');
            const hint=ProjectFocus.statusChange(target,n,activeSegment(target));
            turn('assistant','手记已保存');
            memory.at(-1).journal={id:n.id,version:n.version,at:n.at,kind:n.kind,state:n.state,segment:n.segment,hint,resolved,replaced:n.op==='supersede',
              previousDecision:n.previousDecision?{version:n.previousDecision.version}:undefined};
          };
          if(note.parts){
            const items=await ProjectCapture.review({row:target,store:FlowMemoryStore.open(target),parts:note.parts,
              active:()=>active()&&root.isConnected&&!!root.closest('dialog[open]'),chat:true});
            if(!active())return;
            if(items){
              draft='';
              for(const n of items)receipt(n);
            }
            return restore();
          }
          return ProjectJournal.preview({host:root,row:target,note,active,edit:t=>{draft=t;},cancel:restore,finish:n=>{
            draft='';receipt(n);restore();
          }});
        }
        const update=project(res.row)&&FlowEvidence.briefQuestion(text)==='update';
        const period=project(res.row)&&ProjectPeriod.forProject(text,res.row);
        let attached;
        try{attached=picker&&!update&&!period?picker.selection():[];}
        catch(err){notice(err.message,true);return;}
        if(attached.length>3){notice('一次最多附上 3 条项目记录。',true);return;}
        const documentRef=picker&&!update&&!period?picker.document():null;
        if((attached.length||documentRef)&&res.row?.id!==row.id){notice('项目已变化，请取消勾选后重新选择。',true);return;}
        if(res.row&&String(res.row.id)!==selected){
          if(!shortcut)draft='';
          choose(String(res.row.id));
        }
        const queue=project(res.row)&&(FlowEvidence.queueQuestion(text)||FlowMemory.statusQuestion(text)||ProjectTransitions.question(text));
        if(res.inbox&&!queue&&!update&&!(project(res.row)&&FlowStory.incoming(text))){draft='';return pending(selected);}
        const previous=inProjects()?null:memory.filter(t=>t.label==='公司 AI'||t.label==='发给公司 AI').slice(-6).map(({role,content})=>({role,content:content.slice(0,600)}));
        const localHistory=project(res.row)&&(update||period||ProjectDocReview.question(text)||FlowEvidence.historyQuestion(text)||ProjectReading.question(text)||
          !attached.length&&!documentRef&&['actions','handoff'].includes(FlowEvidence.briefQuestion(text))||
          FlowStory.incoming(text)&&FlowStory.question(text)&&!/代写|起草|写一|草拟|拟一|撰写|润色|改写/.test(text)||
          !attached.length&&!documentRef&&FlowEvidence.blockers(text)&&/(?:[?？]|哪些|有无|有没有|还有|查一下|查看)/.test(text));
        const model=companyModel&&res.row&&!res.intent&&!res.unresolved&&(experiment?attachment?.checked():!localHistory&&!queue);
        if(experiment&&!model&&(attached.length||documentRef))return notice('本次只在本地核对。要发送勾选的材料，请勾选「附实验结果」或取消摘录。',true);
        const questionTurn=turn('user',text,model?'发给公司 AI':'');
        if(!shortcut)draft='';
        const ticket=++request;
        try{
          if(res.intent){
            reading(true);input.readOnly=true;
            const result=await propose(reference?{...res.intent,memory:{id:reference.id,version:reference.version}}:res.intent);
            if(ticket!==request)return;
            prepared=null;
            turn('assistant','已为 '+title(res.row)+' 生成建议。请在「待确认」核对，处理结果见「处理记录」。');
            return result();
          }
          if(experiment){
            const target=project(res.row);
            const active=()=>request===ticket&&root.contains(form)&&!!root.closest('dialog[open]')&&scope===ProjectSpace.userKey();
            const ready=model&&attachment.selection().experiment;
            reading(shortcut);notice('正在核对当前实验…');
            const sample=ready||await ProjectExperimentTurn.read(target,experiment);
            if(!active())return;
            let answer,label='本项目 · 本地核对';
            if(model){
              notice('公司模型正在解读…');
              try{
                answer=await ProjectModelTurn.request({row:target,notes:attached,document:documentRef,turns:memory,
                  question:experiment.question,brief,active,experiment:sample});
                label='公司 AI';
              }catch(error){
                if(error.notSent||error.staleNotes||error.staleProject)throw error;
                if(!active())return;
                await ProjectExperimentTurn.recheck(target,sample);
                label='模型解读不可用 · 以下为报告原值';
              }
            }
            if(!active())return;
            ProjectExperimentTurn.prepare(target,sample,experiment);
            const m=turn('assistant',answer?.answer||sample.evidence,label);
            m.experiment=sample;m.project=selected;
            if(answer)m.modelTurn=answer.context;
            notice('');
          }else if(model){
            if(!WorkAssistantAI.ready())throw Error('没有可用的公司模型，可切回本地规则继续。');
            reading(shortcut);
            const bubble=document.createElement('div');bubble.className='pc-user';bubble.textContent=text;log.append(bubble);log.scrollTop=log.scrollHeight;
            notice('公司模型正在回答…');
            const result=inProjects()?await ProjectModelTurn.request({row:project(res.row),notes:attached,document:documentRef,turns:memory,
              question:text,brief,active:()=>request===ticket&&root.contains(form)&&scope===ProjectSpace.userKey()}):
              await WorkAssistantAI.chat(text,facts(res.row).slice(0,2200),previous);
            if(request!==ticket||!root.contains(form))return;
            const m=turn('assistant',result.answer,'公司 AI');
            if(inProjects())m.modelTurn=result.context;
            notice('');
          }else if(inProjects()&&!companyModel&&FlowMemory.attentionQuestion(text)&&
              (project(res.row)||!row&&!res.row&&!/请一次指定|请先在上方/.test(res.reply))){
            reading(shortcut);
            const outdated=ProjectSync.reading();
            const answer=await ProjectAttention.reply(project(res.row),text);
            if(request!==ticket||!root.contains(form))return;
            const t=turn('assistant',FlowEvidence.text(answer),'本地核对 · 未写入项目',answer);
            if(outdated(answer,t.project))expire(t);
          }else if(queue||period||project(res.row)&&FlowEvidence.looksRelevant(text)&&!res.unresolved){
            reading(shortcut);
            const outdated=ProjectSync.reading();
            const answer=await ProjectContext.ask(project(res.row),text);
            if(request!==ticket||!root.contains(form))return;
            const t=turn('assistant',FlowEvidence.text(answer),answer.lessons?'类似项目 · 本地查阅':'本项目 · 本地查阅',answer);
            if(outdated(answer,t.project))expire(t);
          }else turn('assistant',res.reply+(companyModel&&!res.row?'\n选择具体需求后可向公司 AI 提问。':''),'工作台 · 本地规则');
        }catch(err){
          if(request!==ticket||!root.contains(form))return;
          if(model&&err.notSent)questionTurn.label='未发送给公司 AI';
          if(err.staleNotes&&res.row)expireAttached(res.row.id,err.staleProject);
          if(err.staleWorkspace){
            const t=turn('assistant','','本项目 · 本地查阅',{statusCheck:true});
            t.reload=true;expire(t);
          }else{
            if(!draft&&!shortcut)draft=text;
            const failure=turn('assistant',err.message,'未完成');
            if(err.staleProject&&model&&res.row){
              failure.refreshProject=String(res.row.id);failure.stale=true;
            }
          }
          notice('');
        }
        show();root.querySelector('textarea').focus();
      };
      form.onsubmit=e=>{e.preventDefault();void ask(input.value.trim());};
      if(journal)journal.onclick=()=>void ask(input.value.trim(),true);
      for(const b of root.querySelectorAll('button[data-vm-continue]'))
        b.onclick=()=>void ask(b.dataset.vmContinue,false,true);
      const prompts={focus:'今天要关注什么？',current:'项目现在是什么状态？',decisions:'最近做了哪些决定？',projects:'正在推进哪些需求？',experiments:'哪些需求在实验中？',progress:'最近有什么进展？',groups:'目前的分组和流量？',pending:'有哪些待确认？'};
      for(const b of root.querySelectorAll('[data-talk]'))b.onclick=()=>{
        const key=b.dataset.talk;
        if(key==='clear'){memory=[];if(!inProjects())draft='';request++;notice('');return show();}
        if(prompts[key])return void ask(prompts[key],false,inProjects());
        if(form.dataset.sending||form.inert)return;
        const fill=()=>{
          if(prepared)release();
          const prefix='第'+segment(row)+'段 '+reportToday()+' ';
          input.value=draft=key==='status'?'状态改为':key==='sid'?prefix+(arms(row).find(a=>a.role==='treatment')||arms(row)[0]).name+' SID改为':
            prefix+arms(row).map(a=>a.name+' 流量改为'+(a.share==null?'':Number(a.share.toFixed(4)))+'%').join('；');
          actionLabel();input.focus();
          if(key==='split'){const i=input.value.indexOf('流量改为')+4;input.setSelectionRange(i,input.value.indexOf('%',i));}
          notice(key==='status'?'填写目标状态后发送。':'核对分段和日期，填入新值。可在末尾加「 原因 调整说明」。');
        };
        if(inProjects())ProjectChatView.prefill(root,input,fill);else fill();
      };
    }
    return {show,cancel(){request++;detachView?.();detachView=null;resetChoices=null;}};
  }
  return {resolve,session,facts,experimentWindow,draftBuffer};
})();
