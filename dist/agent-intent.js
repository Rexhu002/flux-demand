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
