'use strict';
// One renderer for the correction desk and both ends of a citation.
// The owner of the visible panel owns its refresh loop. No global cache.
globalThis.ProjectImpact=(()=>{
  const label={withdrawn:'已撤回',changed:'已有新版本',pending:'依据待复核',unavailable:'来源待核对',reviewed:'已订正并维持'};
  function upstream({upstream:n,upstreamTruncated},link=true,blank=false){
    const limit=upstreamTruncated?'<small>只核对了前 32 期，较早的依据需回原项目查看。</small>':'';
    if(!n)return limit;
    const name=esc(n.title)+' · 手记 v'+n.revision;
    const phrase={pending:'待复核',unavailable:'暂不可核验',reviewed:'已订正并维持'}[n.status]||label[n.status]||'有变化';
    const origin=link?'<a class="v-link" '+(blank?'target="_blank" rel="noopener noreferrer" ':'')+
      'href="'+esc(ProjectSpace.path(n,'memory',n.thread,n.revision))+'">'+name+' ↗</a>':name;
    return '<small class="vi-origin'+(n.status==='reviewed'?'':' vi-risk')+'"><strong>'+
      (n.total>1?'更早的依据有 '+n.total+' 处变动，其中':'更早的依据')+esc(phrase)+'</strong> · '+origin+
      (n.status==='reviewed'?'':'，请复核适用范围。')+'</small>'+limit;
  }
  const mode={week:'周报',standup:'日会',day:'日报'};
  const action=(op,text)=>'<button type="button" class="v-link" data-impact="'+esc(op)+'">'+esc(text)+'</button>';
  const anchor=(n,tab,text,key,version)=>'<a class="v-link" href="'+esc(ProjectSpace.path(n,tab,key,version))+'">'+esc(text)+'</a>';
  const date=at=>Number.isFinite(Date.parse(at))?ProjectHistory.pretty(at):'';
  const distance=n=>n.depth?'下接 '+n.depth+' 期':'本项目';
  const pages=(data,prefix)=>data.page===1&&!data.next?'':'<div class="v-tools">'+
    (data.page>1?action(prefix+(data.page-1),'上一页'):'')+'<small>第 '+data.page+' 页</small>'+
    (data.next?action(prefix+data.next,'下一页'):'')+'</div>';
  function entry(n){
    if(n.type==='document')return anchor(n,'docs',n.documentTitle+' · v'+n.edition,n.document,n.edition);
    if(n.type==='record')return anchor(n,'memory',(FlowMemory.kinds[n.kind]||'手记')+' · v'+n.revision+' · '+date(n.at),n.thread,n.revision)+
      (label[n.status]?'<small class="vi-risk">'+esc(label[n.status])+'</small>':'');
    if(n.type==='followup'){
      const task=feedbackRecords().find(f=>String(f.demandId)===n.id&&f.id===n.task);
      return anchor(n,'follow','跟进 · '+(task?.text||'查看原记录'),'f-'+n.task)+' <small>'+esc(n.status)+'</small>';
    }
    const w=rows.find(p=>String(p.id)===n.id)?.weeklyNotes?.[n.week],v=n.previous?w?.previous?.[n.slot]:w;
    const title='周报 · '+esc(n.week)+' · '+(n.previous?'历史版本':'当周记录')+(n.at?' · '+esc(date(n.at)):'');
    if(!v||v.updatedAt!==n.at&&!(v.updatedAt==null&&n.at==null))return title+' · 请刷新核对';
    return '<details><summary>'+title+'</summary>'+
      (v.judgment?'<p><b>当时判断</b> '+esc(v.judgment)+'</p>':'')+
      (v.nextStep?'<p><b>当时下一步</b> '+esc(v.nextStep)+'</p>':'')+
      (!v.judgment&&!v.nextStep?'<small>该版仅保留了引用。</small>':'')+'</details>';
  }
  function view(data,row){
    const {items,counts:c,source}=data;
    // Reuse the reader's exact current-edition links, including a draft
    // the user explicitly saved. A local link alone never opens a new hop.
    const docs=ProjectCitations.referring(ProjectCitations.index(row,ProjectWriter.docs(row)),
      {id:source.thread,version:source.revision},true);
    const count=[docs.length&&docs.length+' 篇本期文档',c.documents&&c.documents+' 份跨期文档',c.records&&c.records+' 版手记',c.weeks&&c.weeks+' 版周报记录',
      c.tasks&&c.tasks+' 条跟进'].filter(Boolean);
    let group='';
    const same=data.page===1?docs.map(d=>({type:'document',title:row.title,id:String(row.id),depth:0,
      document:d.id,documentTitle:d.title,edition:d.version})):[];
    const list=[...same,...items].map(n=>{
      const head=group===n.id?'':'<div class="vi-phase"><span>'+distance(n)+'</span> '+anchor(n,'follow',n.title)+'</div>';
      group=n.id;
      return head+'<div class="vi-row">'+entry(n)+'</div>';
    }).join('');
    const total=data.total+docs.length;
    return '<div class="vh-line"><strong>引用影响'+(total?' · '+total:'')+'</strong>'+
      '<small>'+esc(count.join(' · ')||'未找到明确关联的记录')+'</small></div>'+
      (label[data.source?.status]?'<small class="vi-risk">原手记 v'+data.source.revision+' · '+esc(label[data.source.status])+'</small>':'')+
      list+pages(data,'page-')+
      '<small>按确切版本追踪。请逐项核对影响，历史内容保持原样。'+(data.truncated?'已查到 32 期，更远的引用需从后续项目继续查看。':'')+'</small>';
  }
  // Preserve local lookups when a deployment disables the relationship
  // graph. Do not let a failed cross-project check erase local history.
  function local(row,ref){
    const same=l=>l?.id===ref.thread&&l.version===ref.version,id=String(row.id),items=[];
    for(const [week,w] of Object.entries(row.weeklyNotes||{})){
      const add=(v,slot)=>{if(v.analysisLinks?.some(same))items.push({id,type:'week',week,slot,previous:slot>=0,at:v.updatedAt});};
      add(w,-1);w.previous?.forEach(add);
    }
    for(const f of feedbackRecords())if(String(f.demandId)===id&&same(f.sourceMemory))
      items.push({id,type:'followup',task:f.id,status:f.status});
    return items.map(n=>'<div class="vi-row">'+entry(n)+'</div>').join('');
  }
  function mount(host,row,ref,check){
    const owner=ProjectHistory.open(row);
    const active=()=>owner.current()&&!document.hidden&&host.isConnected&&!host.hidden;
    let turn=0,page=1,reports=0,rendered='',saved='',list=[],message=0,preview=0;
    const query=opts=>ProjectLineage.checkedImpact(row,{thread:ref.thread,version:ref.version,...opts},check);
    const footer=()=>host.querySelector('[data-impact-archives]');
    async function archives(next=1){
      const slot=footer();
      if(!active()||!slot)return;
      const ticket=++message;
      reports=next;
      const current=()=>ticket===message&&active()&&slot===footer();
      const close=action('close','收起历史报告');
      if(!saved)slot.innerHTML='<small>正在查找存档中的版本链接…</small>';
      try{
        const data=await query({page:next,reports:1});
        if(!current())return;
        if(!data.enabled)throw Error();
        const key=JSON.stringify(data);
        if(key===saved)return;
        list=data.items;saved=key;
        slot.innerHTML='<div class="vh-line"><strong>已存报告</strong>'+close+'</div>'+
          (list.length?list.map((n,i)=>'<div class="vi-row">'+action('open-'+i,mode[n.mode]+' · '+n.start+
            (n.start!==n.end?' 至 '+n.end:'')+' · '+date(n.at))+(n.used?' <small>已用于汇报</small>':'')+'</div>').join(''):
            '<small>本页未找到可核对的已存版本。</small>')+pages(data,'reports-')+
          '<small>仅核对带项目编号、指向这条链路中手记原版本的报告链接。纯文字摘录无法识别。</small>'+
          '<div data-impact-reader></div>';
      }catch{
        if(!current())return;
        saved='';list=[];
        slot.innerHTML='<small>暂时无法核对报告。</small>'+action('reports-1','重试')+close;
      }
    }
    async function show(index){
      const n=list[index],reader=footer()?.querySelector('[data-impact-reader]');
      if(!n||!reader||!active())return;
      const ticket=++preview;
      const current=()=>ticket===preview&&active()&&reader.isConnected&&list[index]===n;
      reader.textContent='正在核对原版报告…';
      try{
        const {record}=await workspaceRequest('GET',undefined,'report',n.report);
        if(!current())return;
        const fresh=await query({page:reports,reports:1});
        if(!current())return;
        if(record?.id!==n.report||!fresh.items.some(r=>r.report===n.report&&r.at===n.at))throw Error();
        reader.innerHTML='<div class="vh-line"><strong>当时的'+mode[record.mode]+' · '+esc(date(record.savedAt))+'</strong>'+
          action('close-reader','收起原文')+'</div><article class="snapshot-article">'+snapshotBody(record.markdown)+'</article>';
        reader.scrollIntoView({block:'nearest'});
      }catch{if(current())reader.textContent='报告或权限已变化，请重新核对。';}
    }
    async function read(next=page){
      if(!active())return;
      page=next;
      const ticket=++turn;
      const current=()=>ticket===turn&&active();
      if(!rendered)host.innerHTML='<small>正在核对引用…</small>';
      try{
        const data=await query({page});
        if(!current())return;
        if(!data.enabled){
          host.innerHTML='<small>跨期核对未启用。</small>'+local(row,ref);
          rendered='';saved='';list=[];reports=0;return;
        }
        if(page>1&&!data.items.length)return read(1);
        const html=view(data,row);
        if(html!==rendered){
          rendered=html;saved='';list=[];
          host.innerHTML='<div class="vc-effect vi-trace">'+html+
            '<div data-impact-archives>'+action('reports-1','查找已存报告')+'</div></div>';
        }
        if(reports)void archives(reports);
      }catch{
        if(!current())return;
        rendered='';saved='';list=[];reports=0;
        host.innerHTML='<small>引用影响暂未核对。</small>'+action('page-1','重试');
      }
    }
    host.onclick=e=>{
      const b=e.target.closest('[data-impact]');
      if(!b||!active())return;
      const op=b.dataset.impact,[type,n]=op.split('-');
      if(type==='page')void read(+n);
      else if(type==='reports')void archives(+n);
      else if(type==='open')void show(+n);
      else if(op==='close-reader'){preview++;footer().querySelector('[data-impact-reader]').replaceChildren();}
      else if(op==='close'){
        message++;reports=0;saved='';list=[];
        footer().innerHTML=action('reports-1','查找已存报告');
      }
    };
    host.refreshImpact=read;
    void read();
  }
  return {mount,upstream};
})();
