'use strict';

const engineeringRoster = ['杨帆', '顾言', '何川', '苏禾'];
const fieldLabels = {
  planStart: '研发开始', planEnd: '研发结束', experimentId: '实验编号',
  launchDate: '实际上线日', expStart: '观察开始', expEnd: '观察结束', primaryMetric: '日报指标',
  unit: '指标单位', control: '对照组数值', treatment: '实验组数值',
  guardrail: '护栏指标与表现', collected: '实际回收日期', source: '数据来源',
  conclusion: '回收结论'
};
const experimentKeys = Object.keys(fieldLabels).filter(k => !['planStart','planEnd'].includes(k));

function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

function exampleSchedule(index, status) {
  if (status === 0) return {};
  const offset = status === 3 ? -17 : status === 2 ? -3 : 2;
  const start = offset + index % 4, end = start + 3 + index % 5;
  const sample = {
    planStart: localDate(dayAt(start)), planEnd: localDate(dayAt(end)),
    engineers: [engineeringRoster[index % 4], engineeringRoster[(index+1) % 4]]
  };
  if (index === 6) Object.assign(sample, {
    experimentId:'DEMO-FREQ-01', primaryMetric:'每千次展示重复曝光数', unit:'次',
    expStart:localDate(dayAt(end + 1)), expEnd:localDate(dayAt(-2)), collected:localDate(dayAt(-1)),
    control:'12', treatment:'10', guardrail:'示例：人均广告收入持平',
    source:'示例实验记录',
    dailyMeasurements:[-4,-3,-2].map((offset,i)=>({
      experimentId:'DEMO-FREQ-01', metric:'每千次展示重复曝光数', unit:'次', date:localDate(dayAt(offset)),
      control:[13,12,12][i], treatment:[12,11,10][i], source:'示例数据', updatedAt:localDate(dayAt(offset+1))+'T12:00:00+08:00'
    })),
    conclusion:'示例：重复曝光减少，继续观察收入护栏。'
  });
  return sample;
}

function engineerOptions(selected = []) {
  return [...new Set([...engineeringRoster, ...rows.flatMap(r => r.engineers || []), ...selected])];
}

function engineerChoice(name, checked) {
  return '<label class="person-choice"><input type="checkbox" name="engineers" value="'+esc(name)+'" '+(checked?'checked':'')+'><span>'+esc(name)+'</span></label>';
}

function addEngineer() {
  const input = $('#new-engineer'), name = input.value.trim();
  if (!name) { input.focus(); return; }
  const found = [...dialog.querySelectorAll('[name=engineers]')].find(el => el.value === name);
  if (found) found.checked = true;
  else $('#engineer-options').insertAdjacentHTML('beforeend', engineerChoice(name, true));
  input.value = ''; input.focus();
}

function flowField(r, name, type='text', placeholder='') {
  const value = esc(r?.[name]), label = fieldLabels[name];
  if (type==='textarea') return '<label class="field">'+label+'<textarea maxlength="2000" name="'+name+'" placeholder="'+esc(placeholder)+'">'+value+'</textarea></label>';
  const attrs = type==='number' ? 'step="any"' : 'maxlength="500"';
  return '<label class="field">'+label+'<input name="'+name+'" type="'+type+'" '+attrs+' value="'+value+'" placeholder="'+esc(placeholder)+'"></label>';
}

function workflowForm(r, focusResults) {
  const selected = r?.engineers || [];
  return '<fieldset class="workflow-section"><legend>研发与排期</legend><div class="field">参与研发</div><div id="engineer-options" class="people">'+
    engineerOptions(selected).map(n=>engineerChoice(n,selected.includes(n))).join('')+
    '</div><div class="add-person"><input maxlength="30" id="new-engineer" aria-label="新研发成员姓名" placeholder="输入其他研发姓名"><button type="button" id="add-engineer" class="outline">添加并选中</button></div><div class="formgrid">'+
    flowField(r,'planStart','date')+flowField(r,'planEnd','date')+'</div></fieldset>'+
    '<details class="exp-section" '+(focusResults?'open':'')+'><summary>实验与数据回收</summary><div class="exp-fields"><p>实验主指标：消耗</p>'+
    flowField(r,'experimentId','text','例如：EXP-1024')+'<div class="formgrid">'+
    flowField(r,'launchDate','date')+flowField(r,'expStart','date')+flowField(r,'expEnd','date')+flowField(r,'primaryMetric','text','默认：消耗')+
    flowField(r,'unit','text','例如：元、%、次')+flowField(r,'control','number')+flowField(r,'treatment','number')+'</div>'+
    flowField(r,'guardrail','text','例如：次日留存变化')+flowField(r,'collected','date')+
    flowField(r,'source','text','报表链接或数据表名称')+flowField(r,'conclusion','textarea','记录实验发现和下一步决策')+'</div></details>';
}

