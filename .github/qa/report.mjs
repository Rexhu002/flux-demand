// Generate an offline report with relative images, and a GitHub job summary.
// Comparison is optional and never part of the release gate.
import {readFileSync,writeFileSync,existsSync,appendFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
const dir=resolve(process.argv[2]||'outputs/qa');
mkdirSync(dir,{recursive:true});
const json=file=>file&&existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;
const year=json(join(dir,'year.json')),ui=json(join(dir,'ui/screens.json'));
const passed=year?.ok&&ui?.ok;
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const steps={
  home:'首页与实验摘要',projects:'在办项目与最近安排',evidence:'需求结论与引用',diagnostics:'逐日核对',pool:'需求池',filters:'多选与刷新保留',create:'新建需求',batch:'批量编辑预览',demand:'需求详情',
  kanban:'需求看板',gantt:'甘特排期',feedback:'反馈列表','new-feedback':'记录会议反馈',experiment:'实验目录与默认分析',ordinary:'普通实验',impact:'异常日排除前后',
  did:'外部数据与 DID','did-reopen':'复核多版位 DID 快照',citation:'引用到工作报告',reports:'日报',weekly:'周报',history:'报告历史',assistant:'工作助理',
  monitor:'经营监控',board:'数据看板',dates:'自定义查询日期',tools:'工具箱',data:'数据源状态',datasets:'数据集目录',
  schedules:'取数调度',settings:'分析规则',access:'成员与权限',bay:'海湾蓝',iris:'雾藤紫',amber:'琥珀砂'
};
const names={home:'首页',work:'需求空间',reporting:'报告工作区',reportIndex:'报告索引',reportBody:'单份报告',
  memberList:'成员列表视图',memberExperiment:'成员实验详情',audit:'审计分页',edit:'常规实验编辑',editYear:'全年实验编辑'};
const widths=[...new Set((ui?.screens||[]).map(s=>s.width))];
const pictures=ui?.screens||[],seed=year?.seed||{},metrics=year?.metrics||[];
let previous;
try{
  const prev=json(process.argv[3]);
  if(prev?.ok&&prev.schemaVersion===year?.schemaVersion&&Array.isArray(prev.metrics)&&
    ['demands','sidObservations','auditEvents','reportHistory','boardViews','members'].every(k=>prev.seed?.[k]===seed[k]))previous=prev.metrics;
}catch{/* A missing or unreadable historical artifact must not break this run. */}
const headers=['路径','连接','中位 ms','P95 ms','上次中位 ms','中位变化','响应 B','提交 B'];
const rows=metrics.map(m=>{
  const last=previous?.find(p=>p?.name===m.name&&p.connection===m.connection&&Number.isFinite(p.medianMs)&&p.medianMs>0);
  const diff=last?100*(m.medianMs/last.medianMs-1):null;
  return [names[m.name]||m.name,m.connection==='fresh'?'新建':'复用',m.medianMs,m.p95Ms,last?.medianMs??'—',last?(diff>0?'+':'')+diff.toFixed(1)+'%':'—',m.responseBytes,m.requestBytes||'—'];
});
const status=passed?'通过':'未通过或未完成';
const headline=year?.ok?[seed.demands+' 条需求',seed.experiments+' 个实验',seed.sidObservations+' 条分天观测',seed.auditEvents+' 条审计记录'].join(' · '):'年度演练未完成';
const coverage=pictures.length+' 个页面状态截图 · '+widths.length+' 种尺寸 · '+(ui?.errors?.length??0)+' 项页面异常';
const scope='串行测量本机接口至收到响应字节，未含网络、页面渲染和建连。每组首个请求单列在原始结果中，后续 9 次取中位数和 P95（等于样本最大值）。上次结果仅在相同样本规模下展示，耗时不作为发布条件。';
const md=['## 工作台自动检查 · '+status,headline,'',coverage,'',headers.join('|'),headers.map(()=>'---').join('|'),...rows.map(r=>r.join('|')),'',scope,
  '', '下载 flowdesk-verification 并解压，打开 index.html 逐页查看。', ''].join('\n');
writeFileSync(join(dir,'summary.md'),md);
if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,md);
const byWidth=widths.map((width,i)=>{
  const shots=pictures.filter(s=>s.width===width);
  const cards=shots.map((s,n)=>{
    if(!/^\d+-[a-z-]+\.png$/.test(s.file))throw Error('Invalid screenshot name');
    const label=String(n+1).padStart(2,'0')+'　'+(steps[s.name]||s.name);
    const notes=[s.modal?(s.focusInside?'弹窗内有焦点':'请核查弹窗焦点'):'',s.pageOverflow>2?'整页超宽 '+s.pageOverflow+' px':'',
      s.clipped?.length?'疑似文字裁剪 '+s.clipped.length+' 处':'',s.small?.length?'小尺寸候选 '+s.small.length+' 处':'',
      s.unnamed?.length?'待核对名称 '+s.unnamed.length+' 处':''].filter(Boolean);
    return '<article><a href="ui/'+s.file+'"><img loading="lazy" width="'+s.width+'" height="'+s.height+'" src="ui/'+s.file+'" alt="'+esc(label)+'"></a><h3>'+esc(label)+'</h3><small>'+esc(notes.join(' · ')||'已记录当前视口')+'</small></article>';
  });
  return '<details '+(!i?'open':'')+'><summary>'+width+' × '+shots[0].height+'　'+shots.length+' 个状态</summary><section>'+cards.join('')+'</section></details>';
});
const failures=[year?.failure,...(ui?.errors||[]).map(e=>e.width+' px · '+e.current+' · '+e.message)].filter(Boolean);
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>流策 · 自动化演练</title>
<style>
*{box-sizing:border-box}body{margin:auto;max-width:1320px;background:#f4f5f0;padding:24px clamp(12px,3vw,42px) 48px;color:#203a30;font:15px/1.65 system-ui,sans-serif}
header{padding:24px 32px;border-radius:16px;background:#1d4134;color:white}h1,h2,h3,p{margin:6px 0}h1{font-size:clamp(22px,4vw,32px)}h2{margin-top:28px;font-size:21px}
small{font-size:13px;color:#536459}header small{color:#ddeddf;letter-spacing:1px}pre{white-space:pre-wrap;color:#a13d27}
div{overflow:auto;border-radius:10px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;background:white}th,td{border-bottom:1px solid #e5eae1;padding:7px 14px;text-align:right;white-space:nowrap}th{background:#dfeade}th:first-child,td:first-child{text-align:left}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(350px,100%),1fr));gap:16px}article{min-width:0;background:white;padding:10px;border:1px solid #dee6dc;border-radius:10px}h3{font-size:16px;margin:5px 0 0}
img{max-width:100%;object-fit:contain;background:#f2f3ee;display:block;height:284px}summary{padding:12px 0;font-weight:650;cursor:pointer}details{border-top:1px solid #d3ddd1;margin:12px 0}
</style><header><small>流策　/　隔离演练　　${esc(year?.scope?.from)} — ${esc(year?.scope?.through)}</small>
<h1>年度数据与界面回归　${status}</h1><p>${esc(headline)}</p><p>${esc(coverage)}</p></header>
${failures.length?'<pre>'+esc(failures.join('\n'))+'</pre>':''}
<h2>01　年度业务数据</h2><p>${esc(year?.scope?.fixture)} ${esc(seed.standups)} 份日会、${esc(seed.dailyReports)} 份日报、${esc(seed.weeklyReports)} 份周报。一个实验含全年数据，其余 299 个各覆盖 28 天。</p>
<div><table><thead><tr>${headers.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${rows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')}</tbody></table></div>
<p><small>${scope}　Node ${esc(year?.environment?.node)} · SQLite ${esc(year?.environment?.sqlite)} · 可用逻辑核 ${esc(year?.environment?.parallelism)} · 进程峰值 ${Math.round((year?.environment?.maxRssKiB||0)/1024)} MiB</small></p>
<ol>${(year?.checks||[]).map(s=>'<li>'+esc(s)+'</li>').join('')}</ol>
<h2>02　界面走查</h2><p>Chromium ${esc(ui?.browser)} 直接加载打包后的模拟 Hive 工作台。每种宽度独立会话。展开分组后点击原图放大。</p>
<p><small>脚本核对整页宽度、控件标识、弹窗位置与焦点、筛选保留、看板指标和调度就绪状态。小尺寸候选包括宽或高不足 24 像素的控件，外层标签可能扩大点击范围。候选项供复核，不代表违反无障碍标准。截图只覆盖当前视口，未验证真实内网或每一个操作。</small></p>
${byWidth.join('')}</html>`;
writeFileSync(join(dir,'index.html'),html);
if(!passed)process.exitCode=1;
