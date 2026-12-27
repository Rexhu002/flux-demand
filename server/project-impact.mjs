import '../dist/project-docs.js';
import {agentDigest} from './project-revisions.mjs';
import {projectVisibleRecords} from './visibility.mjs';
import {pointsAtEdition,citationStatus,correctionEdition,decisionEvidenceState,decisionProofArgs} from './project-lineage.mjs';

// A chain can cross a project boundary only through a retained, explicitly
// cited edition, and leave that edition only through an exact document
// pointer. Project relationships, titles and unversioned prose are not edges.
const size=16;
const eligible=m=>`${m}.detached=0 AND ${m}.private_to='' AND ${m}.state<>'withdrawn'`;
const links=`links AS NOT MATERIALIZED (
    SELECT c.source_seq,c.citation,l.parent,l.child project,c.document,c.edition,c.company,e.payload->>'$.title' title,
      e.payload->>'$.kind' kind,c.at
    FROM project_citations c INDEXED BY citing_memory
      JOIN project_links l ON l.edge=c.edge AND l.company=c.company AND l.closed_at IS NULL
      JOIN project_editions e ON e.company=c.company AND e.demand=l.child AND e.document=c.document AND e.revision=c.edition
      JOIN visible child ON child.project=l.child
    WHERE c.company=? AND c.closed_at IS NULL
  )`;
const downstream=`,${links}, anchor AS (
    SELECT m.seq,f.project,f.version FROM focus f
    JOIN project_memory m ON m.company=? AND m.demand=CAST(f.project AS INTEGER)
      AND m.thread=? AND m.revision=? AND ${eligible('m')}
  ), reach(seq,project,depth) AS (
    SELECT seq,project,0 FROM anchor
    UNION SELECT m.seq,d.project,r.depth+1 FROM reach r
      CROSS JOIN links d ON d.source_seq=r.seq AND d.parent=r.project
      CROSS JOIN project_memory m ON m.company=d.company AND m.demand=CAST(d.project AS INTEGER)
        AND ${eligible('m')} AND ${pointsAtEdition('m','d')}
    WHERE r.depth<32
  ), nearest AS MATERIALIZED (
    SELECT seq,project,min(depth) depth FROM reach GROUP BY seq,project
  ), docs AS MATERIALIZED (
    SELECT d.project,d.document,d.edition,d.title,d.kind,min(r.depth)+1 depth,min(d.at) at
    FROM nearest r CROSS JOIN links d ON d.source_seq=r.seq AND d.parent=r.project
    GROUP BY d.project,d.document,d.edition
  )`;

// A referenced note is a particular edition, even if the user has later
// withdrawn or replaced it. Return identifiers and status, never its prose.
const versions=`, notes AS MATERIALIZED (
    SELECT r.project,r.depth,m.thread,m.revision,m.kind,m.at,h.revision head,h.state,
      m.payload->>'$.doc.id' document,m.payload->>'$.doc.version' edition,
      m.payload->>'$.verificationDoc.id' verificationDoc,m.payload->>'$.verificationDoc.version' verificationEdition,
      ${decisionEvidenceState(true)} pending,EXISTS(SELECT 1 FROM project_corrections x
        WHERE x.company=m.company AND x.memory_seq=${correctionEdition}) revised
    FROM nearest r JOIN project_memory m ON m.seq=r.seq
      JOIN project_memory h ON h.company=m.company AND h.demand=m.demand AND h.thread=m.thread
        AND h.detached=0 AND h.private_to='' AND h.revision=(SELECT max(revision) FROM project_memory z
          WHERE z.company=h.company AND z.demand=h.demand AND z.thread=h.thread)
  )`;
