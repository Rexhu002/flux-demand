// Synthetic workspace shared across headless project history tests.
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';
export const owner={owner:true,issuer:'sites',subject:'demo-admin'};
export const member={issuer:'sites',subject:'reviewer'};
export const date='2026-12-03T01:00:00.000Z';
export const doc={id:'plan',title:'策略方案',body:'按素材核对线索',kind:'方案',version:1,updated:date};
export const project=(id=1,extra={})=>({id,owner:'',title:'模拟项目 '+id,priority:'P1 高',cat:'广告体验',state:'待排期',
  created:'2026-12-01',updated:'2026-12-01',logs:[],projectDocs:[doc],...extra});
export async function historyFixture(t,options={}){
  const db=openDatabase(options.file||':memory:');t.after(()=>db.close());
  const env={...options.env};
  const select=(sql,...args)=>db.prepare(sql).bind(...args).all().results;
  db.batch([db.prepare("INSERT OR IGNORE INTO company_profiles(id,name,markdown,version) VALUES('west','模拟空间','-',1)")]);
  async function api(path,input,status=200,company='default',actor=owner){
    const url=new URL(path,'https://local.example');
    url.searchParams.set('company',company);
    const req=new Request(url,{method:input?'POST':'GET',headers:{'Content-Type':'application/json'},
      ...(input?{body:JSON.stringify(input)}:{})});
    const res=await workbenchApi(req,db,env,'',actor);
    const data=await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(data).slice(0,230));
    return data;
  }
  const call=(id,params,input,status,company,actor)=>api('/api/project-memory?id='+id+(params?'&'+params:''),input,status,company,actor);
  const version=async(id,company)=>(await call(id,'view=versions',null,200,company)).version;
  const save=async(row,company='default',status=200,remove=false)=>{
    const revision=company==='default'?select('SELECT revision FROM workspace_head')[0]?.revision??0:
      select('SELECT revision FROM company_profiles WHERE id=?',company)[0].revision;
    return api('/api/workspace',{revision,changes:[{c:'demands',k:String(row.id),v:remove?null:row}]},status,company);
  };
  const note=async(id,kind,text,extra={},company='default')=>(await call(id,'',
    {op:'add',eventId:crypto.randomUUID(),demandVersion:await version(id,company),kind,text,...extra},200,company)).item;
  return {db,env,select,api,call,version,save,note};
}
