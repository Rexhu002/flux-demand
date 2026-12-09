'use strict';

if(typeof customElements!=='undefined'){
const externalMetrics={spend:'消耗（元）',impressions:'曝光',clicks:'点击',deep:'深转化'};
async function externalRequest(company,params,body){
  const res=await fetch('/api/experiment-data?'+new URLSearchParams({company,...params}),{
    cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await res.json();
  if(!res.ok)throw Object.assign(Error(data.error||'读取失败'),{status:res.status});
  return data;
}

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
  return (series.split?day.groups?.[series.key]:day[series.key])?.[metric];
}
function externalTrend(days,metric,series){
  if(!days.some(d=>d.status==='ready'))return '';
  let max=1;
  for(const day of days)for(const item of series)max=Math.max(max,externalValue(day,item,metric)??0);
  const plot=series.map(item=>{
    let previous=null;
    return days.map((d,i)=>{
      const value=externalValue(d,item,metric);
      if(value==null){previous=null;return '';}
      const x=12+i*596/Math.max(1,days.length-1),y=84-74*(value/max);
      const line=previous?'<line x1="'+previous.x+'" y1="'+previous.y+'" x2="'+x+'" y2="'+y+'" stroke="'+item.color+'" stroke-width="2"/>':'';
      previous={x,y};
      return line+'<circle cx="'+x+'" cy="'+y+'" r="2.7" fill="'+item.color+'"><title>'+esc(d.date+' · '+item.label+' '+value)+'</title></circle>';
    }).join('');
  }).join('');
  const legend=series.map(item=>'<span><i style="color:'+item.color+'">●</i> '+esc(item.label)+'</span>').join('');
  return '<div class="external-key">'+legend+'</div><svg viewBox="0 0 620 110" role="img" aria-label="'+externalMetrics[metric]+'分天趋势"><path d="M12 84 H608" stroke="#cbd2cc"/>'+plot+
    '<g font-size="10" fill="currentColor"><text x="12" y="105">'+days[0].date+'</text><text x="608" y="105" text-anchor="end">'+days.at(-1).date+'</text></g></svg>';
}

class ExternalExperiment extends HTMLElement{
  connectedCallback(){
    this.company=companyId;this.metric='spend';this.pages=[];this.refresh();
  }
  disconnectedCallback(){clearTimeout(this.timer);this.sequence=(this.sequence||0)+1;}
  get params(){return {id:this.dataset.id,segment:this.dataset.segment,...(this.pages.at(-1)?{before:this.pages.at(-1)}:{})};}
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
      this.lastNotice=notice;this.data=data;this.hidden=!data.enabled;
      if(!data.enabled){this.replaceChildren();return;}
      this.draw(notice);
      if(data.state!=='unsupported')this.timer=setTimeout(()=>this.refresh(),data.state==='loading'?3000:60000);
    }catch(e){
      if(!this.isConnected||seq!==this.sequence)return;
      this.data=null;this.replaceChildren();this.hidden=[403,404].includes(e.status);
      if(!this.hidden){this.textContent='外部实验数据读取失败，稍后重试。';this.timer=setTimeout(()=>this.refresh(),30000);}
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
    this.innerHTML='<div class="exp-caption"><h3>外部实验数据</h3>'+(d.canRefresh?'<button type="button" class="outline" data-refresh>刷新数据</button>':'')+'</div>'+
      (meta.length?'<p class="exp-note">'+esc(meta.join(' · '))+'</p>':'')+
      '<p role="status">'+esc([notice,state,errors[d.error],d.paused&&'自动重试已暂停',d.error&&d.lastAttempt&&stamp(d.lastAttempt)].filter(Boolean).join(' · '))+'</p>'+
      (days.length?'<label>趋势指标 <select>'+Object.entries(externalMetrics).map(([v,label])=>'<option value="'+v+'" '+(v===metric?'selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
        (merged?'<p class="exp-note">合并组：'+esc(coverage)+'</p>':'')+
        externalTrend(days,metric,series)+'<div class="tablewrap external-days"><table><thead><tr><th>日期（北京时间）</th>'+series.map(item=>'<th scope="col">'+esc(item.label)+'</th>').join('')+'<th>产出状态</th></tr></thead><tbody>'+
        days.slice().reverse().map(day=>'<tr><td>'+esc(day.date)+'</td>'+series.map(item=>'<td>'+esc(externalValue(day,item,metric)??'—')+'</td>').join('')+'<td>'+({ready:'已产出',pending:'待产出',no_data:'已产出但无数据'})[day.status]+'</td></tr>').join('')+'</tbody></table></div>':'')+
      (d.older?'<button type="button" class="outline" data-older>更早日期</button>':'')+(this.pages.length?'<button type="button" class="outline" data-newer>较近日期</button>':'');
    const select=this.querySelector('select'),button=this.querySelector('[data-refresh]');
    if(select)select.onchange=()=>{this.metric=select.value;this.draw();};
    if(button)button.onclick=()=>{button.disabled=true;this.refresh(true);};
    const older=this.querySelector('[data-older]'),newer=this.querySelector('[data-newer]');
    if(older)older.onclick=()=>{this.pages.push(d.older);this.refresh();};
    if(newer)newer.onclick=()=>{this.pages.pop();this.refresh();};
  }
}
customElements.define('external-experiment',ExternalExperiment);
customElements.define('external-source-picker',ExternalSourcePicker);
}
