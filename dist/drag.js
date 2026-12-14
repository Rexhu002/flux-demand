'use strict';

const timelineFields=Object.fromEntries(Object.entries(ganttStages).map(([kind,stage])=>[kind,stage.fields]));

function shiftDate(value, count) {
  const date = new Date(value + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function shiftTimeline(row, track, edge, days) {
  const [start, end] = timelineFields[track];
  const patch = {};
  if (edge !== 'end' && row[start]) patch[start] = shiftDate(row[start], days);
  if (edge !== 'start' && end && row[end]) patch[end] = shiftDate(row[end], days);
  if (edge === 'start' && patch[start] > row[end]) patch[start] = row[end];
  if (edge === 'end' && patch[end] < row[start]) patch[end] = row[start];
  return patch;
}

function reorderedColumn(records, row, state, beforeId) {
  const column = boardCards(records.filter(r => !!r.archived === !!row.archived), state);
  const ids = column.map(r => r.id).filter(id => id !== row.id);
  const index = ids.indexOf(beforeId);
  ids.splice(index < 0 ? ids.length : index, 0, row.id);
  if (row.state === state && ids.every((id, i) => id === column[i]?.id)) return null;
  return new Map(ids.map((id, i) => [id, i]));
}

let gesture = null;
let suppressClick = null;

function beginDrag(event) {
  if (gesture || !event.isPrimary || event.button !== 0) return;
  if(workspaceState?.access?.assignedProgress)return;
  const source = event.target.closest('.boardcard, .gbar, .backlog-card, .grank, .glegend-source');
  if (!source) return;
  const row = rows.find(r => r.id === Number(source.dataset.id||source.dataset.owner||source.dataset.rankRow));
  const legend=source.dataset.legendNode;
  if ((!legend&&!row)||row?.archived&&!source.matches('.boardcard'))return;
  const board = source.matches('.boardcard');
  const create=legend, reorder=source.matches('.grank');
  const backlog = source.matches('.backlog-card') || !!create;
  if((create||reorder)&&row?.archived)return;
  gesture = {
    pointer: event.pointerId, source, row, board, backlog, create, reorder, legend, active:false,
    startX:event.clientX, startY:event.clientY, x:event.clientX, y:event.clientY,
    scroll:backlog || reorder ? document.querySelector('.gscroll') : source.closest(board ? '.board' : '.gscroll'),
    edge:event.target.closest('[data-edge]')?.dataset.edge || 'move',
    track:source.dataset.track, month:ganttMonth
  };
  gesture.initialScroll = gesture.scroll.scrollLeft;
}

function startPreview(g) {
  g.active = true;
  g.source.setPointerCapture(g.pointer);
  g.source.classList.add('drag-source');
  g.hint = document.createElement('div');
  g.hint.className = 'drag-hint';
  g.hint.setAttribute('aria-hidden','true');
  document.body.append(g.hint);
  if (g.backlog) {
    g.ticks = [...g.scroll.querySelectorAll('.gticks > span')];
    if(g.legend){
      g.candidates=new Map(filtered().filter(row=>!row.archived).map(row=>[row.id,row]));
      const shown=new Set([...g.scroll.querySelectorAll('.gtask:not([hidden])')].map(el=>Number(el.dataset.rankTarget)));
      // Give unscheduled and off-month demands a dated drop target while the palette is held.
      g.extra=document.createElement('div');
      g.extra.innerHTML=[...g.candidates.values()].filter(row=>!shown.has(row.id)&&!hasGanttStage(row,g.legend)).sort((a,b)=>a.rank-b.rank)
        .map(row=>'<div class="grow gtask" data-rank-target="'+row.id+'"><b class="gtask-label">'+esc(row.title)+'</b>'+ganttPeople(row,false)+'<div class="gtrack"></div></div>').join('');
      g.scroll.querySelector('.gantt').append(g.extra);
    }else{
      g.lane=g.source.closest('.gtask')?.querySelector('.gtrack')||g.scroll.querySelector('.schedule-track');
      g.lane.classList.add('accepting-drop');
    }
  } else if (!g.board && !g.reorder) {
    g.grid = g.source.closest('.gtrack');
    g.originalColumn = g.source.style.gridColumn;
    const ticks=g.scroll.querySelectorAll('.gticks > [data-date]');
    g.days=ticks.length;g.first=ticks[0].dataset.date;
  }
  g.frame = requestAnimationFrame(autoScroll);
}

function clearDropTarget(g) {
  g.column?.classList.remove('drop-column');
  g.before?.classList.remove('drop-before');
  g.column = null;
  g.before = null;
}

function previewBoard(g) {
  const hit = document.elementFromPoint(g.x, g.y);
  const column = hit?.closest('.column');
  clearDropTarget(g);
  if (column && g.scroll.contains(column)) {
    g.column = column;
    column.classList.add('drop-column');
    g.before = [...column.querySelectorAll('.boardcard')].find(card => {
      if (card === g.source) return false;
      const rect = card.getBoundingClientRect();
      return g.y < rect.top + rect.height / 2;
    });
    g.before?.classList.add('drop-before');
  }
  return g.column ? g.row.title + ' · ' + g.column.dataset.column : '移回状态列以放置';
}

function previewTimeline(g) {
  const bounds = g.scroll.getBoundingClientRect();
  const grid = g.grid.getBoundingClientRect();
  const offset = g.x - g.startX + g.scroll.scrollLeft - g.initialScroll;
  const days = Math.round(offset / (grid.width / g.days));
  const schedule=ganttScheduleRow(g.row);
  g.patch = shiftTimeline(schedule, g.track, g.edge, days);
  const updated = {...schedule, ...g.patch};
  g.error = ganttPatchIssue(g.row,g.patch,g.track);
  g.inside = g.x >= grid.left+g.scroll.scrollLeft && g.x <= bounds.right && g.y >= bounds.top && g.y <= bounds.bottom;
  const [firstKey, lastKey] = timelineFields[g.track];
  const start = updated[firstKey] || updated[lastKey];
  const end = updated[lastKey] || start;
  const clip = value => Math.max(1,Math.min(g.days,ganttColumn(g.first,value)));
  g.source.style.gridColumn = clip(start) + ' / ' + (clip(end)+1);
  g.source.classList.toggle('drag-invalid', !!g.error || !g.inside);
  if (!g.inside) return '移回时间轴以放置';
  const endpoint=date=>date+'（'+chinaCalendarDay(date).label+'）';
  return g.error || (start === end ? endpoint(start) : endpoint(start)+' 至 '+endpoint(end));
}

const nodeLabels=Object.fromEntries(Object.entries(ganttStages).map(([kind,stage])=>[kind,stage.label]));
function ganttPatchIssue(row,patch,kind){
  if(kind!=='exp')return timelineIssue(row,patch);
  const dates={...ganttScheduleRow(row),...patch};
  return dates.expStart&&dates.expEnd&&dates.expEnd<dates.expStart?'计划结束日期不能早于开始日期':'';
}
function timelineIssue(row,patch){
  return validateWorkflow({...row,...patch},row.sidStart,patch);
}
async function reviewTimelineStart(row,patch){
  if(!patch.expStart||patch.expStart===row.expStart)return true;
  const action=await chooseExperimentStart(row.sidStart,patch.expStart,row.launchDate);
  if(action==='cancel')return false;
  patch.expStartMode=action==='follow'?'follow':'manual';
  if(action==='follow')patch.expStart=sidNextDay(row.sidStart);
  return true;
}
function newNodePatch(track,date){
  return Object.fromEntries(timelineFields[track].map(key=>[key,date]));
}
function previewOrder(g,hit=document.elementFromPoint(g.x,g.y)?.closest('[data-rank-target]')){
  g.target?.classList.remove('grank-before','grank-after');
  g.target=null;
  if(!hit||hit===g.source.closest('[data-rank-target]'))return '拖到目标需求的上方或下方';
  const target=rows.find(r=>r.id===Number(hit.dataset.rankTarget));
  if(!target||target.archived)return '请选择可调整顺序的需求';
  const rect=hit.getBoundingClientRect();
  g.after=hit.matches('.backlog-card') ? g.x>=rect.left+rect.width/2 : g.y>=rect.top+rect.height/2;
  g.target=hit;
  hit.classList.add(g.after?'grank-after':'grank-before');
  return '移到「'+target.title+'」'+(g.after?'之后':'之前');
}
function previewBacklog(g) {
  const hit = document.elementFromPoint(g.x, g.y);
  const axis = hit?.closest('.gticks, .schedule-track, .gtrack');
  const ticks = g.ticks;
  g.selectedTick?.classList.remove('drop-day');
  g.selectedTick = null;
  g.date = '';
  g.lane?.style.removeProperty('--drop-index');
  g.error='';
  if(!g.create){
    const target=hit?.closest('.backlog-card');
    if(target)return previewOrder(g,target);
    g.target?.classList.remove('grank-before','grank-after');
    g.target=null;
  }
  if(g.legend){
    g.lane?.classList.remove('accepting-drop');
    g.row=null;g.lane=null;
    if(!axis?.matches('.gtrack')||!g.scroll.contains(axis))return '拖到一条需求的日期格';
    const candidate=g.candidates.get(Number(axis.closest('.gtask')?.dataset.rankTarget));
    if(!candidate)return '请选择可编辑的需求';
    if(hasGanttStage(candidate,g.legend)){
      g.error='「'+candidate.title+'」已有'+nodeLabels[g.legend]+'排期，请拖动现有节点';
      return g.error;
    }
    g.row=candidate;g.lane=axis;axis.classList.add('accepting-drop');
  }
  const own=g.source.closest('.gtask');
  if (!axis || !g.scroll.contains(axis) || g.month!==ganttMonth ||
      (g.create&&!g.legend&&axis.matches('.gtrack')&&axis.closest('.gtask')!==own))
    return '拖到日期表头或本需求时间轴';

  const bounds = axis.getBoundingClientRect();
  const index = Math.floor((g.x-bounds.left)*ticks.length/bounds.width);
  if (!ticks[index]) return '拖到日期上以放置';
  g.date = ticks[index].dataset.date;
  g.selectedTick = ticks[index];
  g.selectedTick.classList.add('drop-day');
  g.lane.style.setProperty('--drop-index', index);
  const kind=g.create||'dev';
  g.patch=newNodePatch(kind,g.date);
  g.error=ganttPatchIssue(g.row,g.patch,kind);
  return g.error||(g.legend?g.row.title+' · ':'')+nodeLabels[kind]+' · '+g.date+' · '+chinaCalendarDay(g.date).label;
}

function preview(g) {
  g.hint.textContent = g.reorder ? previewOrder(g) : g.backlog ? previewBacklog(g) : g.board ? previewBoard(g) : previewTimeline(g);
  const rect = g.hint.getBoundingClientRect();
  const left = Math.max(4, Math.min(innerWidth-rect.width-4, g.x+12));
  const top = g.y+rect.height+22 < innerHeight ? g.y+16 : Math.max(4,g.y-rect.height-10);
  g.hint.style.transform = 'translate('+left+'px,'+top+'px)';
}

function autoScroll() {
  const g = gesture;
  if (!g?.active) return;
  if (g.backlog || g.reorder) {
    const vertical = g.y < 42 ? g.y-42 : Math.max(0,g.y-innerHeight+42);
    if (vertical) {
      const old = window.scrollY;
      window.scrollBy(0,Math.sign(vertical)*Math.ceil(Math.abs(vertical)/3));
      if (old!==window.scrollY) preview(g);
    }
  }
  const rect = g.scroll.getBoundingClientRect();
  if (g.y >= rect.top && g.y <= rect.bottom && g.x >= rect.left && g.x <= rect.right) {
    const margin = 36;
    const axis=g.scroll.querySelector('.gticks');
    const left=axis?axis.getBoundingClientRect().left+g.scroll.scrollLeft:rect.left;
    const edge = g.x < left+margin ? Math.max(-margin,g.x-left-margin) : Math.max(0,g.x-rect.right+margin);
    if (edge && g.x >= left && !g.reorder) {
      const old = g.scroll.scrollLeft;
      g.scroll.scrollLeft += Math.sign(edge)*Math.ceil(Math.abs(edge)/3);
      if (old !== g.scroll.scrollLeft) preview(g);
    }
  }
  g.frame = requestAnimationFrame(autoScroll);
}

function moveDrag(event) {
  const g = gesture;
  if (!g || g.pointer !== event.pointerId) return;
  g.x = event.clientX; g.y = event.clientY;
  if (!g.active) {
    if (Math.hypot(g.x-g.startX,g.y-g.startY)<5) return;
    startPreview(g);
  }
  event.preventDefault();
  preview(g);
}

// The user may have scrolled, changed months or switched views before choosing undo.
function redrawCurrentSchedule() {
  const left=document.querySelector('.gscroll')?.scrollLeft;
  render();
  const pane=document.querySelector('.gscroll');
  if(pane&&left!=null)pane.scrollLeft=left;
}

function scheduleUndo(row,kind,patch,updated,log){
  const company=companyId,afterKey=ganttPeriodKey({...row,...patch},kind);
  const original=Object.fromEntries(Object.keys(patch).map(k=>[k,row[k]]));
  return {label:'撤销',run:async()=>{
    const current=rows.find(r=>r.id===row.id);
    if(company!==companyId||!ganttEditAllowed(current)||current.updated!==updated||ganttPeriodKey(current,kind)!==afterKey){
      toast('需求已更新，请核对最新排期。');return;
    }
    const at=new Date().toISOString();
    const restored={...current,...original,updated:at,logs:[...(current.logs||[]),{at,text:'撤销排期调整 · '+log}]};
    if(!await save(rows.map(r=>r.id===row.id?restored:r))||company!==companyId)return;
    redrawCurrentSchedule();
    toast('已恢复原排期');
  }};
}

async function finishDrag(commit) {
  const g = gesture;
  gesture = null;
  if (!g?.active) return;
  suppressClick = {source:g.source, until:performance.now()+400};
  cancelAnimationFrame(g.frame);
  const column = g.column?.dataset.column;
  const beforeId = g.before ? Number(g.before.dataset.id) : null;
  clearDropTarget(g);
  g.hint.remove();
  g.source.classList.remove('drag-source','drag-invalid');
  g.target?.classList.remove('grank-before','grank-after');
  if (g.backlog) {
    g.selectedTick?.classList.remove('drop-day');
    g.lane?.classList.remove('accepting-drop');
    g.lane?.style.removeProperty('--drop-index');
    g.extra?.remove();
  } else if (!g.reorder && !g.board) g.source.style.gridColumn = g.originalColumn;
  if (g.source.hasPointerCapture(g.pointer)) g.source.releasePointerCapture(g.pointer);
  if (!commit) return;
  if(!g.row){if(g.error)toast(g.error);return;}
  // Compare against the stored version before applying the gesture to a record.
  const latest=rows;
  const row = latest.find(r => r.id === g.row.id);
  if (!row || JSON.stringify(row)!==JSON.stringify(g.row)) {
    rows=latest; render(); toast('需求已更新，请重新拖动'); return;
  }
  const company=companyId;
  let patch, ranks, log, message;
  if(g.reorder || (g.backlog && g.target)){
    if(!g.target)return;
    const target=latest.find(r=>r.id===Number(g.target.dataset.rankTarget));
    if(!target||target.archived)return;
    const position=target.rank+(g.after?1:0)-(row.rank<target.rank?1:0);
    if(position!==row.rank){
      const left=g.scroll.scrollLeft;
      await quickSave(row.id,'rank',position,row.rank);
      const scroll=document.querySelector('.gscroll');
      if(scroll)scroll.scrollLeft=left;
    }
    return;
  }
  if (g.backlog) {
    if (!g.date) return;
    if(g.error){toast(g.error);return;}
    patch=g.patch;
    log='拖拽创建'+nodeLabels[g.create||'dev']+'：'+g.date;
    message=log;
  } else if (g.board) {
    if (!column) return;
    ranks = reorderedColumn(latest,row,column,beforeId);
    if (!ranks) return;
    patch={state:column};
    log=row.state===column?'调整「'+column+'」列内顺序':'状态由「'+row.state+'」调整为「'+column+'」';
    message=row.state===column?'卡片顺序已保存':'状态已更新为'+column;
  } else {
    if (!g.inside || g.error) { if (g.error) toast(g.error); return; }
    patch=g.patch;
    const schedule=ganttScheduleRow(row);
    const changed=Object.keys(patch).filter(k=>schedule[k]!==patch[k]);
    if (!changed.length) return;
    log=changed.map(k=>(fieldLabels[k]||nodeLabels[g.track])+'由 '+schedule[k]+' 调整为 '+patch[k]).join('，');
    const dates=timelineFields[g.track].map(k=>patch[k]??schedule[k]).filter(Boolean);
    message=ganttStages[g.track].label+' · '+dates.join(' 至 ')+' 已保存';
  }
  if(!g.board&&(g.track==='exp'||g.create==='exp'))patch=ganttExperimentPatch(row,patch);
  const now=new Date().toISOString();
  const next=latest.map(r=>{
    let result=r.id===row.id ? {...r,...patch,updated:now,logs:[...r.logs,{at:now,text:log}]} : r;
    if (ranks?.has(r.id)) result={...result,boardState:column,boardRank:ranks.get(r.id)};
    return result;
  });
  if (await save(next) && company===companyId) {
    if (g.board) refreshDemandState(row.id);
    else redrawCurrentSchedule();
    toast(message,!g.board&&scheduleUndo(row,g.track||g.create||'dev',patch,now,log));
  }
}

document.addEventListener('pointerdown',beginDrag);
document.addEventListener('pointermove',moveDrag,{passive:false});
document.addEventListener('pointerup',event=>{
  if (gesture?.pointer!==event.pointerId) return;
  if (gesture.active) {
    gesture.x=event.clientX; gesture.y=event.clientY;
    preview(gesture);
  }
  finishDrag(true);
});
document.addEventListener('pointercancel',event=>{if (gesture?.pointer===event.pointerId) finishDrag(false)});
document.addEventListener('lostpointercapture',event=>{if (gesture?.active && gesture.pointer===event.pointerId && event.target===gesture.source) finishDrag(false)});
document.addEventListener('keydown',event=>{if(event.key==='Escape') finishDrag(false)});
document.addEventListener('click',event=>{
  if (suppressClick && performance.now()<suppressClick.until && suppressClick.source.contains(event.target)) {
    event.preventDefault(); event.stopImmediatePropagation();
  }
  suppressClick=null;
},true);
window.addEventListener('blur',()=>finishDrag(false));
window.addEventListener('storage',()=>finishDrag(false));

function showGanttPeriod(id,kind){
  const row=rows.find(item=>item.id===id);
  const body=dialog.querySelector('.request-detail');
  if(!body||!row||!Object.hasOwn(ganttStages,kind)||!hasGanttStage(row,kind))return;
  const {fields:[start,end],label}=ganttStages[kind];
  const schedule=ganttScheduleRow(row);
  body.insertAdjacentHTML('afterbegin','<section class="gantt-selected"><div><small>选中的排期</small><h3>'+esc(label)+'</h3><span>'+
    esc(end?pairDates(schedule[start],schedule[end]):schedule[start])+'</span></div></section>');
}

document.addEventListener('click',async event=>{
  const button=event.target.closest?.('button[data-clear-period]');
  if(!button||button.disabled||!button.closest('#results .gtrack'))return;
  const id=Number(button.dataset.demand),kind=button.dataset.clearPeriod,company=companyId;
  const row=rows.find(item=>item.id===id);
  if(!ganttEditAllowed(row)||!Object.hasOwn(ganttStages,kind)||!hasGanttStage(row,kind))return;
  if(button.dataset.periodKey!==ganttPeriodKey(row,kind)){toast('排期已更新，请核对最新日期。');return;}
  const {fields,label}=ganttStages[kind];
  if(kind==='exp'&&(row.expStart||row.expEnd)){
    const action=await chooseGanttExperimentAction(row);
    if(action==='edit'){editActualExperimentWindow(row);return;}
    if(action!=='clear'||rows.find(r=>r.id===id)!==row)return;
  }
  const schedule=ganttScheduleRow(row);
  const dates=Object.fromEntries(fields.map(field=>[field,schedule[field]||'']));
  const [start,end]=fields;
  const period=end?pairDates(schedule[start],schedule[end]):schedule[start];
  const changedAt=new Date().toISOString();
  const remaining=Object.keys(ganttStages).some(other=>other!==kind&&hasGanttStage(row,other));
  const empty=Object.fromEntries(fields.map(field=>[field,'']));
  const cleared={...row,...(kind==='exp'?ganttExperimentPatch(row,empty):empty),updated:changedAt,
    logs:[...(row.logs||[]),{at:changedAt,text:'删除甘特图排期：'+label+'（'+period+'）'}]};
  button.disabled=true;
  if(!await save(rows.map(item=>item.id===id?cleared:item))){button.disabled=false;return;}
  if(company!==companyId||view.nav!=='需求空间'||view.layout!=='gantt')return;
  redrawCurrentSchedule();
  document.querySelector('#results '+(remaining?'.gname':'.backlog-card')+'[data-id="'+id+'"]')?.focus({preventScroll:true});
  toast('已删除「'+label+'」排期'+(remaining?'':'，需求已回到未排期列表'),{label:'撤销',run:async()=>{
    const latest=rows.find(item=>item.id===id);
    if(company!==companyId||!ganttEditAllowed(latest)||latest.updated!==changedAt||ganttPeriodKey(latest,kind)!==ganttPeriodKey(cleared,kind)){
      toast('需求已更新，请核对最新排期。');return;
    }
    const now=new Date().toISOString();
    const restored={...latest,...(kind==='exp'?{ganttExperimentPlan:row.ganttExperimentPlan}:dates),updated:now,logs:[...(latest.logs||[]),{at:now,text:'撤销删除甘特图排期：'+label+'（'+period+'）'}]};
    if(!await save(rows.map(item=>item.id===id?restored:item)))return;
    if(company!==companyId)return;
    if(view.nav==='需求空间'&&view.layout==='gantt'){
      redrawCurrentSchedule();
      document.querySelector('#results .gbar[data-id="'+id+'"][data-track="'+kind+'"]')?.focus({preventScroll:true});
    }else render();
    toast('已恢复「'+label+'」排期');
  }});
});

let ganttEntry=null;
document.addEventListener('click',event=>{
  const button=event.target.closest('.grank,.glegend-source');
  if(!button)return;
  const row=rows.find(r=>r.id===Number(button.dataset.owner||button.dataset.rankRow));
  const legend=button.dataset.legendNode;
  if(!legend&&(!row||row.archived))return;
  const kind=legend||'rank';
  const candidates=legend?filtered().filter(r=>!r.archived&&!hasGanttStage(r,kind)):[row];
  if(!candidates.length){toast('当前筛选下没有可添加该节点的需求');return;}
  ganttEntry={row,kind,candidates,company:companyId};
  const picker=legend?'<label class="field">需求<select name="target" required><option value="">选择需求</option>'+
    candidates.map(r=>'<option value="'+r.id+'">AD-'+r.id+' · '+esc(r.title)+'</option>').join('')+'</select></label>':'';
  const inputs=kind==='rank'?rankField(row):picker+timelineFields[kind].map((key,i)=>{
    const label=(kind==='exp'?(i?'计划结束日期':'计划开始日期'):fieldLabels[key])||(timelineFields[kind].length===1?'节点日期':i?'结束日期':'开始日期');
    return '<label class="field">'+label+'<input required type="date" name="'+key+'"></label>';
  }).join('');
  const title=kind==='rank'?'调整需求顺序':'添加'+nodeLabels[kind];
  openDialog(dhead(title,row?.title||nodeLabels[kind])+'<form id="gantt-entry"><div class="dbody">'+inputs+
    '<p role="alert" class="exp-error"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary">保存</button></div></form>');
  const form=dialog.querySelector('#gantt-entry');
  for(const input of form.querySelectorAll('input'))input.required=true;

});
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id!=='gantt-entry')return;
  event.preventDefault();
  const {kind,candidates,company}=ganttEntry;
  const row=ganttEntry.row||candidates.find(r=>r.id===Number(form.elements.target.value));
  if(!row)return;
  const current=rows.find(r=>r.id===row.id);
  const error=form.querySelector('[role=alert]');
  if(company!==companyId||!ganttEditAllowed(current)||JSON.stringify(current)!==JSON.stringify(row)){error.textContent='需求已更新，请重新打开。';return;}
  const fd=new FormData(form);
  if(kind==='rank'){
    const position=Number(fd.get('rank'));
    await quickSave(row.id,'rank',position,row.rank);
    if(rows.find(r=>r.id===row.id)?.rank===position)dialog.close();
    return;
  }
  const patch=Object.fromEntries(timelineFields[kind].map(k=>[k,fd.get(k)]));
  const issue=ganttPatchIssue(row,patch,kind);
  if(issue){error.textContent=issue;return;}
  const now=new Date().toISOString();
  const changes=kind==='exp'?ganttExperimentPatch(row,patch):patch;
  const log='添加'+nodeLabels[kind]+'：'+timelineFields[kind].map(k=>patch[k]).join(' 至 ');
  const updated={...row,...changes,updated:now,logs:[...(row.logs||[]),{at:now,text:log}]};
  const submit=form.querySelector('[type=submit]');
  if(submit.disabled)return;
  submit.disabled=true;
  try{
    if(!await save(rows.map(r=>r.id===row.id?updated:r))||company!==companyId)return;
    if(form.isConnected)dialog.close();
    redrawCurrentSchedule();
    toast('日期已保存',scheduleUndo(row,kind,changes,now,log));
  }finally{submit.disabled=false;}
});

