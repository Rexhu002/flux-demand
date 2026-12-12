'use strict';

const engineeringRoster = ['杨帆', '顾言', '何川', '苏禾'];
const fieldLabels = {
  planStart: '研发开始', planEnd: '研发结束', experimentId: '实验编号',
  launchDate: '实际上线日', expStart: '实验开始日', expStartMode:'开始日规则', sidStart:'SID 切换日', armDraftStart:'计划切换日', expEnd: '观察结束', primaryMetric: '日报指标',
  unit: '指标单位', control: '对照组数值', treatment: '实验组数值',
  guardrail: '护栏指标与表现', collected: '实际回收日期', source: '数据来源',
  conclusion: '回收结论'
};
const experimentKeys = Object.keys(fieldLabels).filter(k => !['planStart','planEnd'].includes(k));

function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

function exampleSchedule(index, status) {
  if (status === 0) return {};
  const offset = status === 3 ? -17 : status === 2 ? -3 : 2;
  const start = offset + index % 4, end = start + 3 + index % 5;
  const sample = {
    planStart: localDate(dayAt(start)), planEnd: localDate(dayAt(end)),
    engineers: [engineeringRoster[index % 4], engineeringRoster[(index+1) % 4]]
  };
  if (index === 6) Object.assign(sample, {
    experimentId:'DEMO-FREQ-01', primaryMetric:'每千次展示重复曝光数', unit:'次',
    expStart:localDate(dayAt(end + 1)), expEnd:localDate(dayAt(-2)), collected:localDate(dayAt(-1)),
    control:'12', treatment:'10', guardrail:'示例：人均广告收入持平',
    source:'示例实验记录',
    dailyMeasurements:[-4,-3,-2].map((offset,i)=>({
      experimentId:'DEMO-FREQ-01', metric:'每千次展示重复曝光数', unit:'次', date:localDate(dayAt(offset)),
      control:[13,12,12][i], treatment:[12,11,10][i], source:'示例数据', updatedAt:localDate(dayAt(offset+1))+'T12:00:00+08:00'
    })),
    conclusion:'示例：重复曝光减少，继续观察收入护栏。'
  });
  return sample;
}

function engineerOptions(selected = []) {
  return [...new Set([...rows.flatMap(r => r.engineers || []), ...selected])];
}

