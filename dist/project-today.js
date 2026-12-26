'use strict';
// Directory triage is a projection of receipts and dated tasks. It never
// acknowledges a task, persists its contents or runs an experiment query.
globalThis.ProjectToday=(()=>{
  const size=4,batch=12;
  const labels={all:'全部',review:'待复核',due:'已到期',wait:'等数据'};
  // Only carry navigation hints across a same-tab visit. Each new directory
  // must read its own authorized items, including which ones can join a draft.
  let returnTo;
  function slot(){
    const access=workspaceState.access;
    if(access?.publicReadOnly||access?.restricted){returnTo=null;return '';}
    return '<section class="v-card vt-today" aria-label="今日工作台" data-vt hidden></section>';
  }
  function formatIssue(issue){
    const label=String(issue.label||'');
    if(issue.status==='unknown')return label+' · 暂不能判断';
    if(issue.value==null)return label;
    const unit=issue.unit||'';
    const gap=unit&&unit!=='%'?' ':'';
    return label+' '+issue.value+gap+unit;
  }
  function cardSubject(c,a){
    const lead=c.question?.origin==='skill'?(globalThis.FlowPreferences?.analysisView?.(a,true)?.lead?.label||
      a.facts?.find(f=>!f.aggregation||f.aggregation===a.scope?.aggregation)?.label||c.question?.label):c.question?.label;
    return (a.scope?.did?'DID · ':'')+(lead||'');
  }
  function coverageWindow(a){
    const post=a.coveredDays!=null&&a.eligibleDays!=null?a.coveredDays+'/'+a.eligibleDays+' 天可用':'';
    const base=a.baseline&&a.baseline.coveredDays!=null&&a.baseline.eligibleDays!=null?
      '空转 '+a.baseline.coveredDays+'/'+a.baseline.eligibleDays+' 天 · 干预后 ':'';
    return base+post;
  }
  // Batch receipts can omit history. Don't infer it from the attempt count,
  // another scope, or a reference with no distinct receipt ID.
  const hasSameScopePrior=(c,a)=>a.id&&c.latestValidResult?.id&&c.latestValidResult.id!==a.id&&!c.otherScopeResult;
  function rank(work,records,today,{reviews=[],corrections=[],cards=[]}={}){
    const byId=new Map(records.filter(r=>!r.archived).map(r=>[String(r.id),r]));
    const items=new Map();
    function add(id,signal){
      const key=String(id),row=byId.get(key);
      if(!row||row.visibility==='private'&&signal.type!=='due')return;
      if(!items.has(key))items.set(key,{row,signals:[]});
      items.get(key).signals.push(signal);
    }
    for(const c of corrections){
      const detail=c.count+' 条结项依据已更新，核对原决定是否仍适用';
      add(c.demandId,{type:'review',priority:0,tag:'依据订正',subject:'依据订正',detail,
        shortState:c.count+' 条待核对',priorNote:'',text:detail,action:'核对订正',path:'follow'});
    }
    const counts=new Map();
    for(const r of reviews){
      const total=counts.get(r.demandId)||{decisions:0,experiments:0};
      total.decisions+=r.decisions;total.experiments+=r.experiments;
      counts.set(r.demandId,total);
    }
    for(const [id,c] of counts){
      const text=[c.decisions&&c.decisions+' 条决定需重看',c.experiments&&c.experiments+' 条实验复核提醒'].filter(Boolean).join(' · ');
      if(text&&byId.get(String(id))?.state==='实验中')add(id,{type:'review',priority:1,tag:'个人复核',
        subject:'个人复核',detail:text,shortState:'待复核',priorNote:'',text,action:'查看依据'});
    }
    for(const {row,due,lead} of work){
      if(!due||!lead?.date)continue;
      const late=lead.date<today;
      const detail=(late?lead.date+' · ':'')+lead.text;
      add(row.id,{type:'due',priority:late?3:4,date:lead.date,tag:late?'已逾期':'今日到期',
        subject:lead.label==='排期'?(late?'排期已逾期':'今日排期'):(lead.label||'待处理跟进'),
        detail,shortState:late?'已逾期':'今日到期',priorNote:'',text:detail,
        action:lead.label==='排期'?'查看排期':'处理跟进',
        path:lead.feedback?'follow/f-'+lead.feedback.id:lead.ref?'follow/r-'+lead.ref.id:lead.label==='排期'?'':'follow'});
    }
    for(const c of cards){
      const a=c.latestAttempt;
      if(!a||a.historical||byId.get(String(c.demandId))?.state!=='实验中')continue;
      const issue=a.qualityChecks?.find(q=>q.status!=='ok');
      const risk=c.status==='needs_review'||issue||a.leadReview?.attention;
      if(!risk&&c.status==='ready')continue;
      const subject=cardSubject(c,a);
      const cov=a.provenance?.coverage;
      const win=coverageWindow(a);
      let detail='',shortState='';
      if(a.leadReview?.attention){
        detail=a.leadReview.summary||'主指标需复核';
        shortState='需复核';
      }else if(issue){
        detail=formatIssue(issue);
        shortState=detail;
      }else if(cov==='pending'){
        shortState='本次待产出';
        detail=win?'本次待产出 · '+win:'本次待产出';
      }else if(cov==='no_data'){
        shortState='已产出无数据';
        detail='已产出无数据';
      }else if(cov==='rendered_scope_only'){
        shortState='仅页面可见范围';
        detail=win?'仅页面可见范围 · '+win:'仅页面可见范围';
      }else if(cov==='partial'){
        shortState=a.baseline?'双窗口覆盖不足':'覆盖不足';
        detail=win?'覆盖不足 · '+win:'覆盖不足';
      }else{
        shortState=risk?'需复核':'待核对';
        detail=win?shortState+' · '+win:shortState;
      }
      const priorNote=hasSameScopePrior(c,a)?'上次有结果，未代入本次':'';
      add(c.demandId,{type:risk?'review':'wait',priority:risk?2:5,tag:risk?'数据复核':'等数据',
        subject,detail,shortState,priorNote,text:subject?subject+' · '+detail:detail,
        action:risk?'核对数据':'看覆盖',path:'experiments/q-'+c.key});
    }
    return [...items.values()].map(item=>{
      item.signals.sort(compare);return item;
    }).sort((a,b)=>compare(a.signals[0],b.signals[0]));
  }
  const compare=(a,b)=>a.priority-b.priority||(a.date||'').localeCompare(b.date||'');
  const toneClass=s=>'vt-'+s.type+(s.priority===3?' vt-late':'');
  const actionTone=s=>s.type==='review'?'vt-btn-primary':s.type==='wait'?'vt-btn-wait':'vt-btn-due';
  function summaryPreview({subject,shortState,text}){
    if(!subject||!shortState||subject===shortState)return {label:text,html:esc(text)};
    return {label:subject+' · '+shortState,
      html:'<span class="vt-quick-subject">'+esc(subject)+'</span><span class="vt-quick-state"> · '+esc(shortState)+'</span>'};
  }
  function mount(root,signal,active){
    const host=root.querySelector('[data-vt]');
    if(!host)return;
    const brief=globalThis.ProjectBrief;
    const resume=returnTo?.key===ProjectSpace.visitKey()?returnTo:null;
    returnTo=null;
    let group=resume?.group||'all',page=resume?.page||0,limit=batch,ctrl,snapshot,selected=[],markup='',busy=false;
    let restore=resume?.focus,shownPage=0,notice='';
    let review={},correction={},coverage='',cards=[];
    const openedRows=new Set(resume?.opened);
    const alive=()=>!signal.aborted&&active()&&host.isConnected&&!document.hidden;
    const button=(cmd,title,extra='')=>'<button type="button" data-vt-act="'+esc(cmd)+'" '+extra+'>'+title+'</button>';
    function captureFocus(el=document.activeElement){
      if(!el||!host.contains(el))return null;
      if(el.dataset.vtAct)return {kind:'act',key:el.dataset.vtAct};
      const rowId=el.closest('article[data-vt-row]')?.dataset.vtRow;
      if(!rowId)return null;
      if(el.matches('summary'))return {kind:'summary',rowId};
      if(el.matches('a[href]'))return {kind:'link',rowId,href:el.getAttribute('href'),title:el.matches('.vt-title')};
      return null;
    }
    // Native toggle notifications can arrive after a quick Tab + Enter.
    // Read current disclosures before leaving or replacing the rows. Retain
    // the choices on other pages and in other filters.
    function captureDisclosures(){
      for(const d of host.querySelectorAll('details.vt-more')){
        const id=d.closest('article[data-vt-row]').dataset.vtRow;
        if(d.open)openedRows.add(id);else openedRows.delete(id);
      }
    }
    function remember(el){
      captureDisclosures();
      returnTo={key:ProjectSpace.visitKey(),group,page:shownPage,opened:[...openedRows],focus:captureFocus(el)};
    }
    function restoreFocus(state,returning){
      if(!state)return;
      const scope=state.rowId?[...host.querySelectorAll('article[data-vt-row]')].find(a=>a.dataset.vtRow===state.rowId):host;
      if(!scope)return;
      // A shortcut precedes its full action and is hidden when expanded.
      // If a refresh changed the order, follow the question, not the column.
      const target=state.kind==='summary'?scope.querySelector('details.vt-more > summary'):
        [...scope.querySelectorAll('a[href],[data-vt-act]')].find(el=>
          (!el.matches('.vt-quick')||!el.closest('.vt-more-wrap').querySelector('details').open)&&
          (state.kind==='act'?el.dataset.vtAct===state.key:
            el.getAttribute('href')===state.href&&el.matches('.vt-title')===state.title));
      if(!target||target.disabled)return;
      const more=target.closest('details');
      if(more&&state.kind!=='summary')more.open=true;
      target.focus({preventScroll:true});
      if(returning){
        restore=null;
        // The hash router resets scroll after mounting the view.
        requestAnimationFrame(()=>{
          if(alive()&&document.activeElement===target)target.scrollIntoView({block:'nearest',behavior:'instant'});
        });
      }
    }
    function render(){
      if(!alive())return;
      captureDisclosures();
      host.setAttribute('aria-busy',String(busy));
      const today=reportToday(),work=projectProgress.list(rows,feedbackRecords(),today);
      const items=rank(work,rows,today,{reviews:review.projects,corrections:correction.projects,cards});
      const match=(i,k)=>k==='all'||i.signals.some(s=>s.type===k);
      const visible=items.filter(i=>match(i,group));
      const pages=Math.max(1,Math.ceil(visible.length/size));
      // The initial synchronous frame may only have dated tasks. Do not
      // lose the requested page while reviews and experiments are arriving.
      shownPage=Math.min(page,pages-1);
      const slice=visible.slice(shownPage*size,(shownPage+1)*size);
      const eligible=slice.filter(i=>brief?.eligible(i.row));
      selected=eligible.map(i=>i.row.id);
      const canDay=Boolean(selected.length&&brief?.openSelection);
      const partialEligible=canDay&&selected.length<slice.length;
      const onlyRow=selected.length===1?eligible[0].row:null;
      const issues=[review.error&&'复核读取失败',correction.error&&'订正读取失败',
        correction.total>correction.projects?.reduce((n,c)=>n+c.count,0)&&'订正仅列最近 100 项'].filter(Boolean);
      const hasError=Boolean(review.error||correction.error||snapshot?.error||snapshot?.denied);
      const tabs=Object.entries(labels).map(([k,label])=>button('tab-'+k,esc(label)+' <b>'+items.filter(i=>match(i,k)).length+'</b>',
        'aria-pressed="'+(group===k)+'"')).join('');
      const dayScopeText=onlyRow?'本页仅带入「'+onlyRow.title+'」':
        partialEligible?'仅本页在办共享项目 · '+selected.length+'/'+slice.length:'仅本页在办共享项目';
      const dayScopeHtml=onlyRow?'<span id="vt-day-scope" class="vt-scope-note vt-scope-single" title="'+esc(dayScopeText)+'">'+
        '<span>本页仅带入「</span><span class="vt-scope-name">'+esc(onlyRow.title)+'</span><span>」</span></span>':
        '<span id="vt-day-scope" class="vt-scope-note">'+esc(dayScopeText)+'</span>';
      const dayControl=canDay?'<div class="vt-day-group">'+dayScopeHtml+
        button('day','带入日会 · '+selected.length,'class="vt-day" aria-describedby="vt-day-scope" title="仅选入本页在办共享项目，进入草稿核对后再复制"')+
        '</div>':slice.length&&brief?.openSelection?
          '<div class="vt-day-group"><span class="vt-scope-note">本页没有可带入日会的共享项目</span></div>':'';
      const links=slice.map(({row,signals})=>{
        const rowId=String(row.id);
        const s=signals.find(x=>group==='all'||x.type===group);
        const rest=signals.filter(x=>x!==s);
        const isOpen=rest.length>0&&openedRows.has(rowId);
        const skipDay=partialEligible&&!selected.includes(row.id);
        const action=(x,attrs,body)=>x.path===undefined?button('attention-'+rowId,body,attrs):
          '<a '+attrs+' href="'+esc(ProjectSpace.path(row,x.path))+'">'+body+'</a>';
        const actionLink=(x,cls)=>{
          const label=esc([x.action,row.title,x.subject].filter(Boolean).join(' · '));
          const attrs='class="'+cls+' vt-btn '+actionTone(x)+'" aria-label="'+label+'"';
          const body=esc(x.action)+' <span aria-hidden="true">→</span>';
          return action(x,attrs,body);
        };
        const mainDesc=esc(s.text).replace(' · ','<span class="vt-separator"> · </span>')+
          (s.priorNote?' <span class="vt-prior-note">'+esc(s.priorNote)+'</span>':'')+
          (skipDay?' <span class="vt-day-skip">不带入日会</span>':'');
        let extra='';
        if(rest.length){
          const first=rest[0];
          const preview=summaryPreview(first);
          const closedLabel=rest.length>1?'展开 '+rest.length+' 项':'展开';
          const firstTone=toneClass(first);
          const quickLabel=esc([first.action,row.title,preview.label].filter(Boolean).join(' · '));
          const quickBody='<span class="vt-quick-text">'+preview.html+'</span><span class="vt-quick-arrow" aria-hidden="true">→</span>';
          const quickAttrs='class="vt-quick '+firstTone+'" title="'+esc(preview.label)+'" aria-label="'+quickLabel+'"';
          const quickEntry=action(first,quickAttrs,quickBody);
          const subrows=rest.map(x=>{
            const subName=x.subject||x.tag;
            const subDetail=x.detail||x.text;
            const tone=toneClass(x);
            return '<div class="vt-subrow"><span class="vt-dot '+tone+'" aria-hidden="true"></span>'+
              '<span class="vt-sub-name">'+esc(subName)+'</span>'+
              '<div class="vt-sub-desc"><span class="vt-sub-pill '+tone+'">'+esc(subDetail)+'</span>'+
              (x.priorNote?'<span class="vt-prior-note">'+esc(x.priorNote)+'</span>':'')+'</div>'+
              '<div class="vt-act">'+actionLink(x,'vt-sub')+'</div></div>';
          }).join('');
          extra='<div class="vt-more-wrap"><div class="vt-peek">'+
            '<span class="vt-dot '+firstTone+'" aria-hidden="true"></span>'+quickEntry+'</div>'+
            '<details class="vt-more"'+(isOpen?' open':'')+'>'+
            '<summary class="vt-summary" aria-label="'+esc('展开或收起'+row.title+'的其他 '+rest.length+' 项')+'">'+
            '<span class="vt-sum-pill"><span class="vt-expand">'+esc(closedLabel)+'</span><span class="vt-collapse">收起</span><span class="vt-caret" aria-hidden="true">▾</span></span>'+
            '</summary><div class="vt-subs">'+subrows+'</div></details></div>';
        }
        return '<article class="vt-item'+(rest.length?' vt-has-more':'')+'" data-vt-row="'+esc(rowId)+'"><div class="vt-main">'+
          '<span class="vt-tag '+toneClass(s)+'">'+esc(s.tag)+'</span>'+
          '<a class="vt-title" href="'+esc(ProjectSpace.path(row,''))+'">'+esc(row.title)+'</a>'+
          '<div class="vt-desc">'+mainDesc+'</div>'+
          '<div class="vt-act">'+actionLink(s,'vt-primary')+'</div></div>'+
          extra+'</article>';
      }).join('');
      const pager=pages>1?button('prev','上一页',shownPage?'':'disabled')+'<span class="vt-page-num">'+(shownPage+1)+' / '+pages+'</span>'+button('next','下一页',shownPage+1<pages?'':'disabled'):'';
      const range=[notice,busy&&!snapshot&&links?'正在核对实验…':coverage,...issues].filter(Boolean).join(' · ');
      const emptyText=busy?'正在核对实验…':snapshot?.denied?'当前账号无权查看部分实验，无法确认全部事项':
        hasError?'部分来源读取失败，暂时无法确认当前范围事项':'当前范围暂无匹配事项';
      const foot=(range||pager||snapshot?.more||snapshot?.error)?'<footer class="vt-foot"><span role="status" class="vt-range'+(hasError||notice?' vt-foot-warn':'')+'">'+esc(range)+'</span>'+
        '<div class="vt-foot-ops">'+(snapshot?.more?button('more','再查 '+Math.min(batch,snapshot.more)+' 项实验',busy?'disabled':''):'')+
        (snapshot?.error?button('retry','重试读取'):'')+pager+'</div></footer>':'';
      const html='<div class="v-line vt-head"><div class="vt-head-left"><h2>今日工作台</h2>'+
        '<div class="vt-tabs" role="group" aria-label="按事项查看" title="按项目计数，同一项目可以有多类事项">'+tabs+'</div></div>'+
        dayControl+'</div>'+
        (links?'<div class="vt-rows">'+links+'</div>':'<p class="vt-empty'+(hasError?' vt-empty-error':'')+'">'+esc(emptyText)+'</p>')+foot;
      if(markup===html)return;
      const focusState=captureFocus();
      host.innerHTML=markup=html;host.hidden=false;
      if(focusState)restoreFocus(focusState,false);
      else if(restore&&document.activeElement===document.body)restoreFocus(restore,true);
    }
    function clear(){
      captureDisclosures();
      ctrl?.abort();busy=false;review={};correction={};cards=[];selected=[];coverage='';snapshot=null;
      host.removeAttribute('aria-busy');
      host.replaceChildren();host.hidden=true;markup='';
    }
    async function refresh(){
      if(!alive()||busy||!brief?.readBrief)return;
      const list=projectProgress.list(rows,feedbackRecords(),reportToday()).map(i=>i.row).filter(r=>r.state==='实验中'&&brief.eligible(r));
      const wanted=list.slice(0,limit);
      ctrl=new AbortController();
      const req=ctrl.signal;
      const readSignal=globalThis.AbortSignal?.any&&AbortSignal.timeout?
        AbortSignal.any([req,AbortSignal.timeout(15000)]):req;
      busy=true;render();
      const result=[];
      let partial=0,miss=0,unavailable=0,denied=0,failed=0,returned=0;
      for(let i=0;i<wanted.length;i+=batch){
        const chunk=wanted.slice(i,i+batch);
        try{
          const data=await brief.readBrief(chunk,readSignal);
          if(!alive()||req.aborted)return;
          if(data.enabled===false){unavailable+=chunk.length;continue;}
          for(const row of chunk){
            const qs=data.items.filter(c=>c.demandId===String(row.id));
            const total=data.totals?.[row.id]??qs.length;
            if(!rows.includes(row)||!brief.eligible(row)||Math.min(4,total)!==qs.length||
              qs.some(c=>c.latestAttempt?.historical||!brief.current(c.latestAttempt,row))){miss++;continue;}
            if(qs.length)returned++;
            if(total>qs.length)partial++;
            result.push(...qs);
          }
        }catch(error){
          if(req.aborted)return;
          if(error?.status===401||error?.status===403)denied+=chunk.length;
          else failed+=chunk.length;
        }
      }
      if(!alive()||req.aborted)return;
      busy=false;cards=result;
      snapshot={more:list.length-wanted.length,error:failed,denied};
      coverage=list.length?[demoMode?'模拟分析':'实验回传',
        '已查 '+(wanted.length-failed-denied-miss-unavailable)+'/'+list.length+' 项',returned+' 项有回传',
        denied&&denied+' 项无权查看',unavailable&&unavailable+' 项暂无可读取的分析应用',partial&&partial+' 项仅列最近 4 题',
        miss&&miss+' 项版本待核对',failed&&failed+' 项读取失败'].filter(Boolean).join(' · '):'暂无在跑的共享实验';
      render();
    }
    // A slow response must not take focus away from the user's next action.
    if(restore)for(const type of ['pointerdown','keydown','wheel','touchstart'])
      document.addEventListener(type,()=>{restore=null;},{once:true,signal,capture:true,passive:true});
    root.addEventListener('click',e=>{
      const el=e.target.closest('a[href],[data-vt-act]');
      if(!el||!alive()||e.defaultPrevented)return;
      if(el.matches('a')){
        // Directory links retain the work list view but restore their own
        // position. Only a link inside this panel supplies a focus target.
        if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&
            (host.contains(el)||el.closest('[data-v-results]')))remember(el);
        return;
      }
      if(!host.contains(el))return;
      const k=el.dataset.vtAct;
      notice='';
      if(k.startsWith('attention-')){
        const row=rows.find(r=>String(r.id)===k.slice(10));
        if(row){remember(el);ProjectAttention.goTo(row);}
        return;
      }
      if(k==='day'){
        if(selected.length&&brief.openSelection(selected,'day'))remember(el);
        else{notice='项目范围已变化，请重新核对';render();void refresh();}
        return;
      }
      if(k==='more'||k==='retry'){if(k==='more')limit+=batch;void refresh();return;}
      if(k.startsWith('tab-')){group=k.slice(4);page=0;}
      if(k==='next')page=shownPage+1;if(k==='prev')page=shownPage-1;
      render();
    },{signal});
    const timer=setInterval(refresh,60000);
    signal.addEventListener('abort',()=>{clearInterval(timer);clear();},{once:true});
    document.addEventListener('visibilitychange',()=>document.hidden?clear():refresh(),{signal});
    window.addEventListener('pagehide',clear,{signal});
    window.addEventListener('pageshow',e=>{if(e.persisted)void refresh();},{signal});
    render();void refresh();
    return {reviews:r=>{review=r;render();},corrections:c=>{correction=c;render();}};
  }
  return {slot,rank,mount};
})();
