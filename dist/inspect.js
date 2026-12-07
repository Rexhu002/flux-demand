'use strict';

function chartInspectionBands(items, left, right, top, bottom) {
  return items.map((item,i)=>{
    const start=i===0?left:(items[i-1].x+item.x)/2;
    const end=i===items.length-1?right:(item.x+items[i+1].x)/2;
    const label=esc(item.text);
    return '<g class="inspect-day" tabindex="0" role="group" aria-label="'+label+'" data-inspect="'+label+'">'+
      '<rect x="'+start+'" y="'+top+'" width="'+(end-start)+'" height="'+(bottom-top)+'"/>'+
      '<path d="M'+item.x+' '+top+'V'+bottom+'"/></g>';
  }).join('');
}

function requestInspection(id) {
  const row=rows.find(r=>r.id===id);
  if(!row)return '';
  return [row.title,'AD-'+id+' · '+row.state,'负责人　'+demandOwnerText(row),'优先级　'+row.priority+(row.archived?'':' · 全池 #'+row.rank),
    '研发　'+((row.engineers||[]).join('、')||'待圈选'),'排期　'+pairDates(row.planStart,row.planEnd)].join('\n');
}

let inspected=null;
let inspector=null;
let removalObserver=null;
function hideInspection() {
  if(!inspector)return;
  removalObserver?.disconnect();
  inspected?.removeAttribute('aria-describedby');
  inspector.remove();
  inspected=null;inspector=null;
}
function inspectTarget(event) {
  return event.target.closest?.('.boardcard,[data-inspect]');
}
function showInspection(anchor,x,y) {
  if(anchor!==inspected){
    hideInspection();
    const message=anchor.dataset.inspect??requestInspection(Number(anchor.dataset.id));
    if(!message)return;
    inspector=document.createElement('div');
    inspector.id='data-inspector';inspector.setAttribute('role','tooltip');
    inspector.textContent=message;
    (anchor.closest('dialog')||document.body).append(inspector);
    inspected=anchor;
    anchor.setAttribute('aria-describedby',inspector.id);
    removalObserver??=new MutationObserver(()=>{if(!inspected?.isConnected)hideInspection()});
    removalObserver.observe(document.body,{subtree:true,childList:true});
  }
  const box=inspector.getBoundingClientRect();
  const left=Math.max(5,Math.min(x+14,innerWidth-box.width-5));
  const top=y+16+box.height<innerHeight?y+16:Math.max(5,y-box.height-10);
  inspector.style.transform='translate('+left+'px,'+top+'px)';
}

document.addEventListener('pointermove',event=>{
  const anchor=inspectTarget(event);
  if(!anchor || event.buttons || event.pointerType==='touch'){hideInspection();return}
  showInspection(anchor,event.clientX,event.clientY);
});
document.addEventListener('pointerout',event=>{
  if(inspected && !inspected.contains(event.relatedTarget))hideInspection();
});
document.addEventListener('focusin',event=>{
  const anchor=inspectTarget(event);
  if(!anchor || !anchor.matches(':focus-visible'))return;
  const box=anchor.getBoundingClientRect();
  showInspection(anchor,box.left+box.width/2,box.bottom);
});
document.addEventListener('focusout',hideInspection);
document.addEventListener('pointerdown',hideInspection,true);
document.addEventListener('scroll',hideInspection,true);
document.addEventListener('keydown',event=>{if(event.key==='Escape')hideInspection()});
window.addEventListener('blur',hideInspection);
