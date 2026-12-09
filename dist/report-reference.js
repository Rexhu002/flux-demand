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
  const p=new URLSearchParams({source:ref.source,method:ref.method});
  for(const place of ref.places)p.append('placement',place);
  return '#experiments/'+row.id+'/'+ref.segment+'?'+p;
}
function referenceText(ref){
  return [ref.date+' 引用','第 '+ref.segment+' 段',ref.source==='external'?'外部取数':'工作区数据',ref.method==='did'?'DID':'普通分析',
    ref.places.join('、'),ref.period&&('引用周期 '+ref.period.start+' 至 '+ref.period.through),...ref.lines,ref.action&&['跟进 '+ref.action,'负责人 '+(assignmentDisplay(ref.owner)||'未分配'),'复查 '+ref.review,ref.result&&'处理结果 '+ref.result].filter(Boolean).join(' · ')].filter(Boolean).join(' ｜ ');
}
function referenceWeek(ref,period){
  const updated=activityDayFormat.format(new Date(ref.at));
  return ref.week&&(ref.date>=period.start&&ref.date<=period.end||ref.action&&updated>=period.start&&updated<=period.end);
}
function standupReferences(row,context){
  const until=Date.parse(context.cutoff||context.date+'T23:59:59+08:00');
  return demandReferences(row).filter(ref=>{
    const saved=Date.parse(ref.at);
    if(!ref.meeting||saved>until)return false;
    const changed=context.since?saved>Date.parse(context.since):ref.date>=(context.pendingStart||context.date);
    return changed||Boolean(ref.action&&!ref.result&&ref.review<=context.date);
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
  const lines=[],checks=[];
  if(external){
    for(const el of external.querySelectorAll('external-experiment')){
      if(period&&el.pages?.length)throw Error('请返回最近日期后再按本周统计');
      lines.push(...el.citationLines(method,period));checks.push({place:el.placement||'',value:referenceFreshness(el.data)});
    }
  }else{
    const scoped=workspacePlacementStage(stage,scope);
    if(method==='did'){
      const w=currentDidWindow(scoped);
      if(!w||!validDidWindow(w))throw Error('请先配置 DID 时间窗口');
      const select=container.querySelector('[data-did-result]:not([hidden])');
      const key=select?.dataset.observation;
      lines.push(didReportLine({...scoped,id:row.id},key?{...w,observationSource:key}:w,reportToday()));
    }else{
      lines.push(...workspaceReferenceLines(scoped,period));
    }
  }
  return {segment:stage.number,places:scope.selected,source:external?'external':'workspace',method,lines,checks,period};
}
function referenceContext(ref){return JSON.stringify([ref.segment,ref.source,ref.method,[...ref.places].sort()]);}
function referenceToolbar(row,stage){
  if(row.visibility==='private'||workspaceState?.access?.restricted)return '';
  const saved=demandReferences(row).filter(r=>r.segment===stage.number);
  return '<div class="exp-actions report-reference-actions"><button type="button" class="outline" data-cite-experiment="'+row.id+'" data-segment="'+stage.number+'">引用与跟进</button>'+
    (saved.length?'<details><summary>已记录（'+saved.length+'）</summary>'+saved.map(r=>'<p>'+esc(r.date+' · '+referenceText(r))+' <button type="button" class="scene-link" data-edit-reference="'+esc(r.id)+'" data-row="'+row.id+'">编辑记录</button></p>').join('')+'</details>':'')+'</div>';
}
function openReference(row,ref,sample=null,weekly=null){
  if(!row||(!ref&&!sample)||row.visibility==='private'||workspaceState.access?.restricted)return;
  const base=ref?JSON.stringify(ref):null,company=companyId;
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
    '<div class="formgrid"><label class="field">负责人'+assignmentSelect(ref?.owner||suggestedReminderOwner(row),!!ref?.owner)+'</label><label class="field">复查日期<input name="review" type="date" value="'+esc(ref?.review||revDay(reportToday(),1))+'"></label></div>'+
    (ref?.action?'<label class="field">处理结果（填写后完成跟进）<textarea name="result" maxlength="500">'+esc(ref.result||'')+'</textarea></label>':'')+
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
      if((old?JSON.stringify(old):null)!==base)throw Error('记录已更新，请重新打开核对');
      const action=f.action.value.trim(),owner=action?f.owner.value:'',review=action?f.review.value:'';
      if(action&&(!owner||!review))throw Error('请为跟进事项选择负责人和复查日期');
      if(!action&&!f.week.checked&&!f.meeting.checked)throw Error('请选择引用目标或填写跟进事项');
      if(owner&&owner!==old?.owner&&!assignmentPeople().some(p=>p.id===owner))throw Error('请选择已登记成员');
      const now=new Date().toISOString(),next={...(old&&!f.refresh?.checked&&(!weekly||!!old.period===(f.period.value==='week'))?old:(selectedSample()||data)),id:old?.id||activityUuid(),date:old?.date||reportToday(),at:now,
        action,owner,review,result:action?f.result?.value.trim()||'':'',week:f.week.checked,meeting:f.meeting.checked};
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
    const existing=ref||demandReferences(row).findLast(r=>sample&&r.date===reportToday()&&referenceContext(r)===referenceContext(sample));
    openReference(row,existing,sample,weekly);
  }catch(err){toast(err.message);}
});
function referenceTasks(owner){
  return rows.flatMap(row=>demandReferences(row).filter(r=>r.action&&(!owner||owner===r.owner)).map(r=>({row,r})));
}
function referenceBucket(ref,today){return ref.result?'handled':ref.review<=today?'today':'waiting';}
function assistantReferenceList(tab,tasks){
  if(!tasks.length)return '';
  tasks.sort((a,b)=>a.r.review.localeCompare(b.r.review));
  return '<section class="pool"><h3>实验复查（'+tasks.length+'）</h3>'+tasks.map(({row,r})=>'<p><a href="'+esc(referenceLink(row,r))+'">'+esc(row.title+' · 第 '+r.segment+' 段')+'</a>　'+esc(r.action+' · '+assignmentDisplay(r.owner)+' · '+r.review+(r.result?' · '+r.result:''))+' <button class="outline" data-edit-reference="'+esc(r.id)+'" data-row="'+row.id+'">记结果</button></p>').join('')+'</section>';
}

