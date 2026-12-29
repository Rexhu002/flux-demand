import {projectCapture,captureOrigin} from './agent-capture.mjs';
import {visibilityPrincipal} from './visibility.mjs';
import {memoryAssociations,memoryStatements,memoryWatchProjection,memoryWatch} from './project-memory.mjs';
import '../dist/memory-recovery.js';

// A connector supplies a candidate excerpt. It never impersonates an author,
// writes a project note, mutates a demand or receives the reviewer's text.
export function agentMemoryChannel({agentOnly,agentFail,agentMissing,agentConflict,agentReply,readable,
  agentSourceGuard,agentEvidence,agentDigest,agentRef,agentId,agentNow}){
  const enabled=app=>app?.enabled&&app.actions.includes('memory.propose');
  const query=async(db,sql,args)=>(await db.prepare(sql).bind(...args).all()).results;
  const invalid=()=>agentFail(422,'请核对项目、来源、记录类型及 1 至 500 字摘要');
  const valid=(kind,text)=>typeof kind==='string'&&Object.hasOwn(globalThis.FlowMemory.intakeKinds,kind)&&
    typeof text==='string'&&!!text.trim()&&text.length<=500&&!/[\x00-\x08\x0b-\x1f\x7f]/.test(text);
  // Single observations and multi-part drafts share the same retention
  // and quota. Replays are checked before applying this admission window.
  const maxPending=100;
  const capacity=`SELECT count(*) FROM project_inbox WHERE company=? AND demand_id=? AND state='pending' AND expires_at>${agentNow}`;
  function admission(occurred){
    const now=Date.now();
    if(occurred>now+300000||occurred<=now-86400000)agentFail(410,'来源已过期或时间异常');
    return {received:new Date(now).toISOString(),expiry:new Date(Math.min(now,occurred)+7*86400000).toISOString()};
  }
  const principal=ctx=>visibilityPrincipal(ctx.actor);
  function pending(ctx,id){
    const apps=ctx.apps.filter(enabled);
    const scope=readable(ctx,id);
    // Generation is bound to the enabled credential, action and demand set.
    return {sql:`FROM project_inbox p JOIN (SELECT d.record_id,d.record_version ${scope.sql}) t
      ON t.record_id=p.demand_id
      JOIN agent_connectors c ON c.company=p.company AND c.connector=p.connector AND c.generation=p.generation AND c.enabled=1
      WHERE p.company=? AND p.state='pending' AND p.expires_at>${agentNow}
      AND EXISTS(SELECT 1 FROM json_each(?) a WHERE a.value=json_array(p.connector,p.generation))`,
      args:[...scope.args,ctx.company,JSON.stringify(apps.map(a=>[a.id,a.generation]))]};
  }
  async function counts(ctx,topics,id,byOrigin=false){
    if(!ctx.actor?.managementRole||!ctx.apps.some(enabled))return;
    const base=pending(ctx,id);
    // Optional breakdown for a single project. No message IDs, source labels
    // or pending text enter a local answer or the company model.
    const grouped=byOrigin?',p.source_kind':'';
    const rows=await query(ctx.db,`SELECT p.demand_id${grouped},count(*) n,max(p.received_at) latest,
      sum(p.demand_version<>t.record_version) changed ${base.sql} GROUP BY p.demand_id${grouped}`,base.args);
    for(const r of rows){
      const entry=topics[r.demand_id]??={status:0,groups:0,schedule:0,stale:0,newest:'',updates:0};
      const counts=entry.observations??={count:0,latest:'',changed:0,...(byOrigin?{origins:{}}:{})};
      counts.count+=r.n;
      counts.changed+=r.changed;
      if(r.latest>counts.latest)counts.latest=r.latest;
      if(byOrigin)counts.origins[r.source_kind]={count:r.n,changed:r.changed};
    }
  }
  async function list(ctx,params){
    const id=params.get('demandId'),origin=params.get('origin');
    if(!agentId(id)||params.getAll('demandId').length!==1||origin!==null&&
      (params.getAll('origin').length!==1||!['message','agent','system'].includes(origin)))invalid();
    const base=pending(ctx,id);
    if(origin){base.sql+=' AND p.source_kind=?';base.args.push(origin);}
    // Parts from one capture have the same timestamp. Preserve insertion
    // order for that tie, not the order of their randomly allocated IDs.
    const items=await query(ctx.db,`SELECT p.id,p.label,p.kind,p.excerpt text,p.segment,p.source_kind origin,
        p.occurred_at occurredAt,p.expires_at expiresAt,t.record_version demandVersion,
        p.demand_version<>t.record_version changed,count(*) OVER() total ${base.sql}
      ORDER BY p.received_at,p.rowid LIMIT 20`,base.args);
    // Human review only. Never include note metadata in connector receipts.
    const scope=readable(ctx,id);
    const notes=await memoryAssociations(ctx.db,`m.company=? AND m.demand=? AND EXISTS(SELECT 1 ${scope.sql} AND d.record_version=?)`,
      [ctx.company,Number(id),...scope.args,items[0]?.demandVersion],'',items);
    const find=globalThis.FlowMatches.index(notes);
    return agentReply({items:items.map(({total,changed,...item})=>{
      const related=find(item.kind,item.text,item.segment);
      return {...item,changed:!!changed,...(related?{related}:{})};
    }),count:items[0]?.total||0});
  }
  function segmentAt(row,at){
    if(!row.sidStart&&!row.sid&&!row.experimentId&&!row.experimentArms?.length&&!row.segmentHistory?.length)return null;
    const day=new Date(at+8*3600000).toISOString().slice(0,10);
    const history=row.segmentHistory||[];
    if(row.sidStart&&day<row.sidStart){
      return history.findLast(s=>s.start&&s.start<=day&&s.closed&&day<s.closed)?.number||null;
    }
    return history.length+1;
  }
  async function target(ctx,id,review){
    if(!agentId(id)||ctx.service&&!ctx.service.demandIds.includes(id))agentMissing();
    const scope=readable(ctx,id);
    const [r]=await query(ctx.db,`SELECT d.record_version version,json_extract(d.payload,'$.sidStart') sidStart,
      length(json_extract(d.payload,'$.sid')) sid,length(json_extract(d.payload,'$.experimentId')) experimentId,
      json_array_length(d.payload,'$.experimentArms') arms,json_array_length(d.payload,'$.logs') legacy,
      (SELECT json_group_array(json_object('start',json_extract(s.value,'$.start'),'closed',json_extract(s.value,'$.closed'),
        'number',json_extract(s.value,'$.number'))) FROM json_each(d.payload,'$.segmentHistory') s) history
      ${memoryWatchProjection(review,ctx.company)}
      ${scope.sql}`,scope.args);
    if(!r)agentMissing();
    return {version:r.version,watch:memoryWatch(r),legacy:r.legacy||0,segmentHistory:JSON.parse(r.history||'[]'),
      sidStart:r.sidStart,sid:r.sid,experimentId:r.experimentId,experimentArms:{length:r.arms||0}};
  }
  const status=p=>p.state==='pending'&&Date.parse(p.expires_at)<=Date.now()?'expired':p.state;
  const receipt=(p,code=200)=>agentReply({id:p.id,status:status(p),expiresAt:p.expires_at,decidedAt:p.decided_at||null},code);
  async function get(ctx,id,review){
    const [p]=await query(ctx.db,'SELECT * FROM project_inbox WHERE company=? AND id=?',[ctx.company,id]);
    if(!p||p.state==='detached'||ctx.service&&p.connector!==ctx.service.id)agentMissing();
    const app=ctx.apps.find(a=>enabled(a)&&a.id===p.connector&&a.generation===p.generation&&a.demandIds.includes(p.demand_id));
    if(!app)agentMissing();
    return {p,app,row:await target(ctx,p.demand_id,review)};
  }
  async function create(ctx,body){
    agentOnly(body,['schemaVersion','action','target','source','eventId','values']);
    agentOnly(body.target,['demandId']);agentOnly(body.values,['kind','text']);
    const {service:app,company,db}=ctx,{kind,text}=body.values,id=body.target.demandId;
    if(body.schemaVersion!==1||body.action!=='memory.propose'||!agentRef(body.eventId)||!valid(kind,text))invalid();
    const source=agentEvidence(body,ctx);
    if(source.kind==='agent'&&kind!=='hypothesis')agentFail(422,'模型摘要请按待验证线索提交');
    const row=await target(ctx,id),occurred=Date.parse(source.occurredAt);
    const key=await agentDigest(body.eventId);
    const sourceKey=source.messageRef?await agentDigest([source.kind,source.conversationRef,source.messageRef]):key;
    const hash=await agentDigest([id,kind,text.trim(),source]);
    async function replay(){
      const saved=await query(db,`SELECT id,input_hash FROM project_inbox WHERE company=? AND connector=?
        AND (event_key=? OR source_key=?)`,[company,app.id,key,sourceKey]);
      if(!saved.length)return null;
      if(saved.length>1||saved[0].input_hash!==hash)agentConflict();
      return receipt((await get(ctx,saved[0].id)).p);
    }
    const prior=await replay();if(prior)return prior;
    const uuid=crypto.randomUUID(),{received,expiry}=admission(occurred);
    const auth=agentSourceGuard(company,app),scope=readable(ctx,id);
    const [result]=await db.batch([db.prepare(`INSERT INTO project_inbox(company,id,connector,generation,label,event_key,
      source_key,input_hash,source_kind,occurred_at,received_at,expires_at,demand_id,demand_version,segment,kind,excerpt)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? ${scope.sql} AND d.record_version=?${auth.sql}
      AND (${capacity})<${maxPending}
      ON CONFLICT DO NOTHING`).bind(company,uuid,app.id,app.generation,app.label,key,sourceKey,hash,source.kind,
      new Date(occurred).toISOString(),received,expiry,id,row.version,segmentAt(row,occurred),
      kind,text.trim(),...scope.args,row.version,...auth.args,company,id)]);
    if(result.meta.changes)return receipt({id:uuid,state:'pending',expires_at:expiry},201);
    const other=await replay();if(other)return other;
    if((await query(db,`SELECT 1 FROM project_inbox WHERE company=? AND demand_id=? AND state='pending'
       AND expires_at>${agentNow} LIMIT 1 OFFSET ${maxPending-1}`,[company,id])).length)agentFail(429,'此项目待收录条目已达上限');
    agentConflict();
  }
  async function decide(ctx,id,body){
    const {company,actor,db,author}=ctx,who=principal(ctx);
    const accept=body.decision==='accept';
    if(!who||!accept&&body.decision!=='ignore')invalid();
    agentOnly(body,accept?['decision','demandVersion','confirmChanged','kind','text','resolution','replacement']:['decision','demandVersion']);
    if(accept&&(!valid(body.kind,body.text)||body.confirmChanged!==undefined&&typeof body.confirmChanged!=='boolean'))invalid();
    const replacing=body.replacement!==undefined,link=replacing?body.replacement:body.resolution;
    if(link!==undefined){
      agentOnly(link,replacing?['id','version','reason']:['id','version']);
      if(replacing&&(body.resolution!==undefined||link.reason!==undefined&&
        (typeof link.reason!=='string'||link.reason.length>2000||/[\x00-\x08\x0b-\x1f\x7f]/.test(link.reason))))invalid();
      if(!accept||body.kind!==(replacing?'decision':'progress')||!globalThis.FlowMemory.validId(link.id)||
         !Number.isSafeInteger(link.version)||link.version<1)invalid();
    }
    // Keep the existing acceptance hash byte-for-byte identical when not linked.
    const hash=await agentDigest([body.decision,body.demandVersion,body.kind,body.text?.trim(),body.confirmChanged,
      ...(link?[link.id,link.version]:[]),...(replacing?['supersede',link.reason?.trim()||'']:[])]);
    const replay=p=>p.decided_by===who&&p.decision_hash===hash;
    const success=p=>agentReply({id,status:p.state,...(p.thread?{memoryId:p.thread}:{})});
    const {p,app,row}=await get(ctx,id,accept?body:null);
    if(replay(p))return success(p);
    if(status(p)==='expired')agentFail(410,'线索已过期，请重新核对来源');
    if(p.state!=='pending'||row.version!==body.demandVersion||accept&&row.version!==p.demand_version&&body.confirmChanged!==true)agentConflict();
    if(accept&&p.source_kind==='agent'&&body.kind!=='hypothesis')agentFail(422,'模型摘要请先作为待验证线索收录');
    const at=new Date().toISOString(),scope=readable(ctx,p.demand_id),active=agentSourceGuard(company,app);
    const condition=`SELECT 1 ${scope.sql} AND d.record_version=?${active.sql}
      AND EXISTS (SELECT 1 FROM project_inbox s WHERE s.company=? AND s.id=? AND s.state='pending' AND s.expires_at>${agentNow})`;
    const bindings=[...scope.args,row.version,...active.args,company,id];
    const finish=`UPDATE project_inbox SET state=?,excerpt='',decided_at=?,decided_by=?,decision_hash=?,thread=?
      WHERE company=? AND id=? AND state='pending'`;
    if(accept){
      const nonce=crypto.randomUUID(),eventId=crypto.randomUUID(),model=globalThis.FlowMemory;
      const original={origin:p.source_kind,kind:p.kind,id:p.id,label:p.label,text:p.excerpt,occurredAt:p.occurred_at,segment:p.segment};
      const input={text:body.text.trim(),kind:body.kind},recovery=globalThis.FlowRecovery;
      const current=segmentAt(row,Date.now());
      let prior;
      if(link){
        if(replacing&&(original.origin!=='message'||original.kind!=='decision'))
          agentFail(422,'只有原始类型为决定的群消息可用于更新决定。');
        if(!replacing&&(!recovery.acceptsMessage(original)||!recovery.recovery(input.text)))
          agentFail(422,'请用明确说明问题已恢复的群进展核对原阻塞。');
        // No private records, foreign authors or obsolete versions.
        // memoryStatements also checks the head inside the write.
        const [record]=await query(db,`SELECT m.payload FROM project_memory m
          WHERE m.company=? AND m.demand=? AND m.thread=? AND m.revision=?
          AND m.detached=0 AND m.private_to='' AND m.kind=? AND m.state='open'
          AND EXISTS(SELECT 1 FROM project_memory root WHERE root.company=m.company AND root.demand=m.demand
            AND root.thread=m.thread AND root.detached=0 AND root.private_to='' AND root.revision=1 AND root.actor=?)`,
          [company,Number(p.demand_id),link.id,link.version,replacing?'decision':'blocker',who]);
        if(!record)agentConflict();
        prior=JSON.parse(record.payload);
        const item={...prior,mine:true};
        if(replacing){
          if(!model.replacementAllowed(original,item,current))agentConflict();
          if(globalThis.FlowMatches.text(prior.text)===globalThis.FlowMatches.text(input.text))
            agentFail(422,'新旧决定相同。只改错字请从原手记点「更正」。');
        }else if(!recovery.eligible(original,item,current)||!recovery.eligible({...original,text:input.text},item,current))agentConflict();
      }
      const command=model.command({...(replacing?model.replacementCommand(link,input.text):prior?recovery.command(prior,input.text):{op:'add',...input}),
        demandVersion:row.version,eventId});
      const next=model.evolve(prior,command,{at,author,...row.watch,segment:p.segment,personal:false});
      next.recordedSegment=current;
      next[body.resolution?'verificationOrigin':'origin']=recovery.source(original,input);
      const capture=captureOrigin(p);
      if(capture)next.origin.capture=capture;
      const writes=memoryStatements(db,{company,id:Number(p.demand_id),next,actor,principal:who,author,
        hash,eventId,nonce,legacy:row.legacy,condition,bindings});
      // The receipt follows the exact nonce of this successful insert, even
      // at midnight. One transaction, no extra workspace revision or re-fetch.
      const done=db.prepare(`${finish} AND EXISTS (SELECT 1 FROM project_memory
        WHERE company=? AND demand=? AND event_id=? AND nonce=?)`).bind('accepted',at,who,hash,next.id,
        company,id,company,Number(p.demand_id),eventId,nonce);
      await db.batch([...writes,done]);
    }else{
      await db.batch([db.prepare(`${finish} AND EXISTS(${condition})`).bind('ignored',at,who,hash,null,company,id,...bindings)]);
    }
    const latest=(await get(ctx,id)).p;
    if(!replay(latest))agentConflict();
    return success(latest);
  }
  async function handle(ctx,route,body,params){
    const match=/^observations\/([a-f0-9-]{36})(?:\/(decision))?$/.exec(route);
    if(ctx.service){
      if(!enabled(ctx.service))agentFail(403,'来源未授权提交项目线索');
      if(route==='observations/capture')return projectCapture(ctx,params,body,{
        agentOnly,agentFail,agentMissing,agentConflict,agentReply,agentSourceGuard,agentDigest,
        agentId,readable,query,status,capacity,maxPending,admission});
      if(body&&route==='observations')return create(ctx,body);
      if(!body&&match&&!match[2])return receipt((await get(ctx,match[1])).p);
      agentFail(403,'应用仅可提交线索和读取本应用回执');
    }
    if(!ctx.actor?.managementRole)agentFail(403,'当前账号无权收录项目线索');
    if(body&&route==='observations')agentFail(403,'只有登记的来源可提交线索，请在项目内直接记下进展');
    if(!body&&route==='observations')return list(ctx,params);
    if(body&&match?.[2])return decide(ctx,match[1],body);
    agentMissing();
  }
  return {handle,counts};
}

// No expired text is readable. Reclaim it during existing daily maintenance.
export async function pruneProjectInbox(db){
  await db.batch([db.prepare(`UPDATE project_inbox SET state='expired',excerpt=''
    WHERE state='pending' AND expires_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')`),
    db.prepare(`UPDATE project_materials SET outline=NULL WHERE outline IS NOT NULL
      AND expires_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')`)]);
}
