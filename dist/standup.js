'use strict';

let openStandup = null;

function standupCurrentGroups(stage) {
  const arms = knownArms(stage);
  const controls=arms.filter(a=>a.role==='control'),treatments=arms.filter(a=>a.role==='treatment');
  return controls.length&&treatments.length?scopedMetricGroups(stage,arms):[];
}

function standupStage(row) {
  const stage=activeSegment(row);
  if(!trackPlacements(stage).length)return stage;
  const configured=knownArms(stage);
  const groups=standupCurrentGroups(stage);
  // Keep unobserved arms pending; a SID observed exclusively in unselected placements stays outside this draft.
  const arms=configured.filter(arm=>{
    const key=arm.role==='control'?'controlSid':'sid';
    return groups.some(group=>group[key]===arm.sid)||!(stage.metricGroups||[]).some(group=>group[key]===arm.sid);
  });
  const firstTreatment=arms.find(arm=>arm.role==='treatment');
  const sid=configured.length&&!arms.some(arm=>arm.sid===stage.sid)?firstTreatment?.sid||'':stage.sid;
  return {...stage,metricGroups:groups,experimentArms:arms,sid};
}

function standupDays(stage,group,through){
  // groupDays already enforces the active segment calendar, including an
  // inherited start and every switch day. Only bound the date of the draft.
  return groupDays(stage,group).filter(day=>day.date<=through);
}
function standupGroup(stage, group, through) {
  const days=standupDays(stage,group,through);
  const result = periodMetrics(group, days);
  const share = Number.isFinite(group.share) ? '计划流量 '+groupNumber(group.share, '%') : '计划流量待补充';
  const range = days.length ? days[0].date+' 至 '+days.at(-1).date+'，'+days.length+' 个完整日' : '等待首个完整日数据';
  const name = [group.placement, group.name || '实验组'].filter(Boolean).join(' · ');
  const focus=workMetric(stage,group,days,result);
  const metrics=globalThis.FlowPreferences?.metricOrder()?orderedMetrics(groupMetrics):groupMetrics;
  const rows = days.length ? metrics.map(([label,key,unit]) => {
    const metric = result.metrics[key];
    const suffix = unit || (['cost','cpa'].includes(key) ? ' 元' : '');
    return {label,control:groupNumber(metric.control,suffix,false,key), treatment:groupNumber(metric.treatment,suffix,false,key), change:metric.change};
  }) : [];
  return {name, pair:'对照 SID '+group.controlSid+' / 实验 SID '+group.sid, share, range, rows,
    summary:name+'（'+share+'）'+(focus ? '，'+days.length+' 个完整日，'+focus.headline : '，'+range),
    basis:focus ? focus.scaleBasis+'。规模指标取日均值，'+(result.scale==null?'仅列原值，折算变化留空。':group.externalBasis?'展示原值变化。':'变化按等流量计算。')+
      'CTR、CVR 和 CPA 按期间合计计算，展示相对变化。' : '', note:groupNoteAt(group,through)};
}

