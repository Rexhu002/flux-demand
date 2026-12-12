// Run before first paint. These are device preferences, not company policy.
(()=>{
  'use strict';
  const key='flowdesk.appearance.v1';
  const styles=[
    ['classic','流策绿','经典 · 默认'],
    ['bay','海湾蓝','深蓝 · 清晰'],
    ['iris','雾藤紫','浅色 · 柔和'],
    ['amber','琥珀砂','暖色 · 沉静']
  ];
  const root=document.documentElement;
  const resolve=id=>styles.find(s=>s[0]===id)||styles[0];
  let active=styles[0],temporary=false;
  function apply(id){
    active=resolve(id);
    if(active===styles[0])root.removeAttribute('data-skin');
    else root.dataset.skin=active[0];
    for(const view of document.querySelectorAll('flow-skin-picker, flow-skin-trigger'))view.sync?.();
  }
  try{apply(localStorage.getItem(key));}catch{apply(null);}
  window.addEventListener('storage',e=>{
    if(e.key!==key&&e.key!==null)return;
    try{
      if(e.storageArea!==window.localStorage)return;
      temporary=false;apply(localStorage.getItem(key));
    }catch{/* Browser privacy mode. */}
  });
  function choose(id){
    const [name]=resolve(id);
    try{localStorage.setItem(key,name);temporary=false;}
    catch{temporary=true;}
    apply(name);
  }
  // Miniature of the workspace, drawn from the very same theme variables.
  function sample(id){
    return '<svg data-skin="'+id+'" viewBox="0 0 248 112" aria-hidden="true" focusable="false">'+
      '<rect width="248" height="112" fill="var(--canvas)"/><path fill="white" d="M45 0H248V15H45z"/>'+
      '<path fill="var(--rail)" d="M0 0H45V112H0z"/>'+
      '<path fill="var(--signal)" d="M8 7h11l-2 3H6zm-2 5h9l-2 3H4z"/>'+
      '<rect x="5" y="25" width="35" height="11" rx="3" fill="var(--rail-active)"/>'+
      '<path d="M9 30h4m4 0h14" stroke="var(--rail-selected)" stroke-width="2.6"/>'+
      '<path d="M9 44h4m4 0h17M9 57h4m4 0h13M9 70h4m4 0h16M9 83h4m4 0h11" stroke="var(--rail-text)" opacity=".66" stroke-width="2.5"/>'+
      '<rect x="54" y="6" width="35" height="3" rx="1.5" fill="var(--ink)" opacity=".6"/>'+
      '<rect x="211" y="4" width="27" height="7" rx="2" fill="var(--accent)"/>'+
      '<rect x="54" y="23" width="89" height="42" rx="4" fill="var(--income)"/>'+
      '<path d="M61 31h17M61 39h26" stroke="white" stroke-width="3" opacity=".86"/>'+
      [4,6,5,8,7,10,6,8,10,11,10,13,12,16].map((h,i)=>'<rect x="'+(61+i*5.5)+'" y="'+(59-h)+'" width="4" height="'+h+'" rx=".7" fill="var('+(i===13?'--spark-hot':'--spark')+')"/>').join('')+
      '<g fill="white" stroke="var(--edge)" stroke-width=".7"><rect x="150" y="23" width="89" height="42" rx="4"/><rect x="54" y="72" width="185" height="33" rx="4"/></g>'+
      '<path d="M158 31h22M61 80h23" stroke="var(--ink)" stroke-width="3"/>'+
      '<path d="M158 40h48m-48 8h38m-38 8h52M61 89h38m-38 8h29m20-8h22m-22 8h32m11-8h22m-22 8h26m14-8h28m-28 8h21" stroke="var(--muted)" opacity=".36" stroke-width="2.6"/>'+
      '<path d="M218 40h13m-13 8h13m-13 8h13" stroke="var(--accent-ink)" stroke-width="2.4"/></svg>';
  }
  customElements.define('flow-skin-picker',class extends HTMLElement{
    connectedCallback(){
      if(!this.firstElementChild){
        this.innerHTML='<div class="skin-options" role="group" aria-label="选择界面皮肤">'+styles.map(([id,title,subtitle])=>
          '<button type="button" data-choose-skin="'+id+'">'+sample(id)+
          '<span class="skin-label"><strong>'+title+'</strong><small>'+subtitle+'</small><i aria-hidden="true">✓</i></span></button>').join('')+
          '</div><div class="skin-feedback"><span role="status"></span><button type="button" data-choose-skin="classic" class="skin-reset">恢复默认</button></div>';
        this.addEventListener('click',e=>{
          const button=e.target.closest('[data-choose-skin]');
          if(button)choose(button.dataset.chooseSkin);
        });
      }
      this.sync();
    }
    sync(){
      for(const button of this.querySelectorAll('.skin-options button'))button.setAttribute('aria-pressed',String(button.dataset.chooseSkin===active[0]));
      this.querySelector('.skin-reset').disabled=active===styles[0];
      this.querySelector('[role=status]').textContent=active[1]+(temporary?' · 无法保存，仅本页生效':' · 仅在此浏览器生效');
    }
  });
  function openPicker(){
    const modal=document.createElement('dialog');
    modal.className='skin-dialog';
    modal.setAttribute('aria-labelledby','skin-heading');
    modal.innerHTML='<header><h2 id="skin-heading">界面皮肤</h2><button type="button" aria-label="关闭皮肤选择">×</button></header><flow-skin-picker></flow-skin-picker>';
    modal.querySelector('header button').onclick=()=>modal.close();
    modal.addEventListener('close',()=>modal.remove(),{once:true});
    document.body.append(modal);
    modal.showModal();
    modal.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  }
  customElements.define('flow-skin-trigger',class extends HTMLElement{
    connectedCallback(){
      if(!this.firstElementChild){
        this.innerHTML='<button type="button" aria-haspopup="dialog" aria-label="切换皮肤"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3a9 9 0 1 0 0 18c1.8 0 2.3-1.5 1.4-2.8-1.2-1.8-.1-3.7 2-3.7H17c2.4 0 4-1.6 4-4C21 6.2 16.8 3 12 3Z"/><g fill="currentColor" stroke="none"><circle cx="6.7" cy="12" r="1.3"/><circle cx="9" cy="7.9" r="1.3"/><circle cx="13.5" cy="6.9" r="1.3"/><circle cx="17.2" cy="9.8" r="1.3"/></g></svg></button>';
        this.firstElementChild.onclick=openPicker;
      }
      this.sync();
    }
    sync(){this.firstElementChild.title='切换皮肤 · '+active[1];}
  });
})();
