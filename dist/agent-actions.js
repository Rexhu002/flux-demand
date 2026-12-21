'use strict';
// Shared preview rules. Authorization, persistence and final version checks stay on the server.
globalThis.FlowAgentActions=function(validateArms){
function agentFail(status,message){throw Object.assign(new Error(message),{agentStatus:status});}
function agentOnly(value,fields){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!fields.includes(key)))
    agentFail(422,'请仅提交约定的字段');
}
const agentDay=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
function agentCurrent(row,action){
  if(action==='demand.status'){
    const linked=row.state==='实验中'||row.trackedExperiment||row.experimentArms?.length||row.segmentHistory?.length||
      ['experimentId','launchDate','expStart','expStartMode','sidStart','armDraftStart','expEnd','primaryMetric','unit','control','treatment','guardrail','collected','source','conclusion','sid'].some(k=>row[k]!=null&&row[k]!=='')||
      row.dailyMeasurements?.length||row.metricGroups?.length;
    return {state:row.state,linked:!!linked,externalEnd:row.externalEnd||'',expEnd:row.expEnd||''};
  }
  if(action==='experiment.groups')return {segment:(row.segmentHistory?.length||0)+1,effectiveDate:row.sidStart||'',
    arms:(row.experimentArms||[]).map(({name,sid,share,role})=>({name,sid,share:share??null,role}))};
  return {planStart:row.planStart||'',planEnd:row.planEnd||''};
}
function agentValues(values,action){
  if(action==='demand.status'){
    agentOnly(values,['state','externalEnd']);
    if(!globalThis.FlowProjectStates.includes(values.state)||values.externalEnd!==undefined&&
      (values.state!=='已结束'||!agentDay(values.externalEnd)))agentFail(422,'请检查需求状态和外部取数截止日');
    return {state:values.state,...(values.externalEnd?{externalEnd:values.externalEnd}:{})};
  }
  if(action==='experiment.groups'){
    agentOnly(values,['segment','effectiveDate','changes','reason']);
    const {segment,effectiveDate,changes,reason=''}=values;
    if(!Number.isSafeInteger(segment)||segment<1||!agentDay(effectiveDate)||!Array.isArray(changes)||!changes.length||
      changes.length>50||typeof reason!=='string'||reason.length>200)agentFail(422,'请检查段号、生效日、调整分组和原因');
    const seen=new Set();
    return {segment,effectiveDate,changes:changes.map(change=>{
      agentOnly(change,['name','sid','share']);
      const {name,sid,share}=change;
      if(typeof name!=='string'||!name.trim()||seen.has(name)||name.length>80||
        sid===undefined&&share===undefined||sid!==undefined&&(typeof sid!=='string'||sid.length>240||sid.split(/[,，、]/).some(x=>!x.trim()||/\s/.test(x.trim())))||
        share!==undefined&&(!Number.isFinite(share)||share<0||share>100))agentFail(422,'请核对组名、SID 和计划流量百分比，不能重复填写同一组');
      seen.add(name);
      return {name,...(sid===undefined?{}:{sid:sid.split(/[,，、]/).map(x=>x.trim()).join(',')}),...(share===undefined?{}:{share})};
    }),reason:reason.trim()};
  }
  agentOnly(values,['planStart','planEnd']);
  const {planStart,planEnd}=values;
  if(![planStart,planEnd].every(agentDay)||planStart>planEnd)agentFail(422,'请检查研发起止日，结束日不能早于开始日');
  return {planStart,planEnd};
}
// Preview and confirmation use the identical transition on the server's own snapshot.
function agentApply(row,action,values,at,actor=null,label=''){
  const before=agentCurrent(row,action),who=actor?.subject;
  let update=values,text;
  if(action==='experiment.groups'){
    if(values.segment!==before.segment)agentFail(409,'实验段已变化，请按当前段重新提出建议');
    if(!before.arms.length)agentFail(422,'请先在实验配置中设置对照组和实验组');
    if(actor&&!values.reason)agentFail(422,'请先补充本次调整原因');
    const arms=row.experimentArms.map(a=>({...a}));
    const effects=[];
    for(const change of values.changes){
      const matches=arms.filter(a=>a.name===change.name);
      if(matches.length!==1)agentFail(422,'未匹配到唯一的实验分组，请核对组名');
      const arm=matches[0];
      const key=sid=>JSON.stringify(sid.split(/[,，、]/).map(x=>x.trim()).sort());
      if(change.sid&&key(arm.sid)!==key(change.sid)){arm.sid=change.sid;effects.push('SID');}
      if(change.share!==undefined&&change.share!==arm.share){arm.share=change.share;effects.push('计划流量');}
    }
    if(!effects.length)agentFail(422,'SID 与计划流量没有变化');
    try{
      validateArms(arms);
      const today=new Date(Date.parse(at)+8*3600000).toISOString().slice(0,10);
      const next=globalThis.FlowSegmentModel.switchSegment(row,{arms,sid:arms.find(a=>a.role==='treatment').sid,original:row.sid||'',
        start:values.effectiveDate,reason:values.reason||'待补充'},at,today);
      const log=next.logs.at(-1);
      log.actor=who;log.text='确认'+[...new Set(effects)].join('与')+'调整（'+label+'） '+log.text;
      return next;
    }catch(error){agentFail(422,error.message);}
  }
  if(action==='demand.status'){
    if(before.state===values.state)agentFail(422,'需求状态没有变化');
    if(values.state==='已结束'&&before.linked){
      if(actor&&!values.externalEnd)agentFail(422,'请确认外部取数截止日');
      if(values.externalEnd&&before.expEnd&&values.externalEnd>before.expEnd)agentFail(422,'外部取数截止日不能晚于观察结束日');
    }else if(values.externalEnd)agentFail(422,'该状态不需要设置外部取数截止日');
    if(before.state==='已结束')update={...values,externalEnd:undefined};
    text='确认需求状态（'+label+'） '+before.state+' → '+values.state+(values.externalEnd?'，外部取数截至 '+values.externalEnd:'');
  }else{
    if(JSON.stringify(before)===JSON.stringify(values))agentFail(422,'与当前研发排期相同，无需调整');
    text='确认研发排期建议（'+label+'） '+values.planStart+' 至 '+values.planEnd;
  }
  return {...row,...update,updated:at,logs:[...row.logs,{at,actor:who,text}]};
}
return {agentOnly,agentCurrent,agentValues,agentApply};
};
