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
    'facts','qualityChecks','leadDays','inferences','limitations','recommendations']);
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
  fields(scope,['startDate','endDate','excludedDates','placements','armIds','aggregation','coveredDates','did']);
  const {startDate,endDate,excludedDates,placements,armIds,aggregation,coveredDates}=scope;
  const ordinary=exp.ordinary,isDid=scope.did!==undefined;
  if(!date(startDate)||!date(endDate)||startDate>endDate||startDate<ordinary.startDate||endDate>ordinary.endDate||
    endDate>=day(generated))fail('本期分析范围须在当前分段的普通实验完整日内');
  const span=1+(Date.parse(endDate)-Date.parse(startDate))/86400000;
  const within=d=>date(d)&&d>=startDate&&d<=endDate;
  if(span>366||!unique(excludedDates,366,within)||excludedDates.length===span||
    ordinary.excludedDates.some(d=>within(d)&&!excludedDates.includes(d)))fail('请核对排除日，保留所有切换日的排除规则，跨度最多 366 天');
  // A DID receipt provides two windows. Common scope is the post period.
  // Require explicit *paired* coverage in both windows, never manufacture a
  // baseline from ordinary records or use a wider window than this segment.
  let baseline;
  if(isDid){
    const d=scope.did,w=exp.did;
    fields(d,['startDate','baselineEnd','intervention','excludedDates','coveredDates']);
    if(!w||![w.startDate,w.baselineEnd,w.intervention,w.endDate,d.startDate,d.baselineEnd,d.intervention].every(date)||
      d.intervention!==w.intervention||d.startDate<w.startDate||d.startDate>d.baselineEnd||
      d.baselineEnd>w.baselineEnd||d.baselineEnd>=d.intervention||startDate<=d.intervention||endDate>w.endDate||
      !unique(placements,64,p=>w.placements.includes(p)))fail('DID 空转期、干预后日期和版位须在当前分段已配置的窗口内');
    const pre=x=>date(x)&&x>=d.startDate&&x<=d.baselineEnd;
    const length=1+(Date.parse(d.baselineEnd)-Date.parse(d.startDate))/86400000;
    if(length>366||!unique(d.excludedDates,366,pre)||d.excludedDates.length===length||
      [...w.excludedDates,...ordinary.excludedDates].some(x=>pre(x)&&!d.excludedDates.includes(x)||within(x)&&!excludedDates.includes(x)))
      fail('DID 须保留上线、切换及干预日排除，并保留可分析的空转日');
    const eligible=length-d.excludedDates.length,paired=d.coveredDates;
    const noResult=coverage==='pending'||coverage==='no_data';
    if(noResult?paired!==undefined:!unique(paired,366,x=>pre(x)&&!d.excludedDates.includes(x)&&(!dataThrough||x<=dataThrough))||
      !paired.length||coverage==='complete'&&paired.length!==eligible)
      fail('DID 须提供空转期的实际配对日，完整结果须覆盖全部可用日期');
    baseline={eligibleDays:eligible,coveredDays:noResult?0:paired.length};
  }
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
    !coveredDates.length||coverage==='partial'&&coveredDates.length===span-excludedDates.length&&(!baseline||baseline.eligibleDays===baseline.coveredDays)):coveredDates!==undefined)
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
    fields(f,['key','label','unit','values','aggregation',...(isDid?['before','basis']:[])]);
    if(isDid){
      fields(f.before,armIds);
      if(!['daily_mean','period_ratio'].includes(f.basis)||!armIds.every(id=>Object.hasOwn(f.before,id)&&
        (numeric(f.before[id])||f.before[id]===null&&body.limitations.length))||armIds.every(id=>f.before[id]===null))
        fail('DID 需逐臂提供同口径空转值，注明日均值或周期比率，缺失用 null 并说明');
    }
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
  const counts={eligibleDays:span-excludedDates.length,coveredDays:empty?0:incomplete?coveredDates.length:span-excludedDates.length};
  if(baseline)counts.baseline=baseline;
  if(body.leadDays!==undefined){
    const days=body.leadDays;
    if(scope.did||!['group_sum','pooled_weighted'].includes(aggregation)||!['complete','partial'].includes(coverage)||
      !dataThrough||!Array.isArray(days)||!days.length||days.length!==counts.coveredDays||days.length>31)
      fail('逐日线索限普通实验，同一合并总量口径，须覆盖本次回执实际分析的全部日期，最多 31 天');
    const count=n=>Number.isSafeInteger(n)&&n>=0,dates=new Set();
    for(const row of days){
      fields(row,['date','groups','unlinked','duplicates','conflicts']);
      if(!within(row.date)||dates.has(row.date)||excludedDates.includes(row.date)||row.date>dataThrough||
        coveredDates&&!coveredDates.includes(row.date))fail('逐日线索日期与分析覆盖、排除日或水位不符');
      dates.add(row.date);
      if(![row.unlinked,row.duplicates,row.conflicts].every(n=>count(n)||n===null&&body.limitations.length))
        fail('请提供每日未关联、重复和跨组冲突数，未知用 null 并说明');
      fields(row.groups,armIds);
      for(const id of armIds){
        const g=row.groups[id];
        fields(g,['spend','deep','valid']);
        if(!numeric(g.spend)||g.spend<0||!count(g.deep)||!count(g.valid)||g.valid>g.deep)
          fail('每个实验臂须提供非负消耗、整数量的深转化及其中去重有效线索');
      }
    }
    counts.allLeadArms=armIds.length===exp.arms.length;
    const {values,ambiguous}=leadMeasures(body);
    if(ambiguous)fail('逐日线索的主口径指标别名、单位或总量有冲突');
    for(const f of facts){
      const key=leadKey(f)||(['spend','deep','valid_leads'].includes(f.key)?f.key:null);
      if(!key)continue;
      for(const id of armIds){
        const reported=f.values[id],actual=values[id][key];
        if(actual===null?reported!==null:reported===null||reported<0||Math.abs(reported-actual)>0.005000001)
          fail('逐日线索与主口径合计不符，请核对消耗、转化及比率');
      }
    }
  }
  return counts;
}


