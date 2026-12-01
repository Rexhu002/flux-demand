'use strict';

const toolboxKey='flowdesk-tool-links-v1';
const suggestedTools=[
  {id:'query',name:'数据查询',icon:'search'},
  {id:'platform',name:'实验平台',icon:'target'},
  {id:'docs',name:'策略文档',icon:'docs'}
];
const builtinTools=[
  {name:'新建需求',icon:'plus',open:()=>form()},
  {name:'导入经营日报',icon:'bid',open:()=>{view.nav='经营监控';render();revenueImportDialog();}},
  {name:'录入实验日报',icon:'chart',open:()=>{view.nav='实验数据';render();dailyForm(selectedExperiment);}},
  {name:'公司工作说明',icon:'docs',open:showCompanyProfile},
  {name:'生成工作报告',icon:'docs',open:()=>{view.nav='工作报告';render();}}
];

function toolUrl(value){
  try{
    const url=new URL(value);
    if(['http:','https:'].includes(url.protocol)&&url.hostname&&!url.username&&!url.password)return url;
  }catch{}
  return null;
}
function readTools(){
  const data=databaseRecords('tools');
  return data.filter(t=>t && typeof t.name==='string' && t.name.trim() &&
    typeof t.id==='string' && toolUrl(t.url));
}
function renderToolbox(){
  const saved=readTools();
  const cards=[...suggestedTools.map(s=>({...s,...saved.find(t=>s.id===t.id)})),
    ...saved.filter(t=>!suggestedTools.some(s=>s.id===t.id))];
  const builtins=builtinTools.map((tool,i)=>'<button class="toolcard tool-action" data-builtin="'+i+'"><span class="tool-icon">'+icon(tool.icon)+'</span><b>'+tool.name+'</b></button>').join('');
  const custom=cards.map(tool=>{
    const id=esc(tool.id),name=esc(tool.name),mark='<span class="tool-icon">'+icon(tool.icon||'panel')+'</span>';
    if(!tool.url)return '<button class="toolcard tool-placeholder" data-tool-edit="'+id+'">'+mark+'<span><b>'+name+'</b><small>配置入口</small></span></button>';
    const url=toolUrl(tool.url);
    return '<div class="toolcard"><a class="tool-open" target="_blank" rel="noopener noreferrer" href="'+esc(url.href)+'">'+mark+'<span><b>'+name+'</b><small>'+esc(url.host)+'</small></span></a><button class="tool-edit" data-tool-edit="'+id+'" aria-label="编辑'+name+'入口">编辑</button></div>';
  }).join('');
  $('#toolbox').innerHTML='<section class="pool tool-section"><h2>常用操作</h2><div class="tool-grid">'+builtins+'</div></section><section class="pool tool-section"><h2>联调演示</h2><a class="tool-demo-link" href="/?demo=hive"><span class="tool-icon">'+icon('panel')+'</span><span><b>模拟 Hive 与 Agent</b><small>查看经营分区、SID 实验日报与诊断结果</small></span></a></section>'+
    '<section class="pool tool-section"><header><h2>自定义工具</h2><button class="outline" data-tool-edit="">'+icon('plus')+'添加入口</button></header><div class="tool-grid">'+custom+'</div></section>'+(demoMode?'':databaseControls());
}
function editTool(id){
  const item=readTools().find(t=>t.id===id),preset=suggestedTools.find(t=>t.id===id);
  openDialog(dhead(item?'编辑工具入口':'配置工具入口')+'<form id="tool-form" data-tool-key="'+esc(id)+'"><div class="dbody"><label class="field">入口名称<input name="name" required maxlength="60" value="'+esc(item?.name??preset?.name??'')+'"></label>'+
    '<label class="field">工具链接<input name="url" type="url" required placeholder="https://" value="'+esc(item?.url??'')+'"></label>'+(demoMode?'<p class="exp-note">演练中的工具入口仅本次有效，刷新后还原。</p>':'')+'<p class="exp-error" role="alert"></p></div><div class="actions">'+
    (item?'<button type="button" class="outline left" data-tool-remove="'+esc(id)+'">移除入口</button>':'')+
    '<button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">保存入口</button></div></form>');
}
async function persistTools(items){
  try {await writeCollections({tools:items});}
  catch(error){dialog.querySelector('.exp-error').textContent=error.message;return false;}
  dialog.close();renderToolbox();return true;
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-builtin],[data-tool-edit],[data-tool-remove]');
  if(!b)return;
  if('builtin' in b.dataset)builtinTools[Number(b.dataset.builtin)]?.open();
  else if('toolEdit' in b.dataset)editTool(b.dataset.toolEdit);
  else if(await persistTools(readTools().filter(t=>t.id!==b.dataset.toolRemove)))toast('入口已移除');
});
document.addEventListener('submit',async e=>{
  const f=e.target;
  if(f.id!=='tool-form')return;
  e.preventDefault();
  const fd=new FormData(f),name=String(fd.get('name')??'').trim(),url=toolUrl(String(fd.get('url')??'').trim());
  if(!name||!url){f.querySelector('.exp-error').textContent='请填写名称和有效的 HTTP 或 HTTPS 链接。';return;}
  const id=f.dataset.toolKey||crypto.randomUUID(),items=readTools();
  const index=items.findIndex(t=>t.id===id);
  const entry={id,name,url:url.href};
  if(index<0)items.push(entry);else items[index]=entry;
  if(await persistTools(items))toast('工具入口已保存');
});
