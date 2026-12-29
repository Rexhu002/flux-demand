// Stateless client for the signed-in user's workspace. In Node inject a
// fetcher bound to one trusted origin and one user session. No app tokens,
// cross-origin URLs, history cache, model dispatch on preview, or retries.
export class WorkspaceClientError extends Error {
  constructor(message,code,status=0){
    super(message);
    this.name='WorkspaceClientError';
    this.status=status;
    this.code=code;
  }
}

function invalid(){
  throw new WorkspaceClientError('请检查公司、操作、版本和请求参数。','invalid_input');
}
function fields(input,allowed){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!allowed.includes(k)))invalid();
  // Pick fields in a stable order, including when an event is retried manually.
  return Object.fromEntries(allowed.filter(k=>Object.hasOwn(input,k)&&input[k]!==undefined).map(k=>[k,input[k]]));
}

export function workspaceClient({company='default',fetcher=fetch}={}){
  if(typeof company!=='string'||!/^[\w.:@-]{1,128}$/.test(company)||typeof fetcher!=='function')invalid();
  async function request(endpoint,params={},body,download=false){
    const query=new URLSearchParams({company});
    for(const [key,value] of Object.entries(params)){
      if(!['string','number','boolean'].includes(typeof value))invalid();
      query.set(key,typeof value==='boolean'?Number(value):value);
    }
    const options={method:body?'POST':'GET',mode:'same-origin',credentials:'same-origin',redirect:'error',
      cache:'no-store',referrerPolicy:'no-referrer',headers:{accept:download?'application/octet-stream':'application/json'}};
    if(body){
      options.headers['content-type']='application/json';
      try{options.body=JSON.stringify(body);}catch{invalid();}
    }
    let response;
    try{response=await fetcher('/api/workspace-'+endpoint+'?'+query,options);}
    catch{throw new WorkspaceClientError('连接中断，请先核对服务端进度。','network_error');}
    const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if(response.ok&&download&&type==='application/octet-stream')return response;
    let result;
    if(type==='application/json'){
      try{result=await response.json();}catch{/* Never include an upstream response body in errors. */}
    }
    if(!response.ok){
      const message=typeof result?.error==='string'?result.error:'流策请求未完成。';
      throw new WorkspaceClientError(message,'http_error',response.status);
    }
    if(download||!result||typeof result!=='object'||Array.isArray(result))
      throw new WorkspaceClientError('流策响应格式有误。','invalid_response',response.status);
    return result;
  }

  const page=['q','limit','offset'];
  const projects=[...page,'mine','projectId'];
  const turn=['model','question','includeHistory','includeDraft','includeNextStep','includeAnalysis','excerpt','rewrite','quoteReview'];
  const post=async(endpoint,op,input,allowed)=>request(endpoint,{}, {op,...fields(input,allowed)});
  const positive=n=>Number.isSafeInteger(n)&&n>0;
  const docId=id=>typeof id==='string'&&/^[-a-zA-Z0-9_]{1,64}$/.test(id)&&id!=='new';
  const project=(input,allowed)=>{
    const data=fields(input,['projectId',...allowed]);
    if(!positive(data.projectId))invalid();
    return data;
  };
  const reviewTarget=(input,requireKey)=>{
    const data=project(input,['id','version','priorVersion','reviewKey']);
    if(!docId(data.id)||!positive(data.version)||!positive(data.priorVersion)||data.priorVersion>data.version||
      (requireKey||data.reviewKey!==undefined)&&(typeof data.reviewKey!=='string'||!/^[a-f0-9]{64}$/.test(data.reviewKey)))invalid();
    return data;
  };
  const prdView=async(view,input,params=[])=>{
    const data=project(input,['id',...params]);
    if(!docId(data.id)||view==='compare'&&(!positive(data.from)||!positive(data.to))||
      data.limit!==undefined&&!positive(data.limit)||data.before!==undefined&&!positive(data.before))invalid();
    return request('prds',{view,...data});
  };
  const prd=async(op,input)=>{
    const data=project(input,['change','source',...(op==='apply'?['approval','confirmed','eventId']:[])]);
    if(!data.change||typeof data.change!=='object'||Array.isArray(data.change))invalid();
    if(op==='apply'&&(data.confirmed!==true||typeof data.eventId!=='string'||!data.eventId.trim()||
      !data.approval||typeof data.approval!=='object'||Array.isArray(data.approval)||!Object.keys(data.approval).length))invalid();
    return request('prds',{}, {op,...data});
  };
  const validApproval=a=>typeof a?.id==='string'&&/^[a-f0-9-]{36}$/.test(a.id)&&positive(a.issuedAt)&&
    typeof a.token==='string'&&/^[a-f0-9]{64}$/.test(a.token);
  const thread=async(op,input,allowed=[],first=false)=>{
    const body=fields(input,[...(first?['title','work']:['id','revision']),...allowed]);
    if(first){
      if(body.includeHistory)invalid();
      body.opening={title:body.title,work:body.work};
      delete body.title;
      delete body.work;
      if(op==='ask'){
        const approval=fields(body.approval,['id','issuedAt','token']);
        if(!validApproval(approval))invalid();
        Object.assign(body,approval,{revision:1});
        delete body.approval;
      }
    }
    if((!first||op!=='preview')&&(!body.id||!positive(body.revision)))invalid();
    if(op==='ask'&&(!body.token||!body.eventId)||op==='note'&&!body.eventId)invalid();
    if(body.quoteReview!==undefined){
      if(body.rewrite!==undefined||body.excerpt!==undefined||body.includeHistory||body.includeDraft||
        body.includeNextStep||body.includeAnalysis)invalid();
      body.quoteReview=reviewTarget(body.quoteReview,true);
    }
    if(body.rewrite!==undefined){
      const ref=project(body.rewrite,['id','version','line']);
      if(!docId(ref.id)||!positive(ref.version)||!positive(ref.line)||body.excerpt!==undefined||
        body.includeHistory||body.includeDraft||body.includeNextStep||body.includeAnalysis)invalid();
      body.rewrite=ref;
    }
    const result=await request('threads',{}, {op,...body});
    if(first&&op==='preview'&&(!validApproval(result.approval)||!result.prompt))
      throw new WorkspaceClientError('此服务未返回首轮预览，请核对版本。','invalid_response');
    return first&&op==='ask'?{...result,id:body.id}:result;
  };
  const file=async({id,version}={},download=false)=>{
    if(!id||!Number.isSafeInteger(version)||version<1)invalid();
    return request('files',{id,version,...(download?{view:'download'}:{})},undefined,download);
  };
  return {
    listProjects:async(filters={})=>request('projects',fields(filters,projects)),
    listDocuments:async(filters={})=>request('projects',{view:'documents',...fields(filters,projects)}),
    readDocument:async({projectId,id,version}={})=>request('projects',{view:'document',projectId,id,version}),
    listPrds:async input=>request('prds',project(input,['q'])),
    listPrdVersions:input=>prdView('versions',input,['limit','before']),
    comparePrdVersions:input=>prdView('compare',input,['from','to']),
    reviewPrdAnalysis:async input=>{
      const pick=reviewTarget(input,false);
      const result=await request('prds',{view:'analysis-review',...pick});
      // Do not continue unpinned if an older service ignored the view.
      const target=result.target;
      if(!target||typeof target.reviewKey!=='string'||!/^[a-f0-9]{64}$/.test(target.reviewKey)||
        Object.keys(pick).some(k=>target[k]!==pick[k])||!Array.isArray(result.comparison?.ranges)||!result.comparison.ranges.length)
        throw new WorkspaceClientError('未能核对原引用及数据版本，请重新检查。','invalid_response');
      return result;
    },
    listPrdAnalyses:input=>prdView('analyses',input),
    checkPrdAnalyses:async input=>{
      const data=project(input,['page','revision']);
      if(data.page!==undefined&&(!positive(data.page)||data.page>10000)||
        (data.page>1||data.revision!==undefined)&&(typeof data.revision!=='string'||!/^[a-f0-9]{64}$/.test(data.revision)))invalid();
      return request('prds',{view:'analysis-checks',...data});
    },
    analyzeExperiment:async input=>request('analysis',{},project(input,['selection'])),
    // Never post client-rendered numbers or Markdown as historical evidence.
    saveAnalysisDraft:async input=>{
      const {report,eventId,draft}=fields(input,['report','eventId','draft']);
      if(!positive(report?.projectId)||!report.projectVersion||report.selection?.projectId!==report.projectId||
        !report.analysis?.asOf||!report.analysis.dataVersion||typeof eventId!=='string'||!/^[-\w]{1,80}$/.test(eventId)||
        draft!==undefined&&(typeof draft!=='string'||draft.length>12000||draft.includes('\0')))invalid();
      const {projectId,projectVersion,selection,analysis:{dataVersion,asOf}}=report;
      const saved=await request('threads',{}, {op:'saveAnalysisDraft',projectId,projectVersion,selection,dataVersion,asOf,eventId,draft});
      if(typeof saved.id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(saved.id)||!positive(saved.revision)||typeof saved.replayed!=='boolean')
        throw new WorkspaceClientError('请按项目回看个人草稿，核对保存状态。','invalid_response');
      return saved;
    },
    // Show the proposed document and diff before asking for confirmation.
    // Pass the original input, matching approval and one stable eventId on apply.
    previewPrd:input=>prd('preview',input),
    applyPrd:input=>prd('apply',input),
    listFiles:async(filters={})=>request('files',fields(filters,[...page,'id'])),
    readFile:ref=>file(ref),
    downloadFile:ref=>file(ref,true), // Response, including attachment and media-type headers
    saveFile:input=>post('files','save',input,['id','baseVersion','name','kind','text','base64']),
    deleteFile:input=>post('files','delete',input,['id','baseVersion']),
    listThreads:async(filters={})=>request('threads',fields(filters,[...page,'projectId','archived','unavailable'])),
    resumeThread:async(input)=>{
      const params=fields(input,['id','before','limit']);
      if(!params.id)invalid();
      return request('threads',params);
    },
    createThread:(input={})=>post('threads','create',input,['title','work']),
    updateThread:input=>thread('update',input,['title','pinned','archived','work']),
    deleteThread:input=>thread('delete',input),
    note:input=>thread('note',input,['eventId','question']),
    // Display preview.prompt first. Only after the person confirms, call
    // ask with the same input, preview.token and a fresh stable eventId.
    // New conversation: no creation on preview. Confirm the prompt and
    // pass approval with the unchanged opening, never retry automatically.
    previewFirst:input=>thread('preview',input,turn,true),
    askFirst:input=>thread('ask',input,[...turn,'approval','eventId'],true),
    preview:input=>thread('preview',input,turn),
    ask:input=>thread('ask',input,[...turn,'token','eventId'])
  };
}
