'use strict';

const trackingFields=['baseStart','baseEnd','abStart','abEnd'];
function trackingWindowError(w){
  const valid=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&revDay(date,0)===date;
  if(!trackingFields.every(k=>valid(w[k])))return '请填写两段完整的起止日期。';
  if(w.baseStart>w.baseEnd||w.abStart>w.abEnd)return '结束日期不能早于同一期的开始日期。';
  if(w.baseEnd>=w.abStart)return '基准期须在 A/B 期之前结束，两段日期不能重叠。';
  return '';
}

function manualPeriodDays(stage,source,start,end,baseline){
  const pair=source.group?[source.group.controlSid,source.group.sid]:undefined;
  const cal=experimentCalendar(stage,undefined,undefined,pair);
  // An explicitly selected manual window is independent of the ordinary observation plan.
  if(!stage.launchDate&&cal.launch&&cal.launch!==stage.start&&cal.launch!==stage.sidStart&&cal.launch!==stage.closed)cal.excluded.delete(cal.launch);
  if(baseline&&stage.number===1)cal.first='';
  return source.days.filter(d=>d.date>=start&&d.date<=end&&!exclusionReason(cal,d)&&
    (baseline||!stage.launchDate||d.date>stage.launchDate)).sort((a,b)=>a.date.localeCompare(b.date));
}

function manualSources(stage){
  const controls=knownArms(stage).filter(a=>a.role==='control'),treatments=knownArms(stage).filter(a=>a.role==='treatment');
  const sources=(stage.metricGroups||[]).filter(g=>g.controlSid&&g.sid&&controls.some(a=>a.sid===g.controlSid)&&treatments.some(a=>a.sid===g.sid))
    .map(group=>({name:[group.name,group.placement].filter(Boolean).join(' · ')+'（'+group.controlSid+' / '+group.sid+'）',group,days:group.days||[]}));
  const series=[spendSeriesRow(stage)];
  if(stage.primaryMetric&&stage.primaryMetric!=='消耗')series.push(stage);
  for(const identity of series){
    const days=currentDaily(identity).filter(d=>Number.isFinite(d.control)&&Number.isFinite(d.treatment));
    if(days.length)sources.push({name:'整段实验日报 · '+identity.primaryMetric,metric:identity.primaryMetric,unit:identity.unit||'',days});
  }
  return sources;
}

function manualMetrics(source,days){
  if(source.group){
    const result=periodMetrics(source.group,days);
    return groupMetrics.map(([label,key,unit])=>({label,unit:unit||(['cost','cpa'].includes(key)?'元':''),...result.metrics[key]}));
  }
  const mean=key=>days.length?days.reduce((n,d)=>n+d[key],0)/days.length:null;
  const control=mean('control'),treatment=mean('treatment');
  return [{label:source.metric,unit:source.unit,control,treatment,change:relativeLift(control,treatment)}];
}

function manualResults(stage,w=stage.manualWindow){
  const sources=w.controlSids?.length?manualSidSources(stage,w):manualSources(stage);
  const range='基准期 '+w.baseStart+' 至 '+w.baseEnd+'　·　A/B 期 '+w.abStart+' 至 '+w.abEnd;
  const scope=w.controlSids?.length?'对照 SID '+w.controlSids.join('、')+' · 实验 SID '+w.treatmentSids.join('、'):'原分组及整段日报';
  let html='<p class="exp-context">'+esc(range)+'</p><p>'+esc(scope)+'</p>';
  if(!sources.length)return html+'<p class="exp-note">当前段暂无匹配此口径的完整明细。</p>';
  for(const [i,source] of sources.entries()){
    const base=manualPeriodDays(stage,source,w.baseStart,w.baseEnd,true),ab=manualPeriodDays(stage,source,w.abStart,w.abEnd,false);
    const a=manualMetrics(source,base),b=manualMetrics(source,ab);
    const values=m=>[groupNumber(m.control,m.unit),groupNumber(m.treatment,m.unit),groupNumber(m.change,'%',true)];
    const dates=days=>days.map(d=>d.date).join('、')||'暂无完整日';
    const coverage='基准期 '+base.length+' 天 · A/B 期 '+ab.length+' 天';
    html+='<details class="tracking-source" '+(i===0?'open':'')+'><summary>'+esc(source.name)+' · '+coverage+'</summary>'+
      monitorTable(['指标','基准期对照','基准期实验','基准期组间变化','A/B 期对照','A/B 期实验','A/B 期组间变化'],a.map((m,n)=>[m.label,...values(m),...values(b[n])]))+
      '<p class="exp-note">'+(source.group?'规模指标取日均，组间变化按等流量折算；CTR、CVR 和 CPA 按期内分子分母合计计算。':'两组分别取完整日报值的日均，组间变化使用原值。')+'</p>'+
      '<details><summary>纳入统计的日期</summary><p>基准期 '+esc(dates(base))+'</p><p>A/B 期 '+esc(dates(ab))+'</p></details></details>';
  }
  return html;
}

