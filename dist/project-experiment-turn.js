'use strict';
// A conversation uses the same dated sample as the experiment report. Only
// an explicit user request can offer a follow-up. Never parse a model reply.
globalThis.ProjectExperimentTurn=(()=>{
  const gap='当前分段还没有可核对的完整配对日。请检查出数进度、版位和分组。';
  const changed=()=>Object.assign(Error('项目、实验范围或数据已变化，请重新提问后再确认。'),{staleProject:true});
  function parse(text){
    const input=text.trim();
    if(globalThis.ProjectRecall?.parse(input))return;
    const match=/(?:^|[，,。；;！!？?\s])(?:请|顺便|然后|再|并且|并|也|帮我)*(今天|明天|后天|\d{4}-\d\d-\d\d)?\s*(提醒我|帮我记(?:一?个|一下|一条)?跟进|记(?:一?个|一下|一条)跟进|添加(?:一条)?跟进|记个待办|加个跟进)[，,:：\s]*(.*)$/s.exec(input);
    const question=(match?input.slice(0,match.index):input).trim();
    // Result questions only. An experiment status, old decision, or note
    // containing the word "experiment" belongs to its own existing route.
    const subject=/实验|这段|本段|当前段|数据|效果|表现|涨幅|口径|这些数/;
    const request=/怎样|怎么样|如何|好不好|涨了|多少|分析|总结|看看|看下|看一下|查看|(?:数据|表现|效果|结果|涨幅|变化)(?:呢|[？?]|$)/;
    if(!subject.test(question)||!request.test(question)||
       /历史|上[个一期段]|第[一二三四五六七八九十\d]+段|其他项目|之前的|哪些项目|周报|日会|上周|日报|写一|起草|新建|修改|配置|手记|决定|排期|文档|假设|待确认|不要看|状态|开始了吗|结束了吗|记进展|记阻塞|复核时|用了哪/.test(question))return;
    const plan={question,all:/本段全部|全部版位|默认口径|完整分段/.test(question),
      selected:/现在看|当前看|刚才|筛选|选中|选的|这个口径/.test(question)};
    if(match&&!/如果|假如|例如|比如|举例|能否|是否|不要|不用|取消|不必|不需|等到|达到|满[一二三四五六七八九十\d]|再决定|[“「『"]/.test(input)){
      const [,when,verb,rest]=match,action=rest.replace(/[。！!\s]+$/,'').trim();
      if(!/[？?]|提醒我|改为|改成|调到|切换到|放量到/.test(action))plan.follow={when,action,self:verb==='提醒我'};
    }
    return plan;
  }
  function draft(target,ref,people,principal,now,today){
    const action=target.action||'复核第 '+ref.segment+' 段实验表现';
    const defaults=ProjectSense.followDefaults({kind:'action',text:(target.when||'')+action,at:now},people,today);
    let subject;
    // A local bootstrap account and an SSO subject of the same spelling
    // are different identities. Never infer membership from a display name.
    try{const pair=JSON.parse(principal);if(Array.isArray(pair)&&pair.length===2&&pair[0]!=='local')subject=pair[1];}catch{}
    const mine=people.find(p=>p.id===subject)?.id;
    const owner=target.self?mine:defaults.owner||mine||(people.length===1?people[0].id:'');
    return {action,owner:owner||'',review:defaults.dueDate||(!target.when&&!/今天|明天|后天|周.|星期|\d+月|\d{4}-/.test(action)?revDay(today,1):'')};
  }
  function guard(row){
    return {account:ProjectSpace.userKey(),project:row.id,version:workspaceState.access?.demandVersions?.[row.id],references:[]};
  }
  function current(row,turn){
    const v=turn.guard;
    return !!row&&v.account===ProjectSpace.userKey()&&row.id===v.project&&rows.includes(row)&&!row.archived&&
      !workspaceState.access?.restricted&&canRecordExperiment(row)&&
      (demoMode||!!v.version&&workspaceState.access?.demandVersions?.[row.id]===v.version)&&
      (!turn.ref||activeSegment(row).number===turn.ref.segment);
  }
  async function verify(row,turn){
    if(!current(row,turn))throw changed();
    if(!demoMode)await ProjectModelTurn.check(row,turn.guard);
    if(!current(row,turn))throw changed();
  }
  function selection(row,stage,plan){
    if(plan.all)return;
    const detail=document.querySelector('#exp-content .exp-detail');
    const control=detail?.querySelector('[data-intent="analysis"]');
    if(control?.dataset.row===String(row.id)){
      if(Number(control.dataset.segment)!==stage.number)throw Error('正在查看历史分段。请回到当前分段，或明确询问「本段全部数据」。');
      return referenceSummary(row,stage,detail);
    }
    const latest=ProjectWriter.latestReport(row);
    if(latest&&latest!==stage.number)throw Error('上次查看的是第 '+latest+' 段，当前已是第 '+stage.number+' 段。请打开当前段报告或询问「本段全部数据」。');
    const last=ProjectWriter.recall(row,stage.number);
    if(latest&&!last)throw changed();
    if(last&&!last.reference)throw Error('上次查看的报告还没有可核对的数据。请重新打开报告或询问「本段全部数据」。');
    if(!last&&plan.selected)throw Error('当前没有可核对的报告选择。请先打开实验报告，或询问「本段全部数据」。');
    return last?.reference;
  }
  async function fullSample(row,stage){
    const run=await ProjectWriter.readOverviewRun(row);
    const method=summaryDidWindow(row)?'did':'ordinary',external=!!run;
    const projected=overviewStage(row,stage);
    const analysisMetric=demandProfile(projected).primary_metric;
    const places=reportPlacementScope(companyId,row.id,stage).options;
    const data=run||workspaceSegmentOverview(projected);
    if(external&&!ProjectWriter.matchesRun(stage,summaryDidWindow(row),run))throw changed();
    if(method==='did'&&!places.length)throw Error('请先核对 DID 实验版位。');
    return overviewReferenceSample(stage,{selected:places},projected,data,{method,external,analysisMetric});
  }

  function groupsFor(ref,stage){
    const labels=comparisonLabels.get(ref.lines);
    if(!labels)return;
    const b=reportDates.limits(stage,ref.method);
    const p=ref.period?.range==='overview'?b:ref.period;
    const expected=b&&p&&reportDates.inspect(b,p.start,p.through,p.excluded||[]);
    return labels.map(l=>{
      if(ref.method==='did'){
        const days=(n,total)=>n+(total>=n?'/'+total:'')+' 天';
        return {...l,values:[l.values,'干预前 '+days(l.pre,expected?.pre)+' · 干预后 '+days(l.post,expected?.post)].filter(Boolean).join(' · ')};
      }
      const missing=expected?.post>l.count?'可统计 '+expected.post+' 天，缺 '+(expected.post-l.count)+' 个配对日':'';
      const period=l.start!==ref.period?.start||l.through!==ref.period?.through?l.start+' 至 '+l.through:'';
      return {...l,values:[l.values,period,missing].filter(Boolean).join(' · ')};
    });
  }
  function evidence(ref,groups){
    // Only report facts, never the reference's raw per-SID observations,
    // backend keys, or follow-up fields.
    const window=ref.period?referencePeriodText(ref.period):'';
    const basis=groups&&ref.method==='did'?ref.lines[0]:'';
    const lines=groups?.map(l=>[l.headline,l.values,l.review].filter(Boolean).join(' · '))||
      ref.lines.filter(s=>!s.includes('（SID ')&&!/^分组 SID|^SID /i.test(s));
    return [referenceScopeLabel(ref),window,basis,...lines].filter(Boolean).join('\n');
  }
  async function recheck(row,turn){
    await verify(row,turn);
    await compare(row,turn);
  }
  async function compare(row,turn){
    if(!current(row,turn))throw changed();
    const ref=turn.ref;
    const lines=await recheckReferenceLines(companyId,row,activeSegment(row),ref,()=>current(row,turn));
    if(!current(row,turn)||JSON.stringify(lines)!==JSON.stringify(ref.lines))throw changed();
  }
  async function read(row,plan){
    const turn={guard:guard(row)};
    if(!hasLinkedExperiment(row))throw Error('尚未关联实验，暂时没有可核对的实验结果。');
    await verify(row,turn);
    const stage=activeSegment(row);
    const selected=selection(row,stage,plan);
    const ref=selected||await fullSample(row,stage);
    if(!ref?.lines?.length)throw Error(gap);
    turn.ref=ref;
    if(!current(row,turn))throw changed();
    if(selected)await compare(row,turn);
    turn.scope=selected?'沿用报告选择':'本段默认口径';
    turn.at=new Date().toISOString();
    turn.groups=groupsFor(ref,overviewStage(row,stage));
    turn.evidence=evidence(ref,turn.groups);
    return turn;
  }
  function prepare(row,turn,plan){
    if(!plan.follow)return;
    turn.draft={...draft(plan.follow,turn.ref,projectReferenceOwners(row),workspaceState.access?.preferenceOwner,turn.at,reportToday()),
      id:activityUuid(),week:false,meeting:false};
  }
  function sameTask(r,next){
    return r.id===next.id||referenceState(r)!=='done'&&r.action===next.action&&r.owner===next.owner&&r.review===next.review&&
      r.overviewVersion===next.overviewVersion&&referenceSampleKey(r)===referenceSampleKey(next)&&
      stableReferenceJson(r.checks)===stableReferenceJson(next.checks);
  }
  async function commit(row,turn,active){
    if(turn.saved||turn.saving||!turn.draft||!active())return;
    const d=turn.draft,company=companyId;
    const entry={...turn.ref,...d,action:d.action.trim(),state:'open',result:'',date:reportToday(),at:new Date().toISOString()};
    if(!entry.action||entry.action.length>500)throw Error('请填写 1 至 500 字的复查事项。');
    if(!/^\d{4}-\d\d-\d\d$/.test(entry.review)||!Number.isFinite(Date.parse(entry.review))||
      new Date(entry.review).toISOString().slice(0,10)!==entry.review||entry.review<reportToday())throw Error('请选择今天或之后的复查日期。');
    if(!entry.owner)throw Error('请选择本项目已登记的跟进人。');
    turn.saving=true;
    try{
      await recheck(row,turn);
      const save=async()=>{
        if(!active()||!current(row,turn)||turn.draft!==d)throw changed();
        const stored=databaseRecords('demands'),target=stored.find(r=>r.id===row.id);
        if(!target||target.archived||!canRecordExperiment(target))throw changed();
        if(!projectReferenceOwners(target).some(p=>p.id===entry.owner))throw Error('跟进人已不在项目名单，请重新选择。');
        const refs=demandReferences(target),prior=refs.find(r=>sameTask(r,entry));
        if(!prior)await persistReferences(company,stored,target,[...refs,entry]);
        turn.saved=prior||entry;turn.duplicate=!!prior;delete turn.draft;
      };
      if(demoMode&&globalThis.navigator?.locks)await navigator.locks.request('flowdesk-demo-references/'+company+'/'+row.id,save);
      else await save();
    }finally{turn.saving=false;}
  }
  function markup(row,turn,index,link){
    if(!row||turn.guard.account!==ProjectSpace.userKey()||row.id!==turn.guard.project)return '';
    const ref=turn.ref,d=turn.draft,saved=turn.saved;
    const period=ref.period&&referencePeriodText(ref.period);
    const scope=[turn.scope,referenceScopeLabel(ref),period].filter(Boolean).join(' · ');
    const groups=turn.groups;
    const values=groups?.length?groups.map(g=>'<div class="pc-caption"><strong>'+esc(g.headline)+'</strong><span>'+esc(g.values)+'</span></div>'+
      (g.review?'<small>'+esc(g.review)+'</small>':'')).join(''):'<p>'+esc(referenceHeadline(ref))+'</p>';
    const result='<section>'+values+'<details><summary>查看实验依据</summary>'+referencePreview(ref.lines)+'</details>'+
      '<small>'+esc(scope)+'</small></section>';
    if(saved)return result+'<section><strong>'+(turn.duplicate?'已有相同复查':'已保存实验复查')+'</strong>'+
      '<p>'+esc([saved.review,assignmentDisplay(saved.owner),saved.action].join(' · '))+'</p>'+
      '<div class="pi-reference">'+link('查看跟进',ProjectSpace.path(row,'follow','r-'+saved.id))+
      '<button type="button" class="scene-link" data-edit-reference="'+esc(saved.id)+'" data-row="'+row.id+'" data-intent="cite">引用到报告</button></div></section>';
    if(!current(row,turn))return '<small>项目已更新，请重新提问。</small>';
    if(!d)return result+(turn.cancelled?'<small>已取消，未保存跟进。</small>':'')+
      link('查看实验',ProjectSpace.path(row,'experiments'));
    const people=projectReferenceOwners(row);
    return result+'<section data-pc-review="'+index+'"><label><strong>复查草稿 · '+esc(row.title)+'</strong>'+
      '<input name="action" aria-label="跟进事项" maxlength="500" value="'+esc(d.action)+'"></label>'+
      '<div class="pi-fields"><label>跟进人'+referenceOwnerSelect(row,d.owner)+'</label>'+
      '<label>复查日期<input name="review" type="date" min="'+reportToday()+'" value="'+esc(d.review)+'"></label></div>'+
      '<footer><small>'+(people.length?'站内复查 · 项目成员可见':'请先为需求分配已登记的负责人或研发。')+'</small>'+
      '<div class="pi-reference"><button type="button" class="scene-link" data-cancel-review>取消</button>'+
      '<button type="button" class="primary" data-confirm-review'+(!people.length?' disabled':'')+'>确认跟进</button></div></footer><small role="alert"></small></section>';
  }
  function bind(root,memory,row,redraw){
    for(const panel of root.querySelectorAll('[data-pc-review]')){
      const turn=memory[Number(panel.dataset.pcReview)].experiment;
      const active=()=>root.contains(panel)&&!!panel.closest('dialog[open]')&&turn.guard.account===ProjectSpace.userKey();
      const fields=[...panel.querySelectorAll('input,select')];
      const edit=()=>{if(turn.draft&&!turn.saving)for(const el of fields)turn.draft[el.name]=el.value;};
      panel.oninput=panel.onchange=edit;
      panel.querySelector('[data-cancel-review]').onclick=()=>{
        if(!active()||turn.saving)return;
        delete turn.draft;turn.cancelled=true;redraw();
      };
      const confirm=panel.querySelector('[data-confirm-review]');
      confirm.onclick=async()=>{
        if(!active()||confirm.disabled||turn.saving)return;
        edit();confirm.disabled=true;panel.inert=true;
        const error=panel.querySelector('[role=alert]');
        error.textContent='核对实验依据…';
        try{
          await commit(row,turn,active);
          if(!active())return;
          redraw();
          if(turn.saved&&!turn.duplicate){
            workReportView.drafts.clear();
            const page=ProjectSpace.route(location.hash);
            if(page&&Number(page[1])===row.id&&!['docs','memory'].includes(page[2])&&!document.querySelector('.vw-editor,.vm-dialog[open]'))ProjectSpace.render();
          }
        }catch(e){
          if(active()){
            error.textContent=e.message;
            if(e.staleProject||[401,403,404,409].includes(e.status))panel.closest('.pc-assistant').textContent='项目或实验依据已变化，未保存。请刷新后重新提问。';
          }
        }finally{panel.inert=false;confirm.disabled=false;}
      };
    }
  }
  // No result request while typing. The operator opts in per turn, and
  // changing the question or model invalidates that material.
  function attachment(root,row,preview,notice,refresh){
    const option=root.querySelector('[data-pc-result-option]'),box=option.querySelector('input');
    let plan,sample,seq=0;
    const reset=()=>{seq++;box.checked=false;sample=null;preview.close();preview.caption();};
    box.onchange=async()=>{
      if(!box.checked||!plan){reset();notice('');refresh();return;}
      const token=++seq;
      const active=()=>seq===token&&root.contains(box)&&!!box.closest('dialog[open]');
      notice('正在核对报告…');refresh();
      try{
        const value=await read(row,plan);
        if(!active())return;
        sample=value;notice('');refresh();preview.show();
      }catch(e){
        if(active()){reset();refresh();notice(e.message,true);}
      }
    };
    return {reset,checked:()=>box.checked,
      loading:()=>box.checked&&!sample,
      sync(next){
        if(!!next!==!!plan)preview.close();
        if(box.checked&&plan?.question!==next?.question){reset();notice('');}
        plan=next;option.hidden=!next;preview.caption();
      },
      selection(){
        if(!box.checked)return {};
        if(!sample)throw Object.assign(Error('实验依据正在核对，请稍后发送。'),{notSent:true});
        return {experiment:sample,question:plan.question};
      }};
  }
  return {parse,draft,current,read,prepare,recheck,compare,commit,markup,bind,evidence,sameTask,attachment};
})();
