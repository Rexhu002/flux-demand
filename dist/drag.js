'use strict';

const timelineFields = {
  dev: ['planStart', 'planEnd'],
  exp: ['expStart', 'expEnd'],
  rec: ['collected']
};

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
  const source = event.target.closest('.boardcard, .gbar, .backlog-card');
  if (!source) return;
  const row = rows.find(r => r.id === Number(source.dataset.id));
  if (!row) return;
  const board = source.matches('.boardcard');
  const backlog = source.matches('.backlog-card');
  gesture = {
    pointer: event.pointerId, source, row, board, backlog, active:false,
    startX:event.clientX, startY:event.clientY, x:event.clientX, y:event.clientY,
    scroll:backlog ? document.querySelector('.gscroll') : source.closest(board ? '.board' : '.gscroll'),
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
    g.lane = g.scroll.querySelector('.schedule-track');
    g.lane.classList.add('accepting-drop');
  } else if (!g.board) {
    g.grid = g.source.closest('.gtrack');
    g.originalColumn = g.source.style.gridColumn;
    g.monthDays = new Date(Number(g.month.slice(0,4)), Number(g.month.slice(5)), 0).getDate();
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
  clearDropTarget(g);
  const hit = document.elementFromPoint(g.x, g.y);
  const column = hit?.closest('.column');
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
  const days = Math.round(offset / (grid.width / g.monthDays));
  g.patch = shiftTimeline(g.row, g.track, g.edge, days);
  const updated = {...g.row, ...g.patch};
  g.error = validateWorkflow(updated);
  g.inside = g.x >= bounds.left && g.x <= bounds.right && g.y >= bounds.top && g.y <= bounds.bottom;
  const [firstKey, lastKey] = timelineFields[g.track];
  const start = updated[firstKey] || updated[lastKey];
  const end = updated[lastKey] || start;
  const clip = value => value.slice(0,7)<g.month ? 1 : value.slice(0,7)>g.month ? g.monthDays : Number(value.slice(-2));
  g.source.style.gridColumn = clip(start) + ' / ' + (clip(end)+1);
  g.source.classList.toggle('drag-invalid', !!g.error || !g.inside);
  if (!g.inside) return '移回时间轴以放置';
  const endpoint=date=>date+'（'+chinaCalendarDay(date).label+'）';
  return g.error || (start === end ? endpoint(start) : endpoint(start)+' 至 '+endpoint(end));
}

function previewBacklog(g) {
  const hit = document.elementFromPoint(g.x, g.y);
  const axis = hit?.closest('.gticks, .schedule-track, .gtrack');
  const ticks = g.ticks;
  g.selectedTick?.classList.remove('drop-day');
  g.selectedTick = null;
  g.date = '';
  g.lane.style.removeProperty('--drop-index');
  if (!axis || !g.scroll.contains(axis) || g.month!==ganttMonth) return '拖到时间轴上选择研发日期';
  const bounds = axis.getBoundingClientRect();
  const index = Math.floor((g.x-bounds.left)*ticks.length/bounds.width);
  if (!ticks[index]) return '拖到日期上以放置';
  g.date = g.month+'-'+String(index+1).padStart(2,'0');
  g.selectedTick = ticks[index];
  g.selectedTick.classList.add('drop-day');
  g.lane.style.setProperty('--drop-index', index);
  return '研发排期 · '+g.date+' · '+chinaCalendarDay(g.date).label;
}

function preview(g) {
  g.hint.textContent = g.backlog ? previewBacklog(g) : g.board ? previewBoard(g) : previewTimeline(g);
  const rect = g.hint.getBoundingClientRect();
  const left = Math.max(4, Math.min(innerWidth-rect.width-4, g.x+12));
  const top = g.y+rect.height+22 < innerHeight ? g.y+16 : Math.max(4,g.y-rect.height-10);
  g.hint.style.transform = 'translate('+left+'px,'+top+'px)';
}

function autoScroll() {
  const g = gesture;
  if (!g?.active) return;
  if (g.backlog) {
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
    const edge = g.x < rect.left+margin ? g.x-rect.left-margin : Math.max(0,g.x-rect.right+margin);
    if (edge) {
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

function finishDrag(commit) {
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
  if (g.backlog) {
    g.selectedTick?.classList.remove('drop-day');
    g.lane.classList.remove('accepting-drop');
    g.lane.style.removeProperty('--drop-index');
  } else if (!g.board) g.source.style.gridColumn = g.originalColumn;
  if (g.source.hasPointerCapture(g.pointer)) g.source.releasePointerCapture(g.pointer);
  if (!commit) return;
  // Compare against the stored version before applying the gesture to a record.
  const stored = localStorage.getItem(key);
  if (!stored) return;
  const latest = readDemands(stored);
  const row = latest.find(r => r.id === g.row.id);
  if (!row || JSON.stringify(row)!==JSON.stringify(g.row)) {
    rows=latest; render(); toast('需求已更新，请重新拖动'); return;
  }
  let patch, ranks, log, message;
  if (g.backlog) {
    if (!g.date) return;
    patch={planStart:g.date,planEnd:g.date};
    log='拖拽创建研发排期：'+g.date;
    message='已安排研发：'+g.date;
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
    const changed=Object.keys(patch).filter(k=>row[k]!==patch[k]);
    if (!changed.length) return;
    log=changed.map(k=>fieldLabels[k]+'由 '+row[k]+' 调整为 '+patch[k]).join('，');
    message='日期已保存';
  }
  const now=new Date().toISOString();
  const next=latest.map(r=>{
    let result=r.id===row.id ? {...r,...patch,updated:now,logs:[...r.logs,{at:now,text:log}]} : r;
    if (ranks?.has(r.id)) result={...result,boardState:column,boardRank:ranks.get(r.id)};
    return result;
  });
  const concurrent=g.board && stored!==JSON.stringify(rows);
  const scrollLeft=g.scroll.scrollLeft;
  if (save(next)) {
    if (g.board && !concurrent) refreshDemandState(row.id);
    else render();
    const scroll=document.querySelector(g.board?'.board':'.gscroll');
    if (scroll) scroll.scrollLeft=scrollLeft;
    toast(message);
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