function manualRecords(stage){
  const legacy=stage.manualWindow?[{...stage.manualWindow,id:'legacy',name:'原手动观测'}]:[];
  return [...legacy,...(stage.manualObservations||[])];
}
function manualReadOnly(row,stage){
  return !!(row.archived||stage.closed||typeof workspaceState!=='undefined'&&workspaceState?.access?.publicReadOnly);
}
function manualTrackingButton(row,stage){
  if(manualReadOnly(row,stage)&&!manualRecords(stage).length){
    return typeof workspaceState!=='undefined'&&workspaceState?.access?.publicReadOnly&&!stage.closed?
      '<a class="outline" href="?demo=hive#experiments">试用手动观测</a>':'';
  }
  return '<button class="outline" type="button" data-manual-open="'+row.id+'" data-run="'+stage.number+'">手动观测</button>';
}
function sidKey(ids){return JSON.stringify([...ids].sort());}
function manualSidSources(stage,record){
  // Keep placements and CVR definitions separate. A reported SID bucket is indivisible.
  const scopes=new Map();
  function add(placement,custom,ids,date,values,traffic,share,raw){
    const key=JSON.stringify([placement,custom]);
    if(!scopes.has(key))scopes.set(key,{placement,custom,dates:new Map()});
    const dates=scopes.get(key).dates;
    if(!dates.has(date))dates.set(date,new Map());
    const map=dates.get(date),bucket=sidKey(ids),old=map.get(bucket);
    if(old&&old.raw&&!raw)return;
    if(!old||raw&&!old.raw){map.set(bucket,{values,traffic,share:share??old?.share,raw});return;}
    // A shared control can occur in several pairs. Count identical readings once.
    if(JSON.stringify(old.values)!==JSON.stringify(values)||traffic!=null&&old.traffic!=null&&old.traffic!==traffic)old.conflict=true;
    old.traffic??=traffic;
    if(old.share!==share)old.share=null;
  }
  for(const g of stage.metricGroups||[]){
    for(const d of g.days||[]){
      if(savedBeforeDayEnd(d))continue;
      for(const side of [0,1]){
        const ids=partitionSidMembers(side?g.sid:g.controlSid);
        if(ids.length)add(g.placement||'',!!g.custom,ids,d.date,d.values.filter((_,i)=>i%2===side),
          d.traffic?.[side],side?g.share:g.controlShare,false);
      }
    }
  }
  for(const d of stage.sidDaily||[]){
    if(savedBeforeDayEnd(d))continue;
    add(d.placement||'',false,[d.sid],d.date,[d.impressions,d.clicks,d.spend,d.deep],d.assigned,null,true);
  }
  function total(map,ids){
    const singles=ids.map(id=>map.get(sidKey([id])));
    const parts=singles.every(Boolean)?singles:[map.get(sidKey(ids))];
    if(parts.some(p=>!p||p.conflict))return null;
    const sum=field=>parts.every(p=>Number.isFinite(p[field]))?parts.reduce((n,p)=>n+p[field],0):null;
    return {values:parts[0].values.map((_,i)=>parts.reduce((n,p)=>n+p.values[i],0)),traffic:sum('traffic'),share:sum('share')};
  }
  const sources=[];
  for(const {placement,custom,dates} of scopes.values()){
    const days=[],controlShares=new Set(),shares=new Set();
    for(const [date,map] of dates){
      const a=total(map,record.controlSids),b=total(map,record.treatmentSids);
      if(!a||!b)continue;
      controlShares.add(a.share);shares.add(b.share);
      days.push({date,updatedAt:revDay(date,1)+'T00:00:00+08:00',values:a.values.flatMap((v,i)=>[v,b.values[i]]),
        ...(a.traffic!=null&&b.traffic!=null?{traffic:[a.traffic,b.traffic]}:{})});
    }
    if(!days.length)continue;
    const group={name:placement||'当前版位',custom,controlSid:record.controlSids.join(','),sid:record.treatmentSids.join(','),
      controlShare:controlShares.size===1?[...controlShares][0]:null,share:shares.size===1?[...shares][0]:null};
    sources.push({name:group.name+(custom?' · 自定义 CVR':''),group,days});
  }
  return sources;
}

