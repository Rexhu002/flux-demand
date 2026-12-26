'use strict';
// A correction is a human amendment to an exact, previously cited result.
// Nothing in this view creates a data job, a new grant or a rollout command.
globalThis.ProjectCorrections=(()=>{
  const available=row=>!demoMode&&workspaceState.access?.historyCorrections===true&&
    !!workspaceState.access.managementRole&&(!row||row.state==='已结束'&&!row.archived&&ProjectHistory.shared(row));
  const slot=row=>available(row)?'<section class="v-card vc-panel" data-vc-panel hidden></section>':'';
  const pretty=at=>Number.isFinite(Date.parse(at))?ProjectHistory.pretty(at):'';
  const action=(name,text,cls='v-link')=>'<button type="button" class="'+cls+'" data-vc="'+name+'">'+esc(text)+'</button>';
  const link=(url,text)=>'<a class="v-link" href="'+esc(url)+'">'+esc(text)+'</a>';
  const route=n=>ProjectSpace.path({id:n.demandId},'follow','c-'+n.thread+'-'+n.version);
  const memory=n=>ProjectSpace.path({id:n.demandId},'memory',n.thread,n.version);
  const pending=n=>n.active&&n.revision>0&&!n.outcome;
  const muted=n=>Date.parse(n.mutedUntil)>Date.now();
  const outcome={maintain:'已维持原决定',withdraw:'已撤回原决定',supersede:'已替代原决定'};
  const names={candidate:'导入订正候选',revise:'补充订正',maintain:'维持原决定',withdraw:'撤回原决定',supersede:'替代原决定'};
  const state=n=>outcome[n.outcome]||(!n.active?'历史版本':pending(n)?'依据已变，待复核':'当时依据');
  const badge=n=>'<span class="v-badge'+(pending(n)?' vc-warning':'')+'">'+state(n)+'</span>';
  const tools=s=>'<div class="v-tools">'+s+'</div>';
  const pager=(prev,next,page,more)=>page===1&&!more?'':tools((page>1?action(prev,'上一页'):'')+
    '<small>第 '+page+' 页</small>'+(more?action(next,'下一页'):''));
  function list(result,page,inbox=false){
    const count=result.total;
    const content=result.items.map(n=>'<div class="vh-line vc-item"><div>'+
      (inbox?'<strong>'+esc(n.title)+'</strong> ':badge(n))+
      '<small>第 '+n.segment+' 段 · '+esc(n.provider)+(n.revision?' · 订正 '+n.revision+' · '+pretty(n.correctedAt):'')+
      (pending(n)&&n.mine&&muted(n)?n.mutedUntil.startsWith('9999')?' · 已忽略本次':' · 已暂缓':'')+'</small>'+
      '<p>'+esc(n.text.length>120?n.text.slice(0,120)+'…':n.text)+'</p></div>'+
      link(route(n),pending(n)?'核对变化':'查看依据')+'</div>').join('');
    return '<div class="v-line"><h2>'+(inbox?'结项后待复核':'结项依据')+(count?' · '+count:'')+'</h2>'+
      pager('prev','next',page,result.next)+'</div>'+content+
      (count?'':page>1?'<small>当前页没有记录，请返回上一页。</small>':
        '<small>未保留可核对的当时依据，或当前无权查看。仅列出曾引用授权分析回执的共享决定。</small>');
  }

  let current;
  function stop(){current?.abort();current=undefined;}
  function refresh(){current?.refresh?.();}
  function begin(host,row){
    stop();
    const key=ProjectSpace.userKey(),ctrl=current=new AbortController(),signal=ctrl.signal;
    const live=()=>!signal.aborted&&host.isConnected&&key===ProjectSpace.userKey()&&available(row);
    const visible=()=>live()&&!document.hidden;
    // Avoid public or persistent caches. Nothing except the project number is
    // used to invalidate other views. Reauthorize on return from background.
    function watch(read,hide,delay){
      ctrl.refresh=()=>{if(visible())read();};
      const clear=()=>{hide();host.replaceChildren();host.hidden=true;};
      document.addEventListener('visibilitychange',()=>document.hidden?clear():ctrl.refresh(),{signal});
      document.addEventListener('project-memory-changed',e=>{
        if(e.detail?.key===key&&(!row||row.id===e.detail.id))ctrl.refresh();
      },{signal});
      window.addEventListener('pagehide',clear,{signal});
      window.addEventListener('pageshow',e=>{if(e.persisted)ctrl.refresh();},{signal});
      if(delay){
        const timer=setInterval(()=>live()?ctrl.refresh():ctrl.abort(),delay);
        signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
      }
      ctrl.refresh();
    }
    return {key,signal,visible,watch};
  }
  function inbox(root,summary=false,notify){
    const host=root.querySelector(summary?'[data-vc-count]':'[data-vc-panel]');
    if(!host||!available())return;
    const watcher=begin(host);
    let page=1,turn=0;
    async function read(){
      const ticket=++turn;
      const url=new URL('/api/project-memory',location.origin);
      url.search=new URLSearchParams({company:companyId,view:'corrections',inbox:1,...(summary?{count:notify?'projects':1}:{page})});
      try{
        const res=await fetch(url,{credentials:'same-origin',cache:'no-store',signal:watcher.signal});
        if(!res.ok)throw Error();
        const result=await res.json();
        if(!watcher.visible()||ticket!==turn)return;
        notify?.(result);
        if(!result.enabled||!result.total&&page===1){host.hidden=true;host.replaceChildren();return;}
        if(summary)host.textContent=result.total+' 条结项复核';
        else{
          const markup=list(result,page,true);
          if(markup!==host.innerHTML)host.innerHTML=markup;
        }
        host.hidden=false;
      }catch{
        if(watcher.visible()&&ticket===turn){
          notify?.({error:true});
          host.hidden=summary;
          host.innerHTML=summary?'':'<small>结项复核暂时无法核对。</small> '+action('retry','重试');
        }
      }
    }
    if(!summary)host.onclick=e=>{
      const b=e.target.closest('[data-vc]');
      if(!b||!watcher.visible())return;
      page=Math.max(1,page+(b.dataset.vc==='prev'?-1:b.dataset.vc==='next'?1:0));
      void read();
    };
    watcher.watch(read,()=>{turn++;},30000);
  }

  function fmt(n){
    if(!Number.isFinite(n))return '缺失';
    if(n&&Math.abs(n)<.01)return n.toPrecision(3);
    return n.toLocaleString('zh-CN',{maximumFractionDigits:2});
  }
  function ratio(values,basis,arm){
    const controls=basis.arms.filter(a=>a.role==='control'),v=values[arm.id];
    if(controls.length!==1||arm.role!=='treatment')return null;
    const c=values[controls[0].id];
    if(!Number.isFinite(c)||!Number.isFinite(v)||c<=0)return NaN;
    return (v-c)/c*100;
  }
  const percent=n=>(Math.abs(n)<.005&&n!==0?(n>0?'+':'−')+'<0.01':(n>0?'+':'')+n.toFixed(2))+'%';
  function relative(values,basis,arm){
    const delta=ratio(values,basis,arm);
    if(delta===null)return '';
    if(!Number.isFinite(delta))return '<small>相对变化不可算</small>';
    return '<small class="'+(delta>0?'vc-up':delta<0?'vc-down':'')+'">'+esc(percent(delta))+'</small>';
  }
  function highlights(a,facts){
    const changes=[];
    for(const f of facts)for(const arm of a.arms){
      const old=ratio(f.previous,a,arm),next=ratio(f.values,a,arm);
      if(!Number.isFinite(old)||!Number.isFinite(next)||old===next)continue;
      const flip=old*next<0;
      changes.push({flip,text:f.label+' · '+arm.name+'  '+percent(old)+' → '+percent(next)+(flip?'（方向反转）':'')});
    }
    changes.sort((a,b)=>Number(b.flip)-Number(a.flip));
    if(!changes.length)return '';
    return '<div class="vc-diff">'+changes.slice(0,2).map(n=>'<strong>'+esc(n.text)+'</strong>').join('')+
      (changes.length>2?'<small>另有 '+(changes.length-2)+' 项变化，见下表。</small>':'')+'</div>';
  }
  function compare(basis,facts,before,after){
    return '<div class="vc-table" role="region" aria-label="指标对比" tabindex="0"><table><thead><tr><th>指标</th><th>分组</th>'+
      '<th>'+before+'</th><th>'+after+'</th></tr></thead><tbody>'+
      facts.map(({label,unit,previous,values})=>basis.arms.map((arm,i)=>{
        const cell=value=>'<td title="'+esc(String(value[arm.id]??'缺失'))+'">'+esc(fmt(value[arm.id]))+relative(value,basis,arm)+'</td>';
        return '<tr'+(values[arm.id]!==previous[arm.id]?' class="vc-edited"':'')+'>'+
          (i?'':'<th scope="rowgroup" rowspan="'+basis.arms.length+'">'+esc(label)+'<small>'+esc(unit)+'</small></th>')+
          '<th scope="row">'+esc(arm.name)+'</th>'+cell(previous)+cell(values)+'</tr>';
      }).join('')).join('')+'</tbody></table></div>'+
      '<small>'+(basis.arms.filter(x=>x.role==='control').length===1?
        '百分比为本列各实验组相对本列对照组的变化，红涨绿跌。':'多个对照组仅展示原值，不自动合并。')+'</small>';
  }
  const aggregation={sid_macro_mean:'SID 宏平均',pooled_weighted:'合并加权',group_mean:'组均值',group_sum:'组总量'};
  function context({item:n,basis:a}){
    const s=a.scope;
    return '<div class="vh-line"><h2>结项依据 '+badge(n)+'</h2>'+link(ProjectSpace.path({id:n.demandId},'follow'),'返回列表')+'</div>'+
      '<div class="vc-note"><strong>'+esc(n.text)+'</strong> '+link(memory(n),'原决定 · v'+n.version)+
      '<p>'+esc([a.question,'第 '+a.segment+' 段',s.placements.join('、'),s.startDate+' 至 '+s.endDate,
        aggregation[s.aggregation],s.excludedDates?.length?'探索口径，排除 '+s.excludedDates.join('、'):''].filter(Boolean).join(' · '))+'</p>'+
      '<small>'+esc(a.source||a.provider)+' · 数据截至 '+esc(a.dataThrough||'未知')+' · '+pretty(a.generatedAt)+' 出具'+
        (n.revision?' · 最新人工订正 '+n.revision+'（'+esc(n.sourceVersion)+'）':'')+'</small></div>';
  }
  function history({item:n,basis:a,history:items,next}){
    if(!n.revision)return '';
    return '<details class="vc-log" data-vc-history><summary>订正与处理记录 · '+n.revision+'</summary>'+
      items.map(h=>{
        const fact=a.facts.find(f=>f.key===h.change.key);
        return '<div><strong>订正 '+h.revision+' · '+esc(h.sourceVersion)+'</strong> <small>'+esc(h.author)+' · '+pretty(h.at)+'</small>'+
          (h.change.candidate?'<small>候选由 '+esc(h.change.candidate.label)+' 提交 · 数据截至 '+esc(h.change.candidate.dataThrough)+
            ' · '+pretty(h.change.candidate.generatedAt)+' 生成，经人工核对</small>':'')+
          (h.change.reason?'<p>'+esc(h.change.reason)+'</p>':'')+
          compare(a,[{...fact,...h.change}],'订正前','订正后')+
          (h.outcome?'<p>'+outcome[h.outcome]+' · '+esc(h.reviewer)+' · '+pretty(h.reviewedAt)+(h.reason?' · '+esc(h.reason):'')+'</p>':'')+
          '</div>';
      }).join('')+(next?action('older','更早记录'):'')+'</details>';
  }
  function detail(data){
    const {basis:a,current:now,item:n}=data;
    const stats=now.map((f,i)=>({...f,previous:a.facts[i].values}));
    const editable=a.coverage==='complete'&&now.some(f=>Object.values(f.values).every(Number.isFinite));
    const review=pending(n)&&n.mine;
    return context(data)+
      (n.revision?highlights(a,stats):'')+(stats.length?compare(a,stats,'当时回执',n.revision?'订正后':'当前依据'):'<small>当时没有可用指标。</small>')+
      (a.limitations.length||a.qualityChecks.length?'<details><summary>当时的核查与限制</summary>'+
        a.qualityChecks.map(c=>'<p>'+esc(c.label)+' · '+esc(fmt(c.value)+c.unit)+' · '+
          esc(({ok:'通过',review:'需核对',unknown:'未知'})[c.status]||c.status)+'</p>').join('')+
        a.limitations.map(s=>'<p>'+esc(s)+'</p>').join('')+'</details>':'')+
      '<div data-vc-links></div>'+history(data)+
      '<p class="vc-help">'+(!n.active?'该版决定已变更，保留当时证据。':
        !editable?'当时没有完整覆盖的可订正指标。':pending(n)&&!n.mine?'仅原决定记录人可以维持、撤回或替代决定。':
        '人工订正只附在这条决定上，不覆盖数据源、原报告或投放配置。')+'</p>'+
      '<div class="vh-line">'+tools((review?action('maintain',names.maintain,'outline')+action('supersede',names.supersede,'outline')+
         action('withdraw',names.withdraw,'outline'):'')+(editable&&n.active?
          action('revise',names.revise,review?'v-link':'outline')+(data.candidateImport?action('candidate',names.candidate):''):''))+
      (review?tools(muted(n)?action('restore','恢复个人提醒'):
        action('snooze','暂缓一天')+action('ignore','忽略本次')):'')+'</div>'+
      '<div data-vc-editor></div><div data-vc-notice role="status"></div>';
  }

  function impact(row,n,result,page){
    const ref=r=>r?.id===n.thread&&r.version===n.version;
    // Preview the recorded weekly wording in place. Generating a new
    // report for that week would substitute today's evidence and may save it.
    const weekly=Object.entries(row.weeklyNotes||{}).sort(([a],[b])=>b.localeCompare(a)).flatMap(([week,w])=>
      [w,...(w.previous||[]).slice().reverse()].filter(v=>v?.analysisLinks?.some(ref)).map(v=>
        '<li><details><summary>周报 · '+esc(week)+' · '+(v===w?'当周记录':'历史版本')+
        (v.updatedAt?' · '+esc(pretty(v.updatedAt)):'')+'</summary>'+
        (v.judgment?'<p><b>当时判断</b> '+esc(v.judgment)+'</p>':'')+
        (v.nextStep?'<p><b>当时下一步</b> '+esc(v.nextStep)+'</p>':'')+
        (!v.judgment&&!v.nextStep?'<small>该版仅保留了引用。</small>':'')+'</details></li>'));
    const follow=feedbackRecords().filter(f=>String(f.demandId)===String(n.demandId)&&ref(f.sourceMemory))
      .map(f=>'<li>'+link(ProjectSpace.path(row,'follow','f-'+f.id),'跟进 · '+f.text)+' · '+esc(f.status)+'</li>');
    const docs=result?.items?.map(d=>'<li>'+link(ProjectSpace.path({id:d.child},'docs',d.document,d.edition),
      d.childTitle+' / '+d.documentTitle+' · v'+d.edition)+'</li>')||[];
    const rows=[...docs,...weekly,...follow];
    return '<div class="vc-effect"><strong>直接引用</strong> '+(result?
      '<small>'+result.total+' 份跨期文档 · '+weekly.length+' 版周报记录 · '+follow.length+' 条跟进</small>':
      '<small>跨期引用暂未核对</small> '+action('links','重试'))+
      (rows.length?'<ul>'+rows.join('')+'</ul>':'')+
      (result?pager('back-links','more-links',page,result.next):'')+
      '<small>只核对有权查看且明确关联了这一版决定的内容。保留当时的原文。</small></div>';
  }

  function candidateForm(data,verified){
    const cancel=action('cancel','取消');
    if(!verified)return '<form class="vc-form" data-vc-form="candidate"><h3>核对上游订正</h3>'+
      '<label>候选 JSON<textarea name="packet" rows="3" required maxlength="65536" placeholder="粘贴 correction-preview 的返回内容"></textarea></label>'+
      '<small>仅导入匹配本条决定的候选。验签不改变任何记录，离开页面后需重新导入。</small>'+
      tools('<button type="submit" class="primary">验签并预览</button>'+cancel)+'</form>';
    const fact=data.current.find(f=>f.key===verified.key),{origin,sourceVersion,expires}=verified;
    const changes=[{...fact,previous:fact.values,values:verified.values}];
    return '<form class="vc-form" data-vc-form="accept"><h3>候选已验签 · 数据待核对</h3>'+
      '<p>'+esc(origin.label)+' · 来源批次 '+esc(sourceVersion)+' · 数据截至 '+esc(origin.dataThrough)+'</p>'+
      '<small>'+pretty(origin.generatedAt)+' 生成 · '+pretty(expires)+' 失效。请核对上方的分段、口径和原始来源。</small>'+
      highlights(data.basis,changes)+compare(data.basis,changes,'当前依据','待确认候选')+
      '<label>说明（选填）<textarea name="reason" maxlength="500" rows="2"></textarea></label>'+
      '<small>确认只追加订正。原决定仍须由记录人单独复核。</small>'+
      tools('<button type="submit" class="primary">确认补充订正</button>'+cancel)+'</form>';
  }
  function form(data,op,draft={}){
    if(op==='candidate')return candidateForm(data);
    const n=data.item,revise=op==='revise',base=n.revision?'订正 '+n.revision:'当时回执';
    const facts=data.current.filter(f=>Object.values(f.values).every(Number.isFinite));
    const note={revise:'每次补充一项指标。请核实分组、单位和范围相同，来源批次不重复。',
      maintain:'记录已核对本版，下一次订正仍会提醒。',
      withdraw:'将撤回原决定，引用它的项目会看到提示。无法在这里撤销。',
      supersede:'新增一版决定，引用旧版的项目会看到提示。'}[op];
    return '<form class="vc-form" data-vc-form="'+op+'"><h3>'+names[op]+' · 核对'+base+'</h3><small>'+note+'</small>'+
      (revise?'<div class="vc-inputs"><label>订正指标<select name="metric">'+facts.map(f=>'<option value="'+esc(f.key)+'"'+
          (draft.metric===f.key?' selected':'')+'>'+esc(f.label+'（'+f.unit+'）')+'</option>').join('')+'</select></label>'+
        '<label>来源批次<input name="batch" required maxlength="100" autocomplete="off" placeholder="英文、数字或 . _ : -" value="'+esc(draft.batch||'')+'"></label></div>'+
        '<div class="vc-inputs" data-vc-values></div><div data-vc-preview aria-live="polite"></div>':'')+
      (op==='supersede'?'<label>新决定<textarea required maxlength="2000" rows="3" name="decision">'+esc(draft.decision||'')+'</textarea></label>':'')+
      '<label>说明（选填）<textarea name="reason" maxlength="500" rows="2">'+esc(draft.reason||'')+'</textarea></label>'+
      tools('<button type="submit" class="primary">确认'+names[op]+'</button>'+action('cancel','取消'))+'</form>';
  }
  function selectMetric(el,data,draft={}){
    const key=el.elements.metric.value,fact=data.current.find(f=>f.key===key);
    el.querySelector('[data-vc-values]').innerHTML=data.basis.arms.map((a,i)=>
      '<label>'+esc(a.name+'（'+fact.unit+'）')+'<input type="number" required step="any" name="v'+i+'" value="'+
      esc(String(draft.metric===key&&Object.hasOwn(draft,'v'+i)?draft['v'+i]:fact.values[a.id]))+'"></label>').join('');
    preview(el,data);
  }
  function changed(el,data){
    const key=el.elements.metric.value;
    return {key,sourceVersion:el.elements.batch.value.trim(),
      values:Object.fromEntries(data.basis.arms.map((a,i)=>[a.id,el.elements['v'+i].valueAsNumber]))};
  }
  function preview(el,data){
    const {key,values}=changed(el,data),fact=data.current.find(f=>f.key===key);
    el.querySelector('[data-vc-preview]').innerHTML=Object.values(values).every(Number.isFinite)?
      compare(data.basis,[{...fact,previous:fact.values,values}],'当前依据','本次预览'):'<small>请填全每组数值，缺失不能用 0 替代。</small>';
  }

  function mount(root,row,docId=''){
    const host=root.querySelector('[data-vc-panel]');
    if(!host||!available(row))return;
    const watcher=begin(host,row),api=ProjectHistory.open(row);
    const target=/^c-([a-zA-Z0-9_-]{1,80})-([1-9]\d*)$/.exec(docId);
    const params=target?{thread:target[1],version:Number(target[2])}:{};
    let page=1,data,draft,turn=0,links=0,first=true,busy=false,blocked=false;
    const alive=()=>watcher.visible()&&api.current();
    const editor=()=>host.querySelector('form[data-vc-form]');
    function capture(){
      const el=editor();
      // Signed packages are deliberately transient. Do not keep a copy in
      // drafts, browser storage or history after a visibility change.
      if(['candidate','accept'].includes(el?.dataset.vcForm)){draft=undefined;return;}
      if(el&&data)draft={op:el.dataset.vcForm,receipt:data.item.receipt,revision:data.item.revision,
        ...Object.fromEntries(new FormData(el))};
    }
    const note=(s,stale=false)=>{
      const box=host.querySelector('[data-vc-notice]');
      if(box)box.innerHTML='<p role="alert">'+esc(s)+'</p>'+(stale?action('retry','读取新版本并核对'):'');
    };
    function lock(message){
      blocked=true;
      host.querySelectorAll('.vc-form [type="submit"],[data-vc]').forEach(b=>{b.disabled=b.dataset.vc!=='cancel';});
      note(message,true);
    }
    function numericEdits(el){
      const fact=data.current.find(f=>f.key===el.dataset.metric);
      return fact&&data.basis.arms.some((a,i)=>el.elements['v'+i].valueAsNumber!==fact.values[a.id]);
    }
    function edit(op,fields={},focus=true){
      const box=host.querySelector('[data-vc-editor]');
      box.innerHTML=form(data,op,fields);
      const el=editor();
      if(op==='revise'){
        selectMetric(el,data,fields);
        const metric=el.elements.metric;
        el.dataset.metric=metric.value;
        metric.onchange=()=>{
          if(numericEdits(el)){
            metric.value=el.dataset.metric;
            return note('已有未提交的数值。请先确认本项订正，或取消编辑再切换指标。');
          }
          note('');
          el.dataset.metric=metric.value;
          selectMetric(el,data);
        };
        el.querySelector('[data-vc-values]').oninput=()=>preview(el,data);
      }
      if(focus){
        el.scrollIntoView({block:'nearest'});
        el.querySelector('select,textarea')?.focus({preventScroll:true});
      }
    }
    async function references(p=1){
      const slot=host.querySelector('[data-vc-links]');
      if(!slot||!data||!alive())return;
      const ticket=++links,detail=data;
      const result=await ProjectLineage.checkedCitations(row,{direction:'out',...params,page:p}).catch(()=>null);
      if(alive()&&data===detail&&ticket===links&&host.contains(slot)){
        slot.dataset.page=p;
        const html=impact(row,data.item,result?.enabled?result:null,p);
        if(html!==slot.renderedImpact){slot.innerHTML=html;slot.renderedImpact=html;}
      }
    }
    async function read(manual=false){
      if(!watcher.visible()||busy)return;
      const mark=++turn;
      if(draft||editor())capture();
      host.hidden=false;
      if(!host.firstChild)host.innerHTML='<small role="status">正在核对结项依据…</small>';
      try{
        const result=await api.request('corrections',{...params,page});
        if(mark!==turn||!watcher.visible())return;
        if(!result.enabled){hide();return;}
        if(!target){
          const html=list(result,page);
          if(html!==host.innerHTML)host.innerHTML=html;
          return;
        }
        const older=data?.item,n=result.item;
        const same=older&&data.candidateImport===result.candidateImport&&n.receipt===older.receipt&&n.revision===older.revision&&n.active===older.active&&
          n.outcome===older.outcome&&n.mutedUntil===older.mutedUntil&&n.mine===older.mine;
        if(!manual&&older&&editor()){
          if(!same)lock('这条依据已变更。已保留输入，请先核对新版本。');
          else void references(Number(host.querySelector('[data-vc-links]')?.dataset.page)||1);
          return;
        }
        if(same&&!manual&&!blocked){
          const section=host.querySelector('[data-vc-links]');
          void references(Number(section?.dataset.page)||1);
          return;
        }
        blocked=false;
        data=result;
        host.innerHTML=detail(data);
        if(draft?.receipt===n.receipt&&host.querySelector('[data-vc="'+draft.op+'"]')){
          const changed=draft.revision!==n.revision;
          // Carry only the person's text across an intervening correction.
          // Do not apply previous numeric edits to someone else's baseline.
          edit(draft.op,changed?{decision:draft.decision,reason:draft.reason,metric:draft.metric,batch:draft.batch}:draft,false);
          if(changed)note('已切换到订正 '+n.revision+'，文字已保留。请按新依据重新核对数值和决定。');
        }
        draft=undefined;
        void references();
        if(first){first=false;host.tabIndex=-1;host.focus({preventScroll:true});host.scrollIntoView({block:'start'});}
      }catch(e){
        if(!watcher.visible()||mark!==turn)return;
        if([403,404].includes(e.status))draft=undefined;
        data=null;
        host.innerHTML='<p role="alert">'+esc(e.status===409?'项目或依据有更新，请刷新后重试。':
          e.status===404||e.status===403?'未找到可查看的结项依据。':'未能核对结项依据。')+'</p>'+
          tools(action('retry','重试')+link(ProjectSpace.path(row,'follow'),'返回项目'));
      }
    }
    function hide(){
      capture();turn++;links++;data=null;
      host.replaceChildren();host.hidden=true;
    }
    async function verify(el){
      let candidate;
      const n=data.item;
      try{
        const packet=JSON.parse(el.elements.packet.value);
        candidate=Array.isArray(packet?.items)?packet.items.find(v=>v?.thread===n.thread&&v.version===n.version)?.candidate:
          packet?.candidate||packet;
        if(!candidate?.proof||candidate.thread!==n.thread||candidate.version!==n.version||candidate.receipt!==n.receipt||
           candidate.demandId!==String(row.id)||candidate.company!==companyId||JSON.stringify(candidate).length>8192)throw Error();
      }catch{return note('未找到匹配这条决定的候选，请核对公司、项目、回执和手记版本。');}
      const mark=++turn;
      busy=true;host.setAttribute('aria-busy','true');
      try{
        const verified=await api.request('corrections',{},{op:'preview',...params,base:n.revision,receipt:n.receipt,candidate});
        if(mark!==turn||!alive()||editor()!==el)return;
        if(!verified.verified)throw Error();
        host.querySelector('[data-vc-editor]').innerHTML=candidateForm(data,verified);
        const form=editor();
        form.accepted={candidate,key:verified.key,values:verified.values,sourceVersion:verified.sourceVersion};
        note('');
        form.scrollIntoView({block:'nearest'});
        form.elements.reason.focus({preventScroll:true});
      }catch(e){
        if(!watcher.visible()||mark!==turn)return;
        if([403,404].includes(e.status)){data=null;host.replaceChildren();}
        else note(e.status===410?'候选已过期，请重新生成。':'候选无法核验，请核对授权、批次和原决定的最新版本。',true);
      }finally{
        busy=false;host.removeAttribute('aria-busy');
        if(watcher.visible()&&!data)void read(true);
      }
    }
    async function save(op,fields){
      if(!alive()||busy||blocked||!data)return;
      const n=data.item;
      busy=true;turn++;
      host.setAttribute('aria-busy','true');
      const payload={op,...params,base:n.revision,receipt:n.receipt,...fields};
      try{
        const saved=await api.request('corrections',{},payload);
        draft=undefined;data=null;
        if(!alive())return;
        host.replaceChildren();
        toast(saved.replayed?'这次操作已记录。':(outcome[op]||({revise:'已保存订正，原决定待人工复核',restore:'已恢复提醒',
          ignore:'已忽略本次个人提醒',snooze:'已暂缓一天'})[op]));
        ProjectSync.announce(watcher.key,row.id);
      }catch(e){
        if(!watcher.visible())return;
        if(e.status===409)lock('项目或依据已变化，没有覆盖记录。请读取新版本后确认。');
        else if([403,404].includes(e.status)){draft=undefined;data=null;host.replaceChildren();}
        else note(e.status?e.message:'提交未确认。请核对当前版本后再试。');
      }finally{
        busy=false;host.removeAttribute('aria-busy');
        if(watcher.visible()&&!data)void read(true);
      }
    }
    host.onsubmit=e=>{
      e.preventDefault();
      const el=editor();
      if(!el||blocked||busy||!data)return;
      const op=el.dataset.vcForm;
      if(op==='candidate')return void verify(el);
      const fields={reason:el.elements.reason.value.trim()};
      if(op==='accept'){
        if(el.accepted)void save('revise',{...el.accepted,...fields});
        return;
      }
      if(op==='revise'){
        Object.assign(fields,changed(el,data));
        if(!/^[\w.:-]{1,100}$/.test(fields.sourceVersion))return note('来源批次仅用英文字母、数字及 . _ : -，最多 100 位。');
        if(!Object.values(fields.values).every(Number.isFinite))return note('请填写每一组的实际数值。');
      }
      if(op==='supersede'){
        fields.text=el.elements.decision.value.trim();
        if(!fields.text)return note('请写下新决定。');
      }
      void save(op,fields);
    };
    host.onclick=async e=>{
      const button=e.target.closest('button[data-vc]');
      if(!button||!watcher.visible()||busy)return;
      const op=button.dataset.vc;
      if(op==='retry'){
        if(!api.current())return ProjectSpace.reload(row,watcher.visible).catch(e=>toast(e.message));
        return read(true);
      }
      if(op==='prev'||op==='next'){page=Math.max(1,page+(op==='prev'?-1:1));return read();}
      if(!data)return;
      if(op==='cancel'){
        draft=undefined;host.querySelector('[data-vc-editor]').replaceChildren();
        return blocked?read(true):note('');
      }
      if(blocked)return;
      const editing=editor();
      if(editing&&(Object.hasOwn(names,op)||['snooze','ignore','restore'].includes(op))){
        if(editing.dataset.vcForm===op){
          editing.scrollIntoView({block:'nearest'});
          return editing.querySelector('select,textarea')?.focus({preventScroll:true});
        }
        const fields=editing.elements;
        if(editing.dataset.vcForm==='accept'||fields.packet?.value||fields.reason?.value||fields.batch?.value||fields.decision?.value||numericEdits(editing)){
          note('已有未提交的内容。请先确认当前操作，或取消编辑再切换。');
          editing.scrollIntoView({block:'nearest'});
          return;
        }
      }
      if(Object.hasOwn(names,op)){note('');return edit(op);}
      if(['snooze','ignore','restore'].includes(op))return save(op,{mutedUntil:data.item.mutedUntil});
      if(op.endsWith('links')){
        const p=Number(host.querySelector('[data-vc-links]').dataset.page);
        return references(op==='links'?1:p+(op==='back-links'?-1:1));
      }
      if(op==='older'&&data.next){
        const mark=++turn;
        button.disabled=true;
        try{
          const more=await api.request('corrections',{...params,page:data.next});
          if(!alive()||mark!==turn||!data)return;
          if(more.item.revision!==data.item.revision||more.item.outcome!==data.item.outcome||more.item.receipt!==data.item.receipt)
            return lock('订正记录已更新，请核对最新版本。');
          data.history.push(...more.history);data.next=more.next;
          host.querySelector('[data-vc-history]').outerHTML=history(data);
          host.querySelector('[data-vc-history]').open=true;
        }catch{if(mark===turn&&watcher.visible())note('未能读取更早版本，请重试。');}
        finally{button.disabled=false;}
      }
    };
    watcher.watch(()=>read(),hide,60000);
  }
  function source(row,n){
    if(!available(row)||!n.analysisReceipt||n.kind!=='decision'||n.personal)return '';
    if(n.evidenceUnavailable)return '<small>原分析来源当前不可用</small>';
    const label=n.evidencePending?'核对订正':n.state==='withdrawn'?'查看订正记录':'查看结项依据';
    return link(route({demandId:row.id,thread:n.id,version:n.version}),label);
  }
  return {slot,mount,inbox,stop,refresh,route,source};
})();
