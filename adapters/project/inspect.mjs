// One bounded read for an in-domain agent. No browser, context document,
// SID grant, new analysis, mutation or administrator session is required.
const maxPages=8,previewSize=8;
const historyGrants=['project.lineage.read','project.memory.read','project.memory.lookup',
  'project.materials.read','project.impact.read','project.handover.read'];
const absent=()=>({state:'missing_grant'});
const number=n=>Number.isSafeInteger(n)&&n>=0;
function requireMatch(ok){
  if(!ok)throw Object.assign(Error('项目、授权或结果版本不一致，请重新核对'),{status:409});
}

// Same accounting for a project inspection and a page of projects. A short
// project can finish before the rest of its batch and legitimately add zero.
async function collect(ids,read,limit){
  const targets=new Map(ids.map(id=>[id,{seen:new Set(),items:[],review:0,wait:0,checked:0}]));
  let page=1,revision;
  while(page&&page<=maxPages){
    const part=await read({page,revision});
    revision=part.revision;
    const byProject=Map.groupBy(part.items,item=>item.demandId);
    let more=false;
    for(const [id,t] of targets){
      const p=part.projects[id];
      requireMatch(typeof p.demandVersion==='string'&&p.demandVersion&&number(p.segment)&&p.segment>0&&
        typeof p.hasSource==='boolean'&&number(p.checked)&&number(p.total)&&number(p.review)&&number(p.wait)&&
        p.review+p.wait<=p.checked&&t.checked+p.checked<=p.total&&
        p.more===(t.checked+p.checked<p.total)&&(!p.more||p.checked>0)&&(!p.total||p.hasSource));
      if(page===1)Object.assign(t,{total:p.total,hasSource:p.hasSource,demandVersion:p.demandVersion,segment:p.segment});
      requireMatch(t.total===p.total&&t.hasSource===p.hasSource&&t.demandVersion===p.demandVersion&&t.segment===p.segment);
      const local={review:0,wait:0};
      for(const {kind,key,receipt,question,status,method,period,sourceLabel,generatedAt,receivedAt,attemptCount,
        eligibleDays,coveredDays,dataThrough,baseline,check,summary} of byProject.get(id)||[]){
        requireMatch(Object.hasOwn(local,kind)&&typeof key==='string'&&key&&!t.seen.has(key));
        t.seen.add(key);
        local[kind]++;
        // Leave room for both pending work and risks, even on a crowded page.
        if(++t[kind]<=limit)t.items.push({kind,key,receipt,question,status,method,period,sourceLabel,
          generatedAt,receivedAt,attemptCount,eligibleDays,coveredDays,dataThrough,baseline,check,summary,page});
      }
      requireMatch(local.wait===p.wait&&local.review===p.review);
      t.checked+=p.checked;
      more||=p.more;
    }
    requireMatch(more===(part.next!==null));
    page=part.next;
  }
  const projects=ids.map(demandId=>{
    const {total,hasSource,checked,review,wait,items,demandVersion,segment}=targets.get(demandId);
    const state=!hasSource?'no_source':checked<total?'partial':total?'scanned':'no_questions';
    return {demandId,demandVersion,segment,state,total,checked,review,wait,items,omitted:review+wait-items.length};
  });
  return {projects,revision,next:page};
}

async function issues(client,id,review){
  const {projects:[{demandVersion,segment,demandId,...result}],revision,next}=
    await collect([id],options=>client.attention(id,options),previewSize);
  requireMatch(demandVersion===review.demandVersion&&segment===review.coverage.segment&&demandId===id);
  return {...result,revision,next};
}

async function grantsFor(client){
  const capabilities=await client.capabilities();
  if(capabilities.schemaVersion!==1||!Array.isArray(capabilities.actions)||capabilities.canDecide!==false)
    throw Error('需使用流策 v1 独立应用');
  return new Set(capabilities.actions);
}

