'use strict';

const runStatusNames={running:'取数中',queued:'排队中',failed:'失败',paused:'已暂停',ready:'就绪',ended:'已结束'};
const runTimeFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
function runTime(value){return Number.isFinite(value)?runTimeFormat.format(value):'—';}

const scheduleModules=new Map([['experiments','实验数据'],['revenue','经营监控'],['datasets','数据看板']]);
const scheduleProviders=new Map();
const FlowdeskSchedules=Object.freeze({
  registerProvider(key,provider){
    if(!scheduleModules.has(key)||typeof provider?.list!=='function')throw Error('无效的调度模块');
    scheduleProviders.set(key,provider);
  }
});
function canViewSchedules(){return !workspaceState?.access?.restricted&&(demoMode||[FlowTeam.superRole,FlowTeam.adminRole].includes(workspaceState?.access?.managementRole));}

if(typeof customElements!=='undefined'){
class ScheduleTaskList extends HTMLElement{
  connectedCallback(){
    this.page=1;this.seq=0;this.pendingModules=new Set();this.company=this.dataset.company;
    this.innerHTML='<div class="run-toolbar"><label class="run-module">业务模块 <select data-run-module>'+[...scheduleModules].map(([key,label])=>'<option value="'+key+'">'+label+' · '+(scheduleProviders.has(key)?'定时取数':key==='revenue'?'外部推送':'按需查询')+'</option>').join('')+'</select></label>'+
      '<div class="run-filters"><label>状态 <select data-run-status><option value="">全部状态</option><option value="attention">需处理（失败、暂停或版位异常）</option>'+Object.entries(runStatusNames).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>'+
      '<label>数据源 <select data-run-source><option value="">全部数据源</option></select></label>'+
      '<label><input type="checkbox" data-run-archived> 包含已归档</label></div><button type="button" class="outline" data-runs-reload>更新列表</button></div>'+
      '<p class="settings-help" role="status" data-runs-notice></p><div data-runs-content></div>';
    this.statusSelect=this.querySelector('[data-run-status]');this.sourceSelect=this.querySelector('[data-run-source]');
    this.archiveCheck=this.querySelector('[data-run-archived]');this.content=this.querySelector('[data-runs-content]');
    this.notice=this.querySelector('[data-runs-notice]');
    this.moduleSelect=this.querySelector('[data-run-module]');
    if(this.hasAttribute('data-late')||this.hasAttribute('data-unpaired'))this.moduleSelect.disabled=true;
    if(this.hasAttribute('data-archived-active')){
      this.moduleSelect.disabled=true;this.archiveCheck.checked=true;this.archiveCheck.disabled=true;
    }
    if(this.dataset.demand){this.moduleSelect.disabled=true;this.archiveCheck.checked=true;}
    this.onchange=event=>{
      if(event.target===this.moduleSelect){
        this.statusSelect.value='';this.sourceSelect.innerHTML='<option value="">全部数据源</option>';this.archiveCheck.checked=false;
        this.items=[];this.content.replaceChildren();this.options=null;
      }
      this.page=1;this.load();
    };
    this.onclick=async event=>{
      const button=event.target.closest('button');
      if(!button||button.disabled)return;
      if(button.hasAttribute('data-run-refresh')){
        const row=this.items?.[Number(button.dataset.runRefresh)];
        if(!row||!this.canOperate||!row.canRefresh||this.pendingModules.has(this.moduleSelect.value))return;
        const key=this.moduleSelect.value,provider=scheduleProviders.get(key);
        if(!provider?.refresh)return;
        this.pendingModules.add(key);button.disabled=true;clearTimeout(this.timer);
        let message;
        try{
          await provider.refresh({company:this.company,ref:row.ref});
          if(key==='experiments')emitExperimentRefresh({company:this.company,demandId:row.demandId,segment:row.segment,configVersion:row.configVersion,reason:'manual'},this);
          message='已加入取数队列。';
        }catch(e){message=e.message||'操作失败，请更新列表后重试。';}
        finally{this.pendingModules.delete(key);}
        if(this.isConnected&&key===this.moduleSelect.value)await this.load(message);
      }else{
        if(button.dataset.runPage)this.page=Number(button.dataset.runPage);
        this.load();
      }
    };
    this.watcher=watchExperimentReads(this,{company:this.company,demandId:this.dataset.demand,segment:this.dataset.segment,
      accept:()=>this.moduleSelect.value==='experiments'&&!this.hasAttribute('data-demo'),
      read:()=>this.load()});
  }
  disconnectedCallback(){this.watcher?.close();this.seq++;clearTimeout(this.timer);}
  async load(message=''){
    if(!this.isConnected||document.hidden)return;
    const seq=++this.seq;clearTimeout(this.timer);
    const key=this.moduleSelect.value,provider=scheduleProviders.get(key);
    this.querySelector('.run-filters').hidden=!provider;
    const attention=this.querySelector('option[value="attention"]');
    if(attention)attention.hidden=key!=='experiments';
    this.querySelector('[data-runs-reload]').hidden=!provider;
    if(!provider){
      this.notice.textContent='';this.items=[];this.canOperate=false;
      this.content.innerHTML=key==='revenue'?'<p class="schedule-empty">经营日报由外部推送或手动导入。延迟时请先核对上游分区及应到清单。 <a href="#data/sources">查看接入状态</a></p>':
        '<p class="schedule-empty">看板按需查询，打开看板时读取当前数据集。 <a href="#data/datasets">查看数据集</a></p>';return;
    }
    const params={page:this.page,pageSize:50,status:this.statusSelect.value,source:this.sourceSelect.value,includeArchived:this.archiveCheck.checked};
    if(this.hasAttribute('data-archived-active'))params.archivedActive='1';
    if(this.hasAttribute('data-late'))params.coverage='late';
    if(this.hasAttribute('data-unpaired'))params.coverage='unpaired';
    if(this.dataset.demand){params.demandId=this.dataset.demand;params.segment=this.dataset.segment;}
    this.notice.textContent=message||'正在读取任务…';
    try{
      const result=await provider.list({company:this.company,filters:params,demo:this.hasAttribute('data-demo')});
      if(!this.isConnected||seq!==this.seq)return;
      if(this.page>1&&this.page>Math.max(1,Math.ceil(result.total/result.pageSize))){this.page=Math.max(1,Math.ceil(result.total/result.pageSize));return this.load(message);}
      const selected=this.sourceSelect.value;
      const options=result.sources.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.label)+'</option>').join('');
      if(this.options!==options){this.sourceSelect.innerHTML='<option value="">全部数据源</option>'+options;this.sourceSelect.value=selected;this.options=options;}
      this.items=result.runs;this.canOperate=result.canOperate&&typeof provider.refresh==='function';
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
      if(this.watcher?.visible()&&!this.pendingModules.has(this.moduleSelect.value)&&!this.content.contains(document.activeElement))this.load();
      else this.poll();
    },30000);
  }
  draw(result){
    if(!result.enabled){this.content.innerHTML='<p class="schedule-empty">当前模块尚未启用数据源。 <a href="#data/sources">前往数据源设置</a></p>';return;}
    if(!result.total){this.content.textContent='当前条件下没有取数任务。';return;}
    const rows=result.runs.map((r,i)=>{
      const missing=(r.unpairedDays||[]).map(d=>'<small>'+esc(d.date+' · '+(d.places.length?d.places.join('、'):r.placement)+' · 无成对数据')+'</small>').join('');
      const marks=(r.scopes||[]).map(({name,through,error})=>'<div '+(name===this.dataset.placement?'class="target-placement"':'')+'>'+esc(name)+' · '+esc(through||'水位未知')+
        (error?' <strong class="run-error">刷新失败 · '+esc(error)+'</strong>':'')+'</div>').join('')||'—';
      const canAct=this.canOperate&&r.canRefresh&&!this.pendingModules.has(this.moduleSelect.value);
      return '<tr><th scope="row">'+(this.moduleSelect.value==='experiments'&&!r.archived&&r.demandId&&r.segment?'<a href="#experiments/'+Number(r.demandId)+'/'+Number(r.segment)+'?source=external'+(this.dataset.placement?'&amp;placement='+encodeURIComponent(this.dataset.placement):'')+'">'+esc(r.title)+'</a>':esc(r.title))+'<small>'+esc(r.subtitle||'')+'</small><details><summary>任务详情</summary><dl>'+
        '<dt>数据源</dt><dd>'+esc(r.sourceLabel)+' · '+esc(r.source)+'</dd><dt>配置版本</dt><dd><code>'+esc(r.configVersion||'—')+'</code></dd>'+
        '<dt>上次尝试</dt><dd>'+runTime(r.lastAttemptAt)+'</dd></dl></details></th>'+
        '<td><b class="run-state" data-state="'+esc(r.status)+'">'+esc(runStatusNames[r.status]||r.status)+'</b><small>连续失败 '+(r.consecutiveFailures??'未知')+' 次</small>'+
        (r.errorCode?'<small class="run-error">'+esc(r.errorCode)+'</small>':'')+'</td><td>'+marks+missing+'</td>'+
        '<td>'+runTime(r.nextAttemptAt)+'</td><td>'+runTime(r.lastSuccessAt)+'</td>'+
        '<td>'+(this.canOperate?'<button type="button" class="outline" data-run-refresh="'+i+'" '+(canAct?'':'disabled title="在途、冷却期或暂无完整日"')+'>'+(r.status==='paused'?'重置暂停':'手动刷新')+'</button>':'只读')+'</td></tr>';
    }).join('');
    const pages=Math.ceil(result.total/result.pageSize);
    this.content.innerHTML='<div class="tablewrap run-table" tabindex="0" aria-label="取数任务列表"><table><thead><tr>'+['任务','状态','数据水位','下次取数','上次成功','操作'].map(s=>'<th scope="col">'+s+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div>'+
      '<div class="run-pagination"><button type="button" class="outline" data-run-page="'+(result.page-1)+'" '+(result.page<=1?'disabled':'')+'>上一页</button>第 '+result.page+' / '+pages+' 页<button type="button" class="outline" data-run-page="'+(result.page+1)+'" '+(result.page>=pages?'disabled':'')+'>下一页</button></div>';
  }
}
customElements.define('schedule-task-list',ScheduleTaskList);
}
