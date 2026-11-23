'use strict';

const segmentFields=['experimentId','primaryMetric','unit','launchDate','expStart','expEnd','control','treatment','guardrail','source','collected','conclusion','dailyMeasurements','dailyRevisions','didWindows','metricGroups'];
let viewingSegment=null;
function runNumber(row){return (row.segmentHistory||[]).length+1}
function segmentLabel(s){return '第 '+s.number+' 段 · '+(s.sid?'SID '+s.sid:'原始流量组（未标注 SID）')}
function activeSegment(row){
  return {number:runNumber(row),sid:row.sid||'',start:row.sidStart||'',closed:'',state:row.state,...Object.fromEntries(segmentFields.filter(k=>k in row).map(k=>[k,row[k]]))};
}
function allSegments(row){return [...(row.segmentHistory||[]),activeSegment(row)]}
function switchSegment(row,{sid,original,start,reason},now=new Date().toISOString(),today=reportToday()){
  sid=sid.trim();original=original.trim();reason=reason.trim();
  if(!sid||sid===(row.sid||original))throw new Error('请输入不同于当前流量组的新 SID。');
  const last=[row.sidStart||'',row.collected||'',...(row.dailyMeasurements||[]).map(s=>s.date),...(row.metricGroups||[]).flatMap(g=>g.days.map(d=>d.date))].sort().at(-1);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!Number.isFinite(Date.parse(start))||revDay(start,0)!==start||start>today||start<last)
    throw new Error('切换日期应在旧段最近观测或回收日当天及以后，且不晚于今天。');
  const previous={...activeSegment(row),sid:row.sid||original,closed:start,closedAt:now,switchReason:reason};
  const history=[...(row.segmentHistory||[]),previous];
  const next={...row,sid,sidStart:start,segmentHistory:history,launchDate:'',expStart:start,expEnd:'',collected:'',control:'',treatment:'',
    guardrail:'',source:'',conclusion:'',dailyMeasurements:[],dailyRevisions:[],didWindows:[],metricGroups:[],updated:now};
  next.logs=[...row.logs,{at:now,text:'切换流量组：'+segmentLabel(previous)+' → '+segmentLabel(activeSegment(next))+'；生效日 '+start+(reason?'；'+reason:'')}];
  return next;
}
function checkSegmentEntry(row,entry,fail){
  if(row.segmentHistory?.length && (entry.sid!==row.sid || entry.segment!==runNumber(row)))fail('请使用当前段的 SID 和段号 segment；旧段数据已封存。');
  if(entry.segment!=null && entry.segment!==runNumber(row))fail('段号与当前段不一致。');
  if(entry.sid!=null && entry.sid!==(row.sid||''))fail('SID 与当前段不一致。');
  if(row.sidStart && entry.date<row.sidStart)fail('统计日早于本段生效日期。');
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
    (!row.archived&&!current.sid?'<button class="outline" data-label-sid="'+row.id+'">标注当前 SID</button>':'')+'</div>';
}
function segmentForm(row,labelOnly){
  const field=(label,name,value,required=false,type='text')=>'<label class="field">'+label+'<input name="'+name+'" type="'+type+'" '+(required?'required ':'')+'maxlength="120" value="'+esc(value)+'"></label>';
  openDialog(dhead(labelOnly?'标注当前 SID':'调整实验分组')+'<form id="sid-form" data-row="'+row.id+'" data-run="'+runNumber(row)+'" data-label="'+labelOnly+'"><div class="dbody"><p>'+esc(row.title)+' · '+esc(segmentLabel(activeSegment(row)))+'</p>'+
    (labelOnly?field('当前 SID','sid',row.sid||'',true):
    '<p class="exp-note">保存后，当前段的原始观测、DID 和结论将封存。请先录完旧 SID 的日报，再切换。切换当天两段的日报都仅作原始记录。</p>'+
    (row.sid?'':field('原 SID（可选）','original',''))+field('新 SID','sid','',true)+field('生效日期（北京时间）','start',reportToday(),true,'date')+field('切换原因（可选）','reason',''))+
    '<p role="alert" class="exp-error"></p></div><div class="actions"><button class="outline" type="button" '+(labelOnly?'data-return-demand="'+row.id+'"':'data-close')+'>取消</button><button class="primary" type="submit">'+(labelOnly?'保存标注':'封存并开始新段')+'</button></div></form>');
}
document.addEventListener('change',e=>{
  const id=e.target.dataset.segmentRow;
  if(id){viewingSegment={id:Number(id),number:Number(e.target.value)};renderExperiments();}
});
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-label-sid],[data-switch-sid],[data-export-segments],[data-return-demand]');
  if(!b)return;
  if(b.dataset.returnDemand){details(Number(b.dataset.returnDemand));return;}
  const row=rows.find(r=>r.id===Number(b.dataset.labelSid||b.dataset.switchSid||b.dataset.exportSegments));
  if(!row)return;
  if(b.dataset.exportSegments){
    const data={demandId:row.id,title:row.title,timezone:'Asia/Shanghai',segments:allSegments(row)};
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='AD-'+row.id+'-实验分段.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;
  }
  if(!row.archived)segmentForm(row,!!b.dataset.labelSid);
});
document.addEventListener('submit',async e=>{
  const f=e.target;if(f.id!=='sid-form')return;e.preventDefault();
  try{
    const records=rows;
    const row=records.find(r=>r.id===Number(f.dataset.row));
    if(!row||row.archived||runNumber(row)!==Number(f.dataset.run))throw new Error('流量组已变化，请重新打开设置。');
    const fd=new FormData(f),sid=String(fd.get('sid')||'').trim();
    if(!sid)throw new Error('请填写 SID。');
    let next;
    if(f.dataset.label==='true'){
      if(row.sid)throw new Error('当前段已有 SID，请重新打开。');
      const now=new Date().toISOString();next={...row,sid,updated:now,logs:[...row.logs,{at:now,text:'标注当前流量组 SID：'+sid}]};
    }else next=switchSegment(row,{sid,original:String(fd.get('original')||''),start:fd.get('start'),reason:String(fd.get('reason')||'')});
    if(!await save(records.map(r=>r.id===row.id?next:r)))return;
    const labelOnly=f.dataset.label==='true';
    if(!labelOnly)dialog.close();
    render();
    if(labelOnly)details(row.id);
    toast(labelOnly?'已标注当前流量组':'实验分组已调整，旧段已封存');
  }catch(error){f.querySelector('.exp-error').textContent=error.message;}
});
