'use strict';

const poolLabels = {title:'需求名称', cat:'策略方向', priority:'优先级', rank:'绝对优先级', state:'状态', owner:'负责人'};

function byPoolRank(a,b) {
  const savedRank = row => Number.isSafeInteger(row.rank) && row.rank > 0 ? row.rank : Infinity;
  return savedRank(a)-savedRank(b) || prs.indexOf(a.priority)-prs.indexOf(b.priority)
    || b.updated.localeCompare(a.updated) || b.id-a.id;
}

// With no requested move, preserve valid relative order and append unranked records.
function rankPool(records, moveId, position) {
  const active = records.filter(r=>!r.archived).sort(byPoolRank);
  if (position !== undefined) {
    const index = active.findIndex(r=>r.id===moveId);
    if (index >= 0) active.splice(position-1,0,active.splice(index,1)[0]);
  }
  const positions = new Map(active.map((r,i)=>[r.id,i+1]));
  return records.map(r=>{
    const rank = positions.get(r.id) ?? null;
    return r.rank===rank ? r : {...r,rank};
  });
}

function validRank(value, max) {
  return /^[1-9]\d*$/.test(String(value)) && Number(value)<=max;
}

function rankField(r) {
  if (r?.archived) return '';
  const max = rows.filter(row=>!row.archived).length + (r?0:1);
  return '<label class="field">绝对优先级<input name="rank" type="number" min="1" max="'+max+'" step="1" required value="'+(r?.rank??max)+'"></label>';
}

function cellButton(r, field, html) {
  return '<span class="editable"><button type="button" class="cell-value '+field+'-value" data-field="'+field+
    '" title="编辑'+poolLabels[field]+'" aria-label="编辑'+poolLabels[field]+'：'+esc(r[field])+'">'+html+'</button></span>';
}

