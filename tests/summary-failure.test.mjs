import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const src=name=>readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8');

test('non-JSON authorization responses still clear external experiment results',async()=>{
  const ctx=vm.createContext({document:new EventTarget(),URLSearchParams,structuredClone,fetch:async()=>new Response('Forbidden',{status:403})});
  vm.runInContext(src('external-experiment'),ctx);
  await assert.rejects(ctx.externalRequest('default',{view:'summaries'}),e=>e.status===403);
});

test('summary loss shows last read only until a scope change or authorization failure',async t=>{
  let Node,next,read,accept;
  const ctx=vm.createContext({
    esc:String,customElements:{define:(key,c)=>{if(key==='experiment-availability')Node=c;}},
    HTMLElement:class{hasAttribute(){return false;}toggleAttribute(key,value){this[key]=value;}removeAttribute(key){delete this[key];}},
    setInterval:()=>1,clearInterval(){},setTimeout,clearTimeout,
    document:{querySelector:()=>null,addEventListener(){}},
    watchExperimentReads:(target,hooks)=>{({read,accept}=hooks);return {visible:()=>true,close(){}};},
    externalRequest:async()=>{if(next instanceof Error)throw next;return next;}
  });
  vm.runInContext(src('experiment-summary'),ctx);
  ctx.compactExternalResult=run=>String(run.value);
  const node=Object.assign(new Node(),{dataset:{company:'north',segment:'1',demand:'7',compact:'ordinary'},isConnected:true});
  node.connectedCallback();t.after(()=>node.disconnectedCallback());
  const readAs=async(status,value=15)=>{
    next=status===200?{runs:[{demand:7,segment:1,configVersion:'v1',value}]}:Object.assign(Error(),{status});
    read();await new Promise(resolve=>setTimeout(resolve,85));
  };
  await readAs(200);assert.equal(node.innerHTML,'15');
  await readAs(503);assert.match(node.innerHTML,/刷新失败 · 上次读取 .*北京时间.*15$/);assert.ok(node['data-compact-ready']);
  await readAs(200,18);assert.equal(node.innerHTML,'18');
  accept({reason:'config'});assert.equal(node.innerHTML,'');assert.ok(!node['data-compact-ready']);
  await readAs(503);assert.match(node.innerHTML,/外部读取失败/);assert.doesNotMatch(node.innerHTML,/18/);
  await readAs(200,20);await readAs(403);assert.equal(node.innerHTML,'');assert.equal(node.hidden,true);
  await readAs(503);assert.doesNotMatch(node.innerHTML,/上次读取|20/);
});