// Only on a person's explicit request for a verified selection. The
// materials reader has no batch grant. Keep its existing single-project
// boundary and never read other projects to fill a directory page.
export async function selectedQuestionIndex(client,items,verifyReport,lookup){
  if(!(await grantsFor(client)).has('project.analysis.read')){
    await verifyReport();
    return {state:'missing_grant',projects:[]};
  }
  // A full selection can have eight projects. Limit round trips to two
  // concurrent reads, retaining order. Do not start more pages on failure.
  let active=true;
  async function readPairs(rows,read){
    const results=[];
    try{
      for(let i=0;i<rows.length;i+=2)results.push(...await Promise.all(rows.slice(i,i+2).map(read)));
    }catch(error){active=false;throw error;}
    return results;
  }
  // A single-project lookup retains every hint on the same bounded
  // scan (at most eight single-project pages of 24 questions).
  const limit=lookup?maxPages*24:previewSize;
  const projects=await readPairs(items,async({demandId:id,coverage})=>{
    const {projects:[project],revision,next}=await collect([id],options=>{
      requireMatch(active);
      return client.attention(id,{page:options.page,revision:options.revision??lookup?.revision});
    },limit);
    requireMatch(project.segment===coverage.segment);
    return {...project,revision,next};
  });
  // The report and attention index have distinct revisions. Bracket the
  // second report read with an initial scan and a pinned reread per index.
  // Page one's revision covers even a late question on the last page.
  await verifyReport();
  await readPairs(projects,({demandId,revision})=>client.attention(demandId,{revision}));
  return {state:projects.every(p=>p.state==='scanned')?'scanned':'partial',projects};
}

// Read one authorized directory page. A digest covers only current analysis
// signals. Personal reminders, experiment rows and project notes stay private.
export async function projectDigest(client,company,page){
  const grants=await grantsFor(client);
  if(!grants.has('project.context.read')||!grants.has('project.attention.read'))
    throw Object.assign(Error('需要项目上下文和事项索引授权。'),{cliCode:'MISSING_GRANT'});
  const directory=async()=>{
    const r=await client.projectPage(page);
    requireMatch(r.schemaVersion===1&&r.company===company&&r.page===page&&
      Array.isArray(r.items)&&r.items.length<=50&&(r.next===null||r.next===page+1&&r.items.length===50));
    const items=r.items.map(({demandId,state,title})=>{
      requireMatch(state==='实验中'&&typeof title==='string'&&typeof demandId==='string');
      return {demandId,title};
    });
    requireMatch(new Set(items.map(x=>x.demandId)).size===items.length);
    return {items,next:r.next};
  };
  const first=await directory(),projects=[],batches=[];
  const counts={review:0,wait:0,both:0,affected:0,noSource:0,noQuestions:0,partial:0};
  for(let start=0;start<first.items.length;start+=20){
    const group=first.items.slice(start,start+20),ids=group.map(p=>p.demandId);
    const part=await collect(ids,options=>client.attentionBatch(ids,options),1);
    batches.push({ids,revision:part.revision,next:part.next});
    for(const [i,p] of part.projects.entries()){
      projects.push({...p,title:group[i].title});
      if(p.review)counts.review++;
      if(p.wait)counts.wait++;
      if(p.review&&p.wait)counts.both++;
      if(p.review||p.wait)counts.affected++;
      if(p.state==='no_source')counts.noSource++;
      if(p.state==='no_questions')counts.noQuestions++;
      if(p.state==='partial')counts.partial++;
    }
  }
  // Directory pagination can shift without changing a single analysis.
  // Check titles and membership separately from the scoped evidence versions.
  if(projects.length){
    requireMatch(JSON.stringify(first)===JSON.stringify(await directory()));
    for(const {ids,revision} of batches)await client.attentionBatch(ids,{revision,verify:true});
  }
  projects.sort((a,b)=>Number(!!b.review)-Number(!!a.review)||Number(!!b.wait)-Number(!!a.wait)||
    Number(b.state!=='scanned')-Number(a.state!=='scanned'));
  const sum=key=>projects.reduce((n,p)=>n+p[key],0);
  const coverage={projects:projects.length,scanned:projects.filter(p=>p.state==='scanned').length,
    questions:sum('total'),checked:sum('checked'),omitted:sum('omitted')};
  return {schemaVersion:1,view:'digest',company,page,next:first.next,scope:'active_analysis_page',
    state:!projects.length?'empty':coverage.scanned<projects.length?'partial':'scanned',counts,coverage,projects,batches,
    collectedAt:new Date().toISOString(),consistency:'version_checked_reads',requiresHumanDecision:true};
}

