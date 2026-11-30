import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/access-policy.js';

const {authorize,decisionForPreview,actions,roles}=globalThis.FlowAccessPolicy;
const principal={id:'usr-1',kind:'user'};
const membership={principalId:principal.id,companyId:'acme',status:'active'};
const scope={kind:'workstream',id:'feed'};
const scoped=(role,attributes={})=>({principalId:principal.id,companyId:'acme',scope,role,...attributes});
const exception=(permission,overrides={})=>({principalId:principal.id,companyId:'acme',permission,scope,...overrides});
const demand={kind:'demand',companyId:'acme',workstreamId:'feed',assignedIds:[principal.id]};
const requested={principal,membership,grants:[scoped('engineer')],action:'demand.read',resource:demand,now:1_800_000_000_000};

test('unknown operations and untrusted, inactive or foreign memberships default to denied',()=>{
  assert.equal(authorize(requested).allowed,true);
  for(const changed of [
    {principal:null},{principal:{id:'other',kind:'user'}},{membership:null},
    {membership:{...membership,status:'invited'}},{membership:{...membership,status:'suspended'}},
    {resource:{...demand,companyId:'beta'}},{resource:{...demand,kind:'report'}},
    {grants:[scoped('engineer',{companyId:'beta'})]},{action:'constructor'},{now:undefined},
    {grants:[scoped('unknown')]},{grants:[]},{grants:[scoped('engineer',{scope:null})]},
  ])assert.equal(authorize({...requested,...changed}).allowed,false);
});

test('each grant must satisfy role, resource scope, subject, assignment and validity simultaneously',()=>{
  const grants=[scoped('engineer'),scoped('product',{scope:{kind:'workstream',id:'search'}})];
  const check=(action,resource)=>authorize({...requested,grants,action,resource}).allowed;
  assert.equal(check('delivery.progress.update',demand),true);
  assert.equal(check('delivery.progress.update',{...demand,assignedIds:['another']}),false);
  assert.equal(check('demand.manage',demand),false);
  assert.equal(check('demand.manage',{...demand,workstreamId:'search'}),true);
  assert.equal(check('demand.read',{...demand,workstreamId:undefined}),false);
  for(const attributes of [{principalId:'someone-else'},{expiresAt:new Date(requested.now).toISOString()},
    {revokedAt:'2026-01-01T00:00:00Z'},{expiresAt:'invalid'}]){
    assert.equal(authorize({...requested,grants:[scoped('engineer',attributes)]}).allowed,false);
  }
});

test('business readers, space administrators, private reminders and report publication have separate boundaries',()=>{
  const report={kind:'report',companyId:'acme',workstreamId:'feed',status:'draft'};
  const can=(grants,action,resource)=>authorize({...requested,grants,action,resource}).allowed;
  const boss=[scoped('executive')],admin=[scoped('admin',{scope:{kind:'company'}})];
  assert.equal(can(boss,'report.published.read',report),false);
  assert.equal(can(boss,'report.published.read',{...report,status:'published'}),true);
  assert.equal(can(boss,'report.publish',report),false);
  assert.equal(can(boss,'revenue.summary.read',{...demand,kind:'revenueSummary'}),true);
  assert.equal(can(boss,'revenue.detail.read',{...demand,kind:'revenueDetail'}),false);
  assert.equal(can(admin,'members.manage',{kind:'space',companyId:'acme'}),true);
  assert.equal(can(admin,'revenue.detail.read',{...demand,kind:'revenueDetail'}),false);
  const reminder={kind:'reminder',companyId:'acme',ownerId:principal.id};
  assert.equal(can(boss,'assistant.own.manage',reminder),true);
  assert.equal(can(boss,'assistant.own.manage',{...reminder,ownerId:'other'}),false);
});

