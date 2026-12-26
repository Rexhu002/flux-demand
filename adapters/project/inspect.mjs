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

async function issues(client,id,review){
  const counts={review:0,wait:0},items=[],seen=new Set();
  let page=1,revision,total,checked=0,hasSource;
  while(page&&page<=maxPages){
    const part=await client.attention(id,{page,revision}),p=part.projects[id];
    requireMatch(p.demandVersion===review.demandVersion&&p.segment===review.coverage.segment&&
      typeof p.hasSource==='boolean'&&number(p.checked)&&number(p.total)&&number(p.review)&&number(p.wait)&&
      p.review+p.wait<=p.checked&&checked+p.checked<=p.total&&p.more===(part.next!==null)&&
      p.more===(checked+p.checked<p.total)&&(!p.more||p.checked>0)&&(!p.total||p.hasSource));
    if(page===1)({total,hasSource}=p);
    requireMatch(total===p.total&&hasSource===p.hasSource);
    revision=part.revision;
    const local={review:0,wait:0};
    for(const {kind,key,receipt,question,status,method,period,sourceLabel,generatedAt,receivedAt,attemptCount,
      eligibleDays,coveredDays,dataThrough,baseline,check,summary} of part.items){
      requireMatch(Object.hasOwn(counts,kind)&&typeof key==='string'&&key&&!seen.has(key));
      seen.add(key);
      local[kind]++;
      // Leave room for both pending work and risks, even on a crowded page.
      if(++counts[kind]<=previewSize)items.push({kind,key,receipt,question,status,method,period,sourceLabel,
        generatedAt,receivedAt,attemptCount,eligibleDays,coveredDays,dataThrough,baseline,check,summary,page});
    }
    requireMatch(local.wait===p.wait&&local.review===p.review);
    checked+=p.checked;
    page=part.next;
  }
  return {state:!hasSource?'no_source':page?'partial':total?'scanned':'no_questions',revision,total,checked,
    ...counts,items,omitted:seen.size-items.length,next:page};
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
  const capabilities=await client.capabilities();
  if(capabilities.schemaVersion!==1||!Array.isArray(capabilities.actions)||capabilities.canDecide!==false)
    throw Error('需使用流策 v1 独立应用');
  const grants=new Set(capabilities.actions);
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
