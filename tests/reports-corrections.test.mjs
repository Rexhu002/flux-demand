import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

// Simulate a single saved edition. The companion Chromium flow uses the
// real authorizations, original links, export and publication history.
function edition(){
  const tasks=new Map(),requests=[],document=new EventTarget(),window=new EventTarget();
  const retry={},status={dataset:{},setAttribute(){},querySelector:()=>retry,isConnected:true,innerHTML:'',replaceChildren(){this.innerHTML='';}};
  document.createElement=()=>status;
  const row=id=>({id,state:'已结束'}),access={historyCorrections:true,managementRole:'admin',preferenceOwner:'A'};
  const rows=[row(1),{...row(2),archived:true},{...row(3),visibility:'private'},{...row(4),state:'实验中'},row(5)];
  const anchor=(id,k,label='决定',v=2)=>({textContent:'核对'+label+' · v2',getAttribute:()=>'#projects/'+id+'/memory/n-'+k+'/v'+v});
  const anchors=[...Array.from({length:25},(_,k)=>anchor(1,k)),anchor(1,0),anchor(1,26,'下一步'),anchor(1,27,'决定',1),
    anchor(2,28),anchor(3,29),anchor(4,30),anchor(5,31)];
  const root={querySelectorAll:()=>anchors,querySelector:()=>({after(){}})};
  const ctx=vm.createContext({AbortController,URLSearchParams,document,window,rows,defaultExperimentScope:'实验中',
    companyId:'local',view:{nav:'工作报告'},workspaceState:{access},demoMode:false,$:()=>root,esc:String,
    ProjectSpace:{userKey:()=>access.preferenceOwner,path:({id},area,part)=>'#projects/'+id+'/'+area+'/'+part},
    setTimeout(fn,ms){tasks.set(fn,ms);return fn;},clearTimeout(fn){tasks.delete(fn);},
    fetch(path,options){
      const params=new URL(path,'http://local').searchParams;
      assert.equal(params.get('company'),'local');assert.equal(params.get('view'),'corrections');
      assert.equal(options.cache,'no-store');assert.equal(options.credentials,'same-origin');
      const links=JSON.parse(params.get('links'));requests.push(links);
      return ctx.reply(links);
    }
  });
  for(const name of ['project-history','project-corrections','project-docs','report-reference','reports'])
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx);
  const mount=()=>ctx.watchWeekCorrections([1,2,3,4]);
  const run=ms=>{
    const [fn]=[...tasks].find(([,duration])=>ms===duration);
    tasks.delete(fn);return fn();
  };
  const event=(name,detail)=>document.dispatchEvent(new CustomEvent(name,{detail}));
  return {ctx,mount,requests,tasks,status,access,run,event,document,retry};
}
const response=items=>Response.json({enabled:true,items});

test('weekly checks batch only the visible edition’s exact shared closed decisions, never echo payloads, and reauthorize',async()=>{
  const {ctx,mount,requests,run,event,status,tasks,access}=edition();
  ctx.reply=links=>response([{...links[0],state:'changed',title:'private'}, {...links[1],state:'<script>'},
    {id:'1',thread:'foreign',version:2,state:'pending'}]);
  mount();
  event('project-memory-changed',{key:'A',id:1});event('project-memory-changed',{key:'A',id:1});
  await run(85);
  assert.deepEqual(requests.map(a=>a.length),[24,1]);
  assert.deepEqual(requests.flat(),Array.from({length:25},(_,k)=>({id:'1',thread:'n-'+k,version:2})));
  assert.match(status.innerHTML,/#projects\/1\/follow\/c-n-0-2/);
  assert.match(status.innerHTML,/原决定已更新/);
  assert.doesNotMatch(status.innerHTML,/private|script|foreign|待复核/);
  event('project-memory-changed',{key:'B',id:1});event('project-memory-changed',{key:'A',id:5});
  assert.deepEqual([...tasks.values()],[60000]);
  ctx.reply=()=>response([]);
  await run(60000);assert.equal(status.innerHTML,'');
  assert.equal(requests.length,4);
  access.historyCorrections=false;await run(60000);
  assert.equal(tasks.size,0);assert.equal(requests.length,4);
});

test('hidden, disabled and demo readers do no work, old responses cannot reappear after hiding or account switch',async()=>{
  const {ctx,mount,requests,run,event,status,tasks,access,document}=edition();
  ctx.demoMode=true;mount();ctx.demoMode=false;
  access.historyCorrections=false;mount();access.historyCorrections=true;
  access.managementRole='';mount();access.managementRole='admin';
  document.hidden=true;mount();assert.equal(tasks.size,0);
  const hide=hidden=>{document.hidden=hidden;event('visibilitychange');};
  let reply;
  ctx.reply=links=>new Promise(resolve=>{reply=()=>resolve(response([{...links[0],state:'pending'}]));});
  hide(false);const old=run(85);hide(true);reply();await old;
  assert.equal(status.innerHTML,'');assert.equal(tasks.size,0);
  hide(false);const late=run(85);access.preferenceOwner='B';reply();await late;
  assert.equal(status.innerHTML,'');assert.equal(requests.length,2);
});

test('a failed batch never publishes half a result or raw errors, retry and revocation replace the entire notice',async()=>{
  const {ctx,mount,requests,run,retry,status,tasks}=edition();
  const success=links=>response(links.map(r=>({...r,state:'pending'})));
  ctx.reply=links=>requests.length===2?new Response('private',{status:503}):success(links);
  mount();await run(85);
  assert.match(status.innerHTML,/重试/);
  assert.doesNotMatch(status.innerHTML,/待复核|private/);
  await retry.onclick();
  assert.match(status.innerHTML,/25 条/);
  assert.equal((status.innerHTML.match(/待复核/g)||[]).length,25);
  ctx.reply=()=>new Response('private',{status:403});
  await run(60000);
  assert.equal(status.innerHTML,'');assert.equal(tasks.size,0);
});