function manualDialogBody(row,stage,record){
  const editable=!manualReadOnly(row,stage),w=record||{};
  const available=[...new Set([...knownArms(stage).flatMap(a=>partitionSidMembers(a.sid)),...(stage.sidDaily||[]).map(d=>d.sid)])];
  const field=(label,name,type='date',value=w[name]||'')=>'<label class="field">'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+
    (type==='date'?'required':name==='name'?'maxlength="80"':'maxlength="2048"')+'></label>';
  const choices=name=>available.length?'<div class="manual-sid-picks" aria-label="可选 SID">'+available.map(sid=>
    '<button type="button" class="outline" data-sid-pick="'+esc(sid)+'" data-sid-field="'+name+'">'+esc(sid)+'</button>').join('')+'</div>':'';
  const config=editable?'<form id="manual-observation-form" data-tracking-row="'+row.id+'" data-run="'+stage.number+'">'+
    field('观测名称','name','text')+'<div class="formgrid">'+field('基准期开始','baseStart')+field('基准期结束','baseEnd')+
    field('A/B 期开始','abStart')+field('A/B 期结束','abEnd')+'</div><div class="formgrid">'+
    '<div>'+field('对照 SID','controlSids','text',(w.controlSids||[]).join(', '))+choices('controlSids')+'</div><div>'+field('实验 SID','treatmentSids','text',(w.treatmentSids||[]).join(', '))+choices('treatmentSids')+'</div>'+
    '</div><p class="exp-note">两栏均留空沿用原分组。自定义时可用逗号分隔多个 SID，仅纳入两侧数据齐全的完整日。</p>'+
    '<p class="exp-error" role="alert"></p><div data-manual-preview aria-live="polite"></div></form>':'';
  return '<div class="dhead"><div><small>'+esc(row.title)+' · 第 '+stage.number+' 段</small><h2 id="manual-dialog-title">手动观测</h2></div>'+
    '<button type="button" class="iconbtn" data-manual-close aria-label="关闭手动观测">'+icon('close')+'</button></div><div class="dbody">'+
    (record?'<h3>'+esc(record.name)+'</h3>'+manualResults(stage,record):'')+
    (record&&editable?'<details><summary>调整取数口径</summary>'+config+'</details>':config)+'</div>'+
    (editable?'<div class="actions"><button class="outline" type="button" data-manual-close>关闭</button><button class="outline" form="manual-observation-form" type="submit" name="preview">预览取数</button><button class="primary" form="manual-observation-form" type="submit">'+
      (record?'另存为新观测':'保存观测')+'</button></div>':'');
}
function openManualObservation(row,stage,id){
  const records=manualRecords(stage);
  const record=id?records.find(r=>r.id===id):manualReadOnly(row,stage)?records.at(-1):null;
  if(id&&!record||!record&&manualReadOnly(row,stage))return;
  let modal=document.querySelector('#manual-observation-dialog');
  if(!modal){
    modal=document.createElement('dialog');modal.id='manual-observation-dialog';modal.setAttribute('aria-labelledby','manual-dialog-title');
    document.body.append(modal);modal.addEventListener('close',()=>modal.remove(),{once:true});
  }
  modal.innerHTML=manualDialogBody(row,stage,record);
  if(!modal.open)modal.showModal();
}
document.addEventListener('click',e=>{
  const pick=e.target.closest('[data-sid-pick]');
  if(pick){
    const input=pick.form.elements[pick.dataset.sidField],ids=partitionSidMembers(input.value),sid=pick.dataset.sidPick;
    input.value=(ids.includes(sid)?ids.filter(v=>v!==sid):[...ids,sid]).join(', ');
    input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();return;
  }
  if(e.target.closest('[data-manual-close]')){e.target.closest('dialog').close();return;}
  const b=e.target.closest('[data-manual-open]');
  if(!b)return;
  const row=rows.find(r=>r.id===Number(b.dataset.manualOpen));
  const stage=row&&allSegments(row).find(s=>s.number===Number(b.dataset.run));
  if(stage)openManualObservation(row,stage);
});
document.addEventListener('input',event=>{
  if(event.target.form?.id!=='manual-observation-form')return;
  event.target.form.querySelector('[data-manual-preview]').replaceChildren();
  event.target.form.querySelector('.exp-error').textContent='';
});
function observationError(record){
  const issue=trackingWindowError(record);
  if(issue)return issue;
  const {controlSids:a,treatmentSids:b}=record;
  if(!!a.length!==!!b.length)return '自定义取数需要同时填写对照 SID 和实验 SID。';
  if([...a,...b].some(id=>id.length>240)||new Set([...a,...b]).size!==a.length+b.length)return '每个 SID 只能出现一次，且不超过 240 个字符。';
  return '';
}
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id!=='manual-observation-form')return;
  event.preventDefault();
  const row=rows.find(r=>r.id===Number(form.dataset.trackingRow)),error=form.querySelector('.exp-error');
  const stage=row&&activeSegment(row);
  if(!stage||manualReadOnly(row,stage)||stage.number!==Number(form.dataset.run)){error.textContent='分段或权限已变化，请重新打开。';return;}
  const record=Object.fromEntries(trackingFields.map(k=>[k,form.elements[k].value]));
  record.controlSids=partitionSidMembers(form.elements.controlSids.value);
  record.treatmentSids=partitionSidMembers(form.elements.treatmentSids.value);
  const issue=observationError(record);
  if(issue){error.textContent=issue;return;}
  if(stage.number>1&&stage.start&&record.baseStart<stage.start){error.textContent='基准期须从本段 SID 生效日或之后开始。';return;}
  error.textContent='';
  if(event.submitter?.name==='preview'){
    form.querySelector('[data-manual-preview]').innerHTML='<h3>取数预览</h3>'+manualResults(stage,record);
    return;
  }
  record.id=crypto.randomUUID();record.savedAt=new Date().toISOString();
  record.name=form.elements.name.value.trim()||('观测 '+(manualRecords(stage).length+1));
  if(form.dataset.saving)return;
  form.dataset.saving='1';
  try{
    const next={...row,manualObservations:[...(row.manualObservations||[]),record],updated:record.savedAt,
      logs:[...row.logs,{at:record.savedAt,text:'保存手动观测「'+record.name+'」：基准期 '+record.baseStart+' 至 '+record.baseEnd+'，A/B 期 '+record.abStart+' 至 '+record.abEnd}]};
    if(!await save(rows.map(r=>r.id===row.id?next:r)))return;
    const current=activeSegment(next);
    for(const select of document.querySelectorAll('select[data-segment-row="'+row.id+'"]')){
      const value=select.value;select.innerHTML=segmentOptions(next,Number(value));select.value=value;
    }
    if(form.isConnected)openManualObservation(next,current,record.id);
    if(typeof demoMode!=='undefined'&&demoMode){
      try{localStorage.setItem(demoObservationKey(row,stage)+record.id,JSON.stringify(record));}
      catch{toast('本次观测已保存至当前页面，浏览器存储不可用');return;}
    }
    toast('已保存至流量组');
  }finally{delete form.dataset.saving;}
});

function demoObservationKey(row,stage){
  return 'flowdesk-hive-observation/'+encodeURIComponent(companyId)+'/'+row.id+'/'+stage.number+'/'+encodeURIComponent(stage.start||stage.launchDate||'')+'/'+encodeURIComponent(stage.sid||'')+'/';
}
function restoreDemoObservations(demands){
  const targets=new Map();
  for(const row of demands){
    for(const stage of allSegments(row))targets.set(demoObservationKey(row,stage),stage.closed?stage:row);
  }
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    const target=targets.get(key?.slice(0,key.lastIndexOf('/')+1));
    if(!target)continue;
    try{
      const record=JSON.parse(localStorage.getItem(key));
      if(!record||!key.endsWith('/'+record.id)||typeof record.name!=='string'||observationError(record))continue;
      (target.manualObservations??=[]).push(record);
    }catch{}
  }
}
