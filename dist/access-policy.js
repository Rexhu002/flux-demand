'use strict';

// The server supplies verified identities, current grants and resource attributes.
// The settings preview calls the same evaluator with synthetic data.
(() => {
  const actions = [
    action('demand.read', '查看需求与 PRD', '需求与实验', 'demand', true),
    action('demand.manage', '编辑需求与业务优先级', '需求与实验', 'demand'),
    action('delivery.progress.update', '维护技术方案、排期与进展', '需求与实验', 'demand'),
    action('experiment.relative.read', '查看分组、SID 与指标相对变化', '需求与实验', 'experiment', true),
    action('experiment.cost.read', '查看实验绝对消耗', '需求与实验', 'experiment', true),
    action('experiment.groups.manage', '调整实验分组与 SID', '需求与实验', 'experiment'),
    action('experiment.conclude', '记录实验结论与回收决策', '需求与实验', 'experiment'),
    action('revenue.summary.read', '查看业务线收入汇总', '经营与报告', 'revenueSummary', true),
    action('revenue.detail.read', '查看收入明细', '经营与报告', 'revenueDetail', true),
    action('report.published.read', '查看已发布的工作报告', '经营与报告', 'report', true),
    action('report.draft.manage', '编写工作报告', '经营与报告', 'report'),
    action('report.publish', '发布工作报告', '经营与报告', 'report'),
    action('assistant.own.manage', '处理自己的提醒', '个人与空间', 'reminder'),
    action('members.manage', '管理成员与授权', '个人与空间', 'space'),
    action('connections.manage', '管理接入配置', '个人与空间', 'space'),
    action('data.export', '批量导出已授权数据', '数据流转', 'delivery'),
    action('ai.company.send', '向公司 AI 发送已授权数据', '数据流转', 'delivery'),
    action('backup.export', '导出公司空间备份', '数据流转', 'space'),
    action('hive.partition.write', '写入已授权数据集的分区', '数据流转', 'dataset'),
  ];
  function action(id, label, group, resourceKind, readable = false) {
    return Object.freeze({id, label, group, resourceKind, readable});
  }
  const roles = [
    role('product', '产品经理', 'user', '管理负责业务线的需求、实验与报告。', [
      'demand.read', 'demand.manage', 'delivery.progress.update', 'experiment.relative.read', 'experiment.cost.read',
      'experiment.groups.manage', 'experiment.conclude', 'report.draft.manage', 'report.publish', 'report.published.read',
    ]),
    role('engineer', '研发协作', 'user', '查看指派给自己的需求、分组与相对表现，维护研发进展。', [
      'demand.read', 'delivery.progress.update', 'experiment.relative.read',
    ]),
    role('executive', '业务负责人', 'user', '查看授权业务线的收入汇总、趋势和已发布报告。', [
      'revenue.summary.read', 'report.published.read',
    ]),
    role('admin', '管理员', 'user', '管理本公司业务、成员授权与接入配置。', actions.filter(a=>!['assistant.own.manage','hive.partition.write'].includes(a.id)).map(a=>a.id)),
    role('super', '超级管理员', 'user', '管理本公司业务、成员授权和工作助理。', actions.filter(a=>a.id!=='hive.partition.write').map(a=>a.id)),
    role('hive', 'Hive 服务账号', 'service', '写入指定数据集的分区。', ['hive.partition.write']),
    role('agent', 'Agent 服务账号', 'service', '代表已登录成员读取其可查看的需求、实验相对表现与已发布报告。', [
      'demand.read', 'experiment.relative.read', 'report.published.read',
    ]),
  ];
  function role(id, label, kind, description, permissions) {
    return Object.freeze({id, label, kind, description, permissions:Object.freeze(permissions)});
  }
  const rolesById = new Map(roles.map(item => [item.id, item]));
  const actionsById = new Map(actions.map(item => [item.id, item]));
  const sensitive = new Set(['experiment.cost.read', 'revenue.detail.read', 'data.export', 'backup.export', 'ai.company.send']);
  const outgoing = new Set(['data.export', 'ai.company.send']);
  const result = (allowed, reason) => ({allowed, reason});
  const validId = value => typeof value === 'string' && value.trim().length > 0;

  function activeGrant(grant, principal, resource, now) {
    if (!grant || grant.principalId !== principal.id || grant.companyId !== resource.companyId || grant.revokedAt != null) return false;
    if (grant.expiresAt == null) return true;
    const expiry = typeof grant.expiresAt === 'string' && Date.parse(grant.expiresAt);
    return Number.isFinite(expiry) && now < expiry;
  }

  function scopeMatches(scope, resource, roleId) {
    if (!scope) return false;
    if (roleId === 'hive') return scope.kind === 'dataset' && validId(scope.id) && resource.datasetId === scope.id;
    if (scope.kind === 'company') return true;
    if (scope.kind !== 'workstream' || !validId(scope.id) || ['admin','super'].includes(roleId)) return false;
    // A personal reminder may have no linked business object.
    if (resource.kind === 'reminder' && resource.workstreamId == null) return true;
    return resource.workstreamId === scope.id;
  }

  function grantAllows(grant, principal, actionId, resource) {
    if (grant.permission === 'experiment.cost.read') {
      return grant.role === undefined && principal.kind === 'user' && actionId === grant.permission &&
        grant.scope?.kind === 'experiment' && validId(grant.scope.id) && resource.id === grant.scope.id;
    }
    if (!scopeMatches(grant.scope, resource, grant.role)) return false;
    if (grant.permission !== undefined) {
      if (grant.role !== undefined || principal.kind !== 'user' || !sensitive.has(actionId) || grant.permission !== actionId) return false;
      return actionId !== 'backup.export' || grant.scope.kind === 'company';
    }
    const role = rolesById.get(grant.role);
    if (!role || role.kind !== principal.kind || !role.permissions.includes(actionId)) return false;
    if (role.id === 'engineer' && resource.kind !== 'reminder') {
      return Array.isArray(resource.assignedIds) && resource.assignedIds.includes(principal.id);
    }
    return true;
  }

  function authorize(context = {}) {
    if (!context || typeof context !== 'object') return result(false, '需要有效的授权上下文。');
    const {principal, membership, grants, resource, delegation, inputs} = context;
    const operation = actionsById.get(context.action);
    const now = context.now;
    if (!operation || !Number.isFinite(now)) return result(false, '操作或评估时间无效。');
    if (!principal || !validId(principal.id) || !['user', 'service'].includes(principal.kind)) return result(false, '需要可信的成员或服务身份。');
    if (!resource || !validId(resource.companyId) || resource.kind !== operation.resourceKind) return result(false, '操作与资源类型不匹配。');
    if (membership?.status !== 'active' || membership.principalId !== principal.id || membership.companyId !== resource.companyId) {
      return result(false, '需要目标公司空间的有效成员身份。');
    }
    if (!['space', 'dataset', 'reminder'].includes(resource.kind) && !validId(resource.workstreamId)) {
      return result(false, '此业务资源需要明确的业务线。');
    }
    if (resource.kind === 'report') {
      const requiredStatus = operation.id === 'report.published.read' ? 'published' : 'draft';
      if (resource.status !== requiredStatus) return result(false, requiredStatus === 'published' ? '只可查看已发布报告。' : '此操作需要报告草稿。');
    }
    if (resource.kind === 'reminder' && principal.id !== resource.ownerId) return result(false, '只可处理归属于自己的提醒。');
    const matchingGrant = Array.isArray(grants) && grants.some(grant =>
      activeGrant(grant, principal, resource, now) && grantAllows(grant, principal, operation.id, resource));
    if (!matchingGrant) {
      if (operation.id === 'experiment.cost.read') return result(false, '需要业务线产品权限，或此实验绝对消耗的单独授权。');
      return result(false, sensitive.has(operation.id) ? '此操作需要在对应范围内单独授权。' : '角色、指派关系或数据范围未覆盖此操作。');
    }
    if (operation.id === 'experiment.cost.read' &&
      !authorize({principal, membership, grants, resource, action:'experiment.relative.read', now}).allowed) {
      return result(false, '需要先获得此实验的基础读取权限。');
    }
    if (principal.kind === 'service' && operation.readable) {
      if (delegation?.principal?.kind !== 'user') return result(false, 'Agent 读取数据需要有效的被代理成员。');
      const userDecision = authorize({principal:delegation.principal, membership:delegation.membership, grants:delegation.grants,
        resource, action:operation.id, now});
      return userDecision.allowed ? result(true, '服务账号与被代理成员均可读取此项。') : result(false, '被代理成员无权读取此项。');
    }
    if (outgoing.has(operation.id)) {
      // Resolve input provenance on the server; every field/source must pass as a readable projection.
      if (!Array.isArray(inputs) || !inputs.length) return result(false, '需要提供实际包含的数据来源。');
      for (const input of inputs) {
        const source = input?.resource;
        if (!actionsById.get(input?.action)?.readable || source?.companyId !== resource.companyId ||
          !validId(resource.workstreamId) || source.workstreamId !== resource.workstreamId) return result(false, '所含数据必须来自该公司及业务线。');
        if (!authorize({principal, membership, grants, action:input.action, resource:source, now}).allowed) {
          return result(false, '所含数据中有未经授权的内容。');
        }
      }
    }
    return result(true, '当前授权覆盖此操作与数据范围。');
  }

  function decisionForPreview(roleId, actionId, scenario = 'assigned') {
    const role = rolesById.get(roleId), operation = actionsById.get(actionId);
    if (!role || !operation || !['assigned', 'unassigned', 'otherLine', 'otherCompany'].includes(scenario)) return result(false, '未知的授权场景。');
    const companyId = 'demo', principal = {id:'preview-'+role.id, kind:role.kind};
    const membership = {companyId, principalId:principal.id, status:'active'};
    const scope = ['admin','super'].includes(roleId) ? {kind:'company'} : roleId === 'hive' ? {kind:'dataset',id:'feed.daily'} : {kind:'workstream',id:'feed'};
    const grants = [{companyId, principalId:principal.id, role:roleId, scope}];
    const user = {id:'preview-developer',kind:'user'};
    const resource = {companyId:scenario === 'otherCompany' ? 'another-company' : companyId, kind:operation.resourceKind,
      workstreamId:scenario === 'otherLine' ? 'search' : 'feed', datasetId:scenario === 'otherLine' ? 'search.daily' : scenario === 'unassigned' ? 'feed.other' : 'feed.daily',
      assignedIds:scenario === 'unassigned' ? [] : [principal.id,user.id], ownerId:principal.id, status:actionId === 'report.published.read' ? 'published' : 'draft'};
    const delegation = {principal:user,membership:{companyId,principalId:user.id,status:'active'},
      grants:[{companyId,principalId:user.id,role:'engineer',scope:{kind:'workstream',id:'feed'}}]};
    const decision = authorize({principal, membership, grants, action:actionId, resource, delegation, now:0});
    if (!decision.allowed || roleId === 'agent') return decision;
    if (roleId === 'hive') return result(true, '该分区属于授权数据集。');
    if (resource.kind === 'reminder') return result(true, '这是该成员自己的提醒。');
    if (roleId === 'engineer') return result(true, '需求属于授权业务线，且已指派给此研发。');
    if (['admin','super'].includes(roleId)) return result(true, '空间管理授权覆盖当前公司。');
    return result(true, '角色模板允许在授权业务线执行此操作。');
  }
  globalThis.FlowAccessPolicy = Object.freeze({roles:Object.freeze(roles), actions:Object.freeze(actions), authorize, decisionForPreview});
})();
