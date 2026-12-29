// Node-only personal terminal. Never served with the browser SDK.
import {constants,open} from 'node:fs/promises';
import {createInterface} from 'node:readline/promises';
import {workspaceClient,WorkspaceClientError} from './client.mjs';

const help=`流策 · 个人工作台  node adapters/workspace/desk.mjs 命令 [参数] [--confirm]
  projects [搜索词] [偏移量]           prds 项目 [搜索词]
  sessions 项目 [偏移量]               resume 会话ID [早于回合版本]
  read 项目 文档 [版本]                analyze 项目 [筛选.json]
  save-draft 项目 [筛选.json] [补充.md] [--confirm]
  versions 项目 文档 [早于版本]        compare 项目 文档 原版本 目标版本
  create 项目 标题 正文.md             edit|append 项目 文档 版本 正文.md
  rename 项目 文档 版本 标题           archive|unarchive 项目 文档 版本
  restore 项目 文档 当前版本 [要恢复的旧版本]
  append-analysis 项目 文档 版本 [筛选.json]
  check 项目 [页码 核对版本]           检查本项目方案中的实验引用（只读）
  review 项目 文档 当前版本 引用版本 [模型 "复核问题"]
  quotes 项目 文档                    refresh 项目 文档 当前版本 引用版本
  append-turn 项目 文档 版本 会话ID 回合版本
  suggest 项目 文档 版本 行号 模型 "修改要求"
  interpret 项目 模型 "分析问题" [筛选.json]
review 默认只读新旧结果。指定模型时可单独确认解读，加 --confirm 并确认 SAVE 后只更新实验数据。
suggest、interpret 和带模型的 review 在键入 SEND 后才新建个人会话并调用模型。
sessions 查看项目的个人会话。resume 只读回看，保留草稿和下一步，不发送到模型。
save-draft 预览实验周报。加 --confirm 并键入 SAVE 后保存到个人会话，保留当时依据，无需模型。
含 AI 标记的方案仅可继续改写选中行，该行不作为已确认的事实。restore 省略旧版本时恢复上一版。
用 prds 查文档编号及版本。写操作默认仅预览，加 --confirm 后仍需本人在终端确认。
仅限自托管个人 owner。环境变量 FLOWDESK_DESK_ORIGIN（HTTPS 或本机回环）、
FLOWDESK_DESK_PASSWORD，FLOWDESK_DESK_COMPANY 默认 default。勿使用共享账号或代理密钥。`;
class InputError extends Error {}
function check(ok,message='参数有误，请用 --help 查看命令。'){if(!ok)throw new InputError(message);}
function integer(s){check(/^[1-9]\d*$/.test(s)&&Number.isSafeInteger(+s));return +s;}

// Never follow the final symlink, block on a FIFO or read past the size cap.
async function file(path,json=false){
  let handle;
  try{
    check(json?/\.json$/i.test(path):/\.(md|markdown)$/i.test(path));
    handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const stat=await handle.stat();
    check(stat.isFile()&&stat.size<=96*1024);
    const buf=Buffer.alloc(stat.size+1);
    let n=0,read;
    do{({bytesRead:read}=await handle.read(buf,n,buf.length-n));n+=read;}while(read&&n<buf.length);
    check(n===stat.size);
    const text=new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n));
    if(!json)return text;
    const data=JSON.parse(text);
    check(data&&typeof data==='object'&&!Array.isArray(data));
    return data;
  }catch{throw new InputError('请检查 UTF-8 '+(json?'JSON 筛选文件':'Markdown 正文文件')+'，限 96 KiB 普通文件。');}
  finally{await handle?.close();}
}

function personal(env,fetcher){
  const {FLOWDESK_DESK_ORIGIN:base,FLOWDESK_DESK_PASSWORD:password,FLOWDESK_DESK_COMPANY:company='default'}=env;
  const url=URL.parse(base);
  check(password&&url&&[url.origin,url.origin+'/'].includes(base)&&
    (url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)),
    '请设置个人登录环境变量，并指定 HTTPS 或本机回环服务根地址。');
  const client=workspaceClient({company,fetcher(path,options){
    const endpoint=new URL(path,url);
    check(endpoint.origin===url.origin);
    return fetcher(endpoint,{...options,redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{...options.headers,authorization:'Basic '+Buffer.from('owner:'+password).toString('base64')}});
  }});
  return {client,scope:url.origin+' · '+company};
}

