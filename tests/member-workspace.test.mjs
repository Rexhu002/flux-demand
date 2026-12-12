import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source=name=>readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8');
const company='company-b';
const snapshot=()=>({
  revision:3,access:{restricted:true,companyId:company,companies:[{id:company,name:'广告团队'},{id:'other',name:'技术团队'}],canEditDelivery:true},
  records:{demands:[{id:1,title:'导航页',state:'开发中',prdUrl:'https://example.test/doc',canEditDelivery:true},
    {id:2,title:'<其他需求>',state:'待排期',prdUrl:'javascript:alert(1)',canEditDelivery:false}],revenue:[
    {date:'2026-11-27',revenue:70.25},{date:'2026-11-27',revenue:29.75}]}
});

function memberPage(state,request,hash=''){
  const status={},refresh={},select={},app={},loading={},submit={};
  const form={elements:{planStart:{value:'2026-11-24'},planEnd:{value:'2026-11-26'}},closest:()=>({dataset:{memberDemand:'1'}}),querySelector:()=>submit};
  const host={querySelector:key=>({'#member-status':status,'[data-member-refresh]':refresh,'.member-switch select':select})[key],
    querySelectorAll:key=>key==='form'&&state.access.canEditDelivery?[form]:[],setAttribute(){}};
  let switched;
  const ctx=vm.createContext({Intl,URL,icon:()=>'',states:['实验中','开发中','待排期'],stateColors:[],pill:s=>s,window:{location:{hash}},document:{getElementById:key=>({'member-workspace':host,app,'db-loading':loading})[key]},
    pairDates:(a,b)=>a+' 至 '+b,safeHttpUrl:value=>value?.startsWith('https://')?value:'',
    esc:value=>String(value??'').replace(/</g,'&lt;').replace(/>/g,'&gt;'),workspaceState:state,workspaceRequest:request,
    goCompany:id=>{switched=id;}});
  vm.runInContext(source('member'),ctx);
  ctx.renderMemberWorkspace(state);
  return {ctx,status,refresh,select,app,loading,host,form,switched:()=>switched};
}

test('member view renders only projected rows and offers scheduling on individually authorized demands',()=>{
  const page=memberPage(snapshot());
  assert.match(page.host.innerHTML,/广告团队/);
  assert.match(page.host.innerHTML,/￥100\.00|¥100\.00/);
  assert.match(page.host.innerHTML,/&lt;其他需求&gt;/);
  assert.doesNotMatch(page.host.innerHTML,/javascript:|data-nav|data-edit-demand/);
  assert.equal((page.host.innerHTML.match(/<form>/g)||[]).length,1);
  assert.equal(page.app.hidden,true);
  assert.equal(page.loading.hidden,true);
  page.select.value='other';page.select.onchange();
  assert.equal(page.switched(),'other');
});

test('member schedule submits only allowed fields at the supplied revision and re-reads the workspace',async()=>{
  const state=snapshot(),calls=[];
  const page=memberPage(state,async(method,body)=>{
    calls.push({method,body});
    return method==='POST'?{}:{...state,revision:4};
  });
  await page.form.onsubmit({preventDefault(){}});
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[{method:'POST',body:{revision:3,deliveryUpdate:{id:1,planStart:'2026-11-24',planEnd:'2026-11-26'}}},{}]);
  assert.equal(page.ctx.workspaceState.revision,4);
  assert.match(page.host.innerHTML,/排期已保存/);
});

test('conflicts keep the form editable and refreshing shows authoritative empty state',async()=>{
  const state=snapshot();
  const page=memberPage(state,async method=>{
    if(method==='POST')throw Error('数据已更新，请刷新后重试');
    return {...state,access:{...state.access,canEditDelivery:false},records:{demands:[],revenue:[]}};
  });
  await page.form.onsubmit({preventDefault(){}});
  assert.match(page.status.textContent,/未保存.*刷新/);
  await page.refresh.onclick();
  assert.match(page.host.innerHTML,/暂无可查看的记录/);
  assert.doesNotMatch(page.host.innerHTML,/<form>|<option value="create"/);
});

test('a restricted directory selects the first permitted company without inventing a default membership',async()=>{
  const history=[],state=snapshot(),markdown='已授权模板';
  const ctx=vm.createContext({URL,URLSearchParams,demoMode:false,companyProfile:{company:'模板',markdown},parseCompanyProfile:v=>({markdown:v}),
    window:{location:{search:'',href:'https://example.test/#reports',hash:'#reports'}},history:{replaceState:(...a)=>history.push(...a)},
    document:{addEventListener(){}},fetch:async()=>({ok:true,json:async()=>({restricted:true,companies:state.access.companies.map(c=>({...c,markdown}))})})});
  ctx.window.addEventListener=()=>{};
  vm.runInContext(source('companies'),ctx);
  await ctx.readCompanyDirectory();
  assert.equal(vm.runInContext('companyId',ctx),company);
  assert.equal(vm.runInContext("companies.some(c=>c.id==='default')",ctx),false);
  assert.equal(history.at(-1),'/?company=company-b');
});

