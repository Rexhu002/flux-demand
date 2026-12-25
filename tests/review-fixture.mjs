import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';

export const owner={issuer:'local',subject:'owner',owner:true};
export const sentence='这个实验先不放量，等干预后满三个完整日再提醒我复核。';
export const reviewPath='/api/agent/v1/projects/1/review',memory='/api/project-memory?id=1';
export const day=n=>'2025-01-'+String(n).padStart(2,'0');
export function experiment({did=true,last=7,end=7,places=['卡片'],arms=2,metric='cost'}={}){
  const experimentArms=Array.from({length:arms},(_,i)=>({role:i?'treatment':'control',name:i?'实验 '+i:'对照',
    sid:'fixture-sid-'+i,share:i?60/(arms-1):40,strategy:'样例策略'}));
  const row={id:1,owner:'',title:'测试排序',cat:'广告体验',state:'实验中',priority:'P1 高',
    updated:day(1),created:day(1),logs:[],experimentArms,sidStart:day(4),expStart:day(5),
    expEnd:day(end),placements:places,analysisMetric:metric,sidDaily:[]};
  if(did)row.didWindows=[{experimentId:'',metric:'消耗',unit:'元',start:day(1),baselineEnd:day(3),
    intervention:day(4),endMode:'segment',end:'',baselineScope:'same-sids'}];
  for(let n=1;n<=last;n++)for(const placement of places)for(const {sid} of experimentArms){
    row.sidDaily.push({date:day(n),sid,placement,impressions:1000,clicks:100,deep:2,spend:n===4?100000:n,
      updatedAt:day(n+1)+'T00:01:00+08:00'});
  }
  return row;
}
export async function json(response,status=200){
  const res=await response,data=await res.json();
  assert.equal(res.status,status,JSON.stringify(data).slice(0,280));
  return data;
}
export function reviewHost(t,{env={},actor=owner}={}){
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-review-')),file=join(dir,'test.sqlite');
  const h={file,db:openDatabase(file),env,actor};
  t.after(()=>{h.db.close();rmSync(dir,{recursive:true,force:true});});
  h.restart=()=>{h.db.close();h.db=openDatabase(file);};
  h.sql=(query,...args)=>h.db.prepare(query).bind(...args).all().results;
  h.call=(path,body,who=h.actor,company='default')=>{
    const u=new URL(path,'https://flowdesk.example');
    u.searchParams.set('company',company);
    return workbenchApi(new Request(u,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{})}),h.db,h.env,'',who);
  };
  const revisions=new Map();
  h.write=async(changes,company='default')=>{
    const answer=await json(h.call('/api/workspace',{revision:revisions.get(company)||0,changes},h.actor,company));
    revisions.set(company,answer.revision);
    return answer;
  };
  h.save=(row,company)=>h.write([{c:'demands',k:String(row.id),v:row}],company);
  h.command=async(body,who=h.actor,company='default',id=1)=>{
    const path='/api/project-memory?id='+id;
    const {version}=await json(h.call(path,null,who,company));
    return json(h.call(path,{eventId:crypto.randomUUID(),demandVersion:version,...body},who,company));
  };
  h.capture=async(text=sentence,...args)=>{
    const parts=globalThis.ProjectSense.split(text);
    assert.deepEqual(parts.map(p=>p.kind),['decision','action']);
    return (await h.command({op:'capture',via:'chat',parts},...args)).items;
  };
  h.review=(...args)=>json(h.call(reviewPath,null,...args));
  return h;
}
