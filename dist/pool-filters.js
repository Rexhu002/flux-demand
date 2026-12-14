'use strict';

function anySelected(selected,values){return !selected.length||selected.some(value=>values.includes(value));}
const poolFilterFields={statusfilter:'status',prfilter:'pr',ownerfilter:'owner',devfilter:'engineer',expfilter:'experiment'};
let demandPreferenceKey='';
function restoreDemandPreferences(owner){
  const key=owner?'flowdesk/demand-view/v1/'+JSON.stringify([companyId,demoMode,owner]):'';
  if(demandPreferenceKey&&key!==demandPreferenceKey){
    Object.assign(view,defaultDemandView());ganttMonth=reportToday().slice(0,7);
    poolWidths.clear();mobileFullTable=false;
  }
  demandPreferenceKey=key;
  if(!key)return;
  try{
    const saved=JSON.parse(localStorage.getItem(demandPreferenceKey));
    if(!saved||typeof saved!=='object')return;
    restoreViewFields(saved);
  }catch{} // The browser can refuse storage.
}
function restoreViewFields(saved){
  if(saved.widths&&typeof saved.widths==='object'){
    for(const column of poolColumns)readPoolWidth(column,saved.widths[column.field]);
  }
  if(typeof saved.full==='boolean')mobileFullTable=saved.full;
  for(const field of Object.values(poolFilterFields)){
    if(Array.isArray(saved[field]))view[field]=[...new Set(saved[field].filter(v=>typeof v==='string'&&v))];
  }
  if(typeof saved.q==='string')view.q=saved.q;
  if(['list','board','gantt'].includes(saved.layout))view.layout=saved.layout;
  if(['rank','updated'].includes(saved.order))view.order=saved.order;
  if(Number.isSafeInteger(saved.page)&&saved.page>0)view.page=saved.page;
  if(/^\d{4}-(0[1-9]|1[0-2])$/.test(saved.month))ganttMonth=saved.month;
}
function saveDemandPreferences(){
  if(!demandPreferenceKey||view.nav!=='需求空间')return;
  const saved={...demandViewSnapshot(),page:view.page};
  try{localStorage.setItem(demandPreferenceKey,JSON.stringify(saved));}catch{}
}
function pickerCaption(label,selected){
  return esc(label)+'<b>'+(selected.length||'')+'</b>'+icon('down');
}
function multiPicker(id,label,options,selected){
  const choices=options.map(option=>{
    const [value,text]=Array.isArray(option)?option:[option,option];
    const name=id==='statusfilter'?pill(value,states,stateColors):'<span>'+esc(text)+'</span>';
    return '<label><input type="checkbox" data-pick-option value="'+esc(value)+'" '+(selected.includes(value)?'checked':'')+'>'+name+'</label>';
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
  const width=Math.min(menu.id==='personal-view-menu'?320:250,window.innerWidth-16);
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

// A named view stores presentation choices under the current account, never demand records.
function demandViewSnapshot(){
  const snapshot={q:view.q,layout:view.layout,order:view.order,month:ganttMonth===reportToday().slice(0,7)?'':ganttMonth,
    widths:Object.fromEntries(poolWidths),full:mobileFullTable};
  for(const field of Object.values(poolFilterFields))snapshot[field]=[...view[field]];
  return snapshot;
}
function applyNamedView(snapshot){
  Object.assign(view,defaultDemandView());
  ganttMonth=reportToday().slice(0,7);
  restoreViewFields(snapshot);
  view.page=1;
}
function namedViews(){
  if(!demandPreferenceKey)return [];
  try{
    const list=JSON.parse(localStorage.getItem(demandPreferenceKey+'/saved'));
    return Array.isArray(list)?list.filter(x=>typeof x?.name==='string'&&x.settings&&typeof x.settings==='object'):[];
  }catch{return [];}
}
function storeNamedViews(list){
  if(!demandPreferenceKey)return false;
  try{localStorage.setItem(demandPreferenceKey+'/saved',JSON.stringify(list));return true;}
  catch{toast('浏览器未能保存视图，请检查本地存储。');return false;}
}
function drawNamedViews(){
  const button=document.getElementById('personal-views'),menu=document.getElementById('personal-view-menu');
  if(!button||!menu)return;
  button.hidden=!demandPreferenceKey||view.nav!=='需求空间';
  if(button.hidden){menu.innerHTML='';return;}
  const list=namedViews(),snapshot=JSON.stringify(demandViewSnapshot());
  const current=list.find(entry=>JSON.stringify(entry.settings)===snapshot);
  button.innerHTML='<span>'+esc(current?.name||'我的视图')+'</span>'+icon('down');
  button.title=current?.name||'保存或切换我的视图';
  menu.innerHTML='<strong>我的视图</strong><p>在此浏览器保存筛选、排序、视图和列宽。</p>'+
    list.map(({name,settings},i)=>'<div class="named-view"><button type="button" data-use-view="'+i+'" aria-pressed="'+(name===current?.name)+'"><b>'+esc(name)+'</b><small>'+({list:'列表',board:'看板',gantt:'甘特图'}[settings.layout]||'列表')+'</small></button>'+
      '<button type="button" data-drop-view="'+i+'" aria-label="删除视图 '+esc(name)+'" title="删除视图">'+icon('close')+'</button></div>').join('')+
    '<form id="save-personal-view"><input name="viewName" maxlength="30" required placeholder="为当前视图命名" aria-label="视图名称"><button class="outline" type="submit">保存</button></form>';
}
document.addEventListener('submit',e=>{
  if(e.target.id!=='save-personal-view')return;
  e.preventDefault();
  const field=e.target.elements.viewName,name=field.value.trim(),list=namedViews();
  if(!name){field.focus();return;}
  const index=list.findIndex(x=>x.name===name);
  if(index>=0&&!confirm('更新视图「'+name+'」的筛选和布局？'))return;
  list[index<0?list.length:index]={name,settings:demandViewSnapshot()};
  if(!storeNamedViews(list))return;
  document.getElementById('personal-view-menu').hidePopover();
  drawNamedViews();toast('视图已保存');
});
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-use-view],[data-drop-view]');
  if(!button||view.nav!=='需求空间')return;
  const list=namedViews(),index=Number(button.dataset.useView??button.dataset.dropView),entry=list[index];
  if(!entry)return;
  if(button.dataset.dropView!=null){
    if(!confirm('删除视图「'+entry.name+'」？需求和当前筛选会保留。'))return;
    list.splice(index,1);
    if(storeNamedViews(list))drawNamedViews();
  }else{
    document.getElementById('personal-view-menu').hidePopover();
    applyNamedView(entry.settings);render();
    document.getElementById('personal-views').focus({preventScroll:true});
  }
});