function standupDemand(row, context) {
  const stage = standupStage(row);
  const notes = (row.dailyProgress || []).filter(n => n.date <= context.date && !(stage.number>1 && n.date<=stage.start)).sort((a,b) => b.date.localeCompare(a.date));
  const recent = key => notes.find(n => n[key]?.trim())?.[key] || '';
  const arms = knownArms(stage);
  const sources=standupCurrentGroups(stage);
  const groups = sources.map(g => standupGroup(stage,g,context.date));
  const status = [row.state === '待排期' && !row.planStart && !row.planEnd ? '待技术排期' : row.state, stage.launchDate && '实际上线 '+stage.launchDate,
    !stage.launchDate && row.planEnd && '计划研发结束 '+row.planEnd,
    !stage.launchDate && row.planStart && !row.planEnd && '计划研发开始 '+row.planStart];
  const changeList = context.changes.get(row.id) || context.changes.get(String(row.id)) || [];
  status.push(...changeList);
  const strategies = arms.filter(a=>a.role==='treatment'&&a.strategy).map(a=>a.name+'（SID '+a.sid+'） '+a.strategy).join('，');
  const plan = strategies || recent('plan') || recent('design') || (row.desc ? '需求说明 · '+row.desc : '待补充');
  const lines = groups.map(g => g.summary);
  if(stage.expStartMode==='inherit')lines.push(carryExplanation(stage));
  if(sources.length)for(const pair of configuredComparisons(stage,arms,sources)){
    if(!pair.groups.length)lines.push([pair.placement,'对照 SID '+pair.control.sid+' / 实验 SID '+pair.treatment.sid+' 缺少配对数据'].filter(Boolean).join(' · '));
  }
  let detail = groups.slice();
  // A stage-wide series can be reported on its own, but it cannot be attributed to a specific SID in a multi-arm test.
  if (!groups.some(g => g.rows.length)) {
    const series = completeSpendDays(stage).filter(d => d.date <= context.date);
    const sample = dailyPeriodReading(series);
    if (sample) {
      const change = relativeLift(sample.control, sample.treatment);
      const summary = sample.days+' 个完整日，日均消耗原值变化 '+groupNumber(change,'%',true);
      lines.push('整段汇总，'+(!groups.length ? '实验流量待确认，' : '')+summary);
      detail = [...groups,{name:'整段消耗汇总',pair:stage.sid ? '本段 SID '+stage.sid : '',share:'',range:sample.start+' 至 '+sample.date+'，'+sample.days+' 个完整日',
        basis:'消耗取两组日报均值，变化按原值计算。', rows:[{label:'消耗',control:groupNumber(sample.control,' 元'),treatment:groupNumber(sample.treatment,' 元'),change}],note:''}];
    }
  }
  const hasExperiment = Boolean(row.state === '实验中' || stage.sid || stage.experimentId || arms.length || detail.length);
  const pair = arms.map(a => (a.role === 'control' ? '对照' : '实验')+' '+a.sid).join(' / ') || (stage.sid ? 'SID '+stage.sid : '');
  if (hasExperiment && !lines.length) lines.push('实验流量待确认，等待完整日消耗数据');
  if (hasExperiment && stage.guardrail) lines.push('护栏 '+stage.guardrail);
  const decision = stage.experimentDecisions?.at(-1);
  if (hasExperiment && (stage.conclusion || decision)) lines.push('本段整体结论 · '+(stage.conclusion || [decision.outcome,decision.reason].filter(Boolean).join('，')));
  const evidence = hasExperiment && typeof standupEvidence === 'function' ? standupEvidence(stage,context.date) : '';
  const referenceItems=typeof standupReferences==='function'?standupReferences(row,context):[];
  return {id:row.id,title:row.title,status:[...new Set(status.filter(Boolean))].join(' · '),plan,
    experiment:hasExperiment ? lines.join('。') : '尚未开展实验', stage:hasExperiment ? ['第 '+stage.number+' 段',pair].filter(Boolean).join(' · ') : '',
    evidence,groups:detail,referenceItems,references:referenceItems.map(r=>(r.action?(referenceState(r)==='done'?'本次已完成 · ':'仍需讨论 · '):'')+referenceText(r)),followups:context.focused?.get(row.id)||[]};
}

function standupScope(context) {
  if(!context.since&&context.pendingStart&&context.pendingStart<context.date)return '汇总 '+context.pendingStart+' 起尚未确认汇报的进展与今日待办。';
  if(context.focused?.size)return '优先列出待跟进的 '+context.focused.size+' 条关联需求，并附上'+(context.since?'上次日会后':'今日')+'的进展。';
  if (!context.since) return '首次生成，优先汇总今天的进展和待跟进事项。两者均为空时展示在研需求。';
  const stamp = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(context.since));
  return '汇总自 '+stamp+' 上次日会后有进展或今天有待办的需求。';
}