export async function desk(args,{env=process.env,input=process.stdin,output=process.stdout,fetcher=fetch}={}){
  const print=(s,line=true)=>output.write(String(s).replace(/\r\n/g,'\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'�')+(line?'\n':''));
  const tty=()=>check(input.isTTY&&output.isTTY,'未写入。请在交互终端中确认。');
  const line=value=>String(value).replace(/\s+/g,' ').trim();
  function selectionLabel(s){
    const metric={cost:'消耗',imp:'曝光',click:'点击数',deep:'转化数',ctr:'CTR',cvr:'CVR',cpa:'CPA'}[s.metric]||s.metric;
    return [s.source==='external'?'外部取数':'工作区观测','第 '+s.segment+' 段',s.method==='did'?'DID':'普通实验',metric,
      s.start?s.start+' 至 '+s.through:'分段默认日期',
      s.placements?.length?'版位 '+s.placements.join('、'):'全部版位',
      s.groups?.length?'分组 '+s.groups.join('、'):'全部分组',
      s.excluded?.length?'排除 '+s.excluded.join('、'):''].filter(Boolean).map(line).join(' · ');
  }
  function showCoverage(a,historical=false){
    if(!historical&&a.message)print(a.message);
    for(const [label,c] of [['默认范围',a.defaultAnalysis?.coverage||a.coverage],['探索范围',a.selectedCoverage]]){
      if(c)print([label,c.period&&c.period.start+' 至 '+c.period.through,c.method==='did'?'基线 '+c.baselineDays+'/'+c.expected.pre+' 天':'',
        '配对 '+c.pairedDays+'/'+c.expected.post+' 天',c.pairedThrough?'数据截至 '+c.pairedThrough:'',
        c.incomplete?'有缺口':''].filter(Boolean).join(' · '));
    }
  }
  function showDiff(diff,body){
    if(diff.addedLines||diff.removedLines)print('第 '+diff.line+' 行起，移除 '+diff.removedLines+' 行，新增 '+diff.addedLines+' 行'+(diff.truncated?'（节选）':''));
    else if(body===undefined)print('正文相同');
    if(diff.removedLines)print('移除或替换的原文\n'+diff.removed);
    if(diff.addedLines&&diff.added!==body)print('新增或替换的正文\n'+diff.added);
  }
  function showRange({range,before,after,changed}){
    print('【'+(range==='default'?'默认范围':'探索性筛选')+'】');
    if(!changed)return print('当前与原引用的显示内容一致\n'+before);
    // Show a common window and caveats once. Keep at least one whole line on
    // either side of a change, even when a group or caveat was added.
    const old=before.split('\n'),now=after.split('\n');
    let start=0,end=0;
    const limit=Math.min(old.length,now.length)-1;
    while(start<limit&&old[start]===now[start])start++;
    while(start+end<limit&&old.at(-1-end)===now.at(-1-end))end++;
    if(start)print(old.slice(0,start).join('\n'));
    print('原引用\n'+old.slice(start,old.length-end).join('\n'));
    print('当前结果\n'+now.slice(start,now.length-end).join('\n'));
    if(end)print('以下内容保持不变\n'+old.slice(-end).join('\n'));
  }
  async function accept(message,word){
    tty();
    const rl=createInterface({input,output});
    try{return await rl.question(message+' 输入 '+word+' 继续 > ')===word;}
    finally{rl.close();}
  }
  const [cmd,...a]=args;
  if(!cmd||cmd==='--help')return print(help);
  const confirm=a.at(-1)==='--confirm';
  if(confirm)a.pop();
  check(!a.some(x=>x.startsWith('--')));
  const {client,scope}=personal(env,fetcher);
  const [p,id,v,x,y]=a;
  const count=(lo,hi=lo)=>check(a.length>=lo&&a.length<=hi);
  if(cmd==='projects'||cmd==='prds'){
    count(cmd==='projects'?0:1,2);
    const page=cmd==='projects'?await client.listProjects({q:p,offset:id?integer(id):0}):
      await client.listPrds({projectId:integer(p),q:id});
    for(const d of page.items)print([d.id,cmd==='prds'?'v'+d.version:d.version,d.archived?'已归档':d.state||'方案',d.title].join('\t'));
    if(!page.items.length)print('无匹配结果。');
    if(page.nextOffset!=null)print('下一页偏移量 '+page.nextOffset);
    return;
  }
  if(cmd==='sessions'||cmd==='resume'){
    count(1,2);
    check(!confirm,'回看个人会话是只读操作。');
    const format=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'medium'});
    const at=value=>Number.isFinite(Date.parse(value))?format.format(new Date(value))+' 北京时间':'时间未知';
    if(cmd==='sessions'){
      const page=await client.listThreads({projectId:integer(p),offset:id?integer(id):0});
      print(scope+' · 项目 '+p+' · 个人会话（未归档）');
      for(const item of page.items)print([item.pinned?'置顶':'',line(item.title),at(item.updatedAt),'resume '+item.id].filter(Boolean).join(' · '));
      if(!page.items.length)print('没有可见的会话。');
      if(page.nextOffset!=null)print('下一页  sessions '+p+' '+page.nextOffset);
      return;
    }
    check(/^[-\w]{1,80}$/.test(p));
    const {thread,live,turns,before}=await client.resumeThread({id:p,before:id?integer(id):undefined});
    print(scope+' · '+line(thread.title)+' · v'+thread.revision+(thread.archived?' · 已归档':''));
    for(const item of live.projects)print('项目 '+item.id+' · '+line(item.title)+(item.changed?' · 项目已有更新，请核对历史回答':''));
    for(const ref of [...live.documents,...live.files]){
      const state=ref.state==='missing'?'原版本不可用':ref.state==='updated'?'已更新至 v'+ref.latestVersion:'当前版本';
      print([ref.projectId?'文档':'个人文件',line(ref.title||ref.name||ref.id),'v'+ref.version,state].join(' · '));
    }
    const selection=thread.work.selection;
    if(selection){
      const a=live.analysis;
      print('当前核对 · 项目 '+selection.projectId+' · '+selectionLabel(selection));
      showCoverage(a);
    }
    if(thread.work.draft)print('个人草稿\n'+thread.work.draft);
    if(thread.work.nextStep)print('下一步\n'+thread.work.nextStep);
    if(!turns.length)print('本页暂无回合。');
    for(const turn of turns){
      if(turn.evidence?.kind==='analysisDraft'){
        print('实验周报 · 当时依据 · '+at(turn.createdAt)+'\n'+selectionLabel(turn.evidence.selection)+'\n'+turn.evidence.markdown);
        const check=live.draftCheck;
        print(check?.message||'暂时无法核对这份草稿。');
        if(check?.state==='changed')print('当前结果（未改动原稿）\n'+check.markdown);
        continue;
      }
      print('回合 '+turn.revision+' · '+at(turn.createdAt)+(turn.answer?' · 我的提问':' · 个人笔记')+'\n'+turn.question);
      const {analysis,selection:recorded,quoteReview}=turn.evidence||{};
      if(analysis&&recorded){
        print('当时依据 · 项目 '+recorded.projectId+' · '+selectionLabel(recorded));
        if(!live.analysis?.dataVersion)print('当前无法复核历史依据。');
        else if(analysis.dataVersion!==live.analysis.dataVersion)print('数据或口径已有变化，请重新核对。');
        showCoverage(analysis,true);
      }
      if(quoteReview)print('历史引用复核 · 重新检查请用 check '+quoteReview.target.projectId);
      if(turn.answer)print('历史回答 · '+line(turn.model)+' · 待核对'+(turn.evidence?.answerTruncated?' · 已截断':'')+'\n'+turn.answer);
    }
    if(before)print('更早的回合  resume '+p+' '+before);
    return;
  }
  const projectId=integer(p);
  if(cmd==='check'){
    count(1,3);
    check(!confirm&&a.length!==2,'只读检查不接受确认参数，翻页请沿用上次返回的页码和核对版本。');
    const page=await client.checkPrdAnalyses({projectId,page:id?integer(id):undefined,revision:v});
    const states={changed:'可预览更新',current:'已是最新',manual:'需核对',waiting:'数据不足'};
    print('项目 '+p+' · '+page.documents+' 篇方案 · 共 '+page.total+' 处引用 · 第 '+page.page+' 页');
    if(!page.total)print('没有找到带数据版本的实验引用。');
    for(const item of page.items){
      print([states[item.state]||'需核对',item.title+' ('+item.id+') v'+item.version,'第 '+item.line+' 行',
        item.segment&&('第 '+item.segment+' 段 · '+(item.method==='did'?'DID':'普通实验')),
        item.pairedDays!=null&&('配对 '+item.pairedDays+(item.expectedDays!=null?'/'+item.expectedDays:'')+' 天'),item.message].filter(Boolean).join(' · '));
      if(item.state==='changed'){
        const target=p+' '+item.id+' '+item.version+' '+item.priorVersion;
        if(item.review)print('对照  review '+target);
        print('预览  refresh '+target);
      }
    }
    if(page.next)print('下一页  check '+p+' '+page.next+' '+page.revision);
    return;
  }
  async function askModel(title,model,question,work,extra){
    tty();
    await import('../../dist/project-docs.js');
    await import('../../dist/project-passage.js');
    check(model.trim()&&model.length<=256&&question.length<=1000&&!/[\r\n]/.test(question)&&
      globalThis.ProjectPassage.candidates({body:question})[0]?.text===question.trim(),
      '请使用简短的单行问题，不含链接或凭据。');
    const ask={title,work:{projectIds:[projectId],...work},model,question,...extra};
    const {prompt,approval}=await client.previewFirst(ask);
    print('个人会话 · '+scope+' · 核对全部模型输入，勿发送敏感内容\n'+JSON.stringify(prompt,null,2));
    if(!await accept('确认发送给模型？','SEND')){print('已取消，未调用模型，未新建会话。');return;}
    print('如连接中断，请先用 sessions '+projectId+' 核对会话 '+approval.id+'，避免重复发送。');
    const {turn,id:threadId}=await client.askFirst({...ask,approval,eventId:crypto.randomUUID()});
    print('个人回答 · 会话 '+threadId+' · 回合 '+turn.revision+' · 待人工核对\n'+turn.answer);
    check(!turn.evidence?.answerTruncated,'回答不完整，不能直接引用。');
    return {type:'turn',threadId,revision:turn.revision};
  }
  if(cmd==='interpret'){
    count(3,4);
    check(v.trim()&&!confirm);
    const selection=x?await file(x,true):{};
    check(selection.projectId===undefined||selection.projectId===projectId);
    await askModel('实验解读',id,'区分观测事实、推断与证据缺口。探索口径须与默认范围一起解释，勿代替放量决策。'+v,
      {selection:{...selection,projectId}},{includeAnalysis:true});
    return;
  }
  if(cmd==='read'){
    count(2,3);
    const version=v?integer(v):(await client.listPrds({projectId})).items.find(d=>d.id===id)?.version;
    check(version,'未找到可读方案。');
    const {document}=await client.readDocument({projectId,id,version});
    check(document.kind==='方案','该文档不是项目方案。');
    return print(document.text,!!output.isTTY);
  }
  if(cmd==='versions'){
    count(2,3);
    const page=await client.listPrdVersions({projectId,id,before:v?integer(v):undefined});
    for(const d of page.items){
      const origin=d.assistant==='company'?'含公司 AI 内容':d.assistant==='local'?'含助理整理内容':'';
      print(['v'+d.version,d.current?'当前':'历史',d.updated,d.title,origin].filter(Boolean).join('\t'));
    }
    if(!page.items.length)print('没有可查看的版本。');
    if(page.before!=null)print('继续查看更早版本  versions '+p+' '+id+' '+page.before);
    return;
  }
  if(cmd==='compare'){
    count(4);
    const {from,to,diff}=await client.comparePrdVersions({projectId,id,from:integer(v),to:integer(x)});
    print('v'+from.version+' '+from.title+' → v'+to.version+' '+to.title);
    return showDiff(diff);
  }
  if(cmd==='quotes'){
    count(2);
    const {version,items}=await client.listPrdAnalyses({projectId,id});
    print('方案 '+id+' v'+version+' · 可刷新的实验分析');
    if(!items.length)print('没有保留完整原文与筛选条件的分析引用。');
    for(const item of items){
      const s=item.selection;
      print(['引用 v'+item.version,item.updated,selectionLabel(s)].join(' · '));
      print('数据版本 '+item.dataVersion+'\n预览更新  refresh '+p+' '+id+' '+version+' '+item.version);
    }
    return;
  }
  if(cmd==='save-draft'){
    count(1,3);
    const conditions=id&&/\.json$/i.test(id);
    check(!v||conditions);
    const note=conditions?v:id;
    const draft=note?await file(note):'';
    check(draft.length<=12000&&!draft.includes('\0'),'个人补充最多 12000 字。');
    const report=await client.analyzeExperiment({projectId,selection:conditions?await file(id,true):undefined});
    print(scope+' · 项目 '+p+' · 实验周报（仅本人）\n'+report.markdown);
    if(draft)print('个人草稿\n'+draft);
    if(!confirm)return print('仅预览，未保存。');
    if(!await accept('将当时的结果与补充保存到本人的会话？','SAVE'))return print('已取消。');
    print('若连接中断，先用 sessions '+p+' 核对保存结果。');
    const saved=await client.saveAnalysisDraft({report,draft,eventId:crypto.randomUUID()});
    return print('已保存个人周报草稿。回看  resume '+saved.id);
  }
  if(cmd==='analyze'){
    count(1,2);
    const result=await client.analyzeExperiment({projectId,selection:id?await file(id,true):undefined});
    return print(result.markdown||'暂无分析结果。');
  }
  const change={operation:cmd,id,version:cmd==='create'?0:integer(v)};
  const request={projectId,change};
  switch(cmd){
    case 'review':{
      check(a.length===4||a.length===6&&a[5].trim());
      if(y!==undefined||confirm)tty();
      const ref={projectId,id,version:change.version};
      const priorVersion=integer(x);
      check(priorVersion<=change.version,'请先用 check 核对引用版本。');
      const review=await client.reviewPrdAnalysis({...ref,priorVersion}).catch(onUnchanged);
      if(!review)return;
      const {target,comparison}=review;
      print(scope+' · 项目 '+p+' · '+id+' v'+v+' · 引自 v'+x+' · 第 '+comparison.segment+' 段');
      print('核对日 '+comparison.priorAsOf+' → '+comparison.asOf+'，数据日期以各范围为准。');
      for(const range of comparison.ranges)showRange(range);
      if(y!==undefined){
        const sent=await askModel('实验引用复核 · '+id,y,a[5],{documents:[ref]},{quoteReview:target});
        if(!sent)return;
      }
      if(!confirm)return print('已核对，方案未修改。');
      change.operation='refresh';
      change.priorVersion=priorVersion;
      change.reviewKey=target.reviewKey;
      break;
    }
    case 'suggest':{
      count(6);tty();
      await import('../../dist/project-docs.js');
      await import('../../dist/project-passage.js');
      const line=integer(x),ref={projectId,id,version:change.version};
      const prose=body=>globalThis.ProjectPassage.candidates({body});
      check(a[5].trim());
      const {document:d}=await client.readDocument(ref);
      const question=(d.assistant?'按要求继续改写所选行':'按要求修改摘录')+
        '，只返回替换后的单行正文，保留 Markdown 格式，不加解释或代码围栏。修改要求：'+a[5];
      check(d.kind==='方案'&&d.latestVersion===ref.version&&!d.basis&&!d.hasReferences,
        '请选择当前方案版本。含项目引用或实验快照的文档请用 edit。');
      let before,extra;
      if(d.assistant){
        const {prdRewriteLine}=await import('../../server/workspace-prd.mjs');
        before=prdRewriteLine(d.text,line);
        check(before,'请仅选择唯一的普通正文行，跳过分析快照、引用、代码和敏感内容。');
        print('该方案含助理或 AI 生成内容。仅改写第 '+line+' 行，原句不作为已确认事实。');
        extra={rewrite:{...ref,line}};
      }else{
        before=d.text.split(/\r?\n/)[line-1];
        check(prose(d.text).some(row=>row.line===line)&&d.text.indexOf(before)===d.text.lastIndexOf(before),
          '请选择当前方案中唯一、可摘录的正文行。');
        extra={excerpt:{type:'document',...ref,lines:[line]}};
      }
      const source=await askModel('方案改写 · '+id,y,question,{documents:[ref]},extra);
      if(!source)return;
      change.operation='replace';change.before=before;
      request.source=source;
      break;
    }
    case 'create':count(3);delete change.id;change.title=id;change.body=await file(v);break;
    case 'edit':case 'append':count(4);change[cmd==='edit'?'body':'text']=await file(x);break;
    case 'rename':count(4);change.title=x;break;
    case 'restore':
      count(3,4);
      if(x!==undefined){
        change.priorVersion=integer(x);
        check(change.priorVersion<change.version,'请选择早于当前版本的方案。');
      }
      break;
    case 'refresh':
      count(4);
      change.priorVersion=integer(x);
      check(change.priorVersion<=change.version,'请先用 quotes 核对引用版本。');
      break;
    case 'archive':case 'unarchive':count(3);break;
    case 'append-analysis':count(3,4);change.operation='append';request.source={type:'analysis',...(x?{selection:await file(x,true)}:{})};break;
    case 'append-turn':count(5);change.operation='append';request.source={type:'turn',threadId:x,revision:integer(y)};break;
    default:check(false);
  }
  function onUnchanged(error){
    if((cmd==='review'||cmd==='refresh')&&error instanceof WorkspaceClientError&&error.status===409&&
      error.message==='当前分析已是最新结果，无需更新。'){
      print('当前分析已是最新结果，无需更新。');
      return;
    }
    throw error;
  }
  const proposal=await client.previewPrd(request).catch(onUnchanged);
  if(!proposal)return;
  const {preview:d,approval}=proposal;
  print('预览 '+scope+' · 项目 '+p+' · '+cmd+' · '+d.id+' v'+d.version+' '+d.title);
  if(cmd==='review')print('仅保存本次核对的实验结果，保留原备注，不写入模型回答。');
  if(cmd==='refresh')print('仅更新来自 v'+change.priorVersion+' 的分析引用，保留原筛选条件。');
  if(cmd==='restore'&&change.priorVersion)print('按 v'+change.priorVersion+' 的内容生成新版本，保留历史。');
  if(d.previousTitle&&d.previousTitle!==d.title)print('原标题 '+d.previousTitle);
  showDiff(d.diff,d.body);
  print('修改后全文\n'+d.body);
  if(!confirm)return print('仅预览，未写入方案。');
  if(!await accept('确认写入项目 '+p+' 的 '+d.id+'？','SAVE'))return print('已取消。');
  const saved=await client.applyPrd({...request,approval,confirmed:true,eventId:crypto.randomUUID()});
  print('已保存 '+saved.id+' v'+saved.version);
}

if(import.meta.main)desk(process.argv.slice(2)).catch(error=>{
  const status=error instanceof WorkspaceClientError?error.status:0;
  console.error(error instanceof InputError?error.message:status===409?'版本或状态已变化，请重新读取后预览。':
    '操作未完成'+(status?' (HTTP '+status+')':'')+'，请核对权限、输入和服务端状态。');
  process.exitCode=1;
});
