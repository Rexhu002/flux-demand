'use strict';

let companyProfile;
function parseCompanyProfile(markdown){
  const match=/^---\n([\s\S]*?)\n---\n([\s\S]+)$/.exec(markdown.replace(/\r\n/g,'\n'));
  if(!match)throw Error('workspace.md 缺少文件头或业务说明');
  const fields={};
  for(const line of match[1].split('\n')){
    const pair=/^([a-z_]+):\s*(\S.*?)\s*$/.exec(line);
    if(!pair || Object.hasOwn(fields,pair[1]))throw Error('workspace.md 配置行无效或重复');
    fields[pair[1]]=pair[2];
  }
  for(const key of ['company','timezone','primary_metric','followup_change_pct','experiment_table','business_table','partition_field','sid_field']){
    if(!fields[key])throw Error('workspace.md 缺少 '+key);
  }
  if(fields.timezone!==dailyTimezone)throw Error('当前日报支持的时区为 '+dailyTimezone);
  const metric=groupMetrics.find(([,key])=>key===fields.primary_metric);
  const threshold=Number(fields.followup_change_pct);
  if(!metric||!Number.isFinite(threshold)||threshold<=0)throw Error('workspace.md 的主指标或跟进阈值无效');
  if(fields.rollout_guard_pct!=null&&!(Number(fields.rollout_guard_pct)>0&&Number(fields.rollout_guard_pct)<=10000)||
    fields.rollout_guard_days!=null&&!(Number.isInteger(+fields.rollout_guard_days)&&+fields.rollout_guard_days>=1&&+fields.rollout_guard_days<=14)||
    fields.rollout_update_time!=null&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(fields.rollout_update_time))throw Error('放量护栏或复核时间无效');
  return {...fields,metricLabel:metric[0],threshold,markdown};
}

async function loadCompanyProfile(){
  const response=await fetch('/workspace.md',{cache:'no-cache'});
  if(!response.ok)throw Error('无法读取 workspace.md');
  companyProfile=parseCompanyProfile(await response.text());
}

// Each observation keeps its demand, segment, placement and SID pair together.
function yesterdayEvidence(records,date,profile){
  const evidence=[];
  for(const row of records){
    const status=reportDemandStatus(row,date);
    if(status.archived||status.state!=='实验中'||row.created&&activityDayFormat.format(new Date(row.created))>date)continue;
    const stage=allSegments(row).find(s=>(!s.start||s.start<=date)&&(!s.closed||s.closed>date));
    if(!stage)continue;
    const metric=stage.analysisMetric?demandProfile(stage,profile):profile,key=metric.primary_metric;
    const cal=experimentCalendar(stage),arms=knownArms(stage);
    const controls=arms.filter(a=>a.role==='control'),tests=arms.filter(a=>a.role==='treatment');
    const base={id:row.id,title:row.title,date,segment:stage.number,metricLabel:metric.metricLabel,source:stage.source||row.source||'工作台实验记录'};
    if(cal.excluded.has(date)||observationDateReason(cal,date)||date<cal.first||date>cal.last){
      evidence.push({...base,state:'仅留档',reason:cal.excluded.get(date)||'不在完整观测期'});continue;
    }
    if(!tests.length)evidence.push({...base,state:'待匹配',reason:'补充实验组与 SID'});
    for(const arm of tests){
      const paired=(stage.metricGroups||[]).filter(g=>g.sid===arm.sid&&controls.some(c=>c.sid===g.controlSid));
      const places=stage.trackingPlacements??stage.placements??[];
      const groups=places.length?paired.filter(g=>places.includes(g.placement)):paired;
      if(paired.length&&!groups.length)continue;
      const pair={...base,sid:arm.sid,armName:arm.name,strategy:arm.strategy,controlSid:controls.map(c=>c.sid).join('、')};
      if(!groups.length)evidence.push({...pair,state:'待匹配',reason:'缺少该 SID 的对照配对报告'});
      for(const group of groups){
        const controlArm=controls.find(c=>c.sid===group.controlSid);
        const item={...pair,placement:group.placement,controlSid:group.controlSid,
          strategy:arm.strategy||group.change,controlStrategy:controlArm.strategy||group.controlStrategy};
        const obs=groupDays(stage,group,{start:date,through:date})[0];
        const delayed=delayedPartitionDates(stage,[arm.sid,group.controlSid]).has(date);
        if(!obs&&group.mergedDay===date){
          evidence.push({...item,state:'待核对',reason:'外部数据仅有合并组，无法判断单个策略'});continue;
        }
        if(!obs||delayed){
          evidence.push({...item,state:'待出数',reason:delayed?'数据源标记分区延迟':group.days.some(d=>d.date===date)?'等待完整自然日数据':'尚无当日配对数据'});continue;
        }
        const {metrics}=periodMetrics(group,[obs]);
        const {control:a,treatment:b,change}=metrics[key];
        const observed={...item,...metrics[key],metrics};
        if(b===0 && a>0 && key==='cost')evidence.push({...observed,state:'零消耗',reason:'核对该 SID 的投放与消耗回传'});
        else if(change===null)evidence.push({...observed,state:'待核对',reason:'缺少可用分母、对照基数或分流量'});
        else if((key==='cpa'?change:-change)>=profile.threshold)evidence.push({...observed,state:'指标异动',reason:'复核分流量、观测天数和转化指标'});
        else evidence.push({...observed,state:'已核对',reason:'未达到跟进阈值'});
      }
    }
  }
  return evidence;
}

