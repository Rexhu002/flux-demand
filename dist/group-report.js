'use strict';

const baseColumns=['曝光','点击','消耗','深转化'];
const groupMetrics=[
  ['消耗','cost'],['曝光','imp'],['点击','click'],['点击率','ctr','%'],['深转化','deep'],['CVR','cvr','%'],['CPA','cpa']
];
function groupColumns(custom){
  return ['日期',...(custom?[...baseColumns,'CVR 转化数','CVR 基数']:baseColumns).flatMap(n=>['对照'+n,'实验'+n]),'对照入组量（可选）','实验入组量（可选）'];
}
function parseGroupDays(text,custom,now){
  const lines=text.trim().split(/\r?\n/).filter(s=>s.trim());
  if(lines.length && lines[0].startsWith('日期'))lines.shift();
  const result=new Map();
  for(const [i,line] of lines.entries()){
    const [date,...cells]=line.trim().split(/\t|,|，/).map(s=>s.trim());
    const fail=message=>{throw Error('第 '+(i+1)+' 条日报：'+message);};
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||revDay(date,0)!==date)fail('日期应为 YYYY-MM-DD');
    if(result.has(date))fail('日期重复');
    const size=custom?12:8;
    let traffic;
    if(cells.length===size+2){
      const extra=cells.splice(size);
      if(extra.some(Boolean)){
        traffic=extra.map(Number);
        if(extra.some(v=>!v)||traffic.some(v=>!Number.isSafeInteger(v)||v<0))fail('两组实际入组量须同时填写非负整数。');
      }
    }
    if(cells.length!==size)fail('请按表头提供两组完整数值');
    const values=cells.map(Number);
    if(cells.some(s=>!s)||values.some(v=>!Number.isFinite(v)||v<0))fail('数值须为非负数');
    result.set(date,{date,values,...(traffic?{traffic}:{}),updatedAt:now});
  }
  return [...result.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
function groupDays(stage,group,period){
  const cal=experimentCalendar(stage);
  return (group.days||[]).filter(s=>!exclusionReason(cal,s) && (!cal.launch||s.date>cal.launch) &&
    (!period||(s.date>=period.start&&s.date<=period.through))).sort((a,b)=>a.date.localeCompare(b.date));
}
// One as-of view for the demand list, detail, experiment and work report.
function sidSpendReadings(stage,through=reportToday()){
  const arms=knownArms(stage),controls=arms.filter(a=>a.role==='control'),treatments=arms.filter(a=>a.role==='treatment');
  if(!controls.length||!treatments.length)return null;
  const target=[through,experimentCalendar(stage).last].sort()[0];
  const period={start:stage.start||stage.sidStart||'0001-01-01',through:target};
  const groups=(stage.metricGroups||[]).filter(g=>controls.some(a=>a.sid===g.controlSid)&&treatments.some(a=>a.sid===g.sid));
  const uniquePair=controls.length===1&&treatments.length===1;
  const readings=[];
  for(const g of groups){
    const day=groupDays(stage,g,period).at(-1);
    if(!day)continue;
    const a=groupTotals([day],0,g.custom),b=groupTotals([day],1,g.custom);
    readings.push({date:day.date,kind:'最近完整日',metric:'消耗',unit:'元',control:a.cost,treatment:b.cost,
      sid:g.sid,group:g.name+'（'+g.controlSid+' / '+g.sid+'）',placement:g.placement,
      metrics:groupMetrics.filter(([,key])=>key!=='cost').map(([label,key])=>({label,lift:relativeLift(a[key],b[key])}))});
  }
  readings.sort((a,b)=>b.date.localeCompare(a.date));
  const sample=completeSpendDays(stage).find(d=>d.date<=target);
  if(sample && (!uniquePair||!readings.length||sample.date>readings[0].date)){
    const item={...sample,kind:'最近完整日',sid:uniquePair?treatments[0].sid:'',group:uniquePair?'实验日报 · 对照 SID '+controls[0].sid+' / 实验 SID '+treatments[0].sid:'整段汇总'};
    if(uniquePair)readings.unshift(item);else readings.push(item);
  }
  const waiting=treatments.filter(a=>!readings.some(r=>r.sid===a.sid&&r.date===target));
  const calendar=experimentCalendar(stage);
  const pending=waiting.map(arm=>{
    const paired=groups.filter(g=>g.sid===arm.sid);
    const last=readings.find(r=>r.sid===arm.sid)?.date;
    const unconfirmed=paired.some(g=>g.days.some(d=>d.date===target&&savedBeforeDayEnd(d)))||
      (uniquePair&&(stage.dailyMeasurements||[]).some(d=>d.date===target&&d.metric==='消耗'&&savedBeforeDayEnd(d)));
    let reason;
    if(calendar.first&&target<calendar.first)reason='新段首个可统计日 '+calendar.first;
    else if(calendar.excluded.has(target))reason=calendar.excluded.get(target)+'仅留档';
    else if(unconfirmed)reason='已有当日快照，待补录完整日数据';
    else if(stage.partitionDelays?.some(d=>d.dt===target&&d.sid===arm.sid))reason='数据源已标记该分区延迟';
    else if(!paired.length)reason='未匹配到该 SID 的分组报告';
    else reason='该日期尚无完整观测';
    return target+' · '+arm.name+'（'+arm.sid+'） 待出数：'+reason+(last?'；最近完整日 '+last:'');
  }).join(' / ');
  return {groups,uniquePair,readings,pending};
}
function spendReadingLine(r){
  return r.group+' · '+r.date+' · 实际消耗 '+groupNumber(r.control,' 元')+' → '+groupNumber(r.treatment,' 元')+'（'+groupNumber(relativeLift(r.control,r.treatment),'%',true)+'）';
}
function sidSpendLines(result){
  return result?[...result.readings.map(spendReadingLine),result.pending].filter(Boolean):[];
}
function sidSpendMarkup(result){
  return sidSpendLines(result).map(line=>'<p class="exp-note">'+esc(line)+'</p>').join('');
}
function groupTotals(days,side,custom){
  const sum=n=>days.reduce((total,day)=>total+day.values[n*2+side],0);
  const ratio=(a,b,factor=1)=>b?a/b*factor:null;
  const n=days.length,imp=sum(0),click=sum(1),cost=sum(2),deep=sum(3);
  return {imp:ratio(imp,n),click:ratio(click,n),cost:ratio(cost,n),deep:ratio(deep,n),
    ctr:ratio(click,imp,100),cvr:ratio(custom?sum(4):deep,custom?sum(5):click,100),cpa:ratio(cost,deep)};
}
function relativeLift(a,b){return a==null||b==null||a===0?null:(b-a)/a*100;}
function groupNumber(n,suffix='',signed=false){
  if(n==null||!Number.isFinite(n))return '—';
  const rounded=Number(n.toFixed(2));
  return (signed&&rounded>0?'+':'')+rounded.toLocaleString('zh-CN',{maximumFractionDigits:2})+suffix;
}
function spendComparison(g,days){
  if(!days.length)return '等待完整日消耗数据。';
  const a=groupTotals(days,0,g.custom).cost,b=groupTotals(days,1,g.custom).cost;
  const raw='实际日均消耗：对照 '+groupNumber(a,' 元')+' / 实验 '+groupNumber(b,' 元')+'（'+groupNumber(relativeLift(a,b),'%',true)+'）';
  let control,treatment,basis;
  if(days.every(d=>Array.isArray(d.traffic))){
    control=days.reduce((n,d)=>n+d.traffic[0],0);
    treatment=days.reduce((n,d)=>n+d.traffic[1],0);
    basis='实际入组量 '+control+' / '+treatment;
  }else if(g.controlShare>0&&g.share>0){
    control=g.controlShare;treatment=g.share;
    basis='计划分流估算 '+groupNumber(control,'%')+' / '+groupNumber(treatment,'%');
  }else return raw+'；等流量变化：待补两组入组量或计划分流比例。';
  if(!control||!treatment)return raw+'；等流量变化：入组量为零（'+basis+'）。';
  const scaled=b*control/treatment;
  return raw+'；按对照组流量折算：实验 '+groupNumber(scaled,' 元')+'，变化 '+groupNumber(relativeLift(a,scaled),'%',true)+'（'+basis+'）。';
}
function groupFindings(days,custom){
  if(!days.length)return '暂无可统计的完整自然日。';
  const a=groupTotals(days,0,custom),b=groupTotals(days,1,custom);
  const lines=['日均消耗 '+groupNumber(a.cost,' 元')+' → '+groupNumber(b.cost,' 元')+'（'+groupNumber(relativeLift(a.cost,b.cost),'%',true)+'），深转化 '+groupNumber(relativeLift(a.deep,b.deep),'%',true)+'，CVR '+groupNumber(relativeLift(a.cvr,b.cvr),'%',true)+'，CPA '+groupNumber(relativeLift(a.cpa,b.cpa),'%',true)+'（相对对照组）。'];
  let streak=0;
  for(let i=days.length-1;i>=0;i--){
    if(i<days.length-1 && revDay(days[i].date,1)!==days[i+1].date)break;
    if(days[i].values[7]<=days[i].values[6])break;
    streak++;
  }
  if(streak)lines.push('截至 '+days.at(-1).date+'，深转化连续 '+streak+' 个自然日高于对照。');
  const breakdown=[];
  for(const [label,kinds] of [['工作日',['workday','makeup']],['周末',['weekend']]]){
    const subset=days.filter(d=>kinds.includes(chinaCalendarDay(d.date).kind));
    const lift=relativeLift(groupTotals(subset,0,custom).cvr,groupTotals(subset,1,custom).cvr);
    if(subset.length&&lift!=null)breakdown.push(label+' '+groupNumber(lift,'%',true)+'（'+subset.length+' 天）');
  }
  if(breakdown.length)lines.push('CVR 相对变化：'+breakdown.join('，')+'。');
  return lines.join(' ');
}
function safeHttpUrl(value){
  try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}
}
function groupTable(stage,g,period){
  const days=groupDays(stage,g,period),a=groupTotals(days,0,g.custom),b=groupTotals(days,1,g.custom);
  const link=safeHttpUrl(g.screenshot);
  const block=v=>'<td rowspan="7">'+v+'</td>';
  const body=groupMetrics.map(([label,key,unit],i)=>{
    const diff=a[key]==null||b[key]==null?null:b[key]-a[key];
    return '<tr>'+(i===0?block('<strong>'+esc(g.name)+'</strong><br>'+esc(groupNumber(g.share,'%')))+block(esc(g.sid||stage.sid||'—'))+block('对照组：'+esc(g.controlStrategy||'待补充')+'<br>实验组：'+esc(g.change||'待补充'))+
      block(link?'<a href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">查看截图</a>':'—'):'')+
      '<th scope="row">'+label+'</th><td>'+groupNumber(a[key],unit)+'</td><td>'+groupNumber(b[key],unit)+'</td><td>'+groupNumber(diff,unit?' pp':'',true)+'</td><td>'+groupNumber(relativeLift(a[key],b[key]),'%',true)+'</td>'+
      (i===0?block(esc(groupFindings(days,g.custom))+(g.note?'<p>复盘备注：'+esc(g.note)+'</p>':'')):'')+'</tr>';
  }).join('');
  const scope=days.length?days[0].date+' 至 '+days.at(-1).date+' · '+days.length+' 个完整观测日':'暂无完整观测日';
  return '<p class="exp-note">'+esc(spendComparison(g,days))+'</p><p class="exp-note">'+scope+'，原始日报 '+(g.days||[]).length+' 条。规模指标取日均值，CTR、CVR、CPA 按期间分子和分母汇总计算。CVR 口径：'+(g.custom?'自定义转化数 / 基数':'深转化 / 点击')+'。两组规模按录入口径对比。</p>'+
    '<div class="tablewrap group-matrix"><table><thead><tr>'+['分组 / 流量','实验 SID','分组策略','线上截图','指标','对照组'+(g.controlSid?'（'+g.controlSid+'）':''),'实验组','绝对差','相对差','结论'].map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>';
}
function coreMetricTable(stage,group){
  const day=group&&groupDays(stage,group).at(-1);
  const a=day?groupTotals([day],0,group.custom):{},b=day?groupTotals([day],1,group.custom):{};
  const launch=experimentCalendar(stage).launch;
  const primary=group?null:completeDaily(stage).find(s=>!launch||s.date>launch);
  const spend=group?null:completeSpendDays(stage)[0];
  const latest=day?.date||[spend?.date,primary?.date].filter(Boolean).sort().at(-1);
  const rows=groupMetrics.map(([label,key,unit])=>{
    const reading=key==='cost'?spend:primary;
    const match=reading&&reading.date===latest&&([label,key].some(name=>name.toLowerCase()===reading.metric.toLowerCase()))&&(!unit||reading.unit===unit);
    const left=match?reading.control:a[key],right=match?reading.treatment:b[key];
    return [label,groupNumber(left,unit),groupNumber(right,unit),groupNumber(relativeLift(left,right),'%',true)];
  });
  return '<div class="core-readout"><p><strong>'+esc(group?.name||'指标日报')+'</strong> · '+(latest?'最近完整日 '+esc(latest):'等待完整日数据')+'</p>'+
    monitorTable(['核心指标','对照组','实验组','相对变化'],rows)+'</div>';
}
function experimentCorePanel(stage){
  const linked=sidSpendReadings(stage),groups=linked?.groups||stage.metricGroups||[];
  return '<section class="experiment-core"><h3>核心指标 · 最近完整日</h3>'+
    (groups.length?groups.map(g=>coreMetricTable(stage,g)).join(''):(linked&&!linked.uniquePair?'':coreMetricTable(stage,null))+'<p class="exp-note">在「实验分组报告」录入曝光、点击、消耗和深转化后，可计算全部七项指标。</p>')+'</section>';
}

