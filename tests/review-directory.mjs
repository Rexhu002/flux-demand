import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {json,experiment,reviewHost} from './review-fixture.mjs';

export const endpoint='/api/agent/v1/projects?view=review-brief',registry='/api/agent/v1/connectors';
const required=['project.context.read','project.memory.read','project.review.read'];
const agreement='先不放量，等够三天再看';
export const manual='先不放量，等研发确认且干预后满三个完整日再复核';
export const later='先不放量，等满五个完整日再复核';
export async function setup(t,n=1,company='default',extra=[]){
  const demandIds=Array.from({length:n},(_,i)=>String(i+1));
  const apps=['kit','other','ordinary'].map(id=>({id,company,token:crypto.randomUUID(),demandIds,actions:id==='kit'?[...required,...extra]:required,
    label:'演练',reviewMaterials:id!=='ordinary'}));
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  if(company!=='default')
    h.db.batch([h.db.prepare('INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,?,1)').bind(company,'模拟空间','-')]);
  for(const app of apps)await json(h.call(registry,{connector:app.id,generation:'',enabled:true},h.actor,company));
  const send=(url,opts)=>agentApi(new Request(url,opts),h.db,h.env);
  const client=(i=0,handler=send,reviewReader)=>projectClient({url:'https://local.test',reviewReader,...apps[i]},handler);
  const rows=Array.from({length:n},(_,i)=>({...experiment(),id:i+1,title:'模拟项目 '+(i+1)}));
  await h.write(rows.map(v=>({c:'demands',k:String(v.id),v})),company);
  const record=h.capture,capture=(id,text=agreement)=>record(text,h.actor,company,id);
  const raw=(extra,status)=>json(send('https://local.test'+endpoint+'&company='+company+extra,
    {headers:{authorization:'Bearer '+apps[0].token}}),status);
  return Object.assign(h,{rows,capture,client,read:client().reviewBrief,raw});
}
