'use strict';

function scheduleDemoRuns(params){
    const sources=[{id:'mock-hive',label:'模拟 Hive'}],now=Date.now(),states=['paused','failed','ready','running','queued','queued','ended'];
    const all=(typeof hiveFixture==='undefined'?[]:hiveFixture?.portfolio||[]).map((r,i)=>{
      const status=states[i%states.length],placement=r.placements||r.placement;
      return {demandId:r.id,title:r.title,segment:1,placement,source:sources[0].id,sourceLabel:sources[0].label,configVersion:'demo-'+r.id,
        status,archived:false,inFlight:status==='running',nextAttemptAt:['ended','paused','running'].includes(status)?null:now+(i+1)*60000,lastAttemptAt:now-300000,lastSuccessAt:i===0?null:now-3600000,
        consecutiveFailures:status==='paused'?3:status==='failed'?1:0,errorCode:['failed','paused'].includes(status)?'SOURCE_UNAVAILABLE':null,
        dataThrough:Array.isArray(placement)?Object.fromEntries(placement.map(p=>[p,hiveFixture.asOf])):hiveFixture.asOf,placementErrors:Array.isArray(placement)?{[placement[1]]:'TIMEOUT'}:{}};
    }).filter(r=>(!params.status||r.status===params.status)&&(!params.source||r.source===params.source))
      .sort((a,b)=>(a.nextAttemptAt??Infinity)-(b.nextAttemptAt??Infinity)||a.demandId-b.demandId);
    return {sources,enabled:true,canOperate:false,page:params.page,pageSize:50,total:all.length,runs:all.slice((params.page-1)*50,params.page*50)};
}

FlowdeskSchedules.registerProvider('experiments',{
  async list({company,filters,demo}){
    const result=demo?scheduleDemoRuns(filters):await externalRequest(company,{view:'runs',...filters});
    return {...result,runs:result.runs.map(r=>{
      const places=Array.isArray(r.placement)?r.placement:[r.placement];
      return {...r,subtitle:'AD-'+r.demandId+' · 第 '+r.segment+' 段'+(r.archived?' · 已归档':''),
        scopes:places.map(name=>({name,through:Array.isArray(r.placement)?r.dataThrough?.[name]:r.dataThrough,
          error:Object.hasOwn(r.placementErrors||{},name)?r.placementErrors[name]:null})),
        ref:{id:r.demandId,segment:r.segment,version:r.configVersion}};
    })};
  },
  refresh({company,ref}){
    return externalRequest(company,{id:ref.id,segment:ref.segment},{configVersion:ref.version});
  }
});
