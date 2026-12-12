'use strict';

const usageFeatures = {
  'experiment.view':'查看实验明细', 'demand.edit':'维护需求', 'revenue.view':'查看经营监控',
  'standup.open':'打开日会草稿', 'standup.copy':'复制日会草稿'
};

function activityAllowed(capability) {
  return typeof workspaceState !== 'undefined' && !demoMode && workspaceState?.access?.activity?.[capability] === true;
}

function activityNotice() {
  if (!activityAllowed('usage')) return;
  const footer = document.querySelector('#app main footer');
  if (footer && !footer.dataset.activityNotice) {
    footer.insertAdjacentHTML?.('beforeend',' <span>工作台记录业务变更及功能使用次数。</span>');
    footer.dataset.activityNotice = 'true';
  }
}

function activityUuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const chars = Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
  return [chars.slice(0,8),chars.slice(8,12),chars.slice(12,16),chars.slice(16,20),chars.slice(20)].join('-');
}

async function recordUsage(action, objectId) {
  if (!activityAllowed('usage')) return;
  try {
    const object = await objectId;
    const event = {action,eventId:activityUuid()};
    if (object != null) event.objectId = String(object);
    const endpoint = '/api/usage/events?company='+encodeURIComponent(companyId);
    const options = {method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(event),keepalive:true};
    // Reuse the event ID if the first response was lost after the server committed it.
    try { await fetch(endpoint,options); }
    catch { await fetch(endpoint,options); }
  } catch { /* Usage delivery is best effort; it must not interrupt the user's action. */ }
}

let lastDraftActivity = null;
function draftActivityKey(draft) {
  if (!activityAllowed('usage') || !draft.items.length) return null;
  const content = standupText(draft,true);
  if (lastDraftActivity?.content === content && lastDraftActivity.company === companyId) return lastDraftActivity.key;
  const key = crypto.subtle ? new Blob([content]).arrayBuffer().then(buffer=>crypto.subtle.digest('SHA-256',buffer)).then(
    digest=>Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
  ).catch(()=>activityUuid()) : activityUuid();
  lastDraftActivity = {content,key,company:companyId};
  return key;
}

function activityTime(at) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
}

function legacyAuditRows(logs) {
  return logs.slice().sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).map(log=>'<li><div class="activity-meta"><time>'+esc(activityTime(log.at))+'</time><span>历史记录 · 操作人未核实</span></div><p>'+esc(log.text)+'</p></li>').join('');
}

function auditEntries(events) {
  return events.map(event=>{
    const actor = event.actor || {};
    const label = actor.label || actor.id || '未记录';
    const identity = [label,actor.kind==='service' && '服务',event.delegatedBy && '由 '+event.delegatedBy+' 发起'].filter(Boolean).join(' · ');
    const span = [event.dataStart,event.dataEnd].filter((d,i,a)=>d && a.indexOf(d)===i).join(' 至 ');
    const context = [event.segment && '第 '+event.segment+' 段',event.effectiveDate && '生效日 '+event.effectiveDate,span && '统计日 '+span].filter(Boolean);
    const changes = (event.changes || []).map(change=>{
      const val = v=>v == null || v === '' ? '未设置' : String(v);
      return '<div><dt>'+esc(change.label||change.field)+'</dt><dd><span>'+esc(val(change.before))+'</span><span aria-label="改为"> → </span><strong>'+esc(val(change.after))+'</strong></dd></div>';
    }).join('');
    return '<li><div class="activity-meta"><time>'+esc(activityTime(event.at))+'</time><span>'+esc(identity)+'</span></div><strong>'+esc(event.label||event.action)+'</strong>'+
      (context.length?'<p>'+esc(context.join(' · '))+'</p>':'')+(changes?'<dl class="activity-diff">'+changes+'</dl>':'')+
      (event.reason?'<p>原因　'+esc(event.reason)+'</p>':'')+'</li>';
  }).join('');
}

function auditContainer(id) {
  return '<div class="audit-container" data-audit-container="'+esc(id)+'"><ol class="activity-timeline" data-audit-list></ol><p role="status" data-audit-status></p><div data-audit-controls></div></div>';
}

function demandActivityTimeline(row) {
  const live = activityAllowed('audit');
  return '<details class="request-history"'+(live?' data-audit-disclosure':'')+'><summary>操作记录</summary>'+
    (live?auditContainer(row.id):'<ol class="activity-timeline">'+(legacyAuditRows(row.logs||[])||'<li>暂无操作记录。</li>')+'</ol>')+'</details>';
}