// Weekly notes and follow-ups are human workspace records. They are never
// included on a connector's path, even for connectors with memory access.
function artifacts(scoped){
  return `, weeks AS (
      SELECT p.project,w.key week,w.value entry FROM (SELECT DISTINCT project FROM notes) z
        JOIN visible p ON p.project=z.project CROSS JOIN json_each(p.data,'$.weeklyNotes') w
    ), editions AS (
      SELECT project,week,entry,-1 slot FROM weeks
      UNION ALL SELECT w.project,w.week,v.value,v.key FROM weeks w CROSS JOIN json_each(w.entry,'$.previous') v
    ), tasks AS (
      SELECT record_id code,payload->>'$.status' status,CAST(payload->>'$.demandId' AS TEXT) project,
        payload->>'$.sourceMemory.id' thread,payload->>'$.sourceMemory.version' revision,
        payload->>'$.sourceDoc.id' document,payload->>'$.sourceDoc.version' edition,payload->>'$.updatedAt' at
      FROM ${scoped?'company_records':'workspace_records'} WHERE ${scoped?'company_id=? AND ':''}collection='feedback'
    ), related AS (
      SELECT t.*,n.depth FROM tasks t JOIN notes n ON n.project=t.project AND n.thread=t.thread AND n.revision=t.revision
      UNION ALL SELECT t.*,d.depth FROM tasks t JOIN docs d
        ON d.project=t.project AND d.document=t.document AND d.edition=t.edition AND d.depth<=32
    )`;
}
const humanItems=`
    UNION ALL SELECT e.project,min(n.depth),2,e.week,-e.slot,
      json_object('type','week','week',e.week,'previous',e.slot<>-1,'slot',e.slot,'at',e.entry->>'$.updatedAt')
    FROM editions e CROSS JOIN json_each(e.entry,'$.analysisLinks') l JOIN notes n
      ON n.project=e.project AND n.thread=l.value->>'$.id' AND n.revision=l.value->>'$.version' AND n.kind=l.value->>'$.kind'
      GROUP BY e.project,e.week,e.slot
    UNION ALL SELECT project,min(depth),3,code,0,json_object('type','followup','task',code,'at',at,'status',status)
      FROM related GROUP BY project,code`;
function status({state,revision,head,pending,revised}){
  return citationStatus(state,revision,head,pending,revised);
}
function record(payload){
  const {state,pending,revised,...n}=JSON.parse(payload);
  if(n.type==='record')n.status=status({...n,state,pending,revised});
  if(n.type==='week')n.previous=!!n.previous;
  return n;
}
// A correction keeps the decision, but never transfers a document citation
// to the new wording. Only disclose version numbers already present in the
// authorized citation graph. Never step across a replacement or fill a gap.
async function citedVersions({company,id,policy,all,qs,target,audience,missing,conflict},thread,version,page){
  const expected=qs.get('revision');
  const result={view:'cited-versions',scope:'visible_direct',source:{thread,revision:version},page,pageSize:size};
  if(!policy.links||!policy.documents){
    if(expected)conflict();
    return {...result,enabled:false,revision:null,total:0,next:null,items:[]};
  }
  const current=`m.company=? AND m.demand=CAST(f.project AS INTEGER) AND m.thread=? AND m.revision=?
    AND m.kind='decision' AND m.state='open' AND ${eligible('m')}`;
  const [row]=await all(`,${links}, root AS MATERIALIZED (
      SELECT m.seq,m.revision,m.payload->>'$.op' op FROM focus f JOIN project_memory m ON ${current}
      WHERE NOT EXISTS(SELECT 1 FROM project_memory newer WHERE newer.company=m.company AND newer.demand=m.demand
        AND newer.thread=m.thread AND newer.revision>m.revision)
    ), chain(seq,revision,op) AS (
      SELECT seq,revision,op FROM root
      UNION ALL SELECT m.seq,m.revision,m.payload->>'$.op' FROM chain r
      CROSS JOIN project_memory m ON m.company=? AND m.demand=? AND m.thread=? AND m.revision=r.revision-1
      WHERE r.op='correct' AND m.kind='decision' AND m.state='open' AND ${eligible('m')}
    ), uses AS MATERIALIZED (
      SELECT r.revision,d.citation,d.project FROM chain r CROSS JOIN links d
      ON d.source_seq=r.seq AND d.parent=?
    ), versions AS MATERIALIZED (
      SELECT revision,count(*) editions,count(DISTINCT project) projects FROM uses GROUP BY revision
    ) SELECT seq,(SELECT count(*) FROM versions) total,
      (SELECT json_group_array(citation ORDER BY citation) FROM uses) stamp,
      (SELECT json_group_array(json_array(revision,editions,projects)) FROM
        (SELECT * FROM versions ORDER BY revision DESC LIMIT ${size} OFFSET ?)) items
      FROM root`,[company,company,thread,version,company,Number(id),thread,id,size*(page-1)]);
  if(!row)missing();
  const revision=await agentDigest(['cited-versions-v1',company,id,audience,target.version,row.seq,row.stamp]);
  if(expected&&expected!==revision||page>1&&size*(page-1)>=row.total)conflict();
  return {...result,enabled:true,revision,total:row.total,next:row.total>page*size?page+1:null,
    items:JSON.parse(row.items).map(([version,directEditions,directProjects])=>({version,directEditions,directProjects}))};
}

