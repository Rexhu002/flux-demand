'use strict';

function experimentPlatformButton(id,segment,company){
  return '<experiment-platform-link data-experiment-row="'+esc(id)+'" data-segment="'+esc(segment)+'" data-company="'+esc(company)+'"></experiment-platform-link>';
}

// Detail, reference and freshness panels can ask for exactly the same page at once.
const externalReads=new Map();
document.addEventListener('experiment-data-refresh',({detail})=>{
  for(const entry of externalReads.values()){
    if(entry.company===detail?.company&&(!detail.demandId||!entry.ids||entry.ids.includes(String(detail.demandId))))entry.stale=true;
  }
});
async function externalRequest(company,params,body){
  const query=new URLSearchParams({company,...params});
  query.sort();
  const key=query.toString();
  if(body)return fetchExternalData(key,body);
  let entry=externalReads.get(key);
  if(!entry||entry.stale){
    const previous=entry?.promise;
    entry={company,ids:params.ids?params.ids.split(','):params.id!=null?[String(params.id)]:null};
    // A signal during an older GET needs one fresh read after it settles.
    entry.promise=(previous?previous.catch(()=>{}).then(()=>fetchExternalData(key)):fetchExternalData(key)).finally(()=>{
      if(externalReads.get(key)===entry)externalReads.delete(key);
    });
    externalReads.set(key,entry);
  }
  // DID readers assemble multiple pages in their local result.
  return structuredClone(await entry.promise);
}
async function fetchExternalData(query,body){
  const res=await fetch('/api/experiment-data?'+query,{
    cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  // A proxy can return a plain-text authentication challenge instead of JSON.
  // Preserve its HTTP status so a rejected read cannot keep the old summary.
  let data;
  try{data=await res.json();}
  catch{throw Object.assign(Error('读取失败'),{status:res.status});}
  if(!res.ok)throw Object.assign(Error(data?.error||'读取失败'),{status:res.status});
  return data;
}

if(typeof customElements!=='undefined'){
class ExperimentPlatformLink extends HTMLElement{
  async connectedCallback(){
    const seq=this.sequence=(this.sequence||0)+1;
    try{
      const data=await externalRequest(this.dataset.company,{view:'platform-link',id:this.dataset.experimentRow,segment:this.dataset.segment});
      if(!this.isConnected||this.sequence!==seq)return;
      const href=safeHttpUrl(data.url);
      if(!href){this.replaceChildren();return;}
      const link=document.createElement('a');
      link.className='outline';link.href=href;link.target='_blank';link.rel='noopener noreferrer';
      link.textContent='在实验平台查看 ↗';link.setAttribute('aria-label','在实验平台查看第 '+this.dataset.segment+' 段详情（新标签页）');
      this.replaceChildren(link);
    }catch{if(this.sequence===seq)this.replaceChildren();}
  }
  disconnectedCallback(){this.sequence++;this.replaceChildren();}
}
customElements.define('experiment-platform-link',ExperimentPlatformLink);

class ExternalSourcePicker extends HTMLElement{
  async connectedCallback(){
    this.company=companyId;
    try{this.draw(await externalRequest(this.company,{view:'settings'}));}
    catch{if(this.isConnected)this.textContent='实验数据源设置读取失败。';}
  }
  draw(data){
    if(!this.isConnected)return;
    this.innerHTML='<h3>外部实验数据源</h3>'+(data.sources.length||data.source?
      '<label>当前公司数据源 <select aria-label="当前公司实验数据源"><option value="">未启用</option>'+
      data.sources.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.label)+'</option>').join('')+'</select></label> <button type="button" class="outline">保存数据源</button> <span role="status"></span>':
      '<p class="settings-help">尚未登记数据源。请部署管理员在服务器配置 FLOWDESK_EXPERIMENT_SOURCES。</p>');
    const select=this.querySelector('select'),button=this.querySelector('button');
    if(!select)return;
    if(data.source&&!data.sources.some(s=>s.id===data.source))select.add(new Option('已启用的数据源不在登记表中',data.source));
    select.value=data.source||'';button.disabled=true;
    select.onchange=()=>button.disabled=select.value===(data.source||'');
    button.onclick=async()=>{
      button.disabled=true;
      try{this.draw(await externalRequest(this.company,{view:'settings'},{source:select.value||null}));emitExperimentRefresh({company:this.company,reason:'config'});if(this.isConnected){this.querySelector('[role=status]').textContent='已保存';showDataHealth(document.querySelector('[data-health-summary]'));}}
      catch(e){this.querySelector('[role=status]').textContent=e.message;button.disabled=false;}
    };
  }
}

customElements.define('external-source-picker',ExternalSourcePicker);
}
