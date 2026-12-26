'use strict';
// Directory triage is a projection of receipts and dated tasks. It never
// acknowledges a task, persists its contents or runs an experiment query.
globalThis.ProjectToday=(()=>{
  const size=4,batch=12;
  const labels={all:'全部',review:'待复核',due:'已到期',wait:'等数据'};
  const slot=()=>'<section class="v-card vt-today" aria-label="今日工作台" data-vt hidden></section>';
  function rank(work,records,today,{reviews=[],corrections=[],cards=[]}={}){
    const byId=new Map(records.filter(r=>!r.archived).map(r=>[String(r.id),r]));
    const items=new Map();
    function add(id,signal){
      const key=String(id),row=byId.get(key);
      if(!row||row.visibility==='private'&&signal.type!=='due')return;
      if(!items.has(key))items.set(key,{row,signals:[]});
      items.get(key).signals.push(signal);
    }
    for(const c of corrections)add(c.demandId,{type:'review',priority:0,tag:'依据订正',
      text:c.count+' 条结项依据已更新，核对原决定是否仍适用',action:'核对订正',path:'follow'});
    const counts=new Map();
    for(const r of reviews){
      const total=counts.get(r.demandId)||{decisions:0,experiments:0};
      total.decisions+=r.decisions;total.experiments+=r.experiments;
      counts.set(r.demandId,total);
    }
    for(const [id,c] of counts){
      const text=[c.decisions&&c.decisions+' 条决定需重看',c.experiments&&c.experiments+' 条实验复核提醒'].filter(Boolean).join(' · ');
      if(text&&byId.get(String(id))?.state==='实验中')add(id,{type:'review',priority:1,tag:'个人复核',text,action:'查看依据'});
    }
    for(const {row,due,lead} of work){
      if(!due||!lead?.date)continue;
      const late=lead.date<today;
      add(row.id,{type:'due',priority:late?3:4,date:lead.date,tag:late?'已逾期':'今日到期',
        text:(late?lead.date+' · ':'')+lead.text,action:lead.label==='排期'?'查看排期':'处理跟进',
        path:lead.feedback?'follow/f-'+lead.feedback.id:lead.ref?'follow/r-'+lead.ref.id:lead.label==='排期'?'':'follow'});
    }
    for(const c of cards){
      const a=c.latestAttempt;
      if(!a||a.historical||byId.get(String(c.demandId))?.state!=='实验中')continue;
      const issue=a.qualityChecks?.find(q=>q.status!=='ok');
      const risk=c.status==='needs_review'||issue||a.leadReview?.attention;
      if(!risk&&c.status==='ready')continue;
      const detail=a.leadReview?.attention?a.leadReview.summary:issue?[issue.label,issue.value==null?'':issue.value+(issue.unit||'')].join(' '):
        a.provenance.coverage==='no_data'?'已产出无数据':
        (a.baseline?'空转 '+a.baseline.coveredDays+'/'+a.baseline.eligibleDays+' 天 · 干预后 ':'')+a.coveredDays+'/'+a.eligibleDays+' 天可用';
      add(c.demandId,{type:risk?'review':'wait',priority:risk?2:5,tag:risk?'数据复核':'等数据',
        text:(a.scope?.did?'DID · ':'')+c.question.label+' · '+detail,action:risk?'核对数据':'看覆盖',path:'experiments/q-'+c.key});
    }
    return [...items.values()].map(item=>{
      item.signals.sort(compare);return item;
    }).sort((a,b)=>compare(a.signals[0],b.signals[0]));
  }
  const compare=(a,b)=>a.priority-b.priority||(a.date||'').localeCompare(b.date||'');
  function mount(root,signal,active){
    const host=root.querySelector('[data-vt]');
    if(!host)return;
    const brief=globalThis.ProjectBrief;
    let group='all',page=0,limit=batch,ctrl,snapshot,selected=[],markup='',busy=false;
    let review={},correction={},coverage='',cards=[];
    const alive=()=>!signal.aborted&&active()&&host.isConnected&&!document.hidden;
    const button=(cmd,title,extra='')=>'<button type="button" data-vt-act="'+cmd+'" '+extra+'>'+title+'</button>';
    function render(){
      if(!alive())return;
      const today=reportToday(),work=projectProgress.list(rows,feedbackRecords(),today);
      const items=rank(work,rows,today,{reviews:review.projects,corrections:correction.projects,cards});
      const match=(i,k)=>k==='all'||i.signals.some(s=>s.type===k);
      const visible=items.filter(i=>match(i,group));
      const pages=Math.max(1,Math.ceil(visible.length/size));
      page=Math.min(page,pages-1);
      const slice=visible.slice(page*size,(page+1)*size);
      selected=slice.filter(i=>brief?.eligible(i.row)).map(i=>i.row.id);
      const issues=[review.error&&'复核读取失败',correction.error&&'订正读取失败',
        correction.total>correction.projects?.reduce((n,c)=>n+c.count,0)&&'订正仅列最近 100 项'].filter(Boolean);
      const tabs=Object.entries(labels).map(([k,label])=>button('tab-'+k,label+' <b>'+items.filter(i=>match(i,k)).length+'</b>',
        'aria-pressed="'+(group===k)+'"')).join('');
      const links=slice.map(({row,signals})=>{
        const s=signals.find(x=>group==='all'||x.type===group);
        const link=(x,body,cls)=>x.path===undefined?button('attention-'+row.id,body,'class="'+cls+'"'):
          '<a class="'+cls+'" href="'+esc(ProjectSpace.path(row,x.path))+'">'+body+'</a>';
        const rest=signals.filter(x=>x!==s);
        const extra=rest.length?'<details><summary>另 '+rest.length+' 项</summary>'+rest.map(x=>link(x,esc(x.tag+' · '+x.text)+' →','vt-sub')).join('')+'</details>':'';
        return '<article data-vt-row="'+esc(row.id)+'"><span class="vt-tag vt-'+s.type+(s.priority===3?' vt-late':'')+'">'+s.tag+'</span>'+
          '<a class="vt-title" href="'+esc(ProjectSpace.path(row,''))+'">'+esc(row.title)+'</a>'+
          '<div class="vt-desc"><span>'+esc(s.text)+'</span>'+extra+'</div>'+link(s,s.action+' →','v-link')+'</article>';
      }).join('');
      const pager=pages>1?button('prev','上一页',page?'':'disabled')+'<span>'+(page+1)+' / '+pages+'</span>'+button('next','下一页',page+1<pages?'':'disabled'):'';
      const range=coverage+(issues.length?(coverage?' · ':'')+issues.join(' · '):'');
      const html='<div class="v-line"><h2>今日工作台</h2><div class="vt-tabs" role="group" aria-label="按事项查看" title="按项目计数，同一项目可以有多类事项">'+tabs+'</div>'+
        (selected.length&&brief?.openSelection?button('day','带入日会 · '+selected.length,'class="outline" title="选入本页在办共享项目，核对后再复制"'):'')+'</div>'+
        (links||'<p class="vt-empty">'+(busy?'正在核对实验…':'当前范围暂无匹配事项')+'</p>')+
        '<footer><span>'+esc(range)+'</span>'+(snapshot?.more?button('more','再查 '+Math.min(batch,snapshot.more)+' 项实验',busy?'disabled':''):'')+
        (snapshot?.error?button('retry','重试读取'):'')+'<div>'+pager+'</div></footer>';
      if(markup===html)return;
      const focus=host.contains(document.activeElement)?document.activeElement.dataset.vtAct:'';
      const opened=[...host.querySelectorAll('details[open]')].map(d=>d.closest('article').dataset.vtRow);
      host.innerHTML=markup=html;host.hidden=false;
      for(const d of host.querySelectorAll('details'))d.open=opened.includes(d.closest('article').dataset.vtRow);
      if(focus)[...host.querySelectorAll('[data-vt-act]')].find(b=>b.dataset.vtAct===focus)?.focus({preventScroll:true});
    }
    function clear(){
      ctrl?.abort();busy=false;review={};correction={};cards=[];selected=[];coverage='';snapshot=null;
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
      let partial=0,miss=0,unavailable=0,failed=0,returned=0;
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
        }catch{if(req.aborted)return;failed+=chunk.length;}
      }
      if(!alive()||req.aborted)return;
      busy=false;cards=result;
      snapshot={more:list.length-wanted.length,error:failed};
      coverage=list.length?[demoMode?'模拟分析':'实验回传',
        '已查 '+(wanted.length-failed-miss-unavailable)+'/'+list.length+' 项',returned+' 项有回传',unavailable&&unavailable+' 项暂无可读取的分析应用',partial&&partial+' 项仅列最近 4 题',
        miss&&miss+' 项版本待核对',failed&&failed+' 项读取失败'].filter(Boolean).join(' · '):'暂无在跑的共享实验';
      render();
    }
    host.addEventListener('click',e=>{
      const k=e.target.closest('[data-vt-act]')?.dataset.vtAct;
      if(!k||!alive())return;
      if(k.startsWith('attention-')){const row=rows.find(r=>String(r.id)===k.slice(10));if(row)ProjectAttention.goTo(row);return;}
      if(k==='day'){brief.openSelection(selected,'day');return;}
      if(k==='more'||k==='retry'){if(k==='more')limit+=batch;void refresh();return;}
      if(k.startsWith('tab-')){group=k.slice(4);page=0;}
      if(k==='next')page++;if(k==='prev')page--;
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
