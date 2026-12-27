import {project} from './history-fixture.mjs';
import {reviewHost,experiment,day,json} from './review-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const origin='https://workspace.example';
const actions=['project.context.read','project.review.read','project.memory.read','project.memory.lookup','project.analysis.read'];
const grant=(id,permissions,extra={})=>({id,company:'default',label:'模拟'+id,actions:permissions,token:crypto.randomUUID(),demandIds:['1'],...extra});
const writer=id=>grant(id,['project.context.read','analysis.submit']);
const decision='暂不扩大范围，先核实线索去重';
const metric=(a,b)=>({key:'cost',label:'有效获客成本',unit:'元',values:{'arm-1':a,'arm-2':b}});
const duplicate=n=>({key:'duplicate',label:'重复线索',status:n?'review':'ok',value:n,unit:'条'});
const different={question:{id:'billing',label:'获客成本'}};
const empty=coverage=>({facts:[],qualityChecks:[],inferences:[],limitations:['需核查覆盖'],
  provenance:{provider:'test',jobRef:'run-id',coverage,dataThrough:coverage==='pending'?null:day(7)}});
const settings='/api/agent/v1/connectors';

async function setup(t,{extra=[],reader={},row=experiment({metric:'deep'})}={}){
  const apps=[writer('source'),grant('reader',actions,{decisionLinks:true,...reader}),...extra];
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  const enable=async(app,enabled=true)=>{
    const {connectors}=await json(h.call(settings,null,h.actor,app.company));
    return json(h.call(settings,{connector:app.id,enabled,generation:connectors.find(a=>a.id===app.id).generation},h.actor,app.company));
  };
  const calls=[];
  const client=app=>projectClient({...app,url:origin},(url,init)=>{
    calls.push([init.method,url.pathname]);
    return agentApi(new Request(url,init),h.db,h.env);
  });
  const [source,inspector,...others]=apps.map(client);
  const provision=async company=>{
    await h.save(row,company);
    for(const app of apps.filter(x=>x.company===company))await enable(app);
  };
  await provision('default');
  let seq=0;
  const start=Date.now()-240000;
  async function submit(patch={},provider=source,demandId='1'){
    const context=await provider.context(demandId),e=context.experiment;
    const scope={...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'group_sum'};
    return provider.analysis(context,{schemaVersion:1,analysisId:'test-'+(++seq),demandId,segment:e.segment,
      generatedAt:new Date(start+seq*1000).toISOString(),configVersion:e.configVersion,
      skill:{id:'validity',version:'1'},question:{id:'quality',label:'获客成本'},scope,
      provenance:{provider:'test',jobRef:'run-id',coverage:'complete',dataThrough:day(7)},
      facts:[metric(50,45)],qualityChecks:[duplicate(0)],inferences:['未确认的推断'],recommendations:[],limitations:[],
      ...(typeof patch==='function'?patch(scope):patch)});
  }
  const capture=async(r,text=decision,more={},company='default',id=1)=>(await h.command({op:'capture',
    parts:[{kind:'decision',text}],...(r?{analysisReceipt:r.id}:{}),...more},h.actor,company,id)).items[0];
  const target=async(r,c=inspector)=>({receipt:r.id,key:(await c.question('1',r.id)).items[0].key});
  const read=(input,c=inspector)=>c.questionDecisions('1',input);
  const index=async(r,c=inspector)=>read(await target(r,c),c);
  return Object.assign(h,{row,apps,enable,calls,source,inspector,others,provision,submit,capture,target,read,index});
}

const tracer=()=>grant('documents',['project.context.read','project.lineage.read','project.impact.read',
    'project.memory.read','project.memory.lookup','project.materials.read'],{demandIds:['1','2','3']});
async function threePhases(h){
  const original=await h.capture(await h.submit());
  const view=(id,name,body)=>json(h.call('/api/project-memory?id='+id+'&view='+name,body));
  const cite=async(child,parent,n)=>{
    await h.save(project(child));
    const pair={parentVersion:(await view(parent,'versions')).version,demandVersion:(await view(child,'versions')).version};
    const {edge}=await view(child,'lineage',{op:'link',parent:String(parent),...pair});
    await view(child,'citations',{op:'cite',edge,thread:n.id,version:n.version,doc:'plan',edition:1,...pair});
  };
  await cite(2,1,original);
  const later=await h.command({op:'add',kind:'decision',text:'仅在原位置使用',doc:{id:'plan',version:1}},h.actor,'default',2);
  await cite(3,2,later.item);
  await h.command({op:'correct',id:original.id,baseVersion:original.version,kind:'decision',text:'补充核实去重'});
  return original;
}

export {tracer,threePhases,origin,actions,grant,writer,decision,metric,duplicate,different,empty,settings,setup};
