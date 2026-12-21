'use strict';
// A conservative fallback for teams without a model. Never infer a project from its title.
globalThis.FlowScheduleIntent=function(text,{demandId='',occurredAt,timezone='Asia/Shanghai'}={}){
  if(typeof text!=='string'||text.length>500||/[?？]|(?:待定|取消|撤回|暂缓|不改|原计划)/.test(text))return null;
  text=text.replace(/(\d)\s+([年月日])/g,'$1$2');
  const match=/^\s*(?:AD-(\d+)\s*)?(?:研发(?:排期)?|排期|开发(?:排期)?)\s*(?:调整到|改到|改为|调整为|从|为)?\s*[:：]?\s*(.+?)\s*[。！!]?\s*$/i.exec(text);
  if(!match||(match[1]&&demandId&&match[1]!==demandId))return null;
  const id=match[1]||demandId;
  if(!/^[1-9]\d{0,15}$/.test(id)||!Number.isSafeInteger(Number(id)))return null;
  const dates=match[2].match(/^(?:(\d{4})[-/.年]\s*)?(\d{1,2})[-/.月]\s*(\d{1,2})日?\s*(?:至|到|~|～|—|–|-)\s*(?:(\d{4})[-/.年]\s*)?(?:(\d{1,2})[-/.月]\s*)?(\d{1,2})日?(?:[，,]\s*预计\s*(?:\d{1,4}[-/.年月]){0,2}\d{1,2}日?上线)?$/);
  if(!dates)return null;
  const [,year,m,d,y2,m2,d2]=dates;
  let y=year;
  if(!y){
    if(!occurredAt||!timezone)return null;
    try{y=new Intl.DateTimeFormat('en-US',{year:'numeric',timeZone:timezone}).format(new Date(occurredAt));}
    catch{return null;}
  }
  const iso=(year,month,day)=>year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0');
  const planStart=iso(y,m,d),planEnd=iso(y2||y,m2||m,d2);
  if(planEnd<planStart||![planStart,planEnd].every(v=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v))return null;
  return {target:{demandId:id},evidenceType:'plan',action:'schedule.update',values:{planStart,planEnd}};
};

globalThis.FlowProjectStates=['产品方案设计','技术/设计方案产出','待排期','开发中','实验中','已结束','暂停'];
globalThis.FlowProjectIntent=function(text,options={}){
  const schedule=globalThis.FlowScheduleIntent(text,options);
  if(schedule)return schedule;
  if(typeof text!=='string'||text.length>1000||/[?？\r\n]/.test(text))return null;
  const match=/^\s*(?:AD-(\d+)\s*)?(.+?)\s*[。！!]?\s*$/i.exec(text);
  if(!match||options.demandId&&match[1]&&options.demandId!==match[1])return null;
  const demandId=match[1]||options.demandId;
  if(!/^[1-9]\d{0,15}$/.test(demandId)||!Number.isSafeInteger(Number(demandId)))return null;
  const base={target:{demandId},evidenceType:'statement'};
  const state=/^(?:需求)?状态\s*(?:改为|调整为|改成|切换到|[:：=])?\s*(\S+?)(?:\s+取数截至\s*(\d{4}-\d\d-\d\d))?$/.exec(match[2]);
  if(state&&globalThis.FlowProjectStates.includes(state[1])&&(!state[2]||state[1]==='已结束'))
    return {...base,action:'demand.status',values:{state:state[1],...(state[2]?{externalEnd:state[2]}:{})}};
  const groups=/^第\s*(\d+)\s*段\s+(\d{4}-\d\d-\d\d)\s+(.+?)(?:\s+原因[：:\s]+(.+))?$/.exec(match[2]);
  if(!groups||!Number.isSafeInteger(+groups[1])||+groups[1]<1)return null;
  const changes=[];
  for(const part of groups[3].split(/[;；]/)){
    const item=/^(.+?)\s+(?:SID\s*(?:改为|改成|[:：=])\s*([^\s;；]+))?(?:\s*(?:计划)?流量(?:占比)?\s*(?:改为|改成|[:：=])\s*(\d+(?:\.\d+)?)\s*[%％])?$/i.exec(part.trim());
    if(!item||!item[2]&&!item[3])return null;
    changes.push({name:item[1].trim(),...(item[2]?{sid:item[2]}:{}),...(item[3]?{share:+item[3]}:{})});
  }
  return {...base,action:'experiment.groups',values:{segment:+groups[1],effectiveDate:groups[2],changes,...(groups[4]?{reason:groups[4]}:{})}};
};
