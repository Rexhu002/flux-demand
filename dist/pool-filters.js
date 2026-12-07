'use strict';

function anySelected(selected,values){return !selected.length||selected.some(value=>values.includes(value));}
const poolFilterFields={statusfilter:'status',prfilter:'pr',ownerfilter:'owner',devfilter:'engineer',expfilter:'experiment'};
let demandPreferenceKey='';
function restoreDemandPreferences(owner){
  const key=owner?'flowdesk/demand-view/v1/'+JSON.stringify([companyId,demoMode,owner]):'';
  if(demandPreferenceKey&&key!==demandPreferenceKey){
    Object.assign(view,defaultDemandView());ganttMonth=reportToday().slice(0,7);
  }
  demandPreferenceKey=key;
  if(!key)return;
  try{
    const saved=JSON.parse(localStorage.getItem(demandPreferenceKey));
    if(!saved||typeof saved!=='object')return;
    for(const field of Object.values(poolFilterFields)){
      if(Array.isArray(saved[field]))view[field]=[...new Set(saved[field].filter(v=>typeof v==='string'&&v))];
    }
    if(typeof saved.q==='string')view.q=saved.q;
    if(['list','board','gantt'].includes(saved.layout))view.layout=saved.layout;
    if(['rank','updated'].includes(saved.order))view.order=saved.order;
    if(Number.isSafeInteger(saved.page)&&saved.page>0)view.page=saved.page;
    if(/^\d{4}-(0[1-9]|1[0-2])$/.test(saved.month))ganttMonth=saved.month;
  }catch{} // Browser storage can be unavailable in a restricted browsing session.
}
function saveDemandPreferences(){
  if(!demandPreferenceKey||view.nav!=='需求空间')return;
  const saved={q:view.q,layout:view.layout,page:view.page,order:view.order,month:ganttMonth===reportToday().slice(0,7)?undefined:ganttMonth};
  for(const field of Object.values(poolFilterFields))saved[field]=view[field];
  try{localStorage.setItem(demandPreferenceKey,JSON.stringify(saved));}catch{}
}
function pickerCaption(label,selected){
  return esc(label)+'<b>'+(selected.length||'')+'</b>'+icon('down');
}
function multiPicker(id,label,options,selected){
  const choices=options.map(option=>{
    const [value,text]=Array.isArray(option)?option:[option,option];
    return '<label><input type="checkbox" data-pick-option value="'+esc(value)+'" '+(selected.includes(value)?'checked':'')+'><span>'+esc(text)+'</span></label>';
  }).join('');
  return '<button type="button" class="pick-trigger" id="'+id+'" popovertarget="'+id+'-options" data-pick-label="'+esc(label)+'">'+pickerCaption(label,selected)+'</button>'+
    '<div popover="auto" class="pick-options" data-pick="'+id+'" id="'+id+'-options" role="group" aria-label="'+esc(label)+'筛选">'+
    '<div class="pick-head"><strong>'+esc(label)+'</strong><button type="button" data-pick-clear '+(!selected.length?'disabled':'')+'>清空</button></div>'+
    (choices||'<p>暂无可选项</p>')+'</div>';
}
function positionPicker(menu){
  const anchor=document.getElementById(menu.dataset.pick);
  if(!anchor)return;
  const rect=anchor.getBoundingClientRect(),gap=6;
  const width=Math.min(250,window.innerWidth-16);
  const below=window.innerHeight-rect.bottom-gap-8,above=rect.top-gap-8,up=below<180&&above>below;
  Object.assign(menu.style,{width:width+'px',left:Math.max(8,Math.min(rect.left,window.innerWidth-width-8))+'px',
    top:up?'auto':(rect.bottom+gap)+'px',bottom:up?(window.innerHeight-rect.top+gap)+'px':'auto',maxHeight:Math.min(320,Math.max(60,up?above:below))+'px'});
}
document.addEventListener('beforetoggle',event=>{
  if(event.newState==='open'&&event.target.dataset?.pick)positionPicker(event.target);
},true);
function moveOpenPicker(event){
  const menu=document.querySelector('.pick-options:popover-open');
  if(menu&&event.target!==menu&&!menu.contains(event.target instanceof Node?event.target:null))positionPicker(menu);
}
window.addEventListener('resize',moveOpenPicker);
document.addEventListener('scroll',moveOpenPicker,true);
function changePicker(menu,clear){
  const id=menu.dataset.pick,field=poolFilterFields[id];
  const inputs=[...menu.querySelectorAll('[data-pick-option]')];
  if(clear)for(const input of inputs)input.checked=false;
  const selected=inputs.filter(input=>input.checked).map(input=>input.value);
  if(field){
    view[field]=selected;view.page=1;draw();
  }else{
    feedbackFilter[id==='feedback-status'?'status':'owner']=selected;drawFeedbackResults();
  }
  const trigger=document.getElementById(id);
  trigger.innerHTML=pickerCaption(trigger.dataset.pickLabel,selected);
  const reset=menu.querySelector('[data-pick-clear]');
  if(clear)(inputs[0]||trigger).focus({preventScroll:true});
  reset.disabled=!selected.length;
}
document.addEventListener('change',e=>{
  if(e.target.hasAttribute?.('data-pick-option'))changePicker(e.target.closest('[data-pick]'),false);
});
document.addEventListener('click',e=>{
  const reset=e.target.closest('[data-pick-clear]');
  if(reset)changePicker(reset.closest('[data-pick]'),true);
});