async function loadAudit(container) {
  if (!activityAllowed('audit') || !container || container.dataset.loading === '1') return;
  const memberState=workspaceState.access?.restricted?workspaceState:null;
  container.dataset.loading = '1';
  const list = container.querySelector('[data-audit-list]');
  const controls = container.querySelector('[data-audit-controls]');
  const status = container.querySelector('[data-audit-status]');
  const {auditContainer:id, cursor} = container.dataset;
  status.textContent = '正在读取操作记录…';
  const button = controls.querySelector('button');
  if (button) button.disabled = true;
  try {
    const query = new URLSearchParams({company:companyId,demand:id});
    query.set('after',cursor||'0');
    const response = await fetch('/api/audit?'+query,{credentials:'same-origin',cache:'no-store'});
    if (memberState && (workspaceState!==memberState || !container.isConnected)) return;
    if (memberState && !response.ok && clearMemberAccess(memberState,response.status)) return;
    if (!response.ok) throw Error(response.status===403?'当前账号无权查看该需求的操作记录。':'读取失败，请重试。');
    const result = await response.json();
    if (!container.isConnected || memberState && workspaceState!==memberState) return;
    container.dataset.loaded = '1';
    container.dataset.cursor = result.next == null ? '' : String(result.next);
    controls.innerHTML = result.next == null ? '' : '<button type="button" class="outline" data-audit-next>查看更多记录</button>';
    if (!cursor && !workspaceState.access?.restricted) {
      const row = rows.find(d=>String(d.id)===id);
      const logs = row?.logs || [];
      const count = result.legacyCount == null ? logs.length : result.legacyCount;
      list.insertAdjacentHTML('beforeend',legacyAuditRows(logs.slice(0,count)));
    }
    list.insertAdjacentHTML('beforeend',auditEntries(result.events));
    status.textContent = list.children.length ? '' : '暂无操作记录。';
  } catch (error) {
    if (memberState && workspaceState!==memberState) return;
    status.textContent = error.message || '读取失败，请重试。';
    controls.innerHTML = '<button type="button" class="outline" data-audit-next>重新读取</button>';
  } finally {
    container.dataset.loading = '0';
  }
}

document.addEventListener('toggle',event=>{
  if (!event.target.matches?.('[data-audit-disclosure]') || !event.target.open) return;
  const container = event.target.querySelector('[data-audit-container]');
  if (!container.dataset.loaded) loadAudit(container);
},true);

function sampleUsageSummary(days) {
  const end = reportToday();
  const period = days === 7 ? [[6,18],[4,10],[5,12],[5,8],[3,5]] : [[12,68],[8,37],[10,52],[9,31],[6,17]];
  return {days,start:revDay(end,1-days),end,activeUsers:days===7?8:15,
    features:Object.keys(usageFeatures).map((action,i)=>({action,users:period[i][0],events:period[i][1]})),
    funnel:days===7?{openedDrafts:7,copiedDrafts:4}:{openedDrafts:24,copiedDrafts:13},
    months:[{month:revDay(end.slice(0,7)+'-01',-1).slice(0,7),activeUsers:13,events:153}]};
}

function activityUsagePane() {
  return '<div class="activity-usage"><div class="activity-heading"><h3>团队使用情况</h3><div class="seg" role="group" aria-label="统计周期">'+
    [7,30].map(days=>'<button type="button" data-usage-days="'+days+'" aria-pressed="'+(days===7)+'">近 '+days+' 天</button>').join('')+
    '</div></div>'+(demoMode?'<p class="settings-help"><strong>模拟示例</strong> · 仅展示统计样式。</p>':'')+'<div data-usage-result aria-live="polite"></div>'+
    '<details class="settings-help"><summary>统计范围与记录保留</summary>'+
    '<p>按北京时间统计本公司已记录的五类动作。查看经营监控包含成员工作台展示收入。网络中断可能造成漏记。</p>'+
    '<p>使用明细含公司、登录来源与账号标识、事件号、动作、对象标识和时间。日会草稿用内容摘要值或随机编号，不记录正文。按最近 90 个自然日滚动保留，过期数据按批清理，可能有延迟。</p>'+
    '<p>月汇总长期保留公司、月份、动作、去重人数和次数，此处展示近 12 个月。业务审计另存操作人、需求编号、时间和变更详情，未设置自动过期。</p></details></div>';
}

