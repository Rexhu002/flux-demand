// Per-reader delivery preferences for an authorized in-domain host.
// No server writes, file access or access to personal workspace receipts.
import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {reviewSnapshot,reviewReason} from './review-changes.mjs';
import {prepareBrief} from './review-daily.mjs';

const record=(v,fields)=>v&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const same=(value,expected)=>hash(value)&&timingSafeEqual(Buffer.from(value),Buffer.from(expected));
const dispositions={acknowledge:'acknowledged',snooze:'snoozed',ignore:'ignored',restore:'pending'};
const reasons={restored:'已恢复到待看清单',snooze_due:'暂缓已到期'};
const reason=code=>Object.hasOwn(reasons,code)?{code,message:reasons[code]}:reviewReason(code);
const day=86400000;
function fail(cliCode,message,status){throw Object.assign(Error(message),{cliCode,status});}
function invalid(){fail('INBOX_INVALID','清单进度无效或读者、实例、公司、应用已变化。请核对后重新开始。');}
function stale(){fail('INBOX_STALE','当前项目或处理状态已变化，请重读清单后再操作。',409);}
function badAction(){fail('INVALID_ACTION','请从当前清单选择一个项目。暂缓日期须在北京时间明天至 90 天后之间。');}

function validateAction(action,today){
  const until=action?.until;
  if(!record(action,until===undefined?['demandId','ticket','op']:['demandId','ticket','op','until'])||
     !hash(action.ticket)||typeof action.demandId!=='string'||!/^[1-9]\d{0,15}$/.test(action.demandId)||
     !Number.isSafeInteger(Number(action.demandId))||typeof action.op!=='string'||!Object.hasOwn(dispositions,action.op))badAction();
  if(until!==undefined){
    if(action.op!=='snooze'||typeof until!=='string'||!/^\d{4}-\d\d-\d\d$/.test(until)||
       !Number.isFinite(Date.parse(until))||new Date(until).toISOString().slice(0,10)!==until||
       until<=today||Date.parse(until)-Date.parse(today)>90*day)badAction();
  }
}

// Only compact local state. The position of each row is bound to the signed
// checkpoint, never to the sort order of a preview. Canonicalize JSON fields.
function signState(sign,state){
  const {checkpoint,slots}=state;
  if(!record(state,['schemaVersion','checkpoint','slots','signature'])||state.schemaVersion!==1||
     !hash(checkpoint?.signature)||!Array.isArray(slots)||slots.length>50||slots.length!==checkpoint.entries?.length)invalid();
  const rows=slots.map(s=>{
    if(!record(s,['status','at','until','nonce','progress','basis','codes'])||
       !Array.isArray(s.codes)||s.codes.length>12||s.codes.some(c=>typeof c!=='string'||c.length>32)||
       !['pending','snoozed','acknowledged','ignored'].includes(s.status)||typeof s.nonce!=='string'||
       !Number.isSafeInteger(s.at)||(s.until!==null&&typeof s.until!=='string')||
       !(s.progress===null||Number.isSafeInteger(s.progress))||!(s.basis===null||hash(s.basis)))invalid();
    return [s.status,s.at,s.until,s.nonce,s.progress,s.basis,s.codes];
  });
  return sign(['state',checkpoint.signature,rows]);
}