function groupReportPanel(row,stage){
  const groups=stage.metricGroups||[], attrs=' data-report-row="'+row.id+'" data-report-stage="'+stage.number+'"';
  return '<section class="group-review"><div class="exp-caption"><h3>实验分组报告</h3><div class="exp-actions">'+
    (!stage.closed?'<button class="outline" data-group-add'+attrs+'>新增分组</button>':'')+
    (groups.length?'':'<button class="outline" data-group-example>查看示例报告</button>')+'</div></div>'+
    (groups.length?groups.map((g,index)=>'<div class="exp-caption"><h4>'+esc(g.name)+'</h4>'+(!stage.closed?'<button class="outline" data-group-edit="'+index+'"'+attrs+'>编辑分组与日报</button>':'')+'</div>'+groupTable(stage,g)).join(''):
    '<p class="exp-note">录入各组每日曝光、点击、消耗和深转化，生成七项指标的对照表与结论。</p>')+'</section>';
}
function singleGroupDay(custom){
  const labels=[...baseColumns,...(custom?['CVR 转化数','CVR 基数']:[]),'入组量（可选）'];
  return '<table><thead><tr><th>指标</th><th>对照组</th><th>实验组</th></tr></thead><tbody>'+
    labels.map(n=>'<tr><th>'+n+'</th>'+['对照组','实验组'].map(side=>'<td><input type="number" min="0" step="any" data-day-value aria-label="'+side+n+'"></td>').join('')+'</tr>').join('')+'</tbody></table>';
}
function reportArmField(row,role,selected,locked){
  const options=row.experimentArms.filter(a=>a.role===role),control=role==='control';
  const chosen=selected||(options.length===1?options[0].sid:'');
  return '<label class="field">'+(control?'对照组':'实验组')+'<select required data-report-arm="'+role+'" name="'+(control?'controlSid':'sid')+'" '+(locked?'disabled':'')+'>'+
    '<option value="">请选择</option>'+options.map(a=>'<option value="'+esc(a.sid)+'" '+(a.sid===chosen?'selected':'')+'>'+esc(a.name+' · '+a.sid)+'</option>').join('')+'</select>'+
    '<small>'+esc(options.find(a=>a.sid===chosen)?.strategy||'')+'</small></label>';
}
function groupEditor(row,index){
  const g=row.metricGroups?.[index]||{},custom=!!g.custom;
  const field=(label,name,value,attrs='')=>'<label class="field">'+label+'<input name="'+name+'" value="'+esc(value??'')+'" '+attrs+'></label>';
  const tableText=(g.days||[]).map(d=>[d.date,...d.values,...(d.traffic||[])].join('\t')).join('\n');
  openDialog(dhead('实验分组与日报',row.title)+'<form id="metric-group-form" data-row="'+row.id+'" data-run="'+runNumber(row)+'" data-index="'+index+'"><div class="dbody">'+
    '<div class="formgrid">'+field('分组名称','name',g.name,'required maxlength="80"')+field('对照组计划分流（%，可选）','controlShare',g.controlShare,'type="number" step="any" min="0" max="100"')+field('实验组计划分流（%）','share',g.share,'type="number" step="any" min="0" max="100" required')+
    (row.experimentArms?reportArmField(row,'control',g.controlSid,!!g.days?.length)+reportArmField(row,'treatment',g.sid,!!g.days?.length):
      field('对照 SID','controlSid',g.controlSid,'maxlength="240"')+field('实验 SID','sid',g.sid??row.sid,'maxlength="240"'))+field('本段上线日期（北京时间）','launchDate',experimentCalendar(row).launch,'type="date" required')+'</div>'+
    '<div class="formgrid">'+field('版位 / 素材比例','placement',g.placement,'maxlength="120"')+field('验证点','hypothesis',g.hypothesis,'maxlength="500"')+'</div>'+
    (row.experimentArms?'':field('对照组策略','controlStrategy',g.controlStrategy,'maxlength="500"')+field('实验组策略','change',g.change,'required maxlength="500"'))+field('线上截图链接','screenshot',g.screenshot,'type="url" maxlength="2000"')+
    '<label class="field">CVR 口径<select name="custom"><option value="0">深转化 / 点击</option><option value="1" '+(custom?'selected':'')+'>自定义转化数 / 基数</option></select></label>'+
    '<details class="single-day"><summary>逐项填写一天的数据</summary>'+field('统计日','entryDate',revDay(reportToday(),-1),'type="date"')+'<div class="day-grid">'+singleGroupDay(custom)+'</div><button type="button" class="outline" data-append-group-day>填入下方日报</button></details>'+
    '<label class="field">逐日数据（支持从 Excel 粘贴）<small id="group-input-columns">'+groupColumns(custom).join(' ｜ ')+'</small><textarea name="days" rows="6" wrap="off" placeholder="每行一个日期，用制表符或逗号分列">'+esc(tableText)+'</textarea></label>'+
    '<p class="exp-note">两组使用可比流量口径。消耗单位为元，每行填写当日值；上线或切换当天只留档。当天采集的数据须在次日确认完整后重新保存。</p>'+
    '<label class="field">复盘备注<textarea name="note" maxlength="1500">'+esc(g.note||'')+'</textarea></label><p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">保存并生成报告</button></div></form>');
}
function sampleGroupReport(){
  const group={name:'示例 · 提示文案 B',share:40,sid:'示例 B1、B2',controlSid:'示例 A1',change:'调整底部提示文案',days:[
    {date:'2026-11-13',values:[10000,10200,200,210,600,608,20,22],updatedAt:'2026-11-14T10:00:00+08:00'},
    {date:'2026-11-14',values:[12000,12100,216,224,630,631,21,24],updatedAt:'2026-11-15T10:00:00+08:00'}]};
  return groupTable({},group);
}
document.addEventListener('change',e=>{
  if(e.target.matches('[data-report-arm]')){
    const row=rows.find(r=>r.id===Number(e.target.form.dataset.row));
    const arm=row?.experimentArms?.find(a=>a.role===e.target.dataset.reportArm&&a.sid===e.target.value);
    e.target.nextElementSibling.textContent=arm?.strategy||'';
  }
  if(e.target.form?.id==='metric-group-form'&&e.target.name==='custom'){
    const custom=e.target.value==='1';
    document.querySelector('#group-input-columns').textContent=groupColumns(custom).join(' ｜ ');
    e.target.form.querySelector('.day-grid').innerHTML=singleGroupDay(custom);
  }
});
document.addEventListener('click',e=>{
  if(e.target.closest('[data-append-group-day]')){
    const form=e.target.closest('form'),error=form.querySelector('.exp-error'),daily=form.elements.days;
    try{
      const date=form.elements.entryDate.value,custom=form.elements.custom.value==='1';
      const values=[...form.querySelectorAll('[data-day-value]')].map(input=>input.value);
      const line=[date,...values].join('\t');
      parseGroupDays(line,custom,new Date().toISOString());
      const lines=daily.value.split(/\r?\n/).filter(t=>t.trim() && t.split(/[\t,，]/)[0].trim()!==date);
      daily.value=[...lines,line].join('\n');error.textContent='';daily.focus();
    }catch(err){error.textContent=err.message;}
    return;
  }
  const b=e.target.closest('[data-group-add],[data-group-edit],[data-group-export],[data-group-example]');
  if(!b)return;
  if(b.hasAttribute('data-group-example')){openDialog(dhead('示例报告')+'<div class="dbody">'+sampleGroupReport()+'</div>');return;}
  const row=rows.find(r=>r.id===Number(b.dataset.reportRow)),stage=row&&allSegments(row).find(s=>s.number===Number(b.dataset.reportStage));
  if(!stage)return;
  if(!b.hasAttribute('data-group-export')){
    if(!stage.closed)groupEditor(row,b.hasAttribute('data-group-add')?-1:Number(b.dataset.groupEdit));
    return;
  }
  const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>'+esc(row.title)+' · 实验报告</title><style>body{font:15px/1.6 system-ui;margin:2em}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:.5em;text-align:left}thead{background:#eef1ec}td{white-space:pre-line}a{overflow-wrap:anywhere}</style><h1>'+esc(row.title)+'</h1><p>'+esc(segmentLabel(stage))+'</p>'+
    armOverview(stage)+((stage.metricGroups?.length||stage.dailyMeasurements?.length)?'<h2>普通实验分析</h2>'+
      (stage.metricGroups?.length?stage.metricGroups.map(g=>'<h3>'+esc(g.name)+'</h3>'+groupTable(stage,g)).join(''):coreMetricTable(stage,null)):'')+
    ((stage.didWindows||[]).length?'<h2>DID 分析（双重差分）</h2>'+stage.didWindows.map(w=>'<p>'+esc(didReportLine({...stage,id:row.id},w,experimentCalendar(stage).last))+'</p>').join(''):'')+'</html>';
  const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download='实验报告-AD-'+row.id+'-第'+stage.number+'段.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
document.addEventListener('submit',async e=>{
  const form=e.target;if(form.id!=='metric-group-form')return;e.preventDefault();
  const button=form.querySelector('[type="submit"]');button.disabled=true;
  try{
    const row=rows.find(r=>r.id===Number(form.dataset.row));
    if(!row||row.archived||runNumber(row)!==Number(form.dataset.run))throw Error('实验分段已变化，请重新打开。');
    const f=new FormData(form),get=k=>String(f.get(k)||'').trim(),groups=[...(row.metricGroups||[])],index=Number(form.dataset.index);
    const prior=groups[index],custom=get('custom')==='1',now=new Date().toISOString();
    const days=parseGroupDays(get('days'),custom,now),screenshot=get('screenshot');
    if(screenshot&&!safeHttpUrl(screenshot))throw Error('请填写 HTTP 或 HTTPS 截图链接。');
    const sid=form.elements.sid.value.trim(),controlSid=form.elements.controlSid.value.trim();
    const treatment=row.experimentArms?.find(a=>a.role==='treatment'&&a.sid===sid);
    const control=row.experimentArms?.find(a=>a.role==='control'&&a.sid===controlSid);
    if(row.experimentArms&&(!control||!treatment))throw Error('请选择本段配置中的对照组和实验组。');
    const change=treatment?.strategy||get('change'),controlStrategy=control?.strategy||get('controlStrategy');
    if(!get('name')||!change)throw Error('请填写分组名称和实验组策略。');
    if(days.some(d=>d.date>reportToday()||(row.sidStart&&d.date<row.sidStart)))throw Error('日报日期须在本段范围内且不能晚于今天。');
    const previous=new Map((prior?.days||[]).map(d=>[d.date,d]));
    const revisions=[...(prior?.revisions||[])];
    for(const day of days){
      const old=previous.get(day.date);
      if(old && JSON.stringify(old.values)===JSON.stringify(day.values) && JSON.stringify(old.traffic)===JSON.stringify(day.traffic) && !(savedBeforeDayEnd(old)&&!savedBeforeDayEnd(day)))day.updatedAt=old.updatedAt;
      else if(old)revisions.push({...old,supersededAt:now});
      previous.delete(day.date);
    }
    for(const old of previous.values())revisions.push({...old,supersededAt:now});
    const controlShare=get('controlShare')===''?null:Number(get('controlShare'));
    if(controlShare!=null&&controlShare+Number(get('share'))>100.000001)throw Error('对照组与实验组的计划分流比例之和不能超过 100%。');
    const g={...(controlShare==null?{}:{controlShare}),name:get('name'),placement:get('placement'),hypothesis:get('hypothesis'),share:Number(get('share')),sid,controlSid,change,controlStrategy,screenshot,custom,days,revisions,note:get('note')};
    if(index<0)groups.push(g);else groups[index]=g;
    const next={...row,launchDate:get('launchDate'),metricGroups:groups,updated:now,logs:[...row.logs,{at:now,text:'更新实验分组报告「'+g.name+'」'}]};
    if(await save(rows.map(r=>r.id===row.id?next:r))){dialog.close();renderExperiments();toast('实验分组报告已保存');}
  }catch(error){form.querySelector('.exp-error').textContent=error.message;}finally{button.disabled=false;}
});

function groupMarkdown(stage,g,days){
  const a=groupTotals(days,0,g.custom),b=groupTotals(days,1,g.custom);
  const lines=['分组：'+g.name+'（'+groupNumber(g.share,'%')+'）；实验 SID：'+(g.sid||stage.sid||'—')+'；对照 SID：'+(g.controlSid||'—'),
    '对照组策略：'+(g.controlStrategy||'待补充'),'实验组策略：'+(g.change||'—'),'统计：'+days.length+' 个完整观测日；规模取日均，比例按合计计算。CVR：'+(g.custom?'自定义转化数 / 基数':'深转化 / 点击')];
  if(safeHttpUrl(g.screenshot))lines.push('线上截图：'+safeHttpUrl(g.screenshot));
  lines.push(spendComparison(g,days));
  lines.push('','| 指标 | 对照组 | 实验组 | 绝对差 | 相对差 |','| --- | ---: | ---: | ---: | ---: |');
  for(const [label,key,unit] of groupMetrics){
    const diff=a[key]==null||b[key]==null?null:b[key]-a[key];
    lines.push('| '+[label,groupNumber(a[key],unit),groupNumber(b[key],unit),groupNumber(diff,unit?' pp':'',true),groupNumber(relativeLift(a[key],b[key]),'%',true)].join(' | ')+' |');
  }
  lines.push('','结论：'+groupFindings(days,g.custom));
  if(g.note)lines.push('复盘备注：'+g.note);
  return lines.join('\n');
}
