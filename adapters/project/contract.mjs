// Shared by the optional company client and the accepting server. No I/O or business-specific code.
export function validateProjectAnalysis(body,context,now=Date.now()){
  const fail=(message,agentStatus=422)=>{throw Object.assign(new Error(message),{agentStatus});};
  const fields=(o,keys)=>{
    if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!keys.includes(k)))fail('请仅提交分析协议中的字段');
  };
  const ref=s=>typeof s==='string'&&/^[\w.:-]{1,100}$/.test(s);
  const text=(s,n)=>typeof s==='string'&&s.trim()&&s.length<=n&&!/[\u0000-\u001f\u007f]/.test(s);
  const date=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s);
  const day=t=>new Date(t+8*3600000).toISOString().slice(0,10);
  const unique=(a,n,fn)=>Array.isArray(a)&&a.length<=n&&new Set(a).size===a.length&&a.every(fn);
  const numeric=v=>Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER;
  fields(body,['schemaVersion','analysisId','demandId','segment','configVersion','generatedAt','skill','question','scope','provenance',
    'facts','qualityChecks','inferences','limitations','recommendations']);
  const {schemaVersion,analysisId,demandId,segment,configVersion,generatedAt,skill,scope,provenance,facts,qualityChecks}=body;
  if(schemaVersion!==1||!ref(analysisId)||!Number.isSafeInteger(segment)||segment<1||!ref(configVersion)||
    typeof demandId!=='string'||!/^[1-9]\d{0,15}$/.test(demandId))fail('请核对分析 ID、项目及配置版本');
  const exp=context.experiment;
  if(!exp||context.project.demandId!==demandId||segment!==exp.segment||configVersion!==exp.configVersion||
    context.project.state!=='实验中')fail('项目或分段已变化，请重新读取授权项目并核对分析',409);
  const generated=Date.parse(generatedAt);
  if(typeof generatedAt!=='string'||!date(generatedAt.slice(0,10))||
    !/T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(generatedAt)||!Number.isFinite(generated))
    fail('分析生成时间须包含时区');
  if(generated>now+300000||generated<now-7*86400000)fail('分析生成时间异常或已超过七天',410);
  if(body.question!==undefined){
    fields(body.question,['id','label']);
    if(!ref(body.question.id)||!text(body.question.label,80))fail('分析问题需提供稳定编号和 80 字以内的问题名称');
  }
  fields(skill,['id','version']);
  fields(provenance,['provider','jobRef','coverage','dataThrough']);
  const {coverage,dataThrough}=provenance;
  if(!ref(skill.id)||!ref(skill.version)||!ref(provenance.provider)||!ref(provenance.jobRef)||
    !['complete','partial','pending','no_data','rendered_scope_only'].includes(coverage)||
    dataThrough!==null&&(!date(dataThrough)||dataThrough>=day(Math.min(now,generated))))fail('请核对方法版本、来源、作业引用与完整日水位');
  fields(scope,['startDate','endDate','excludedDates','placements','armIds','aggregation','coveredDates']);
  const {startDate,endDate,excludedDates,placements,armIds,aggregation,coveredDates}=scope;
  const ordinary=exp.ordinary;
  if(!date(startDate)||!date(endDate)||startDate>endDate||startDate<ordinary.startDate||endDate>ordinary.endDate||
    endDate>=day(generated))fail('本期分析范围须在当前分段的普通实验完整日内');
  const span=1+(Date.parse(endDate)-Date.parse(startDate))/86400000;
  const within=d=>date(d)&&d>=startDate&&d<=endDate;
  if(span>366||!unique(excludedDates,366,within)||excludedDates.length===span||
    ordinary.excludedDates.some(d=>within(d)&&!excludedDates.includes(d)))fail('请核对排除日，保留所有切换日的排除规则，跨度最多 366 天');
  if(!unique(placements,64,p=>exp.placements.includes(p))||!placements.length||
    !unique(armIds,64,id=>exp.arms.some(a=>a.id===id))||
    !['control','treatment'].every(role=>exp.arms.some(a=>a.role===role&&armIds.includes(a.id)))||
    !['sid_macro_mean','pooled_weighted','group_sum','group_mean'].includes(aggregation))
    fail('版位、对照与实验臂或汇总口径不匹配');
  const incomplete=['partial','rendered_scope_only'].includes(coverage);
  const empty=['pending','no_data'].includes(coverage);
  if((coverage==='complete'||coverage==='no_data')&&(!dataThrough||dataThrough<endDate)||
    coverage==='pending'&&dataThrough&&dataThrough>=endDate)fail('水位与产出状态冲突，不能把未确认产出写成完整数据');
  if(incomplete?(!unique(coveredDates,366,d=>within(d)&&!excludedDates.includes(d)&&(!dataThrough||d<=dataThrough))||
    !coveredDates.length||coverage==='partial'&&coveredDates.length===span-excludedDates.length):coveredDates!==undefined)
    fail('请按实际覆盖日标注部分结果或页面可见范围');
  for(const key of ['inferences','limitations','recommendations']){
    if(!unique(body[key],6,s=>text(s,300)))fail('推断、局限和建议须分开提交，每类最多 6 条短句');
  }
  if((incomplete||empty)&&!body.limitations.length)fail('数据不足时请说明限制');
  if(!Array.isArray(facts)||facts.length>12||empty&&(facts.length||body.inferences.length)||
    !empty&&(!facts.length||!facts.some(f=>f?.aggregation===undefined||f.aggregation===aggregation)))
    fail('未产出或无数据时不能回传指标或推断，有数据时须有主口径指标');
  const metrics=new Set();
  for(const f of facts){
    fields(f,['key','label','unit','values','aggregation']);
    const method=f.aggregation??aggregation,key=method+'/'+f.key;
    if(!ref(f.key)||metrics.has(key)||!text(f.label,48)||!text(f.unit,16)||
       f.aggregation!==undefined&&f.aggregation!==aggregation&&!(aggregation==='sid_macro_mean'&&f.aggregation==='pooled_weighted'))
      fail('请核对指标名称、单位与审计口径');
    metrics.add(key);
    fields(f.values,armIds);
    if(!armIds.every(id=>Object.hasOwn(f.values,id)&&(numeric(f.values[id])||f.values[id]===null))||
       armIds.every(id=>f.values[id]===null)||armIds.some(id=>f.values[id]===null)&&!body.limitations.length)
      fail('须逐臂提交有限数值，缺失请用 null 并说明，不能以零代替');
  }
  if(!Array.isArray(qualityChecks)||qualityChecks.length>12)fail('请核对质量核查项');
  const checks=new Set();
  for(const c of qualityChecks){
    fields(c,['key','label','value','unit','status']);
    if(!ref(c.key)||checks.has(c.key)||!text(c.label,48)||!text(c.unit,16)||
      !['ok','review','unknown'].includes(c.status)||(c.value===null?c.status!=='unknown':!numeric(c.value)))
      fail('请核对质量核查项、数值及状态');
    checks.add(c.key);
  }
  return {eligibleDays:span-excludedDates.length,coveredDays:empty?0:incomplete?coveredDates.length:span-excludedDates.length};
}