// Explicit bindings only. A pooled audit next to a SID macro average must never
// complete a missing primary metric. No translations or label matching.
function leadKey(f){
  if(f.key==='cpa')return 'cpa';
  if(['valid-cpa','valid_cpa'].includes(f.key))return 'validCpa';
  if(['valid-rate','valid_rate'].includes(f.key)||f.key==='valid'&&f.unit==='%')return 'rate';
}

export function leadMeasures({scope,facts,leadDays}){
  const main=facts.filter(f=>!f.aggregation||f.aggregation===scope.aggregation);
  const keys=new Map();
  let ambiguous=false;
  for(const f of main){
    const key=leadKey(f);
    if(!key)continue;
    if(keys.has(key)||f.unit!==(key==='rate'?'%':'元')){
      ambiguous=true;
      keys.set(key,null);
    }else keys.set(key,f);
  }
  if(!leadDays&&!keys.has('validCpa')&&!keys.has('rate'))return null;
  const values={};
  for(const id of scope.armIds){
    if(leadDays){
      let spend=0,deep=0,valid=0;
      for(const {groups} of leadDays){
        spend+=groups[id].spend;
        deep+=groups[id].deep;
        valid+=groups[id].valid;
      }
      if(spend>Number.MAX_SAFE_INTEGER||!Number.isSafeInteger(deep)||!Number.isSafeInteger(valid))ambiguous=true;
      values[id]={spend,deep,valid_leads:valid,cpa:deep?spend/deep:null,validCpa:valid?spend/valid:null,rate:deep?valid*100/deep:null};
    }else{
      const read=(key,max=Number.MAX_SAFE_INTEGER)=>{
        const v=keys.get(key)?.values[id];
        return Number.isFinite(v)&&v>=0&&v<=max?v:null;
      };
      values[id]={cpa:read('cpa'),validCpa:read('validCpa'),rate:read('rate',100)};
    }
  }
  return {values,ambiguous};
}