function standupDraft(context) {
  const reportOrder=globalThis.FlowPreferences?.reportOrder();
  return {title:context.date+' 日会草稿',scope:standupScope(context),items:context.demands.map(r => standupDemand(r,context)),
    ...(reportOrder?{reportOrder}:{})};
}

// One selection for preview, HTML, text, Markdown and retained meeting snapshots.
function standupOutput(item){
  if(item.referenceItems?.some(r=>r.source==='external'||r.basis==='overview'||r.period?.range==='filter'))
    return {...item,experiment:null,groups:[],stage:'',evidence:''};
  if(item.referenceItems?.some(r=>r.method==='did'&&r.source==='workspace')){
    return {...item,experiment:null,stage:item.stage&&'工作区普通分析 · '+item.stage,ordinaryDetail:true};
  }
  return item;
}
function standupSummary(item,order=['status','plan','evidence','experiment']){
  const sections={status:[['状态',item.status]],plan:[['方案',item.plan]],
    evidence:(item.references||[]).map((line,i)=>['引用记录',line,item.referenceItems?.[i]]),
    experiment:item.experiment===null?[]:[[item.references?.length?'工作区实验数据':'实验数据',item.experiment]]};
  return [...order.flatMap(key=>sections[key]||[]),...(item.followups||[]).map(line=>['今天跟进',line])];
}
function standupText(draft, markdown = false) {
  const heading = (text,level) => markdown ? '#'.repeat(level)+' '+text : text;
  const cell = value => String(value).replaceAll('\\','\\\\').replaceAll('|','\\|').replace(/\r?\n/g,' ');
  const lines = [heading(draft.title,1),'',draft.scope];
  for (const item of draft.items.map(standupOutput)) {
    lines.push('',heading(item.title,2));
    for(const [label,value,ref] of standupSummary(item,draft.reportOrder)){
      lines.push(label+'　'+value);
      if(ref){
        const link=referenceLink(item,ref);
        lines.push(markdown?'[核对实验引用]('+link+')':'核对实验引用 '+reportShareLink(link));
      }
    }
    if (item.stage) lines.push('',item.stage);
    for (const group of item.groups) {
      lines.push('',heading(group.name,3),[group.pair,group.share,group.range].filter(Boolean).join(' · '));
      if (group.rows.length) {
        lines.push(group.basis,'');
        if (markdown) lines.push('| 指标 | 对照组 | 实验组 | 变化 |','| --- | ---: | ---: | ---: |');
        else lines.push('指标　对照组 / 实验组　变化');
        for (const r of group.rows) {
          const change = groupNumber(r.change,'%',true,r.label);
          lines.push(markdown ? '| '+[r.label,r.control,r.treatment,change].map(cell).join(' | ')+' |' : r.label+'　'+r.control+' / '+r.treatment+'　'+change);
        }
      }
      if (group.note) lines.push('','分组结论　'+group.note);
    }
    if (item.evidence) lines.push('','数据核对　'+item.evidence);
  }
  return lines.join('\n');
}

function standupChart(group) {
  if (!group.rows.length) return '';
  const max = Math.max(1,...group.rows.map(r => Math.abs(r.change || 0)));
  const rule = 'padding:4px 8px;border-bottom:1px solid #dee4e2;';
  const head = ['核心指标','对照组','实验组','变化'].map((h,i) => '<th scope="col" style="'+rule+'text-align:'+(i ? 'right' : 'left')+'">'+h+'</th>').join('');
  const body = group.rows.map(r => {
    const width = Math.round(47*Math.abs(r.change || 0)/max);
    const bar = '<span aria-hidden="true" style="display:inline-block;vertical-align:middle;position:relative;width:64px;height:10px;border-left:0;background:linear-gradient(to right,transparent 49%,#a0aaa6 49%,#a0aaa6 51%,transparent 51%)"><span style="display:block;position:absolute;top:2px;height:6px;'+(r.change < 0 ? 'right:50%;background:#76849a' : 'left:50%;background:#277268')+';width:'+width+'%"></span></span>';
    return '<tr><th scope="row" style="'+rule+'text-align:left">'+esc(r.label)+'</th>'+[r.control,r.treatment].map(v => '<td style="'+rule+'text-align:right">'+esc(v)+'</td>').join('')+
      '<td style="'+rule+'text-align:right;white-space:nowrap">'+bar+' <span style="display:inline-block;min-width:49px">'+esc(groupNumber(r.change,'%',true,r.label))+'</span></td></tr>';
  }).join('');
  return '<table class="standup-chart" style="width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:13px"><thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table>';
}