test('ordinary member view shows project milestones and a read-only empty state',()=>{
  const state=snapshot();state.access={...state.access,assignedProgress:true,canEditDelivery:false};
  state.records={demands:[{id:5,title:'新推荐位',state:'实验中',planStart:'2026-11-10',segment:2,expStart:'2026-11-15',latestDay:'2026-11-18'}]};
  const html=memberPage(state).host.innerHTML;
  for(const text of ['需求空间','实验数据','我参与的项目','新推荐位','查看实验进度'])assert.ok(html.includes(text));
  assert.doesNotMatch(html,/<form>|查看 PRD|操作记录<\/button>|调整排期|广告收入/);
  for(const hash of ['#experiments','#experiments/5']){
    const experiment=memberPage(state,null,hash).host.innerHTML;
    for(const text of ['新推荐位','第 2 段实验','最近出数日','2026-11-18'])assert.ok(experiment.includes(text));
    assert.doesNotMatch(experiment,/<form>|调整排期|广告收入/);
  }
  assert.doesNotMatch(memberPage(state,null,'#experiments/ended').host.innerHTML,/新推荐位/);
  assert.match(memberPage(state,null,'#experiments/6').host.innerHTML,/当前没有可查看的关联实验/);
  assert.match(memberPage(state,null,'#demands/board').host.innerHTML,/boardcard/);
  assert.match(memberPage(state,null,'#demands/5').host.innerHTML,/返回需求池/);
  state.records.demands=[];assert.match(memberPage(state).host.innerHTML,/当前没有分配给你的项目/);
});

test('losing access clears every member workspace, including income scopes, dialogs and old in-flight reads',async()=>{
  for(const assignedProgress of [false,true]){
    const state=snapshot(),{promise,resolve}=Promise.withResolvers();
    Object.assign(state.access,{assignedProgress,viewer:{name:'已撤销姓名'},revenueScopes:['内部业务'],demandVersions:{1:1}});
    if(assignedProgress)state.records={demands:state.records.demands};
    let calls=0;
    const page=memberPage(state,async()=>{
      if(!calls++)return promise;
      throw Object.assign(Error('无权查看'),{status:403});
    });
    const original=page.ctx.document.getElementById;
    const dialog={open:true,innerHTML:'历史操作',close(){this.open=false;},replaceChildren(){this.innerHTML='';}};
    page.ctx.document.getElementById=id=>id==='detail'?dialog:original(id);
    const early=page.refresh.onclick();
    await page.refresh.onclick();
    resolve({...state,revision:4});
    await early;
    page.ctx.renderMemberWorkspace(state);
    assert.match(page.host.innerHTML,/访问权限已变更/);
    assert.doesNotMatch(page.host.innerHTML,/导航页|已撤销姓名|内部业务|100\.00|调整排期|广告团队/);
    assert.equal(dialog.open,false);
    assert.equal(dialog.innerHTML,'');
    assert.deepEqual(JSON.parse(JSON.stringify(page.ctx.workspaceState.records)),{demands:[]});
    assert.equal(page.ctx.workspaceState.access.demandVersions,undefined);
  }
});

test('a denied delivery submission or reload clears the screen while transient failures keep the draft',async()=>{
  for(const [status,method] of [[401,'POST'],[403,'GET'],[503,'POST']]){
    const state=snapshot();
    const page=memberPage(state,async(current='GET')=>{
      if(current===method)throw Object.assign(Error('请求失败'),{status});
      return {};
    });
    await page.form.onsubmit({preventDefault(){}});
    if(status===503){
      assert.match(page.host.innerHTML,/导航页/);
      assert.match(page.status.textContent,/排期未保存/);
      assert.equal(page.ctx.workspaceState,state);
    }else{
      assert.match(page.host.innerHTML,/访问权限已变更/);
      assert.doesNotMatch(page.host.innerHTML,/导航页|广告收入/);
    }
  }
});

test('member experiment and timeline requests cannot restore content after losing access',async()=>{
  const state=snapshot();
  state.access.assignedProgress=true;
  const page=memberPage(state),{promise,resolve}=Promise.withResolvers();
  const panel={isConnected:true,dataset:{memberTimeline:'1',memberMetrics:'1'},innerHTML:''};
  Object.assign(page.ctx,{URLSearchParams,fetch:async url=>url.includes('member-timeline')?promise:{ok:false,status:403}});
  const pending=page.ctx.loadMemberTimeline(panel,state);
  await page.ctx.loadMemberMetrics(panel,state);
  resolve({ok:true,json:async()=>({id:1,timeline:[]})});
  await pending;
  assert.match(page.host.innerHTML,/访问权限已变更/);
  assert.equal(panel.innerHTML,'');
});
