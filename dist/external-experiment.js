'use strict';

function experimentPlatformButton(id,segment,company){
  return '<experiment-platform-link data-experiment-row="'+esc(id)+'" data-segment="'+esc(segment)+'" data-company="'+esc(company)+'"></experiment-platform-link>';
}

function externalReportControls(id,segment,company=companyId){
  return '<div class="external-report-source" hidden><span>报告数据来源</span><div class="seg" role="group" aria-label="报告数据来源"><button type="button" data-report-source="external">外部取数</button><button type="button" data-report-source="workspace">工作区数据</button></div></div>'+
    '<external-experiment data-experiment-row="'+esc(id)+'" data-company="'+esc(company)+'" data-segment="'+esc(segment)+'" hidden></external-experiment>';
}
if(typeof customElements!=='undefined'){
let lastReportSource;
const externalMetrics={spend:'消耗（元）',impressions:'曝光',clicks:'点击',deep:'深转化',ctr:'点击率（%）',cvr:'CVR（%）',cpa:'CPA（元）'};
async function externalRequest(company,params,body){
  const res=await fetch('/api/experiment-data?'+new URLSearchParams({company,...params}),{
    cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await res.json();
  if(!res.ok)throw Object.assign(Error(data.error||'读取失败'),{status:res.status});
  return data;
}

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
      try{this.draw(await externalRequest(this.company,{view:'settings'},{source:select.value||null}));if(this.isConnected)this.querySelector('[role=status]').textContent='已保存';}
      catch(e){this.querySelector('[role=status]').textContent=e.message;button.disabled=false;}
    };
  }
}

function externalSeries(days,arms){
  const split=days.some(day=>day.groups),merged=days.some(day=>day.control);
  const series=[];
  if(split){
    const count={control:0,treatment:0};
    for(const arm of arms){
      const n=count[arm.role]++,hue=arm.role==='control'?210:145;
      series.push({key:arm.id,label:arm.name,split:true,color:'hsl('+(hue+n*7%23)+' 48% '+(31+n*11%26)+'%)'});
    }
  }
  if(merged||(!split&&arms.length<=2)){
    const suffix=split?'（合并）':'';
    series.push({key:'control',label:'对照组'+suffix,color:'#476880'},{key:'treatment',label:'实验组'+suffix,color:'#387b61'});
  }
  return series;
}
function externalValue(day,series,metric){
  const values=series.split?day.groups?.[series.key]:day[series.key];
  if(!values)return undefined;
  if(metric==='ctr')return values.impressions?100*(values.clicks/values.impressions):undefined;
  if(metric==='cvr')return values.clicks?100*(values.deep/values.clicks):undefined;
  if(metric==='cpa')return values.deep?values.spend/values.deep:undefined;
  return values[metric];
}
const externalNumber=value=>Number.isFinite(value)?value.toLocaleString('zh-CN',{maximumFractionDigits:4}):'—';
function externalTable(days,metric,series){
  return '<table><thead><tr><th>日期（北京时间）</th>'+series.map(item=>'<th scope="col">'+esc(item.label)+'</th>').join('')+'<th>产出状态</th></tr></thead><tbody>'+
    days.slice().reverse().map(day=>'<tr><td>'+esc(day.date)+'</td>'+series.map(item=>'<td>'+externalNumber(externalValue(day,item,metric))+'</td>').join('')+'<td>'+({ready:'已产出',pending:'待产出',no_data:'已产出但无数据'})[day.status]+'</td></tr>').join('')+'</tbody></table>';
}
function externalTrend(days,metric,series){
  if(!days.some(d=>d.status==='ready'))return '';
  let max=0,hasValue=false;
  for(const day of days)for(const item of series){
    const value=externalValue(day,item,metric);
    if(Number.isFinite(value)){max=Math.max(max,value);hasValue=true;}
  }
  if(!hasValue)return '<p class="exp-note">当前日期范围内没有可计算的'+externalMetrics[metric]+'。</p>';
  max=max||1;
  const plot=series.map(item=>{
    let previous=null;
    return days.map((d,i)=>{
      const value=externalValue(d,item,metric);
      if(!Number.isFinite(value)){previous=null;return '';}
      const x=12+i*596/Math.max(1,days.length-1),y=84-74*(value/max);
      const line=previous?'<line x1="'+previous.x+'" y1="'+previous.y+'" x2="'+x+'" y2="'+y+'" stroke="'+item.color+'" stroke-width="2"/>':'';
      previous={x,y};
      return line+'<circle cx="'+x+'" cy="'+y+'" r="2.7" fill="'+item.color+'"><title>'+esc(d.date+' · '+item.label+' '+externalNumber(value))+'</title></circle>';
    }).join('');
  }).join('');
  const legend=series.map(item=>'<span><i style="color:'+item.color+'">●</i> '+esc(item.label)+'</span>').join('');
  return '<div class="external-key">'+legend+'</div><svg viewBox="0 0 620 110" role="img" aria-label="'+externalMetrics[metric]+'分天趋势"><path d="M12 84 H608" stroke="#cbd2cc"/>'+plot+
    '<g font-size="10" fill="currentColor"><text x="12" y="105">'+days[0].date+'</text><text x="608" y="105" text-anchor="end">'+days.at(-1).date+'</text></g></svg>';
}