function standupDetails(item, rich) {
  if (!item.stage) return '';
  const content = '<p class="standup-stage">'+esc(item.stage)+'</p>'+item.groups.map(g => '<section class="standup-group"><h4>'+esc(g.name)+'</h4><p>'+esc([g.pair,g.share,g.range].filter(Boolean).join(' · '))+'</p>'+standupChart(g)+
    (g.basis ? '<p>'+esc(g.basis)+'</p>' : '')+(g.note ? '<p><strong>分组结论　</strong>'+esc(g.note)+'</p>' : '')+'</section>').join('')+(item.evidence ? '<p class="standup-evidence">'+esc(item.evidence)+'</p>' : '');
  return rich ? content : '<details class="standup-details"><summary>'+(item.ordinaryDetail?'查看工作区普通分析':'实验数据明细')+(item.groups.length ? ' · '+item.groups.length+' 组' : '')+'</summary>'+content+'</details>';
}

function standupBody(draft, rich = false) {
  return draft.items.map(standupOutput).map(item => {
    const lines=standupSummary(item,draft.reportOrder);
    const links=ref=>!ref?'':rich?'<a href="'+esc(reportShareLink(referenceLink(item,ref)))+'">核对实验引用</a>':
      '<div>'+referenceCheckLink(item,ref)+(ref.week?weeklyReferenceLink(item,ref):'')+'</div>';
    const summary = rich ? lines.map(([k,v,ref]) => '<p style="margin:2px 0"><b>'+k+'　</b>'+esc(v)+'</p>'+links(ref)).join('') :
      '<dl>'+lines.map(([k,v,ref]) => '<div><dt>'+k+'</dt><dd>'+(Array.isArray(ref?.lines)&&Array.isArray(ref.places)&&typeof referenceBrief==='function'?referenceBrief(ref,links(ref),true):esc(v)+links(ref))+'</dd></div>').join('')+'</dl>';
    return '<article class="standup-item"><h3>'+esc(item.title)+'</h3>'+summary+standupDetails(item,rich)+'</article>';
  }).join('');
}

function showStandup(target) {
  const context = getStandupContext();
  const draft = standupDraft(context);
  const usageKey = draftActivityKey(draft);
  openStandup = {context,draft,usageKey};
  if (usageKey) recordUsage('standup.open',usageKey);
  openDialog(dhead('日会草稿')+'<div class="dbody standup-body"><header><strong>'+esc(context.date)+'</strong><span>'+draft.items.length+' 项需求</span></header><p class="standup-scope">'+esc(draft.scope)+'</p>'+
    (standupBody(draft) || '<p class="standup-empty">当前没有需要汇报的变动或今日待办。</p>')+'</div><div class="actions standup-actions"><button type="button" class="outline" data-standup-history>日会历史</button><span aria-live="polite" role="status" data-standup-status></span>'+
    (draft.items.length ? '<button type="button" class="primary" data-standup-copy>复制整份草稿</button><button type="button" class="outline" data-standup-confirm>标记已汇报</button>' : '<button type="button" class="primary" data-close>完成</button>')+'</div>');
  if(target&&!focusDraftReference(dialog,target.row,target.ref))
    dialog.querySelector('[data-standup-status]').textContent='该引用未纳入当前日会，请核对上次汇报时间。';
}

