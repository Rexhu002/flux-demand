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