function usageSummary(result) {
  const n = v=>esc(Number(v||0).toLocaleString('zh-CN'));
  const {openedDrafts,copiedDrafts} = result.funnel;
  const copyRate = openedDrafts ? (copiedDrafts/openedDrafts*100).toLocaleString('zh-CN',{maximumFractionDigits:1})+'%' : '—';
  const timing=result.draftTiming;
  const interval=timing?.samples&&Number.isFinite(timing.meanMs)&&timing.meanMs>0?
    '<p class="settings-help">最近一次打开至首次复制的平均间隔 '+(timing.meanMs<1000?'不足 1 秒':n(Math.round(timing.meanMs/1000))+' 秒')+'（'+n(timing.samples)+' 份）。按服务器接收时间计算，可能包含等待时间。</p>':'';
  const unordered=timing?.unordered?'另有 '+n(timing.unordered)+' 份只在打开前收到复制记录，未计入已复制份数。':'';
  const pending=result.oldestExpiredDay?'<p class="settings-help">过期使用明细正分批清理，最早待清日期为 '+esc(result.oldestExpiredDay)+'。</p>':'';
  const stat = (label,value,extra)=>'<div><dt>'+label+'</dt><dd>'+value+'</dd><small>'+extra+'</small></div>';
  const featureRows = Object.entries(usageFeatures).map(([action,label])=>{
    const feature = result.features.find(f=>f.action===action);
    return '<tr><th scope="row">'+label+'</th><td>'+n(feature?.users)+'</td><td>'+n(feature?.events)+'</td></tr>';
  }).join('');
  const months = result.months.map(m=>'<tr><th scope="row">'+esc(m.month)+'</th><td>'+n(m.activeUsers)+'</td><td>'+n(m.events)+'</td></tr>').join('');
  return '<p class="settings-help">'+esc(result.start)+' 至 '+esc(result.end)+'</p><dl class="activity-stats">'+
    stat('活跃成员',n(result.activeUsers),'触发下列动作的去重人数')+stat('日会草稿复制率',copyRate,'打开 '+n(openedDrafts)+' 份 · 已复制 '+n(copiedDrafts)+' 份')+
    '</dl><p class="settings-help">在本期打开的非空草稿中，统计同一成员在期内打开后复制的比例。同人同稿只计一次，复制不代表已汇报。'+unordered+'</p>'+interval+pending+'<h4>功能使用</h4>'+
    '<table><thead><tr><th scope="col">功能</th><th scope="col">使用人数</th><th scope="col">操作次数</th></tr></thead><tbody>'+featureRows+'</tbody></table>'+
    '<h4>按月汇总</h4>'+(months?'<table><thead><tr><th scope="col">月份</th><th scope="col">活跃人数</th><th scope="col">操作次数</th></tr></thead><tbody>'+months+'</tbody></table>':'<p>暂无月度记录。</p>');
}

async function loadUsage(section, days=7) {
  if (!section || (!demoMode && !activityAllowed('summary'))) return;
  const result = section.querySelector('[data-usage-result]');
  const request = String(Number(result.dataset.request||0)+1);
  result.dataset.request = request;
  result.textContent = '正在读取使用情况…';
  for (const b of section.querySelectorAll('[data-usage-days]')) b.setAttribute('aria-pressed',String(Number(b.dataset.usageDays)===days));
  if (demoMode) {
    result.innerHTML = usageSummary(sampleUsageSummary(days));
    return;
  }
  try {
    const params = new URLSearchParams({company:companyId,days:String(days)});
    const response = await fetch('/api/usage/summary?'+params,{credentials:'same-origin',cache:'no-store'});
    if (!response.ok) throw Error(response.status===403?'只有部署管理员可查看使用情况。':'使用情况读取失败。');
    const data = await response.json();
    if (section.isConnected && result.dataset.request===request) result.innerHTML = usageSummary(data);
  } catch(error) {
    if (section.isConnected && result.dataset.request===request) result.innerHTML = '<p>'+esc(error.message)+'</p><button class="outline" type="button" data-usage-days="'+days+'">重试</button>';
  }
}

document.addEventListener('click',event=>{
  const button = event.target.closest('[data-usage-days],[data-audit-next],[data-member-audit]');
  if (!button) return;
  if (button.hasAttribute('data-usage-days')) {
    loadUsage(button.closest('#settings-usage'),Number(button.dataset.usageDays));
  } else if (button.hasAttribute('data-audit-next')) {
    loadAudit(button.closest('[data-audit-container]'));
  } else if (activityAllowed('audit')) {
    const row = workspaceState.records.demands.find(d=>String(d.id)===button.dataset.memberAudit);
    if (!row) return;
    openDialog(dhead('操作记录',row.title)+'<div class="dbody">'+auditContainer(row.id)+'</div>');
    loadAudit(dialog.querySelector('[data-audit-container]'));
  }
});