function selectCell(r, field, options, html) {
  return '<label class="cell-select '+field+'-select">'+html+'<select data-quick-select="'+field+'" title="'+esc(r[field])+'" aria-label="编辑'+poolLabels[field]+'：'+esc(r[field])+'">'+
    options.map(v=>'<option '+(v===r[field]?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
}

function currentExperimentReadouts(row){
  const key=companyProfile.primary_metric,linked=sidSpendReadings(row);
  const groups=linked?.groups||row.metricGroups||[];
  const results=groups.map(g=>periodReading(row,g,key)).filter(Boolean);
  const main=dailyPeriodReading(ordinaryDaily(row)),spend=dailyPeriodReading(completeSpendDays(row));
  if(spend&&(!results.length||linked&&!linked.uniquePair))results.push({...spend,group:linked?(linked.uniquePair?'实验日报 · '+knownArms(row).map(a=>(a.role==='control'?'对照 SID ':'实验 SID ')+a.sid).join(' / '):'整段汇总'):'实验日报'});
  if(!results.length&&key!=='cost')results.push(...groups.map(g=>periodReading(row,g,'cost')).filter(Boolean));
  if(main&&main.metric!=='消耗'&&!results.some(r=>r.metric===main.metric))results.push(main);
  if(!linked&&!results.length&&row.collected&&row.collected<=reportToday()&&relativeChange(row))
    results.push({date:row.collected,kind:'回收记录',metric:row.primaryMetric||'回收指标',unit:row.unit,control:row.control,treatment:row.treatment});
  return results;

}
function poolExperimentSummary(row){
  const readings=currentExperimentReadouts(row),reading=readings[0];
  if(reading){
    const delta='change' in reading?groupNumber(reading.change,'%',true):relativeChange(reading);
    const detail=[reading.start,reading.date,reading.kind,reading.basis,...readings.slice(1).map(r=>[r.group,r.metric,groupNumber(r.treatment,r.unit)].filter(Boolean).join(' · ')),...(reading.metrics||[]).map(m=>m.label+' '+groupNumber(m.lift,'%',true)),sidSpendReadings(row)?.pending].filter(Boolean).join(' · ');
    return {label:[reading.group,reading.metric,reading.comparison,delta].filter(Boolean).join(' · '),detail};
  }
  if(row.collected && row.collected<=reportToday())return {label:'消耗待补录 · 已回收',detail:row.collected+(row.conclusion?' · '+row.conclusion:'')};
  if(hasLinkedExperiment(row))return {label:'消耗 · 等待完整日数据',detail:row.sid?'当前 SID '+row.sid:(row.experimentId||'查看关联实验')};
  return {label:'暂无实验数据',detail:row.archived?'已归档':'录入实验数据'};
}

function experimentGlanceReading(r){
  const formatValue=v=>Number(v).toLocaleString('zh-CN',{maximumSignificantDigits:9})+(r.unit?' '+r.unit:'');
  const delta='change' in r?groupNumber(r.change,'%',true):relativeChange(r);
  return '<section class="glance-observation"><small class="glance-caption">'+esc([r.metric===companyProfile.metricLabel?'主指标':'辅助指标',r.group,r.placement,r.kind,r.start&&r.start!==r.date?r.start+' 至 '+r.date:r.date].filter(Boolean).join(' · '))+'</small>'+
    '<div class="glance-reading"><span>'+esc(r.metric)+' · '+esc(r.comparison||'相对变化')+'</span><strong>'+esc(Number(r.control)===0?'—':delta)+'</strong></div>'+
    '<dl class="glance-pair"><div><dt>对照组</dt><dd>'+esc(formatValue(r.control))+'</dd></div><div><dt>实验组</dt><dd>'+esc(formatValue(r.treatment))+'</dd></div></dl>'+
    (Number(r.control)===0?'<small>对照值为 0，无法计算相对变化</small>':'')+
    (r.basis?'<small>'+esc(r.basis)+(r.metrics?' · 两组展示实际值，规模取日均':'')+'</small>':'')+
    (r.metrics?'<div class="glance-lifts">'+r.metrics.map(m=>'<span>'+esc(m.label)+' <b>'+groupNumber(m.lift,'%',true)+'</b></span>').join('')+'</div>':'')+
    '</section>';
}
function adjustGroupButton(row){
  return row.archived?'':'<button type="button" class="glance-open" data-switch-sid="'+row.id+'">调整实验分组</button>';
}
function experimentGlanceCard(row,readings){
  const waiting=readings.some(r=>r.metric===companyProfile.metricLabel)?'':'<p class="glance-wait">主指标 · '+esc(companyProfile.metricLabel)+'　等待完整日数据</p>';
  const linked=sidSpendReadings(row),pending=linked?.pending;
  const target=[experimentCalendar(row).last,row.expEnd||'9999'].sort()[0];
  const paired=linked?.groups||[],ready=paired.flatMap(g=>{
    const days=groupDays(row,g,{start:target,through:target});
    return days.length?[{sid:g.sid,zero:days[0].values[5]===0}]:[];
  });
  const zero=ready.filter(g=>g.zero).map(g=>g.sid);
  const unpaired=linked?knownArms(row).filter(a=>a.role==='treatment'&&!paired.some(g=>g.sid===a.sid)).length:0;
  const coverage=paired.length||unpaired?target+' · '+ready.length+'/'+(paired.length+unpaired)+' 组配对数据齐备'+(zero.length?' · '+zero.join('、')+' 当日零消耗':''):'';
  const decision=row.experimentDecisions?.at(-1);
  const decisionLabel=decision?'<small class="glance-decision">最近决策 · '+esc(decision.outcome)+' · '+esc(activityDayFormat.format(new Date(decision.at)))+'</small>':'';
  const body=decisionLabel+(coverage?'<p class="glance-coverage">'+esc(coverage)+'</p>':'')+waiting+readings.map(experimentGlanceReading).join('')+(pending?'<p class="glance-wait">'+esc(pending)+'</p>':'');
  return '<article class="glance-card"><header class="glance-context"><button class="glance-demand" data-id="'+row.id+'">'+esc(row.title)+'</button><button type="button" class="mobile-exp-link" aria-label="查看'+esc(row.title)+'实验明细" data-experiment-link="'+row.id+'">'+icon('right')+'</button>'+
    '<small>'+esc([row.state,row.experimentArms?row.experimentArms.map(a=>a.name+' · '+a.sid).join(' / '):row.sid?'SID '+row.sid:''].filter(Boolean).join(' · '))+'</small></header>'+body+
    '<footer>'+adjustGroupButton(row)+'<button class="glance-open" data-experiment-link="'+row.id+'">查看实验明细</button>'+
    (!readings.length?'<button class="glance-open" data-daily-add="'+row.id+'">录入实验数据</button>':'')+'</footer></article>';
}

let glanceScope=defaultExperimentScope,glanceView='cards';
function glanceComparison(demands){
  const auxiliary=groupMetrics.filter(([,key])=>key!==companyProfile.primary_metric);
  const head=['需求 / 分组',companyProfile.metricLabel+'变化','对照组','实验组',...auxiliary.map(([label])=>label),'观测日期及口径'];
  const body=demands.flatMap(({row,readings})=>{
    const title='<button type="button" class="compare-name" data-experiment-link="'+row.id+'">'+esc(row.title)+'</button>';
    if(!readings.length)return ['<tr><th scope="row">'+title+'</th><td colspan="'+(head.length-1)+'">等待完整日数据</td></tr>'];
    return readings.map(r=>{
      const main=r.metric===companyProfile.metricLabel;
      const delta='change' in r?groupNumber(r.change,'%',true):relativeChange(r);
      const values=[main?(delta||'—'):'—',main?groupNumber(Number(r.control),r.unit):'—',main?groupNumber(Number(r.treatment),r.unit):'—',...auxiliary.map(([label])=>r.metric===label?(delta||'—'):groupNumber((r.metrics||[]).find(m=>m.label===label)?.lift,'%',true))];
      return '<tr><th scope="row">'+title+'<small>'+esc(r.group||r.metric)+'</small></th>'+values.map(v=>'<td>'+esc(v)+'</td>').join('')+'<td>'+esc([r.start&&r.start!==r.date?r.start+' 至 '+r.date:r.date,r.kind,r.comparison,r.basis].filter(Boolean).join(' · '))+'</td></tr>';
    });
  }).join('');
  return '<div class="tablewrap compare-table" tabindex="0" role="region" aria-label="各需求实验指标对照"><table><thead><tr>'+head.map(t=>'<th scope="col">'+esc(t)+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>';
}
document.addEventListener('click',event=>{
  const trigger=event.target.closest('[data-glance-view]');if(!trigger)return;
  glanceView=trigger.dataset.glanceView;renderDemandGlance();document.querySelector('[data-glance-view="'+glanceView+'"]').focus({preventScroll:true});
});
function renderDemandGlance(){
  const panel=$('#demand-glance');
  const active=rows.filter(r=>!r.archived);
  const demands=active.filter(r=>hasLinkedExperiment(r)&&matchesExperimentScope(r,glanceScope)).map(row=>({row,readings:currentExperimentReadouts(row)}));
  demands.sort((a,b)=>(b.readings[0]?.date||'').localeCompare(a.readings[0]?.date||'')||byPoolRank(a.row,b.row));
  const reporting=demands.filter(item=>item.readings.length).length;
  const modes='<div class="compare-modes" aria-label="展示方式" role="group">'+[['cards','卡片'],['table','对照表']].map(([key,label])=>'<button type="button" data-glance-view="'+key+'" aria-pressed="'+(glanceView===key)+'">'+label+'</button>').join('')+'</div>';
  const heading='<header class="glance-head"><h2>实验中需求表现</h2>'+modes+experimentScopeButtons('data-glance-scope',glanceScope)+'<span>'+reporting+' 项需求有数据 · '+(demands.length-reporting)+' 项待出数</span></header>';
  if(demands.length){
    panel.innerHTML=heading+(glanceView==='table'?glanceComparison(demands):'<div class="glance-grid">'+demands.map(({row,readings})=>experimentGlanceCard(row,readings)).join('')+'</div>');
    return;
  }
  if(glanceScope!=='全部'){
    panel.innerHTML=heading+'<div class="glance-empty"><p>没有符合「'+glanceScope+'」状态的关联需求。</p></div>';return;
  }
  const action=active.length?'<button class="outline" data-daily-add="'+active[0].id+'">录入实验数据</button>':'<button class="outline" data-glance-create>新建需求</button>';
  const message=active.length?'还没有需求关联实验数据。':'创建第一条需求后，即可关联实验并查看指标对比。';
  panel.innerHTML=heading+'<div class="glance-empty"><p>'+message+'</p>'+action+'</div>';
}

document.addEventListener('click',e=>{
  const b=e.target.closest('[data-glance-scope]');if(!b)return;
  glanceScope=b.dataset.glanceScope;renderDemandGlance();
  document.querySelector('[data-glance-scope="'+glanceScope+'"]').focus({preventScroll:true});
});

function poolExperimentCell(row){
  const {label,detail}=poolExperimentSummary(row);
  const action=row.archived?'data-id':hasLinkedExperiment(row)?'data-experiment-link':'data-daily-add';
  return '<button type="button" class="pool-exp-summary" '+action+'="'+row.id+'" title="'+esc(label+' · '+detail)+'"><span>'+esc(label)+'</span><small>'+esc(detail)+'</small></button>';
}
function poolBoardExperiment(row){
  if(!hasLinkedExperiment(row))return '';
  const {label,detail}=poolExperimentSummary(row);
  return '<span class="board-exp-data" title="'+esc(detail)+'">实验数据 · '+esc(label)+'</span>';
}
function poolTable(data) {
  const updated = view.nav==='已归档'||view.order==='updated';
  const head=poolColumns.map(column=>{
    const {field,label}=column;
    const sorted=field==='rank'||field==='updated', active=field===(updated?'updated':'rank');
    const order=active?(updated?'descending':'ascending'):'none';
    const caption=sorted?'<button class="sort-field" data-sort="'+field+'">'+label+(active?(updated?' ↓':' ↑'):'')+'</button>':label;
    return '<th scope="col" '+(sorted?'aria-sort="'+order+'"':'')+'>'+caption+poolResizeHandle(column)+'</th>';
  }).join('');
  const body = data.map(r=>{
    const colors = catColors[cats.indexOf(r.cat)];
    const title = cellButton(r,'title',esc(r.title));
    const category = selectCell(r,'cat',cats,esc(r.cat));
    const name = '<div class="requestname"><button class="tile" data-id="'+r.id+'" aria-label="打开需求详情" style="'+tint(colors)+'">'+icon(colors[2])+'</button><div>'+title+
      '<div class="meta"><button data-id="'+r.id+'" class="code req-code">AD-'+r.id+'</button><i></i>'+category+'</div></div></div>';
    const priority = selectCell(r,'priority',prs,pill(r.priority,prs,prColors,true));
    const rank = r.archived ? '—' : cellButton(r,'rank','<span class="rank-number">#'+r.rank+'</span>');
    const status = selectCell(r,'state',states,pill(r.state,states,stateColors));
    const owner = cellButton(r,'owner','<span class="owner">'+avatar(r.owner)+esc(r.owner)+'</span>');
    const actions='<div class="pool-row-actions">'+adjustGroupButton(r)+'<button type="button" class="glance-open" data-edit-demand="'+r.id+'">编辑</button></div>';
    const cells={title:name,actions,priority,rank,state:status,owner,updated:displayDate(r.updated),experiment:poolExperimentCell(r)};
    const classes={updated:'date',experiment:'pool-exp-cell'};
    return '<tr data-id="'+r.id+'">'+poolColumns.map(({field})=>
      '<td'+(classes[field]?' class="'+classes[field]+'"':'')+'>'+cells[field]+'</td>').join('')+'</tr>';
  }).join('') || '<tr><td colspan="'+poolColumns.length+'" class="empty">没有符合条件的需求</td></tr>';
  const columns='<colgroup>'+poolColumns.map(c=>'<col class="'+c.field+'-col">').join('')+'</colgroup>';
  const widths=Array.from(poolWidths,([field,width])=>'--width-'+field+':'+width+'px').join(';');
  return '<div class="tablewrap"><table class="demand-table" style="'+widths+'">'+columns+'<thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table></div>';
}

async function quickSave(id,field,raw,previous) {
  const value = String(raw).trim();
  const current=rows;
  const row = current.find(r=>r.id===id);
  if (!row || String(row[field])!==String(previous)) {
    rows=current; render(); toast('该字段已更新，请核对后再编辑'); return;
  }
  const max=current.filter(r=>!r.archived).length;
  if ((field==='rank' && (row.archived||!validRank(value,max))) || !value) {
    toast(field==='rank'?'请输入 1 至 '+max+' 的整数名次':'请填写'+poolLabels[field]); return;
  }
  const choices={priority:prs,state:states,cat:cats}[field];
  if (choices && !choices.includes(value)) return;
  if (String(row[field])===value) { render(); return; }
  const now=new Date().toISOString();
  const log=poolLabels[field]+'由「'+row[field]+'」调整为「'+value+'」';
  const updated=current.map(r=>r.id!==id?r:{...r,[field]:field==='rank'?r.rank:value,updated:now,logs:[...r.logs,{at:now,text:log}]});
  const next=field==='rank'?rankPool(updated,id,Number(value)):updated;
  if (!await save(next)) {
    const select=document.querySelector('tr[data-id="'+id+'"] [data-quick-select="state"]');
    if (field==='state' && select) select.value=row.state;
    return;
  }
  if (field==='rank' && view.order!=='updated') {
    const index=filtered().findIndex(r=>r.id===id);
    if (index>=0) view.page=Math.floor(index/per)+1;
  }
  if (field==='state') refreshDemandState(id);
  else render();
  toast(poolLabels[field]+'已保存');
}

let activeCell = null;
function closeCell() {
  if (activeCell?.host.isConnected) activeCell.host.innerHTML=activeCell.html;
  activeCell=null;
}

function openCell(button) {
  closeCell();
  const field=button.dataset.field, id=Number(button.closest('tr').dataset.id);
  const row=rows.find(r=>r.id===id), host=button.closest('.editable');
  if (!row || !host) return;
  activeCell={id,field,previous:row[field],host,html:host.innerHTML};
  const max=rows.filter(r=>!r.archived).length;
  const attrs=field==='rank'?'type="number" min="1" max="'+max+'" step="1"':'type="text" maxlength="'+(field==='title'?100:30)+'"';
  host.innerHTML='<form class="cell-form"><input required '+attrs+' aria-label="'+poolLabels[field]+'" value="'+esc(row[field])+'"><button type="submit" title="保存" aria-label="保存">✓</button><button type="button" data-cancel-cell title="取消" aria-label="取消">×</button></form>';
  const input=host.querySelector('input');input.focus();input.select();
}

document.addEventListener('submit',event=>{
  if (!event.target.matches('.cell-form') || !activeCell) return;
  event.preventDefault();
  const {id,field,previous}=activeCell;
  const input=event.target.querySelector('input');
  if (!input.value.trim()) {input.setCustomValidity('请填写'+poolLabels[field]);input.reportValidity();return;}
  quickSave(id,field,input.value,previous);
});
document.addEventListener('input',event=>{
  if(event.target.closest('.cell-form')) event.target.setCustomValidity('');
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && event.target.closest('.cell-form')) {
    const host=activeCell?.host;
    closeCell();host?.querySelector('button')?.focus();
  }
});
document.addEventListener('change',event=>{
  const field=event.target.dataset.quickSelect;
  if (!field) return;
  const id=Number(event.target.closest('tr').dataset.id);
  const row=rows.find(r=>r.id===id);
  if(row) quickSave(id,field,event.target.value,row[field]);
});