function readWorkflow(fd) {
  const fields = Object.fromEntries(Object.keys(fieldLabels).map(k=>[k,String(fd.get(k)??'').trim()]));
  if(!fields.primaryMetric && experimentKeys.some(k=>fields[k])){
    fields.primaryMetric='消耗';if(!fields.unit)fields.unit='元';
  }
  fields.engineers = [...new Set(fd.getAll('engineers'))].sort((a,b)=>a.localeCompare(b,'zh'));
  return fields;
}

function validateWorkflow(obj,sidStart=obj.sidStart) {
  if(sidStart && ['launchDate','expStart','expEnd','collected'].some(k=>obj[k] && obj[k]<sidStart)) return '当前段的实验与回收日期不能早于 SID 生效日 '+sidStart+'。';
  for (const [start,end,label] of [['planStart','planEnd','研发排期'],['expStart','expEnd','实验观察期']]) {
    if (obj[start] && obj[end] && obj[end]<obj[start]) return label+'的结束日期不能早于开始日期。';
  }
  if (obj.collected && obj.expStart && obj.collected<obj.expStart) return '回收日期不能早于实验观察开始日期。';
  return '';
}

function pairDates(start,end) {
  return start && end ? start+' 至 '+end : start ? start+' 起' : end ? '截至 '+end : '待排期';
}

function relativeChange(r) {
  if ([r.control,r.treatment].some(v=>v==null || v==='')) return '';
  const a=Number(r.control), b=Number(r.treatment);
  if (!Number.isFinite(a)||!Number.isFinite(b)) return '';
  if (!a) return '对照值为 0，无法计算相对变化';
  const delta=(b-a)/Math.abs(a)*100;
  return (delta>0?'+':'')+delta.toFixed(2)+'%';
}

function workflowDetail(r) {
  const item=(label,value)=>'<div><small>'+label+'</small><span>'+esc(value)+'</span></div>';
  const members=(r.engineers||[]).join('、');
  let html='<h3>研发与排期</h3><div class="detailgrid">'+item('参与研发',members||'待圈选')+item('计划研发周期',pairDates(r.planStart,r.planEnd))+'</div><div class="result-heading"><h3>实验与数据回收</h3><button class="outline" id="collect">填写实验数据</button></div>';
  html+='<div class="exp-actions"><button class="outline" data-linked-report="'+r.id+'">查看关联日报</button>'+
    (!r.archived && hasLinkedExperiment(r)?'<button class="outline" data-experiment-link="'+r.id+'">查看关联实验</button>':'')+'</div>';
  if(hasLinkedExperiment(r))html+=experimentCorePanel(r);
  for(const g of r.metricGroups||[]){
    html+='<details class="demand-group"><summary>'+esc(g.name)+' · 分组指标</summary>'+groupTable(r,g)+'</details>';
  }
  if(!hasLinkedExperiment(r))return html+'<p class="muted">尚未填写实验记录。</p>';
  const latest=completeDaily(r)[0];
  html+='<div class="detailgrid">'+(r.sid?item('当前流量组',segmentLabel(activeSegment(r))):'')+experimentKeys.filter(k=>r[k]!==undefined && r[k]!=='').map(k=>item(fieldLabels[k],r[k])).join('')+
    (latest?item('最近完整日相对变化',relativeChange(latest)):'')+'</div>';
  if(latest) html+='<div class="result-heading"><p>最近日报 · '+esc(latest.date)+' · 对照 '+esc(latest.control)+' / 实验 '+esc(latest.treatment)+' '+esc(latest.unit||'')+' · 相对变化 '+esc(relativeChange(latest))+'</p>'+
    '</div>';
  return html;
}

let ganttMonth = reportToday().slice(0,7);

function moveMonth(offset) {
  const [year,month]=ganttMonth.split('-').map(Number);
  ganttMonth=localDate(new Date(year,month-1+offset,1)).slice(0,7); draw();
}

