'use strict';

const runStatusNames={running:'取数中',queued:'排队中',failed:'失败',paused:'已暂停',ready:'就绪',ended:'已结束'};
const runTimeFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
function runTime(value){return Number.isFinite(value)?runTimeFormat.format(value):'—';}

if(typeof customElements!=='undefined'){
class ExperimentRunList extends HTMLElement{
  connectedCallback(){
    this.page=1;this.seq=0;this.company=this.dataset.company;
    this.innerHTML='<div class="exp-caption"><h3>取数调度</h3><button type="button" class="outline" data-runs-reload>更新列表</button></div>'+
      '<div class="run-filters"><label>状态 <select data-run-status><option value="">全部状态</option>'+Object.entries(runStatusNames).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>'+
      '<label>数据源 <select data-run-source><option value="">全部数据源</option></select></label>'+
      '<label><input type="checkbox" data-run-archived> 包含已归档需求</label></div>'+
      '<p class="settings-help" role="status" data-runs-notice></p><div data-runs-content></div>';
    this.statusSelect=this.querySelector('[data-run-status]');this.sourceSelect=this.querySelector('[data-run-source]');
    this.archiveCheck=this.querySelector('[data-run-archived]');this.content=this.querySelector('[data-runs-content]');
    this.notice=this.querySelector('[data-runs-notice]');
    this.onchange=()=>{this.page=1;this.load();};
    this.onclick=async event=>{
      const button=event.target.closest('button');
      if(!button||button.disabled)return;
      if(button.hasAttribute('data-run-refresh')){
        const row=this.items?.[Number(button.dataset.runRefresh)];
        if(!row||!this.canOperate||!row.canRefresh||this.busy)return;
        const seq=++this.seq;this.busy=true;button.disabled=true;clearTimeout(this.timer);
        let message;
        try{
          await externalRequest(this.company,{id:row.demandId,segment:row.segment},{configVersion:row.configVersion});
          message='已加入取数队列。';
        }catch(e){message=e.message||'操作失败，请更新列表后重试。';}
        finally{this.busy=false;}
        if(this.isConnected&&seq===this.seq)await this.load(message);
      }else{
        if(button.dataset.runPage)this.page=Number(button.dataset.runPage);
        this.load();
      }
    };
  }
  disconnectedCallback(){this.seq++;clearTimeout(this.timer);}
  async load(message=''){
    if(!this.isConnected)return;
    const seq=++this.seq;clearTimeout(this.timer);
    const params={view:'runs',page:this.page,pageSize:50,status:this.statusSelect.value,source:this.sourceSelect.value,includeArchived:this.archiveCheck.checked};
    this.notice.textContent=message||'正在读取任务…';
    try{
      const result=this.hasAttribute('data-demo')?this.demo(params):await externalRequest(this.company,params);
      if(!this.isConnected||seq!==this.seq)return;
      if(this.page>1&&this.page>Math.max(1,Math.ceil(result.total/result.pageSize))){this.page=Math.max(1,Math.ceil(result.total/result.pageSize));return this.load(message);}
      const selected=this.sourceSelect.value;
      const options=result.sources.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.label)+'</option>').join('');
      if(this.options!==options){this.sourceSelect.innerHTML='<option value="">全部数据源</option>'+options;this.sourceSelect.value=selected;this.options=options;}
      this.items=result.runs;this.canOperate=result.canOperate;
      this.notice.textContent=[message,this.hasAttribute('data-demo')?'模拟任务 · 只读预览':'',result.enabled?'共 '+result.total+' 条 · 北京时间':''].filter(Boolean).join('　');
      this.draw(result);
    }catch(e){
      if(!this.isConnected||seq!==this.seq)return;
      this.items=[];this.content.replaceChildren();this.notice.textContent=e.message||'取数调度读取失败，请重试。';
    }
    this.poll();
  }
  poll(){
    if(!this.isConnected||this.hasAttribute('data-demo'))return;
    this.timer=setTimeout(()=>{
      if(this.offsetParent&&!document.hidden&&!this.busy&&!this.content.contains(document.activeElement))this.load();
      else this.poll();
    },30000);
  }
  draw(result){
    if(!result.enabled){this.content.textContent='尚未启用外部实验数据源。请先在部署环境登记适配器，再在上方选择并保存数据源。';return;}
    if(!result.total){this.content.textContent='当前条件下没有取数任务。';return;}
    const rows=result.runs.map((r,i)=>{
      const places=Array.isArray(r.placement)?r.placement:[r.placement];
      const marks=places.map(p=>{
        const mark=Array.isArray(r.placement)?r.dataThrough?.[p]:r.dataThrough;
        const error=Object.hasOwn(r.placementErrors||{},p)?r.placementErrors[p]:null;
        return '<div>'+esc(p)+' · '+esc(mark||'水位未知')+(error?' <strong class="run-error">刷新失败 · '+esc(error)+'</strong>':'')+'</div>';
      }).join('');
      const canAct=result.canOperate&&r.canRefresh&&!this.busy;
      return '<tr><th scope="row">'+esc(r.title)+'<small>AD-'+esc(r.demandId)+' · 第 '+esc(r.segment)+' 段'+(r.archived?' · 已归档':'')+'</small></th>'+
        '<td><b class="run-state" data-state="'+esc(r.status)+'">'+esc(runStatusNames[r.status]||r.status)+'</b><small>连续失败 '+(r.consecutiveFailures??'未知')+' 次</small>'+
        (r.errorCode?'<small class="run-error">'+esc(r.errorCode)+'</small>':'')+'</td><td>'+marks+'</td>'+
        '<td>'+esc(r.sourceLabel)+'<small>'+esc(r.source)+'</small><details><summary>配置版本</summary><code>'+esc(r.configVersion)+'</code></details></td>'+
        '<td>'+runTime(r.nextAttemptAt)+'</td><td>'+runTime(r.lastAttemptAt)+'</td><td>'+runTime(r.lastSuccessAt)+'</td>'+
        '<td>'+(result.canOperate?'<button type="button" class="outline" data-run-refresh="'+i+'" '+(canAct?'':'disabled title="在途、冷却期或暂无完整日"')+'>'+(r.status==='paused'?'重置暂停':'手动刷新')+'</button>':'只读')+'</td></tr>';
    }).join('');
    const pages=Math.ceil(result.total/result.pageSize);
    this.content.innerHTML='<div class="tablewrap" tabindex="0" aria-label="取数任务列表"><table><thead><tr>'+['需求与分段','状态','版位与数据水位','数据源','下次取数','上次尝试','上次成功','操作'].map(s=>'<th scope="col">'+s+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div>'+
      '<div class="run-pagination"><button type="button" class="outline" data-run-page="'+(result.page-1)+'" '+(result.page<=1?'disabled':'')+'>上一页</button>第 '+result.page+' / '+pages+' 页<button type="button" class="outline" data-run-page="'+(result.page+1)+'" '+(result.page>=pages?'disabled':'')+'>下一页</button></div>';
  }
  demo(params){
    const sources=[{id:'mock-hive',label:'模拟 Hive'}],now=Date.now(),states=['paused','failed','ready','running','queued','queued','ended'];
    const all=(typeof hiveFixture==='undefined'?[]:hiveFixture?.portfolio||[]).map((r,i)=>{
      const status=states[i%states.length],placement=r.placements||r.placement;
      return {demandId:r.id,title:r.title,segment:1,placement,source:sources[0].id,sourceLabel:sources[0].label,configVersion:'demo-'+r.id,
        status,archived:false,inFlight:status==='running',nextAttemptAt:['ended','paused','running'].includes(status)?null:now+(i+1)*60000,lastAttemptAt:now-300000,lastSuccessAt:i===0?null:now-3600000,
        consecutiveFailures:status==='paused'?3:status==='failed'?1:0,errorCode:['failed','paused'].includes(status)?'SOURCE_UNAVAILABLE':null,
        dataThrough:Array.isArray(placement)?Object.fromEntries(placement.map(p=>[p,hiveFixture.asOf])):hiveFixture.asOf,placementErrors:Array.isArray(placement)?{[placement[1]]:'TIMEOUT'}:{}};
    }).filter(r=>(!params.status||r.status===params.status)&&(!params.source||r.source===params.source))
      .sort((a,b)=>(a.nextAttemptAt??Infinity)-(b.nextAttemptAt??Infinity)||a.demandId-b.demandId);
    return {sources,enabled:true,canOperate:false,page:this.page,pageSize:50,total:all.length,runs:all.slice((this.page-1)*50,this.page*50)};
  }
}
customElements.define('experiment-run-list',ExperimentRunList);
document.addEventListener('experiment-source-changed',e=>e.target.closest('.settings-pane')?.querySelector('experiment-run-list')?.load());
}
