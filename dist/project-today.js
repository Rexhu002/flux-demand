'use strict';
// Directory triage is a projection of receipts and dated tasks. It never
// acknowledges a task, persists its contents or runs an experiment query.
globalThis.ProjectToday=(()=>{
  const size=4,batch=12;
  const labels={all:'全部',review:'待复核',due:'已到期',wait:'等数据'};
  // Only carry navigation hints across a same-tab visit. Each new directory
  // must read its own authorized items, including which ones can join a draft.
  let returnTo,liveState,returnLimitGuard;
  const stateKey=()=>[ProjectSpace.visitKey(),workspaceState.projection||'',
    Boolean(workspaceState.access?.restricted),Boolean(globalThis.ProjectBrief?.openSelection)].join('/');
  const questionScopeKey=()=>[stateKey(),ProjectSpace.userKey?.()||'',reportToday(),
    workspaceState.access?.managementRole||'',Boolean(workspaceState.access?.publicReadOnly),
    Boolean(demoMode)].join('/');
  function createReviewNavigator() {
    'use strict';

    var NEXT_BUTTON_ID = 'next-review';
    var NEXT_BUTTON_LABEL = '下一条待复核';
    var END_NOTICE_TEXT = '已是最后一条，本批结束';
    var CONTAINER_STYLE = 'display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px 8px;max-width:100%';
    var TITLE_STYLE = 'min-width:0;overflow-wrap:anywhere';

    var state = null;

    function isObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    function isNonEmptyString(value) {
      return typeof value === 'string' && value.trim().length > 0;
    }

    function isValidPage(value) {
      return typeof value === 'number' && Number.isInteger(value) && value >= 0;
    }

    function readIdentity(item) {
      if (!isObject(item)) {
        return null;
      }
      var project = item.project;
      var question = item.question;
      var token = item.token;
      if (!isNonEmptyString(project) || !isNonEmptyString(question) || !isNonEmptyString(token)) {
        return null;
      }
      return {
        project: project,
        question: question,
        token: token
      };
    }

    function sameIdentity(a, b) {
      return (
        a.project === b.project &&
        a.question === b.question &&
        a.token === b.token
      );
    }

    function cloneQueueItem(item) {
      return {
        project: item.project,
        question: item.question,
        token: item.token,
        page: item.page === 0 ? 0 : item.page
      };
    }

    function reset() {
      state = null;
    }

    function start(list, current, scope) {
      reset();

      if (!Array.isArray(list) || list.length === 0) {
        return false;
      }
      if (!isNonEmptyString(scope)) {
        return false;
      }

      var currentId = readIdentity(current);
      if (!currentId) {
        return false;
      }

      var seen = new Map();
      var currentIndex = -1;
      var remaining = [];

      for (var i = 0; i < list.length; i++) {
        if (!(i in list)) {
          return false;
        }

        var rawItem = list[i];
        var itemId = readIdentity(rawItem);
        if (!itemId) {
          return false;
        }

        var page = rawItem.page;
        if (!isValidPage(page)) {
          return false;
        }

        var projectMap = seen.get(itemId.project);
        if (!projectMap) {
          projectMap = new Map();
          seen.set(itemId.project, projectMap);
        }

        var tokenSet = projectMap.get(itemId.question);
        if (!tokenSet) {
          tokenSet = new Set();
          projectMap.set(itemId.question, tokenSet);
        }

        if (tokenSet.has(itemId.token)) {
          return false;
        }
        tokenSet.add(itemId.token);

        if (currentIndex === -1 && sameIdentity(itemId, currentId)) {
          currentIndex = i;
        }

        if (currentIndex !== -1) {
          remaining.push({
            project: itemId.project,
            question: itemId.question,
            token: itemId.token,
            page: page === 0 ? 0 : page
          });
        }
      }

      if (currentIndex === -1) {
        return false;
      }

      state = {
        scope: scope,
        items: remaining,
        index: 0,
        basePosition: currentIndex + 1,
        total: list.length,
        inFlight: false,
        lastAdvanced: null
      };

      return true;
    }

    function render(current, scope, title, escape, makeButton) {
      if (!state || !isNonEmptyString(scope) || scope !== state.scope) {
        return '';
      }
      if (typeof escape !== 'function') {
        return '';
      }

      var currentId = readIdentity(current);
      if (!currentId) {
        return '';
      }

      var active = state.items[state.index];
      if (!active || !sameIdentity(currentId, active)) {
        return '';
      }

      var parts = [];
      if (isNonEmptyString(title)) {
        var escapedTitle = escape(title);
        if (typeof escapedTitle !== 'string') {
          return '';
        }
        parts.push('<span style="' + TITLE_STYLE + '">' + escapedTitle + '</span>');
      }

      var isLast = state.index >= state.items.length - 1;
      var buttonHtml = '';
      if (!isLast) {
        if (typeof makeButton !== 'function') {
          return '';
        }
        buttonHtml = makeButton(NEXT_BUTTON_ID, NEXT_BUTTON_LABEL);
        if (typeof buttonHtml !== 'string' || buttonHtml.length === 0) {
          return '';
        }
      }

      var position = state.basePosition + state.index;
      parts.push('<span>待复核 ' + position + '/' + state.total + '</span>');

      if (isLast) {
        parts.push('<span>' + END_NOTICE_TEXT + '</span>');
      } else {
        parts.push(buttonHtml);
      }

      return '<span data-review-navigator style="' + CONTAINER_STYLE + '">' + parts.join(' ') + '</span>';
    }

    function advance(current, scope, open) {
      if (!state) {
        return false;
      }

      var session = state;
      if (session.inFlight) {
        return false;
      }

      var currentId = readIdentity(current);
      if (!isNonEmptyString(scope) || scope !== session.scope || !currentId) {
        reset();
        return false;
      }

      var active = session.items[session.index];
      if (!active) {
        reset();
        return false;
      }

      if (!sameIdentity(currentId, active)) {
        if (session.lastAdvanced && sameIdentity(currentId, session.lastAdvanced)) {
          return false;
        }
        reset();
        return false;
      }

      if (session.index >= session.items.length - 1) {
        return false;
      }

      if (typeof open !== 'function') {
        reset();
        return false;
      }

      var nextIndex = session.index + 1;
      var nextItem = session.items[nextIndex];
      if (!nextItem) {
        reset();
        return false;
      }

      var prevIdentity = {
        project: active.project,
        question: active.question,
        token: active.token
      };
      var nextPayload = cloneQueueItem(nextItem);

      session.inFlight = true;
      session.items[session.index] = null;
      session.index = nextIndex;
      session.lastAdvanced = prevIdentity;

      var opened = false;
      try {
        opened = open(nextPayload) === true;
      } catch (err) {
        opened = false;
      } finally {
        session.inFlight = false;
      }

      if (!opened) {
        if (state === session) {
          reset();
        }
        return false;
      }

      return true;
    }

    return {
      start: start,
      render: render,
      advance: advance,
      reset: reset
    };
  }

  const reviewKey=pin=>({project:pin.demandId,question:pin.key,token:pin.receipt});
  function reviewNavigation(pin,title,makeButton){
    if(!pin?.fromToday||!hasReturn())return '';
    return returnTo.review?.render(reviewKey(pin),questionScopeKey(),title,esc,makeButton)||'';
  }
  function openNextReview(pin){
    if(!pin?.fromToday||!hasReturn())return false;
    const entry=returnTo;
    return entry.review?.advance(reviewKey(pin),questionScopeKey(),next=>{
      const row=rows.find(r=>String(r.id)===next.project);
      if(row?.state!=='实验中'||!ProjectBrief.eligible(row))return false;
      const href=ProjectSpace.path(row,'experiments','q-'+next.question);
      if(!ProjectBrief.pinQuestion({demandId:next.project,key:next.question,receipt:next.token}))return false;
      entry.page=next.page;
      entry.focus={kind:'link',rowId:next.project,href,title:false};
      entry.top=null;
      location.hash=href;
      return true;
    })||false;
  }
  function clearReturnLimit(dropHint=false){
    returnLimitGuard?.abort();
    returnLimitGuard=null;
    if(dropHint&&returnTo){returnTo.review?.reset();returnTo.limit=0;returnTo.questionScope='';}
  }
  function reset(){clearReturnLimit();returnTo=null;liveState=null;}
  function hasReturn(){return Boolean(returnTo&&returnTo.key===stateKey());}
  function slot(){
    const access=workspaceState.access;
    const key=stateKey();
    if(returnTo&&returnTo.key!==key){clearReturnLimit();returnTo=null;}
    if(liveState&&liveState.key!==key)liveState=null;
    if(access?.publicReadOnly||access?.restricted){clearReturnLimit();returnTo=null;liveState=null;return '';}
    return '<section id="today-workbench" class="v-card vt-today" aria-label="今日工作台" data-vt hidden></section>';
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
  function signalSubject(s){
    return (s.method==='did'?'DID · ':'')+(s.question?.label||s.question?.id||'');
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
  function rank(work,records,today,{reviews=[],corrections=[],cards=[],signals=[]}={}){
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
    const seenQuestions=new Set();
    for(const sig of signals){
      if(!sig||(sig.kind!=='review'&&sig.kind!=='wait')||!sig.key||byId.get(String(sig.demandId))?.state!=='实验中')continue;
      const qid=String(sig.demandId)+'/'+sig.key;
      if(seenQuestions.has(qid))continue;
      seenQuestions.add(qid);
      const isReview=sig.kind==='review';
      const subject=signalSubject(sig);
      const win=coverageWindow(sig);
      let detail='',shortState='';
      if(isReview){
        if(sig.summary){
          detail=sig.summary;
          shortState='需复核';
        }else if(sig.check){
          detail=formatIssue(sig.check);
          shortState=detail;
        }else{
          shortState='需复核';
          detail=win?'需复核 · '+win:'需复核';
        }
      }else{
        const cov=sig.status;
        if(cov==='pending'){
          shortState='本次待产出';
          detail=win?'本次待产出 · '+win:'本次待产出';
        }else if(cov==='no_data'){
          shortState='已产出无数据';
          detail='已产出无数据';
        }else if(cov==='rendered_scope_only'){
          shortState='仅页面可见范围';
          detail=win?'仅页面可见范围 · '+win:'仅页面可见范围';
        }else if(cov==='partial'){
          shortState=sig.baseline?'双窗口覆盖不足':'覆盖不足';
          detail=win?'覆盖不足 · '+win:'覆盖不足';
        }else{
          shortState='待核对';
          detail=win?'待核对 · '+win:'待核对';
        }
      }
      add(sig.demandId,{type:isReview?'review':'wait',priority:isReview?2:5,tag:isReview?'数据复核':'等数据',
        subject,detail,shortState,priorNote:'',text:subject?subject+' · '+detail:detail,
        action:isReview?'核对数据':'看覆盖',path:'experiments/q-'+sig.key,questionKey:sig.key});
    }
    for(const c of cards){
      const a=c.latestAttempt;
      if(!a||a.historical||byId.get(String(c.demandId))?.state!=='实验中')continue;
      const qid=String(c.demandId)+'/'+(c.key||'');
      if(c.key&&seenQuestions.has(qid))continue;
      if(c.key)seenQuestions.add(qid);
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
  const sameIdList=(a,b)=>a.length===b.length&&a.every((id,i)=>id===b[i]);
  function similarTitleIds(slice){
    const byPrefix=new Map();
    for(const {row} of slice){
      const key=String(row.title||'').trim().slice(0,4).toLowerCase();
      if(!key)continue;
      if(!byPrefix.has(key))byPrefix.set(key,[]);
      byPrefix.get(key).push(String(row.id));
    }
    const dup=new Set();
    for(const ids of byPrefix.values())if(ids.length>1)for(const id of ids)dup.add(id);
    return dup;
  }
  function mount(root,signal,active){
    const host=root.querySelector('[data-vt]');
    if(!host)return;
    const brief=globalThis.ProjectBrief;
    const mountKey=stateKey();
    const mountQuestionScope=questionScopeKey();
    clearReturnLimit();
    const savedReturn=returnTo;
    returnTo=null;
    if(liveState&&liveState.key!==mountKey)liveState=null;
    const resume=savedReturn?.key===mountKey?savedReturn:liveState?.key===mountKey?liveState:null;
    const restoredLimit=!demoMode&&savedReturn?.key===mountKey&&savedReturn.questionScope===mountQuestionScope&&
      Number.isSafeInteger(savedReturn.limit)&&savedReturn.limit>batch?savedReturn.limit:batch;
    let group=resume?.group||'all',page=resume?.page||0,limit=restoredLimit,ctrl,snapshot,markup='',busy=false;
    let restore=savedReturn?.key===mountKey?savedReturn.focus:null,shownPage=0,notice='';
    let restorePos=savedReturn?.key===mountKey&&savedReturn.focus?{scrollY:savedReturn.scrollY,top:savedReturn.top}:null;
    let selecting=Boolean(resume?.selecting),selectionNotice='';
    let returnScope=savedReturn?.key===mountKey&&savedReturn.dayIds?.length?
      {group:savedReturn.group||'all',page:savedReturn.page||0,ids:[...savedReturn.dayIds],selecting:Boolean(savedReturn.selecting)}:
      resume?.returnScope?{...resume.returnScope,ids:[...resume.returnScope.ids]}:null;
    const explicitIds=new Set(resume?.explicitIds||[]);
    let renderedDayIds=[],preSettleIds=[],lastViewKey='',lastPageEligibleIds=[],lastEffectiveIds=[];
    let dayHovered=false,dayScopeChangedGuard=false,lastAsyncChangeAt=0,remounting=false;
    let review={},reviewSettled=false,correction={},correctionSettled=false,coverage='',cards=[],analysisSignals=[],loadingPage=0;
    const receiptMap=new Map();
    const openedRows=new Set(resume?.opened);
    const alive=()=>!signal.aborted&&active()&&host.isConnected&&!document.hidden&&stateKey()===mountKey;
    const hasAnalysisReader=()=>Boolean(demoMode?brief?.readBrief:(brief?.readAttention||brief?.readBrief));
    const canHavePersonalReview=row=>Boolean(row&&globalThis.ProjectReviews?.available?.()&&globalThis.ProjectReviews.available(row));
    const reviewsFeedActive=()=>Boolean(globalThis.ProjectReviews?.available?.()&&rows.some(r=>globalThis.ProjectReviews.available(r)));
    const correctionsFeedActive=()=>Boolean(globalThis.ProjectCorrections&&root.querySelector('[data-vc-count]')&&
      !demoMode&&workspaceState.access?.historyCorrections===true&&workspaceState.access?.managementRole);
    const button=(cmd,title,extra='')=>'<button type="button" data-vt-act="'+esc(cmd)+'" '+extra+'>'+title+'</button>';
    const emitSelection=(isSelecting,count)=>{
      root.dispatchEvent(new CustomEvent('vt-selection-state',{detail:{selecting:Boolean(isSelecting),count:Number(count)||0}}));
    };
    function syncLiveState(){
      if(stateKey()!==mountKey){liveState=null;return;}
      liveState={key:mountKey,group,page,opened:[...openedRows],selecting,explicitIds:selecting?[...explicitIds]:[],
        returnScope:returnScope?{group:returnScope.group,page:returnScope.page,ids:[...returnScope.ids],selecting:returnScope.selecting}:null};
    }
    function computeView(){
      const today=reportToday(),work=projectProgress.list(rows,feedbackRecords(),today);
      const items=rank(work,rows,today,{reviews:review.projects,corrections:correction.projects,cards,signals:analysisSignals});
      const match=(i,k)=>k==='all'||i.signals.some(s=>s.type===k);
      const visible=items.filter(i=>match(i,group));
      const pages=Math.max(1,Math.ceil(visible.length/size));
      const hasTracked=work.some(i=>i.row.state==='实验中'&&brief?.eligible(i.row));
      const readerReady=hasAnalysisReader();
      const awaitingExperiments=Boolean(readerReady&&!snapshot&&hasTracked&&group!=='due');
      const awaitingReviews=Boolean((group==='all'||group==='review')&&reviewsFeedActive()&&!reviewSettled);
      const awaitingCorrections=Boolean((group==='all'||group==='review')&&correctionsFeedActive()&&!correctionSettled);
      const returnInGroup=Boolean(returnScope&&group===returnScope.group);
      const returnNeedsExp=Boolean(returnInGroup&&group!=='due'&&readerReady&&hasTracked);
      const returnNeedsReviews=Boolean(returnInGroup&&(group==='all'||group==='review')&&reviewsFeedActive());
      const returnNeedsCorrections=Boolean(returnInGroup&&(group==='all'||group==='review')&&correctionsFeedActive());
      const waitingReturnFeed=Boolean((returnNeedsExp&&Boolean(snapshot?.error||snapshot?.more))||
        (returnNeedsReviews&&(!reviewSettled||review.error))||
        (returnNeedsCorrections&&(!correctionSettled||correction.error)));
      const waitingPage=Boolean((awaitingExperiments||awaitingReviews||awaitingCorrections||waitingReturnFeed)&&page>pages-1);
      // Do not substitute page 0 when a higher requested page is still awaiting experiment, review or correction receipts.
      const currentPage=waitingPage?page:Math.min(page,pages-1);
      const slice=waitingPage?[]:visible.slice(currentPage*size,(currentPage+1)*size);
      const eligible=slice.filter(i=>brief?.eligible(i.row));
      const eligibleIds=eligible.map(i=>String(i.row.id));
      return {today,items,match,visible,pages,currentPage,slice,eligible,eligibleIds,awaitingExperiments,awaitingReviews,awaitingCorrections,waitingPage,
        returnNeedsExp,returnNeedsReviews,returnNeedsCorrections,awaitingExpLoad:Boolean(readerReady&&!snapshot&&hasTracked)};
    }
    function pruneExplicit(items,awaitingExperiments){
      if(!explicitIds.size)return 0;
      const byRowId=new Map(rows.map(r=>[String(r.id),r]));
      const allEligible=new Set(items.filter(i=>brief?.eligible(i.row)).map(i=>String(i.row.id)));
      let dropped=0;
      for(const id of [...explicitIds]){
        const row=byRowId.get(id);
        if(!row||!brief?.eligible(row)){explicitIds.delete(id);dropped++;continue;}
        if(allEligible.has(id))continue;
        if(busy||awaitingExperiments)continue;
        const reviewPossible=canHavePersonalReview(row);
        if(reviewPossible&&!reviewSettled)continue;
        const reviewFailed=Boolean(reviewPossible&&review.error);
        if(snapshot?.invalidIds?.has(id)&&!reviewFailed){explicitIds.delete(id);dropped++;continue;}
        const pending=Boolean(snapshot?.unreadIds?.has(id)||snapshot?.failedIds?.has(id)||reviewFailed||
          (correction.error&&lastEffectiveIds.includes(id)));
        if(!pending&&snapshot){explicitIds.delete(id);dropped++;}
      }
      return dropped;
    }
    function unverifiedExplicit(items,visible,eligibleSet){
      const empty={failed:[],unread:[],loading:[],reviewFailed:false,all:[]};
      if(!selecting||group==='due'||!explicitIds.size)return empty;
      const byRowId=new Map(rows.map(r=>[String(r.id),r]));
      const allEligible=new Set(items.filter(i=>brief?.eligible(i.row)).map(i=>String(i.row.id)));
      const groupEligible=new Set(visible.filter(i=>brief?.eligible(i.row)).map(i=>String(i.row.id)));
      const failed=[],unread=[],loading=[];
      let reviewFailed=false;
      for(const id of explicitIds){
        if(eligibleSet.has(id))continue;
        const row=byRowId.get(id);
        const reviewPossible=(group==='all'||group==='review')&&canHavePersonalReview(row);
        if(group==='review'&&allEligible.has(id)&&!groupEligible.has(id)){
          const expectedHere=!returnScope||returnScope.group!=='review'||returnScope.ids.includes(id);
          if(reviewPossible&&expectedHere){
            if(!reviewSettled){loading.push(id);continue;}
            if(review.error){failed.push(id);reviewFailed=true;continue;}
          }
          continue;
        }
        if(allEligible.has(id))continue;
        if(reviewPossible&&!reviewSettled){loading.push(id);continue;}
        if(reviewPossible&&review.error){failed.push(id);reviewFailed=true;continue;}
        if(snapshot?.invalidIds?.has(id))continue;
        if(snapshot?.unreadIds?.has(id))unread.push(id);
        else if(snapshot?.failedIds?.has(id)||(correction.error&&lastEffectiveIds.includes(id)))failed.push(id);
      }
      return {failed,unread,loading,reviewFailed,all:[...loading,...failed,...unread]};
    }
    function pendingReturnState(currentPage,waitingPage,returnNeedsExp,returnNeedsReviews,returnNeedsCorrections,submitIds){
      if(!returnScope||(!returnNeedsExp&&!returnNeedsReviews&&!returnNeedsCorrections))
        return {loading:false,failed:false,unread:false,source:''};
      const matches=!waitingPage&&currentPage===returnScope.page&&sameIdList(submitIds,returnScope.ids);
      if(matches)return {loading:false,failed:false,unread:false,source:''};
      const expLoading=returnNeedsExp&&(busy||!snapshot);
      const revLoading=returnNeedsReviews&&!reviewSettled;
      const corrLoading=returnNeedsCorrections&&!correctionSettled;
      if(expLoading||revLoading||corrLoading){
        const source=expLoading&&!revLoading&&!corrLoading?'exp':
          revLoading&&!expLoading&&!corrLoading?'review':
          corrLoading&&!expLoading&&!revLoading?'correction':'both';
        return {loading:true,failed:false,unread:false,source};
      }
      const expFailed=returnNeedsExp&&Boolean(snapshot?.error);
      const revFailed=returnNeedsReviews&&Boolean(review.error);
      const corrFailed=returnNeedsCorrections&&Boolean(correction.error);
      if(expFailed||revFailed||corrFailed){
        const source=expFailed&&!revFailed&&!corrFailed?'exp':
          revFailed&&!expFailed&&!corrFailed?'review':
          corrFailed&&!expFailed&&!revFailed?'correction':'both';
        return {loading:false,failed:true,unread:false,source};
      }
      if(returnNeedsExp&&snapshot?.more)return {loading:false,failed:false,unread:true,source:'exp'};
      return {loading:false,failed:false,unread:false,source:''};
    }
    const returnFeedLabel=source=>source==='exp'?'实验':source==='correction'?'依据订正':source==='review'?'个人复核':'实验与复核';
    function captureFocus(el=document.activeElement){
      if(!el||!host.contains(el))return null;
      const rowId=el.closest('article[data-vt-row]')?.dataset.vtRow||null;
      if(el.dataset.vtAct)return {kind:'act',key:el.dataset.vtAct,rowId};
      if(el.dataset.vtPick)return {kind:'pick',rowId:el.dataset.vtPick};
      if(el.id==='today-workbench-title')return {kind:'heading'};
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
    function trackQuestionReturn(entry,expectedHash,fromHash){
      clearReturnLimit();
      if(!entry||!expectedHash)return;
      const guard=new AbortController();
      returnLimitGuard=guard;
      const {signal:guardSignal}=guard;
      const scope=entry.questionScope;
      const drop=()=>{
        if(returnTo===entry)clearReturnLimit(true);
        else clearReturnLimit();
      };
      const isTodayHash=h=>{
        if(!h)return fromHash==='';
        const route=ProjectSpace.route?.(h);
        return Boolean(route&&!route[1]&&!route[2]);
      };
      window.addEventListener('hashchange',()=>{
        if(returnTo!==entry){clearReturnLimit();return;}
        if(root?.hidden||demoMode||questionScopeKey()!==scope){drop();return;}
        const h=location.hash;
        if(h===(entry.review?entry.focus.href:expectedHash)||isTodayHash(h))return;
        drop();
      },{signal:guardSignal});
      window.addEventListener('pagehide',()=>{
        if(returnTo===entry)returnTo=null;
        liveState=null;
        clearReturnLimit();
      },{signal:guardSignal});
      const observer=root&&typeof MutationObserver==='function'?new MutationObserver(()=>{if(root.hidden)drop();}):null;
      observer?.observe(root,{attributes:true,attributeFilter:['hidden']});
      guardSignal.addEventListener('abort',()=>observer?.disconnect(),{once:true});
    }
    function remember(el,dayIds=null,questionReturn=null){
      captureDisclosures();
      syncLiveState();
      clearReturnLimit();
      const inHost=Boolean(el&&host.contains(el));
      const rect=inHost?el.getBoundingClientRect():null;
      const keepLimit=Boolean(questionReturn&&!demoMode&&!dayIds&&questionScopeKey()===mountQuestionScope&&
        Number.isSafeInteger(questionReturn.limit)&&questionReturn.limit>batch&&questionReturn.hash);
      const entry={key:mountKey,group,page:shownPage,opened:[...openedRows],focus:inHost?captureFocus(el):null,
        scrollY:inHost?window.scrollY:null,top:rect&&rect.height>0?rect.top:null,
        selecting,explicitIds:selecting?[...explicitIds]:null,dayIds,
        limit:keepLimit?questionReturn.limit:0,
        questionScope:keepLimit?mountQuestionScope:''};
      returnTo=entry;
      if(group==='review'&&questionReturn?.pin&&inHost&&!busy&&snapshot?.mode==='attention'&&
          questionScopeKey()===mountQuestionScope){
        // Freeze only confirmed question locators in the original filtered order.
        const list=computeView().visible.flatMap(({row,signals},i)=>{
          const project=String(row.id);
          return signals.filter(s=>s.type==='review'&&s.questionKey).map(s=>({
            project,question:s.questionKey,token:receiptMap.get(project+'/'+s.questionKey),page:Math.floor(i/size)
          }));
        });
        entry.questionScope=mountQuestionScope;
        entry.review=createReviewNavigator();
        entry.review.start(list,reviewKey(questionReturn.pin),mountQuestionScope);
      }
      if(keepLimit||entry.review)trackQuestionReturn(entry,questionReturn.hash,location.hash);
    }
    function applyReturnScroll(target,pos){
      if(!alive()||!target?.isConnected)return;
      if(pos&&Number.isFinite(pos.top)){
        const box=target.getBoundingClientRect();
        if(box.width>0||box.height>0){
          const bar=document.querySelector('.work>.top');
          const topOffset=bar?Math.max(0,Math.round(bar.getBoundingClientRect().bottom)):0;
          const vh=Math.min(window.innerHeight,globalThis.visualViewport?.height||window.innerHeight);
          const clampedY=Math.max(topOffset+12,Math.min(pos.top,vh-box.height-12));
          if(Math.abs(box.top-clampedY)>1)window.scrollBy({top:box.top-clampedY,behavior:'instant'});
        }
      }else if(pos&&Number.isFinite(pos.scrollY)&&pos.scrollY>0){
        window.scrollTo({top:pos.scrollY,behavior:'instant'});
      }
      if(typeof ProjectSpace?.revealFocused==='function')ProjectSpace.revealFocused(target);
      else target.scrollIntoView({block:'nearest',behavior:'instant'});
    }
    function resolveFallback(kind){
      const heading=host.querySelector('#today-workbench-title');
      const activeTab=host.querySelector('[data-vt-act^="tab-"][aria-pressed="true"]');
      const firstPick=host.querySelector('[data-vt-pick]:not(:disabled)');
      const enabled=k=>host.querySelector('[data-vt-act="'+k+'"]:not(:disabled)');
      if(kind==='heading')return heading;
      if(kind==='first-pick')return firstPick||enabled('select-cancel')||heading;
      if(kind==='select-open')return enabled('select-open')||heading;
      if(kind==='day')return enabled('day')||heading;
      if(kind==='next')return enabled('prev')||activeTab||heading;
      if(kind==='prev')return enabled('next')||activeTab||heading;
      if(kind==='select-all')return enabled('select-clear')||enabled('day')||heading;
      if(kind==='select-clear')return enabled('select-all')||firstPick||enabled('select-cancel')||heading;
      if(kind==='select-cancel')return enabled('select-open')||heading;
      return activeTab||heading;
    }
    function restoreFocus(state,returning,overrideTarget=null,settled=false){
      let target=null;
      let fallbackUsed=false;
      if(overrideTarget){
        target=resolveFallback(overrideTarget);
      }else if(state){
        if(state.kind==='heading'){
          target=host.querySelector('#today-workbench-title');
        }else if(state.kind==='pick'){
          target=[...host.querySelectorAll('[data-vt-pick]')].find(el=>el.dataset.vtPick===state.rowId&&!el.disabled)||null;
          if(!target&&(!returning||settled)){
            const rowEl=[...host.querySelectorAll('article[data-vt-row]')].find(a=>a.dataset.vtRow===state.rowId);
            target=rowEl?.querySelector('.vt-title')||resolveFallback('first-pick');
            fallbackUsed=true;
          }
        }else{
          const scope=state.rowId?[...host.querySelectorAll('article[data-vt-row]')].find(a=>a.dataset.vtRow===state.rowId):host;
          if(scope){
            // A shortcut precedes its full action and is hidden when expanded.
            // If a refresh changed the order, follow the question, not the column.
            target=state.kind==='summary'?scope.querySelector('details.vt-more > summary'):
              [...scope.querySelectorAll('a[href],[data-vt-act]')].find(el=>
                (!el.matches('.vt-quick')||!el.closest('.vt-more-wrap').querySelector('details').open)&&
                (state.kind==='act'?el.dataset.vtAct===state.key:
                  el.getAttribute('href')===state.href&&el.matches('.vt-title')===state.title));
          }
          if((!target||target.disabled)&&(!returning||settled)){
            target=state.rowId?(scope?.querySelector('.vt-title')||resolveFallback('tab')||host.querySelector('#today-workbench-title')):
              state.kind==='act'?resolveFallback(state.key):
              host.querySelector('#today-workbench-title');
            fallbackUsed=true;
          }
        }
      }
      if(!target||target.disabled){
        if(returning&&settled){restore=null;restorePos=null;}
        return;
      }
      const more=target.closest('details');
      if(more&&state?.kind!=='summary')more.open=true;
      target.focus({preventScroll:true});
      if(returning){
        const pos=fallbackUsed?{scrollY:restorePos?.scrollY,top:null}:restorePos;
        restore=null;restorePos=null;
        // The hash router resets scroll after mounting the view.
        requestAnimationFrame(()=>{
          if(alive()&&document.activeElement===target)applyReturnScroll(target,pos);
        });
      }
    }
    function render(source='user',opts={}){
      if(!alive())return;
      captureDisclosures();
      host.setAttribute('aria-busy',String(busy));
      const {items,match,visible,pages,currentPage,slice,eligible,eligibleIds,awaitingExperiments,awaitingReviews,awaitingCorrections,waitingPage,
        returnNeedsExp,returnNeedsReviews,returnNeedsCorrections,awaitingExpLoad}=computeView();
      shownPage=currentPage;
      const viewKey=group+':'+shownPage;
      const eligibleSet=new Set(eligibleIds);
      const canBrief=Boolean(brief?.openSelection);
      let pruned=0;
      if(!canBrief){selecting=false;explicitIds.clear();}
      else if(selecting)pruned=pruneExplicit(items,awaitingExperiments);
      const hasEligible=eligibleIds.length>0;
      const effectiveIds=selecting?eligibleIds.filter(id=>explicitIds.has(id)):eligibleIds;
      const unverified=unverifiedExplicit(items,visible,eligibleSet);
      const activeUnverified=unverified.all;
      const submitIds=selecting?effectiveIds:eligibleIds;
      const pendingReturn=pendingReturnState(shownPage,waitingPage,returnNeedsExp,returnNeedsReviews,returnNeedsCorrections,submitIds);
      const returnBlocked=pendingReturn.loading||pendingReturn.failed||pendingReturn.unread;
      const awaitingDefaultScope=Boolean(!selecting&&(awaitingExperiments||pendingReturn.loading));
      const focusState=captureFocus();
      const dayIsHovered=Boolean(dayHovered||host.querySelector('[data-vt-act="day"]:hover,.vt-day-actions:hover'));
      const dayIsFocused=Boolean(focusState?.kind==='act'&&focusState.key==='day');
      let focusOverride=opts.fallbackFocus||null;
      if(pruned){
        selectionNotice=pruned+' 项已不可带入，已移出已选';
        if(dayIsFocused)focusOverride='heading';
        if(dayIsHovered||dayIsFocused)dayScopeChangedGuard=true;
      }
      if(source==='async'){
        const settled=!busy&&!awaitingExperiments&&!pendingReturn.loading;
        if(selecting){
          if((activeUnverified.length||returnBlocked)&&dayIsFocused)focusOverride='heading';
          if(!pruned&&!activeUnverified.length&&!pendingReturn.failed&&!pendingReturn.unread&&settled&&!snapshot?.error&&lastViewKey===viewKey){
            const prevEligibleSet=new Set(lastPageEligibleIds);
            const added=lastPageEligibleIds.length?eligibleIds.filter(id=>!prevEligibleSet.has(id)):[];
            const moved=lastEffectiveIds.filter(id=>!eligibleSet.has(id)&&explicitIds.has(id));
            if(moved.length){
              selectionNotice=moved.length+' 项已不在本页';
              if(dayIsFocused)focusOverride='heading';
              if(dayIsHovered||dayIsFocused)dayScopeChangedGuard=true;
            }else if(added.length){
              selectionNotice='事项有更新，新增项未自动勾选';
            }
          }
        }else if(settled){
          const prevIds=renderedDayIds.length?renderedDayIds:preSettleIds;
          const idChanged=prevIds.length>0&&!sameIdList(eligibleIds,prevIds);
          if(idChanged){
            if(dayIsFocused||dayIsHovered){
              notice='项目范围已变化，请重新核对';
              dayScopeChangedGuard=true;
              if(dayIsFocused)focusOverride='heading';
            }
            if(renderedDayIds.length)lastAsyncChangeAt=Date.now();
          }
        }
      }
      let deferRestore=false;
      if(!focusState&&restore?.kind==='act'&&restore.key==='day'&&document.activeElement===document.body){
        const matched=!awaitingExperiments&&!returnBlocked&&!activeUnverified.length&&
          !waitingPage&&shownPage===page&&(!returnScope||sameIdList(submitIds,returnScope.ids));
        if(!matched){
          if(busy||awaitingExperiments||unverified.loading.length||pendingReturn.loading)deferRestore=true;
          else{
            if(!pendingReturn.failed&&!pendingReturn.unread&&!unverified.failed.length&&!unverified.unread.length){
              notice='项目范围已变化，请重新核对';
            }
            restore=null;restorePos=null;
            focusOverride='heading';
          }
        }
      }
      const returnMatched=Boolean(returnScope&&group===returnScope.group&&!waitingPage&&shownPage===returnScope.page&&sameIdList(submitIds,returnScope.ids));
      const expReady=!returnNeedsExp||(!busy&&Boolean(snapshot)&&!snapshot.error&&!snapshot.more);
      const reviewsReady=!returnNeedsReviews||(reviewSettled&&!review.error);
      const correctionsReady=!returnNeedsCorrections||(correctionSettled&&!correction.error);
      if(returnScope&&!busy&&!awaitingExperiments&&!activeUnverified.length&&
          (returnMatched||(expReady&&reviewsReady&&correctionsReady))){
        const scopeMismatch=group===returnScope.group&&!returnMatched;
        returnScope=null;
        if(scopeMismatch){
          if(!notice)notice='项目范围已变化，请重新核对';
          if(dayIsHovered||dayIsFocused)dayScopeChangedGuard=true;
          if(dayIsFocused)focusOverride='heading';
        }
      }
      const canDay=Boolean(hasEligible&&canBrief);
      const activeSelect=Boolean(selecting&&canBrief&&(hasEligible||activeUnverified.length||returnBlocked));
      const partialEligible=canDay&&eligible.length<slice.length;
      const onlyRow=eligible.length===1?eligible[0].row:null;
      const dupTitles=similarTitleIds(slice);
      const issues=[review.error&&'复核读取失败',correction.error&&'订正读取失败',
        correction.total>correction.projects?.reduce((n,c)=>n+c.count,0)&&'订正仅列最近 100 项'].filter(Boolean);
      const hasError=Boolean(review.error||correction.error||snapshot?.error||snapshot?.denied);
      const tabs=Object.entries(labels).map(([k,label])=>button('tab-'+k,esc(label)+' <b>'+items.filter(i=>match(i,k)).length+'</b>',
        'aria-pressed="'+(group===k)+'"')).join('');
      const dayScopeText=awaitingExperiments?'正在核对实验…':
        pendingReturn.loading?'正在核对'+returnFeedLabel(pendingReturn.source)+'…':
        pendingReturn.failed?'暂不带入不完整范围':
        pendingReturn.unread?'尚有实验待查，暂不带入':
        onlyRow?'本页仅带入「'+onlyRow.title+'」':
        partialEligible?'仅本页在办共享项目 · '+eligible.length+'/'+slice.length:'仅本页在办共享项目';
      const dayScopeHtml=!awaitingDefaultScope&&!pendingReturn.failed&&!pendingReturn.unread&&onlyRow?'<span id="vt-day-scope" class="vt-scope-note vt-scope-single" title="'+esc(dayScopeText)+'">'+
        '<span>本页仅带入「</span><span class="vt-scope-name">'+esc(onlyRow.title)+'</span><span>」</span></span>':
        '<span id="vt-day-scope" class="vt-scope-note">'+esc(dayScopeText)+'</span>';
      let dayControl='';
      if(canDay&&!selecting){
        const defaultBlocked=awaitingDefaultScope||pendingReturn.failed||pendingReturn.unread;
        dayControl='<div class="vt-day-group"><div class="vt-scope-row">'+dayScopeHtml+
          button('select-open','选范围','class="vt-select-toggle" aria-expanded="false"'+(defaultBlocked?' disabled':''))+
          '</div><div class="vt-day-actions">'+
          button('day','带入日会 · '+eligible.length,'class="vt-day" aria-describedby="vt-day-scope"'+
            (defaultBlocked?' disabled':'')+' title="仅选入本页在办共享项目，进入草稿核对后再复制"')+
          '</div></div>';
      }else if(activeSelect){
        const dayDisabled=!effectiveIds.length||awaitingExperiments||activeUnverified.length>0||returnBlocked;
        dayControl='<div class="vt-day-group"><div class="vt-day-actions">'+
          button('select-cancel','取消<span class="vt-cancel-ext">自选</span>','class="vt-select-cancel" aria-label="取消自选"')+
          button('day','带入已选 · '+effectiveIds.length,'class="vt-day" aria-describedby="vt-select-status"'+
            (dayDisabled?' disabled':'')+' title="仅带入已勾选的合资格项目进入草稿预览"')+
          '</div></div>';
      }else if(canBrief&&(slice.length||selecting)){
        dayControl='<div class="vt-day-group">'+
          (slice.length?'<div class="vt-scope-row"><span class="vt-scope-note">本页没有可带入日会的共享项目</span></div>':'')+
          (selecting?'<div class="vt-day-actions">'+button('select-cancel','取消<span class="vt-cancel-ext">自选</span>','class="vt-select-cancel" aria-label="取消自选"')+'</div>':'')+
          '</div>';
      }
      let selectBar='';
      if(activeSelect){
        const selectedRows=eligible.filter(i=>explicitIds.has(String(i.row.id)));
        const codes=selectedRows.map(i=>'AD-'+i.row.id);
        const fullSummary='已选 '+selectedRows.length+'/'+eligible.length+(codes.length?'：'+codes.join('、'):'')+
          (activeUnverified.length?'（另 '+activeUnverified.length+' 项'+(unverified.loading.length?'核对中':unverified.failed.length?'待重试':'待查')+'）':'');
        let summaryHtml='<strong>已选 '+selectedRows.length+'/'+eligible.length+'</strong>';
        if(codes.length){
          const head=codes.slice(0,2).join('、'),tail=codes.slice(2);
          summaryHtml+='：'+esc(head)+(tail.length?
            '<span class="vt-sel-tail-full">、'+esc(tail.join('、'))+'</span>'+
            '<span class="vt-sel-tail-short"> 等 '+codes.length+' 项</span>':'');
        }
        const refreshErr=Boolean(snapshot?.error&&!snapshot?.denied);
        const liveMsg=awaitingExperiments?'正在核对实验…':
          unverified.loading.length?'正在核对个人复核，'+unverified.loading.length+' 项已选待确认；已暂停带入':
          pendingReturn.loading?'正在核对'+returnFeedLabel(pendingReturn.source)+'，原范围待确认；已暂停带入':
          unverified.failed.length&&unverified.unread.length?activeUnverified.length+' 项已选暂未核对，已暂停带入；可重试/再查或清空':
          unverified.failed.length?(unverified.reviewFailed&&!refreshErr?
            unverified.failed.length+' 项已选暂无法核对，已暂停带入；将自动重试，也可点「清空」':
            unverified.failed.length+' 项已选暂无法核对，已暂停带入；可点「重试读取」或「清空」'):
          pendingReturn.failed?(pendingReturn.source==='review'||pendingReturn.source==='correction'?
            '原范围暂无法核对，已暂停带入；将自动重试，也可点「清空」':
            '原范围暂无法核对，已暂停带入；可点「重试读取」或「清空」'):
          unverified.unread.length?'尚有 '+unverified.unread.length+' 项已选实验待查，已暂停带入；可点「再查」或「清空」':
          pendingReturn.unread?'尚有实验待查，原范围暂未确认，已暂停带入；可点「再查」或「清空」':
          refreshErr?(snapshot?.conflict?'分析回传刚有更新，请点「重试读取」重新核对':'部分实验刷新失败，当前已选不受影响'):
          !selectedRows.length?(selectionNotice?selectionNotice+' · ':'')+'请至少勾选 1 项，或点「取消」带入本页合资格项':
          selectionNotice||'更新不自动增选';
        const isWarn=Boolean(unverified.failed.length||pendingReturn.failed||unverified.unread.length||pendingReturn.unread||refreshErr||!selectedRows.length||selectionNotice);
        selectBar='<div class="vt-select-bar" data-vt-select-bar><div class="vt-sel-info">'+
          '<span class="vt-sel-scope">仅本页在办共享项目</span>'+
          '<span class="vt-sel-summary" title="'+esc(fullSummary)+'">'+summaryHtml+'</span>'+
          '<span id="vt-select-status" class="vt-sel-msg'+(isWarn?' vt-sel-warn':'')+'" role="status" aria-live="polite">'+esc(liveMsg)+'</span>'+
          '</div><div class="vt-sel-ops">'+
          button('select-all','全选<span class="vt-sel-all-ext">合资格</span>','class="vt-sel-action" aria-label="全选合资格"'+
            (!hasEligible||(selectedRows.length===eligible.length&&!activeUnverified.length)||awaitingExperiments||unverified.loading.length||pendingReturn.loading?' disabled':''))+
          button('select-clear','清空','class="vt-sel-action"'+((!selectedRows.length&&!activeUnverified.length&&!explicitIds.size)||awaitingExperiments?' disabled':''))+
          '</div></div>';
      }
      const links=slice.map(({row,signals})=>{
        const rowId=String(row.id);
        const s=signals.find(x=>group==='all'||x.type===group);
        const rest=group==='all'?signals.filter(x=>x!==s):
          [...signals.filter(x=>x!==s&&x.type===group),...signals.filter(x=>x!==s&&x.type!==group)];
        const isOpen=rest.length>0&&openedRows.has(rowId);
        const rowEligible=eligibleSet.has(rowId);
        const isChecked=activeSelect&&rowEligible&&explicitIds.has(rowId);
        const skipDay=(partialEligible||activeSelect)&&!rowEligible;
        const skipId='vt-skip-'+rowId;
        const showCode=activeSelect||dupTitles.has(rowId);
        const action=(x,attrs,body)=>x.path===undefined?button('attention-'+rowId,body,attrs):
          '<a '+attrs+' href="'+esc(ProjectSpace.path(row,x.path))+'">'+body+'</a>';
        const actionLink=(x,cls)=>{
          const label=esc([x.action,row.title,x.subject].filter(Boolean).join(' · '));
          const attrs='class="'+cls+' vt-btn '+actionTone(x)+'" aria-label="'+label+'"';
          const body=esc(x.action)+' <span aria-hidden="true">→</span>';
          return action(x,attrs,body);
        };
        const checkHtml=!activeSelect?'':rowEligible?
          '<label class="vt-check"><input type="checkbox" class="vt-checkbox" data-vt-pick="'+esc(rowId)+'" aria-label="'+
            esc('选择 AD-'+rowId+' '+row.title)+'"'+(isChecked?' checked':'')+'></label>':
          '<span class="vt-check vt-check-disabled" aria-disabled="true" aria-describedby="'+esc(skipId)+'" title="不带入日会"></span>';
        const codeHtml=!showCode?'':activeSelect&&rowEligible?
          '<button type="button" class="vt-code vt-code-btn" data-vt-toggle-code="'+esc(rowId)+'" tabindex="-1" title="点击切换勾选">AD-'+esc(rowId)+'</button>':
          '<span class="vt-code">AD-'+esc(rowId)+'</span>';
        const mainDesc=esc(s.text).replace(' · ','<span class="vt-separator"> · </span>')+
          (s.priorNote?' <span class="vt-prior-note">'+esc(s.priorNote)+'</span>':'')+
          (skipDay?' <span id="'+esc(skipId)+'" class="vt-day-skip">不带入日会</span>':'');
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
        return '<article class="vt-item'+(rest.length?' vt-has-more':'')+(isChecked?' vt-selected':'')+(activeSelect&&!rowEligible?' vt-ineligible':'')+
          '" data-vt-row="'+esc(rowId)+'"><div class="vt-main">'+checkHtml+
          '<span class="vt-tag '+toneClass(s)+'">'+esc(s.tag)+'</span>'+
          '<div class="vt-title-box"><a class="vt-title" href="'+esc(ProjectSpace.path(row,''))+'">'+esc(row.title)+'</a>'+codeHtml+'</div>'+
          '<div class="vt-desc">'+mainDesc+'</div>'+
          '<div class="vt-act">'+actionLink(s,'vt-primary')+'</div></div>'+
          extra+'</article>';
      }).join('');
      const pager=pages>1&&!waitingPage?button('prev','上一页',shownPage?'':'disabled')+'<span class="vt-page-num">'+(shownPage+1)+' / '+pages+'</span>'+button('next','下一页',shownPage+1<pages?'':'disabled'):
        waitingPage&&(pendingReturn.failed||pendingReturn.unread)&&shownPage>0?button('first-page','查看第 1 页'):'';
      const loadingLabel=loadingPage>1?'正在核对实验（第 '+loadingPage+' 页）…':'正在核对实验…';
      const busyText=busy||awaitingExperiments?(loadingPage>1?loadingLabel:(!snapshot&&links?'正在核对实验…':snapshot&&links?'正在继续核对实验…':'')):'';
      const range=[notice,busyText||coverage,...issues].filter(Boolean).join(' · ');
      const rangeTone=hasError||notice?' vt-foot-warn':(snapshot?.legacy||snapshot?.partial)?' vt-foot-legacy':'';
      const emptyText=busy||awaitingExperiments?loadingLabel:
        pendingReturn.loading?'正在核对'+returnFeedLabel(pendingReturn.source)+'…':
        waitingPage&&awaitingReviews?'正在核对个人复核…':
        waitingPage&&awaitingCorrections?'正在核对依据订正…':
        pendingReturn.failed?(pendingReturn.source==='review'||pendingReturn.source==='correction'?
          '暂时无法核对第 '+(shownPage+1)+' 页范围，将自动重试，也可查看第 1 页或切换分组':
          '暂时无法核对第 '+(shownPage+1)+' 页范围，可点「重试读取」、查看第 1 页或切换分组'):
        pendingReturn.unread?'尚有实验待查，暂时无法核对第 '+(shownPage+1)+' 页范围，可点「再查」、查看第 1 页或切换分组':
        snapshot?.denied?'当前账号无权查看部分实验，无法确认全部事项':
        snapshot?.conflict?'分析回传刚有更新，分页版本已变化，请重新核对':
        snapshot?.incomplete?'部分实验分析分页未读完，暂时无法确认当前范围事项':
        hasError?'部分来源读取失败，暂时无法确认当前范围事项':
        snapshot?.miss?'部分项目版本待核对，暂时无法确认全部事项':
        snapshot?.more?'仅核对前 '+snapshot.checked+' 项实验，尚未查完全部事项':
        snapshot?.unavailable?'部分实验暂无可读取的分析应用，无法确认全部事项':
        (snapshot?.partial||snapshot?.legacy)?'部分项目仅核对最近 4 题，当前范围暂无匹配事项':
        (snapshot?.noQuestions&&!snapshot?.verified)?'当前在跑实验本段暂无分析题':
        snapshot?.noQuestions?'部分实验本段暂无分析题，当前范围暂无匹配事项':
        '当前范围暂无匹配事项';
      const foot=(range||pager||snapshot?.more||snapshot?.error||activeSelect)?'<footer class="vt-foot"><span role="status" class="vt-range'+rangeTone+'">'+esc(range)+'</span>'+
        '<div class="vt-foot-ops">'+(activeSelect&&!pager&&!snapshot?.more&&!snapshot?.error?'<span class="vt-foot-hint">进入草稿后由人工确认预览</span>':'')+
        (snapshot?.more?button('more','再查 '+Math.min(batch,snapshot.more)+' 项实验',busy?'disabled':''):'')+
        (snapshot?.error?button('retry','重试读取'):'')+pager+'</div></footer>':'';
      const html='<div class="v-line vt-head"><div class="vt-head-left"><h2 id="today-workbench-title" tabindex="-1">今日工作台</h2>'+
        '<div class="vt-tabs" role="group" aria-label="按事项查看" title="按项目计数，同一项目可以有多类事项">'+tabs+'</div></div>'+
        dayControl+'</div>'+selectBar+
        (links?'<div class="vt-rows">'+links+'</div>':'<p class="vt-empty'+(hasError?' vt-empty-error':'')+'">'+esc(emptyText)+'</p>')+foot;
      if(awaitingExperiments||returnBlocked){
        preSettleIds=[...eligibleIds];
        renderedDayIds=[];
      }else{
        preSettleIds=[];
        renderedDayIds=selecting?[...effectiveIds]:[...eligibleIds];
      }
      if(!busy&&!awaitingExperiments&&!returnBlocked&&!snapshot?.error&&!activeUnverified.length){
        lastViewKey=viewKey;lastPageEligibleIds=[...eligibleIds];lastEffectiveIds=[...effectiveIds];
      }
      syncLiveState();
      const changed=markup!==html;
      if(changed){
        host.innerHTML=markup=html;host.hidden=false;
        host.dataset.vtSelecting=String(activeSelect);
      }
      emitSelection(selecting&&canBrief,effectiveIds.length);
      const awaitingRestoreQuestion=Boolean(awaitingExpLoad&&restore?.kind==='link'&&/\/experiments\/q-/.test(restore.href||''));
      const feedsSettled=!busy&&!awaitingExperiments&&!awaitingRestoreQuestion&&!waitingPage&&
        (!reviewsFeedActive()||reviewSettled)&&(!correctionsFeedActive()||correctionSettled);
      if(focusOverride)restoreFocus(null,false,focusOverride);
      else if(changed&&focusState)restoreFocus(focusState,false);
      else if(restore&&!deferRestore&&document.activeElement===document.body)restoreFocus(restore,true,null,feedsSettled);
    }
    function clear(keepReturnScope=false){
      captureDisclosures();
      ctrl?.abort();busy=false;loadingPage=0;review={};reviewSettled=false;correction={};correctionSettled=false;
      cards=[];analysisSignals=[];receiptMap.clear();renderedDayIds=[];preSettleIds=[];
      if(!keepReturnScope)returnScope=null;
      else{restore=null;restorePos=null;}
      lastViewKey='';lastPageEligibleIds=[];lastEffectiveIds=[];dayHovered=false;dayScopeChangedGuard=false;lastAsyncChangeAt=0;
      coverage='';snapshot=null;
      host.removeAttribute('aria-busy');
      host.removeAttribute('data-vt-selecting');
      host.replaceChildren();host.hidden=true;markup='';
      emitSelection(false,0);
    }
    async function refresh(){
      if(!alive()||busy||!hasAnalysisReader())return;
      const list=projectProgress.list(rows,feedbackRecords(),reportToday()).map(i=>i.row).filter(r=>r.state==='实验中'&&brief.eligible(r));
      const wanted=list.slice(0,limit);
      ctrl=new AbortController();
      const req=ctrl.signal;
      const makeSignal=ms=>globalThis.AbortSignal?.any&&AbortSignal.timeout?
        AbortSignal.any([req,AbortSignal.timeout(ms)]):req;
      const useAttention=!demoMode&&typeof brief?.readAttention==='function';
      busy=true;loadingPage=0;render('async');
      const nextCards=[],nextSignals=[],nextReceipts=new Map(),failedIds=new Set(),invalidIds=new Set();
      let legacyMode=false,partial=0,miss=0,unavailable=0,noQuestions=0,denied=0,failed=0,conflicted=0,incompleteCount=0,returned=0,verified=0,verifiedQuestions=0;
      for(let i=0;i<wanted.length;i+=batch){
        const chunk=wanted.slice(i,i+batch);
        let fallbackToBrief=!useAttention||legacyMode;
        if(!fallbackToBrief){
          loadingPage=0;
          try{
            const data=await brief.readAttention(chunk,makeSignal(30000),{
              onPage:p=>{
                const n=typeof p==='number'?p:p?.page;
                if(!alive()||req.aborted||!Number.isSafeInteger(n)||n<=1||n===loadingPage)return;
                loadingPage=n;render('async');
              }
            });
            if(!alive()||req.aborted)return;
            loadingPage=0;
            if(!data||data.view!=='attention'||data.projection!=='attention'||!data.projects||typeof data.projects!=='object'||!Array.isArray(data.items)){
              failed+=chunk.length;
              for(const row of chunk)failedIds.add(String(row.id));
              continue;
            }
            for(const row of chunk){
              const rowId=String(row.id);
              const meta=Object.hasOwn(data.projects,rowId)?data.projects[rowId]:null;
              const expectedVersion=workspaceState.access?.demandVersions?.[row.id];
              const rowSegment=activeSegment(row).number;
              if(!rows.includes(row)||!brief.eligible(row)||row.state!=='实验中'||
                  !meta||meta.mismatch||!expectedVersion||
                  meta.demandVersion!==expectedVersion||meta.segment!==rowSegment){
                miss++;invalidIds.add(rowId);continue;
              }
              if(!meta.hasSource){
                unavailable++;invalidIds.add(rowId);continue;
              }
              if(!meta.complete||!Number.isSafeInteger(meta.total)||meta.total<0||meta.checked!==meta.total){
                incompleteCount++;failed++;failedIds.add(rowId);continue;
              }
              if(meta.total===0){
                noQuestions++;invalidIds.add(rowId);continue;
              }
              const sigs=data.items.filter(s=>s.demandId===rowId);
              const reviewCount=sigs.filter(s=>s.kind==='review').length;
              const waitCount=sigs.filter(s=>s.kind==='wait').length;
              if(reviewCount!==meta.review||waitCount!==meta.wait||sigs.length!==meta.review+meta.wait){
                incompleteCount++;failed++;failedIds.add(rowId);continue;
              }
              verified++;verifiedQuestions+=meta.total;returned++;
              for(const s of sigs){
                nextSignals.push(s);
                if(s.key&&s.receipt)nextReceipts.set(rowId+'/'+s.key,s.receipt);
              }
            }
          }catch(error){
            if(req.aborted||!alive())return;
            loadingPage=0;
            if(error?.status===401||error?.status===403){
              nextCards.length=0;nextSignals.length=0;nextReceipts.clear();
              brief?.clearPin?.();
              failedIds.clear();invalidIds.clear();
              for(const row of wanted)invalidIds.add(String(row.id));
              denied=wanted.length;failed=0;conflicted=0;incompleteCount=0;miss=0;unavailable=0;noQuestions=0;verified=0;verifiedQuestions=0;returned=0;
              break;
            }
            if(i===0&&error?.status===422&&error?.firstPage===true&&typeof brief?.readBrief==='function'){
              legacyMode=true;fallbackToBrief=true;
            }else if(error?.status===409||error?.conflict){
              nextCards.length=0;nextSignals.length=0;nextReceipts.clear();
              failedIds.clear();invalidIds.clear();
              for(const row of wanted)failedIds.add(String(row.id));
              conflicted=wanted.length;failed=wanted.length;incompleteCount=0;miss=0;unavailable=0;noQuestions=0;verified=0;verifiedQuestions=0;returned=0;
              break;
            }else{
              failed+=chunk.length;
              for(const row of chunk)failedIds.add(String(row.id));
            }
          }
        }
        if(fallbackToBrief){
          try{
            const data=await brief.readBrief(chunk,makeSignal(15000));
            if(!alive()||req.aborted)return;
            if(data.enabled===false){
              unavailable+=chunk.length;
              for(const row of chunk)invalidIds.add(String(row.id));
              continue;
            }
            for(const row of chunk){
              const qs=data.items.filter(c=>c.demandId===String(row.id));
              const total=data.totals?.[row.id]??qs.length;
              if(!rows.includes(row)||!brief.eligible(row)||Math.min(4,total)!==qs.length||
                qs.some(c=>c.latestAttempt?.historical||!brief.current(c.latestAttempt,row))){
                miss++;invalidIds.add(String(row.id));continue;
              }
              if(qs.length){returned++;verified++;}
              else noQuestions++;
              if(total>qs.length)partial++;
              nextCards.push(...qs);
              if(!demoMode)for(const c of qs)if(c.key&&c.latestAttempt?.id)nextReceipts.set(String(row.id)+'/'+c.key,c.latestAttempt.id);
            }
          }catch(error){
            if(req.aborted)return;
            if(error?.status===401||error?.status===403){
              nextCards.length=0;nextSignals.length=0;nextReceipts.clear();
              brief?.clearPin?.();
              failedIds.clear();invalidIds.clear();
              for(const row of wanted)invalidIds.add(String(row.id));
              denied=wanted.length;failed=0;conflicted=0;incompleteCount=0;miss=0;unavailable=0;noQuestions=0;partial=0;verified=0;verifiedQuestions=0;returned=0;
              break;
            }else{
              failed+=chunk.length;
              for(const row of chunk)failedIds.add(String(row.id));
            }
          }
        }
      }
      if(!alive()||req.aborted)return;
      busy=false;loadingPage=0;
      cards=nextCards;analysisSignals=nextSignals;
      receiptMap.clear();
      for(const [k,v] of nextReceipts)receiptMap.set(k,v);
      const more=list.length-wanted.length;
      const unreadIds=new Set(list.slice(wanted.length).map(r=>String(r.id)));
      const attentionActive=useAttention&&!legacyMode;
      snapshot={mode:!list.length?'empty':demoMode?'demo':attentionActive?'attention':'legacy',
        more,checked:wanted.length,verified,totalQuestions:verifiedQuestions,returned,
        error:failed,conflict:conflicted,incomplete:incompleteCount,denied,miss,unavailable,noQuestions,
        partial,legacy:legacyMode,failedIds,invalidIds,unreadIds};
      if(!list.length){
        coverage='暂无在跑的共享实验';
      }else if(attentionActive){
        const fullyRead=verified+noQuestions;
        const allComplete=!more&&!denied&&!failed&&!conflicted&&!incompleteCount&&!miss&&!unavailable;
        const otherFailed=Math.max(0,failed-conflicted-incompleteCount);
        coverage=allComplete&&!noQuestions?'实验回传 · 已核对 '+verified+'/'+list.length+' 项（共 '+verifiedQuestions+' 题）':
          ['实验回传',
            '已查 '+fullyRead+'/'+list.length+' 项'+(verifiedQuestions?'（共 '+verifiedQuestions+' 题）':''),
            more&&'尚有 '+more+' 项待查',
            denied&&denied+' 项无权查看',
            unavailable&&unavailable+' 项暂无可读取的分析应用',
            noQuestions&&noQuestions+' 项本段暂无分析题',
            miss&&miss+' 项版本待核对',
            conflicted&&'分析回传刚有更新，分页版本已变化，请重新核对',
            incompleteCount&&incompleteCount+' 项分页未读完',
            otherFailed&&otherFailed+' 项读取失败'].filter(Boolean).join(' · ');
      }else{
        const checkedCount=wanted.length-failed-denied-miss-unavailable;
        coverage=[demoMode?'模拟分析':'实验回传',
          '已查 '+checkedCount+'/'+list.length+' 项',checkedCount?returned+' 项有回传':'',
          more&&'尚有 '+more+' 项待查',
          denied&&denied+' 项无权查看',unavailable&&unavailable+' 项暂无可读取的分析应用',
          legacyMode&&noQuestions&&noQuestions+' 项本段暂无分析题',
          partial?partial+' 项仅列最近 4 题':(legacyMode&&checkedCount?'旧版服务仅核对最近 4 题':''),
          miss&&miss+' 项版本待核对',failed&&failed+' 项读取失败'].filter(Boolean).join(' · ');
      }
      render('async');
    }
    function handleResume(){
      if(signal.aborted||!host.isConnected||document.hidden)return;
      if(stateKey()!==mountKey){
        if(remounting)return;
        remounting=true;
        clearReturnLimit();returnTo=null;liveState=null;returnScope=null;receiptMap.clear();
        brief?.clearPin?.();
        globalThis.ProjectAttention?.clearTodayEntry?.();
        const currentRoute=ProjectSpace.route(location.hash||'#projects');
        if(currentRoute&&!currentRoute[1]&&!currentRoute[2]){
          queueMicrotask(()=>{if(!signal.aborted&&host.isConnected&&!document.hidden)ProjectSpace.render();});
        }
        return;
      }
      if(hasAnalysisReader())void refresh();else render('async');
    }
    // A slow response must not take focus away from the user's next action.
    // Keep returnScope intact so pointer/keyboard input cannot submit a partial list.
    if(restore||restorePos)for(const type of ['pointerdown','keydown','wheel','touchstart'])
      document.addEventListener(type,()=>{restore=null;restorePos=null;},{once:true,signal,capture:true,passive:true});
    host.addEventListener('pointerover',e=>{
      if(e.target.closest?.('[data-vt-act="day"],.vt-day-actions'))dayHovered=true;
    },{signal,passive:true});
    host.addEventListener('pointerout',e=>{
      const from=e.target.closest?.('[data-vt-act="day"],.vt-day-actions');
      if(from&&!from.contains(e.relatedTarget))dayHovered=false;
    },{signal,passive:true});
    host.addEventListener('change',e=>{
      const box=e.target.closest('input[data-vt-pick]');
      if(!box||!alive()||!selecting)return;
      const id=box.dataset.vtPick;
      returnScope=null;notice='';selectionNotice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;
      if(box.checked)explicitIds.add(id);else explicitIds.delete(id);
      render('user');
    },{signal});
    host.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&selecting&&alive()&&!document.querySelector('dialog[open]')){
        e.preventDefault();e.stopPropagation();
        returnScope=null;selecting=false;explicitIds.clear();selectionNotice='';notice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;
        render('user',{fallbackFocus:'select-open'});
      }
    },{signal});
    root.addEventListener('click',e=>{
      const codeBtn=e.target.closest('[data-vt-toggle-code]');
      if(codeBtn&&host.contains(codeBtn)&&alive()&&selecting){
        e.preventDefault();e.stopPropagation();
        const id=codeBtn.dataset.vtToggleCode;
        returnScope=null;notice='';selectionNotice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;
        if(explicitIds.has(id))explicitIds.delete(id);else explicitIds.add(id);
        render('user');
        return;
      }
      const el=e.target.closest('a[href],[data-vt-act]');
      if(!el||!alive()||e.defaultPrevented)return;
      if(el.matches('a')){
        // Directory links retain the work list view but restore their own
        // position. Only a link inside this panel supplies a focus target.
        const sameTab=!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&e.button===0;
        if(sameTab&&(host.contains(el)||el.closest('[data-v-results]'))){
          let questionReturn=null;
          if(host.contains(el)){
            const rowId=el.closest('article[data-vt-row]')?.dataset.vtRow;
            const href=el.getAttribute('href')||'';
            const qMatch=/\/experiments\/q-([a-f0-9]{64})$/.exec(href);
            const receipt=rowId&&qMatch?receiptMap.get(rowId+'/'+qMatch[1]):null;
            if(receipt&&!demoMode){
              const pinned=brief?.pinQuestion?brief.pinQuestion({demandId:rowId,key:qMatch[1],receipt}):true;
              const expectedHash=ProjectSpace.path({id:Number(rowId)},'experiments/q-'+qMatch[1]);
              const checkedCap=snapshot?.mode==='attention'&&snapshot.checked>batch?
                Math.min(limit,Math.ceil(snapshot.checked/batch)*batch):0;
              if(pinned&&href===expectedHash){
                questionReturn={limit:checkedCap,hash:expectedHash,pin:{demandId:rowId,key:qMatch[1],receipt}};
              }
            }else brief?.clearPin?.();
          }
          remember(el,null,questionReturn);
        }
        return;
      }
      if(!host.contains(el))return;
      const k=el.dataset.vtAct;
      notice='';
      if(k.startsWith('attention-')){
        const row=rows.find(r=>String(r.id)===k.slice(10));
        if(row){
          brief?.clearPin?.();
          remember(el);
          ProjectAttention.goTo(row,{fromToday:true});
        }
        return;
      }
      if(k==='select-open'){
        const live=computeView();
        const liveReturn=pendingReturnState(live.currentPage,live.waitingPage,live.returnNeedsExp,live.returnNeedsReviews,live.returnNeedsCorrections,live.eligibleIds);
        if(live.awaitingExperiments||liveReturn.loading||liveReturn.failed||liveReturn.unread||!live.eligibleIds.length||!brief?.openSelection)return;
        returnScope=null;
        selecting=true;selectionNotice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;
        explicitIds.clear();
        for(const id of live.eligibleIds)explicitIds.add(id);
        render('user',{fallbackFocus:'first-pick'});
        return;
      }
      if(k==='select-cancel'){
        returnScope=null;selecting=false;explicitIds.clear();selectionNotice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;
        render('user',{fallbackFocus:'select-open'});
        return;
      }
      if(k==='select-all'){
        const live=computeView();
        const liveEffective=live.eligibleIds.filter(id=>explicitIds.has(id));
        const liveReturn=pendingReturnState(live.currentPage,live.waitingPage,live.returnNeedsExp,live.returnNeedsReviews,live.returnNeedsCorrections,liveEffective);
        if(live.awaitingExperiments||liveReturn.loading)return;
        returnScope=null;
        explicitIds.clear();
        for(const id of live.eligibleIds)explicitIds.add(id);
        selectionNotice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;
        render('user');
        return;
      }
      if(k==='select-clear'){
        returnScope=null;explicitIds.clear();selectionNotice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;
        render('user');
        return;
      }
      if(k==='day'){
        const live=computeView();
        const liveEligibleSet=new Set(live.eligibleIds);
        const liveEffective=selecting?live.eligibleIds.filter(id=>explicitIds.has(id)):live.eligibleIds;
        const liveReturn=pendingReturnState(live.currentPage,live.waitingPage,live.returnNeedsExp,live.returnNeedsReviews,live.returnNeedsCorrections,liveEffective);
        if(live.awaitingExperiments||liveReturn.loading){
          render('user');
          return;
        }
        if(liveReturn.failed||liveReturn.unread){
          render('user',{fallbackFocus:'heading'});
          return;
        }
        if(dayScopeChangedGuard||(lastAsyncChangeAt&&Date.now()-lastAsyncChangeAt<800)){
          dayScopeChangedGuard=false;lastAsyncChangeAt=0;
          notice='项目范围已变化，请重新核对';
          render('user',{fallbackFocus:'day'});
          return;
        }
        if(selecting){
          const liveUnverified=unverifiedExplicit(live.items,live.visible,liveEligibleSet).all;
          if(liveUnverified.length){
            render('user',{fallbackFocus:'heading'});
            return;
          }
          if(!sameIdList(liveEffective,renderedDayIds)){
            pruneExplicit(live.items,live.awaitingExperiments);
            if(!live.eligibleIds.length){
              selectionNotice='';
              notice='项目范围已变化，请重新核对';
              render('user',{fallbackFocus:'heading'});void refresh();
              return;
            }
            const dropped=renderedDayIds.filter(id=>!liveEligibleSet.has(id)).length;
            selectionNotice=dropped?dropped+' 项已不可带入，已移出已选':'项目范围已变化，请重新核对';
            notice='项目范围已变化，请重新核对';
            render('user',{fallbackFocus:liveEffective.length?'day':'heading'});
            void refresh();
            return;
          }
          if(!liveEffective.length){
            selectionNotice='请至少勾选 1 项，或点「取消」带入本页合资格项';
            render('user');
            return;
          }
          const submitNums=live.eligible.filter(i=>explicitIds.has(String(i.row.id))).map(i=>i.row.id);
          if(submitNums.length&&brief.openSelection(submitNums,'day'))remember(el,liveEffective);
          else{notice='项目范围已变化，请重新核对';render('user',{fallbackFocus:'heading'});void refresh();}
          return;
        }
        if(!live.eligibleIds.length||!sameIdList(live.eligibleIds,renderedDayIds)){
          notice='项目范围已变化，请重新核对';
          render('user',{fallbackFocus:live.eligibleIds.length?'day':'heading'});
          void refresh();
          return;
        }
        const submitNums=live.eligible.map(i=>i.row.id);
        if(submitNums.length&&brief.openSelection(submitNums,'day'))remember(el,live.eligibleIds);
        else{notice='项目范围已变化，请重新核对';render('user',{fallbackFocus:'heading'});void refresh();}
        return;
      }
      if(k==='more'||k==='retry'){if(k==='more')limit+=batch;void refresh();return;}
      if(k.startsWith('tab-')){
        const nextGroup=k.slice(4);
        dayScopeChangedGuard=false;lastAsyncChangeAt=0;
        if(nextGroup!==group){group=nextGroup;page=0;selectionNotice='';returnScope=null;}
      }
      if(k==='first-page'){page=0;selectionNotice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;returnScope=null;}
      if(k==='next'){page=shownPage+1;selectionNotice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;returnScope=null;}
      if(k==='prev'){page=shownPage-1;selectionNotice='';dayScopeChangedGuard=false;lastAsyncChangeAt=0;returnScope=null;}
      render('user');
    },{signal});
    const timer=setInterval(refresh,60000);
    signal.addEventListener('abort',()=>{
      clearInterval(timer);
      captureDisclosures();
      if(stateKey()===mountKey)syncLiveState();else{clearReturnLimit();liveState=null;returnTo=null;}
      clear();
      root.dispatchEvent(new CustomEvent('vt-unmount'));
    },{once:true});
    document.addEventListener('visibilitychange',()=>document.hidden?clear(true):handleResume(),{signal});
    window.addEventListener('pagehide',()=>{
      clearReturnLimit();liveState=null;returnTo=null;
      brief?.clearPin?.();
      globalThis.ProjectAttention?.clearTodayEntry?.();
      clear();
    },{signal});
    window.addEventListener('pageshow',e=>{if(e.persisted)handleResume();},{signal});
    render('init');void refresh();
    return {reviews:r=>{review=r;reviewSettled=true;render('async');},corrections:c=>{correction=c;correctionSettled=true;render('async');}};
  }
  return {slot,rank,mount,reset,hasReturn,reviewNavigation,openNextReview};
})();