test('sending to company AI and exporting require explicit permission and every source to be readable',()=>{
  const resource={kind:'delivery',companyId:'acme',workstreamId:'feed'};
  const source={action:'demand.read',resource:demand};
  for(const action of ['ai.company.send','data.export']){
    const grants=[scoped('engineer'),exception(action)];
    const evaluate=(inputs,override={})=>authorize({...requested,grants,action,resource,inputs,...override}).allowed;
    assert.equal(evaluate([source]),true);
    assert.equal(evaluate([source],{grants:[scoped('engineer')]}),false);
    assert.equal(evaluate([source],{grants:[exception(action)]}),false);
    assert.equal(evaluate([]),false);
    assert.equal(evaluate([source,{action:'demand.manage',resource:demand}]),false);
    for(const changed of [{assignedIds:[]},{companyId:'elsewhere'},{workstreamId:'elsewhere'}]){
      assert.equal(evaluate([source,{...source,resource:{...demand,...changed}}]),false);
    }
  }
  const backup={...requested,action:'backup.export',resource:{companyId:'acme',kind:'space'}};
  assert.equal(authorize({...backup,grants:[exception(backup.action)]}).allowed,false);
  assert.equal(authorize({...backup,grants:[exception(backup.action,{scope:{kind:'company'}})]}).allowed,true);
  assert.equal(authorize({...backup,grants:[scoped('admin',{scope:{kind:'company'}})]}).allowed,false);
});

test('Hive writes to the granted dataset and Agent reads only within both the service and represented member grants',()=>{
  const service={id:'svc-1',kind:'service'};
  const member={...membership,principalId:service.id};
  const serviceGrant=(role,scope)=>({role,scope,principalId:service.id,companyId:'acme'});
  const hive={...requested,principal:service,membership:member,action:'hive.partition.write',
    resource:{companyId:'acme',kind:'dataset',datasetId:'impressions'},
    grants:[serviceGrant('hive',{kind:'dataset',id:'impressions'})]};
  assert.equal(authorize(hive).allowed,true);
  assert.equal(authorize({...hive,resource:{...hive.resource,datasetId:'revenue'}}).allowed,false);
  assert.equal(authorize({...hive,grants:[serviceGrant('hive',{kind:'company'})]}).allowed,false);
  const agent={...requested,principal:service,membership:member,grants:[serviceGrant('agent',scope)],delegation:requested};
  assert.equal(authorize(agent).allowed,true);
  assert.equal(authorize({...agent,resource:{...demand,assignedIds:[]}}).allowed,false);
  assert.equal(authorize({...agent,delegation:null}).allowed,false);
  assert.equal(authorize({...agent,delegation:{...requested,principal:service}}).allowed,false);
  assert.equal(authorize({...agent,resource:{...demand,kind:'experiment'},action:'experiment.cost.read',delegation:{...requested,grants:[scoped('product')]}}).allowed,false);
  assert.equal(authorize({...agent,grants:[serviceGrant('product',scope)]}).allowed,false);
});

test('the mock role preview shares the decision function with the service contract',()=>{
  for(const role of roles)for(const action of actions)assert.equal(decisionForPreview(role.id,action.id,'otherCompany').allowed,false);
  assert.equal(decisionForPreview('hive','hive.partition.write','assigned').allowed,true);
  assert.equal(decisionForPreview('hive','hive.partition.write','unassigned').allowed,false);
  assert.equal(decisionForPreview('agent','demand.read','assigned').allowed,true);
  assert.equal(decisionForPreview('agent','demand.read','unassigned').allowed,false);
  assert.equal(decisionForPreview('engineer','delivery.progress.update','assigned').allowed,true);
  assert.equal(decisionForPreview('engineer','delivery.progress.update','unassigned').allowed,false);
  assert.equal(decisionForPreview('executive','revenue.summary.read','otherLine').allowed,false);
});

test('an engineer can receive absolute spend only for the one named experiment they can already read',()=>{
  const resource={...demand,kind:'experiment',id:'exp-42'}, action='experiment.cost.read';
  const amountGrant=exception(action,{scope:{kind:'experiment',id:'exp-42'}});
  const check=(grants,subject=resource)=>authorize({...requested,grants,action,resource:subject}).allowed;
  assert.equal(check([scoped('engineer'),amountGrant]),true);
  assert.equal(check([scoped('engineer'),amountGrant],{...resource,id:'exp-43'}),false);
  assert.equal(check([scoped('engineer'),amountGrant],{...resource,assignedIds:[]}),false);
  assert.equal(check([amountGrant]),false);
  for (const broad of [scope,{kind:'company'},{kind:'experiment',id:''}]) {
    assert.equal(check([scoped('engineer'),exception(action,{scope:broad})]),false);
  }
  assert.equal(check([scoped('engineer'),{...amountGrant,companyId:'different'}]),false);
  assert.equal(check([scoped('product')]),true);
  assert.equal(check([scoped('product',{scope:{kind:'company'}})],{...resource,workstreamId:null}),false);
});
