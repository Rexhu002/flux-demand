'use strict';
// Read-only surfaces. A brief is a local draft, never an instruction to a bot or an experiment.
globalThis.ProjectBrief=(()=>{
  const methods={sid_macro_mean:'SID 宏平均',pooled_weighted:'合并加权',group_sum:'组总量',group_mean:'组均值'};
  const coverage={complete:'完整',partial:'部分覆盖',pending:'待产出',no_data:'已产出无数据',rendered_scope_only:'仅页面可见范围'};
  const allowed=()=>!workspaceState.access?.restricted&&!workspaceState.access?.publicReadOnly&&
    (demoMode||!!workspaceState.access?.managementRole);
  const eligible=r=>allowed()&&r&&!r.archived&&r.visibility!=='private'&&!['已结束','已完成','已回收'].includes(r.state);
  const link=()=>allowed()?'<a class="outline" href="#projects/morning">'+icon('docs')+' 早间简报</a>':'';
  const slot=r=>eligible(r)?'<section class="v-card vb-analysis" data-vb-slot hidden></section>':'';
  const time=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const date=t=>new Date(Date.parse(t)+28800000).toISOString().slice(0,10);
  const btn=(key,title,cls='v-link',disabled=false)=>'<button type="button" class="'+cls+'" data-vb="'+key+'"'+(disabled?' disabled':'')+'>'+title+'</button>';
  const back=()=>'<div class="v-crumb"><a class="v-link" href="#projects">'+icon('left')+' 项目空间</a></div>';
  const anchor=(r,path,title,cls='v-link')=>'<a class="'+cls+'" href="'+esc(ProjectSpace.path(r,path))+'">'+esc(title)+'</a>';
  const line=(label,value)=>value?'<div class="vb-line"><b>'+esc(label)+'</b><span>'+esc(value)+'</span></div>':'';
  const period=a=>a.scope.startDate+' 至 '+a.scope.endDate;
  const summary=a=>a.coveredDays+'/'+a.eligibleDays+' 天 · '+(a.provenance.dataThrough?'数据截至 '+a.provenance.dataThrough:'产出日期未确认');
  const number=(v,unit)=>v===null?'缺失':v.toLocaleString('zh-CN',{maximumFractionDigits:6})+(unit==='%'?'':' ')+unit;
  const literal=(a,f)=>f.label+'　'+a.arms.map(x=>x.name+' '+number(f.values[x.id],f.unit)).join(' / ');
  const header=a=>'第 '+a.segment+' 段 · '+period(a)+' · '+methods[a.scope.aggregation];
  const first=a=>a.facts.find(f=>!f.aggregation||f.aggregation===a.scope.aggregation);
  const current=(a,row)=>a&&a.demandVersion===(demoMode?'demo':workspaceState.access.demandVersions?.[row.id])&&
    (a.historical||a.segment===activeSegment(row).number);
  const short=a=>[a.historical?'历史配置':date(a.generatedAt)!==reportToday()?'此前回传':'',coverage[a.provenance.coverage]].filter(Boolean).join(' · ');
  const tag=a=>'<span class="vb-tag'+(a.historical||a.provenance.coverage!=='complete'||date(a.generatedAt)!==reportToday()?' vb-warn':'')+'">'+esc(short(a))+'</span>';
  const source=a=>a.sourceLabel+' · '+a.provenance.provider+' · '+a.skill.id+' v'+a.skill.version;

  // Explicit, fixed rehearsal for the original demo arms only. Never used for a signed-in company.
  function sample(r){
    const stage=activeSegment(r),end=revDay(reportToday(),-1);
    if(!demoCanRefill(r,stage)||!stage.start||stage.start>=end||stage.expEnd&&stage.expEnd<end)return [];
    const arms=stage.experimentArms.map((a,i)=>({id:'arm-'+(i+1),name:a.name,role:a.role}));
    return [{demandId:'1001',demandVersion:'demo',id:'sample',segment:2,configVersion:'demo',sourceLabel:'模拟分析',connector:'demo',
      generatedAt:new Date().toISOString(),receivedAt:new Date().toISOString(),skill:{id:'lead-quality',version:'1.0'},
      provenance:{coverage:'complete',provider:'模拟数仓',jobRef:'demo',dataThrough:end},eligibleDays:1,coveredDays:1,
      arms,scope:{startDate:end,endDate:end,excludedDates:[],placements:['周边推荐卡'],aggregation:'sid_macro_mean'},
      facts:[{key:'rate',label:'线索有效率',unit:'%',values:{'arm-1':24.1,'arm-2':25.3,'arm-3':23.8}},
        {key:'rate',label:'线索有效率',unit:'%',values:{'arm-1':24.1,'arm-2':25.3,'arm-3':23.8},aggregation:'pooled_weighted'}],
      qualityChecks:[{key:'missing',label:'无法关联',unit:'条',value:3,status:'review'}],
      inferences:['策略 B 的差异可能受关联缺口影响。'],limitations:['模拟数据，仅演示分析回传，不参与实验结论。'],
      recommendations:['先核对无法关联的线索，再比较各组。']}];
  }
  async function read(list,page,signal){
    if(demoMode)return {items:list.flatMap(sample),next:null,enabled:true};
    const url=new URL('/api/agent/v1/analysis-results',location.origin);
    url.search=new URLSearchParams({company:companyId,...(page?{demandId:list[0].id,page}:{ids:list.map(r=>r.id).join(',')})});
    const res=await fetch(url,{credentials:'same-origin',cache:'no-store',signal});
    if(!res.ok)throw Error('读取失败');
    return res.json();
  }

  function table(a){
    if(!a.facts.length)return '<p class="vb-empty">本次未收到可用指标。此前的结果可在历史记录中查看。</p>';
    return '<div class="vb-scroll" tabindex="0" role="region" aria-label="各组指标，可左右滚动"><table>'+
      '<thead><tr><th scope="col">指标与口径</th>'+a.arms.map(x=>'<th scope="col">'+esc(x.name)+'<small>'+
        (x.role==='control'?'对照':'实验')+'</small></th>').join('')+'</tr></thead><tbody>'+
      a.facts.map(f=>'<tr><th scope="row">'+esc(f.label)+'<small>'+esc(f.aggregation&&f.aggregation!==a.scope.aggregation?
        '审计 · '+methods[f.aggregation]:methods[a.scope.aggregation])+'</small></th>'+
        a.arms.map(x=>'<td>'+esc(number(f.values[x.id],f.unit))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  }
  function details(a){
    const q=a.qualityChecks.map(c=>'<span class="'+(c.status==='ok'?'':'vb-check')+'">'+esc(c.label+' '+number(c.value,c.unit)+
      (c.status==='review'?' · 需核对':c.status==='unknown'?' · 暂不能判断':''))+'</span>').join('');
    return '<div class="v-line"><div class="v-title">'+tag(a)+'<strong>'+esc(header(a))+'</strong></div>'+
      '<small>'+esc(summary(a))+'</small></div><div class="v-meta"><span>'+esc(a.scope.placements.join('、'))+'</span><span>'+
      esc(source(a))+'</span><span>生成于 '+esc(time(a.generatedAt))+'</span></div>'+
      (a.historical?'<p class="vb-check">此记录对应此前的项目状态、实验配置或授权，只供回看。</p>':'')+
      line('排除日期',a.scope.excludedDates.join('、'))+table(a)+
      (q?'<div class="vb-quality"><b>质量核查</b>'+q+'</div>':'')+
      line('局限',a.limitations.join('  '))+line('推断',a.inferences.join('  '))+line('建议',a.recommendations.join('  '))+
      '<details class="vb-provenance"><summary>查看分析依据</summary>'+
      line('覆盖日期',a.scope.coveredDates?.join('、')||(a.coveredDays?'所选范围内的全部有效日期':'暂无有效指标'))+
      line('回传时间',date(a.receivedAt)+' '+time(a.receivedAt).slice(-5)+' 北京时间')+
      line('作业引用',a.provenance.jobRef)+line('配置快照',a.configVersion)+
      '<small>结果由接入应用提供。推断与建议尚未确认，不参与原实验报告计算。</small></details>';
  }
  let controller;
  function stop(){controller?.abort();controller=null;}
  function session(node){
    stop();
    controller=new AbortController();
    const {signal}=controller,key=ProjectSpace.userKey(),hash=location.hash;
    const live=()=>!signal.aborted&&node.isConnected&&!node.closest('[hidden]')&&key===ProjectSpace.userKey()&&hash===location.hash&&allowed();
    return {signal,live};
  }
  function mount(root,row){
    const node=root.querySelector('[data-vb-slot]');
    if(!node||!eligible(row))return;
    node.hidden=false;
    const {signal,live}=session(node);
    let page=1,selected='',items=[],next=null,ticket=0;
    function paint(){
      const a=items.find(x=>x.id===selected)||items[0];
      const choices=items.map(x=>'<option value="'+esc(x.id)+'"'+(x===a?' selected':'')+'>'+esc('第 '+x.segment+' 段 · '+
        time(x.generatedAt)+' · '+x.skill.id+' · '+short(x))+'</option>').join('');
      node.innerHTML='<div class="v-line"><h2>Agent 分析'+(demoMode?' · 模拟':'')+'</h2><div class="v-tools">'+
        (items.length>1?'<select aria-label="查看历次分析">'+choices+'</select>':'')+(page>1?btn('prev','上一页'):'')+
        (next?btn('next','下一页'):'')+btn('read','重新读取')+'</div></div>'+
        (a?details(a):'<p class="v-dim">此项目还没有收到分析结果。已授权的应用回传后会在此显示。</p>');
    }
    async function load(){
      const id=++ticket;
      if(document.hidden||!live()||!rows.includes(row))return;
      if(!node.firstChild)node.innerHTML='<small role="status">正在读取分析…</small>';
      try{
        const data=await read([row],page,signal);
        if(!live()||id!==ticket)return;
        if(!data.enabled||demoMode&&!data.items.length){node.replaceChildren();node.hidden=true;return;}
        if(data.items.some(x=>!current(x,row)))throw Error();
        items=data.items;next=data.next;paint();
      }catch{
        if(live()&&id===ticket)node.innerHTML='<p role="status">未能核对本段分析，请重新读取或刷新工作台。</p>'+btn('read','重试');
      }
    }
    node.addEventListener('click',e=>{
      const key=e.target.closest('[data-vb]')?.dataset.vb;
      if(!key)return;
      page=key==='next'?next:key==='prev'?page-1:1;selected='';void load();
    },{signal});
    node.addEventListener('change',e=>{
      if(e.target.matches('select')){selected=e.target.value;paint();node.querySelector('select')?.focus();}
    },{signal});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void load();},{signal});
    queueMicrotask(load);
  }

  // Keep the brief deliberately narrower than the private reading surface.
  // No unreviewed excerpts, model assumptions, raw SIDs, links or job references in the draft.
  function digest(work,memo,a,today,error){
    const {row,lead}=work,segment=activeSegment(row).number;
    const valid=memo&&!memo.error&&memo.version===(demoMode?'demo':workspaceState.access.demandVersions?.[row.id]);
    if(!valid||a&&!current(a,row))return {work,issue:'项目版本或权限有变化，请刷新工作台后核对。'};
    const blocker=memo.items.find(n=>!n.personal&&n.kind==='blocker'&&n.state==='open'&&(!n.segment||n.segment===segment));
    const doc=ProjectWriter.docs(row).filter(d=>!d.archived&&!d.assistant&&date(d.updated)>=revDay(today,-1)&&date(d.updated)<=today)
      .sort((x,y)=>Date.parse(y.updated)-Date.parse(x.updated))[0];
    const follow=lead?[lead.date,lead.text].filter(Boolean).join(' · '):'';
    const fact=a&&first(a),measurement=fact?literal(a,fact):'';
    const checks=a?.qualityChecks.filter(c=>c.status!=='ok').map(c=>c.label+' '+number(c.value,c.unit))||[];
    const limits=a?[...checks,...a.limitations].join('。'):'';
    const lines=[row.title+' · '+row.state,
      a&&[short(a),header(a),a.scope.placements.join('、'),summary(a),a.sourceLabel].join(' · '),
      a?.scope.excludedDates.length&&'排除日　'+a.scope.excludedDates.join('、'),
      measurement,limits&&'需核对　'+limits,blocker&&'阻塞记录　'+blocker.text,follow&&'下一步　'+follow,
      doc&&'近期文档　'+doc.title+' v'+doc.version].filter(Boolean);
    return {work,a,issue:error?'分析读取失败，请重试。':'',blocker,doc,follow,measurement,limits,lines};
  }
  function briefItem(item){
    const {work:{row,due},a,issue,blocker,doc,follow,measurement,limits}=item;
    const actions=ProjectIntake.button(row)+ProjectInbox.launch(row,true)+(row.state==='实验中'||a?
      anchor(row,'experiments','实验与分析'):anchor(row,'follow','查看跟进'));
    return '<article class="vb-row"><div class="vb-project">'+
      '<div class="v-title">'+anchor(row,'',row.title,'vb-name')+pill(row.state,states,stateColors)+'</div>'+
      '<small>AD-'+row.id+' · '+esc(demandOwnerText(row))+'</small></div><div class="vb-content">'+
      (issue?'<div class="vb-check">'+esc(issue)+'</div>':'')+
      (a?'<div class="vb-caption">'+tag(a)+'<span>'+esc(header(a))+'</span></div>'+
        (measurement?'<strong class="vb-result">'+esc(measurement)+'</strong>':'')+
        '<small>'+esc(summary(a)+' · '+a.scope.placements.join('、')+' · '+a.sourceLabel)+'</small>'+
        (a.scope.excludedDates.length?line('排除日',a.scope.excludedDates.join('、')):'')+line('需核对',limits):
        row.state==='实验中'&&!issue?'<small>本段暂无回传分析</small>':'')+
      (blocker?'<div class="vb-line"><b>阻塞记录</b>'+anchor(row,'memory/'+blocker.id,blocker.text)+'</div>':'')+
      (follow?'<div class="vb-line"><b class="'+(due?'vb-check':'')+'">下一步</b>'+anchor(row,'follow',follow)+'</div>':'')+
      (doc?'<div class="vb-line"><b>近期文档</b>'+anchor(row,'docs/'+doc.id,doc.title+' v'+doc.version)+'</div>':'')+
      (!a&&!issue&&!blocker&&!follow&&!doc&&row.state!=='实验中'?'<small>暂无新的跟进安排</small>':'')+
      '</div><div class="v-tools vb-actions">'+actions+'</div></article>';
  }

  function board(root){
    root.innerHTML=back();
    if(!allowed())return;
    const size=12,today=reportToday(),work=projectProgress.list(rows,feedbackRecords(),today).filter(w=>eligible(w.row))
      .sort((x,y)=>Number(y.due)-Number(x.due)||Number(y.row.state==='实验中')-Number(x.row.state==='实验中'));
    root.insertAdjacentHTML('beforeend','<div class="v-line v-lead"><div><h1>早间简报'+(demoMode?' <small>模拟</small>':'')+'</h1>'+
      '<p>'+esc(today)+' · 北京时间 · 仅共享项目，优先显示到期待办</p></div><div class="v-tools">'+
      btn('read','重新读取','outline')+btn('copy','复制本页简报','primary',true)+'</div></div>'+
      '<section class="v-card vb-board"><div class="v-line"><div class="v-tools">'+
      '<select aria-label="简报项目范围"><option value="all">全部在办</option><option value="running">实验中</option>'+
      '<option value="due">今天及逾期</option></select><small data-vb-count></small></div><div class="v-tools" data-vb-pager></div></div>'+
      '<div role="status" data-vb-status></div><div data-vb-content></div></section>');
    const node=root.querySelector('.vb-board'),{signal,live}=session(node);
    const copy=root.querySelector('[data-vb=copy]'),content=node.querySelector('[data-vb-content]'),info=node.querySelector('[data-vb-status]');
    let page=0,seq=0,draft='';
    async function refresh(copying=false){
      if(!live()||document.hidden)return;
      if(today!==reportToday())return ProjectSpace.render();
      const ticket=++seq,mode=node.querySelector('select').value;
      const chosen=work.filter(w=>mode==='running'?w.row.state==='实验中':mode==='due'?w.due:true);
      const subset=chosen.slice(page*size,(page+1)*size),list=subset.map(w=>w.row);
      const safe=()=>live()&&ticket===seq&&!document.hidden&&list.every(r=>rows.includes(r)&&eligible(r));
      copy.disabled=true;
      node.querySelector('[data-vb-count]').textContent=chosen.length+' 个项目';
      node.querySelector('[data-vb-pager]').innerHTML=chosen.length<=size?'':btn('prev','上一页','v-link',!page)+
        '<small>'+(page+1)+' / '+Math.ceil(chosen.length/size)+'</small>'+btn('next','下一页','v-link',(page+1)*size>=chosen.length);
      if(!list.length){content.innerHTML='';info.textContent='当前范围暂无在办的共享项目。';return;}
      info.textContent=copying?'正在核对项目版本和最新结果…':'正在核对实验与项目记录…';
      if(!copying)content.replaceChildren();
      const [analyses,memory]=await Promise.allSettled([read(list,null,signal),FlowMemoryStore.attention(list,signal)]);
      if(!safe())return;
      const data=analyses.value,notes=memory.value;
      if(!notes){info.textContent='项目记录暂不可用，请重新读取。';content.replaceChildren();return;}
      const items=subset.map(w=>digest(w,notes.find(n=>n.demand===w.row.id),
        data?.items.find(a=>a.demandId===String(w.row.id)),today,!data));
      const count=items.filter(i=>i.a).length;
      const next=[(demoMode?'模拟 · ':'')+'项目简报 · '+today, ...items.map(i=>i.lines?.join('\n'))].join('\n\n');
      content.innerHTML=items.map(briefItem).join('');
      const invalid=items.some(i=>i.issue);
      info.textContent=invalid?'部分记录未核对，暂不可复制。':(data.enabled?'本页 '+count+' 个项目有本段分析。':'尚未启用分析应用。')+
        '显示最新分析的第一项指标。复制时省略待收录原文、推断和建议。';
      copy.disabled=invalid;
      if(copying&&!invalid){
        if(next!==draft)info.textContent='内容有更新，请核对后再复制。';
        else try{await navigator.clipboard.writeText(next);if(safe())info.textContent='本页简报已复制，未向群聊发送。';}
        catch{if(safe()){
          info.textContent='浏览器未允许复制，可选中下方简报手动复制。';
          const field=document.createElement('textarea');field.readOnly=true;field.value=next;field.rows=6;
          field.setAttribute('aria-label','简报文本');info.append(field);field.select();
        }}
      }
      if(safe())draft=next;
    }
    root.addEventListener('click',e=>{
      const button=e.target.closest('[data-vb]');
      if(!button||!live())return;
      const op=button.dataset.vb;
      if(op==='prev')page--;if(op==='next')page++;
      if(op==='read')void ProjectInbox.refreshCounts();
      void refresh(op==='copy');
    },{signal});
    node.querySelector('select').addEventListener('change',()=>{page=0;void refresh();},{signal});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();},{signal});
    document.addEventListener('project-memory-changed',e=>{
      if(e.detail?.key===ProjectSpace.userKey()&&work.some(w=>w.row.id===e.detail.id))void refresh();
    },{signal});
    // The workspace removes its loading mask at the end of the initial render.
    queueMicrotask(()=>void refresh());
  }
  return {link,slot,board,mount,stop};
})();
