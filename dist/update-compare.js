'use strict';
globalThis.FlowUpdateCompare=function(data,base){
  const isSha=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
  const prefix='https://api.github.com/repos/Rexhu002/flux-demand/compare/'+base+'...';
  const head=data.url?.startsWith(prefix)?data.url.slice(prefix.length):'';
  if(!isSha(head)||data.base_commit?.sha!==base||data.merge_base_commit?.sha!==base||
     !['ahead','identical'].includes(data.status)||data.behind_by!==0)
    throw Error('比较结果与基准不匹配、已分叉或未使用固定 SHA。');
  if(!Array.isArray(data.files)||!Array.isArray(data.commits)||!Number.isSafeInteger(data.total_commits)||
     data.ahead_by!==data.total_commits||data.total_commits<0||data.commits.length>data.total_commits||
     (head===base ? data.total_commits!==0 : data.commits.at(-1)?.sha!==head))
    throw Error('缺少完整的比较元数据，请获取未分页的原始 Compare JSON 或改用镜像。');
  const files=data.files.flatMap(f=>{
    if(!f.filename||(f.status==='renamed'&&!f.previous_filename)) throw Error('比较结果缺少文件名。');
    return f.previous_filename?[f.previous_filename,f.filename]:[f.filename];
  });
  return {head,count:data.total_commits,commits:data.commits.map(c=>c.sha.slice(0,7)+' '+c.commit.message.split('\n')[0]),
    files,filesComplete:data.files.length<300};
};
