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
  if(stage.expStartMode==='inherit')cal.first=sidNextDay(stage.sidStart||stage.start);
  if(baseline&&stage.number===1)cal.first='';
  return source.days.filter(d=>d.date>=start&&d.date<=end&&!exclusionReason(cal,d)&&
    (baseline||!stage.launchDate||d.date>stage.launchDate)).sort((a,b)=>a.date.localeCompare(b.date));
}

function manualSources(stage,placements=[]){
  const controls=knownArms(stage).filter(a=>a.role==='control'),treatments=knownArms(stage).filter(a=>a.role==='treatment');
  const sources=(stage.metricGroups||[]).filter(g=>g.controlSid&&g.sid&&controls.some(a=>a.sid===g.controlSid)&&treatments.some(a=>a.sid===g.sid))
    .map(group=>({name:[group.name,group.placement].filter(Boolean).join(' · ')+'（'+group.controlSid+' / '+group.sid+'）',group,days:group.days||[]}));
  const series=[spendSeriesRow(stage)];
  if(stage.primaryMetric&&stage.primaryMetric!=='消耗')series.push(stage);
  for(const identity of series){
    const days=dailyRollups(identity,currentDaily(identity),placements).filter(d=>!d.rollupReason&&Number.isFinite(d.control)&&Number.isFinite(d.treatment));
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
  return [{label:experimentMetricLabel(source.metric),unit:source.unit,control,treatment,change:relativeLift(control,treatment)}];
}

function observationArms(record){
  return record.treatmentGroups??(record.treatmentSids?.length?[{name:'实验组',sids:record.treatmentSids}]:[]);
}
function observationScope(record){
  const groups=observationArms(record);
  return groups.length?'对照 '+record.controlSids.join('+')+' / '+groups.map(g=>g.name+' '+g.sids.join('+')).join(' / '):'原分组及整段日报';
}

function mergePlacementSources(sources,placements){
  const result=[];
  if(placements.length<2)return result;
  for(const custom of [false,true]){
    const parts=placements.map(p=>sources.find(s=>s.group?.placement===p&&!!s.group.custom===custom));
    if(parts.some(s=>!s))continue;
    const byDate=parts.map(s=>new Map(s.days.map(d=>[d.date,d])));
    const days=[];
    for(const date of byDate[0].keys()){
      const paired=byDate.map(m=>m.get(date));
      if(paired.some(d=>!d||savedBeforeDayEnd(d)))continue;
      const day={date,updatedAt:revDay(date,1)+'T00:00:00+08:00',values:paired[0].values.map((_,i)=>paired.reduce((n,d)=>n+d.values[i],0))};
      if(paired.every(hasGroupTraffic)){
        day.traffic=[0,1].map(side=>paired.reduce((sum,part)=>sum+part.traffic[side],0));
      }else if(paired.some(part=>part.traffic||part.partialTraffic)){
        day.partialTraffic=true;
      }
      days.push(day);
    }
    if(!days.length)continue;
    const group={...parts[0].group,mergedPlacements:placements};
    for(const key of ['controlShare','share'])if(!parts.every(s=>s.group[key]===group[key]))group[key]=null;
    result.push({name:'版位合计 · '+placements.join('、')+(custom?' · 自定义 CVR':''),group,days});
  }
  return result;
}
function manualResults(stage,w=stage.manualWindow){
  const places=w.placements||[];
  const common='<p class="exp-context">'+esc('基准期 '+w.baseStart+' 至 '+w.baseEnd+' · A/B 期 '+w.abStart+' 至 '+w.abEnd)+'</p>'+
    '<p>流量版位 · '+esc(places.join('、')||'全部版位')+'</p>';
  const groups=observationArms(w);
  if(!groups.length){
    const sources=manualSources(stage,places).filter(s=>!s.group||!places.length||places.includes(s.group.placement));
    return common+manualTables(stage,w,sources);
  }
  const comparisons=[...groups];
  const merge=groups.filter(g=>g.merge);
  if(merge.length>1)comparisons.push({name:'实验组合计 · '+merge.map(g=>g.name).join('、'),sids:merge.flatMap(g=>g.sids),parts:merge.map(g=>g.sids)});
  return common+comparisons.map(g=>{
    let sources=manualSidSources(stage,{controlSids:w.controlSids,treatmentSids:g.sids,treatmentParts:g.parts})
      .filter(s=>!places.length||places.includes(s.group.placement));
    let missing='';
    if(w.mergePlacements){
      const joined=mergePlacementSources(sources,places);
      if(!joined.length)missing='<p class="exp-note">版位合计暂无所有所选版位均已出数的完整日。</p>';
      sources=[...joined,...sources];
    }
    return '<section class="manual-comparison"><h4>'+esc(g.name)+'</h4><p>对照 SID '+esc(w.controlSids.join('、'))+' · 实验 SID '+esc(g.sids.join('、'))+'</p>'+missing+manualTables(stage,w,sources)+'</section>';
  }).join('');
}
function manualTables(stage,w,sources){
  let html='';
  if(!sources.length)return html+'<p class="exp-note">当前段暂无匹配此口径的完整明细。</p>';
  for(const [i,source] of sources.entries()){
    const base=manualPeriodDays(stage,source,w.baseStart,w.baseEnd,true),ab=manualPeriodDays(stage,source,w.abStart,w.abEnd,false);
    const a=manualMetrics(source,base),b=manualMetrics(source,ab);
    const values=m=>[groupNumber(m.control,m.unit,false,m.label),groupNumber(m.treatment,m.unit,false,m.label),groupNumber(m.change,'%',true,m.label)];
    const dates=days=>days.map(d=>d.date).join('、')||'暂无完整日';
    const coverage='基准期 '+base.length+' 天 · A/B 期 '+ab.length+' 天';
    const scope=source.group?.mergedPlacements?' 基准期：'+(base.length?a[0].basis:'暂无完整日')+'。A/B 期：'+(ab.length?b[0].basis:'暂无完整日')+'。':'';
    html+='<details class="tracking-source" '+(i===0?'open':'')+'><summary>'+esc(source.name)+' · '+coverage+'</summary>'+
      monitorTable(['指标','基准期对照','基准期实验','基准期组间变化','A/B 期对照','A/B 期实验','A/B 期组间变化'],a.map((m,n)=>[m.label,...values(m),...values(b[n])]))+
      '<p class="exp-note">'+(source.group?'规模指标取日均，组间变化按等流量折算。CTR、CVR 和 CPA 按期内分子分母合计计算。':'两组分别取完整日报值的日均，组间变化使用原值。')+esc(scope)+'</p>'+
      '<details><summary>纳入统计的日期</summary><p>基准期 '+esc(dates(base))+'</p><p>A/B 期 '+esc(dates(ab))+'</p></details></details>';
  }
  return html;
}

function manualRecords(stage){
  const legacy=stage.manualWindow?[{...stage.manualWindow,id:'legacy',name:'历史自定义对照'}]:[];
  return [...legacy,...(stage.manualObservations||[])];
}
function manualReadOnly(row,stage){
  return !!(row.archived||stage.closed||typeof workspaceState!=='undefined'&&workspaceState?.access?.publicReadOnly);
}
function manualTrackingButton(row,stage){
  if(manualReadOnly(row,stage)&&!manualRecords(stage).length){
    return typeof workspaceState!=='undefined'&&workspaceState?.access?.publicReadOnly&&!stage.closed?
      '<a class="outline" href="?demo=hive#experiments">试用自定义对照</a>':'';
  }
  return '<button class="outline" type="button" data-manual-open="'+row.id+'" data-run="'+stage.number+'">自定义对照</button>';
}
function sidKey(ids){return JSON.stringify([...ids].sort());}
function manualSidSources(stage,record){
  // Keep placements and CVR definitions separate. A reported SID bucket is indivisible.
  const scopes=new Map();
  function add(placement,custom,ids,date,values,traffic,share,raw,unit){
    const key=JSON.stringify([placement,custom]);
    if(!scopes.has(key))scopes.set(key,{placement,custom,dates:new Map()});
    const dates=scopes.get(key).dates;
    if(!dates.has(date))dates.set(date,new Map());
    const map=dates.get(date),bucket=sidKey(ids),old=map.get(bucket);
    if(old&&old.raw&&!raw)return;
    if(!old||raw&&!old.raw){map.set(bucket,{values,traffic,share:share??old?.share,raw,unit});return;}
    // A shared control can occur in several pairs. Count identical readings once.
    if(JSON.stringify(old.values)!==JSON.stringify(values)||traffic!=null&&old.traffic!=null&&old.traffic!==traffic)old.conflict=true;
    old.traffic??=traffic;
    if(old.unit!==unit)old.unit=null;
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
    add(d.placement||'',false,[d.sid],d.date,[d.impressions,d.clicks,d.spend,d.deep],d.assigned,null,true,d.assignmentUnit);
  }
  function total(map,ids,subgroups){
    const singles=ids.map(id=>map.get(sidKey([id])));
    let parts=singles.every(Boolean)?singles:[map.get(sidKey(ids))];
    if(!parts[0]&&subgroups)parts=subgroups.map(group=>total(map,group));
    if(parts.some(p=>!p||p.conflict))return null;
    const sum=field=>parts.every(p=>Number.isFinite(p[field]))?parts.reduce((n,p)=>n+p[field],0):null;
    const traffic=sum('traffic');
    const units=new Set(parts.map(p=>p.unit));
    return {values:parts[0].values.map((_,i)=>parts.reduce((n,p)=>n+p.values[i],0)),traffic,share:sum('share'),
      unit:units.size===1?parts[0].unit:'mixed',
      partialTraffic:traffic==null&&parts.some(p=>p.traffic!=null||p.partialTraffic)};
  }
  const sources=[];
  for(const {placement,custom,dates} of scopes.values()){
    const days=[],controlShares=new Set(),shares=new Set();
    for(const [date,map] of dates){
      const a=total(map,record.controlSids),b=total(map,record.treatmentSids,record.treatmentParts);
      if(!a||!b)continue;
      controlShares.add(a.share);shares.add(b.share);
      const day={date,updatedAt:revDay(date,1)+'T00:00:00+08:00',values:a.values.flatMap((v,i)=>[v,b.values[i]])};
      if(a.traffic!=null&&b.traffic!=null){
        day.traffic=[a.traffic,b.traffic];
        if(a.unit||b.unit)day.assignmentUnit=a.unit===b.unit?a.unit:'mixed';
      }
      else if(a.traffic!=null||b.traffic!=null||a.partialTraffic||b.partialTraffic)day.partialTraffic=true;
      days.push(day);
    }
    if(!days.length)continue;
    const group={name:placement||'当前版位',placement,custom,controlSid:record.controlSids.join(','),sid:record.treatmentSids.join(','),
      controlShare:controlShares.size===1?[...controlShares][0]:null,share:shares.size===1?[...shares][0]:null};
    sources.push({name:group.name+(custom?' · 自定义 CVR':''),group,days});
  }
  return sources;
}

function manualArmEditor(group,available){
  return '<fieldset class="manual-arm" data-manual-arm><legend>实验组</legend><div class="formgrid">'+
    '<label class="field">组名<input data-treatment-name maxlength="80" value="'+esc(group.name)+'"></label>'+
    '<label class="field">实验 SID<input data-treatment-sids maxlength="2048" placeholder="多个 SID 用逗号分隔" value="'+esc(group.sids.join(', '))+'"></label></div>'+
    manualSidChoices(available,'treatmentSids')+'<div class="exp-actions"><label><input type="checkbox" data-merge-arm '+(group.merge?'checked':'')+'>计入实验组合计</label>'+
    '<button type="button" class="outline" data-remove-manual-arm>移除本组</button></div></fieldset>';
}
function manualSidChoices(available,field){
  return '<div class="manual-sid-picks">'+available.map(sid=>'<button type="button" class="outline" data-sid-pick="'+esc(sid)+'" data-sid-field="'+field+'">'+esc(sid)+'</button>').join('')+'</div>';
}
function sourceArmDefaults(stage){
  const arms=knownArms(stage);
  return {controls:[...new Set(arms.filter(a=>a.role==='control').flatMap(a=>partitionSidMembers(a.sid)))],
    groups:arms.filter(a=>a.role==='treatment').map(a=>({name:a.name,sids:partitionSidMembers(a.sid)}))};
}
function manualDialogBody(row,stage,record){
  const editable=!manualReadOnly(row,stage),w=record||{};
  const available=[...new Set([...knownArms(stage).flatMap(a=>partitionSidMembers(a.sid)),...(stage.sidDaily||[]).map(d=>d.sid)])];
  const field=(label,name,type='date',value=w[name]||'')=>'<label class="field">'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+
    (type==='date'?'required':name==='name'?'maxlength="80"':'maxlength="2048"')+'></label>';
  const defaults=sourceArmDefaults(stage);
  const controls=record?w.controlSids||[]:defaults.controls;
  const groups=record?observationArms(w):defaults.groups;
  const initialGroups=groups.length?groups:[{name:'实验组 1',sids:[]}];
  const config=editable?'<form id="manual-observation-form" data-tracking-row="'+row.id+'" data-run="'+stage.number+'">'+
    field('对照名称','name','text')+'<div class="formgrid">'+field('基准期开始','baseStart')+field('基准期结束','baseEnd')+
    field('A/B 期开始','abStart','date',record?w.abStart:(sidNextDay(stage.start||stage.sidStart)||stage.expStart))+field('A/B 期结束','abEnd')+'</div>'+
    ((stage.start||stage.sidStart)?'<div class="exp-note">本段 SID 切换日 '+esc(stage.start||stage.sidStart)+'　<button class="outline" type="button" data-manual-start="'+esc(sidNextDay(stage.start||stage.sidStart))+'">A/B 期开始跟随切换日</button></div>':'')+
    placementPicker('manualPlacements',record?w.placements||[]:demandPlacements(row),stage)+
    '<label><input type="checkbox" name="mergePlacements" '+(w.mergePlacements?'checked':'')+'>同时查看所选版位合计</label>'+
    field('共享对照 SID','controlSids','text',controls.join(', '))+manualSidChoices(available,'controlSids')+
    '<div data-manual-arms>'+initialGroups.map(g=>manualArmEditor(g,available)).join('')+'</div><button type="button" class="outline" data-add-manual-arm>添加实验组</button>'+
    '<p class="exp-note">勾选至少两个实验组可查看合计，共享对照只计一次。合并版位时，只统计所选版位和 SID 均齐全的完整日。</p>'+
    '<p class="exp-error" role="alert"></p><div data-manual-preview aria-live="polite"></div></form>':'';
  return '<div class="dhead"><div><small>'+esc(row.title)+' · 第 '+stage.number+' 段</small><h2 id="manual-dialog-title">自定义对照</h2></div>'+
    '<button type="button" class="iconbtn" data-manual-close aria-label="关闭自定义对照">'+icon('close')+'</button></div><div class="dbody">'+
    (record?'':'<p class="exp-note">按日期、版位和 SID 对比工作区已有数据，保存后可从流量组下拉列表再次查看。</p>')+
    (record?'<h3>'+esc(record.name)+'</h3>'+manualResults(stage,record):'')+
    (record&&editable?'<details><summary>调整取数口径</summary>'+config+'</details>':config)+'</div>'+
    (editable?'<div class="actions"><button class="outline" type="button" data-manual-close>关闭</button><button class="outline" form="manual-observation-form" type="submit" name="preview">预览结果</button><button class="primary" form="manual-observation-form" type="submit">'+
      (record?'另存为新对照':'保存对照')+'</button></div>':'');
}
function openManualObservation(row,stage,id){
  const records=manualRecords(stage);
  const record=id?records.find(r=>r.id===id):manualReadOnly(row,stage)?records.at(-1):null;
  if(id&&!record||!record&&manualReadOnly(row,stage))return;
  let modal=document.querySelector('#manual-observation-dialog');
  if(!modal){
    modal=document.createElement('dialog');modal.id='manual-observation-dialog';modal.setAttribute('aria-labelledby','manual-dialog-title');
    modal.addEventListener('keydown',event=>{
      if(event.key!=='Escape'||event.defaultPrevented||event.isComposing)return;
      event.preventDefault();
      if(canLeaveFormDraft(modal))modal.close();
    });
    modal.addEventListener('cancel',event=>{if(!canLeaveFormDraft(modal))event.preventDefault();});
    document.body.append(modal);modal.addEventListener('close',()=>{if(!modal.open)modal.remove();});
  }
  modal.innerHTML=manualDialogBody(row,stage,record);
  watchFormDraft(modal.querySelector('#manual-observation-form'));
  if(!modal.open)modal.showModal();
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-manual-start]');
  if(!button)return;
  const field=button.form.elements.abStart;
  field.value=button.dataset.manualStart;field.dispatchEvent(new Event('input',{bubbles:true}));
});
document.addEventListener('click',e=>{
  const add=e.target.closest('[data-add-manual-arm]'),remove=e.target.closest('[data-remove-manual-arm]');
  if(add||remove){
    const form=(add||remove).form,list=form.querySelector('[data-manual-arms]');
    if(remove){
      if(list.children.length===1){form.querySelector('.exp-error').textContent='请至少保留一个实验组。';return;}
      remove.closest('[data-manual-arm]').remove();
    }else{
      const available=[...form.querySelectorAll('[data-sid-field="controlSids"]')].map(b=>b.dataset.sidPick);
      const names=new Set([...list.querySelectorAll('[data-treatment-name]')].map(input=>input.value));
      let n=1;while(names.has('实验组 '+n))n++;
      list.insertAdjacentHTML('beforeend',manualArmEditor({name:'实验组 '+n,sids:[]},available));list.lastElementChild.querySelector('input').focus();
    }
    form.querySelector('[data-manual-preview]').replaceChildren();return;
  }
  const pick=e.target.closest('[data-sid-pick]');
  if(pick){
    const input=pick.closest('[data-manual-arm]')?.querySelector('[data-treatment-sids]')||pick.form.elements.controlSids,ids=partitionSidMembers(input.value),sid=pick.dataset.sidPick;
    input.value=(ids.includes(sid)?ids.filter(v=>v!==sid):[...ids,sid]).join(', ');
    input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();return;
  }
  if(e.target.closest('[data-manual-close]')){
    const modal=e.target.closest('dialog');
    if(canLeaveFormDraft(modal))modal.close();
    return;
  }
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
  const controls=record.controlSids,groups=observationArms(record);
  if(!Array.isArray(controls)||!Array.isArray(groups))return '分组格式无效。';
  if(!!controls.length!==!!groups.length)return '请填写共享对照 SID 和各实验组 SID。';
  const ids=[...controls],names=new Set();
  for(const group of groups){
    if(!group.name?.trim()||names.has(group.name)||!Array.isArray(group.sids)||!group.sids.length)return '每个实验组需要不同的组名和至少一个 SID。';
    names.add(group.name);ids.push(...group.sids);
  }
  if(ids.some(id=>typeof id!=='string'||!id.length||id.length>240)||new Set(ids).size!==ids.length)return '每个 SID 只能出现一次，且不超过 240 个字符。';
  if(groups.filter(g=>g.merge).length===1)return '请勾选至少两个实验组进行合并。';
  if(record.mergePlacements&&((record.placements||[]).length<2||!groups.length))return '合并版位需要选择至少两个版位，并指定对照和实验 SID。';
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
  record.treatmentGroups=[...form.querySelectorAll('[data-manual-arm]')].map(el=>({
    name:el.querySelector('[data-treatment-name]').value.trim(),sids:partitionSidMembers(el.querySelector('[data-treatment-sids]').value),
    merge:el.querySelector('[data-merge-arm]').checked
  }));
  if(!record.controlSids.length&&record.treatmentGroups.length===1&&!record.treatmentGroups[0].sids.length&&!record.treatmentGroups[0].merge)record.treatmentGroups=[];
  record.placements=placementValues(form.querySelector('[data-placement-name="manualPlacements"]'));
  record.mergePlacements=form.elements.mergePlacements.checked;
  const issue=observationError(record);
  if(issue){error.textContent=issue;return;}
  if(stage.number>1&&stage.start&&record.baseStart<stage.start){error.textContent='基准期须从本段 SID 生效日或之后开始。';return;}
  error.textContent='';
  if(event.submitter?.name==='preview'){
    form.querySelector('[data-manual-preview]').innerHTML='<h3>对照预览</h3>'+manualResults(stage,record);
    return;
  }
  const sid=stage.start||stage.sidStart;
  const choice=await chooseExperimentStart(sid,record.abStart,'',true);
  if(choice==='cancel')return;
  if(choice==='follow'){
    form.elements.abStart.value=record.abStart=sidNextDay(sid);
    const corrected=observationError(record);
    if(corrected){error.textContent=corrected;return;}
  }
  if(rows.find(r=>r.id===row.id)!==row){error.textContent='需求已更新，请重新打开。';return;}
  record.id=(crypto.randomUUID?.()||activityUuid());record.savedAt=new Date().toISOString();
  record.name=form.elements.name.value.trim()||('自定义对照 '+(manualRecords(stage).length+1));
  if(form.dataset.saving)return;
  form.dataset.saving='1';
  try{
    const next={...row,manualObservations:[...(row.manualObservations||[]),record],updated:record.savedAt,
      logs:[...row.logs,{at:record.savedAt,text:'保存自定义对照「'+record.name+'」：基准期 '+record.baseStart+' 至 '+record.baseEnd+'，A/B 期 '+record.abStart+' 至 '+record.abEnd}]};
    if(!await save(rows.map(r=>r.id===row.id?next:r)))return;
    const current=activeSegment(next);
    for(const select of document.querySelectorAll('select[data-segment-row="'+row.id+'"]')){
      const value=select.value;select.innerHTML=segmentOptions(next,Number(value));select.value=value;
    }
    if(form.isConnected)openManualObservation(next,current,record.id);
    if(typeof demoMode!=='undefined'&&demoMode){
      try{localStorage.setItem(demoObservationKey(row,stage)+record.id,JSON.stringify(record));}
      catch{toast('本次对照已保存至当前页面，浏览器存储不可用');return;}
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