function experimentWindowPrompt(title,html,buttons){
  const modal=document.createElement('dialog');
  modal.className='date-rule-dialog';modal.setAttribute('aria-label',title);
  modal.innerHTML='<form method="dialog"><div class="dbody"><h2>'+esc(title)+'</h2>'+html+'</div><div class="actions">'+
    '<button class="outline" value="cancel" autofocus>返回</button>'+buttons+'</div></form>';
  document.body.append(modal);
  return new Promise(resolve=>{
    modal.addEventListener('close',()=>{const action=modal.returnValue;modal.remove();resolve(action||'cancel');},{once:true});
    modal.showModal();
  });
}
function chooseGanttExperimentAction(row){
  return experimentWindowPrompt('移除实验排期', '<p>'+esc(row.title)+'</p><p>实际观察期：'+esc(pairDates(row.expStart,row.expEnd))+'。仅移除计划排期会继续按原观察期取数。</p>',
    '<button class="outline" value="edit">调整实际观察期…</button><button class="outline remove-schedule" value="clear">仅移除计划排期</button>');
}
function ordinaryQueryWindow(row,yesterday){
  const first=[row.expStart,row.expStartMode!=='inherit'&&row.sidStart&&shiftDate(row.sidStart,1),row.launchDate&&shiftDate(row.launchDate,1)].filter(Boolean).sort().at(-1);
  const changed=Date.parse(row.updated)||Date.parse(row.created);
  const fallback=Number.isFinite(changed)?new Date(changed+8*3600000).toISOString().slice(0,10):yesterday;
  const closed=(row.archived||row.state==='已结束')&&(row.externalEnd||row.demandEnd||row.collected||row.expEnd||fallback);
  const last=[row.expEnd,closed,yesterday].filter(Boolean).sort()[0];
  return first&&first<=last?{first,last}:null;
}
function experimentWindowImpact(before,after,yesterday){
  const prior=ordinaryQueryWindow(before,yesterday),next=ordinaryQueryWindow(after,yesterday);
  const label=w=>w?w.first+' 至 '+w.last:'暂无完整日';
  const extra=[];
  if(next){
    if(!prior||next.last<prior.first||next.first>prior.last)extra.push(label(next));
    else{
      if(next.first<prior.first)extra.push(label({first:next.first,last:shiftDate(prior.first,-1)}));
      if(next.last>prior.last)extra.push(label({first:shiftDate(prior.last,1),last:next.last}));
    }
  }
  return '原普通分析范围：'+label(prior)+'。调整后：'+label(next)+'。'+(extra.length?'新增可补查日期：'+extra.join('、')+'。':'当前没有新增可补查日期。')+
    (!after.expEnd&&!after.archived&&after.state!=='已结束'?'未设结束日，后续随完整自然日向前更新。':'');
}
async function confirmObservationChange(before,after){
  if(before.expStart===after.expStart&&before.expEnd===after.expEnd&&(before.expStartMode==='inherit')===(after.expStartMode==='inherit'))return true;
  if(!(before.experimentArms?.length>=2)||ganttSegment(before)!==ganttSegment(after)||before.visibility==='private')return true;
  const text=after.expStartMode==='inherit'?carryExplanation(after):experimentWindowImpact(before,after,revDay(reportToday(),-1));
  return 'apply'===await experimentWindowPrompt('确认实际观察期', '<p>'+esc(before.title)+'</p><p>'+esc(text)+'</p><p>已启用的外部源会按新配置重新取数。</p>',
    '<button class="primary" value="apply">确认调整观察期</button>');
}
function editActualExperimentWindow(row){
  if(rows.find(r=>r.id===row.id)!==row)return;
  openDialog(dhead('调整实际观察期',row.title)+'<form id="actual-experiment-window"><div class="dbody">'+
    '<label class="field">实际观察开始<input type="date" name="expStart" value="'+esc(row.expStart||'')+'"></label>'+
    '<label class="field">实际观察结束<input type="date" name="expEnd" value="'+esc(row.expEnd||'')+'"></label>'+
    '<p data-impact></p><p>保存后，已启用的外部源将按新配置取数。</p><p role="alert"></p></div><div class="actions"><button type="button" data-close class="outline">取消</button><button class="primary">保存观察期</button></div></form>');
  const form=dialog.querySelector('#actual-experiment-window');
  const read=()=>({expStart:form.elements.expStart.value,expEnd:form.elements.expEnd.value});
  form.oninput=()=>{form.querySelector('[data-impact]').textContent=experimentWindowImpact(row,{...row,...read()},revDay(reportToday(),-1));};form.oninput();
  form.onsubmit=async event=>{
    event.preventDefault();
    const button=form.querySelector('.primary');if(button.disabled)return;button.disabled=true;
    try{
      const unchanged=()=>rows.find(r=>r.id===row.id)===row;
      if(!unchanged())throw Error('需求已更新，请重新打开。');
      const dates=read(),reviewedStart=dates.expStart;
      if(!await reviewTimelineStart(row,dates))return;
      form.elements.expStart.value=dates.expStart;form.oninput();
      if(!unchanged())throw Error('需求已更新，请重新打开。');
      const issue=timelineIssue(row,dates);if(issue)throw Error(issue);
      if((row.expStart||'')===dates.expStart&&(row.expEnd||'')===dates.expEnd){dialog.close();return;}
      const now=new Date().toISOString();
      const next={...row,...ganttExperimentPatch(row,{}),...dates,updated:now,logs:[...(row.logs||[]),{at:now,text:'调整实际观察期：'+pairDates(dates.expStart,dates.expEnd)}]};
      if(await save(rows.map(r=>r.id===row.id?next:r),{reviewedWindow:reviewedStart===dates.expStart?next:null})){dialog.close();render();toast('实际观察期已更新');}
    }catch(e){form.querySelector('[role=alert]').textContent=e.message;}finally{button.disabled=false;}
  };
}
