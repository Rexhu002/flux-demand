import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=['hive-fields','hive-board'].map(file=>readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8')).join('\n');
test('demo table wizard reads fields, registers selected dimensions and measures, and restores the company catalog',async()=>{
  const events={},storage=new Map(),schemaButton={disabled:false};
  const selects=[{dataset:{hiveColumn:'placement'},value:'dim'},{dataset:{hiveColumn:'spend'},value:'avg'}];
  const nodes=new Map(),node=k=>{if(!nodes.has(k))nodes.set(k,{});return nodes.get(k);};
  const form={id:'hive-board-form',isConnected:true,dataset:{},elements:{table:{value:'demo.ad_placement_daily'},dayColumn:{value:'dt'},dateFormat:{value:'iso'},datasetName:{value:'版位消耗'}},querySelector:node,querySelectorAll:()=>selects};
  const context=vm.createContext({demoMode:true,view:{nav:'数据管理'},boardSessions:new Map(),dataBoard:{dataset:'revenue'},companyId:'demo',crypto,dialog:{close(){}},toast(){},esc:String,
    selectBoardDataset:id=>{context.selected=id;},boardDatasets:{},boardDims:{},boardMeasures:{},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},document:{querySelector:()=>null,addEventListener:(k,cb)=>events[k]=cb}});
  vm.runInContext(source,context);schemaButton.form=form;
  await events.click({target:{closest:s=>s==='[data-hive-schema]'?schemaButton:null}});
  assert.equal(form.dataset.loaded,'demo.ad_placement_daily');
  assert.match(node('[data-hive-fields]').innerHTML,/impressions/);
  await events.submit({target:form,preventDefault(){}});
  assert.equal(context.selected,undefined);const id=Object.keys(context.boardDatasets)[0],spec=context.boardDatasets[id];assert.equal(spec.name,'版位消耗');assert.equal(spec.measures.length,1);
  assert.equal(spec.hive.metrics[0].agg,'avg');
  const result=context.hiveValues(spec,[{parts:[[20,2]]},{parts:[[60,3]]}]);
  assert.equal(result[spec.metric],16);
  delete context.boardDatasets[id];context.ensureHiveCatalog();assert.ok(context.boardDatasets[id]);
});

test('opening a saved board after a schema edit requires explicit metric and filter choices',()=>{
  const dataset='hive-12345678-1234-1234-1234-123456789abc';
  const query={dataset,dimensions:['date'],metrics:[dataset+'_m0'],filters:[dataset+'_d0'],criteria:{[dataset+'_d0']:['推荐流','详情页']},metricCalc:{[dataset+'_m0']:'share'}};
  const saved={id:'b1',name:'推荐流消耗',source:'workspace',query},original=JSON.stringify(saved);
  const fields={},error={},form={elements:fields,querySelector:()=>error};
  const c=vm.createContext({dataBoard:query,analysisDefaults:{},demoMode:false,esc:String,dhead:()=>'',toast(){},
    dialog:{close(){},querySelector:()=>form},openDialog:html=>{c.prompt=html;},databaseRecords:()=>[saved],
    boardDatasets:{},boardMeasures:{},boardDims:{date:'日期'},window:{addEventListener(){}},document:{addEventListener(){},getElementById(){}}});
  vm.runInContext(source,c);
  const def={id:dataset,name:'看板',table:'demo.boards',date:'dt',format:'iso',dimensions:['placement'],metrics:[{field:'spend',agg:'sum'}],labels:{placement:'流量版位',spend:'消耗'}};
  const revised={...def,dimensions:['scene'],metrics:[{field:'impressions',agg:'sum'}],labels:{scene:'新版位',impressions:'展现'}};
  const newDef=c.HiveFields.decorate(revised,revised,def);
  c.hiveRegister(c.HiveFields.portable(newDef));
  assert.equal(c.boardDatasets[dataset].hive.retiredLabels.m0,'消耗');
  vm.runInContext(readFileSync(new URL('../dist/board-explorer.js',import.meta.url),'utf8'),c);
  vm.runInContext('openSavedBoardQuery=(saved,query)=>{globalThis.executed=query;}',c);
  c.activateSavedBoard('b1');
  assert.match(c.prompt,/消耗（已移除）/);assert.match(c.prompt,/流量版位（已移除）/);assert.match(c.prompt,/推荐流\n详情页/);
  assert.equal(c.executed,undefined);assert.equal(JSON.stringify(saved),original);
  fields.field0={value:dataset+'_mf_impressions'};fields.field1={value:''};fields.values1={value:'推荐流\n详情页'};
  form.onsubmit({preventDefault(){}});
  assert.match(error.textContent,/逐项/);assert.equal(c.executed,undefined);
  fields.field1.value=dataset+'_df_scene';form.onsubmit({preventDefault(){}});
  assert.deepEqual([...c.executed.criteria[dataset+'_df_scene']],['推荐流','详情页']);
  assert.equal(c.executed.metricCalc[dataset+'_mf_impressions'],'share');assert.equal(JSON.stringify(saved),original);
  fields.field1.value='remove';form.onsubmit({preventDefault(){}});
  assert.equal(c.executed.filters.length,0);assert.equal(JSON.stringify(saved),original);
});