function referenceFreshness(data){
  return JSON.stringify([data?.configVersion||'',data?.lastSuccess||null,data?.dataThrough||null]);
}
function referenceCheckLink(row,ref){
  return '<a class="scene-link" data-open-reference href="'+esc(referenceLink(row,ref))+'">核对引用 · 第 '+ref.segment+' 段</a> '+
    '<reference-freshness data-id="'+row.id+'" data-ref="'+esc(ref.id)+'" role="status" style="display:inline-block;min-width:1px;min-height:1em"></reference-freshness>';
}
if(typeof customElements!=='undefined'){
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
      const ref=demandReferences(row).find(r=>r.id===this.dataset.ref);
      const stage=row&&allSegments(row).find(s=>s.number===ref?.segment);
      if(!stage||!ref)return;
      try{
        let changed=false;
        if(ref.source==='external'&&Array.isArray(ref.checks)){
          const demo=demoMode?demoExternalSnapshot(row,stage):null;
          const read=async check=>{
            const data=demoMode?(demo?.byPlacement?.[check.place]||demo):await externalRequest(company,{id:row.id,segment:ref.segment,placement:check.place,...(ref.method==='did'?{view:'did'}:{})});
            return check.value!==referenceFreshness(data);
          };
          changed=(await Promise.all(ref.checks.map(read))).some(Boolean);
        }else if(ref.source==='workspace'&&ref.method==='ordinary'){
          const scope=reportPlacementScope(company,row.id,stage);
          const scoped=workspacePlacementStage(stage,{...scope,selected:ref.places});
          changed=JSON.stringify(workspaceReferenceLines(scoped,ref.period))!==JSON.stringify(ref.lines);
        }
        if(this.isConnected&&company===companyId)this.textContent=changed?'来源有更新，可重新核对':'';
      }catch{if(this.isConnected)this.textContent='暂时无法核对最新数据';}
    }
  }
  customElements.define('reference-freshness',ReferenceFreshness);
}
