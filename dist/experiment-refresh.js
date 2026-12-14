'use strict';

// Signals carry routing metadata only. Each subscriber reads through its own authorized API.
let experimentRefreshChannel;
function companyRefreshChannel(company){
  if(typeof window==='undefined'||typeof BroadcastChannel!=='function'||company!==companyId)return null;
  const name='flowdesk.experiment-data-refresh.v1/'+encodeURIComponent(company);
  if(experimentRefreshChannel?.name===name)return experimentRefreshChannel;
  experimentRefreshChannel?.close();
  try{
    experimentRefreshChannel=new BroadcastChannel(name);
    experimentRefreshChannel.onmessage=({data})=>{
      if(data?.company===companyId&&['manual','auto','config'].includes(data.reason))
        document.dispatchEvent(new CustomEvent('experiment-data-refresh',{detail:data}));
    };
    return experimentRefreshChannel;
  }catch{return null;} // Restricted browser contexts can still refresh the current document.
}
const experimentRefreshSenders=new WeakMap();

function emitExperimentRefresh({company,demandId=null,segment=null,placement=null,configVersion=null,reason},sender){
  if(typeof document.dispatchEvent!=='function')return;
  const detail={company,demandId:demandId==null?null:String(demandId),segment:segment==null?null:Number(segment),placement:placement||null,configVersion,reason};
  const event=new CustomEvent('experiment-data-refresh',{detail});
  if(sender)experimentRefreshSenders.set(event,sender);
  document.dispatchEvent(event);
  companyRefreshChannel(company)?.postMessage(detail);
}
// Observe the visible host rather than the initially empty/hidden data placeholder.
function watchExperimentReads(node,{company,demandId,segment,anchor=node,accept=()=>true,read}){
  companyRefreshChannel(company);
  let cause='mount',timer=null,busy=false,dirty=true,closed=false,inView=typeof IntersectionObserver==='undefined';
  const visible=()=>!closed&&node.isConnected&&!document.hidden&&inView&&
    !anchor.closest?.('[hidden]')&&(typeof companyId==='undefined'||company===companyId);
  function schedule(){
    if(timer!==null||busy||!dirty||!visible())return;
    timer=setTimeout(async()=>{
      timer=null;
      if(!visible())return;
      dirty=false;busy=true;
      try{await read(cause);}finally{busy=false;schedule();}
    },65);
  }
  function invalidate(trigger='visible'){cause=trigger;dirty=true;schedule();}
  function onEvent(event){
    const d=event.detail;
    if(d?.company!==company||experimentRefreshSenders.get(event)===node||
       (demandId!=null&&d.demandId!=null&&String(demandId)!==String(d.demandId))||
       (segment!=null&&d.segment!=null&&Number(segment)!==Number(d.segment))||!accept(d))return;
    invalidate('event');
  }
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
    inView=entries.at(-1).isIntersecting;
    if(!inView&&busy)dirty=true;
    if(inView)schedule();
  }):null;
  observer?.observe(anchor);
  document.addEventListener('experiment-data-refresh',onEvent);
  document.addEventListener('visibilitychange',invalidate);
  schedule();
  return {visible,invalidate,close(){
    closed=true;clearTimeout(timer);observer?.disconnect();
    document.removeEventListener('experiment-data-refresh',onEvent);
    document.removeEventListener('visibilitychange',invalidate);
  }};
}

function experimentInputsChanged(before,after){
  if(!before||!after)return true;
  const fields=['experimentId','experimentArms','segmentHistory','sid','sidStart','launchDate','expStart','expStartMode','priorSwitchDays','expEnd','placements',
    'trackingPlacements','didWindows','primaryMetric','unit','externalEnd','demandEnd','collected','state','archived','visibility'];
  return fields.some(key=>JSON.stringify(before[key])!==JSON.stringify(after[key]));
}
