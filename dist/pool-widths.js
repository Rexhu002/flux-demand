'use strict';

const poolColumns = [
  {field:'title', label:'需求名称', min:166},
  {field:'state', label:'状态', min:80},
  {field:'priority', label:'优先级', min:90},
  {field:'rank', label:'绝对优先级', min:100},
  {field:'owner', label:'负责人', min:86},
  {field:'engineers', label:'研发', min:96},
  {field:'prdUrl', label:'需求文档', min:88},
  {field:'placements', label:'流量版位', min:100},
  {field:'updated', label:'更新时间', min:92},
  {field:'experiment', label:'实验数据', min:116},
  {field:'actions', label:'操作', min:156}
];
const maxPoolWidth=4096;
const widthKey=field=>'flowdesk-pool-width-v1-'+field;
const poolWidths=new Map();

function readPoolWidth(column, raw) {
  const width=Number(raw);
  if (Number.isInteger(width) && width>=column.min && width<=maxPoolWidth) poolWidths.set(column.field,width);
  else poolWidths.delete(column.field);
}

for (const column of poolColumns) {
  try { readPoolWidth(column,localStorage.getItem(widthKey(column.field))); } catch { /* Use default widths. */ }
}

function applyPoolWidth(handle, width) {
  const field=handle.dataset.resizeColumn, table=handle.closest('table');
  if (width===undefined) table.style.removeProperty('--width-'+field);
  else table.style.setProperty('--width-'+field,width+'px');
  handle.setAttribute('aria-valuenow',Math.round(handle.parentElement.getBoundingClientRect().width));
}

function commitPoolWidth(handle, width) {
  const field=handle.dataset.resizeColumn;
  if (width===undefined) poolWidths.delete(field);
  else poolWidths.set(field,width);
  applyPoolWidth(handle,width);
  if(typeof demandPreferenceKey!=='undefined'&&demandPreferenceKey){saveDemandPreferences();drawNamedViews();return;}
  try {
    if (width===undefined) localStorage.removeItem(widthKey(field));
    else localStorage.setItem(widthKey(field),String(width));
  } catch { toast('列宽已调整，仅在本次使用中生效'); }
}

function poolResizeHandle(column) {
  const hint='拖动调整'+column.label+'列宽，双击恢复默认。键盘可用左右方向键调整，Home 恢复默认。';
  return '<span class="column-resizer" data-resize-column="'+column.field+'" role="separator" tabindex="0" '+
    'aria-label="调整'+column.label+'列宽" aria-orientation="vertical" aria-valuemin="'+column.min+
    '" aria-valuemax="'+maxPoolWidth+'" title="'+hint+'"></span>';
}

function boundedPoolWidth(handle, width) {
  return Math.max(Number(handle.getAttribute('aria-valuemin')),Math.min(maxPoolWidth,Math.round(width)));
}

document.addEventListener('pointerdown',event=>{
  const handle=event.target.closest('.column-resizer');
  if (!handle || event.button!==0 || !event.isPrimary) return;
  event.preventDefault();
  handle.focus({preventScroll:true});
  const pointer=event.pointerId, startX=event.clientX;
  const startWidth=handle.parentElement.getBoundingClientRect().width;
  const previous=poolWidths.get(handle.dataset.resizeColumn);
  let next=previous;
  handle.setPointerCapture(pointer);
  handle.classList.add('resizing');
  function move(e) {
    if (e.pointerId!==pointer) return;
    next=e.clientX===startX?previous:boundedPoolWidth(handle,startWidth+e.clientX-startX);
    applyPoolWidth(handle,next);
  }
  function end(e) {
    if (e.pointerId!==pointer) return;
    handle.removeEventListener('pointermove',move);
    for (const type of ['pointerup','pointercancel','lostpointercapture']) handle.removeEventListener(type,end);
    handle.classList.remove('resizing');
    if (e.type==='pointerup') {
      move(e);
      if (next!==previous) commitPoolWidth(handle,next);
    } else applyPoolWidth(handle,previous);
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
  }
  handle.addEventListener('pointermove',move);
  for (const type of ['pointerup','pointercancel','lostpointercapture']) handle.addEventListener(type,end);
});

document.addEventListener('focusin',event=>{
  const handle=event.target.closest?.('.column-resizer');
  if (handle) handle.setAttribute('aria-valuenow',Math.round(handle.parentElement.getBoundingClientRect().width));
});
document.addEventListener('keydown',event=>{
  const handle=event.target.closest?.('.column-resizer');
  if (!handle || !['ArrowLeft','ArrowRight','Home'].includes(event.key)) return;
  event.preventDefault();
  const width=handle.parentElement.getBoundingClientRect().width;
  const delta=(event.key==='ArrowLeft'?-1:1)*(event.shiftKey?32:8);
  commitPoolWidth(handle,event.key==='Home'?undefined:boundedPoolWidth(handle,width+delta));
});
document.addEventListener('dblclick',event=>{
  const handle=event.target.closest('.column-resizer');
  if (handle) commitPoolWidth(handle,undefined);
});
window.addEventListener('storage',event=>{
  const column=poolColumns.find(c=>widthKey(c.field)===event.key);
  if (!column) return;
  readPoolWidth(column,event.newValue);
  const handle=document.querySelector('[data-resize-column="'+column.field+'"]');
  if (handle) applyPoolWidth(handle,poolWidths.get(column.field));
});
