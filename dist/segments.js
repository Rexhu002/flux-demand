'use strict';

const segmentFields=['experimentId','primaryMetric','unit','launchDate','expStart','expEnd','control','treatment','guardrail','source','collected','conclusion','conclusionChangeReason','conclusionChangeAt','sidChangeReason','dailyMeasurements','dailyRevisions','didWindows','metricGroups','experimentArms','partitionDelays','experimentDecisions','placements','trackingPlacements','mergeTrackingPlacements','manualWindow','manualObservations','sidDaily'];
let viewingSegment=null;
function runNumber(row){return (row.segmentHistory||[]).length+1}
function segmentLabel(s){
  if(s.experimentArms?.length)return '第 '+s.number+' 段 · '+s.experimentArms.map(a=>a.name+' ('+a.sid+')').join(' / ');
  return '第 '+s.number+' 段 · '+(s.sid?'SID '+s.sid:'原始流量组（未标注 SID）')}
function activeSegment(row){
  return {number:runNumber(row),sid:row.sid||'',start:row.sidStart||'',closed:'',state:row.state,...Object.fromEntries(segmentFields.filter(k=>k in row).map(k=>[k,row[k]]))};
}
function allSegments(row){return [...(row.segmentHistory||[]),activeSegment(row)]}
function switchSegment(row,{sid,original,start,reason,arms,guardrail=row.guardrail||'',expEnd=row.expEnd||''},now=new Date().toISOString(),today=reportToday()){
  sid=sid.trim();original=original.trim();reason=reason.trim();
  if(!sid||(!arms && sid===(row.sid||original)))throw new Error('请输入不同于当前流量组的新 SID。');
  if(hasExistingSegment(row)&&!reason)throw new Error('请填写本次调整实验分组的原因。');
  const last=[row.sidStart||'',row.collected||'',...(row.dailyMeasurements||[]).map(s=>s.date),...(row.sidDaily||[]).map(s=>s.date),...(row.metricGroups||[]).flatMap(g=>g.days.map(d=>d.date))].sort().at(-1);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!Number.isFinite(Date.parse(start))||revDay(start,0)!==start||start>today||start<last)
    throw new Error('切换日期应在旧段最近观测或回收日当天及以后，且不晚于今天。');
  if(expEnd && expEnd<start)throw new Error('观察结束日早于本次生效日，请调整或清空结束日。');
  if(arms && !hasExistingSegment(row)){
    return {...row,sid,sidChangeReason:reason,sidStart:start,expStart:row.expStart&&row.expStart>start?row.expStart:start,guardrail,expEnd,experimentArmDraft:undefined,experimentArms:arms,updated:now,
      logs:[...row.logs,{at:now,text:'设置实验分组：'+arms.map(a=>a.name+' ('+a.sid+')').join(' / ')+'；生效日 '+start+(reason?'；'+reason:'')}]};
  }
  const previous={...activeSegment(row),sid:row.sid||original,closed:start,closedAt:now,switchReason:reason};
  const history=[...(row.segmentHistory||[]),previous];
  const next={...row,experimentArms:arms,sid,sidChangeReason:reason,sidStart:start,segmentHistory:history,manualWindow:null,manualObservations:[],sidDaily:[],launchDate:'',expStart:start,expEnd,collected:'',control:'',treatment:'',
    guardrail,source:row.source||'',conclusion:'',conclusionChangeReason:'',conclusionChangeAt:'',dailyMeasurements:[],dailyRevisions:[],didWindows:[],metricGroups:[],partitionDelays:[],experimentDecisions:[],updated:now};
  next.logs=[...row.logs,{at:now,text:'切换流量组：'+segmentLabel(previous)+' → '+segmentLabel(activeSegment(next))+'；生效日 '+start+(reason?'；'+reason:'')}];
  return next;
}
function checkSegmentEntry(row,entry,fail){
  if(row.segmentHistory?.length && (entry.sid!==row.sid || entry.segment!==runNumber(row)))fail('请使用当前段的 SID 和段号 segment；旧段数据已封存。');
  if(entry.segment!=null && entry.segment!==runNumber(row))fail('段号与当前段不一致。');
  if(entry.sid!=null && entry.sid!==(row.sid||''))fail('SID 与当前段不一致。');
  if(row.sidStart && entry.date<row.sidStart)fail('统计日早于本段生效日期。');
}
function hasExistingSegment(row){
  return !!(row.sid||row.experimentArms?.length||row.sidDaily?.length||
    row.metricGroups?.some(g=>g.sid||g.controlSid||g.days?.length||g.revisions?.length)||row.dailyMeasurements?.length||row.dailyRevisions?.length||row.experimentDecisions?.length||
    row.collected||row.control!=null&&row.control!==''||row.treatment!=null&&row.treatment!==''||row.conclusion);
}
function knownArms(stage){
  if(stage.experimentArms)return stage.experimentArms;
  const arms=[];
  for(const g of stage.metricGroups||[]){
    for(const [role,sid,strategy] of [['control',g.controlSid,g.controlStrategy],['treatment',g.sid,g.change]]){
      if(!sid||arms.some(a=>a.role===role&&a.sid===sid))continue;
      const name=role==='control'?'对照组 '+(1+arms.filter(a=>a.role===role).length):g.name;
      arms.push({role,name,sid,strategy:strategy||''});
    }
  }
  return arms;
}
function armOverview(stage,arms=knownArms(stage)){
  if(!arms.length)return '';
  return '<div class="tablewrap arm-overview"><table><thead><tr><th>类型</th><th>组名</th><th>SID</th><th>计划流量</th><th>策略描述</th></tr></thead><tbody>'+arms.map(a=>
    '<tr><td>'+(a.role==='control'?'对照组':'实验组')+'</td><td>'+esc(a.name)+'</td><td>'+esc(a.sid||'待分配')+'</td><td>'+esc(a.share==null?'未填写':a.share+'%')+'</td><td>'+esc(a.strategy||'待补充')+'</td></tr>').join('')+'</tbody></table></div>';
}
function armFields(role,arm={},draft=false){
  const label=role==='control'?'对照组':'实验组';
  return '<fieldset class="arm-entry" data-arm-role="'+role+'"><legend>'+label+'</legend><div class="formgrid">'+
    '<label class="field">组名<input data-arm-name required maxlength="80" value="'+esc(arm.name||label)+'"></label>'+
    '<label class="field">SID'+(draft?'（待分配可留空）':'')+'<input data-arm-sid placeholder="多个 SID 用逗号分隔" '+(draft?'':'required')+' maxlength="240" value="'+esc(arm.sid)+'"></label></div>'+
    '<label class="field">策略描述<textarea data-arm-strategy '+(draft?'':'required')+' maxlength="500" rows="2">'+esc(arm.strategy)+'</textarea></label>'+
    '<label class="field">计划流量占比（%，可选）<input type="number" data-arm-share min="0" max="100" step="any" value="'+esc(arm.share??'')+'"></label>'+
    '<button type="button" class="outline" data-remove-arm>移除此组</button></fieldset>';
}
function armSections(arms,draft=false){
  const section=role=>{
    const label=role==='control'?'对照组':'实验组',items=arms.filter(a=>a.role===role);
    return '<section class="arm-section"><div class="result-heading"><h3>'+label+'</h3><button type="button" class="outline" data-add-arm="'+role+'">添加'+label+'</button></div><div class="arm-list">'+
      (items.length?items:[{}]).map(a=>armFields(role,a,draft)).join('')+'</div></section>';
  };
  return section('control')+section('treatment');
}
function demandArmEditor(row){
  const arms=row?knownArms(row):[],draft=row?.experimentArmDraft||[];
  const groups=arms.length?arms:draft;
  return '<section class="inline-arm-config"><div class="result-heading"><div><h3>实验分组与 SID</h3><p>'+esc(groups.length?groups.map(g=>g.name+' · '+(g.sid||'待分配')).join(' / '):row?.sid?'当前 SID '+row.sid:'尚未配置分组')+'</p></div>'+
    (row?.archived?'':'<button type="button" class="outline" data-edit-arms aria-expanded="false" aria-controls="demand-arm-fields">编辑分组与 SID</button>')+'</div><div id="demand-arm-fields" hidden></div></section>';
}
function openDemandArms(form,row){
  const target=form.querySelector('#demand-arm-fields'),button=form.querySelector('[data-edit-arms]');
  if(!target.hidden){
    target.replaceChildren();target.hidden=true;button.setAttribute('aria-expanded','false');button.textContent='编辑分组与 SID';return;
  }
  const existing=row&&hasExistingSegment(row);
  target.innerHTML=armSections(row?(existing?knownArms(row):row.experimentArmDraft||[]):[],true)+
    '<div class="formgrid"><label class="field">分组生效日<input name="armStart" type="date" max="'+reportToday()+'" value="'+reportToday()+'"></label>'+
    '<label class="field">观察结束日（可选）<input name="armEnd" type="date" value="'+esc(row?.expEnd)+'"></label></div>'+
    (!existing&&row?.experimentArmDraft?.length?'<label><input type="checkbox" name="activateDraft">让已填写的计划分组生效</label>':'')+
    (existing?'<label class="field">调整原因<input name="armReason" maxlength="120"></label>':'')+
    '<p class="exp-note">'+(existing?'保存分组变更时会封存当前段。新段从生效日的下一个完整自然日开始看数。':'填写各组 SID、策略和生效日即可开始追踪。尚未分配全部 SID 时，保存为计划分组。')+'</p>';
  target.dataset.initial=JSON.stringify(armInputs(target));target.dataset.run=String(row?runNumber(row):1);
  target.hidden=false;button.setAttribute('aria-expanded','true');button.textContent='撤销本次分组编辑';target.querySelector('input').focus();
}
function applyDemandArms(row,form,now){
  const scope=form.querySelector('#demand-arm-fields');
  if(!scope||scope.hidden)return row;
  const activate=!!form.elements.activateDraft?.checked;
  if(!activate&&scope.dataset.initial===JSON.stringify(armInputs(scope))){
    if(['armStart','armEnd','armReason'].some(k=>form.elements[k]&&form.elements[k].value!==form.elements[k].defaultValue))
      throw Error('日期和调整原因随分组变更一起保存。请修改分组，或撤销本次分组编辑。');
    return row;
  }
  if(Number(scope.dataset.run)!==runNumber(row))throw Error('实验分段已更新，请重新打开需求。');
  const existing=hasExistingSegment(row),arms=readArmFields(scope,true);
  if(!existing&&!activate&&(!arms.length||arms.some(a=>!a.sid))){
    return {...row,experimentArmDraft:arms,logs:[...row.logs,{at:now,text:'更新实验分组草稿'}]};
  }
  readArmFields(scope);
  return switchSegment(row,{arms,sid:arms.find(a=>a.role==='treatment').sid,original:row.sid||'',
    start:form.elements.armStart.value,expEnd:form.elements.armEnd.value,reason:form.elements.armReason?.value||''},now);
}
function segmentForm(row){
  const existing=hasExistingSegment(row);
  const arms=!existing&&row.experimentArmDraft?.length?row.experimentArmDraft:knownArms(row);
  openDialog(dhead('调整实验分组',row.title)+'<form id="sid-form" data-row="'+row.id+'" data-run="'+runNumber(row)+'"><div class="dbody">'+
    '<p class="exp-note">'+(existing?'当前为'+esc(segmentLabel(activeSegment(row)))+'。保存调整后，当前分组和观测数据将封存，新段从下一个完整自然日开始统计。':'分别填写对照组和实验组的流量与策略。生效当天只保留原始数据。')+'</p>'+
    armSections(arms)+'<div class="formgrid"><label class="field">生效日期（北京时间）<input name="start" type="date" required max="'+reportToday()+'" value="'+(!existing&&row.launchDate&&row.launchDate<=reportToday()?esc(row.launchDate):reportToday())+'"></label>'+
    '<label class="field">调整原因'+(existing?'':'（可选）')+'<input name="reason" maxlength="120"'+(existing?' required':'')+'></label></div><div class="formgrid">'+flowField(row,'guardrail')+flowField(row,'expEnd','date')+'</div><p role="alert" class="exp-error"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">'+(existing?'封存并开始新段':'保存分组')+'</button></div></form>');
}
function armInputs(form){
  return Array.from(form.querySelectorAll('[data-arm-role]'),el=>({
    role:el.dataset.armRole,name:el.querySelector('[data-arm-name]').value.trim(),
    sid:el.querySelector('[data-arm-sid]').value.trim(),strategy:el.querySelector('[data-arm-strategy]').value.trim(),
    ...(el.querySelector('[data-arm-share]').value===''?{}:{share:Number(el.querySelector('[data-arm-share]').value)})
  }));
}
function readArmFields(form,draft=false){
  const arms=armInputs(form);
  if(draft&&arms.every(a=>!a.sid&&!a.strategy&&a.share==null&&a.name===(a.role==='control'?'对照组':'实验组')))return [];
  if(arms.some(a=>a.share!=null&&(!Number.isFinite(a.share)||a.share<0||a.share>100))||arms.reduce((sum,a)=>sum+(a.share||0),0)>100.000001)throw Error('各组计划流量占比之和不能超过 100%。');
  const seen=new Set();
  for(const arm of arms){
    if(!arm.name||!draft&&(!arm.sid||!arm.strategy))throw Error('请填写每一组的组名、SID 和策略描述。');
    if(draft&&!arm.sid)continue;
    const ids=arm.sid.split(/[,，、]/).map(s=>s.trim());
    for(const id of ids){
      if(!id||seen.has(id)){
        const issue=Error('每个 SID 只能归属一个分组，请检查重复或空的 SID。');
        issue.conflictingSid=id;throw issue;
      }
      seen.add(id);
    }
  }
  for(const role of ['control','treatment'])if(!arms.some(a=>a.role===role))throw Error('请至少保留一个对照组和一个实验组。');
  return arms;
}
function showArmIssue(form,issue,summary){
  summary.textContent=issue.message;
  if(!Object.hasOwn(issue,'conflictingSid')){summary.scrollIntoView?.({block:'nearest'});return;}
  const matches=[...form.querySelectorAll('[data-arm-sid]')].filter(input=>input.value.split(/[,，、]/).map(s=>s.trim()).includes(issue.conflictingSid));
  for(const input of matches){
    const label=input.closest('label');
    label.querySelector('.sid-error')?.remove();input.setAttribute('aria-invalid','true');
    const note=document.createElement('small');note.className='sid-error';note.textContent=issue.conflictingSid?'SID '+issue.conflictingSid+' 重复，请检查分组。':'请移除空的 SID。';label.append(note);
  }
  matches.at(-1)?.focus();
}
document.addEventListener('input',e=>{
  if(!e.target.matches?.('[data-arm-sid]'))return;
  for(const input of e.target.form.querySelectorAll('[data-arm-sid][aria-invalid]')){
    input.removeAttribute('aria-invalid');input.closest('label').querySelector('.sid-error')?.remove();
  }
});
function observedPlacements(r={}){
  return [...new Set([...(r.metricGroups||[]),...(r.sidDaily||[])].map(g=>g.placement).filter(Boolean))];
}
function demandPlacements(r={}){
  return r.placements??observedPlacements(r);
}
function demandPlacementLabel(r){
  const selected=r.placements||[],observed=observedPlacements(r);
  return selected.join('、')||(observed.length?'未指定 · 已观测到'+observed.join('、'):'未指定');
}
function trackPlacements(r){
  return r.trackingPlacements??r.placements??[];
}
function placementChoice(name,value,checked){
  return '<label><input type="checkbox" name="'+name+'" value="'+esc(value)+'" '+(checked?'checked':'')+'>'+esc(value)+'</label>';
}
function placementPicker(name,selected,row={},empty='全部版位'){
  const options=new Set([...selected,...demandPlacements(row),...observedPlacements(row),
    ...(typeof rows==='undefined'?[]:rows.flatMap(r=>demandPlacements(r))), '信息流','详情页推荐卡','周边推荐卡','搜索结果页','激励视频']);
  return '<details class="placement-picker" data-placement-name="'+name+'" data-empty="'+empty+'"><summary>流量版位 · <span>'+esc(selected.join('、')||empty)+'</span></summary>'+
    '<div class="placement-options">'+[...options].map(v=>placementChoice(name,v,selected.includes(v))).join('')+'</div>'+
    '<div class="add-person"><input data-placement-new maxlength="120" placeholder="自定义版位" aria-label="自定义版位"><button type="button" class="outline" data-placement-add>添加版位</button></div></details>';
}
function placementValues(picker){
  return [...picker.querySelectorAll('input:checked')].map(input=>input.value);
}
function addPlacement(picker){
  const input=picker.querySelector('[data-placement-new]'),value=input.value.trim();
  if(!value)return;
  const options=picker.querySelector('.placement-options');
  let choice=[...options.querySelectorAll('input')].find(el=>el.value===value);
  if(!choice){options.insertAdjacentHTML('beforeend',placementChoice(picker.dataset.placementName,value,true));choice=options.lastElementChild.querySelector('input');}
  choice.checked=true;input.value='';choice.dispatchEvent(new Event('change',{bubbles:true}));
}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-placement-add]');
  if(b)addPlacement(b.closest('.placement-picker'));
});
document.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.matches('[data-placement-new]')){e.preventDefault();addPlacement(e.target.closest('.placement-picker'));}
});
document.addEventListener('change',e=>{
  const picker=e.target.closest?.('.placement-picker');
  if(picker){picker.querySelector('summary span').textContent=placementValues(picker).join('、')||picker.dataset.empty;}
});
function segmentOptions(row,selected){
  return allSegments(row).map(s=>{
    const main='<option value="'+s.number+'" '+(s.number===selected?'selected':'')+'>'+esc(segmentLabel(s))+(s.closed?' · 历史':' · 当前')+'</option>';
    const records=manualRecords(s);
    return main+records.map(r=>{
      const scope=r.controlSids?.length?' · '+observationScope(r):'';
      return '<option value="manual/'+s.number+'/'+esc(r.id)+'">手动 · '+esc(r.name+scope)+' · '+esc(r.abStart)+' 至 '+esc(r.abEnd)+'</option>';
    }).join('');
  }).join('');
}
function segmentSelect(row,stage,origin){
  return '<label>流量组　<select aria-label="查看分析分段及手动观测" data-origin="'+origin+'" data-active-run="'+stage.number+'" data-segment-row="'+row.id+'">'+segmentOptions(row,stage.number)+'</select></label>';
}
function segmentControls(row,stage){
  return '<div class="sid-toolbar">'+segmentSelect(row,stage,'experiment')+
    (stage.closed?'<small>只读快照 · '+esc(stage.closed)+' 切换</small>':'')+
    '<button class="outline" data-export-segments="'+row.id+'">导出分段记录</button></div>';
}
function demandSegmentControls(row,showArms=true){
  const current=activeSegment(row);
  return '<div class="sid-toolbar">'+segmentSelect(row,current,'demand')+
    (current.start?'<small>生效日 '+esc(current.start)+'</small>':'')+'</div>'+(showArms?armOverview(current):'');
}
document.addEventListener('change',e=>{
  const select=e.target,id=select.dataset.segmentRow;
  if(!id)return;
  const row=rows.find(r=>r.id===Number(id));
  if(!row)return;
  const [type,run,record]=select.value.split('/');
  if(type==='manual'){
    select.value=select.dataset.activeRun;
    const stage=allSegments(row).find(s=>s.number===Number(run));
    if(stage)openManualObservation(row,stage,record);
    return;
  }
  if(select.dataset.origin==='demand'){
    dialog.close();view.nav='实验数据';selectedExperiment=row.id;experimentScope=scopeForExperimentTarget(row,experimentScope);
  }
  viewingSegment={id:row.id,number:Number(type)};setExperimentRoute(row.id,Number(type));
  render();
});
document.addEventListener('click',e=>{
  const add=e.target.closest('[data-add-arm]');
  if(add){
    const list=add.closest('.arm-section').querySelector('.arm-list'),role=add.dataset.addArm;
    const name=(role==='control'?'对照组':'实验组')+' '+(list.children.length+1);
    list.insertAdjacentHTML('beforeend',armFields(role,{name},add.form.hasAttribute('data-preparation')||add.form.id==='reqform'));
    list.lastElementChild.querySelector('input').focus();return;
  }
  const remove=e.target.closest('[data-remove-arm]');
  if(remove){remove.closest('.arm-entry').remove();return;}
  const b=e.target.closest('[data-switch-sid],[data-export-segments]');
  if(!b)return;
  const row=rows.find(r=>r.id===Number(b.dataset.switchSid||b.dataset.exportSegments));
  if(!row)return;
  if(b.dataset.exportSegments){
    const data={demandId:row.id,title:row.title,timezone:'Asia/Shanghai',segments:allSegments(row)};
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='AD-'+row.id+'-实验分段.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;
  }
  if(!row.archived)segmentForm(row);
});
document.addEventListener('submit',async e=>{
  const f=e.target;if(f.id!=='sid-form')return;e.preventDefault();
  try{
    const records=rows;
    const row=records.find(r=>r.id===Number(f.dataset.row));
    if(!row||row.archived||runNumber(row)!==Number(f.dataset.run))throw new Error('流量组已变化，请重新打开设置。');
    const arms=readArmFields(f),fd=new FormData(f);
    if(JSON.stringify(arms)===JSON.stringify(row.experimentArms))throw Error('分组配置没有变化。');
    const next=switchSegment(row,{arms,sid:arms.find(a=>a.role==='treatment').sid,original:row.sid||'',
      start:fd.get('start'),reason:String(fd.get('reason')||''),guardrail:String(fd.get('guardrail')||'').trim(),expEnd:fd.get('expEnd')});
    if(!await save(records.map(r=>r.id===row.id?next:r)))return;
    finishDemandDialog(row.id);toast('实验分组已保存');
  }catch(error){showArmIssue(f,error,f.querySelector('.exp-error'));}
});