export async function reviewInbox(client,origin,company,token,reader,input){
  if(typeof reader!=='string'||!/^[\w.:-]{1,128}$/.test(reader))
    fail('READER_REQUIRED','请由宿主为已验证的读者配置独立代号。');
  const start=record(input,['start'])&&input.start===true;
  if(!start&&!record(input,['state'])&&!record(input,['state','action']))invalid();
  const sign=parts=>createHmac('sha256',token).update(JSON.stringify(
    ['flowdesk-review-inbox-v1',origin,company,reader,...parts])).digest('hex');
  const {state:prior,action}=input;
  if(!start&&(!prior||!same(prior.signature,signState(sign,prior))))invalid();
  const at=Date.now(),today=new Date(at+28800000).toISOString().slice(0,10);
  if(!start&&Object.hasOwn(input,'action'))validateAction(action,today);
  // The underlying scan verifies the full checkpoint, re-reads every grant,
  // and never returns a title from local state when a project disappears.
  const snapshot=await reviewSnapshot(client,origin,company,token,prior?.checkpoint);
  const {current,changes}=snapshot;
  const {checkpoint,...directory}=changes;
  if(changes.asOf!==today)stale();
  const previous=new Map(prior?.checkpoint.entries.map((e,i)=>[e.key,prior.slots[i]]));
  const updates=new Map(changes.items.map(x=>[x.demandId,x.reasons.map(r=>r.code)]));
  const slots=[],controls=[],pending=[],handled=[];
  const totals={pending:0,acknowledged:0,snoozed:0,ignored:0};
  let freshCount=0,applied=null;
  for(const [i,item] of current.entries()){
    const {demandId,revision,title,period,pairedDays}=item;
    const key=checkpoint.entries[i].key,old=previous.get(key);
    const ticket=s=>sign(['selection',key,revision,s.nonce]);
    const basis=sign(['range',key,period?.start,period?.intervention,period?.baselineEnd,period?.excluded,item.baselineDays]);
    const create=(status,codes=[],until=null)=>({status,at,until,nonce:randomUUID(),codes,
      progress:status==='pending'?null:pairedDays,basis:status==='pending'?null:basis});
    const codes=updates.get(demandId)??[];
    const due=old?.status==='snoozed'&&old.until<=today;
    // Mute only a growing paired-day count in an otherwise unchanged scope.
    // Reaching even one additional agreement, losing days or a new warning
    // takes precedence over a prior dismissal or snooze.
    const complete=item.progress?.complete??(item.state==='ready');
    const growth=complete&&old?.basis===basis&&pairedDays>old.progress&&codes.length===1&&codes[0]==='coverage_changed';
    let next=old,fresh=false;
    if(action?.demandId===demandId){
      const canApply=old?.status==='pending'?action.op!=='restore':action.op==='restore';
      if(!old||due||codes.length||!canApply||!same(action.ticket,ticket(old)))stale();
      const until=action.op==='snooze'?action.until??new Date(Date.parse(today)+day).toISOString().slice(0,10):null;
      next=create(dispositions[action.op],action.op==='restore'?['restored']:[],until);
      applied={demandId,op:action.op,status:next.status,until,at:new Date(at).toISOString()};
    }else if(!old||due||codes.length&&!(growth&&['snoozed','ignored'].includes(old.status))){
      next=create('pending',due?['snooze_due',...codes]:codes);
      fresh=true;freshCount++;
    }else if(growth){
      next={...old,progress:pairedDays};
    }
    slots.push(next);
    totals[next.status]++;
    controls.push({demandId,ticket:ticket(next)});
    if(next.status==='pending'){
      pending.push({...item,reasons:next.codes.map(reason),fresh,pendingSince:new Date(next.at).toISOString()});
    }else{
      handled.push({demandId,revision,title,status:next.status,until:next.until,handledAt:new Date(next.at).toISOString()});
    }
  }
  if(action&&!applied)stale();
  const summary=['待看 '+pending.length+' 个',freshCount?'本轮新到或更新 '+freshCount+' 个':'本轮无新增',
    totals.acknowledged&&'已看 '+totals.acknowledged+' 个',totals.snoozed&&'暂缓 '+totals.snoozed+' 个',
    totals.ignored&&'忽略 '+totals.ignored+' 个'].filter(Boolean).join('，')+'。';
  const result=await prepareBrief(client,snapshot,pending,'我的待看清单',summary);
  const state={schemaVersion:1,checkpoint,slots,signature:null};
  state.signature=signState(sign,state);
  return {...directory,view:'review-inbox',...result,quiet:!freshCount,freshCount,totals,handled,applied,controls,state};
}