// Match only the visible row projection. Do not index unreturned fields or fetch report detail.
function demandMatch(row,query){
  const has=value=>typeof value==='string'&&value.toLocaleLowerCase().includes(query);
  if(!query||has(row.title)||has('AD-'+row.id)||has(demandOwnerText(row)))return {label:''};
  const engineer=(row.engineers||[]).find(id=>has(assignmentDisplay(id)));
  if(engineer)return {label:'研发 · '+assignmentDisplay(engineer)};
  const stages=[row,...(row.segmentHistory||[]).slice().reverse()];
  for(const stage of stages){
    const prefix=stage===row?'':'第 '+stage.number+' 段 · ';
    const fields=[['SID',[stage.sid,...(stage.experimentArms||[]).map(a=>a.sid)]],['实验编号',[stage.experimentId]],
      ['版位',[...(stage.placements||[]),...(stage.trackingPlacements||[])]],['实验结论',[stage.conclusion]]];
    for(const group of stage.metricGroups||[]){
      fields[0][1].push(group.sid,group.controlSid);
      fields[2][1].push(group.placement);fields[3][1].push(group.note);
    }
    for(const [label,values] of fields){
      const value=values.find(has);
      if(value){
        const start=Math.max(0,value.toLocaleLowerCase().indexOf(query)-8);
        return {segment:stage===row?runNumber(row):stage.number,label:prefix+label+' · '+(start?'…':'')+value.slice(start,start+52)+(value.length>start+52?'…':'')};
      }
    }
  }
  return null;
}
