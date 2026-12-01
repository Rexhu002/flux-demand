'use strict';

const accessPreviewScenarios=[
  ['assigned','本业务线 · 已指派需求'],
  ['unassigned','本业务线 · 未指派需求'],
  ['otherLine','同公司 · 其他业务线'],
  ['otherCompany','其他公司空间']
];
const accessPreviewExamples={
  engineer:'研发联调时，可对照需求进展、实验相对变化和绝对消耗三项，查看各自的授权结果。',
  product:'准备回收实验时，可核对分组调整、实验消耗和报告发布分别需要的权限。',
  executive:'业务负责人复盘时，可比较收入汇总、收入明细和已发布报告的可见范围。',
  admin:'管理员可以维护本公司业务和成员。',
  super:'超级管理员还可使用工作助理、分配超级管理员。',
  hive:'日表回收任务使用独立服务账号。表的写入范围取决于授予该任务的数据集。',
  agent:'此例由研发委托公司 Agent 查询实验。调用成员与服务账号都须具有相应数据权限。'
};

function accessPreviewOption(value,label,selected){
  return '<option value="'+esc(value)+'"'+(selected?' selected':'')+'>'+esc(label)+'</option>';
}

function accessScenarioOptions(roleId,current){
  const overrides=roleId==='hive'?{assigned:'本业务线 · 已绑定数据集',unassigned:'本业务线 · 未绑定数据集'}:
    roleId==='agent'?{assigned:'委托研发 · 已指派需求',unassigned:'委托研发 · 未指派需求'}:{};
  return accessPreviewScenarios.map(([id,label])=>accessPreviewOption(id,overrides[id]||label,id===current)).join('');
}

function accessPreviewTable(entries,caption){
  if(!entries.length)return '';
  const rows=entries.map(({action,decision})=>'<tr><th scope="row"><small>'+esc(action.group)+'</small>'+esc(action.label)+'</th>'+
    '<td><span class="access-result '+(decision.allowed?'access-allow':'access-deny')+'">'+(decision.allowed?'允许':'未授权')+'</span></td>'+
    '<td>'+esc(decision.reason)+'</td></tr>').join('');
  return '<table class="access-table"><caption class="access-visually-hidden">'+esc(caption)+'</caption>'+
    '<thead><tr><th scope="col">操作</th><th scope="col">判定</th><th scope="col">授权依据</th></tr></thead><tbody>'+rows+'</tbody></table>';
}

function accessPreviewContent(roleId,scenario){
  const policy=globalThis.FlowAccessPolicy,role=policy.roles.find(item=>item.id===roleId);
  const results=policy.actions.map(action=>({action,decision:policy.decisionForPreview(roleId,action.id,scenario)}));
  const allowed=results.filter(row=>row.decision.allowed),denied=results.filter(row=>!row.decision.allowed);
  const summary=role.label+'在此情境下获准 '+allowed.length+' 项操作，共 '+results.length+' 项。';
  const table=allowed.length?accessPreviewTable(allowed,'已授权操作'):'<p class="access-empty">该身份在此情境下没有获准的操作。</p>';
  const extra=denied.length?'<details class="access-denied" '+(!allowed.length?'open':'')+'><summary>查看未授权操作（'+denied.length+'）</summary>'+
    accessPreviewTable(denied,'未授权操作及原因')+'</details>':'';
  return {summary,html:'<div class="access-role-context"><h4>'+esc(role.label)+'</h4><p>'+esc(role.description)+'</p><p>'+esc(accessPreviewExamples[role.id]||'')+
    '</p></div>'+table+extra};
}

function renderAccessPreview(){
  const policy=globalThis.FlowAccessPolicy;
  const roleId='engineer',scenario='assigned',initial=accessPreviewContent(roleId,scenario);
  return '<section class="access-preview" data-access-preview aria-labelledby="access-preview-title">'+
    '<header class="access-design-head"><div><h3 id="access-preview-title">授权方案</h3><p>角色设计预览 · 线上授权由服务端配置决定</p></div>'+
    '<a href="access-design.md" download="工作台权限设计.md">下载方案</a></header>'+
    '<details class="access-flow"><summary>如何授权和收回</summary><ol><li>接入公司登录后，空间管理员从公司目录选择成员或用户组。</li>'+
    '<li>选择角色和业务范围。研发还需由产品在需求中指派；Hive 绑定可写数据集。</li>'+
    '<li>预览哪些操作获准，设置有效期，再确认授权。收入明细、导出等敏感动作单独审批。</li></ol>'+
    '<p>移出用户组、授权到期或手动撤销后，按剩余有效授权重新计算。</p></details>'+
    '<div class="access-selectors"><label>模拟身份<select data-access-role>'+policy.roles.map(role=>accessPreviewOption(role.id,role.label,role.id===roleId)).join('')+'</select></label>'+
    '<label>业务情境<select data-access-scenario>'+accessScenarioOptions(roleId,scenario)+'</select></label></div>'+
    '<p class="access-count" role="status" aria-live="polite" aria-atomic="true">'+esc(initial.summary)+'</p>'+
    '<div class="access-outcome">'+initial.html+'</div></section>';
}

document.addEventListener('change',event=>{
  if(!event.target.matches?.('[data-access-role],[data-access-scenario]'))return;
  const host=event.target.closest('[data-access-preview]');
  if(!host)return;
  const roleSelect=host.querySelector('[data-access-role]'),scopeSelect=host.querySelector('[data-access-scenario]');
  const roleId=roleSelect.value,scenario=scopeSelect.value;
  if(event.target===roleSelect)scopeSelect.innerHTML=accessScenarioOptions(roleId,scenario);
  const next=accessPreviewContent(roleId,scenario);
  host.querySelector('.access-count').textContent=next.summary;
  host.querySelector('.access-outcome').innerHTML=next.html;
});