function storedDemandOwners(row){
  return row?.owners?.length?row.owners:(row?.owner||'').split('、').map(id=>id.trim()).filter(Boolean);
}
function assignmentPeople(){
  if(typeof demoMode==='undefined')return [];
  if(!demoMode)return (workspaceState?.access?.assignmentPeople||[]).filter(p=>p.until==null||p.until>Date.now());
  return teamDemoState().config.members.filter(m=>!m.expiresAt||Date.parse(m.expiresAt)>Date.now())
    .map(m=>({id:m.subject,label:m.displayName||m.subject}));
}
function demandOwners(row){
  const active=new Set(assignmentPeople().map(p=>p.id));
  return storedDemandOwners(row).filter(id=>active.has(id));
}
function demandOwnerText(row){
  const active=new Set(assignmentPeople().map(p=>p.id));
  return storedDemandOwners(row).map(id=>active.has(id)?assignmentDisplay(id):id+'（历史）').join('、')||'未分配';
}
function assignmentDisplay(id){
  return assignmentPeople().find(person=>person.id===id)?.label||id;
}
function assignmentOptions(selected=[],role){
  const people=new Map();
  for(const p of assignmentPeople()){
    const restricted=role&&p.assignableAs&&!p.assignableAs.includes(role);
    if(restricted&&!selected.includes(p.id))continue;
    const label=p.label===p.id?p.id:p.label+'（'+p.id+'）';
    people.set(p.id,label+(restricted?'（历史分配，可移除）':''));
  }
  for(const old of selected)if(old&&!people.has(old))people.set(old,old+'（历史分配）');
  return [...people].sort((a,b)=>a[1].localeCompare(b[1],'zh'));
}
function assignmentSelect(selected='',historical=false){
  return '<select name="owner"><option value="">未分配</option>'+assignmentOptions(historical?[selected]:[]).map(([id,label])=>
    '<option value="'+esc(id)+'" '+(id===selected?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select>';
}
function selectedPeople(fd,field){
  return [...new Set(fd.getAll(field).map(name=>String(name).trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh'));
}
function flowField(r, name, type='text', placeholder='') {
  const value = esc(r?.[name]), label = fieldLabels[name];
  if (type==='textarea') return '<label class="field">'+label+'<textarea maxlength="2000" name="'+name+'" placeholder="'+esc(placeholder)+'">'+value+'</textarea></label>';
  const attrs = type==='number' ? 'step="any"' : 'maxlength="500"';
  return '<label class="field">'+label+'<input name="'+name+'" type="'+type+'" '+attrs+' value="'+value+'" placeholder="'+esc(placeholder)+'"></label>';
}

function personnelReadOnly(){
  return typeof demoMode!=='undefined'&&!demoMode&&typeof workspaceState!=='undefined'&&workspaceState?.access?.canEditDemandPersonnel===false;
}
function personPicker(field,selected){
  const isOwner=field==='owner',key=isOwner?'owner':'engineer',label=isOwner?'负责人':'参与研发';
  if(personnelReadOnly())return '<div class="field">'+label+'</div><p>'+esc(selected.map(assignmentDisplay).join('、')||'未分配')+' · 人员分配只读</p>'+
    selected.map(id=>'<input type="hidden" name="'+field+'" value="'+esc(id)+'">').join('');
  const options=assignmentOptions(selected,isOwner?'owners':'engineers');
  return '<div class="field">'+label+'</div><div id="'+key+'-options" class="people" role="group" aria-label="'+label+'">'+
    options.map(([id,text])=>'<label class="person-choice"><input type="checkbox" name="'+field+'" value="'+esc(id)+'" '+(selected.includes(id)?'checked':'')+'><span>'+esc(text)+'</span></label>').join('')+
    '</div>'+(!assignmentPeople().length?'<p class="settings-help">请先在「成员与权限」登记可分配的成员。</p>':'');

}
function liveOwnerPicker(selected){
  if(demoMode)return personPicker('owner',selected);
  return '<div data-live-owner="'+esc(JSON.stringify(selected))+'" role="group" aria-label="负责人">正在读取当前公司成员…</div>';
}
function showOwnerSetup(form){
  if(!form.dataset?.creating||personnelReadOnly())return;
  const submit=form.querySelector('[type="submit"]');
  const missing=!assignmentOptions([],'owners').length&& !form.querySelector('input[type="hidden"][name="owner"]');
  submit.disabled=missing;
  form.querySelector('[data-owner-setup]')?.remove();
  if(!missing)return;
  const canManage=demoMode||workspaceState.access?.manageMembers;
  const next=canManage?'<a href="#company/access" target="_blank" rel="noopener">登记成员 ↗</a>':'请联系管理员登记成员并确认分配权限。';
  form.querySelector('.demand-edit-body').insertAdjacentHTML('afterbegin',
    '<section class="review-warning" data-owner-setup role="status"><strong>暂无可选负责人</strong>　管理员也需在可分配名单内。'+next+
    '<br>已填写的内容会留在这里。登记完成后，<button type="button" class="scene-link">刷新成员名单</button>。</section>');
  const panel=form.querySelector('[data-owner-setup]');
  panel.querySelector('button').onclick=async event=>{
    const button=event.currentTarget;
    const owner=form.querySelector('[data-live-owner]');
    if(owner){
      button.disabled=true;
      await loadOwnerPicker(owner);
      button.disabled=false;
    }else{
      form.querySelector('.demand-people > div').innerHTML=personPicker('owner',[]);
      refreshNewEngineers(form);
      showOwnerSetup(form);
    }
    if(!submit.disabled){
      form.querySelector('input[name="owner"]')?.focus();
      toast('名单已更新，请选择负责人');
    }else if(!button.disabled)toast('暂无可选负责人，请确认成员登记和分配权限');
  };
}
function refreshNewEngineers(form){
  if(!form.dataset?.creating)return;
  const cell=form.querySelector('.demand-people > div:nth-child(2)');
  const ids=[...cell.querySelectorAll('input:checked')].map(el=>el.value);
  cell.innerHTML=personPicker('engineers',ids.filter(id=>assignmentOptions([],'engineers').some(([key])=>key===id)));
}
async function loadOwnerPicker(host){
  const form=host.closest('form'),company=companyId;
  const submit=form.querySelector('[type="submit"]');
  submit.disabled=true;
  try{
    const res=await fetch('/api/team-access?view=assignment&company='+encodeURIComponent(company),{cache:'no-store'});
    const state=await res.json();
    if(!res.ok||!Array.isArray(state.assignmentPeople))throw Error();
    if(!host.isConnected||company!==companyId)return;
    const pristine=form.id==='reqform'&&form.dataset.initial===demandEditSignature(form);
    workspaceState.access.assignmentPeople=state.assignmentPeople;
    workspaceState.access.assignmentRevision=state.assignmentRevision;
    workspaceState.access.canEditDemandPersonnel=state.canEditDemandPersonnel!==false;
    host.innerHTML=personPicker('owner',JSON.parse(host.dataset.liveOwner));
    refreshNewEngineers(form);
    if(pristine)form.dataset.initial=demandEditSignature(form);
    submit.disabled=false;
    showOwnerSetup(form);
  }catch{
    if(!host.isConnected)return;
    host.innerHTML='读取成员名单失败。<button type="button" class="outline">重试</button>';
    host.querySelector('button').onclick=()=>loadOwnerPicker(host);
  }
}
function workflowForm(r,ownerPicker){
  return '<div class="demand-edit-grid demand-people"><div>'+ownerPicker+'</div><div>'+personPicker('engineers',r?.engineers||[])+'</div></div>'+
    '<div class="demand-edit-grid">'+flowField(r,'planStart','date')+flowField(r,'planEnd','date')+'</div>';
}

function decisionSnapshot(row,outcome,reason,at){
  return {at,outcome,reason,segment:runNumber(row),arms:knownArms(row).map(({role,sid})=>({role,sid})),
    guardrail:row.guardrail||'',metric:demandProfile(row).metricLabel,observations:currentExperimentReadouts(row)};
}
function decisionTimeline(stage){
  const decisions=stage.experimentDecisions||[];
  if(!decisions.length)return '';
  return '<section class="decision-history"><h3>实验决策记录</h3>'+[...decisions].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).map(item=>
    '<details><summary>'+esc(activityDayFormat.format(new Date(item.at))+' · '+item.outcome+' · 第 '+item.segment+' 段')+'</summary><p>'+esc(item.reason)+'</p><p>SID '+esc(item.arms.map(a=>a.sid).join(' / ')||'未标注')+' · 护栏 '+esc(item.guardrail||'未填写')+'</p>'+
    (item.observations.length?item.observations.map(r=>'<p>'+esc([r.group,r.start&&r.start+' 至 '+r.date,r.kind,r.metric,r.comparison,'change' in r?groupNumber(r.change,'%',true):relativeChange(r),r.basis,'对照 '+groupNumber(Number(r.control),r.unit),'实验 '+groupNumber(Number(r.treatment),r.unit)].filter(Boolean).join(' · '))+'</p>').join(''):'<p>记录时暂无完整日观测。</p>')+'</details>').join('')+'</section>';
}
function experimentSettings(row,recovery=false){
  if(recovery){
    const last=row.experimentDecisions?.at(-1);
    const evidence=currentExperimentReadouts(row).map(item=>{
      const delta='change' in item?groupNumber(item.change,'%',true):relativeChange(item);
      const heading=[item.group,item.start&&item.start+' 至 '+item.date,item.kind,item.metric,item.comparison,delta].filter(Boolean).join(' · ');
      const values=['对照 '+groupNumber(Number(item.control),item.unit),'实验 '+groupNumber(Number(item.treatment),item.unit),item.basis].filter(Boolean).join(' · ');
      const secondary=(item.metrics||[]).map(m=>m.label+' '+groupNumber(m.lift,'%',true)).join('　');
      return '<li>'+esc(heading)+'<small class="recovery-values">'+esc(values)+'</small>'+(secondary?'<details><summary>辅助指标</summary><p>'+esc(secondary)+'</p></details>':'')+'</li>';
    }).join('');
    openDialog(dhead('实验回收',row.title)+'<form id="experiment-settings" data-recovery data-row="'+row.id+'" data-run="'+runNumber(row)+'"><div class="dbody"><section class="recovery-evidence"><h3>第 '+runNumber(row)+' 段 · '+esc(demandProfile(row).metricLabel)+'</h3>'+(evidence?'<ul>'+evidence+'</ul>':'<p>暂无完整日观测</p>')+
      (row.guardrail?'<p>护栏 · '+esc(row.guardrail)+'</p>':'')+(last?'<p>最近决策 · '+esc(last.outcome)+' · '+esc(last.reason)+'</p>':'')+'</section>'+
      '<label class="field">本次决策<select name="experimentOutcome"><option value="">'+(last?'沿用已记录决策':'请选择')+'</option><option>继续观察</option><option>放量</option><option>回滚</option></select></label>'+
      '<label class="field">决策理由<input name="decisionReason" maxlength="500" placeholder="记录新决策时填写"></label>'+flowField(row,'collected','date')+
      '<details><summary>回收数值与结论</summary><div class="formgrid">'+flowField(row,'control','number')+flowField(row,'treatment','number')+'</div>'+flowField(row,'conclusion','textarea')+'</details>'+
      '<small>实际完成回收后填写日期，保存后此项将从待回收列表移除。</small><p role="alert" class="exp-error"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary">保存回收记录</button></div></form>');
    return;
  }
  segmentForm(row);
}
document.addEventListener('click',event=>{
  const trigger=event.target.closest('[data-experiment-settings]');
  if(!trigger)return;
  const row=rows.find(r=>r.id===Number(trigger.dataset.experimentSettings));
  if(row&&!row.archived)experimentSettings(row,trigger.hasAttribute('data-recovery-action'));
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id!=='experiment-settings')return;
  event.preventDefault();
  const row=rows.find(r=>r.id===Number(form.dataset.row)),error=form.querySelector('.exp-error');
  if(!row||row.archived||runNumber(row)!==Number(form.dataset.run)){error.textContent='实验分段已变化，请重新打开。';return;}
  const fd=new FormData(form),keys=['collected','control','treatment','conclusion'];
  const values=Object.fromEntries(keys.map(k=>[k,String(fd.get(k)??row[k]??'').trim()]));
  const changed=keys.filter(k=>values[k]!==String(row[k]??''));
  const issue=validateWorkflow({...row,...values},row.sidStart,Object.fromEntries(changed.map(k=>[k,values[k]])));
  if(issue){error.textContent=issue;return;}
  const outcome=String(fd.get('experimentOutcome')||''),reason=String(fd.get('decisionReason')||'').trim();
  if(changed.includes('conclusion')&&!reason){error.textContent='请填写修改回收结论的理由。';return;}
  if(outcome&&!reason){error.textContent='请填写本次决策的理由。';return;}
  if(form.hasAttribute('data-recovery')){
    if(!outcome&&reason&&!changed.includes('conclusion')){error.textContent='请选择与理由对应的决策。';return;}
    if(values.collected>reportToday()){error.textContent='实际回收日期不能晚于今天。';return;}
    if(!outcome&&!values.collected&&!changed.some(k=>['control','treatment','conclusion','collected'].includes(k))){error.textContent='请选择本次决策或填写实际回收日期。';return;}
  }
  if(!changed.length&&!outcome){finishDemandDialog(row.id);return;}
  const now=new Date().toISOString(),next={...row,...values,updated:now,logs:[...row.logs,{at:now,text:[changed.length?'更新实验设置：'+changed.map(k=>fieldLabels[k]).join('、'):'',outcome&&'记录决策：'+outcome].filter(Boolean).join(' · ')}]};
  if(changed.includes('conclusion')){next.conclusionChangeReason=reason;next.conclusionChangeAt=now;}
  if(outcome)next.experimentDecisions=[...(row.experimentDecisions||[]),decisionSnapshot(next,outcome,reason,now)];
  if(await save(rows.map(r=>r.id===row.id?next:r))){finishDemandDialog(row.id);toast([outcome&&'已记录'+outcome,changed.includes('collected')&&values.collected&&'已登记实际回收日期'].filter(Boolean).join(' · ')||'实验设置已保存');}
});

function readWorkflow(fd){
  return {planStart:fd.get('planStart')||'',planEnd:fd.get('planEnd')||'',
    engineers:selectedPeople(fd,'engineers')};
}

function validateWorkflow(obj,sidStart=obj.sidStart,changed=obj) {
  const touches=key=>Object.hasOwn(changed,key);
  if(sidStart && ['launchDate','expEnd','collected'].some(k=>(touches(k)||k!=='launchDate'&&touches('sidStart'))&&obj[k]&&obj[k]<sidStart))
    return '当前段的实验与回收日期不能早于 SID 生效日 '+sidStart+'。';
  for(const {label,fields:[start,end]} of Object.values(ganttStages)){
    if(end&&(touches(start)||touches(end))&&obj[start]&&obj[end]&&obj[end]<obj[start])
      return label+'的结束日期不能早于开始日期。';
  }
  if((touches('collected')||touches('expStart'))&&obj.collected&&obj.expStart&&obj.collected<obj.expStart)
    return '回收日期不能早于实验观察开始日期。';
  return '';
}

function pairDates(start,end) {
  return start && end ? start+' 至 '+end : start ? start+' 起' : end ? '截至 '+end : '待排期';
}

function relativeChange(r) {
  if ([r.control,r.treatment].some(v=>v==null || v==='')) return '';
  const a=Number(r.control), b=Number(r.treatment);
  if (!Number.isFinite(a)||!Number.isFinite(b)) return '';
  if (!a) return '对照值为 0，无法计算相对变化';
  const delta=(b-a)/Math.abs(a)*100;
  return (delta>0?'+':'')+delta.toFixed(2)+'%';
}

function demandExperimentSummary(r){
  const stage=activeSegment(r),live=knownArms(stage),planned=!live.length&&r.experimentArmDraft?.length;
  const arms=planned?r.experimentArmDraft:live;
  const edit=r.archived?'':'<button class="outline" type="button" data-demand-arm-shortcut="'+r.id+'">编辑实验配置</button>';
  const view=hasLinkedExperiment(r)&&!r.archived?'<button class="primary" type="button" data-experiment-link="'+r.id+'" data-run="'+stage.number+'">查看实验数据</button>':'';

  const settings=experimentSetupFacts(stage);
  const counts=arms.length?' · '+arms.filter(a=>a.role==='control').length+' 个对照组 / '+arms.filter(a=>a.role==='treatment').length+' 个实验组':'';
  const state=planned?'计划分组':live.length||r.sid?'第 '+stage.number+' 段':'尚未配置';
  return '<section class="request-config exp-summary-host"><div class="result-heading"><div><h3>实验配置</h3>'+'<span class="arm-status">'+esc(state+counts)+
    (stage.start?' · '+esc(stage.start)+' 生效':'')+(trackPlacements(stage).length?' · '+esc(trackPlacements(stage).join('、')):'')+'</span></div><div class="exp-actions">'+edit+view+'</div></div>'+
    (arms.length?'<details class="config-params"><summary>分组与 SID（'+arms.length+' 组）</summary>'+armOverview(stage,arms)+'</details>':'<p class="exp-note">'+esc(r.sid?'当前 SID '+r.sid+' · 待补充分组映射':'待配置对照组与实验组')+'</p>')+
    (settings?'<details class="config-params"><summary>统计日期与指标</summary>'+settings+'</details>':'')+
    '</section>';
}
function workflowDetail(r,showConfig=true) {
  const stage=activeSegment(r),linked=sidSpendReadings(stage);
  let html=(showConfig?demandExperimentSummary(r):'')+'<div class="result-heading"><h3>实验表现</h3>'+
    '<button class="outline" data-linked-report="'+r.id+'">查看关联日报</button></div>'+decisionTimeline(stage);
  html+=(typeof externalAvailabilityLabel==='function'?externalAvailabilityLabel(r,true):'')+automaticPlacementTotals(stage);
  if(!linked)return html+(hasLinkedExperiment(r)?demandSegmentControls(r,false):'')+'<p class="exp-note">配置对照组和实验组 SID 后，这里会显示匹配的完整日数据。</p>';
  html+='<h4>自动追踪 · 全部完整日</h4>'+demandSegmentControls(r,false);
  for(const reading of currentExperimentReadouts(r)){
    const delta='change' in reading?groupNumber(reading.change,'%',true):relativeChange(reading);
    html+='<p class="exp-note">'+esc([reading.group,reading.start&&reading.start+' 至 '+reading.date,reading.kind,reading.metric,reading.comparison,delta].filter(Boolean).join(' · '))+'</p>';
  }
  if(linked.pending)html+='<p class="exp-note">'+esc(linked.pending)+'</p>';
  html+=workspaceComparisonTables(stage,linked.groups);
  for(const group of linked.groups){
    html+='<details class="demand-group"><summary>'+esc(group.name)+' · 分组指标</summary><p>对照 SID '+esc(group.controlSid)+' / 实验 SID '+esc(group.sid)+'</p>'+
      evidenceMarkup([observationEvidence(stage,group)])+groupTable(stage,group)+'</details>';
  }
  if(linked.uniquePair&&linked.readings.some(r=>!r.metrics))html+=coreMetricTable(stage,null);
  return html;
}

let ganttMonth = reportToday().slice(0,7);

function moveMonth(offset) {
  const [year,month]=ganttMonth.split('-').map(Number);
  ganttMonth=localDate(new Date(year,month-1+offset,1)).slice(0,7); draw();
}

const ganttStages={
  product:{label:'产品方案设计',fields:['productDesignStart','productDesignEnd']},
  technical:{label:'技术/设计方案产出',fields:['technicalDesignStart','technicalDesignEnd']},
  waiting:{label:'待排期',fields:['scheduleQueueDate']},
  dev:{label:'开发中',fields:['planStart','planEnd']},
  exp:{label:'实验中',fields:['expStart','expEnd']},
  end:{label:'已结束',fields:['demandEnd']},
  pause:{label:'暂停',fields:['pauseDate']}
};
function ganttColors(kind){
  if(typeof stateColors==='undefined')return '';
  const [bg,ink]=stateColors[states.indexOf(ganttStages[kind].label)];
  return '--phase-bg:'+bg+';--phase-ink:'+ink+';';
}
function ganttSegment(row){return row.segmentHistory?row.segmentHistory.length+1:row.segment||1;}
function ganttScheduleRow(row){
  const plan=row.ganttExperimentPlan;
  return plan&&plan.segment===ganttSegment(row)?{...row,expStart:plan.start,expEnd:plan.end}:row;
}
function ganttExperimentPatch(row,dates){
  const current=ganttScheduleRow(row);
  return {ganttExperimentPlan:{segment:ganttSegment(row),start:dates.expStart??current.expStart??'',end:dates.expEnd??current.expEnd??''}};
}
function hasGanttStage(row,kind){
  const schedule=kind==='exp'?ganttScheduleRow(row):row;
  return ganttStages[kind].fields.some(key=>schedule[key]);
}
function ganttEditAllowed(row){
  const access=typeof workspaceState==='undefined'?null:workspaceState?.access;
  return !!row&&!row.archived&&!access?.restricted&&!access?.assignedProgress&&!access?.publicReadOnly;
}
function ganttPeriodKey(row,kind){
  const values=ganttStages[kind].fields.map(field=>ganttScheduleRow(row)[field]||'');
  if(kind==='exp')values.push(row.sidStart||'',(row.segmentHistory||[]).length);
  return JSON.stringify(values);
}
function demandPersonCell(row,field,editable=true){
  const engineers=field==='engineers';
  const label=engineers?'研发':'负责人';
  const value=engineers?(row.engineers||[]).map(assignmentDisplay).join('、'):demandOwnerText(row);
  const display=esc(value||'未分配');
  if(!editable||row.archived||personnelReadOnly())return '<span class="person-value" aria-label="'+label+'">'+display+'</span>';
  return '<button type="button" class="person-value" data-person-field="'+field+'" data-person-row="'+row.id+
    '" aria-label="编辑'+label+'：'+display+'" title="'+esc(value||'未分配')+'">'+display+'</button>';
}
function ganttPeople(row,editable=true){
  return '<div class="gperson">'+demandPersonCell(row,'owner',editable)+'</div><div class="gperson">'+demandPersonCell(row,'engineers',editable)+'</div>';
}
function ganttColumn(first,date){
  return Math.round((Date.parse(date)-Date.parse(first))/86400000)+1;
}

function ganttView(data,{readOnly=false,monthKey=ganttMonth,deferred=null}={}) {
  const [year,month]=monthKey.split('-').map(Number);
  const months=[-1,0,1].map(offset=>{
    const key=localDate(new Date(year,month-1+offset,1)).slice(0,7);
    return {key,count:new Date(year,month+offset,0).getDate()};
  });
  const first=months[0].key+'-01',last=months[2].key+'-'+months[2].count;
  const calendar=months.flatMap(({key,count})=>Array.from({length:count},(_,i)=>chinaCalendarDay(key+'-'+String(i+1).padStart(2,'0'))));
  const days=calendar.length;
  const today=reportToday();
  const tracks = r => Object.entries(ganttStages).filter(([kind])=>hasGanttStage(r,kind)).map(([kind,stage])=>{
    const [start,end]=stage.fields;
    const schedule=ganttScheduleRow(r);return [schedule[start],schedule[end||start],kind,stage.label];
  });
  // A date edit also changes updated. Neither value should reposition the row.
  const rank = row => Number.isSafeInteger(row.rank) && row.rank > 0 ? row.rank : Infinity;
  const ordered = [...data].sort((a,b) => rank(a)-rank(b) || a.id-b.id);
  const scheduled=[],noSchedule=[],byRow=new Map();
  for(const r of ordered){
    const periods=tracks(r);
    if(periods.length){byRow.set(r,periods);scheduled.push(r);}
    else noSchedule.push(r);
  }
  const inMonth=([a,b])=>(a||b)<=last && (b||a)>=first;
  const column=date=>Math.max(1,Math.min(days,ganttColumn(first,date)));
  function bar([a,b,kind,label],r,lane) {
    const start=column(a||b), end=column(b||a);
    const milestone=ganttStages[kind].fields.length===1;
    const range=milestone?a:pairDates(a,b), caption=label+' '+range;
    if(readOnly)return '<a draggable="false" href="#demands/'+r.id+'" class="gbar '+kind+(milestone?' gmilestone':'')+'" title="'+esc(caption)+'" aria-label="'+esc(r.title+' '+caption)+'" style="grid-row:'+lane+';grid-column:'+start+' / '+(end+1)+';'+ganttColors(kind)+'">'+(end-start>=2?label:'')+'</a>';
    const edge = side => '<span class="gedge '+side+'" data-edge="'+side+'" aria-hidden="true"></span>';
    const left = a && b && !milestone && a>=first ? edge('start') : '';
    const right = a && b && !milestone && b<=last ? edge('end') : '';
    const position='grid-row:'+lane+';grid-column:'+start+' / '+(end+1)+';';
    const button='<button data-id="'+r.id+'" data-track="'+kind+'" class="gbar '+kind+(milestone?' gmilestone':'')+'" title="'+esc(caption)+'" aria-label="'+esc(r.title+' '+caption)+'" style="'+position+ganttColors(kind)+'">'+left+(end-start>=2?label:'')+right+'</button>';
    if(!ganttEditAllowed(r))return button;
    return button+'<span class="gremove-slot'+(start===end?' short-period'+(start===days?' last-column':''):'')+'" style="'+position+'"><button type="button" class="gremove-period" data-clear-period="'+kind+'" data-demand="'+r.id+
      '" data-period-key="'+esc(ganttPeriodKey(r,kind))+'" aria-label="'+esc('删除「'+r.title+'」的'+caption+'排期')+'" title="删除这段排期">×</button></span>';
  }
  function rankHandle(r){
    return r.archived?'':'<button type="button" class="grank" data-rank-row="'+r.id+'" title="拖动调整需求顺序，或点击填写绝对优先级" aria-label="调整'+esc(r.title)+'的绝对优先级">⠿</button>';
  }
  function row(r) {
    const laneEnds=[];
    const periods=byRow.get(r).sort(([a,b],[c,d])=>(a||b).localeCompare(c||d));
    const bars=periods.map(t=>{
      const start=t[0]||t[1], end=t[1]||t[0];
      let lane=laneEnds.findIndex(previous=>previous<start);
      if(lane<0) lane=laneEnds.length;
      laneEnds[lane]=end;
      return inMonth(t)?bar(t,r,lane+1):'';
    });
    const track='<div class="gtrack" style="--lanes:'+laneEnds.length+'">'+bars.join('')+'</div>';
    const title=esc(r.title);
    if(readOnly)return '<div class="grow gtask"><a class="gname" href="#demands/'+r.id+'">'+title+'</a>'+track+'</div>';
    return '<div class="grow gtask" data-rank-target="'+r.id+'"><div class="gtask-label">'+rankHandle(r)+'<button class="gname" data-id="'+r.id+'" title="'+title+'"><b>'+title+'</b></button></div>'+ganttPeople(r)+track+'</div>';
  }

  // Keep every title and drag target in order. Materialize the expensive controls near the viewport.
  function scheduleRow(r,i){
    if(!deferred||scheduled.length<=80||i<24||typeof IntersectionObserver==='undefined')return row(r);
    const slot=deferred.push(()=>row(r))-1;
    return '<div class="grow gtask" data-rank-target="'+r.id+'" data-gantt-slot="'+slot+'"><button class="gname" data-id="'+r.id+'">'+esc(r.title)+'</button><div class="gtrack"></div></div>';
  }
  const ticks=calendar.map(({date,kind,label,weekday})=>{
    const marker={holiday:'休',makeup:'班'}[kind]||weekday;
    const hint=(date===today?'今天 · ':'')+date+' 星期'+weekday+' · '+label;
    return '<span class="gday '+kind+(date===today?' gtoday':'')+'"'+(date===today?' aria-current="date"':'')+' data-date="'+date+'" title="'+esc(hint)+'" aria-label="'+esc(hint)+'"><b'+(date===today?' class="gdate-current"':'')+'>'+Number(date.slice(-2))+'</b><small>'+marker+'</small></span>';
  }).join('');
  const shading=calendar.map(({kind},i)=>'var(--cal-'+kind+') '+(i/days*100)+'% '+((i+1)/days*100)+'%').join(',');
  const sources=chinaHolidaySources[year];
  const workdays=calendar.filter(d=>d.date.startsWith(monthKey)&&(d.kind==='workday'||d.kind==='makeup')).length;
  const current=calendar.find(d=>d.date===today);
  const todayStyle=current?'--today-index:'+(column(current.date)-1)+';':'';
  const gridOpen='<div class="gantt"'+(current?' data-has-today':'')+' style="'+todayStyle+'--days:'+days+
    ';--focus-days:'+months[1].count+';--calendar-shading:linear-gradient(to right,'+shading+')" data-month="'+monthKey+'">';
  const todayKey=current?'<span class="calendar-today">今天 '+today.slice(5).replace('-','/')+' 周'+current.weekday+' · '+current.label+'</span>':'';
  const calendarKey='<div class="calendar-key" aria-label="中国大陆工作日历"><span>中国大陆工作日历</span>'+todayKey+'<span class="weekend">周末</span><span class="holiday">休 · 放假</span><span class="makeup">班 · 调休上班</span>'+
    (sources?'<span>'+month+' 月 '+workdays+' 个工作日</span>'+sources.map((url,i)=>'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">安排通知'+(sources.length>1?' '+(i+1):'')+'</a>').join(''):'<span>该年度未收录官方安排，仅按星期显示</span>')+'</div>';
  const band='<div class="grow gmonth-row"><div class="gmonth-band">'+months.map(({key,count})=>
    '<span style="grid-column:span '+count+'"><b>'+key.replace('-',' 年 ')+' 月</b></span>').join('')+'</div></div>';
  const backlog=noSchedule.length?'<section class="unscheduled" aria-label="未排期需求"><h3>未排期需求 <small>'+noSchedule.length+' 条</small></h3><div>'+
    noSchedule.map(r=>readOnly?'<a class="backlog-card" href="#demands/'+r.id+'" title="'+esc(r.title)+'">'+esc(r.title)+'</a>':
      '<button type="button" class="backlog-card" data-id="'+r.id+'" data-rank-target="'+r.id+'" title="'+esc(r.title)+'">'+esc(r.title)+'</button>').join('')+'</div></section>':'';
  const empty=scheduled.length?'':'<p class="gempty">当前筛选下没有已排期需求。</p>';
  if(readOnly){
    const monthLink=(offset,label)=>'<a class="outline" href="#demands/gantt/'+localDate(new Date(year,month-1+offset,1)).slice(0,7)+'">'+label+'</a>';
    return '<div class="gtools"><div class="gmonths">'+monthLink(-1,'上个月')+'<strong>'+monthKey+'</strong>'+monthLink(1,'下个月')+'<a class="outline" href="#demands/gantt">本月</a></div></div>'+
      calendarKey+'<section class="gscroll member-gscroll" tabindex="0" aria-label="排期时间轴，可左右滚动">'+gridOpen+band+'<div class="grow ghead"><b>需求名称</b><div class="gticks">'+ticks+
      '</div></div>'+scheduled.map(row).join('')+'</div></section>'+empty+backlog;
  }
  const legend=Object.entries(ganttStages).map(([kind,stage])=>'<button type="button" class="glegend-source" data-legend-node="'+kind+'" style="'+ganttColors(kind)+'" title="拖到需求行的日期，或点击选择需求">'+stage.label+'</button>').join('');
  const heading='<div class="gtools"><div class="gmonths"><button class="outline" data-shift="-1" aria-label="上个月">'+icon('left')+'</button><input type="month" id="gmonth" aria-label="定位月份" value="'+monthKey+'"><button class="outline" data-shift="1" aria-label="下个月">'+icon('right')+'</button><button id="gcurrent" class="outline">本月</button></div><div class="glegend" role="group" aria-label="拖动状态图例安排日期">'+legend+'</div></div>';
  const dropLane = noSchedule.length ? '<div class="grow drop-lane"><b>拖入日期排期</b><div class="schedule-track"></div></div>' : '';
  return heading+calendarKey+'<details class="gantt-help"><summary>排期与删除操作说明</summary><p class="drag-help">'+(noSchedule.length?'拖动未排期需求名称，到日期上排期，到其他名称上排序。':'')+'左右滑动查看相邻月份。拖动 ⠿ 调整需求顺序；将图例拖到需求行的日期格。实验排期只更新计划日期。拖色条中间平移，拖两端调整周期。点色条查看详情，悬停点 × 删除该段排期。</p></details>'+
    '<section class="gscroll" tabindex="0" aria-label="排期时间轴，可左右滚动">'+gridOpen+band+'<div class="grow ghead"><b>需求名称</b><b class="gperson-head">负责人</b><b class="gperson-head">研发</b><div class="gticks">'+ticks+'</div></div>'+scheduled.map(scheduleRow).join('')+dropLane+'</div></section>'+
    empty+backlog;
}

// Keep the selected month in view with adjacent dates ready for scrolling and dragging.
function mountGanttRows(root,deferred){
  if(!deferred.length)return;
  const grid=root.querySelector('.gantt');
  function fill(slot){
    const index=slot.dataset.ganttSlot,render=deferred[index];
    if(!render||!slot.isConnected)return;
    observer.unobserve(slot);
    const focused=slot.contains(document.activeElement);
    slot.insertAdjacentHTML('afterend',render());
    deferred[index]=null;
    const next=slot.nextElementSibling;
    slot.remove();
    if(focused)next.querySelector('.gname')?.focus({preventScroll:true});
  }
  const observer=new IntersectionObserver(entries=>{
    if(!grid.isConnected){observer.disconnect();return;}
    for(const entry of entries)if(entry.isIntersecting)fill(entry.target);
  },{rootMargin:'800px 0px'});
  for(const slot of grid.querySelectorAll('[data-gantt-slot]'))observer.observe(slot);
  grid.addEventListener('focusin',event=>{
    const slot=event.target.closest('[data-gantt-slot]');
    if(slot)fill(slot);
  });
}
function mountGantt(root,changeMonth){
  const scroll=root.querySelector?.('.gscroll');
  const grid=scroll?.querySelector?.('.gantt');
  if(!grid?.dataset?.month)return;
  const ticks=[...grid.querySelectorAll('.gticks > [data-date]')];
  const focus=grid.dataset.month,first=ticks[0].dataset.date;
  const cell=()=>grid.querySelector('.gticks').getBoundingClientRect().width/ticks.length;
  function initialPosition(){
    scroll.scrollLeft=(ganttColumn(first,focus+'-01')-1)*cell();
  }
  if(cell())initialPosition();
  else requestAnimationFrame(()=>{if(scroll.isConnected)initialPosition();});
  let timer;
  scroll.addEventListener('scroll',()=>{
    clearTimeout(timer);
    if(typeof gesture!=='undefined'&&gesture?.active)return;
    timer=setTimeout(()=>{
      if(!scroll.isConnected||!scroll.clientWidth||(typeof gesture!=='undefined'&&gesture))return;
      const unit=cell();if(!unit)return;
      const offset=scroll.scrollLeft/unit;
      const remaining=scroll.scrollWidth-scroll.clientWidth-scroll.scrollLeft;
      const target=offset<2?ticks[0]:remaining<2*unit?ticks.at(-1):null;
      if(!target)return;
      const focused=document.activeElement===scroll;
      const next=changeMonth(target.dataset.date.slice(0,7));
      const nextTicks=next?.querySelectorAll('.gticks > [data-date]');
      if(nextTicks?.length){
        if(focused)next.focus({preventScroll:true});
        const nextUnit=next.querySelector('.gticks').getBoundingClientRect().width/nextTicks.length;
        next.scrollLeft=(ganttColumn(nextTicks[0].dataset.date,first)-1+offset)*nextUnit;
      }
    },160);
  },{passive:true});
}
