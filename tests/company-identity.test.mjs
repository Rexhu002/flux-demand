import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveCompanyActor} from '../server/identity.mjs';

const request = new Request('https://workbench.example/?company=b', {headers: {'X-Role':'admin','X-User':'boss'}});
const identity = {issuer:'https://sso.a.example', subject:'employee-123'};
const membership = {principalId:'u-1', companyId:'a', status:'active'};
const grant = {principalId:'u-1', companyId:'a', role:'engineer', scope:{kind:'workstream', id:'feed'}};
function adapters() {
  return {
    authenticate: async () => identity,
    findPrincipal: async key => key.issuer === identity.issuer && key.subject === identity.subject
      ? {id:'u-1', kind:'user', status:'active'} : null,
    loadMembership: async () => ({membership, grants:[grant,{...grant,companyId:'b'},{...grant,principalId:'u-2'}]}),
  };
}

test('uses the verified issuer and subject and returns only current company grants', async () => {
  const a = adapters();
  const actor = await resolveCompanyActor(request,'a',a);
  assert.deepEqual(actor,{principal:{id:'u-1',kind:'user'},membership,grants:[grant]});
  await assert.rejects(resolveCompanyActor(request,'b',a),{status:403});
  await assert.rejects(resolveCompanyActor(request,'a',{...a,authenticate:async()=>({...identity,issuer:'https://sso.b.example'})}),{status:403});
});

test('missing session, disabled identity and revoked or expired membership fail closed', async () => {
  const a = adapters();
  await assert.rejects(resolveCompanyActor(request,'a',{...a,authenticate:async()=>null}),{status:401});
  await assert.rejects(resolveCompanyActor(request,'a',{...a,findPrincipal:async()=>({id:'u-1',kind:'user',status:'disabled'})}),{status:403});
  let active = membership;
  const reader = {...a,loadMembership:async()=>({membership:active,grants:[grant]})};
  assert.equal((await resolveCompanyActor(request,'a',reader)).grants.length,1);
  for(const change of [{status:'inactive'},{revokedAt:'2020-01-01T00:00:00Z'},{expiresAt:'2020-01-01T00:00:00Z'},{expiresAt:'invalid'}]) {
    active = {...membership,...change};
    await assert.rejects(resolveCompanyActor(request,'a',reader),{status:403});
  }
});