async function showExperimentFollowup(){
  const context=followupContext(false),{workspace:p,date,evidence:items}=context;
  const flagged=items.filter(i=>!['已核对','仅留档'].includes(i.state));
  const ordered=[...flagged,...items.filter(i=>!flagged.includes(i))];
  const body=ordered.map(i=>{
    const meta=['第 '+i.segment+' 段',i.placement,i.sid&&'实验 '+i.sid,i.controlSid&&'对照 '+i.controlSid].filter(Boolean);
    const values='control' in i?'<p>'+esc(i.metricLabel||p.metricLabel)+' · 对照 '+groupNumber(i.control)+' / 实验 '+groupNumber(i.treatment)+(i.change!=null?' · '+esc(i.basis)+' '+groupNumber(i.change,'%',true):'')+'</p>':'';
    return '<section><h3>'+esc(i.title)+' · '+esc(i.state)+'</h3><small>'+esc(meta.join(' / '))+'</small>'+values+'<p>'+esc(i.reason)+'</p><small>'+esc(i.source)+'</small></section>';
  }).join('');
  openDialog(dhead('实验分析结果')+'<div class="dbody profile-body"><p>'+esc([date,p.company,p.metricLabel].join(' · '))+' · '+flagged.length+' 项待跟进</p>'+ '<p class="muted">'+(p.agent_path?'公司 Agent · '+esc(p.agent_path):demoMode?'模拟 Hive · 模拟 Agent':experimentFollowupAgent?'工作台数据 · 公司 Agent':'工作台数据 · 内置规则')+'</p><div id="followup-analysis" aria-live="polite"></div>'+(body||'<p>该统计日没有实验中的需求。</p>')+'</div>');
  if(!p.agent_path&&!experimentFollowupAgent)return;
  const target=dialog.querySelector('#followup-analysis');
  target.textContent='正在分析昨日实验…';
  try{
    const {company,timezone,primary_metric,metricLabel,threshold,followup_change_pct}=p;
    const workspace={company,timezone,primary_metric,metricLabel,threshold,followup_change_pct,
      markdown:savedSettings(p).instructions,agent_path:p.agent_path};
    const result=await callCompanyAgent({question:context.question,date,companyId:context.companyId,
      configVersion:context.configVersion,workspace,evidence:items});
    if(typeof result?.summary!=='string')throw Error('结果格式无效');
    if(target.isConnected)target.textContent=result.summary;
  }catch(error){if(target.isConnected)target.textContent='Agent 调用失败（'+error.message+'）。下方保留本次逐组核对结果。';}
}