function references(data,review){
  requireMatch(data.demandVersion===review.demandVersion);
  if(!data.enabled)return {state:'disabled'};
  const {total,citations,changes,counterexamples,truncated,scope,revision,next,reason}=data;
  requireMatch(number(total)&&number(citations)&&number(changes)&&number(counterexamples)&&
    Math.max(citations,changes,counterexamples,data.items.length)<=total);
  const items=data.items.slice(0,previewSize).map(({relation,status,action,counterexample,depth,source,document})=>{
    const {demandId,demandVersion,thread,version,currentVersion,segment,kind}=source;
    return {relation,status,action,counterexample,depth,document,
      source:{demandId,demandVersion,thread,version,currentVersion,segment,kind}};
  });
  return {state:truncated?'partial':total?'visible':'no_visible_evidence',scope,revision,total,citations,
    changes,counterexamples,truncated,reason,items,omitted:total-items.length,next};
}

function watches(checks){
  requireMatch(Array.isArray(checks));
  const counts={ready:0,waiting:0,manual:0,paused:0};
  for(const check of checks){
    requireMatch(Object.hasOwn(counts,check.status));
    counts[check.status]++;
  }
  const items=checks.slice(0,previewSize).map(({status,message,note,decision})=>({status,message,note,decision}));
  return {state:'visible',total:checks.length,counts,items,omitted:checks.length-items.length};
}

export async function inspectProject(client,company,id){
  const grants=await grantsFor(client);
  if(!grants.has('project.context.read')||!grants.has('project.review.read'))
    throw Object.assign(Error('需要项目上下文和复核读取授权。'),{cliCode:'MISSING_GRANT'});
  const analysis=grants.has('project.analysis.read');
  const lookup=analysis?client.reviewLeads:client.readReview;
  const review=await lookup(id);
  requireMatch(review.schemaVersion===1&&review.company===company&&review.demandId===id&&review.demandVersion&&
    typeof review.active==='boolean'&&review.coverage?.segment>0&&review.asOf);
  const history=historyGrants.every(k=>grants.has(k));
  const attention=!analysis?absent():!review.active?{state:'inactive'}:await issues(client,id,review);
  const evidence=history?references(await client.referenceChecks(id),review):absent();
  // These reads have no shared transaction. A replacement receipt, a producer
  // revocation or an upstream privacy change need not edit the local demand.
  // Recheck each independent snapshot after collection. The first page's
  // revision covers the full index; never append the verification page.
  if(history||analysis&&review.active)requireMatch(JSON.stringify(review)===JSON.stringify(await lookup(id)));
  if(evidence.revision)await client.referenceChecks(id,{revision:evidence.revision});
  if(attention.revision)await client.attention(id,{revision:attention.revision});
  const {demandVersion,active,asOf,timezone,coverage,leadEvidence}=review;
  const {segment,method,analysisMetric,source,versions,aggregation,places,period,expected,baselineDays,
    pairedDays,pairedThrough,required,comparable,incomplete,failed,failedPlaces,gaps,allocation,risk}=coverage;
  const pairs=leadEvidence?.pairs;
  const leads=pairs?{...leadEvidence,pairs:pairs.slice(0,previewSize),omitted:Math.max(0,pairs.length-previewSize)}:leadEvidence;
  return {schemaVersion:1,view:'inspection',company,demandId:id,demandVersion,active,asOf,timezone,
    collectedAt:new Date().toISOString(),consistency:'version_checked_reads',requiresHumanDecision:true,
    coverage:{segment,method,analysisMetric,source,versions,aggregation,places,period,expected,baselineDays,
      pairedDays,pairedThrough,required,comparable,incomplete,failed,failedPlaces,gaps,allocation,risk},
    checks:grants.has('project.memory.read')?watches(review.checks):absent(),attention,
    leadEvidence:leads??absent(),references:evidence};
}