class ExternalExperiment extends HTMLElement{
  connectedCallback(){
    this.company=this.dataset.company;this.metric='spend';this.pages=[];
    this.scope=JSON.stringify([this.company,this.dataset.experimentRow,this.dataset.segment]);
    this.selector=this.previousElementSibling;
    this.selector.onclick=e=>{
      const source=e.target.closest('[data-report-source]')?.dataset.reportSource;
      if(source){lastReportSource={scope:this.scope,source};this.syncSource();}
    };
    this.refresh();
  }
  disconnectedCallback(){clearTimeout(this.timer);this.sequence=(this.sequence||0)+1;}
  syncSource(){
    const available=!!this.data?.enabled;
    const source=lastReportSource?.scope===this.scope?lastReportSource.source:
      this.data?.state==='unsupported'?'workspace':'external';
    this.selector.hidden=!available;
    this.hidden=!available||source!=='external';
    this.nextElementSibling.hidden=!this.hidden;
    for(const button of this.selector.querySelectorAll('button')){
      const selected=button.dataset.reportSource===source;
      button.setAttribute('aria-pressed',String(selected));button.classList.toggle('active',selected);
    }
  }
  get params(){return {id:this.dataset.experimentRow,segment:this.dataset.segment,...(this.pages.at(-1)?{before:this.pages.at(-1)}:{})};}
  async refresh(manual=false){
    clearTimeout(this.timer);
    const seq=this.sequence=(this.sequence||0)+1;
    try{
      let notice='';
      if(manual){
        try{await externalRequest(this.company,this.params,{configVersion:this.data.configVersion});}
        catch(e){notice=e.message;}
      }
      const data=await externalRequest(this.company,this.params);
      if(!this.isConnected||seq!==this.sequence)return;
      if(!notice&&!this.lastNotice&&!manual&&JSON.stringify(data)===JSON.stringify(this.data)){
        if(data.enabled&&data.state!=='unsupported')this.timer=setTimeout(()=>this.refresh(),data.state==='loading'?3000:60000);
        return;
      }
      this.lastNotice=notice;this.data=data;this.syncSource();
      if(!data.enabled){this.replaceChildren();return;}
      this.draw(notice);
      if(data.state!=='unsupported')this.timer=setTimeout(()=>this.refresh(),data.state==='loading'?3000:60000);
    }catch(e){
      if(!this.isConnected||seq!==this.sequence)return;
      if([401,403,404].includes(e.status)){
        this.data=null;this.syncSource();this.replaceChildren();return;
      }
      this.lastNotice='外部数据读取失败，稍后重试。';
      if(!this.data)this.data={enabled:true,state:'failed'};
      this.syncSource();this.draw(this.lastNotice);
      this.timer=setTimeout(()=>this.refresh(),30000);
    }
  }
  draw(notice=''){
    const d=this.data,days=d.days||[],metric=this.metric;
    const state={unsupported:'请选择一个版位，配置观察日期、至少一个对照组和一个实验组，各组 SID 须有效且互不重复。',pending:'待产出',loading:'取数中',failed:d.lastSuccess?'刷新失败':'查询失败',ready:''}[d.state];
    const errors={ACCESS_DENIED:'数据源拒绝授权',RATE_LIMITED:'数据源限流',TIMEOUT:'数据源超时',INVALID_QUERY:'数据源不接受当前查询',INVALID_RESPONSE:'数据格式未通过校验',SOURCE_UNAVAILABLE:'数据源暂不可用'};
    const stamp=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
    const meta=[d.source,d.placement,d.aggregation&&({source_group_mean:'组均值',source_group_sum:'组总量'})[d.aggregation],
      d.lastSuccess&&'最近成功 '+stamp(d.lastSuccess),d.configVersion&&'数据截止 '+(d.dataThrough||'未知')].filter(Boolean);
    const arms=d.arms||[],series=externalSeries(days,arms);
    const merged=arms.length>2&&days.some(day=>day.control);
    const coverage=merged?['control','treatment'].map(role=>(role==='control'?'对照组':'实验组')+'包含'+arms.filter(a=>a.role===role).map(a=>a.name).join('、')).join('；'):'';
    const latest=days.findLast(day=>day.status==='ready');
    const summary=latest?'<section class="external-summary"><h4>最近已产出日 · '+esc(latest.date)+' · '+externalMetrics[metric]+'</h4><dl>'+
      series.filter(item=>latest.groups?item.split:!item.split).map(item=>'<div><dt>'+esc(item.label)+'</dt><dd>'+externalNumber(externalValue(latest,item,metric))+'</dd></div>').join('')+'</dl></section>':'';
    const formula={ctr:'点击率 = 点击 / 曝光',cvr:'CVR = 深转化 / 点击',cpa:'CPA = 消耗 / 深转化'}[metric];
    const metricNote=formula?'<p class="exp-note">'+formula+'，分母为零时显示 —。</p>':'';
    const table=days.length?externalTable(days,metric,series):'';
    const range=days.length?days[0].date+' 至 '+days.at(-1).date:'';
    const coverageNote=merged?'<p class="exp-note">合并组：'+esc(coverage)+'</p>':'';
    const trend=externalTrend(days,metric,series);
    const focus=this.contains(document.activeElement)?document.activeElement.dataset.externalControl:null;
    const scroll=this.querySelector('.external-days');
    const scrollLeft=scroll?.scrollLeft||0,scrollTop=scroll?.scrollTop||0;
    this.innerHTML='<div class="exp-caption"><h3>外部实验报告</h3><div class="exp-actions">'+
      (d.canRefresh?'<button type="button" class="outline" data-refresh data-external-control="refresh">刷新数据</button>':'')+
      (d.canRefresh&&latest?'<button type="button" class="outline" data-external-download data-external-control="download">下载本页报告</button>':'')+'</div></div>'+
      (meta.length?'<p class="exp-note">'+esc(meta.join(' · '))+'</p>':'')+
      '<p role="status">'+esc([notice,state,errors[d.error],d.paused&&'自动重试已暂停',d.error&&d.lastAttempt&&stamp(d.lastAttempt)].filter(Boolean).join(' · '))+'</p>'+
      (days.length?'<div class="exp-caption"><label>查看指标 <select data-external-control="metric">'+Object.entries(externalMetrics).map(([v,label])=>'<option value="'+v+'" '+(v===metric?'selected':'')+'>'+label+'</option>').join('')+'</select></label><small>'+esc(range)+'</small></div>'+
        coverageNote+metricNote+summary+trend+'<h4>分天明细 · '+externalMetrics[metric]+'</h4><div class="tablewrap external-days">'+table+'</div>':'')+
      (d.older?'<button type="button" class="outline" data-older data-external-control="older">更早日期</button>':'')+(this.pages.length?'<button type="button" class="outline" data-newer data-external-control="newer">较近日期</button>':'');
    const nextScroll=this.querySelector('.external-days');
    if(nextScroll){nextScroll.scrollLeft=scrollLeft;nextScroll.scrollTop=scrollTop;}
    if(focus)this.querySelector('[data-external-control="'+focus+'"]')?.focus({preventScroll:true});
    const select=this.querySelector('select'),button=this.querySelector('[data-refresh]');
    if(select)select.onchange=()=>{this.metric=select.value;this.draw(this.lastNotice);};
    if(button)button.onclick=()=>{button.disabled=true;this.refresh(true);};
    const download=this.querySelector('[data-external-download]');
    if(download)download.onclick=()=>{
      const title='AD-'+this.dataset.experimentRow+' 第 '+this.dataset.segment+' 段 · 外部实验报告';
      const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>'+esc(title)+'</title><style>body{font:16px system-ui;margin:2em}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:.5em}svg{max-width:760px;display:block}</style><h1>'+esc(title)+'</h1><p>'+esc(meta.join(' · '))+'</p><p>'+esc(range)+' · '+externalMetrics[metric]+'</p>'+coverageNote+metricNote+summary+trend+table+'</html>';
      const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'})),a=document.createElement('a');
      a.href=url;a.download=title+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    const older=this.querySelector('[data-older]'),newer=this.querySelector('[data-newer]');
    if(older)older.onclick=()=>{this.pages.push(d.older);this.refresh();};
    if(newer)newer.onclick=()=>{this.pages.pop();this.refresh();};
  }
}
customElements.define('external-experiment',ExternalExperiment);
customElements.define('external-source-picker',ExternalSourcePicker);
}
