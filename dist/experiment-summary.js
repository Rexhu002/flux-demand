'use strict';

// Overview numbers are display-only. Keep external results separate from editable workspace observations.
function externalDayOverview(run,expanded=false){
  const parts=run.placements.map(place=>{
    const day=place.latest;
    if(!day)return {label:place.placement+' · '+(place.failed?'取数失败':place.status==='no_data'?'已产出，无成对数据':'待产出'),date:''};
    const series=day.groups?run.arms.map(a=>({role:a.role,name:a.name,values:day.groups[a.id]})):
      [{role:'control',name:'对照组',values:day.control},{role:'treatment',name:'实验组',values:day.treatment}];
    const baseline=series.find(a=>a.role==='control')?.values?.spend;
    const names=series.filter(a=>a.values).map(a=>{
      const cost=a.values.spend,delta=a.role==='treatment'?relativeLift(baseline,cost):null;
      const merged=!day.groups&&run.arms.filter(arm=>arm.role===a.role).length>1?'（合并）':'';
      return a.name+merged+' '+groupNumber(cost,' 元')+(delta!=null?'（'+groupNumber(delta,'%',true)+'）':'');
    });
    const suffix=place.failed?' · 刷新失败':place.status==='pending'?' · 后续待产出':place.status==='no_data'?' · 后续无成对数据':'';
    return {label:place.placement+' · '+day.date+' · '+names.join(' / ')+suffix,date:day.date};
  }).sort((a,b)=>b.date.localeCompare(a.date));
  if(!parts.length)return '';
  const basis=run.aggregation==='source_group_mean'?'组均值':run.aggregation==='source_group_sum'?'组总量':'';
  const heading=parts.some(p=>p.date)?'外部取数 · 最近完整日消耗'+(basis?' · '+basis:''):'外部取数';
  const visible=expanded?parts:parts.slice(0,1);
  return '<small class="external-summary-values" title="'+esc([heading,...parts.map(p=>p.label)].join('\n'))+'"><b>'+esc(heading)+'</b>'+
    visible.map(p=>'<span>'+esc(p.label)+'</span>').join('')+(parts.length>visible.length?'<span>另有 '+(parts.length-visible.length)+' 个版位</span>':'')+'</small>';
}
function externalAvailabilityLabel(row,expanded=false,company=typeof companyId==='undefined'?'':companyId){
  if(!company||row.visibility==='private')return '';
  const segment=row.segment||runNumber(row);
  if(typeof demoMode!=='undefined'&&demoMode){
    const stage=activeSegment(row.experimentReadout||row);
    const data=demoExternalSnapshot(row,stage);
    if(!data)return '';
    const places=Object.values(data.byPlacement||{single:data}).map(p=>({placement:p.placement,latest:p.days.findLast(d=>d.status==='ready'),status:p.days.at(-1)?.status||'pending'}));
    const last=places.map(p=>p.latest?.date||'').sort().at(-1)||'';
    return '<span class="experiment-rollup" data-external-ready="'+esc(last)+'">'+externalDayOverview({arms:data.arms,aggregation:data.aggregation,placements:places},expanded)+'</span>';
  }
  if(typeof externalRequest!=='function')return '';
  return '<experiment-availability hidden data-company="'+esc(company)+'" data-demand="'+esc(row.id)+'" data-segment="'+esc(segment)+'"'+(expanded?' data-expanded':'')+'></experiment-availability>';
}

function updateExperimentCoverage(){
  const header=document.querySelector('[data-directory-coverage]');
  if(header?.closest?.('.exp-directory')?.querySelectorAll){
    const entries=[...header.closest('.exp-directory').querySelectorAll('[data-workspace-yesterday]')];
    const yesterday=header.dataset.directoryCoverage;
    const count=entries.filter(e=>e.dataset.workspaceYesterday==='true'||e.querySelector('[data-external-ready]')?.dataset.externalReady===yesterday).length;
    header.textContent=count+' / '+entries.length;
  }
  const panel=document.querySelector('#demand-glance'),count=panel?.querySelector('[data-glance-coverage]');
  if(count&&panel.querySelectorAll){
    const byDemand=new Map();
    for(const item of panel.querySelectorAll('[data-glance-demand]')){
      const hasData=item.dataset.workspaceReady==='true'||!!item.querySelector('[data-external-ready]')?.dataset.externalReady;
      const id=item.dataset.glanceDemand;
      byDemand.set(id,hasData||byDemand.get(id));
    }
    const ready=[...byDemand.values()].filter(Boolean).length;
    count.textContent=ready+' 项需求有数据 · '+(byDemand.size-ready)+' 项待出数';
  }
}

if(typeof customElements!=='undefined'){
  const mounted=new Set(),queued=new Set();
  let batchTimer=null,poll=null;
  function queue(node){
    node.generation=(node.generation||0)+1;
    queued.add(node);
    if(batchTimer===null)batchTimer=setTimeout(flush,40);
  }
  async function load(company,ids,entries){
    let runs=[],failure=false;
    try{runs=(await externalRequest(company,{view:'summaries',ids:ids.join(',')})).runs||[];}
    catch(error){failure=![401,403,404].includes(error.status);}
    const data=new Map(runs.map(run=>[String(run.demand),run]));
    for(const id of ids)for(const [node,generation] of entries.get(id)){
      if(!node.isConnected||node.generation!==generation)continue;
      const run=data.get(id);
      const current=run&&String(run.segment)===node.dataset.segment?run:null;
      node.innerHTML=current?externalDayOverview(current,node.hasAttribute('data-expanded')):'';
      const latest=current?.placements.map(p=>p.latest?.date||'').sort().at(-1);
      if(latest)node.dataset.externalReady=latest;else delete node.dataset.externalReady;
      if(failure)node.textContent='外部摘要读取失败';
      node.hidden=!current&&!failure;
    }
    updateExperimentCoverage();
  }
  function flush(){
    batchTimer=null;
    const companies=new Map();
    for(const node of queued){
      if(!node.isConnected)continue;
      const {company,demand}=node.dataset;
      if(!companies.has(company))companies.set(company,new Map());
      const entries=companies.get(company);
      if(!entries.has(demand))entries.set(demand,[]);
      entries.get(demand).push([node,node.generation]);
    }
    queued.clear();
    for(const [company,entries] of companies){
      const ids=[...entries.keys()];
      for(let i=0;i<ids.length;i+=50)void load(company,ids.slice(i,i+50),entries);
    }
  }
  function refreshMounted(){if(!document.hidden)for(const node of mounted)queue(node);}
  document.addEventListener('visibilitychange',refreshMounted);
  document.addEventListener('experiment-summary-refresh',event=>{
    for(const node of mounted)if(node.dataset.company===event.detail.company&&(!event.detail.id||node.dataset.demand===String(event.detail.id)))queue(node);
  });
  customElements.define('experiment-availability',class extends HTMLElement{
    connectedCallback(){
      mounted.add(this);queue(this);
      if(!poll)poll=setInterval(refreshMounted,60000);
    }
    disconnectedCallback(){
      this.generation++;mounted.delete(this);queued.delete(this);
      if(!mounted.size){clearInterval(poll);poll=null;clearTimeout(batchTimer);batchTimer=null;}
    }
  });
}
