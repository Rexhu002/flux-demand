// A connector deployment may document a single producer. No field in the
// analysis request can register a route or assert its independence.
const ref=value=>typeof value==='string'&&/^[a-zA-Z0-9_.:-]{1,100}$/.test(value);
const keys=['route','provider','skillId','skillVersion','definition','attribution','upstreams'];

export async function registerLeadPath(source,company,id,digest){
  if(source===undefined)return;
  const invalid={invalid:true};
  if(!source||typeof source!=='object'||Array.isArray(source)||Object.keys(source).some(k=>!keys.includes(k)))return invalid;
  const {route,provider,skillId,skillVersion,definition,attribution,upstreams}=source;
  if(!['agent','code'].includes(route)||![provider,skillId,skillVersion,definition,attribution].every(ref)||
    !Array.isArray(upstreams)||!upstreams.length||upstreams.length>16||!upstreams.every(ref))return invalid;
  // Registry aliases are opaque, case-insensitive names. Different spelling
  // must not turn the same physical input into two purportedly distinct ones.
  const roots=[...new Set(upstreams.map(s=>s.toLowerCase()))].sort();
  const stamp=await digest(['lead-path-v1',company,id,route,provider,skillId,skillVersion,definition,attribution,roots]);
  return {route,provider,skillId,skillVersion,definition,attribution,roots,stamp};
}

export function leadPathStamp(profile,body){
  return profile?.stamp&&body.question&&!body.scope.did&&body.provenance.provider===profile.provider&&
    body.skill.id===profile.skillId&&body.skill.version===profile.skillVersion?{leadPathStamp:profile.stamp}:{};
}

// Do not apply today's registry to an old receipt. The store only retains an
// opaque version. Never send private upstream aliases, hashes or job IDs out.
export function checkLeadPaths(attempts,apps,relation){
  // Preserve the v1 comparison exactly on unconfigured deployments.
  if(!attempts.some(a=>a.leadPathStamp||apps.some(app=>app.id===a.connector&&app.leadSource)))return;
  const pairs=attempts.map(a=>{
    const p=apps.find(app=>app.id===a.connector)?.leadSource;
    const state=p?.invalid?'invalid':a.leadPathStamp?
      (p?.stamp===a.leadPathStamp?'registered':'changed'):'unregistered';
    return {state,profile:state==='registered'?p:null};
  });
  const through=attempts.map(a=>a.provenance.dataThrough);
  const proof={routes:pairs.map(item=>item.profile?.route||null),definition:'unknown',attribution:'unknown',upstreams:'unknown',
    dataThrough:through.every(Boolean)?[...through].sort()[0]:null};
  const outcome=(state,message)=>({...proof,state,message});
  const has=state=>pairs.some(item=>item.state===state);
  if(has('invalid'))return outcome('invalid','来源登记不完整，请核对部署配置。');
  if(has('changed'))return outcome('changed','取数路径登记已变，请按当前配置重新取数。');
  if(has('unregistered'))return outcome('unregistered','缺少取数时的来源登记，只能核对数值。');
  const [a,b]=pairs.map(item=>item.profile);
  proof.definition=a.definition===b.definition?'same':'different';
  proof.attribution=a.attribution===b.attribution?'same':'different';
  const shared=a.roots.some(s=>b.roots.includes(s));
  proof.upstreams=shared?'overlap':'declared_disjoint';
  if(proof.definition==='different'||proof.attribution==='different'){
    const fields=[proof.definition==='different'&&'有效线索定义',proof.attribution==='different'&&'归因规则'].filter(Boolean);
    return outcome('incompatible',fields.join('、')+'不一致，不能把数值差当成取数偏差。');
  }
  if(relation==='same_job'||relation==='same_connector'||shared)
    return outcome('shared','存在共用作业、应用或上游，只能验证计算是否一致。');
  if(a.route===b.route)return outcome('same_route','两份回执来自同类取数路径，仍缺另一类取数。');
  if(relation==='same_provider')return outcome('same_provider','两条路径共用来源平台，仍需核实底层依赖。');
  return outcome('declared_separate','已登记 Agent 查询和固定代码两条路径，线索定义和归因规则一致。登记的上游未重合，实际独立性仍需核实。');
}
