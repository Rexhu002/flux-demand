import {reviewHost,day,json,experiment} from './review-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {workspaceClient} from '../adapters/workspace/client.mjs';

export async function fixture(t,{places=['推荐卡'],arms=2,did=false}={}){
  const app=(id,action,company='default')=>({id,company,label:'模拟'+id,token:crypto.randomUUID(),
    actions:['project.context.read',action],demandIds:['1']});
  const apps=[app('report','analysis.submit'),app('warehouse','analysis.submit'),app('read','project.analysis.read'),
    app('other','project.analysis.read','east')];
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  const row={...experiment({places,arms,did}),title:'推荐卡排序'};
  await h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('east','模拟空间','-',1)")]);
  for(const d of row.sidDaily){
    const control=d.sid===row.experimentArms[0].sid;
    d.spend=(control?1400:1512)/places.length;
    d.deep=(control?40:48)/places.length;
  }
  await h.save(row);
  const toggle=async({id,company},enabled)=>{
    const route='/api/agent/v1/connectors';
    const {generation}=(await json(h.call(route,null,h.actor,company))).connectors.find(a=>a.id===id);
    return json(h.call(route,{connector:id,enabled,generation},h.actor,company));
  };
  for(const item of apps)await toggle(item,true);
  const calls=[];
  const [report,warehouse,reader,other]=apps.map(app=>projectClient({...app,url:'https://example.test'},(u,opts)=>{
    calls.push([opts.method,u.pathname,u.search]);return agentApi(new Request(u,opts),h.db,h.env);
  }));
  const ws=workspaceClient({fetcher:(path,opts)=>h.call(path,opts.body?JSON.parse(opts.body):null)});
  let clock=Date.now()-20000;
  const submit=async(writer,edit=()=>{})=>{
    const ctx=await writer.context('1'),e=ctx.experiment;
    const body={schemaVersion:1,analysisId:crypto.randomUUID(),generatedAt:new Date(++clock).toISOString(),demandId:'1',
      segment:e.segment,configVersion:e.configVersion,skill:{id:'leads',version:'1'},question:{id:'quality',label:'有效线索'},
      scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'group_sum'},
      provenance:{provider:writer===report?'dashboard':'records',jobRef:'secret-job',coverage:'complete',dataThrough:day(7)},
      facts:[{key:'other',label:'样本',unit:'个',values:Object.fromEntries(e.arms.map(a=>[a.id,5]))}],
      qualityChecks:[{key:'dedup',label:'残余重复',unit:'条',status:'ok',value:0}],
      leadDays:[5,6,7].map(n=>({date:day(n),unlinked:0,duplicates:0,conflicts:0,
        groups:Object.fromEntries(e.arms.map(({id},i)=>[id,i?
          {spend:1512,deep:48,valid:writer===report?32:24}:{spend:1400,deep:40,valid:28}]))})),
      limitations:[],inferences:['不可转发推断'],recommendations:['不可转发建议']};
    edit(body,e);
    return writer.analysis(ctx,body);
  };
  return Object.assign(h,{row,submit,report,warehouse,reader,other,ws,calls,apps,toggle});
}