export async function impactView(ctx){
  const {company,input,only,fail,qs,positive,invalid,conflict,policy,all,missing,service}=ctx;
  if(input)fail(405,'仅支持读取引用影响。');
  only(['thread','version','page','reports']);
  if(qs.has('reports')&&(service||qs.get('reports')!=='1'))invalid();
  const thread=qs.get('thread'),version=qs.get('version'),page=qs.get('page')??'1';
  if(!globalThis.FlowMemory.validId(thread)||!positive(version)||!positive(page)||Number(page)>100000)invalid();
  if(service&&qs.get('view')==='cited-versions')return citedVersions(ctx,thread,Number(version),Number(page));
  if(!policy.links||!policy.documents)return {enabled:false,items:[],total:0,page:Number(page),next:null};
  if(qs.has('reports'))return archives(ctx,[company,company,thread,Number(version)],Number(page));
  const proof=await decisionProofArgs(company,ctx.sources);
  const scoped=company!=='default';
  const entries=await all(`${downstream}${versions}${service?'':artifacts(scoped)},
    affected(project,depth,rank,code,ord,payload) AS (
      SELECT project,depth,0,document,edition,json_object('type','document','document',document,
        'edition',edition,'kind',kind,'documentTitle',title,'at',at)
        FROM docs WHERE depth<=32
      UNION ALL SELECT project,depth,1,thread,revision,json_object('type','record','thread',thread,'revision',revision,
        'kind',kind,'at',at,'head',head,'state',state,'pending',pending,'revised',revised,
        'document',document,'edition',edition,'verificationDoc',verificationDoc,'verificationEdition',verificationEdition)
        FROM notes WHERE depth>0
      ${service?'':humanItems}
    ), counts AS (
      SELECT count(*) total,count(DISTINCT project) projects,
        count(*) FILTER (WHERE rank=0) documents,count(*) FILTER (WHERE rank=1) records,
        count(*) FILTER (WHERE rank=2) weeks,count(*) FILTER (WHERE rank=3) tasks
      FROM affected
    ), page AS (
      SELECT * FROM affected ORDER BY depth,CAST(project AS INTEGER),rank,code,ord DESC LIMIT ? OFFSET ?
    )
    SELECT root.revision,root.head,root.state,root.pending,root.revised,
      f.version currentVersion,p.project id,p.version,p.data->>'$.title' title,t.depth,t.payload,
      counts.*,EXISTS(SELECT 1 FROM docs WHERE depth>32) truncated
    FROM focus f CROSS JOIN counts LEFT JOIN notes root ON root.depth=0 LEFT JOIN page t LEFT JOIN visible p ON p.project=t.project
    ORDER BY t.depth,CAST(t.project AS INTEGER),t.rank,t.code,t.ord DESC`,
    [company,company,thread,Number(version),...proof,...(!service&&scoped?[company]:[]),size,(Number(page)-1)*size]);
  if(!entries.length||entries[0].currentVersion!==ctx.target.version)conflict();
  const source=entries[0];
  if(!source.revision)missing();
  const items=entries.filter(n=>n.id).map(({id,version,title,depth,payload})=>({id,version,title,depth,...record(payload)}));
  const {projects,documents,records,weeks,tasks}=source;
  return {enabled:true,counts:{projects,documents,records,...(!service?{weeks,tasks}:{})},source:{thread,revision:source.revision,head:source.head,status:status(source)},
    items,total:source.total,truncated:!!source.truncated,page:Number(page),next:source.total>Number(page)*size?Number(page)+1:null};
}

