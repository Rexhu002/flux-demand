'use strict';

const segmentFields=['analysisMetric','experimentId','primaryMetric','unit','launchDate','expStart','expStartMode','carryThrough','priorSwitchDays','expEnd','ganttExperimentPlan','control','treatment','guardrail','source','collected','conclusion','conclusionChangeReason','conclusionChangeAt','sidChangeReason','dailyMeasurements','dailyRevisions','didWindows','metricGroups','experimentArms','partitionDelays','experimentDecisions','placements','trackingPlacements','mergeTrackingPlacements','manualWindow','manualObservations','sidDaily'];
let viewingSegment=null;
function runNumber(row){return (row.segmentHistory||[]).length+1}
function segmentLabel(s){
  if(s.experimentArms?.length)return '第 '+s.number+' 段 · '+s.experimentArms.map(a=>a.name+' ('+a.sid+')').join(' / ');
  return '第 '+s.number+' 段 · '+(s.sid?'SID '+s.sid:'原始流量组（未标注 SID）')}
function activeSegment(row){
  return {number:runNumber(row),sid:row.sid||'',start:row.sidStart||'',closed:'',state:row.state,...Object.fromEntries(segmentFields.filter(k=>k in row).map(k=>[k,row[k]]))};
}
function allSegments(row){return [...(row.segmentHistory||[]),activeSegment(row)]}
function sidNextDay(date){
  return date&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))?revDay(date,1):'';
}
function experimentStartMode(row){
  if(['manual','follow','inherit'].includes(row.expStartMode))return row.expStartMode;
  return row.expStart&&row.expStart!==sidNextDay(row.sidStart||row.armDraftStart)?'manual':'follow';
}
// Only the ordinary A/B window can cross a segment boundary. Never copy measurements.
function previousStatistics(previous,switchDay){
  if(!previous||previous.deleted||!hasExistingSegment(previous)||!sidNextDay(switchDay))return null;
  const inherited=previous.expStartMode==='inherit',sid=previous.sidStart||previous.start;
  const first=[previous.expStart,!inherited&&sidNextDay(sid),sidNextDay(previous.launchDate)].filter(Boolean).sort().at(-1);
  const through=[revDay(switchDay,-1),previous.expEnd].filter(Boolean).sort()[0];
  if(!sidNextDay(first)||first>through||(sid&&sid>switchDay))return null;
  const priorSwitchDays=inherited?[...new Set([...(previous.priorSwitchDays||[]),sid].filter(Boolean))]:[];
  return {expStart:first,carryThrough:through,priorSwitchDays};
}
function carryExplanation(stage){
  const day=stage.sidStart||stage.start;
  const skipped=[...(stage.priorSwitchDays||[]),day].join('、');
  return 'A/B 统计起点 '+stage.expStart+' · 与上一段重叠 '+stage.expStart+' 至 '+stage.carryThrough+
    '。按本段新 SID 组合重新取数，历史流量占比可能不同，不与旧段相加。切换日 '+skipped+' 不计入。';
}
function segmentStartNotice(stage,method){
  if(stage.expStartMode!=='inherit')return '';
  if(method==='did')return '<p class="exp-note" data-did-boundary>沿用起点仅适用于普通实验。DID 仍从实际切换日次日 '+esc(sidNextDay(stage.sidStart||stage.start))+' 起按本段配置分析。</p>';
  return '<p class="arm-effect" data-overlap>'+esc(carryExplanation(stage))+'</p>';
}
function startDateAdvice(sid,date,launch='',manual=false){
  const rule=sidNextDay(sid);
  if(!rule||!date||date===rule)return '';
  if(manual)return '本段 SID 切换日为 '+sid+'，次日为 '+rule+'。当前 A/B 期从 '+date+' 开始，将按自选窗口查看已产出的完整日。';
  const first=[rule,date,sidNextDay(launch)].sort().at(-1),lastSkipped=revDay(first,-1);
  const skipped=rule===lastSkipped?rule:rule+' 至 '+lastSkipped;
  return 'SID 切换日为 '+sid+'，按规则实验开始日应为 '+rule+'。'+
    (date<rule?'当前填写 '+date+'，实际取数首日会推后到 '+first+'。':
    '保留 '+date+' 后，实验首日将从 '+first+' 开始，'+skipped+' 不会取数。');
}
async function chooseExperimentStart(sid,date,launch='',manual=false){
  const message=startDateAdvice(sid,date,launch,manual);
  if(!message)return 'keep';
  const modal=document.createElement('dialog');
  modal.className='date-rule-dialog';
  modal.setAttribute('aria-label','确认实验日期');
  modal.innerHTML='<form method="dialog"><div class="dbody"><h2>确认实验日期</h2><p>'+esc(message)+'</p></div><div class="actions">'+
    '<button class="outline" value="cancel" autofocus>返回编辑</button><button class="outline" value="keep">保留当前值</button>'+
    '<button class="primary" value="follow">按规则修正为 '+esc(sidNextDay(sid))+'</button></div></form>';
  document.body.append(modal);
  return new Promise(resolve=>{
    modal.addEventListener('close',()=>{const action=modal.returnValue;modal.remove();resolve(action||'cancel');},{once:true});
    modal.showModal();
  });
}
function updateStartControls(elements,event,sidChanged){
  const {armStart,expStart,expStartMode}=elements;
  if(event?.target===expStart)expStartMode.value='manual';
  if(expStartMode.value==='follow'&&armStart.value&&(sidChanged||event?.target===expStartMode))
    expStart.value=sidNextDay(armStart.value);
}
async function reviewExperimentSetup(form){
  const panel=form.querySelector('#demand-arm-fields');
  if(!panel||panel.hidden||panel.dataset.fieldsBaseline===draftValues(panel,'segmentPlacements'))return true;
  const {armStart,expStart,expStartMode,launchDate}=form.elements;
  if(expStartMode.value==='inherit')return true;
  const launch=launchDate.value;
  const action=await chooseExperimentStart(armStart.value,expStart.value,launch);
  if(action==='cancel')return false;
  if(action==='follow'){
    expStartMode.value='follow';expStart.value=sidNextDay(armStart.value);
    expStartMode.dispatchEvent(new Event('change',{bubbles:true}));
  }
  return true;
}
function switchSegment(row,{sid,original,start,reason,arms,expStartMode='follow',expStart,guardrail=row.guardrail||'',expEnd=row.expEnd||''},now=new Date().toISOString(),today=reportToday()){
  sid=sid.trim();original=original.trim();reason=reason.trim();
  if(!sid||(!arms && sid===(row.sid||original)))throw new Error('请输入不同于当前流量组的新 SID。');
  if(hasExistingSegment(row)&&!reason)throw new Error('请填写本次调整实验分组的原因。');
  const last=[row.sidStart||'',row.collected||'',...(row.dailyMeasurements||[]).map(s=>s.date),...(row.sidDaily||[]).map(s=>s.date),...(row.metricGroups||[]).flatMap(g=>g.days.map(d=>d.date))].sort().at(-1);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!Number.isFinite(Date.parse(start))||revDay(start,0)!==start||start>today||start<last)
    throw new Error('切换日期应在旧段最近观测或回收日当天及以后，且不晚于今天。');
  const carry=expStartMode==='inherit'?previousStatistics(row,start):null;
  if(expStartMode==='inherit'&&!carry)throw Error('上一段没有可沿用的完整统计日，请选择切换日次日。');
  if(carry)expStart=carry.expStart;
  expStart??=expStartMode==='manual'?(row.expStart||''):sidNextDay(start);
  if(expEnd && expEnd<start)throw new Error('观察结束日早于本次生效日，请调整或清空结束日。');
  if(arms && !hasExistingSegment(row)){
    return {...row,sid,sidChangeReason:reason,sidStart:start,expStart,expStartMode,guardrail,expEnd,armDraftStart:undefined,experimentArmDraft:undefined,experimentArms:arms,updated:now,
      logs:[...row.logs,{at:now,text:'设置实验分组：'+arms.map(a=>a.name+' ('+a.sid+')').join(' / ')+'；生效日 '+start+(reason?'；'+reason:'')}]};
  }
  const previous={...activeSegment(row),sid:row.sid||original,closed:start,closedAt:now,switchReason:reason};
  const history=[...(row.segmentHistory||[]),previous];
  const next={...row,experimentArms:arms,sid,sidChangeReason:reason,sidStart:start,segmentHistory:history,manualWindow:null,manualObservations:[],sidDaily:[],launchDate:'',expStart,expStartMode,expEnd,collected:'',control:'',treatment:'',
    guardrail,source:row.source||'',conclusion:'',conclusionChangeReason:'',conclusionChangeAt:'',dailyMeasurements:[],dailyRevisions:[],didWindows:[],metricGroups:[],partitionDelays:[],experimentDecisions:[],updated:now};
  delete next.priorSwitchDays;delete next.carryThrough;
  if(carry)Object.assign(next,carry);
  next.logs=[...row.logs,{at:now,text:'切换流量组：'+segmentLabel(previous)+' → '+segmentLabel(activeSegment(next))+'；生效日 '+start+(carry?'；'+carryExplanation(next):'')+(reason?'；'+reason:'')}];
  return Array.isArray(row.placements)?withDemandPlacements(next,row.placements):next;
}
function checkSegmentEntry(row,entry,fail){
  if(row.segmentHistory?.length && (entry.sid!==row.sid || entry.segment!==runNumber(row)))fail('请使用当前段的 SID 和段号 segment；旧段数据已封存。');
  if(entry.segment!=null && entry.segment!==runNumber(row))fail('段号与当前段不一致。');
  if(entry.sid!=null && entry.sid!==(row.sid||''))fail('SID 与当前段不一致。');
  if(row.expStartMode==='inherit'){
    if(entry.date<row.expStart||entry.date===row.sidStart||row.priorSwitchDays?.includes(entry.date))fail('统计日早于沿用起点或为 SID 切换日。');
  }else if(row.sidStart && entry.date<row.sidStart)fail('统计日早于本段生效日期。');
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
function experimentSetupFacts(stage){
  const did=storedDidWindow(stage);
  const effective=stage.launchDate||stage.sidStart||stage.start;
  const historicalCut=did?.interventionMode!=='segment'&&did?.intervention!==effective?did?.intervention:'';
  const values=[...(stage.expStartMode==='inherit'?[['SID 切换日',stage.sidStart||stage.start],['统计起点','沿用上一段 · '+stage.expStart],['调整原因',stage.sidChangeReason]]:[['策略生效日',effective]]),['历史 DID 分界日',historicalCut],...(did?didDates.map(([key,label])=>['DID '+label,key==='end'&&did.endMode==='segment'?'随分段更新':key==='baselineEnd'?didBaselineEnd(did):did[key]]):[]),['A/B 统计区间',stage.expStart||stage.expEnd?pairDates(stage.expStart,stage.expEnd):''],
    ['实验编号',stage.experimentId],['日报指标',[stage.primaryMetric,stage.unit].filter(Boolean).join(' · ')],
    ['护栏指标与表现',stage.guardrail],['来源备注',stage.source]].filter(([,value])=>value);
  return values.length?'<dl class="request-facts">'+values.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>':'';
}
function experimentSetupDisclosure(stage,edit=''){
  return '<details class="experiment-config"><summary>实验配置 · '+esc(trackPlacements(stage).join('、')||'未指定版位')+'</summary>'+
    armOverview(stage)+experimentSetupFacts(stage)+edit+'</details>';
}
function armFields(role,arm={},draft=false){
  const label=role==='control'?'对照组':'实验组';
  return '<fieldset class="arm-entry" data-arm-role="'+role+'"><legend>'+label+'</legend><div class="formgrid">'+
    '<label class="field">组名<input data-arm-name required maxlength="80" value="'+esc(arm.name||label)+'"></label>'+
    '<label class="field">SID'+(draft?'（待分配可留空）':'')+'<input data-arm-sid placeholder="多个 SID 用逗号分隔" '+(draft?'':'required')+' maxlength="240" value="'+esc(arm.sid)+'"></label></div>'+
    '<label class="field">策略描述<textarea data-arm-strategy '+(draft?'':'required')+' maxlength="500" rows="2">'+esc(arm.strategy)+'</textarea></label>'+
    '<label class="field">计划流量占比（%，可选）<input type="number" data-arm-share min="0" max="100" step="any" value="'+esc(arm.share??'')+'"></label>'+
    '<button type="button" class="outline" data-remove-arm aria-label="移除'+esc(label+' '+(arm.name||label))+'">移除此组</button></fieldset>';
}
document.addEventListener('input',e=>{
  if(!e.target.matches?.('[data-arm-name]'))return;
  const entry=e.target.closest('.arm-entry');
  if(entry)entry.querySelector('[data-remove-arm]').setAttribute('aria-label','移除'+(entry.dataset.armRole==='control'?'对照组':'实验组')+' '+e.target.value);
});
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
  const summary=groups.length?['control','treatment'].map(role=>groups.filter(g=>g.role===role).length+' 个'+(role==='control'?'对照组':'实验组')).join(' / '):row?.sid?'当前 SID '+row.sid:'尚未配置';
  return '<section class="inline-arm-config"><div class="result-heading"><h3>实验配置</h3><span class="arm-status">'+esc(summary)+'</span>'+
    (row?.archived?'':'<button type="button" class="outline" data-edit-arms aria-expanded="false" aria-controls="demand-arm-fields">编辑实验配置</button>')+'</div><div id="demand-arm-fields" hidden></div></section>';
}
function armInitialDate(row,existing){
  if(!existing&&row?.armDraftStart)return row.armDraftStart;
  if(!existing&&row?.launchDate&&row.launchDate<=reportToday())return row.launchDate;
  return reportToday();
}
const experimentSetupKeys=['launchDate','expStart'];
// A recorded switch can be opted in later without creating another segment.
// Never replace an independently recorded launch or change a historical boundary.
function currentStatistics(row,date){
  const previous=row.segmentHistory?.at(-1);
  if(typeof previous?.switchReason!=='string'||!previous.switchReason.trim()||previous.closed!==date||date!==row.sidStart||row.launchDate)return null;
  return previousStatistics(previous,date);
}
function experimentSetupBaseline(row){
  return JSON.stringify([runNumber(row),knownArms(row),row.experimentArmDraft,row.armDraftStart,row.sidStart,row.expStartMode,row.carryThrough,row.priorSwitchDays,row.expEnd,
    ...experimentSetupKeys.map(k=>row[k]),row.experimentId,row.primaryMetric,row.unit,row.didWindows,trackPlacements(row),!!row.mergeTrackingPlacements]);
}
function mountExperimentSetup(target,row={}){
  const existing=hasExistingSegment(row),arms=existing?knownArms(row):row.experimentArmDraft||[];
  const did=storedDidWindow(row);
  const initialSid=existing?row.sidStart||'':armInitialDate(row,false),mode=existing||row.expStartMode?experimentStartMode(row):'follow';
  const beginDate=mode==='follow'&&!existing?sidNextDay(initialSid):row.expStart||(mode==='follow'?sidNextDay(initialSid):'');
  const demandSelection=editedPlacementValues(target.closest('form'),'placements');
  const scopePicker=values=>placementPicker('segmentPlacements',values,row,'未指定');
  target.innerHTML=scopePicker(demandSelection??trackPlacements(row))+
    '<section><h3>实验分组与 SID</h3><p class="exp-note">同组多个 SID 用逗号分隔。复制一列 SID 可按分组逐行粘贴。</p>'+
    armSections(arms,true)+'</section><div data-arm-effective class="formgrid"><label class="field">SID 切换日（北京时间）<input required name="armStart" type="date" max="'+reportToday()+'" value="'+esc(initialSid)+'"></label>'+
    '<label class="field">统计起点<select name="expStartMode"><option value="follow" '+(mode==='follow'?'selected':'')+'>切换日次日</option>'+
    (existing?'<option value="inherit" '+(mode==='inherit'?'selected':'')+'>沿用上一段统计起点</option>':'')+
    '<option value="manual" '+(mode==='manual'?'selected':'')+'>手动指定</option></select></label>'+
    '<label class="field">策略生效日<input name="launchDate" type="date" value="'+esc(row.launchDate||'')+'"><small>普通 A/B 和 DID 共用，留空沿用 SID 切换日</small></label>'+
    (existing?'<label class="field" data-switch-reason>调整原因<input name="armReason" placeholder="例如：策略未变，仅增加对照组" maxlength="120"></label>':'')+'</div>'+
    (existing?'':'<label><input name="activateDraft" type="checkbox">保存后让分组生效并开始追踪</label>')+
    '<p class="arm-effect" role="status"></p><details class="config-params"><summary>调整 A/B 统计日期</summary><div class="formgrid">'+
    '<label class="field">计划首个统计日<input name="expStart" type="date" value="'+esc(beginDate)+'"></label>'+
    '<label class="field">最后统计日（含当天）<input name="armEnd" type="date" value="'+esc(row.expEnd||'')+'"><small>留空持续追踪</small></label></div></details>'+
    '<details class="config-params" '+(did?'open':'')+'><summary>DID 分析时间（选填）</summary>'+didDateFields(did)+'</details>';
  target.dataset.initial=JSON.stringify(armInputs(target));target.dataset.run=String(runNumber(row));
  target.dataset.isNew=String(row.id==null);
  target.dataset.baseline=experimentSetupBaseline(row);
  let switching=false,currentSid=initialSid,nextSid=armInitialDate(row,true),previousDate=initialSid,originalBegin=beginDate,originalMode=mode;
  let savedLaunch='';
  let currentLaunch=row.launchDate||'',nextLaunch='';
  const update=event=>{
    const edited=armInputs(target),newRun=existing&&!matchingArms(row,edited)&&JSON.stringify(edited)!==target.dataset.initial;
    const form=target.closest('form'),field=form.elements.armStart;
    const changedRun=switching!==newRun;
    if(changedRun){
      const launch=form.elements.launchDate;
      if(newRun){
        currentLaunch=launch.value;
        launch.value=currentLaunch===launch.defaultValue?nextLaunch:currentLaunch;
      }else{
        nextLaunch=launch.value;launch.value=currentLaunch;
      }
      if(newRun){currentSid=field.value;originalBegin=form.elements.expStart.value;originalMode=form.elements.expStartMode.value;field.value=currentSid===initialSid?nextSid:currentSid;}
      else{nextSid=field.value;field.value=currentSid;}
      if(!demandSelection&&Array.isArray(row.trackingPlacements)&&Array.isArray(row.placements)&&
        editedPlacementValues(form,'segmentPlacements')===null){
        target.querySelector('.demand-placement').outerHTML=scopePicker(newRun?row.placements:trackPlacements(row));
      }
      form.elements.expStartMode.value=newRun?'follow':originalMode;
      switching=newRun;
    }
    const date=field.value;
    updateStartControls(form.elements,event,date!==previousDate||changedRun);
    if(changedRun&&!newRun)form.elements.expStart.value=originalBegin;
    const rule=form.elements.expStartMode,inheritOption=rule.querySelector('[value="inherit"]');
    const carry=newRun?previousStatistics(row,date):currentStatistics(row,date);
    const inherited=rule.value==='inherit',launchField=form.elements.launchDate;
    if(inheritOption)inheritOption.disabled=inheritOption.hidden=!carry&&!inherited;
    target.toggleAttribute('data-inherited',inherited);
    if(inherited){
      if(!launchField.readOnly)savedLaunch=launchField.value;
      launchField.value='';
      if(carry)form.elements.expStart.value=carry.expStart;
    }else if(launchField.readOnly&&!changedRun)launchField.value=savedLaunch;
    launchField.readOnly=inherited;
    launchField.closest('label').hidden=inherited;
    field.readOnly=inherited&&!newRun;
    form.elements.expStart.readOnly=inherited;
    if(event?.target===rule&&rule.value==='manual')target.querySelector('.config-params').open=true;
    previousDate=date;target.dataset.newRun=String(newRun);
    if(did&&target.dataset.newDidRun!==String(newRun)){
      for(const [key] of didDates){
        const field=form.elements['did_'+key],pristine=(key==='baselineEnd'?baselineOverride(field):field.value)===field.defaultValue;
        field.defaultValue=newRun||key==='end'&&did.endMode==='segment'?'':did[key]||'';
        if(pristine){
          field.value=field.defaultValue;
          if(key==='baselineEnd')field.dataset.auto=field.value?'0':'1';
        }
      }
      const historical=form.elements.didHistoricalCut;
      if(historical){historical.disabled=newRun;historical.checked=historical.defaultChecked=!newRun;}
      const check=form.elements.didSameSids;
      check.checked=check.defaultChecked=!newRun&&did.baselineScope==='same-sids';
      target.dataset.newDidRun=String(newRun);
    }
    field.required=newRun||!!form.elements.activateDraft?.checked;
    if(form.elements.armReason){
      if(!newRun)form.elements.armReason.value='';
      form.elements.armReason.required=newRun;form.elements.armReason.closest('label').hidden=!newRun;
    }
    const planned=!existing&&!form.elements.activateDraft.checked;
    const launch=form.elements.launchDate,begin=form.elements.expStart;
    const effective=launch.value||date;
    const first=[sidNextDay(date),sidNextDay(effective),begin.value].filter(Boolean).sort().at(-1);
    const ids=groups=>new Set(groups.flatMap(a=>a.sid.split(/[,，、]/).map(s=>s.trim()).filter(Boolean)));
    const before=ids(arms),after=ids(edited);
    const added=[...after].filter(id=>!before.has(id)),removed=[...before].filter(id=>!after.has(id));
    const delta=[added.length?'新增 SID '+added.join('、'):'',removed.length?'移出 SID '+removed.join('、'):''].filter(Boolean).join('；');
    target.querySelector('.arm-effect').textContent=(planned?'保存为计划分组，SID 可稍后填写。':
      existing&&!newRun?(inherited?'第 '+runNumber(row)+' 段。':'沿用第 '+runNumber(row)+' 段及已有观测。'):
      (newRun?'将封存第 '+runNumber(row)+' 段并开始第 '+(runNumber(row)+1)+' 段。':'登记后开始第 1 段。')+(newRun&&delta?delta+'。':''))+
      (inherited?(carry?'仅适用于策略未变、只调整对照组或流量的情况。'+carryExplanation({...carry,sidStart:date}):'上一段没有可沿用的完整统计日，请调整切换日或统计起点。'):
      first?(form.elements.armEnd.value&&first>form.elements.armEnd.value?'观察结束日前没有完整统计日。':(effective?effective+' 策略生效，当天排除。':'')+'A/B 从 '+first+' 起统计'+(form.elements.armEnd.value?'，截至 '+form.elements.armEnd.value:'，持续追踪')+'。'):'');
    updateDidPreview(form,{...row,number:runNumber(row)+(newRun?1:0),experimentArms:edited,sidStart:date,launchDate:effective,expEnd:form.elements.armEnd.value},event);
  };
  target.oninput=update;target.onchange=update;update();
  target.dataset.draftBaseline=draftValues(target);
  target.dataset.fieldsBaseline=draftValues(target,'segmentPlacements');
}
function openDemandArms(form,row){
  const target=form.querySelector('#demand-arm-fields'),button=form.querySelector('[data-edit-arms]');
  if(!target.hidden){
    if(target.dataset.draftBaseline!==draftValues(target)&&!window.confirm('撤销本次实验配置修改？'))return;
    target.replaceChildren();target.hidden=true;button.setAttribute('aria-expanded','false');button.textContent='编辑实验配置';return;
  }
  target.hidden=false;mountExperimentSetup(target,row||{});
  button.setAttribute('aria-expanded','true');button.textContent='撤销本次配置编辑';target.querySelector('[data-arm-sid]')?.focus();
}
// Match membership as a set but retain stored SID strings used by observations and imports.
function armIdentity(arm){
  return JSON.stringify([arm.role,arm.sid.split(/[,，、]/).map(s=>s.trim()).sort()]);
}
function matchingArms(row,arms){
  const current=knownArms(row);
  if(!current.length||current.length!==arms.length)return null;
  const edits=new Map(arms.map(a=>[armIdentity(a),a]));
  const result=[];
  for(const old of current){
    const edit=edits.get(armIdentity(old));
    if(!edit||edit.strategy!==(old.strategy||'')||(edit.share??null)!==(old.share??null))return null;
    result.push({...old,name:edit.name});
  }
  return result;
}
function saveArmConfiguration(row,arms,settings,now=new Date().toISOString()){
  const matched=matchingArms(row,arms);
  if(!matched)return switchSegment(row,{...settings,arms,sid:arms.find(a=>a.role==='treatment').sid,original:row.sid||''},now);
  const expEnd=settings.expEnd??row.expEnd??'',guardrail=settings.guardrail??row.guardrail??'';
  const changedEnd=expEnd!==(row.expEnd||'');
  const original=knownArms(row);
  const renamed=matched.some((arm,i)=>arm.name!==original[i].name);
  if(!renamed&&!changedEnd&&guardrail===(row.guardrail||''))return row;
  if(changedEnd){
    const issue=validateWorkflow({...row,expStart:settings.expStart??row.expStart,expEnd},row.sidStart,{expEnd});
    if(issue)throw Error(issue);
  }
  // Reports with a custom title keep it; auto-labelled reports follow the renamed arm.
  const labels=new Map(original.flatMap((arm,i)=>arm.role==='treatment'&&arm.name!==matched[i].name?[[arm.sid,[arm.name,matched[i].name]]]:[]));
  const groups=row.metricGroups?.map(group=>{
    const label=labels.get(group.sid);
    return label&&group.name===label[0]?{...group,name:label[1]}:group;
  });
  const fields=[renamed&&'分组名称',changedEnd&&'观察结束',guardrail!==(row.guardrail||'')&&'护栏指标与表现'].filter(Boolean);
  return {...row,experimentArms:matched,...(groups?{metricGroups:groups}:{}),expEnd,guardrail,updated:now,
    logs:[...(row.logs||[]),{at:now,text:'更新第 '+runNumber(row)+' 段实验设置：'+fields.join('、')}]};
}
function applyDemandArms(row,form,now){
  const scope=form.querySelector('#demand-arm-fields');
  if(!scope||scope.hidden)return row;
  const existing=hasExistingSegment(row),activate=!!form.elements.activateDraft?.checked;
  const changed=k=>form.elements[k]&&form.elements[k].value!==form.elements[k].defaultValue;
  const sameArms=scope.dataset.initial===JSON.stringify(armInputs(scope));
  if(!activate&&sameArms&&!['armStart','armEnd','armReason'].some(changed))return row;
  if(Number(scope.dataset.run)!==runNumber(row))throw Error('实验分段已更新，请重新打开需求。');
  const start=form.elements.armStart.value,expEnd=form.elements.armEnd.value;
  if(!existing&&!activate)return saveArmDraft(row,readArmFields(scope,true),start,expEnd,row.guardrail||'',now);
  const arms=readArmFields(scope);
  if(existing&&changed('armReason')&&matchingArms(row,arms))
    throw Error('调整原因仅在开始新实验段时使用。');
  return saveArmConfiguration(row,arms,{start,expEnd,...(form.elements.expStartMode?{expStart:form.elements.expStart.value,expStartMode:form.elements.expStartMode.value}:{}),reason:form.elements.armReason?.value||''},now);
}
function saveArmDraft(row,arms,start,expEnd,guardrail,now){
  if(start&&start>reportToday())throw Error('请填写有效的分组生效日。');
  if(expEnd&&expEnd<start)throw Error('观察结束日不能早于分组生效日。');
  if(JSON.stringify(arms)===JSON.stringify(row.experimentArmDraft||[])&&start===row.armDraftStart&&
      expEnd===(row.expEnd||'')&&guardrail===(row.guardrail||''))return row;
  return {...row,experimentArmDraft:arms,armDraftStart:start,expEnd,guardrail,updated:now,
    logs:[...(row.logs||[]),{at:now,text:'更新实验分组草稿'}]};
}
function applyExperimentSetup(row,form,now){
  const placements=editedPlacementValues(form,'segmentPlacements')??editedPlacementValues(form,'placements');
  const next=applyExperimentFields(row,form,now);
  if(placements===null)return next;
  const current=trackPlacements(next);
  const sameScope=stored=>stored.length===placements.length&&placements.every(p=>stored.includes(p));
  if(sameScope(current)&&sameScope(next.placements||[]))return next;
  const label=placements.join('、')||'未指定';
  const change=sameScope(current)?'需求流量版位同步为「'+label+'」':'流量版位由「'+(current.join('、')||'未指定')+'」调整为「'+label+'」';
  return {...withDemandPlacements(next,placements),updated:now,logs:[...(next.logs||[]),{at:now,text:change}]};
}
function applyExperimentFields(row,form,now){
  const panel=form.querySelector('#demand-arm-fields');
  if(!panel||panel.hidden||panel.dataset.draftBaseline===draftValues(panel))return row;
  if(panel.dataset.isNew!=='true'&&panel.dataset.baseline!==experimentSetupBaseline(row))throw Error('实验配置已更新，请重新打开。');
  if(panel.dataset.fieldsBaseline===draftValues(panel,'segmentPlacements'))return row;
  const values={};
  for(const k of experimentSetupKeys){
    const field=form.elements[k];
    if(field.value!==field.defaultValue||(panel.dataset.newRun==='true'&&k==='launchDate'))values[k]=field.value.trim();
  }
  // Date-only edits also work on older records whose SID configuration is incomplete.
  const sameArms=panel.dataset.initial===JSON.stringify(armInputs(panel));
  const armStart=form.elements.armStart,armEnd=form.elements.armEnd;
  let next=row;
  if(sameArms&&!form.elements.activateDraft?.checked&&(armStart.value===armStart.defaultValue||hasExistingSegment(row))&&!form.elements.armReason?.value){
    if(armEnd.value!==armEnd.defaultValue)values.expEnd=armEnd.value;
  }else{
    next=applyDemandArms(row,form,now);
  }
  if(form.elements.expStartMode){
    const mode=form.elements.expStartMode.value,begin=form.elements.expStart.value;
    const changedRule=mode!==experimentStartMode(row),changedSid=armStart.value!==armStart.defaultValue;
    if(mode==='inherit'){
      const carry=currentStatistics(next,armStart.value);
      if(!carry||begin!==carry.expStart||form.elements.launchDate.value)
        throw Error('请保留实际切换日和上一段统计起点，或改为切换日次日。');
      if(next.expStartMode!=='inherit'){
        next={...next,...carry};
        values.expStart=carry.expStart;
      }
    }else if(next.expStartMode==='inherit'){
      next={...next};delete next.priorSwitchDays;delete next.carryThrough;
    }
    if(mode!==next.expStartMode&&(changedRule||changedSid||Object.hasOwn(values,'expStart')||next!==row))values.expStartMode=mode;
    if((next!==row||changedSid||changedRule)&&begin!==(next.expStart||''))values.expStart=begin;
    if(hasExistingSegment(row)&&next.sidStart===row.sidStart&&changedSid){
      const lastClosed=row.segmentHistory?.at(-1)?.closed;
      if(armStart.value&&lastClosed&&armStart.value<lastClosed)throw Error('当前段切换日不能早于上一段封存日 '+lastClosed+'。');
      values.sidStart=armStart.value;
    }
    if(!hasExistingSegment(row)&&!form.elements.activateDraft?.checked&&armStart.value&&!next.armDraftStart){
      values.armDraftStart=armStart.value;
      if(begin!==(next.expStart||''))values.expStart=begin;
    }
  }
  const changed=Object.keys(values);
  if(!changed.length)return applyDidDates(next,form,now);
  next={...next,...values};
  const issue=validateWorkflow(next,next.sidStart,{...values,...(next.sidStart!==row.sidStart?{sidStart:next.sidStart}:{})});
  if(issue)throw Error(issue);
  next=applyDidDates(next,form,now,changed.some(k=>['sidStart','launchDate','expEnd'].includes(k)));
  const explanation=next.expStartMode==='inherit'&&row.expStartMode!=='inherit'&&next.sidStart===row.sidStart?'；'+carryExplanation(next):'';
  return {...next,updated:now,logs:[...(next.logs||[]),{at:now,text:'更新实验设置：'+changed.map(k=>fieldLabels[k]).join('、')+explanation}]};
}
function segmentForm(row){
  openDialog(dhead('实验配置',row.title)+'<form id="sid-form" data-row="'+row.id+'"><div class="dbody"><div id="demand-arm-fields"></div><p role="alert" class="exp-error"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">保存实验配置</button></div></form>');
  const form=dialog.querySelector('#sid-form');
  mountExperimentSetup(form.querySelector('#demand-arm-fields'),row);
  watchFormDraft(form);
  form.querySelector('[data-arm-sid]')?.focus({preventScroll:true});
}
function armInputs(form){
  return Array.from(form.querySelectorAll('[data-arm-role]'),el=>({
    role:el.dataset.armRole,name:el.querySelector('[data-arm-name]').value.trim(),
    sid:el.querySelector('[data-arm-sid]').value.trim(),strategy:el.querySelector('[data-arm-strategy]').value.trim(),
    ...(el.querySelector('[data-arm-share]').value===''?{}:{share:Number(el.querySelector('[data-arm-share]').value)})
  }));
}
document.addEventListener('paste',event=>{
  const input=event.target;
  if(!input.matches?.('[data-arm-sid]'))return;
  const text=event.clipboardData?.getData('text/plain')?.trim();
  if(!text||!/[\r\n]/.test(text))return;
  event.preventDefault();
  const lines=text.split(/\r\n|[\n\r]/).map(line=>line.trim());
  const fields=[...input.form.querySelectorAll('[data-arm-sid]')],from=fields.indexOf(input);
  if(lines.some(line=>!line||line.includes('\t')||line.length>input.maxLength)||lines.length>fields.length-from){
    toast('请粘贴一列 SID，每行对应一个已有分组。');return;
  }
  lines.forEach((line,i)=>{fields[from+i].value=line;});
  input.dispatchEvent(new Event('input',{bubbles:true}));
});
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
// A deliberate demand placement change establishes the active scope. Closed segments retain their snapshot.
function withDemandPlacements(row,placements){
  const next={...row,placements};
  delete next.trackingPlacements;
  if(placements.length<2)delete next.mergeTrackingPlacements;
  return next;
}
function trackPlacements(r){
  return r.trackingPlacements??r.placements??[];
}
function placementChoice(name,value,checked){
  return '<label><input type="checkbox" name="'+name+'" value="'+esc(value)+'" '+(checked?'checked':'')+'>'+esc(value)+'</label>';
}
function placementPresets(){
  return typeof workspaceState!=='undefined'&&workspaceState?.access?.placementPresets||['信息流','详情页推荐卡','周边推荐卡','搜索结果页','激励视频'];
}
function demandPlacementChoices(selected,name='placements'){
  const presets=placementPresets();
  return [...new Set([...selected,...presets])].map(value=>{
    const option=placementChoice(name,value,selected.includes(value));
    return presets.includes(value)?option:option.replace('</label>',' <small>历史值</small></label>');
  }).join('')||'<p>暂无可选版位</p>';
}
function placementPicker(name,selected,row={},empty='全部版位'){
  if(name==='placements'||name==='segmentPlacements'){
    const id=name==='placements'?'demand-placement':'segment-placement';
    return '<div class="field demand-placement" data-empty="'+esc(empty)+'"><label for="'+id+'-toggle">流量版位</label>'+
      '<button id="'+id+'-toggle" class="demand-select" type="button" aria-expanded="false" aria-controls="'+id+'-options"><span>'+esc(selected.join('、')||empty)+'</span></button>'+
      '<div id="'+id+'-options" class="demand-placement-menu" role="group" aria-label="流量版位" hidden>'+demandPlacementChoices(selected,name)+'</div></div>';
  }
  const options=new Set([...selected,...demandPlacements(row),...observedPlacements(row),
    ...(typeof rows==='undefined'?[]:rows.flatMap(r=>demandPlacements(r))),...placementPresets()]);
  return '<details class="placement-picker" data-placement-name="'+name+'" data-empty="'+empty+'"><summary>流量版位 · <span>'+esc(selected.join('、')||empty)+'</span></summary>'+
    '<div class="placement-options">'+[...options].map(v=>placementChoice(name,v,selected.includes(v))).join('')+'</div>'+
    '<div class="add-person"><input data-placement-new maxlength="120" placeholder="自定义版位" aria-label="自定义版位"><button type="button" class="outline" data-placement-add>添加版位</button></div></details>';
}
function editedPlacementValues(form,name){
  const inputs=Array.from(form.elements).filter(input=>input.type==='checkbox'&&input.name===name);
  return inputs.some(input=>input.checked!==input.defaultChecked)?inputs.filter(input=>input.checked).map(input=>input.value):null;
}
function placementValues(picker){
  return [...picker.querySelectorAll('input:checked')].map(input=>input.value);
}
function setDemandPlacementOpen(field,open){
  field.querySelector('.demand-select').setAttribute('aria-expanded',String(open));
  field.querySelector('.demand-placement-menu').hidden=!open;
}
document.addEventListener('click',event=>{
  const field=event.target.closest('.demand-placement');
  for(const open of document.querySelectorAll('.demand-placement-menu:not([hidden])')){
    if(open.parentElement!==field)setDemandPlacementOpen(open.parentElement,false);
  }
  const toggle=event.target.closest('.demand-select');
  if(field&&toggle)setDemandPlacementOpen(field,toggle.getAttribute('aria-expanded')==='false');
});
document.addEventListener('focusout',event=>{
  const field=event.target.closest?.('.demand-placement');
  if(field&&event.relatedTarget&&!field.contains(event.relatedTarget))setDemandPlacementOpen(field,false);
});
document.addEventListener('keydown',event=>{
  const field=event.target.closest?.('.demand-placement');
  if(event.key!=='Escape'||!field||field.querySelector('.demand-placement-menu').hidden)return;
  event.preventDefault();event.stopImmediatePropagation();
  setDemandPlacementOpen(field,false);field.querySelector('.demand-select').focus();
},true);
document.addEventListener('change',event=>{
  const field=event.target.closest?.('.demand-placement');
  if(field)field.querySelector('.demand-select span').textContent=placementValues(field).join('、')||field.dataset.empty;
});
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
      return '<option value="manual/'+s.number+'/'+esc(r.id)+'">自定义对照 · '+esc(r.name+scope)+' · '+esc(r.abStart)+' 至 '+esc(r.abEnd)+'</option>';
    }).join('');
  }).join('');
}
function segmentSelect(row,stage,origin){
  return '<label>'+(origin==='experiment'?'实验分段':'流量组')+'　<select aria-label="查看分析分段及自定义对照" data-origin="'+origin+'" data-active-run="'+stage.number+'" data-segment-row="'+row.id+'">'+segmentOptions(row,stage.number)+'</select></label>';
}
function segmentControls(row,stage){
  const recovery=!stage.closed&&!row.archived?'<button type="button" class="outline" data-recovery-action data-experiment-settings="'+row.id+'">记录回收决策</button>':'';
  return '<div class="sid-toolbar report-segment-bar">'+segmentSelect(row,stage,'experiment')+
    (stage.closed?'<small>只读快照 · '+esc(stage.closed)+' 切换</small>':'')+(typeof demoMode!=='undefined'&&!demoMode?experimentPlatformButton(row.id,stage.number,companyId):'')+
    '<details class="segment-actions"><summary>分段操作</summary><div>'+manualTrackingButton(row,stage)+recovery+
    '<button type="button" class="outline" data-export-segments="'+row.id+'">导出分段记录</button></div></details></div>';
}
// Close the segment menu after an action or when focus returns to the report.
document.addEventListener('click',event=>{
  const menu=document.querySelector('.segment-actions[open]');
  if(menu&&(!menu.contains(event.target)||event.target.closest('button')))menu.open=false;
});
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape')return;
  const menu=event.target.closest?.('.segment-actions[open]');
  if(menu){menu.open=false;menu.querySelector('summary').focus();}
});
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
    experimentPoolReturn=view.nav==='需求空间'?row.id:null;
    dialog.close();view.nav='实验数据';selectedExperiment=row.id;experimentScope=scopeForExperimentTarget(row,experimentScope);
  }
  viewingSegment={id:row.id,number:Number(type)};setExperimentRoute(row.id,Number(type));
  render();
});
document.addEventListener('click',e=>{
  const replace=e.target.closest('[data-remove-arm]');
  if(replace){
    const entry=replace.closest('.arm-entry'),list=entry.closest('.arm-list');
    if(list.children.length===1){
      const field=entry.querySelector('[data-arm-sid]');
      field.focus();field.select();
      toast('需保留一组，可直接修改组名和 SID');return;
    }
    const anchor=entry.nextElementSibling,next=anchor||entry.previousElementSibling;
    entry.remove();next.querySelector('[data-arm-name]').focus();
    list.dispatchEvent(new Event('input',{bubbles:true}));
    const header=list.previousElementSibling;
    header.querySelector('[data-undo-arm]')?.remove();
    const undo=document.createElement('button');
    undo.type='button';undo.className='outline';undo.dataset.undoArm='';
    undo.textContent='撤销移除';
    undo.onclick=()=>{
      list.insertBefore(entry,anchor?.isConnected?anchor:null);undo.remove();
      list.dispatchEvent(new Event('input',{bubbles:true}));entry.querySelector('input').focus();
    };
    header.append(undo);return;
  }
  const add=e.target.closest('[data-add-arm]');
  if(add){
    const list=add.closest('.arm-section').querySelector('.arm-list'),role=add.dataset.addArm;
    const name=(role==='control'?'对照组':'实验组')+' '+(list.children.length+1);
    list.insertAdjacentHTML('beforeend',armFields(role,{name},true));
    list.lastElementChild.querySelector('input').focus();list.dispatchEvent(new Event('input',{bubbles:true}));return;
  }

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
    if(!await reviewExperimentSetup(f))return;
    const records=rows;
    const row=records.find(r=>r.id===Number(f.dataset.row));
    if(!row||row.archived)throw Error('需求已归档或不可编辑。');
    const next=applyExperimentSetup(row,f,new Date().toISOString());
    if(next!==row&&!await saveFromEditor(f,records.map(r=>r.id===row.id?next:r)))return;
    finishDemandDialog(row.id);toast(next===row?'当前配置已是最新':'实验配置已保存');
  }catch(error){showArmIssue(f,error,f.querySelector('[role=alert]'));}
});
