'use strict';

function scheduleDemoRuns(params){
    const sources=[{id:'mock-hive',label:'模拟 Hive'}],now=Date.now(),states=['paused','failed','ready','running','queued','queued','ended'];
    const portfolio=typeof hiveFixture==='undefined'?[]:[...(hiveFixture?.portfolio||[])];
    const linked=typeof rows!=='undefined'&&rows.find(r=>r.id===1001);
    if(linked)for(const stage of allSegments(linked)){
      const places=reportPlacementScope(companyId,linked.id,stage).options;
      if(places.length)portfolio.push({id:linked.id,title:linked.title,segment:stage.number,placement:places.length===1?places[0]:places});
    }
    const all=portfolio.map((r,i)=>{
      const status=states[i%states.length],placement=r.placements||r.placement;
      const row=typeof rows!=='undefined'&&rows.find(v=>v.id===r.id);
      const stage=row&&allSegments(row).find(s=>s.number===(r.segment||1));
      const snapshot=stage&&demoExternalSnapshot(row,stage);
      const by=snapshot?.byPlacement||{}, dates=new Map();
      for(const [place,result] of Object.entries(by))for(const d of result.days||[]){
        if(!dates.has(d.date))dates.set(d.date,[]);
        dates.get(d.date).push({place,status:d.status});
      }
      const days=[...dates].sort(([a],[b])=>b.localeCompare(a));
      const dayCoverage={expected:days.length,confirmed:days.filter(([,p])=>p.every(d=>d.status!=='pending')).length,paired:days.filter(([,p])=>p.every(d=>d.status==='ready')).length};
      const unpairedDays=days.map(([date,p])=>({date,places:p.filter(d=>d.status==='no_data').map(d=>d.place)})).filter(d=>d.places.length).slice(0,10);
      return {dayCoverage,unpairedDays,demandId:r.id,title:r.title,segment:r.segment||1,placement,source:sources[0].id,sourceLabel:sources[0].label,configVersion:'demo-'+r.id+'-'+(r.segment||1),
        status,archived:!!(row?.archived||r.archived),inFlight:status==='running',nextAttemptAt:['ended','paused','running'].includes(status)?null:now+(i+1)*60000,lastAttemptAt:now-300000,lastSuccessAt:i===0?null:now-3600000,
        consecutiveFailures:status==='paused'?3:status==='failed'?1:0,errorCode:['failed','paused'].includes(status)?'SOURCE_UNAVAILABLE':null,
        dataThrough:Array.isArray(placement)?Object.fromEntries(placement.map(p=>[p,hiveFixture.asOf])):hiveFixture.asOf,placementErrors:Array.isArray(placement)&&placement.length>1?{[placement[1]]:'TIMEOUT'}:{}};
    }).filter(r=>(!r.archived||params.includeArchived===true||params.includeArchived==='true'||params.archivedActive==='1')&&(params.archivedActive!=='1'||r.archived&&r.status!=='ended')&&(params.coverage!=='unpaired'||r.unpairedDays.length)&&(params.coverage!=='late'||r.status!=='ready'&&r.status!=='ended'||Object.keys(r.placementErrors||{}).length)&&(!params.demandId||r.demandId===Number(params.demandId)&&r.segment===Number(params.segment))&&(!params.status||r.status===params.status||params.status==='attention'&&(['paused','failed'].includes(r.status)||Object.keys(r.placementErrors||{}).length))&&(!params.source||r.source===params.source))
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
