'use strict';

// A report quotes a dated observation. Updating the observation creates a new report version.
function demandReferences(row){
  if(!row||row.visibility==='private')return [];
  if(typeof demoMode!=='undefined'&&demoMode){
    const raw=localStorage.getItem('flowdesk-demo-references/'+companyId+'/'+row.id);
    if(raw)return JSON.parse(raw);
  }
  return row.reportReferences||[];
}
function referenceLink(row,ref){
  const p=new URLSearchParams({source:ref.source,method:ref.method,ref:ref.id,at:ref.at});
  for(const place of ref.places)p.append('placement',place);
  return '#experiments/'+row.id+'/'+ref.segment+'?'+p;
}
// Persist portable fragments. Resolve them against the active deployment only at export.
function reportShareLink(fragment){
  const url=new URL(window.location.href);
  url.search='';url.username='';url.password='';
  if(typeof companyId!=='undefined'&&companyId!=='default')url.searchParams.set('company',companyId);
  if(typeof demoMode!=='undefined'&&demoMode)url.searchParams.set('demo','hive');
  url.hash=fragment;
  return url.href;
}
function reportShareMarkdown(markdown){
  return markdown.replace(/^(\[核对实验引用\]\()(#experiments\/\d+\/\d+\?[^\s()]+)(\))$/gm,
    (_line,left,fragment,right)=>left+reportShareLink(fragment)+right);
}
function referenceText(ref){
  return [ref.date+' 引用','第 '+ref.segment+' 段',ref.source==='external'?'外部取数':'工作区数据',ref.method==='did'?'DID':'普通分析',
    ref.places.join('、'),ref.period&&('引用周期 '+ref.period.start+' 至 '+ref.period.through),...ref.lines.map(line=>line.replaceAll('（SID ）','（当时未记录 SID）')),ref.action&&['跟进 '+ref.action,'负责人 '+(assignmentDisplay(ref.owner)||'未分配'),'复查 '+ref.review,referenceStatusNames[referenceState(ref)],ref.result&&('最近进展 '+activityDayFormat.format(new Date(ref.at))+' '+ref.result)].filter(Boolean).join(' · ')].filter(Boolean).join(' ｜ ');
}
function referenceState(ref){
  return ref.state|| (ref.result?'done':'open');
}
const referenceStatusNames={open:'待处理',waiting:'等待回复',done:'已完成'};
function referenceAt(ref,through,cutoff=Infinity){
  const versions=[...(ref.previous||[]),ref];
  return versions.findLast(v=>Date.parse(v.at)<=cutoff&&activityDayFormat.format(new Date(v.at))<=through&&(!v.period||v.period.through<=through));
}
function referenceWeek(ref,period){
  const updated=activityDayFormat.format(new Date(ref.at));
  return ref.week&&(ref.date>=period.start&&ref.date<=period.through||ref.action&&updated>=period.start&&updated<=period.through);
}
function standupReferences(row,context){
  const until=Date.parse(context.cutoff||context.date+'T23:59:59+08:00');
  return demandReferences(row).map(ref=>referenceAt(ref,context.date,until)).filter(ref=>{
    if(!ref)return false;
    const saved=Date.parse(ref.at);
    if(!ref.meeting||saved>until)return false;
    const changed=context.since?saved>Date.parse(context.since):activityDayFormat.format(new Date(saved))>=(context.pendingStart||context.date);
    return changed||Boolean(ref.action&&referenceState(ref)!=='done'&&ref.review<=context.date);
  });
}
function workspaceReferenceLines(stage,period){
  const lines=[];
  for(const group of standupCurrentGroups(stage)){
    if(period){
      const days=groupDays(stage,group,period),reading=periodReading(stage,group,'cost',days);
      lines.push([group.name,'SID '+group.controlSid+' / '+group.sid,period.start+' 至 '+period.through,reading?reading.kind+' · '+reading.comparison+' '+groupNumber(reading.change,'%',true):'等待完整日'].join(' · '));
    }else{
      const result=standupGroup(stage,group,reportToday());
      lines.push([result.summary,result.pair,result.range].filter(Boolean).join(' · '));
    }
  }
  if(!period){const evidence=standupEvidence(stage,reportToday());if(evidence)lines.push(evidence);}
  return lines.length?lines:['暂无完整日分组数据'];
}
function referenceSummary(row,stage,container,period=null){
  const scope=reportPlacementScope(companyId,row.id,stage);
  const external=container.querySelector('.placement-report-stack:not([hidden])');
  const method=experimentAnalysisMethod;
  let observation='',windowSpec,groupKeys;
  const lines=[],checks=[];
  if(external){
    for(const el of external.querySelectorAll('external-experiment')){
      if(period&&el.pages?.length)throw Error('请返回最近日期后再按本周统计');
      lines.push(...el.citationLines(method,period));checks.push({place:el.placement||'',before:el.pages?.at(-1)||'',reference:el.querySelector('[data-external-control="reference"]')?.value||el.reference||'',pair:el.querySelector('[data-external-control="did-pair"]')?.value||el.didPair||'',did:el.did||null,version:el.data?.configVersion||'',value:referenceFreshness(el.data,period,method)});
    }
  }else{
    const scoped=workspacePlacementStage(stage,scope);
    groupKeys=referenceGroupKeys(scoped);
    if(method==='did'){
      const w=currentDidWindow(scoped);
      if(!w||!validDidWindow(w))throw Error('请先配置 DID 时间窗口');
      const select=container.querySelector('[data-did-result]:not([hidden])');
      windowSpec={...w};const key=select?.dataset.observation;observation=key||w.observationSource||'';
      const arms=knownArms(scoped);
      if(arms.length)lines.push(arms.map(a=>a.name+(a.sid?'（SID '+a.sid+'）':'（未记录 SID）')).join(' / '));
      lines.push(didReportLine({...scoped,id:row.id},key?{...w,observationSource:key}:w,reportToday()));
    }else{
      lines.push(...workspaceReferenceLines(scoped,period));
    }
  }
  return {segment:stage.number,places:scope.selected,source:external?'external':'workspace',method,lines,checks,period,observation,...(groupKeys?{groupKeys}:{}),...(windowSpec?{windowSpec}:{})};
}
function referenceGroupKeys(stage){
  return standupCurrentGroups(stage).map(g=>JSON.stringify([g.placement||'',g.controlSid,g.sid])).sort();
}
function referenceContext(ref){return JSON.stringify([ref.segment,ref.source,ref.method,[...ref.places].sort()]);}
function referenceToolbar(row,stage){
  if(row.visibility==='private'||workspaceState?.access?.restricted)return '';
  const saved=demandReferences(row).filter(r=>r.segment===stage.number);
  const [path,query]=window.location.hash.split('?'),params=new URLSearchParams(query);
  const review=path==='#experiments/'+row.id+'/'+stage.number&&params.has('ref')?'<reference-comparison data-row="'+row.id+'" data-segment="'+stage.number+'" data-ref="'+esc(params.get('ref'))+'" data-at="'+esc(params.get('at')||'')+'"></reference-comparison>':'';
  return review+'<div class="exp-actions report-reference-actions"><button type="button" class="outline" data-cite-experiment="'+row.id+'" data-segment="'+stage.number+'">'+(saved.length?'新增另一条引用或跟进':'引用与跟进')+'</button>'+
    (saved.length?'<details><summary>已记录（'+saved.length+'）</summary>'+saved.map(r=>'<p>'+esc(r.date+' · '+referenceText(r))+' <button type="button" class="scene-link" data-edit-reference="'+esc(r.id)+'" data-row="'+row.id+'">编辑记录</button></p>').join('')+'</details>':'')+'</div>';
}
function projectReferenceOwners(row){
  const ids=new Set([...storedDemandOwners(row),...(row.engineers||[])]);
  return assignmentPeople().filter(p=>ids.has(p.id));
}
function referenceOwnerSelect(row,selected){
  const people=projectReferenceOwners(row);
  return '<select name="owner"><option value="">选择项目参与人</option>'+people.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===selected?'selected':'')+'>'+esc(p.label)+'</option>').join('')+
    (selected&&!people.some(p=>p.id===selected)?'<option selected value="'+esc(selected)+'">'+esc(assignmentDisplay(selected))+'（历史分配）</option>':'')+'</select>';
}
function openReference(row,ref,sample=null,weekly=null){
  if(!row||(!ref&&!sample)||row.visibility==='private'||workspaceState.access?.restricted)return;
  const base=ref?JSON.stringify(ref):null,company=companyId;
  const noteKey=activityUuid();
  const data=sample||ref;
  const proposed=ref?.period&&weekly?weekly:sample;
  const changed=ref&&proposed&&JSON.stringify(ref.lines)!==JSON.stringify(proposed.lines);
  openDialog(dhead(ref?'编辑实验记录':'引用实验结果与跟进',row.title)+'<form id="report-reference-form"><div class="dbody">'+
    '<p>'+esc('第 '+data.segment+' 段 · '+(data.source==='external'?'外部取数':'工作区数据')+' · '+data.places.join('、'))+'</p>'+
    (weekly?'<label class="field">引用周期<select name="period"><option value="stage">当前实验结果</option><option value="week" '+(ref?.period?'selected':'')+'>本周完整日 · '+esc(weekly.period.start+' 至 '+weekly.period.through)+'</option></select></label>':'')+
    '<details><summary>查看引用数据</summary><div data-ref-lines>'+data.lines.map(line=>'<p>'+esc(line)+'</p>').join('')+'</div></details>'+
    (changed?'<label><input type="checkbox" name="refresh"> 有新数据，更新草稿引用</label>':'')+
    '<fieldset><legend>引用到</legend><label><input name="meeting" type="checkbox" '+(!ref||ref.meeting?'checked':'')+'> 日会</label>　<label><input name="week" type="checkbox" '+(!ref||ref.week?'checked':'')+'> 本周周报</label></fieldset>'+
    '<label class="field">跟进事项<textarea name="action" maxlength="500" placeholder="例如：核对零消耗当天的计费">'+esc(ref?.action||'')+'</textarea></label>'+
    '<div class="formgrid"><label class="field">负责人'+referenceOwnerSelect(row,ref?.owner||projectReferenceOwners(row)[0]?.id||'')+'</label><label class="field">复查日期<input name="review" type="date" value="'+esc(ref?.review||revDay(reportToday(),1))+'"></label></div>'+
    ('<p class="settings-help">复查负责人从已登记的需求负责人和研发中选择。其他成员可由项目负责人代跟进。</p>')+
    (ref?.action?'<label class="field">跟进状态<select name="taskState">'+Object.entries(referenceStatusNames).map(([k,v])=>'<option value="'+k+'" '+(referenceState(ref)===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label><label class="field">追加进展<textarea name="note" maxlength="500"></textarea></label>'+(ref.notes||[]).map(n=>'<p>'+esc(activityDayFormat.format(new Date(n.at))+' · '+n.text)+'</p>').join('')+(!ref.notes?.length&&ref.result?'<p>'+esc(ref.result)+'</p>':''):'')+
    '<p role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary">保存记录</button></div></form>');
  const form=document.getElementById('report-reference-form');
  function selectedSample(){return weekly&&form.elements.period.value==='week'?weekly:sample;}
    const preview=()=>{
    const source=ref&&!form.elements.refresh?.checked&&(!weekly||!!ref.period===(form.elements.period.value==='week'))?ref:selectedSample()||data;
    form.querySelector('[data-ref-lines]').innerHTML=source.lines.map(l=>'<p>'+esc(l)+'</p>').join('');
  };
  if(weekly)form.elements.period.onchange=preview;
  if(form.elements.refresh)form.elements.refresh.onchange=preview;
  preview();
  form.onsubmit=async event=>{
    event.preventDefault();const f=form.elements,submit=form.querySelector('.primary');if(submit.disabled)return;submit.disabled=true;
    try{
      if(company!==companyId)throw Error('公司空间已切换');
      const stored=databaseRecords('demands'),current=stored.find(r=>r.id===row.id);
      if(!current||current.visibility==='private')throw Error('需求已不可用');
      const refs=demandReferences(current),old=refs.find(r=>r.id===ref?.id);
      const action=f.action.value.trim(),owner=action?f.owner.value:'',review=action?f.review.value:'';
      if(action&&(!owner||!review))throw Error('请为跟进事项选择负责人和复查日期');
      if(!action&&!f.week.checked&&!f.meeting.checked)throw Error('请选择引用目标或填写跟进事项');
      if(owner&&owner!==old?.owner&&!projectReferenceOwners(current).some(p=>p.id===owner))throw Error('请选择本需求已登记的负责人或研发');
      const note=f.note?.value.trim();
      if(ref?.action&&note&&action===ref.action&&owner===ref.owner&&review===ref.review&&f.week.checked===ref.week&&f.meeting.checked===ref.meeting&&
          !f.refresh?.checked&&(!weekly||!!ref.period===(f.period.value==='week'))){
        const edit={id:row.id,ref:ref.id,key:noteKey,owner,action,note,state:f.taskState.value,expectedState:referenceState(ref)};
        if(demoMode){
          const key='flowdesk-demo-references/'+company+'/'+row.id;
          const append=()=>localStorage.setItem(key,JSON.stringify(FlowFollowup.append({...current,reportReferences:demandReferences(current)},edit).reportReferences));
          if(globalThis.navigator?.locks)await navigator.locks.request(key,append);else append();
        }else{
          await workspaceRequest('POST',{appendFollowup:edit});
          if(company!==companyId)return;
          try{await refreshReportingWorkspace();}
          catch{workReportView.drafts.clear();dialog.close();toast('跟进已保存，刷新页面可查看最新记录。');return;}
        }
        workReportView.drafts.clear();dialog.close();render();toast('跟进已保存');return;
      }
      if((old?JSON.stringify(old):null)!==base)throw Error('记录已更新，请重新打开核对');
      const now=new Date().toISOString(),next={...(old&&!f.refresh?.checked&&(!weekly||!!old.period===(f.period.value==='week'))?old:(selectedSample()||data)),id:old?.id||activityUuid(),date:old?.date||reportToday(),at:now,
        action,owner,review,result:action?(f.note?.value.trim()||old?.result||''):'',state:f.taskState?.value||'open',week:f.week.checked,meeting:f.meeting.checked};
      if(old){
        const {previous=[],notes,...snapshot}=old;
        next.previous=previous.slice();
        next.previous.push(snapshot);
        next.notes=notes?[...notes]:old.result?[{at:old.at,text:old.result}]:[];
        if(f.note?.value.trim())next.notes.push({at:now,text:f.note.value.trim()});
      }
      const updated=old?refs.map(r=>r.id===old.id?next:r):[...refs,next];
      if(demoMode)localStorage.setItem('flowdesk-demo-references/'+company+'/'+row.id,JSON.stringify(updated));
      else{await writeCollections({demands:stored.map(r=>r.id===row.id?{...r,reportReferences:updated}:r)});updateRowsFromDatabase();}
      workReportView.drafts.clear();dialog.close();render();toast('实验记录已保存');
    }catch(e){form.querySelector('[role=alert]').textContent=e.message;}finally{submit.disabled=false;}
  };
}
document.addEventListener('click',e=>{
  if(e.target.closest('[data-open-reference]')&&dialog.open)dialog.close();
  const button=e.target.closest('[data-cite-experiment],[data-edit-reference]');if(!button)return;
  const row=rows.find(r=>r.id===Number(button.dataset.citeExperiment||button.dataset.row));if(!row)return;
  const ref=demandReferences(row).find(r=>r.id===button.dataset.editReference);
  const detail=button.closest('.exp-detail');
  try{
    let sample=null,weekly=null;
    if(detail){
      const stage=allSegments(row).find(s=>s.number===Number(button.dataset.segment||ref?.segment));
      if(stage){sample=referenceSummary(row,stage,detail);if(ref&&referenceContext(ref)!==referenceContext(sample))sample=null;
        const period=workPeriod('week',ref?.date||reportToday(),revDay(reportToday(),-1));
        if(sample&&sample.method==='ordinary'&&period.days>0&&!Array.from(detail.querySelectorAll('external-experiment')).some(el=>el.pages?.length))weekly=referenceSummary(row,stage,detail,{start:period.start,through:period.through});
      }
    }
    openReference(row,ref,sample,weekly);
  }catch(err){
    if(ref)openReference(row,ref);
    toast(err.message);
  }
});
function referenceTasks(owner){
  return rows.filter(row=>!row.archived).flatMap(row=>demandReferences(row).filter(r=>r.action&&(!owner||owner===r.owner)).map(r=>({row,r})));
}
function referenceBucket(ref,today){return referenceState(ref)==='done'?'handled':ref.review<=today?'today':'waiting';}
function referenceInboxItem({row,r},today){
  return {key:'ref/'+row.id+'/'+r.id,kind:'reference',sourceLabel:'实验复查',refId:r.id,demandId:row.id,segment:r.segment,title:r.action,owner:r.owner,
    status:referenceState(r)==='done'?'done':'open',bucket:referenceBucket(r,today),when:'复查 '+r.review,reason:[referenceStatusNames[referenceState(r)],r.result].filter(Boolean).join(' · ')};
}
function workInboxItems(now=Date.now()){
  const normal=assistantCurrent(now);
  if(!canUseWorkAssistant())return normal;
  const today=new Date(Number(now)+8*3600000).toISOString().slice(0,10);
  return [...referenceTasks(assistantOwner()).sort((a,b)=>a.r.review.localeCompare(b.r.review)).map(t=>referenceInboxItem(t,today)),...normal];
}
function assistantReferenceList(tab,tasks){
  if(!tasks.length)return '';
  tasks.sort((a,b)=>a.r.review.localeCompare(b.r.review));
  return '<section class="pool"><h3>实验复查（'+tasks.length+'）</h3>'+tasks.map(({row,r})=>'<p><a href="'+esc(referenceLink(row,r))+'">'+esc(row.title+' · 第 '+r.segment+' 段')+'</a>　'+esc(referenceStatusNames[referenceState(r)]+' · '+r.action+' · '+assignmentDisplay(r.owner)+' · '+r.review+(r.result?' · '+r.result:''))+' <button class="outline" data-edit-reference="'+esc(r.id)+'" data-row="'+row.id+'">记结果</button></p>').join('')+'</section>';
}

function referenceFreshness(data,period=null,method='ordinary'){
  const days=(data?.days||[]).filter(d=>!period||d.date>=period.start&&d.date<=period.through)
    .map(({date,status,groups,control,treatment})=>({date,status,groups,control,treatment}))
    .sort((a,b)=>a.date.localeCompare(b.date));
  const latest=days.findLast(d=>d.status==='ready')?.date||'';
  const arms=(data?.arms||[]).map(({id,role,sids})=>({id,role,sids:[...(sids||[])].sort()})).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const content=[data?.enabled,data?.configVersion,data?.aggregation,arms,method==='did'?data?.didWindow:null,days,
    period?null:[...(data?.periodGroups||[])].sort((a,b)=>String(a.id).localeCompare(String(b.id))||a.split-b.split)];
  const stable=JSON.stringify(content,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)
    ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value);
  let hash=2166136261;
  for(let i=0;i<stable.length;i++)hash=Math.imul(hash^stable.charCodeAt(i),16777619);
  return ['v2',latest,(hash>>>0).toString(16)].join('/');
}
async function referenceSourceData(company,row,stage,ref,place,before=''){
  if(demoMode){
    const demo=demoExternalSnapshot(row,stage,true,ref.method==='did');
    return demo?.byPlacement?.[place]||demo;
  }
  if(!before&&ref.period&&ref.method==='ordinary')before=revDay(ref.period.through,1);
  const params={id:row.id,segment:ref.segment,placement:place,...(before?{before}:{}),...(ref.method==='did'?{view:'did'}:{})};
  const data=await externalRequest(company,params);
  if(ref.method==='did'){
    let before=data.older;
    while(before){
      const page=await externalRequest(company,{...params,before});
      if(page.configVersion!==data.configVersion||page.lastSuccess!==data.lastSuccess||page.older&&page.older>=before)throw Error('数据正在更新');
      data.days=[...page.days,...data.days];before=page.older;
    }
  }
  return data;
}
function referenceCheckLink(row,ref){
  return '<a class="scene-link" data-open-reference href="'+esc(referenceLink(row,ref))+'">核对引用 · 第 '+ref.segment+' 段</a> '+
    '<reference-freshness data-id="'+row.id+'" data-ref="'+esc(ref.id)+'" data-at="'+esc(ref.at)+'" role="status" style="display:inline-block;min-width:1px;min-height:1em"></reference-freshness>';
}
if(typeof customElements!=='undefined'){
  class ReferenceComparison extends HTMLElement{
    async connectedCallback(){
      const company=companyId,row=rows.find(r=>r.id===Number(this.dataset.row));
      const saved=demandReferences(row).find(r=>r.id===this.dataset.ref);
      const ref=saved&&[saved,...(saved.previous||[])].find(r=>r.at===this.dataset.at&&r.segment===Number(this.dataset.segment));
      if(!ref){this.textContent='这次引用的版本已不可用。';return;}
      const stage=allSegments(row).find(s=>s.number===ref.segment);
      const list=lines=>lines.map(line=>'<p>'+esc(line)+'</p>').join('');
      const period=ref.period?ref.period.start+' 至 '+ref.period.through:ref.method==='did'?'DID 观测窗口':'分段累计';
      this.innerHTML='<section class="pool"><h3>核对实验引用 · '+esc(period)+'</h3><div class="citation-comparison"><div><h4>引用时 · '+esc(activityDayFormat.format(new Date(ref.at)))+'</h4>'+list(ref.lines)+'</div><div><h4>当前同口径数据</h4><div role="status">正在核对…</div></div></div></section>';
      const output=this.querySelector('[role=status]');
      try{
        const scope=reportPlacementScope(company,row.id,stage);
        if(ref.places.some(p=>!scope.options.includes(p)))throw Error('原版位已变更，无法按原口径比较。');
        let lines;
        if(ref.source==='workspace'){
          const scoped=workspacePlacementStage(stage,{...scope,selected:ref.places});
          if(ref.groupKeys&&JSON.stringify(ref.groupKeys)!==JSON.stringify(referenceGroupKeys(scoped)))throw Error('此分段的 SID 分组已变更。');
          if(ref.method==='ordinary')lines=workspaceReferenceLines(scoped,ref.period);
          else{
            if(!ref.windowSpec)throw Error('旧引用未记录完整 DID 窗口，可查看左侧留存结果。');
            const w={...ref.windowSpec,observationSource:ref.observation};
            if(w.observationSource&&w.observationSource!=='daily'&&!didSources(scoped,w).some(o=>o.key===w.observationSource))throw Error('原比较组已变更。');
            lines=[didReportLine({...scoped,id:row.id},w,reportToday())];
          }
        }else{
          const pairs=await Promise.all((ref.checks||[]).map(async check=>{
            const data=await referenceSourceData(company,row,stage,ref,check.place,check.before);
            if(!data?.enabled||check.place&&data.placement!==check.place||check.version&&check.version!==data.configVersion)throw Error('数据源或分段配置已变更，无法按原口径比较。');
            if(ref.method==='did'&&!check.did)throw Error('旧引用未记录完整 DID 窗口，可查看左侧留存结果。');
            return customElements.get('external-experiment').citationLines({data,placement:check.place,reference:check.reference,did:check.did,didPair:check.pair},ref.method,ref.period);
          }));
          lines=pairs.flat();
        }
        if(output.isConnected&&company===companyId)output.innerHTML=list(lines);
      }catch(err){if(output.isConnected&&company===companyId)output.textContent=err.message;}
    }
  }
  customElements.define('reference-comparison',ReferenceComparison);
  class ReferenceFreshness extends HTMLElement{
    connectedCallback(){
      if(typeof IntersectionObserver==='undefined'){this.check();return;}
      this.observer=new IntersectionObserver(entries=>{
        if(entries.some(entry=>entry.isIntersecting)){this.observer.disconnect();this.check();}
      });
      this.observer.observe(this);
    }
    disconnectedCallback(){this.observer?.disconnect();}
    async check(){
      const company=companyId,row=rows.find(r=>r.id===Number(this.dataset.id));
      const saved=demandReferences(row).find(r=>r.id===this.dataset.ref);
      const ref=saved&&[saved,...(saved.previous||[])].find(v=>v.at===this.dataset.at);
      const stage=row&&allSegments(row).find(s=>s.number===ref?.segment);
      if(!stage||!ref)return;
      try{
        let changed=false;
        if(ref.source==='external'&&Array.isArray(ref.checks)){
          const changes=await Promise.all(ref.checks.map(async check=>{
            const data=await referenceSourceData(company,row,stage,ref,check.place,check.before);
            if(!data?.enabled)throw Error('数据源不可用');
            const value=referenceFreshness(data,ref.period,ref.method);
            if(!check.value.startsWith('v2/')){
              const [version,,watermark]=JSON.parse(check.value);
              return version!==(data.configVersion||'')||watermark!==(data.dataThrough||null)?'配置或产出日期已更新':'';
            }
            if(value===check.value)return '';
            const last=value.split('/')[1],old=check.value.split('/')[1];
            return [check.place,last>old?'已有 '+last+' 的完整数据':'引用的分组、指标或产出状态已变化'].filter(Boolean).join(' · ');
          }));
          if(this.isConnected&&company===companyId)this.textContent=changes.filter(Boolean).join('；');
          return;
        }else if(ref.source==='workspace'){
          const scope=reportPlacementScope(company,row.id,stage);
          const scoped=workspacePlacementStage(stage,{...scope,selected:ref.places});
          let lines;
          if(ref.method==='ordinary')lines=workspaceReferenceLines(scoped,ref.period);
          else{
            const w=ref.windowSpec||currentDidWindow(scoped);
            lines=w&&validDidWindow(w)?[didReportLine({...scoped,id:row.id},ref.observation?{...w,observationSource:ref.observation}:w,reportToday())]:[];
          }
          changed=JSON.stringify(lines)!==JSON.stringify(ref.lines);
        }
        if(this.isConnected&&company===companyId)this.textContent=changed?'引用的实验观测已有变化，可重新核对':'';
      }catch{if(this.isConnected)this.textContent='暂时无法核对最新数据';}
    }
  }
  customElements.define('reference-freshness',ReferenceFreshness);
}