async function copyStandupClipboard(draft, plainText) {
  const clipboard = navigator.clipboard;
  if (clipboard?.write && typeof ClipboardItem !== 'undefined') {
    const html = '<div style="font-family:sans-serif;color:#23322d"><h2>'+esc(draft.title)+'</h2><p>'+esc(draft.scope)+'</p>'+standupBody(draft,true)+'</div>';
    try {
      const item = new ClipboardItem({'text/plain':new Blob([plainText],{type:'text/plain'}),'text/html':new Blob([html],{type:'text/html'})});
      await clipboard.write([item]);
      return;
    } catch { /* Some clients support only plain text. */ }
  }
  await clipboard.writeText(plainText);
}

async function copyOpenStandup(button) {
  const current = openStandup;
  if (!current || button.disabled) return;
  button.disabled = true;
  const feedback = dialog.querySelector('[data-standup-status]');
  const markdown = standupText(current.draft,true);
  const plainText = standupText(current.draft);
  if (!current.copied) {
    try {
      await copyStandupClipboard(current.draft,plainText);
      current.copied = true;
    } catch {
      const area = document.createElement('textarea');
      area.value = plainText;
      area.readOnly = true;
      area.className = 'standup-manual';
      area.setAttribute('aria-label','手动复制日会草稿');
      const body = dialog.querySelector('.standup-body');
      if (body && current === openStandup) {
        body.querySelector('.standup-manual')?.remove();
        body.append(area);area.focus();area.select();
        // The copy event confirms the user used their system copy command on the complete draft.
        area.addEventListener('copy',event => {
          if (event.isTrusted && area.selectionStart === 0 && area.selectionEnd === plainText.length) {
            current.copied = true;
            queueMicrotask(() => { if (current === openStandup && button.isConnected) copyOpenStandup(button); });
          }
        },{once:true});
      }
      feedback.textContent = '请用系统复制命令复制已选中的草稿。';
      button.disabled = false;
      return;
    }
  }
  if (current.usageKey && !current.copyReported) {
    current.copyReported = true;
    recordUsage('standup.copy',current.usageKey);
  }
  try {
    await saveStandupSnapshot(current.context,markdown);
    feedback.textContent = current.confirmed?'已复制此汇报版本。':'已复制，草稿已保存。开完会后可标记已汇报。';
    button.textContent = '再次复制';
    current.copied = false;
    current.copyReported = false;
  } catch {
    feedback.textContent = '已复制，日会历史保存失败。';
    button.textContent = '重试保存';
  } finally { button.disabled = false; }
}

async function confirmOpenStandup(button){
  if(button.disabled||!openStandup)return;
  const current=openStandup,status=dialog.querySelector('[data-standup-status]');
  button.disabled=true;
  try{
    const record=await saveStandupSnapshot(current.context,standupText(current.draft,true));
    await setReportMark(record,true);
    current.confirmed=true;button.textContent='已汇报';
    status.textContent='已记录。下次日会将从本稿的数据截止时间继续。';
  }catch(error){status.textContent='未能确认汇报：'+error.message;button.disabled=false;}
}
document.addEventListener('click',event => {
  const button = event.target.closest('[data-standup-open],[data-standup-copy],[data-standup-confirm]');
  if (!button) return;
  if (button.hasAttribute('data-standup-open')) {
    if(button.dataset?.referenceMeeting){
      button.disabled=true;
      reviewSavedReference(companyId,Number(button.dataset.row),{id:button.dataset.referenceMeeting,at:button.dataset.at},false)
        .finally(()=>{button.disabled=false;});
      return;
    }
    if(typeof workspaceState!=='undefined'&&workspaceState&&!demoMode){
      const page=view.nav;button.disabled=true;
      refreshReportingWorkspace().then(ready=>{if(ready&&view.nav===page&&button.isConnected)showStandup();})
        .catch(error=>toast(error.message)).finally(()=>{button.disabled=false;});
    }else showStandup();
  }
  else if(button.hasAttribute('data-standup-confirm'))return confirmOpenStandup(button);
  else copyOpenStandup(button);
});