// Full report snapshots can be large and can mention several projects.
// Scan on request only, in bounded batches, sharing the archive's ACL and
// exact Markdown link parser. A keyword or a different /vN never matches.
async function archives(ctx,args,page){
  const {company,actor,all,conflict,missing}=ctx,scoped=company!=='default';
  const rows=await all(`${downstream}, marks AS MATERIALIZED (
    SELECT '#projects/'||r.project||'/memory/'||m.thread||'/v'||m.revision href,
      r.project,p.version,r.depth,m.kind
    FROM nearest r JOIN project_memory m ON m.seq=r.seq JOIN visible p ON p.project=r.project
    WHERE m.kind IN ('decision','action')
  ), candidates AS MATERIALIZED (
    SELECT x.payload FROM ${scoped?'company_records':'workspace_records'} x
    WHERE ${scoped?'x.company_id=? AND ':''}x.collection='reportHistory'
      AND instr(x.payload,'(#projects/')>0 AND json_type(x.payload,'$.demandIds')='array'
      AND EXISTS(SELECT 1 FROM marks a WHERE instr(x.payload,'('||a.href||')')>0)
      AND NOT EXISTS(SELECT 1 FROM json_each(x.payload,'$.demandIds') d WHERE NOT EXISTS(
        SELECT 1 FROM visible p WHERE p.project=CAST(d.value AS TEXT)))
    ORDER BY x.payload->>'$.savedAt' DESC,x.record_id LIMIT ? OFFSET ?
  )
  SELECT 'root' collection,f.version,EXISTS(SELECT 1 FROM anchor) found,
    EXISTS(SELECT 1 FROM docs WHERE depth>32) truncated,NULL payload,NULL refs FROM focus f
  UNION ALL SELECT '__visibility',NULL,NULL,NULL,
    json_object('id',demand_id,'who',principal,'priv',is_private,'titles',titles),NULL
    FROM demand_visibility WHERE company_id=? AND is_private=1
  UNION ALL SELECT 'reportHistory',NULL,NULL,NULL,c.payload,
    (SELECT json_group_array(json_object('href',href,'id',project,'version',version,'depth',depth,'kind',kind))
       FROM marks WHERE instr(c.payload,'('||href||')')>0)
    FROM candidates c`,[...args,...(scoped?[company]:[]),size+1,(page-1)*size,company]);
  const root=rows.find(r=>r.collection==='root');
  if(!root||root.version!==ctx.target.version)conflict();
  if(!root.found)missing();
  const raw=rows.filter(r=>r.collection==='reportHistory'),batch=raw.slice(0,size);
  const visible=projectVisibleRecords([...rows.filter(r=>r.collection==='__visibility'),...batch],['reportHistory'],actor);
  const pointers=new Map(batch.map(r=>[JSON.parse(r.payload).id,new Map(JSON.parse(r.refs).map(n=>[n.href,n]))]));
  const items=[];
  for(const {id:report,mode,markdown,savedAt,start,end,demandIds,usedForBriefing} of visible.records.reportHistory){
    const links=pointers.get(report);
    let match;
    for(const line of markdown.split('\n')){
      const link=globalThis.ProjectDocs.reportMemoryCitation(line),n=link&&links.get(link.href);
      if(n&&demandIds.includes(Number(n.id))&&link.label.startsWith(n.kind==='decision'?'核对决定':'核对下一步')&&
        (!match||match.depth>n.depth))match=n;
    }
    if(match)items.push({id:match.id,version:match.version,depth:match.depth,report,mode,at:savedAt,start,end,used:!!usedForBriefing});
  }
  return {enabled:true,page,items,next:raw.length>size?page+1:null,truncated:!!root.truncated};
}
