import {analyzeWorkspaceSelection,workspaceAnalysis} from './workspace-analysis.mjs';
import {reviewComparisonLines} from './review-draft.mjs';
import {reviewFence} from './experiment-review.mjs';

const labels={cost:'消耗',imp:'曝光',click:'点击数',deep:'转化数',ctr:'CTR',cvr:'CVR',cpa:'CPA'};
const gaps={NO_WINDOW:'暂无完整日',NO_RESULT:'暂无当前结果',STALE_SCOPE:'分段或日期已变化',
  READ_FAILED:'刷新失败',INCOMPLETE_PLACEMENTS:'版位配对不全',MISSING_GROUPS:'缺少分组',MIXED_GROUPS:'分组口径混用',
  BASELINE_GAP:'DID 基线不全',PAIR_GAP:'配对日不足',METRIC_GAP:'指标或分母缺失'};
const plain=value=>String(value).replace(/[\r\n\t\[\]<>*`]/g,' ').trim();
const conflict=message=>{throw Object.assign(Error(message),{status:409});};

export function workspaceGapText(codes){
  return codes.map(code=>gaps[code]||code).join('、');
}

function scopeLines(analysis,placements,excluded){
  const c=analysis.selectedCoverage||analysis.coverage,p=c.period,did=c.method==='did';
  const agg={source_group_mean:'组均值',source_group_sum:'组总量'}[c.aggregation];
  const lines=[(did?'DID':'普通实验')+' · '+(labels[c.analysisMetric]||c.analysisMetric)+' · '+
    (c.source==='workspace'?'工作区观测':'外部取数')+(agg?' · '+plain(agg):'')+' · 原始口径',
    '版位 '+(placements.length?placements.map(plain).join('、'):'当前分段全部')+
    (excluded.length?' · 手动排除 '+excluded.join('、'):''),
    (p?p.start+' 至 '+p.through+(did?' · 基线截至 '+p.baselineEnd+' · 干预日 '+p.intervention:''):'暂无有效时间范围'),
    (did?'基线 '+c.baselineDays+'/'+c.expected.pre+' 天 · 干预后 ':'')+
    '配对 '+c.pairedDays+'/'+c.expected.post+' 天'+(c.pairedThrough?' · 数据截至 '+c.pairedThrough:'')];
  const names={control:[],treatment:[]};
  for(const {role,index,id} of analysis.groupOptions)names[role][index-1]=(role==='control'?'对照组':'实验组')+' '+id;
  if(!analysis.summary){
    if(analysis.groupOptions.length)lines.push('分组 '+names.control.concat(names.treatment).join('、'));
    if(c.allocation==='suspect')lines.push('疑似分流异常，请核对入组依据。');
    lines.push('暂不可比 · '+(workspaceGapText(c.gaps)||analysis.message));
  }else{
    lines.push(...reviewComparisonLines(c,analysis.summary,names),...analysis.summary.caveats.filter(Boolean));
  }
  return lines;
}

// Only render projections supplied by the server's guarded review read.
export function formatWorkspaceReport(project,selection,analysis){
  const places=project.placementCount>project.placements.length?[]:project.placements;
  const lines=['## 实验分析 · 第 '+selection.segment+' 段','核对日 '+analysis.asOf+' · 项目版本 '+project.version,
    '### 默认范围',...scopeLines(analysis.defaultAnalysis||analysis,places,[])];
  if(analysis.defaultAnalysis){
    lines.push('### 探索性筛选',...scopeLines(analysis,selection.placements.length?selection.placements:places,selection.excluded));
  }
  lines.push('数据版本 `'+analysis.dataVersion+'`');
  return {projectId:project.id,projectVersion:project.version,selection,analysis,markdown:lines.join('\n')};
}

// Derive both the preview and its saved Markdown from a single checked read.
// A measurement fingerprint is deliberately separate from the internal DB fence.
export async function workspaceReport(db,scope,project,conditions={},saved=false){
  let stamp,armVersion;
  const verify=(proof,version,arms)=>{
    if(version!==project.version)conflict('项目已更新，请重新分析。');
    stamp=proof;armVersion=arms;
  };
  const {selection,analysis}=saved?
    {selection:conditions,analysis:await workspaceAnalysis(db,scope,conditions,verify)}:
    await analyzeWorkspaceSelection(db,scope,conditions,project,verify);
  if(!stamp)conflict(analysis.message);
  return {stamp,armVersion,report:formatWorkspaceReport(project,selection,analysis)};
}

// An adapter may complete between reading a report and saving its reference.
export function reportGuard(company,id,stamp){
  const scoped=company!=='default';
  return {sql:` AND EXISTS(SELECT 1 FROM ${scoped?'company_records':'workspace_records'} d
    WHERE ${scoped?'d.company_id=? AND ':''}d.collection='demands' AND d.record_id=? AND ${reviewFence(company).stamp}=?)`,
    args:[...(scoped?[company]:[]),String(id),stamp]};
}