function ganttView(data) {
  const [year,month]=ganttMonth.split('-').map(Number);
  const days=new Date(year,month,0).getDate(), first=ganttMonth+'-01', last=ganttMonth+'-'+days;
  const today=reportToday();
  const tracks = r => [
    [r.planStart,r.planEnd,'dev','研发'], [r.expStart,r.expEnd,'exp','观察'], [r.collected,r.collected,'rec','回收']
  ].filter(([a,b])=>a||b);
  const scheduled=data.filter(r=>tracks(r).length).sort((a,b)=>(a.planStart||a.expStart||a.collected||a.planEnd||a.expEnd).localeCompare(b.planStart||b.expStart||b.collected||b.planEnd||b.expEnd));
  const noSchedule=data.filter(r=>!tracks(r).length);
  const inMonth=([a,b])=>(a||b)<=last && (b||a)>=first;
  const dayOf=date=>Number(date.slice(-2));
  function bar([a,b,kind,label],r) {
    const start=(a||b)<first?1:dayOf(a||b), end=(b||a)>last?days:dayOf(b||a);
    const range=label==='回收'?a:pairDates(a,b), caption=label+' '+range;
    const edge = side => '<span class="gedge '+side+'" data-edge="'+side+'" aria-hidden="true"></span>';
    const left = a && b && kind!=='rec' && a>=first ? edge('start') : '';
    const right = a && b && kind!=='rec' && b<=last ? edge('end') : '';
    return '<button data-id="'+r.id+'" data-track="'+kind+'" class="gbar '+kind+'" title="'+esc(caption)+'" aria-label="'+esc(r.title+' '+caption)+'" style="grid-column:'+start+' / '+(end+1)+'">'+left+(end-start>=2?label:'')+right+'</button>';
  }
  function row(r) {
    const bars=tracks(r).filter(inMonth);
    return '<div class="grow"><button class="gname" data-id="'+r.id+'"><b>'+esc(r.title)+'</b><small>'+esc((r.engineers||[]).join('、')||'待圈选研发')+'</small></button><div class="gtrack">'+bars.map(t=>bar(t,r)).join('')+'</div></div>';
  }
  const visible=scheduled.filter(r=>tracks(r).some(inMonth));
  const calendar=Array.from({length:days},(_,i)=>chinaCalendarDay(ganttMonth+'-'+String(i+1).padStart(2,'0')));
  const ticks=calendar.map(({date,kind,label,weekday},i)=>{
    const marker={holiday:'休',makeup:'班'}[kind]||weekday;
    const hint=(date===today?'今天 · ':'')+date+' 星期'+weekday+' · '+label;
    return '<span class="gday '+kind+(date===today?' gtoday':'')+'"'+(date===today?' aria-current="date"':'')+' title="'+esc(hint)+'" aria-label="'+esc(hint)+'"><b>'+(i+1)+'</b><small>'+marker+'</small></span>';
  }).join('');
  const shading=calendar.map(({kind},i)=>'var(--cal-'+kind+') '+(i/days*100)+'% '+((i+1)/days*100)+'%').join(',');
  const sources=chinaHolidaySources[year];
  const workdays=calendar.filter(d=>d.kind==='workday'||d.kind==='makeup').length;
  const current=calendar.find(d=>d.date===today);
  const todayKey=current?'<span class="calendar-today">今天 '+today.slice(5).replace('-','/')+' 周'+current.weekday+' · '+current.label+'</span>':'';
  const calendarKey='<div class="calendar-key" aria-label="中国大陆工作日历"><span>中国大陆工作日历</span>'+todayKey+'<span class="weekend">周末</span><span class="holiday">休 · 放假</span><span class="makeup">班 · 调休上班</span>'+
    (sources?'<span>本月 '+workdays+' 个工作日</span>'+sources.map((url,i)=>'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">安排通知'+(sources.length>1?' '+(i+1):'')+'</a>').join(''):'<span>该年度未收录官方安排，仅按星期显示</span>')+'</div>';
  const heading='<div class="gtools"><div class="gmonths"><button class="outline" data-shift="-1" aria-label="上个月">'+icon('left')+'</button><input type="month" id="gmonth" aria-label="显示月份" value="'+ganttMonth+'"><button class="outline" data-shift="1" aria-label="下个月">'+icon('right')+'</button><button id="gcurrent" class="outline">本月</button></div><div class="glegend"><i></i>研发<i></i>实验观察<i></i>实际回收</div></div>';
  const backlog = noSchedule.length ? '<details class="unscheduled" open><summary>未排期需求（'+noSchedule.length+'）</summary><div>'+
    noSchedule.map(r=>'<button class="outline backlog-card" data-id="'+r.id+'" title="拖到时间轴排期，点击查看详情">'+esc(r.title)+'</button>').join('')+'</div></details>' : '';
  const dropLane = noSchedule.length ? '<div class="grow drop-lane"><b>拖入日期排期</b><div class="schedule-track"></div></div>' : '';
  return heading+calendarKey+backlog+'<p class="drag-help">'+(noSchedule.length?'把未排期需求拖到日期上可创建一天的研发排期。':'')+'拖动色条移动日期，拖动两端调整周期。</p>'+
    '<section class="gscroll"><div class="gantt" style="--days:'+days+';--calendar-shading:linear-gradient(to right,'+shading+')"><div class="grow ghead"><b>需求 / 参与研发</b><div class="gticks">'+ticks+'</div></div>'+dropLane+visible.map(row).join('')+'</div></section>'+
    (!visible.length?'<p class="gempty">本月没有研发、实验或回收排期。</p>':'')+
    '<div class="gsummary">本月 '+visible.length+' 条 · 其他月份 '+(scheduled.length-visible.length)+' 条 · 未排期 '+noSchedule.length+' 条</div>';
}
