import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {workspaceApi} from '../server/api.mjs';
import {openDatabase} from '../server/sqlite.mjs';
import {demoApi} from '../server/demo.mjs';

const read = name => readFileSync(new URL('../dist/' + name, import.meta.url), 'utf8');
const roles = ['engineer','product','executive','admin','super','hive','agent'];
const scopes = ['assigned','unassigned','otherLine','otherCompany'];

async function openPreview(path, t) {
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  const location=new URL(path,'http://local'), elements=new Map(), handlers=new Map();
  const requests=[], writes=[];
  const noop=()=>{};
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML:'', textContent:'', value:'', dataset:{}, classList:{add:noop,remove:noop,toggle:noop,contains:()=>false},
      querySelector:element, querySelectorAll:()=>[], addEventListener:noop, setAttribute:noop, focus:noop,
    });
    return elements.get(selector);
  }
  const document={
    body:element('body'), querySelector:element, querySelectorAll:()=>[], getElementById:id=>element('#'+id),
    addEventListener(type,fn) {
      if (!handlers.has(type)) handlers.set(type,[]);
      handlers.get(type).push(fn);
    },
  };
  const ctx=vm.createContext({
    document, window:{location,addEventListener:noop,matchMedia:()=>({matches:false,addEventListener:noop})},
    localStorage:{getItem:()=>null,setItem:(key,value)=>writes.push([key,value])},
    fetch:async (path,opts={})=>{
      const url=new URL(path,location), method=opts.method||'GET';
      requests.push([method,url.pathname]);
      if (url.pathname==='/workspace.md') return new Response(read('workspace.md'));
      if (url.pathname==='/api/demo/hive') return demoApi(url,method);
      return workspaceApi(new Request(url,opts),db,read('workspace.md'));
    },
    URL, URLSearchParams, Intl, crypto, setTimeout:noop,clearTimeout:noop,
  });
  for (const [,name] of read('index.html').matchAll(/<script defer src="([^"]+)"/g)) {
    vm.runInContext(read(name),ctx,{filename:name});
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(element('#db-message').textContent,'');
  const evalInPage=source=>vm.runInContext(source,ctx);
  const form=element('#company-settings');
  form.id='company-settings';
  const preview=element('[data-access-preview]');
  async function results(role,scenario) {
    let changed;
    for (const [selector,value] of [['[data-access-role]',role],['[data-access-scenario]',scenario]]) {
      const target=element(selector);
      target.value=value;
      target.form=form;
      target.closest=s=>s==='[data-access-preview]'?preview:null;
      target.matches=s=>s.split(',').includes(selector);
      for (const type of ['input','change']) {
        for (const fn of handlers.get(type)||[]) await fn({target});
      }
      changed=element('.access-outcome').innerHTML;
    }
    const allow=new Set();
    for (const m of changed.matchAll(/<tr><th scope="row"><small>[^<]*<\/small>([^<]+)<\/th><td><span class="access-result access-(allow|deny)">/g)) {
      if(m[2]==='allow')allow.add(m[1]);
    }
    assert.match(element('.access-count').textContent,new RegExp('获准 '+allow.size+' 项'));
    return allow;
  }
  return {element, requests, writes, results, eval:evalInPage};
}

for (const [label,query] of [['self-hosted',''],['public demo','?demo=hive']]) {
  test(label+' opens the permission design explicitly, without exposing save controls',async t=>{
    const page=await openPreview('/'+query+'#company/access',t);
    assert.equal(page.eval('view.nav'),'公司与 Agent');
    assert.equal(page.eval('settingsSection'),'access');
    assert.equal(page.element('#company-space').hidden,false);
    const html=page.element('#company-space').innerHTML;
    assert.match(html, /data-settings-section="access"[^>]*aria-pressed="true"/);
    assert.match(html, /设计预览/);
    assert.match(html, /<footer class="settings-actions" hidden>/);
    const fragment=page.eval('renderAccessPreview()');
    assert.ok(html.includes(fragment),'the settings page must contain the full permission preview');
    assert.ok(!/<(?:button|input)\b|<select\b[^>]*\bname=/.test(fragment),'the preview must not add submit buttons or named fields to company settings');
    for(const [field,expected] of [['role',roles],['scenario',scopes]]){
      const choices=fragment.match(new RegExp('<select data-access-'+field+'>([\\s\\S]*?)</select>'))[1];
      assert.deepEqual([...choices.matchAll(/<option value="([^"]+)"/g)].map(m=>m[1]).sort(),expected.toSorted());
    }
    if(query)assert.ok(page.requests.some(([,url])=>url==='/api/demo/hive'));
    else assert.ok(page.requests.some(([,url])=>url==='/api/workspace'));
  });
}

test('switching roles and scopes recomputes actual permissions locally and preserves the workspace and settings',async t=>{
  const page=await openPreview('/?demo=hive#company/access',t);
  const initial=page.eval('JSON.stringify([workspaceState,companyProfile,companies])');
  const initialRequests=page.requests.length;
  const distinct=new Set(), permissions=new Map();
  for(const role of roles){
    for(const scope of scopes)permissions.set(role+'/'+scope,await page.results(role,scope));
    distinct.add([...permissions.get(role+'/assigned')].sort().join('|'));
    assert.equal(permissions.get(role+'/otherCompany').size,0,role+' in another company');
  }
  assert.equal(distinct.size,roles.length,'all six identities have distinct allowed actions');
  const can=(role,scope,action)=>permissions.get(role+'/'+scope).has(action);
  assert.ok(can('engineer','assigned','维护技术方案、排期与进展'));
  assert.ok(!can('engineer','unassigned','维护技术方案、排期与进展'));
  assert.ok(can('product','assigned','调整实验分组与 SID'));
  assert.ok(!can('product','otherLine','调整实验分组与 SID'));
  assert.ok(can('executive','assigned','查看业务线收入汇总'));
  assert.ok(!can('executive','assigned','查看收入明细'));
  assert.deepEqual(page.writes,[]);
  assert.equal(page.requests.length,initialRequests);
  assert.equal(page.eval('JSON.stringify([workspaceState,companyProfile,companies])'),initial);
  assert.notEqual(page.element('#company-settings').dataset.dirty,'true');
});

test('update deep links and the version badge load only for company super admins',async t=>{
  const page=await openPreview('/#company/updates',t);
  page.eval("workspaceState.access={manageMembers:true,managementRole:FlowTeam.adminRole};renderCompanyPage(true)");
  assert.equal(page.eval('settingsSection'),'rules');
  assert.doesNotMatch(page.element('#company-space').innerHTML,/data-settings-section="updates"|id="settings-updates"/);
  assert.ok(!page.requests.some(([,url])=>url==='/api/deployment'));
  page.eval("workspaceState.access.managementRole=FlowTeam.superRole;renderCompanyPage(true)");
  assert.equal(page.eval('settingsSection'),'updates');
  assert.match(page.element('#company-space').innerHTML,/data-settings-section="updates"/);
  assert.ok(page.requests.some(([,url])=>url==='/api/deployment'));
});
