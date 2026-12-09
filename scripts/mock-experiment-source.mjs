// Standalone, read-only fixture. Generates group-level metrics from query parameters.
import http from 'node:http';
import {pathToFileURL} from 'node:url';
const dayMs=86400000;
export function mockExperimentResult(q,through=new Date(Date.now()+8*3600000-dayMs).toISOString().slice(0,10),mode='auto'){
  const dateOk=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s);
  if(q.schemaVersion!==1||q.timezone!=='Asia/Shanghai'||!q.requestId||!q.configVersion||!q.placement||
    !dateOk(q.startDate)||!dateOk(q.endDate)||q.startDate>q.endDate||Date.parse(q.endDate)-Date.parse(q.startDate)>30*dayMs||
    ![q.controlSids,q.treatmentSids].every(a=>Array.isArray(a)&&a.length&&a.every(v=>typeof v==='string'&&v)))throw Error('INVALID_QUERY');
  if(q.placements!==undefined){
    const {placements,...legacy}=q;
    if(!Array.isArray(placements)||!placements.length||!placements.includes(q.placement)||new Set(placements).size!==placements.length||
      placements.some(p=>typeof p!=='string'||!p.trim()||p!==p.trim()||p.length>120))throw Error('INVALID_QUERY');
    if(placements.length>1){
      const pages=placements.map(placement=>mockExperimentResult({...legacy,placement},through,mode));
      return {...pages[0],placementMeta:Object.fromEntries(placements.map(p=>[p,{dataThrough:through}])),
        days:pages[0].days.map(({date,status},i)=>({date,status,placements:Object.fromEntries(placements.map((p,j)=>{
          const {date:day,...entry}=pages[j].days[i];return [p,entry];
        }))}))};
    }
  }
  const days=[];
  for(let t=Date.parse(q.startDate);t<=Date.parse(q.endDate);t+=dayMs){
    const date=new Date(t).toISOString().slice(0,10);
    if(date>through){days.push({date,status:'pending'});continue;}
    if(date.endsWith('-01')){days.push({date,status:'no_data'});continue;}
    const metrics=sids=>{
      let hash=0;for(const c of [q.placement,...sids,date].join('|'))hash=(hash*31+c.charCodeAt(0))>>>0;
      return {impressions:1000+hash%5000+.5,clicks:10+hash%72,spend:Math.round((hash%1000+sids.length)/3)/10,deep:0};
    };
    if(q.arms?.length&&(mode==='groups'||mode==='auto'&&q.arms.length>2)){
      days.push({date,status:'ready',groups:Object.fromEntries(q.arms.map(a=>[a.id,metrics(a.sids)]))});
    }else days.push({date,status:'ready',control:metrics(q.controlSids),treatment:metrics(q.treatmentSids)});
  }
  return {schemaVersion:1,requestId:q.requestId,configVersion:q.configVersion,dataThrough:through,aggregation:'source_group_mean',days};
}
export function mockExperimentAdapter(){
  return http.createServer(async(req,res)=>{
    const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
    if(req.method!=='POST'||req.url!=='/v1/experiment-data/query')return send(404,{code:'INVALID_QUERY'});
    try{
      let text='';for await(const part of req){text+=part;if(text.length>16384)throw Error();}
      send(200,mockExperimentResult(JSON.parse(text),process.env.MOCK_DATA_THROUGH||undefined,process.env.MOCK_EXPERIMENT_MODE||'auto'));
    }catch{send(400,{code:'INVALID_QUERY'});}
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  mockExperimentAdapter().listen(Number(process.env.MOCK_PORT||8091),'127.0.0.1',()=>console.log('模拟实验数据源已就绪'));
}
