import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {prepareWebAssets,workerAssets} from '../scripts/web-assets.mjs';
const source=file=>readFileSync(new URL('../dist/'+file,import.meta.url),'utf8');

test('production scripts preserve evaluation order, independent cache keys, individual assets and lazy board',()=>{
  const assets={},parts={},versions=prepareWebAssets(assets,parts);
  const tags=html=>[...html.matchAll(/<script defer src="([\w.-]+)(?:\?v=\w+)?"/g)].map(m=>'/'+m[1]);
  const originals=tags(source('index.html'));
  assert.ok(originals.includes('/project-decision.js')&&
    originals.indexOf('/project-decision.js')<originals.indexOf('/project-journal.js'));
  assert.ok(originals.includes('/project-model-turn.js')&&
    originals.indexOf('/project-model-turn.js')<originals.indexOf('/project-chat.js'));
  assert.ok(originals.includes('/project-chat-view.js')&&
    originals.indexOf('/project-chat-view.js')<originals.indexOf('/project-chat.js'));
  assert.ok(originals.includes('/memory-matches.js')&&
    originals.indexOf('/memory-matches.js')<originals.indexOf('/memory-model.js'));
  assert.ok(originals.includes('/memory-recovery.js')&&
    originals.indexOf('/memory-recovery.js')<originals.indexOf('/project-resolution.js'));
  const first=tags(assets['/index.html']);
  const lazy=parts['/board-module.js'];
  assert.ok(first.length<20);
  assert.deepEqual(first.flatMap(k=>parts[k]||[k]),originals.filter(k=>!lazy.includes(k)));
  assert.deepEqual(lazy,originals.filter(k=>lazy.includes(k)));
  const worker=vm.runInNewContext(workerAssets(assets,parts)+'\nassets');
  for(const [path,files] of Object.entries(parts)){
    assert.equal(worker[path],assets[path]);
    new vm.Script(worker[path]);
    for(const file of files)assert.equal(worker[file],source(file.slice(1)));
  }
  const changed=prepareWebAssets({'/reports.js':source('reports.js')+'\n// updated'});
  assert.notEqual(changed['/reports-bundle.js'],versions['/reports-bundle.js']);
  assert.equal(changed['/board-module.js'],versions['/board-module.js']);
  assert.equal(changed['/planning-bundle.js'],versions['/planning-bundle.js']);
});

test('quick search locates a historical SID without showing archived rows, or opening the current segment',()=>{
  const context=vm.createContext({
    document:{getElementById:()=>({})},workspaceRoutes:{},icon:()=>'',esc:String,byPoolRank:()=>0,
    hasLinkedExperiment:()=>true,demandOwnerText:()=>'',assignmentDisplay:id=>id==='u1'?'张工':id,
    rows:[{id:1,title:'排序',engineers:['u1'],sid:'C2',segmentHistory:[{number:1,sid:'B1'}]},
      {id:2,title:'已归档需求',sid:'B1',archived:true}]
  });
  const filters=source('pool-filters.js'),ui=source('workbench-ui.js');
  vm.runInContext(source('segments.js').match(/function runNumber[^\n]+/)[0]+
    '\n'+filters.slice(filters.indexOf('function demandMatch('))+'\n'+ui.slice(0,ui.indexOf('function openFinder(')),context);
  const results=q=>vm.runInContext('findInput.value='+JSON.stringify(q)+';drawFinder();findResults.innerHTML',context);
  assert.match(results('b1'),/data-experiment-link="1" data-run="1"/);
  assert.doesNotMatch(results('b1'),/已归档需求/);
  assert.match(results('c2'),/data-experiment-link="1" data-run="2"/);
  assert.match(results('张工'),/研发 · 张工/);
});

test('a slow editor write rejects repeat submit and close, re-enabling inputs after failure',async()=>{
  const app=source('app.js');
  const handlers={},button={textContent:'保存更改'},form={isConnected:true,inert:false,contains:()=>false,
    setAttribute(){},removeAttribute(){},querySelector:()=>button};
  let finish,calls=0;
  const c=vm.createContext({document:{},window:{addEventListener:(k,f)=>handlers[k]=f},
    dialog:{open:true,querySelector:s=>s.includes('data-editor-saving')&&form.inert?form:null},
    save:async()=>{calls++;return new Promise(resolve=>finish=resolve);}});
  vm.runInContext(app.slice(app.indexOf('function hasFormDraft('),app.indexOf('function returnToDemand(')),c);
  let warned=0;const event={preventDefault(){warned++}};
  const first=c.saveFromEditor(form,[]);
  assert.equal(await c.saveFromEditor(form,[]),false);
  assert.equal(calls,1);assert.ok(form.inert);assert.equal(c.discardDemandChanges(),false);
  handlers.beforeunload(event);assert.equal(warned,1);
  finish(false);assert.equal(await first,false);
  assert.equal(form.inert,false);assert.equal(button.textContent,'保存更改');
  handlers.beforeunload(event);assert.equal(warned,1);
});
