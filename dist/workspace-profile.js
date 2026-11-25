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
  return {...fields,metricLabel:metric[0],threshold,markdown};
}

async function loadCompanyProfile(){
  const response=await fetch('/workspace.md',{cache:'no-cache'});
  if(!response.ok)throw Error('无法读取 workspace.md');
  companyProfile=parseCompanyProfile(await response.text());
}

function showCompanyProfile(){
  const p=companyProfile;
  openDialog(dhead('公司工作说明')+'<div class="dbody profile-body"><h3>'+esc(p.company)+'</h3><p>实验主指标 · '+esc(p.metricLabel)+'　统计时区 · '+esc(p.timezone)+'</p><p>实验日表 · '+esc(p.experiment_table)+'　经营日表 · '+esc(p.business_table)+'</p><details><summary>查看 workspace.md 全文</summary><pre>'+esc(p.markdown)+'</pre></details></div><div class="actions"><a class="outline" href="/workspace.md" download="workspace.md">下载 workspace.md</a><button class="primary" data-followup>查看昨日实验跟进</button></div>');
}

// Each observation keeps its demand, segment, placement and SID pair together.
function yesterdayEvidence(records,date,profile){
  const evidence=[],key=profile.primary_metric;
  for(const row of records){
    const status=reportDemandStatus(row,date);
    if(status.archived||status.state!=='实验中'||row.created&&activityDayFormat.format(new Date(row.created))>date)continue;
    const stage=allSegments(row).find(s=>(!s.start||s.start<=date)&&(!s.closed||s.closed>date));
    if(!stage)continue;
    const cal=experimentCalendar(stage),arms=knownArms(stage);
    const controls=arms.filter(a=>a.role==='control'),tests=arms.filter(a=>a.role==='treatment');
    const base={id:row.id,title:row.title,date,segment:stage.number,source:stage.source||row.source||'工作台实验记录'};
    if(cal.excluded.has(date)||cal.launch&&date<=cal.launch||date>cal.last){
      evidence.push({...base,state:'仅留档',reason:cal.excluded.get(date)||'不在完整观测期'});continue;
    }
    if(!tests.length)evidence.push({...base,state:'待匹配',reason:'补充实验组与 SID'});
    for(const arm of tests){
      const groups=(stage.metricGroups||[]).filter(g=>g.sid===arm.sid&&controls.some(c=>c.sid===g.controlSid));
      const pair={...base,sid:arm.sid,strategy:arm.strategy,controlSid:controls.map(c=>c.sid).join('、')};
      if(!groups.length)evidence.push({...pair,state:'待匹配',reason:'缺少该 SID 的对照配对报告'});
      for(const group of groups){
        const item={...pair,placement:group.placement,controlSid:group.controlSid};
        const obs=groupDays(stage,group,{start:date,through:date})[0];
        const delayed=stage.partitionDelays?.some(d=>d.dt===date&&[arm.sid,group.controlSid].includes(d.sid));
        if(!obs||delayed){
          evidence.push({...item,state:'待出数',reason:delayed?'数据源标记分区延迟':group.days.some(d=>d.date===date)?'等待完整自然日数据':'尚无当日配对数据'});continue;
        }
        const a=groupTotals([obs],0,group.custom)[key], b=groupTotals([obs],1,group.custom)[key];
        let compared=b,basis='组内比率';
        if(['cost','imp','click','deep'].includes(key)){
          const volumes=obs.traffic || [group.controlShare,group.share];
          basis=obs.traffic?'按实际入组量折算':'按计划流量估算';
          compared=volumes.every(n=>Number.isFinite(n)&&n>0)&&b!=null?b*volumes[0]/volumes[1]:null;
        }
        const change=relativeLift(a,compared);
        const observed={...item,control:a,treatment:b,basis,change};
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
  const p=companyProfile,date=revDay(reportToday(),-1),items=yesterdayEvidence(rows,date,p);
  const flagged=items.filter(i=>!['已核对','仅留档'].includes(i.state));
  const ordered=[...flagged,...items.filter(i=>!flagged.includes(i))];
  const body=ordered.map(i=>{
    const meta=['第 '+i.segment+' 段',i.placement,i.sid&&'实验 '+i.sid,i.controlSid&&'对照 '+i.controlSid].filter(Boolean);
    const values='control' in i?'<p>'+esc(p.metricLabel)+' · 对照 '+groupNumber(i.control)+' / 实验 '+groupNumber(i.treatment)+(i.change!=null?' · '+esc(i.basis)+' '+groupNumber(i.change,'%',true):'')+'</p>':'';
    return '<section><h3>'+esc(i.title)+' · '+esc(i.state)+'</h3><small>'+esc(meta.join(' / '))+'</small>'+values+'<p>'+esc(i.reason)+'</p><small>'+esc(i.source)+'</small></section>';
  }).join('');
  openDialog(dhead('昨日实验跟进')+'<div class="dbody profile-body"><p>'+esc([date,p.company,p.metricLabel].join(' · '))+' · '+flagged.length+' 项待跟进</p>'+ '<div id="followup-analysis" aria-live="polite"></div>'+(body||'<p>该统计日没有实验中的需求。</p>')+'</div>');
  if(!experimentFollowupAgent)return;
  const target=dialog.querySelector('#followup-analysis');
  target.textContent='正在分析昨日实验…';
  try{
    const result=await experimentFollowupAgent(structuredClone({question:'昨天哪些实验需求需要我跟进？',date,workspace:p,evidence:items}));
    if(typeof result?.summary!=='string')throw Error('结果格式无效');
    if(target.isConnected)target.textContent=result.summary;
  }catch{if(target.isConnected)target.textContent='Agent 暂时不可用，可查看下方逐组核对结果。';}
}
document.addEventListener('click',event=>{
  if(event.target.closest('[data-followup]'))showExperimentFollowup();
});
