// Node 24. Fixed routes only. Credentials never occur in arguments, output or diagnostics.
import {projectClient} from './client.mjs';
import {validateProjectAnalysis} from './contract.mjs';

const help={
  schemaVersion:1,command:'node adapters/project/cli.mjs',
  read:['capabilities','projects [page] [--all]','context id [--memory] [--materials] [--sids]',
    'question-decisions id receipt key [page revision [thread version [--notes]]]',
    'decision-followup [id] [--start] [--notes] [--impact] (omit --start to read checkpoint from stdin)',
    'cited-versions id thread version [page revision]',
    'lineage id [page]','handover id [page]','impact id thread version [page]','citations id [page]','references id [page]','reference-checks id [page revision]',
    'digest [page]','review-brief [page revision | --all]','review-changes --start','review-daily --start','review-inbox --start','inspect id','review id [--leads]','materials id [revision]',
    'review-trace id [revision [thread version] [--notes] [--pin traceRevision]]','note id thread version','changes id thread version','questions id [page]','question id receipt [key]','attention id [page revision]','history id [page] [focusReceipt]','evidence id receipt'],
  jsonStdin:['review-changes','review-daily','review-inbox','correction-preview id [page]','validate id','submit id','observe id','propose id'],
  environment:['LOCAL_FLOWDESK_URL','LOCAL_FLOWDESK_COMPANY','LOCAL_FLOWDESK_TOKEN'],
  reviewInboxEnvironment:['LOCAL_FLOWDESK_READER'],
  localInbox:{command:'review-inbox --local [--start | --apply]',environment:['LOCAL_FLOWDESK_INBOX_DIR']}
};
function fail(code,message){throw Object.assign(new Error(message),{cliCode:code});}
function args(ok){if(!ok)fail('INVALID_ARGUMENT','请按 --help 使用固定命令和项目编号。');}
const project=id=>/^[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id));
const receipt=id=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
function page(value='1'){
  args(/^[1-9]\d{0,5}$/.test(value));return Number(value);
}
const formats={
  project:[24,'须为 JSON 对象，demandId 字符串必须与命令中的项目一致。'],
  checkpoint:[64,'请从标准输入提供上次的 checkpoint 对象。'],
  inbox:[96,'请提供上次的 state 和可选的 action。'],
  action:[4,'请提供本次处理的 demandId、ticket、op 和可选的 until。']
};
async function input(id,kind='project'){
  const [limit,hint]=formats[kind];
  if(process.stdin.isTTY)fail('INPUT_REQUIRED','请从标准输入提供一条 JSON。');
  const chunks=[];
  let bytes=0,data;
  for await(const chunk of process.stdin){
    bytes+=chunk.length;
    if(bytes>limit*1024)fail('TOO_LARGE','仅接受 '+limit+' KiB 以内的 JSON。');
    chunks.push(chunk);
  }
  try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{}
  if(!data||typeof data!=='object'||Array.isArray(data)||kind==='project'&&data.demandId!==id)
    fail('INVALID_INPUT',hint);
  return data;
}
// Keep lists small. Fetch the full immutable receipt with evidence when needed.
function index({id,demandId,demandVersion,segment,question,generatedAt,skill,sourceLabel,provenance,
                scope,eligibleDays,coveredDays,status,historical,currentAttempt}){
  return {id,demandId,demandVersion,segment,question,generatedAt,skill,sourceLabel,
    provider:provenance.provider,coverage:provenance.coverage,dataThrough:provenance.dataThrough,
    scope,eligibleDays,coveredDays,status,historical,currentAttempt};
}
async function execute([cmd,id,...rest]){
  if(!cmd||cmd==='--help')return help;
  let client;
  try{
    client=projectClient({url:process.env.LOCAL_FLOWDESK_URL,company:process.env.LOCAL_FLOWDESK_COMPANY,
      token:process.env.LOCAL_FLOWDESK_TOKEN,reviewReader:process.env.LOCAL_FLOWDESK_READER});
  }catch{fail('CONFIG_REQUIRED','请配置自托管流策地址、公司和独立应用令牌。');}
  if(cmd==='capabilities'){args(!id);return client.capabilities();}
  if(cmd==='digest'){args(!rest.length);return client.digest({page:page(id)});}
  if(cmd==='review-inbox'&&id==='--local'){
    args(!rest.length||rest.length===1&&['--start','--apply'].includes(rest[0]));
    const {localInbox}=await import('./review-local.mjs');
    const options=rest[0]==='--apply'?{action:await input(null,'action')}:{start:rest[0]==='--start'};
    return localInbox(client,process.env.LOCAL_FLOWDESK_INBOX_DIR,options);
  }
  if(cmd==='review-inbox'){
    args(!rest.length&&(id===undefined||id==='--start'));
    const request=id==='--start'?{start:true}:await input(null,'inbox');
    if(id===undefined)args(Object.hasOwn(request,'state'));
    return client.reviewInbox(request);
  }
  if(cmd==='review-changes'||cmd==='review-daily'){
    args(!rest.length&&(id===undefined||id==='--start'));
    const read=cmd==='review-daily'?client.reviewDaily:client.reviewChanges;
    return id==='--start'?read():read(await input(null,'checkpoint'));
  }
  if(cmd==='review-brief'){
    if(id==='--all'){args(!rest.length);return client.reviewBriefAll();}
    args(!id&&!rest.length||!!id&&rest.length===1&&/^[a-f0-9]{64}$/.test(rest[0]));
    return client.reviewBrief({page:page(id),revision:rest[0]});
  }
  if(cmd==='decision-followup'){
    const values=id===undefined?[]:[id,...rest],project=values[0]?.startsWith('--')?undefined:values.shift();
    args(new Set(values).size===values.length&&values.every(k=>['--start','--notes','--impact'].includes(k)));
    const impactToken=values.includes('--impact')?process.env.LOCAL_FLOWDESK_IMPACT_TOKEN:undefined;
    if(values.includes('--impact')&&(!impactToken||impactToken===process.env.LOCAL_FLOWDESK_TOKEN))
      fail('CONFIG_REQUIRED','请单独配置引用读取应用的 LOCAL_FLOWDESK_IMPACT_TOKEN。');
    return client.decisionFollowup({id:project,notes:values.includes('--notes'),impactToken,
      checkpoint:values.includes('--start')?undefined:await input(null,'checkpoint')});
  }
  if(cmd==='projects'){
    const all=id==='--all'||rest[0]==='--all';
    args(!rest.length||id!=='--all'&&rest.length===1&&rest[0]==='--all');
    return client.projectPage(page(id==='--all'?undefined:id),all?null:'实验中');
  }
  args(project(id));
  if(cmd==='context'){
    args(rest.every(x=>['--memory','--materials','--sids'].includes(x))&&new Set(rest).size===rest.length);
    const info=await client.context(id);
    for(const key of ['memory','materials']){
      if(!rest.includes('--'+key))delete info[key];
      else if(!Object.hasOwn(info,key))fail('MISSING_GRANT','当前应用没有请求的项目读取权限。');
    }
    for(const a of info.experiment?.arms||[]){
      if(!rest.includes('--sids'))delete a.sids;
      else if(!a.sids)fail('MISSING_GRANT','当前应用没有 SID 读取权限。');
    }
    return info;
  }
  if(['lineage','handover','citations','references'].includes(cmd)){
    args(rest.length<=1&&page(rest[0])<=100000);
    return client[cmd](id,page(rest[0]));
  }
  if(cmd==='inspect'){args(!rest.length);return client.inspect(id);}
  if(cmd==='review-trace'){
    const revision=rest.shift();
    const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
    args(revision===undefined||digest(revision));
    let note,traceRevision;
    if(rest.length&&rest[0]!=='--notes'&&rest[0]!=='--pin'){
      args(/^[\w-]{1,80}$/.test(rest[0])&&project(rest[1]));
      note={id:rest.shift(),version:Number(rest.shift())};
    }
    const notes=rest[0]==='--notes';
    if(notes)rest.shift();
    if(rest.length){
      args(rest.length===2&&rest[0]==='--pin'&&digest(rest[1]));
      traceRevision=rest[1];
    }
    return client.reviewTrace(id,{revision,note,notes,traceRevision});
  }
  if(cmd==='materials'){
    args(!rest.length||rest.length===1&&/^[a-f0-9]{64}$/.test(rest[0]));
    return client.reviewMaterials(id,rest[0]);
  }
  if(cmd==='review'){
    args(!rest.length||rest.length===1&&rest[0]==='--leads');
    return rest.length?client.reviewLeads(id):client.readReview(id);
  }
  if(cmd==='impact'){
    args([2,3].includes(rest.length)&&/^[\w-]{1,80}$/.test(rest[0])&&project(rest[1])&&page(rest[2])<=100000);
    return client.impact(id,rest[0],Number(rest[1]),page(rest[2]));
  }
  if(cmd==='cited-versions'){
    const [thread,version,number,revision]=rest;
    args([2,4].includes(rest.length)&&/^[\w-]{1,80}$/.test(thread)&&project(version)&&
      (rest.length===2||page(number)<=100000&&/^[a-f0-9]{64}$/.test(revision)));
    return client.citedVersions(id,thread,Number(version),{page:page(number),revision});
  }
  if(cmd==='note'||cmd==='changes'){
    args(rest.length===2&&/^[\w-]{1,80}$/.test(rest[0])&&project(rest[1]));
    return client[cmd==='note'?'note':'decisionReview'](id,rest[0],Number(rest[1]));
  }
  if(cmd==='question-decisions'){
    const [head,key,number,revision,thread,version,flag]=rest;
    args([2,4,6,7].includes(rest.length)&&receipt(head)&&/^[a-f0-9]{64}$/.test(key)&&
      (rest.length===2||/^[a-f0-9]{64}$/.test(revision))&&
      (rest.length<6||/^[\w-]{1,80}$/.test(thread)&&project(version))&&
      (rest.length<7||flag==='--notes'));
    return client.questionDecisions(id,{receipt:head,key,page:page(number),revision,
      ...(thread?{note:{id:thread,version:Number(version)}}:{}),notes:flag==='--notes'});
  }
  if(cmd==='attention'||cmd==='reference-checks'){
    args(!rest.length||rest.length===2&&/^[0-9a-f]{64}$/.test(rest[1]));
    const number=page(rest[0]);
    args(cmd==='attention'||number<=100000);
    return (cmd==='attention'?client.attention:client.referenceChecks)(id,{page:number,revision:rest[1]});
  }
  if(cmd==='questions'||cmd==='question'){
    const one=cmd==='question';
    args(one?rest.length>=1&&rest.length<=2&&receipt(rest[0])&&(rest.length===1||/^[0-9a-f]{64}$/.test(rest[1])):rest.length<=1);
    const result=one?await client.question(id,rest[0],rest[1]):await client.questions(id,page(rest[0]));
    return {...result,items:result.items.map(q=>({...q,latestAttempt:index(q.latestAttempt)}))};
  }
  if(cmd==='history'){
    args(rest.length<=2&&(rest.length<2||receipt(rest[1])));
    const result=await client.history(id,{page:page(rest[0]),focus:rest[1]});
    return {...result,items:result.items.map(index)};
  }
  if(cmd==='evidence'){args(rest.length===1&&receipt(rest[0]));return client.evidence(id,rest[0]);}
  if(cmd==='correction-preview'){
    args(rest.length<=1);
    const number=page(rest[0]);
    return client.correctionPreview(id,await input(id),number);
  }
  args(!rest.length&&help.jsonStdin.includes(cmd+' id'));
  const body=await input(id);
  if(cmd==='observe'){
    args(Object.keys(body).every(k=>['demandId','type','sourceId','version','occurredAt','summary'].includes(k)));
    return client.observation({...body,generated:true});
  }
  if(cmd==='propose'){
    args(Object.keys(body).every(k=>['demandId','eventId','action','values','occurredAt'].includes(k))&&
      ['demand.status','experiment.groups','schedule.update'].includes(body.action));
    return client.propose(body);
  }
  const snapshot=await client.context(id);
  if(cmd==='validate')return {valid:true,...validateProjectAnalysis(body,snapshot)};
  return client.analysis(snapshot,body);
}

try{
  process.stdout.write(JSON.stringify(await execute(process.argv.slice(2)))+'\n');
}catch(error){
  const status=error.status||error.agentStatus;
  const hint={401:'核对应用令牌和启用状态。',403:'缺少此操作的授权。',404:'项目、手记版本或回执不存在，或当前授权不可见。',
    409:'先核对版本及幂等键，不要直接替换版本。',410:'来源已过期。',422:'请核对协议和业务范围。',429:'请稍后按原请求重试。'};
  // Never print the request, adapter URL, raw server error or stack trace.
  const code=error.cliCode||(status?'HTTP_'+status:'REQUEST_FAILED');
  const message=error.cliCode||error.agentStatus?error.message:hint[status]||'请求未完成，请核对本地输入、连接和授权。';
  process.stderr.write(JSON.stringify({code,status,message})+'\n');
  process.exitCode=1;
}
