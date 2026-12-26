'use strict';
// Analysis is read-only. Saving a personal decision is a separate, explicit journal action.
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
  const period=a=>a.scope.startDate===a.scope.endDate?a.scope.startDate:a.scope.startDate+' 至 '+a.scope.endDate;
  const summary=a=>a.coveredDays+'/'+a.eligibleDays+' 天 · '+(a.provenance.dataThrough?'数据截至 '+a.provenance.dataThrough:'产出日期未确认');
  const number=(v,unit)=>v===null?'缺失':v.toLocaleString('zh-CN',{maximumFractionDigits:6})+(unit==='%'?'':' ')+unit;
  const literal=(a,f,title)=>(title===f.label?'':f.label+'　')+a.arms.map(x=>x.name+' '+number(f.values[x.id],f.unit)).join(' / ');
  const header=a=>'第 '+a.segment+' 段 · '+period(a)+' · '+methods[a.scope.aggregation];
  const first=a=>a.facts.find(f=>!f.aggregation||f.aggregation===a.scope.aggregation);
  const current=(a,row)=>a&&a.demandId===String(row.id)&&a.demandVersion&&a.demandVersion===(demoMode?'demo':workspaceState.access.demandVersions?.[row.id])&&
    (a.historical||a.segment===activeSegment(row).number);
  const label=q=>q.question.origin==='skill'?first(q.latestAttempt)?.label||q.question.label:q.question.label;
  const short=(a,status)=>[a.historical?'历史配置':date(a.generatedAt)!==reportToday()?'此前回传':'',
    status==='needs_review'?'待复核':a.provenance.coverage==='complete'?'已出数':coverage[a.provenance.coverage]].filter(Boolean).join(' · ');
  function tag(a,status){
    const tone=a.provenance.coverage==='pending'?' vb-wait':
      a.historical||status==='needs_review'||a.provenance.coverage!=='complete'||date(a.generatedAt)!==reportToday()?' vb-warn':'';
    return '<span class="vb-tag'+tone+'">'+esc(short(a,status))+'</span>';
  }
  const dimensionLabels={primaryMetric:'主指标',skillVersion:'方法版本',provider:'数据来源',startDate:'开始日',
    endDate:'截止日',aggregation:'汇总方式',excludedDates:'排除日',placements:'版位',armIds:'分组',metrics:'指标或单位'};
  const reference=q=>q&&q.latestValidResult?.id!==q.latestAttempt.id&&(q.latestValidResult||q.otherScopeResult);
  const source=a=>a.sourceLabel+' · '+a.provenance.provider+' · '+a.skill.id+' v'+a.skill.version;

  // Explicit, fixed rehearsal for the original demo arms only. Never used for a signed-in company.
  function sample(r){
    const stage=activeSegment(r),end=revDay(reportToday(),-1);
    if(!demoCanRefill(r,stage)||!stage.start||stage.start>=end||stage.expEnd&&stage.expEnd<end)return [];
    const arms=stage.experimentArms.map((a,i)=>({id:'arm-'+(i+1),name:a.name,role:a.role}));
    const at=new Date(reportToday()+'T00:00:00+08:00').toISOString();
    const base={demandId:'1001',demandVersion:'demo',id:'quality',segment:2,configVersion:'demo',sourceLabel:'模拟分析',connector:'demo',
      generatedAt:at,receivedAt:at,skill:{id:'lead-quality',version:'1.0'},
      provenance:{coverage:'complete',provider:'模拟数仓',jobRef:'demo',dataThrough:end},eligibleDays:1,coveredDays:1,
      arms,scope:{startDate:end,endDate:end,excludedDates:[],placements:['周边推荐卡'],aggregation:'sid_macro_mean'},
      qualityChecks:[],inferences:[],limitations:[],recommendations:[]};
    const metric=(key,label,unit,values)=>({key,label,unit,values:Object.fromEntries(arms.map((a,i)=>[a.id,values[i]]))});
    const validity=metric('rate','线索有效率','%',[24.1,25.3,23.8]);
    const quality={...base,facts:[validity,{...validity,aggregation:'pooled_weighted'}],
      qualityChecks:[{key:'missing',label:'无法关联',unit:'条',value:3,status:'review'}],
      inferences:['策略 B 的差异可能受关联缺口影响。'],limitations:['3 条线索未关联。模拟数据不参与实验结论。'],
      recommendations:['先核对无法关联的线索，再比较各组。']};
    const spend={...base,id:'spend',facts:[metric('spend','日均消耗','元',[825,872,844])]};
    const earlier={...base,id:'clicks-previous',facts:[metric('clicks','点击','次',[112,123,116])]};
    const wait={...base,id:'clicks',coveredDays:0,facts:[],provenance:{...base.provenance,coverage:'pending',dataThrough:null},
      limitations:['正在核对点击分区，暂不引用上次结果。']};
    return [[quality,'线索有效率','needs_review'],[spend,'消耗变化','ready'],[wait,'点击变化','pending',earlier]].map(([a,name,status,old])=>{
      // Never resolve a previous day's demo receipt against today's numbers.
      const question={id:a.id,label:name},prefix='demo-'+end+'-';
      const latestAttempt={...a,id:prefix+a.id,question,status,currentAttempt:true};
      const previous=old&&{...old,id:prefix+old.id,question,status:'ready',currentAttempt:false};
      return {key:a.id,demandId:a.demandId,question,status,attemptCount:old?2:1,latestAttempt,
        latestValidResult:previous||(status==='ready'?latestAttempt:null),previous};
    });
  }
  async function read(list,params,signal){
    if(demoMode){
      const cards=list.flatMap(sample);
      let items=cards;
      if(params.view==='history'){
        items=cards.filter(q=>!params.focus||params.focus===q.latestAttempt.id).flatMap(q=>[q.latestAttempt,q.previous])
          .filter(a=>a&&(!params.receipt||params.receipt===a.id));
      }
      return {items,next:null,enabled:true,totals:{1001:cards.length}};
    }
    const url=new URL('/api/agent/v1/analysis-results',location.origin);
    url.search=new URLSearchParams({company:companyId,...params});
    const res=await fetch(url,{credentials:'same-origin',cache:'no-store',signal});
    if(!res.ok)throw Error('读取失败');
    const result=await res.json();
    if(result.company!==companyId||result.view!==params.view)throw Error('分析空间或视图不匹配');
    return result;
  }

  async function linked(row,receipt,topic=false){
    if(!eligible(row))throw Error('当前项目无法查看关联分析。');
    const data=await read([row],{view:'history',demandId:String(row.id),[topic?'focus':'receipt']:receipt});
    const a=data.items[0];
    if(!a||!current(a,row)||(topic?!a.currentAttempt:a.id!==receipt))throw Error('分析已变化，请刷新项目后核对。');
    return a;
  }
  async function compareDecision(row,note){
    if(demoMode||!eligible(row)||row.state!=='实验中')throw Error();
    const key=ProjectSpace.userKey(),url=new URL('/api/agent/v1/projects/'+row.id+'/decision-review',location.origin);
    url.search=new URLSearchParams({company:companyId,thread:note.id,version:note.version});
    const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(key!==ProjectSpace.userKey()||data.company!==companyId||data.demandId!==String(row.id)||
        data.note?.id!==note.id||data.note.version!==note.version||data.demandVersion!==workspaceState.access.demandVersions?.[row.id]||
        data.comparison?.original?.id!==note.analysisReceipt||data.comparison.segment!==activeSegment(row).number)throw Error();
    return data.comparison;
  }
  const demoCurrent=(row,receipt)=>demoMode&&eligible(row)&&sample(row).some(q=>q.latestAttempt.id===receipt);
  function table(a){
    if(!a.facts.length)return '<p class="vb-empty">'+(a.provenance.coverage==='pending'?'等待上游产出，暂时没有可展示的指标。':'数据已产出，所选范围内没有可用指标。')+'</p>';
    return '<div class="vb-scroll" tabindex="0" role="region" aria-label="各组指标，可左右滚动"><table>'+
      '<thead><tr><th scope="col">指标与口径</th>'+a.arms.map(x=>'<th scope="col">'+esc(x.name)+'<small>'+
        (x.role==='control'?'对照':'实验')+'</small></th>').join('')+'</tr></thead><tbody>'+
      a.facts.map(f=>'<tr><th scope="row">'+esc(f.label)+'<small>'+esc(f.aggregation&&f.aggregation!==a.scope.aggregation?
        '审计 · '+methods[f.aggregation]:methods[a.scope.aggregation])+'</small></th>'+
        a.arms.map(x=>'<td>'+esc(number(f.values[x.id],f.unit))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  }
  function details(a,status,showStatus){
    const q=a.qualityChecks.map(c=>'<span class="'+(c.status==='ok'?'':'vb-check')+'">'+esc(c.label+' '+number(c.value,c.unit)+
      (c.status==='review'?' · 需核对':c.status==='unknown'?' · 暂不能判断':''))+'</span>').join('');
    return '<div class="v-line"><div class="v-title">'+(showStatus?tag(a,status):'')+'<strong>'+esc(header(a))+'</strong></div>'+
      '<small>'+esc(summary(a))+'</small></div><div class="v-meta"><span>'+esc(a.scope.placements.join('、'))+'</span><span>'+
      esc(source(a))+'</span><span>生成于 '+esc(time(a.generatedAt))+'</span></div>'+
      (a.historical?'<p class="vb-check">此记录对应此前的项目状态、实验配置或授权，只供回看。</p>':'')+
      line('排除日期',a.scope.excludedDates.join('、'))+table(a)+
      (q?'<div class="vb-quality"><b>质量核查</b>'+q+'</div>':'')+
      line('局限',a.limitations.join('  '))+line('推断',a.inferences.join('  '))+line('建议',a.recommendations.join('  '))+
      '<details class="vb-provenance"><summary>查看分析依据</summary>'+
      line('覆盖日期',a.scope.coveredDates?.join('、')||(a.coveredDays?'所选范围内的全部有效日期':'暂无有效指标'))+
      line('回传时间',date(a.receivedAt)+' '+time(a.receivedAt).slice(-5)+' 北京时间')+
      (!q?line('质量核查','本次未提供核查项，无法据此判断实验有效性。'):'')+
      line('分析回执',a.id)+line('作业引用',a.provenance.jobRef)+line('配置快照',a.configVersion)+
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
  function mount(root,row,target){
    const node=root.querySelector('[data-vb-slot]');
    if(!node||!eligible(row))return;
    node.hidden=false;
    const {signal,live}=session(node),demandId=String(row.id);
    let page=1,active=target?.startsWith('q-')?target.slice(2):'',ticket=0;
    let cards=[],next=null,mode='current',records=[],historyPage=1,more=null,selected='',notice='';
    const chosen=()=>cards.find(q=>q.key===active);
    const safe=()=>live()&&!document.hidden&&rows.includes(row)&&eligible(row);
    function paint(){
      const q=chosen(),past=mode!=='current';
      const a=past?(records.find(x=>x.id===selected)||records[0]):q?.latestAttempt;
      const ref=reference(q),changed=ref?.differences?.map(k=>dimensionLabels[k]||k).join('、');
      const prior=ref&&(q.otherScopeResult?'其他口径，仅供回看'+(changed?' · '+changed+'不同':''):'上次同口径结果');
      const controls=mode==='current'?
        (q?.attemptCount>1?btn('topic','本题记录 · '+q.attemptCount):'')+btn('all','全部历史')+btn('read','重新读取'):
        btn('read','返回当前分析');
      const choices=records.map(x=>'<option value="'+esc(x.id)+'"'+(x===a?' selected':'')+'>'+esc('第 '+x.segment+' 段 · '+
        time(x.generatedAt)+' · '+(x.question?.label||x.skill.id)+' · '+short(x,x.status))+'</option>').join('');
      const history=past?'<div class="vb-past"><div class="v-line"><strong>'+
        esc(mode==='reference'?prior:mode==='topic'?label(q)+' · 历次记录':'全部分析记录')+'</strong><div class="v-tools">'+
        (records.length>1?'<select aria-label="查看历次分析">'+choices+'</select>':'')+(historyPage>1?btn('prev','上一页'):'')+
        (more?btn('next','下一页'):'')+'</div></div>'+
        (a?'<small>'+esc((a.question?.label||a.skill.id)+' · '+date(a.generatedAt)+' '+time(a.generatedAt).slice(-5)+' 北京时间')+
          ' · 正在回看独立回执，不替换当前结果。</small>':'')+'</div>':'';
      const sources=new Set(cards.map(c=>source(c.latestAttempt)));
      const selector=!past&&cards.length>1?'<div class="vb-choices" role="group" aria-label="分析问题">'+cards.map(c=>
        '<button type="button" data-vb-question="'+esc(c.key)+'" aria-pressed="'+(c===q)+'"><b>'+esc(label(c))+
        '</b>'+tag(c.latestAttempt,c.status)+(sources.size>1?'<small>'+esc(source(c.latestAttempt))+'</small>':'')+'</button>').join('')+'</div>':'';
      node.innerHTML='<div class="v-line"><h2>Agent 分析'+(demoMode?' · 模拟':'')+(!past&&cards.length===1?' · '+esc(label(q)):'')+'</h2><div class="v-tools">'+
        (!past&&page>1?btn('prev','上页问题'):'')+(!past&&next?btn('next','更多问题'):'')+controls+'</div></div>'+
        (notice?'<p class="vb-check" role="status">'+esc(notice)+'</p>':'')+selector+history+
        (a?details(a,past?a.status:q.status,!selector):'<p class="v-dim">'+(past?'暂无分析记录。':'本段尚未收到分析。以前的回传可在“全部历史”中查看。')+'</p>')+
        (!past&&ref?'<div class="vb-reference"><small>'+esc(prior+' · '+time(ref.generatedAt)+' 北京时间')+
          '</small>'+btn('reference',q.otherScopeResult?'查看其他口径':'查看上次结果')+'</div>':'')+
        (a&&!past&&row.state==='实验中'?'<div class="vb-commit"><small>可从项目手记回查本次分析</small>'+
          '<button type="button" class="outline" data-vb="record" aria-haspopup="dialog">记决定与下一步</button></div>':'');
    }
    async function load(action='read'){
      if(!safe())return;
      const id=++ticket,q=chosen(),prior=reference(q);
      const history=['topic','reference','all'].includes(action);
      const params={view:history?'history':'questions',demandId,page:history?historyPage:page};
      if(action==='topic')params.focus=q.latestAttempt.id;
      if(action==='reference')params.receipt=prior.id;
      node.setAttribute('aria-busy','true');
      node.innerHTML='<small role="status">正在核对分析…</small>';
      try{
        const data=await read([row],params,signal);
        if(!safe()||id!==ticket)return;
        if(!data.enabled||demoMode&&!data.items.length){node.replaceChildren();node.hidden=true;return;}
        notice='';
        if(history){
          if(data.items.some(x=>!current(x,row))||action==='reference'&&
            (data.items.length!==1||data.items[0].id!==prior.id||data.items[0].historical))throw Error();
          if(action==='topic'&&historyPage===1&&data.items[0]?.id!==q.latestAttempt.id)return load();
          selected='';records=data.items;more=data.next;mode=action;
        }else{
          if(data.items.some(c=>!current(c.latestAttempt,row)||c.latestAttempt.historical))throw Error();
          cards=data.items.map(item=>({...item,reviewEnabled:data.reviewEnabled===true}));next=data.next;mode='current';records=[];
          if(active&&!chosen())notice='刚才的问题已不在本页，请核对问题列表或查看全部历史。';
          active=chosen()?.key||cards[0]?.key||'';
        }
        node.hidden=false;paint();
        if(action==='open'&&target&&chosen())node.scrollIntoView({block:'nearest'});
        if(!history)return chosen();
      }catch{
        if(live()&&id===ticket)node.innerHTML='<p role="status">未能核对本段分析，请重新读取或刷新工作台。</p>'+btn('read','重试');
      }finally{if(id===ticket)node.removeAttribute('aria-busy');}
    }
    // The open decision form and the underlying list share one foreground read.
    let foreground;
    const refresh=()=>foreground??=load().finally(()=>{foreground=null;});
    node.addEventListener('click',e=>{
      const choice=e.target.closest('[data-vb-question]');
      if(choice&&safe()){
        active=choice.dataset.vbQuestion;notice='';paint();
        node.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
        return;
      }
      const key=e.target.closest('[data-vb]')?.dataset.vb;
      if(!key||!safe())return;
      if(key==='record'){
        if(mode==='current'&&chosen())ProjectAnalysisNotes.capture(row,chosen(),signal,refresh);
        return;
      }
      if(key==='prev'||key==='next'){
        if(mode==='current'){page=key==='next'?next:page-1;active='';}
        else historyPage=key==='next'?more:historyPage-1;
        void load(mode);
      }else{historyPage=1;void load(key);}
    },{signal});
    node.addEventListener('change',e=>{
      if(safe()&&e.target.matches('select')){selected=e.target.value;paint();node.querySelector('select')?.focus();}
    },{signal});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();},{signal});
    queueMicrotask(()=>void load('open'));
  }

  // Keep the brief deliberately narrower than the private reading surface.
  // No unreviewed excerpts, model assumptions, raw SIDs, links or job references in the draft.
  function resultLine(card){
    const a=card.latestAttempt,f=first(a),measurement=f?literal(a,f,label(card)):'';
    const checks=a.qualityChecks.filter(c=>c.status!=='ok')
      .map(c=>c.label+' '+number(c.value,c.unit)+(c.status==='unknown'?'（暂不能判断）':''));
    const limits=[...checks,...a.limitations].join('。'),note=a.provenance.coverage==='pending'?'进度':'需核对';
    const caption=[label(card),short(a,card.status),header(a),a.scope.placements.join('、'),summary(a),source(a),
      '生成于 '+time(a.generatedAt)].join(' · ');
    const lines=[caption,a.scope.excludedDates.length&&'排除日　'+a.scope.excludedDates.join('、'),
      measurement,limits&&note+'　'+limits].filter(Boolean);
    return {a,card,measurement,checks,limits,note,lines};
  }
  function digest(work,memo,data,today){
    const {row,lead}=work,segment=activeSegment(row).number;
    const valid=memo&&!memo.error&&memo.version===(demoMode?'demo':workspaceState.access.demandVersions?.[row.id]);
    const cards=data?.items.filter(c=>c.demandId===String(row.id))||[];
    if(!valid||cards.some(c=>!current(c.latestAttempt,row)||c.latestAttempt.historical))
      return {work,results:[],issue:'项目版本或权限有变化，请刷新工作台后核对。'};
    const blocker=memo.items.find(n=>!n.personal&&n.kind==='blocker'&&n.state==='open'&&(!n.segment||n.segment===segment));
    const doc=ProjectWriter.docs(row).filter(d=>!d.archived&&!d.assistant&&date(d.updated)>=revDay(today,-1)&&date(d.updated)<=today)
      .sort((x,y)=>Date.parse(y.updated)-Date.parse(x.updated))[0];
    const follow=lead?[lead.date,lead.text].filter(Boolean).join(' · '):'';
    const results=cards.map(resultLine),more=(data?.totals[row.id]||0)-cards.length;
    const extra=more>0?'另有 '+more+' 个分析问题未列入本页，进入实验与分析查看。':'';
    const lines=[row.title+' · '+row.state,...results.flatMap(r=>r.lines),extra,blocker&&'阻塞记录　'+blocker.text,
      follow&&'下一步　'+follow,doc&&'近期文档　'+doc.title+' v'+doc.version].filter(Boolean);
    return {work,results,extra,issue:data?'':'分析读取失败，请重试。',blocker,doc,follow,lines};
  }
  function briefItem(item){
    const {work:{row,due},results,issue,extra,blocker,doc,follow}=item;
    const actions=ProjectIntake.button(row)+ProjectInbox.launch(row,true)+(row.state==='实验中'||results.length?
      anchor(row,'experiments','实验与分析'):anchor(row,'follow','查看跟进'));
    const panel=results.map(({a,card,measurement,limits,note})=>'<section class="vb-measurement"><div class="vb-caption">'+
      anchor(row,'experiments/q-'+card.key,label(card))+tag(a,card.status)+'<span>'+esc(header(a))+'</span></div>'+
      (measurement?'<strong class="vb-result">'+esc(measurement)+'</strong>':'')+
      '<small>'+esc(summary(a)+' · '+a.scope.placements.join('、')+' · '+a.sourceLabel+' · '+time(a.generatedAt))+'</small>'+
      (a.scope.excludedDates.length?line('排除日',a.scope.excludedDates.join('、')):'')+line(note,limits)+'</section>').join('');
    return '<article class="vb-row"><div class="vb-project">'+
      '<div class="v-title">'+anchor(row,'',row.title,'vb-name')+pill(row.state,states,stateColors)+'</div>'+
      '<small>AD-'+row.id+' · '+esc(demandOwnerText(row))+'</small></div><div class="vb-content">'+
      (issue?'<div class="vb-check">'+esc(issue)+'</div>':'')+
      (panel||(row.state==='实验中'&&!issue?'<small>本段暂无回传分析</small>':''))+
      (extra?anchor(row,'experiments',extra):'')+
      (blocker?'<div class="vb-line"><b>阻塞记录</b>'+anchor(row,'memory/'+blocker.id,blocker.text)+'</div>':'')+
      (follow?'<div class="vb-line"><b class="'+(due?'vb-check':'')+'">下一步</b>'+anchor(row,'follow',follow)+'</div>':'')+
      (doc?'<div class="vb-line"><b>近期文档</b>'+anchor(row,'docs/'+doc.id,doc.title+' v'+doc.version)+'</div>':'')+
      (!results.length&&!issue&&!blocker&&!follow&&!doc&&row.state!=='实验中'?'<small>暂无新的跟进安排</small>':'')+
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
      const [analyses,memory]=await Promise.allSettled([read(list,{view:'questions',ids:list.map(r=>r.id).join(',')},signal),FlowMemoryStore.attention(list,signal)]);
      if(!safe())return;
      const data=analyses.value,notes=memory.value;
      if(!notes){info.textContent='项目记录暂不可用，请重新读取。';content.replaceChildren();return;}
      const items=subset.map(w=>digest(w,notes.find(n=>n.demand===w.row.id),data,today));
      const count=items.filter(i=>i.results.length).length;
      const receipts=items.flatMap(i=>i.results.map(r=>r.a.id));
      const next=[(demoMode?'模拟 · ':'')+'项目简报 · '+today, ...items.map(i=>i.lines?.join('\n'))].join('\n\n');
      content.innerHTML=items.map(briefItem).join('');
      const invalid=items.some(i=>i.issue);
      info.textContent=invalid?'部分记录未核对，暂不可复制。':(data.enabled?'本页 '+count+' 个项目有本段分析。':'尚未启用分析应用。')+
        '每个项目最多列 4 个问题，各取最新回传的第一项主口径指标。复制不含推断和建议。';
      copy.disabled=invalid;
      const signature=JSON.stringify([next,receipts]);
      if(copying&&!invalid){
        if(signature!==draft)info.textContent='内容有更新，请核对后再复制。';
        else try{await navigator.clipboard.writeText(next);if(safe())info.textContent='本页简报已复制，未向群聊发送。';}
        catch{if(safe()){
          info.textContent='浏览器未允许复制，可选中下方简报手动复制。';
          const field=document.createElement('textarea');field.readOnly=true;field.value=next;field.rows=6;
          field.setAttribute('aria-label','简报文本');info.append(field);field.select();
        }}
      }
      if(safe())draft=signature;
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
  return {link,slot,board,mount,stop,eligible,linked,demoCurrent,details,resultLine,tag,header,summary,label,
    compareDecision,number,methods,coverage,dimensionLabels};
})();
