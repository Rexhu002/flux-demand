'use strict';

const segmentFields=['experimentId','primaryMetric','unit','launchDate','expStart','expEnd','control','treatment','guardrail','source','collected','conclusion','conclusionChangeReason','conclusionChangeAt','sidChangeReason','dailyMeasurements','dailyRevisions','didWindows','metricGroups','experimentArms','partitionDelays','experimentDecisions'];
let viewingSegment=null;
function runNumber(row){return (row.segmentHistory||[]).length+1}
function segmentLabel(s){
  if(s.experimentArms?.length)return '第 '+s.number+' 段 · '+s.experimentArms.map(a=>a.name+' ('+a.sid+')').join(' / ');
  return '第 '+s.number+' 段 · '+(s.sid?'SID '+s.sid:'原始流量组（未标注 SID）')}
function activeSegment(row){
  return {number:runNumber(row),sid:row.sid||'',start:row.sidStart||'',closed:'',state:row.state,...Object.fromEntries(segmentFields.filter(k=>k in row).map(k=>[k,row[k]]))};
}
function allSegments(row){return [...(row.segmentHistory||[]),activeSegment(row)]}
function switchSegment(row,{sid,original,start,reason,arms},now=new Date().toISOString(),today=reportToday()){
  sid=sid.trim();original=original.trim();reason=reason.trim();
  if(!sid||(!arms && sid===(row.sid||original)))throw new Error('请输入不同于当前流量组的新 SID。');
  if(hasExistingSegment(row)&&!reason)throw new Error('请填写本次调整实验分组的原因。');
  const last=[row.sidStart||'',row.collected||'',...(row.dailyMeasurements||[]).map(s=>s.date),...(row.metricGroups||[]).flatMap(g=>g.days.map(d=>d.date))].sort().at(-1);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!Number.isFinite(Date.parse(start))||revDay(start,0)!==start||start>today||start<last)
    throw new Error('切换日期应在旧段最近观测或回收日当天及以后，且不晚于今天。');
  if(arms && !hasExistingSegment(row)){
    return {...row,sid,sidChangeReason:reason,sidStart:start,expStart:start,experimentArms:arms,updated:now,
      logs:[...row.logs,{at:now,text:'设置实验分组：'+arms.map(a=>a.name+' ('+a.sid+')').join(' / ')+'；生效日 '+start+(reason?'；'+reason:'')}]};
  }
  const previous={...activeSegment(row),sid:row.sid||original,closed:start,closedAt:now,switchReason:reason};
  const history=[...(row.segmentHistory||[]),previous];
  const next={...row,experimentArms:arms,sid,sidChangeReason:reason,sidStart:start,segmentHistory:history,launchDate:'',expStart:start,expEnd:'',collected:'',control:'',treatment:'',
    guardrail:'',source:'',conclusion:'',conclusionChangeReason:'',conclusionChangeAt:'',dailyMeasurements:[],dailyRevisions:[],didWindows:[],metricGroups:[],partitionDelays:[],experimentDecisions:[],updated:now};
  next.logs=[...row.logs,{at:now,text:'切换流量组：'+segmentLabel(previous)+' → '+segmentLabel(activeSegment(next))+'；生效日 '+start+(reason?'；'+reason:'')}];
  return next;
}
function checkSegmentEntry(row,entry,fail){
  if(row.segmentHistory?.length && (entry.sid!==row.sid || entry.segment!==runNumber(row)))fail('请使用当前段的 SID 和段号 segment；旧段数据已封存。');
  if(entry.segment!=null && entry.segment!==runNumber(row))fail('段号与当前段不一致。');
  if(entry.sid!=null && entry.sid!==(row.sid||''))fail('SID 与当前段不一致。');
  if(row.sidStart && entry.date<row.sidStart)fail('统计日早于本段生效日期。');
}
function hasExistingSegment(row){
  return !!(row.sid||row.sidStart||row.segmentHistory?.length||row.experimentArms?.length||
    row.metricGroups?.length||row.dailyMeasurements?.length||row.dailyRevisions?.length||row.didWindows?.length||
    row.launchDate||row.collected||row.control!=null&&row.control!==''||row.treatment!=null&&row.treatment!==''||row.conclusion);
}
function knownArms(stage){
  if(stage.experimentArms)return stage.experimentArms;
  const arms=[];
  for(const g of stage.metricGroups||[]){
    for(const [role,sid,strategy] of [['control',g.controlSid,g.controlStrategy],['treatment',g.sid,g.change]]){
      if(!sid||arms.some(a=>a.role===role&&a.sid===sid))continue;
      const name=role==='control'?'对照组 '+(1+arms.filter(a=>a.role===role).length):g.name;
      arms.push({role,name,sid,strategy:strategy||''});
    }
  }
  return arms;
}
function armOverview(stage){
  const arms=knownArms(stage);
  if(!arms.length)return '';
  return '<div class="tablewrap arm-overview"><table><thead><tr><th>类型</th><th>组名</th><th>SID</th><th>策略描述</th></tr></thead><tbody>'+arms.map(a=>
    '<tr><td>'+(a.role==='control'?'对照组':'实验组')+'</td><td>'+esc(a.name)+'</td><td>'+esc(a.sid)+'</td><td>'+esc(a.strategy||'待补充')+'</td></tr>').join('')+'</tbody></table></div>';
}
function armFields(role,arm={}){
  const label=role==='control'?'对照组':'实验组';
  return '<fieldset class="arm-entry" data-arm-role="'+role+'"><legend>'+label+'</legend><div class="formgrid">'+
    '<label class="field">组名<input data-arm-name required maxlength="80" value="'+esc(arm.name||label)+'"></label>'+
    '<label class="field">SID<input data-arm-sid required maxlength="240" value="'+esc(arm.sid)+'"></label></div>'+
    '<label class="field">策略描述<textarea data-arm-strategy required maxlength="500" rows="2">'+esc(arm.strategy)+'</textarea></label>'+
    '<button type="button" class="outline" data-remove-arm>移除此组</button></fieldset>';
}
function segmentForm(row){
  const arms=knownArms(row);
  const section=role=>{
    const label=role==='control'?'对照组':'实验组',items=arms.filter(a=>a.role===role);
    return '<section class="arm-section"><div class="result-heading"><h3>'+label+'</h3><button type="button" class="outline" data-add-arm="'+role+'">添加'+label+'</button></div><div class="arm-list">'+
      (items.length?items:[{}]).map(a=>armFields(role,a)).join('')+'</div></section>';
  };
  const existing=hasExistingSegment(row);
  openDialog(dhead('调整实验分组',row.title)+'<form id="sid-form" data-row="'+row.id+'" data-run="'+runNumber(row)+'"><div class="dbody">'+
    '<p class="exp-note">'+(existing?'当前为'+esc(segmentLabel(activeSegment(row)))+'。保存调整后，当前分组和观测数据将封存，新段从下一个完整自然日开始统计。':'分别填写对照组和实验组的流量与策略。生效当天只保留原始数据。')+'</p>'+
    section('control')+section('treatment')+'<div class="formgrid"><label class="field">生效日期（北京时间）<input name="start" type="date" required value="'+reportToday()+'"></label>'+
    '<label class="field">调整原因'+(existing?'':'（可选）')+'<input name="reason" maxlength="120"'+(existing?' required':'')+'></label></div><p role="alert" class="exp-error"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">'+(existing?'封存并开始新段':'保存分组')+'</button></div></form>');
}
function readArmFields(form){
  const arms=Array.from(form.querySelectorAll('[data-arm-role]'),el=>({
    role:el.dataset.armRole,name:el.querySelector('[data-arm-name]').value.trim(),
    sid:el.querySelector('[data-arm-sid]').value.trim(),strategy:el.querySelector('[data-arm-strategy]').value.trim()
  }));
  const seen=new Set();
  for(const arm of arms){
    if(!arm.name||!arm.sid||!arm.strategy)throw Error('请填写每一组的组名、SID 和策略描述。');
    const ids=arm.sid.split(/[,，、]/).map(s=>s.trim());
    for(const id of ids){
      if(!id||seen.has(id))throw Error('每个 SID 只能归属一个分组，请检查重复或空的 SID。');
      seen.add(id);
    }
  }
  for(const role of ['control','treatment'])if(!arms.some(a=>a.role===role))throw Error('请至少保留一个对照组和一个实验组。');
  return arms;
}
function segmentControls(row,stage){
  const stages=allSegments(row);
  return '<div class="sid-toolbar"><label>流量组　<select aria-label="查看分析分段" data-segment-row="'+row.id+'">'+stages.map(s=>
    '<option value="'+s.number+'" '+(s.number===stage.number?'selected':'')+'>'+esc(segmentLabel(s))+(s.closed?' · 历史':' · 当前')+'</option>').join('')+'</select></label>'+
    (stage.closed?'<small>只读快照 · '+esc(stage.closed)+' 切换</small>':'')+
    '<button class="outline" data-export-segments="'+row.id+'">导出分段记录</button></div>';
}
function demandSegmentControls(row){
  const current=activeSegment(row);
  return '<div class="sid-toolbar"><span>当前流量组　'+esc(segmentLabel(current))+'</span>'+
    (current.start?'<small>生效日 '+esc(current.start)+'</small>':'')+
    '</div>'+armOverview(current);
}
document.addEventListener('change',e=>{
  const id=e.target.dataset.segmentRow;
  if(id){viewingSegment={id:Number(id),number:Number(e.target.value)};renderExperiments();}
});
document.addEventListener('click',e=>{
  const add=e.target.closest('[data-add-arm]');
  if(add){
    const list=add.closest('.arm-section').querySelector('.arm-list'),role=add.dataset.addArm;
    const name=(role==='control'?'对照组':'实验组')+' '+(list.children.length+1);
    list.insertAdjacentHTML('beforeend',armFields(role,{name}));
    list.lastElementChild.querySelector('input').focus();return;
  }
  const remove=e.target.closest('[data-remove-arm]');
  if(remove){remove.closest('.arm-entry').remove();return;}
  const b=e.target.closest('[data-switch-sid],[data-export-segments]');
  if(!b)return;
  const row=rows.find(r=>r.id===Number(b.dataset.switchSid||b.dataset.exportSegments));
  if(!row)return;
  if(b.dataset.exportSegments){
    const data={demandId:row.id,title:row.title,timezone:'Asia/Shanghai',segments:allSegments(row)};
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='AD-'+row.id+'-实验分段.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;
  }
  if(!row.archived)segmentForm(row);
});
document.addEventListener('submit',async e=>{
  const f=e.target;if(f.id!=='sid-form')return;e.preventDefault();
  try{
    const records=rows;
    const row=records.find(r=>r.id===Number(f.dataset.row));
    if(!row||row.archived||runNumber(row)!==Number(f.dataset.run))throw new Error('流量组已变化，请重新打开设置。');
    const arms=readArmFields(f),fd=new FormData(f);
    if(JSON.stringify(arms)===JSON.stringify(row.experimentArms))throw Error('分组配置没有变化。');
    const next=switchSegment(row,{arms,sid:arms.find(a=>a.role==='treatment').sid,original:row.sid||'',
      start:fd.get('start'),reason:String(fd.get('reason')||'')});
    if(!await save(records.map(r=>r.id===row.id?next:r)))return;
    dialog.close();render();toast('实验分组已保存');
  }catch(error){f.querySelector('.exp-error').textContent=error.message;}
});
