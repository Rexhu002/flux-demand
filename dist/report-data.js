'use strict';

// Everything here describes one already visible report. Reads are GETs of saved
// results; there is no adapter call or mutation of a demand, template or reference.
const reportData=(()=>{
  const changed='实验配置或取数结果已更新，请核对最新报告后重试。';
  const pending='正在读取实验数据，请稍后重试。';
  const none='当前筛选还没有可导出的完整日，请核对统计日期、版位或取数状态。';
  const denied='当前无权导出这份实验报告。';
  const invalid=message=>{throw new Error(message);};
  function permitted(){
    if(typeof workspaceState==='undefined')return false;
    const access=workspaceState.access;
    return !access?.restricted&&(!access?.publicReadOnly||demoMode);
  }
  function actions(row,stage,scope,method){
    if(!permitted())return '';
    const period=reportDates.get(scope,method),omit=period?.excluded?.length;
    const attrs=' data-report-row="'+esc(row.id)+'" data-report-stage="'+esc(stage.number)+'"';
    return '<div class="report-data-actions">'+(period?.range==='filter'?'<button type="button" class="scene-link" data-report-impact aria-haspopup="dialog"'+attrs+'>'+(omit?'对比排除前后':'对比整段')+'</button>':'')+
      '<button type="button" class="outline" data-report-review aria-haspopup="dialog"'+attrs+' title="核对配对缺口和指标突变">逐日核对</button>'+
      '<button type="button" class="outline" data-report-xlsx'+attrs+' title="导出当前筛选与比较组的概览、分天明细与统计范围（Excel）">'+icon('download')+'导出数据</button></div>';
  }

  function context(button){
    if(!permitted())invalid(denied);
    const row=rows.find(r=>r.id===selectedExperiment),company=companyId;
    const box=button.closest('#exp-content .exp-detail');
    const method=experimentAnalysisMethod,did=method==='did';
    if(!box||!row||String(row.id)!==button.dataset.reportRow)invalid(changed);
    const original=viewingSegment?.id===row.id&&row.segmentHistory?.find(s=>s.number===viewingSegment.number)||activeSegment(row);
    if(String(original.number)!==button.dataset.reportStage)invalid(changed);
    const scope=reportPlacementScope(company,row.id,original);
    const target=overviewStage(row,original),stage=reportAnalysisStage(target,scope,method);
    const stack=box.querySelector('.placement-report-stack:not([hidden])');
    if(stack?.dataset.sourceUnavailable)invalid('原外部来源不可用，请先选择可用的数据来源。');
    if(!stack&&box.querySelector('[data-workspace-report]')?.hidden)invalid(changed);
    const subset=scope.selected.length<scope.options.length?scope.selected:null;
    const bounds=reportDates.limits(stage,method);
    if(!bounds)invalid(did?'DID 分析需要有效的空转期和生效后日期。':none);
    const period=stage.reportPeriod;
    const start=period?.start>bounds.start?period.start:bounds.start;
    const through=period?.through<bounds.through?period.through:bounds.through;
    if(!start||start>through)invalid(none);
    const skipped=new Set([...(period?.excluded||[]),...bounds.blocked]);
    function phase(date){
      if(date<start||date>through||skipped.has(date))return '';
      return !did?'实验期':date<=bounds.preEnd?'空转期':date>bounds.cut?'生效后':'';
    }
    const owner=stack||box.querySelector('[data-workspace-report]');
    const selected=()=>owner?.dataset.focusPair||'';
    // A legacy two-arm DID source identifies its single comparison as
    // control/treatment in detail but by arm ID in the aggregate.
    const originalPair=selected();
    const pair=did&&stack&&originalPair==='[false,"control","treatment"]'&&
      stack.querySelector('external-experiment')?.data?.arms?.length===2?'':originalPair;
    if(pair&&!validatedReportPair(pair))invalid(changed);
    const key=JSON.stringify(scope.selected);
    function check(){
      if(selected()!==originalPair||!button.isConnected||!permitted()||companyId!==company||selectedExperiment!==row.id||experimentAnalysisMethod!==method||
        box.querySelector('.placement-report-stack:not([hidden])')!==stack||
        JSON.stringify(reportPlacementScope(company,row.id,original).selected)!==key)invalid(changed);
    }
    return {row,company,stage,target,scope,method,did,subset,stack,period,start,through,phase,bounds,check,pair,
      primary:stage.analysisMetric||demandProfile(stage).primary_metric||'cost'};
  }

  function matching(a,b){
    if(!a||!b||a.configVersion!==b.configVersion||a.segmentSuccess!==b.segmentSuccess||a.aggregation!==b.aggregation)return false;
    return !a.overview||!b.overview||a.planSwitch===b.planSwitch&&JSON.stringify(a.plan)===JSON.stringify(b.plan);
  }
  function selectedRun(run,c){
    if(!c.pair)return run;
    const key=c.did?'didPairs':'pairs';
    const matches=run.overview[key].filter(p=>JSON.stringify([!!p.split,p.control,p.treatment])===c.pair);
    const [split,a,b]=JSON.parse(c.pair);
    // A valid arm can have zero paired days after exclusions. Keep the empty
    // summary and its daily coverage instead of substituting another pair.
    if(matches.length>1||!matches.length&&(split?
      !run.arms.some(x=>x.id===a&&x.role==='control')||!run.arms.some(x=>x.id===b&&x.role==='treatment'):
      a!=='control'||b!=='treatment'))invalid(changed);
    return {...run,overview:{...run.overview,[key]:matches}};
  }
  function current(c,detail){
    if(!c.stack)return workspaceSegmentOverview(c.stage,detail);
    if(demoMode)return overviewFromSnapshot(c.stage,demoExternalSnapshot(c.row,c.target,true,c.did),c.subset);
    const run=c.stack.querySelector('segment-overview')?.result;
    if(!run?.enabled||!run.overview)invalid(pending);
    return run;
  }
  async function baseline(c,run,full){
    // Always start from the unfiltered segment. Selecting a new window must
    // restore days removed by project(), also when the DID baseline is earlier.
    const scoped=workspacePlacementStage(c.target,c.scope);
    const range=full?null:{...c.period,excluded:[]};
    const stage=range?reportDates.project(scoped,range,c.method):scoped;
    if(!c.stack)return workspaceSegmentOverview(stage);
    if(demoMode)return overviewFromSnapshot(stage,demoExternalSnapshot(c.row,c.target,true,c.did),c.subset);
    const before=await externalRequest(c.company,{id:c.row.id,segment:c.stage.number,view:'overview',
      reportMethod:c.method,...(range?{since:range.start,through:range.through}:{}),...(c.subset?{places:JSON.stringify(c.subset)}:{})});
    c.check();
    if(!before?.overview||!matching(before,run)||!matching(current(c),run))invalid(changed);
    return before;
  }

  // Read from the newest page even if the user is currently paging through history.
  // Only one page in flight. Never join two revisions, segments or placements.
  async function externalBlocks(c,run){
    const blocks=[];
    const panels=[...c.stack.querySelectorAll('external-experiment')];
    const names=c.scope.selected;
    if(!panels.length||names.length&&panels.length!==names.length)invalid(pending);
    for(const panel of panels){
      c.check();
      const visible=panel.data;
      if(!visible?.enabled||!Array.isArray(visible.days))invalid(visible?.state==='unsupported'?'外部取数暂不支持当前分组，请选择工作区数据。':pending);
      if(!(visible.canDownload??visible.canRefresh))invalid(denied);
      if(!demoMode&&!matching(visible,run))invalid(changed);
      if(names.length&&!names.includes(visible.placement))invalid(changed);
      const days=[],seen=new Set(),params={id:c.row.id,segment:c.stage.number,placement:visible.placement,...(c.did?{view:'did'}:{})};
      let cursor='';
      do{
        const page=demoMode?visible:await externalRequest(c.company,cursor?{...params,before:cursor}:params);
        c.check();
        if(!page?.enabled||!(page.canDownload??page.canRefresh)||!matching(page,visible)||
          page.lastSuccess!==visible.lastSuccess||page.placement!==visible.placement||page.older&&cursor&&page.older>=cursor||
          JSON.stringify(page.arms)!==JSON.stringify(visible.arms)||JSON.stringify(page.didWindow)!==JSON.stringify(visible.didWindow))invalid(changed);
        for(const d of page.days){
          if(!c.phase(d.date))continue;
          if(seen.has(d.date))invalid(changed);
          seen.add(d.date);
          days.push(d);
        }
        cursor=page.older;
      }while(!demoMode&&cursor&&cursor>c.start);
      if(c.did&&!visible.didWindow)invalid('当前所选版位缺少 DID 时间窗口，请核对版位范围。');
      blocks.push({...visible,days});
    }
    if(!demoMode&&!matching(current(c),run))invalid(changed);
    if(new Set(blocks.map(b=>b.placement)).size!==blocks.length)invalid(changed);
    return blocks;
  }

  const isRate=k=>k==='ctr'||k==='cvr';
  const show=(v,k)=>!Number.isFinite(v)?null:isRate(k)?[v/100,'percent']:[v,'number'];
  const scale=k=>['imp','click','deep','cost'].includes(k);
  const names=Object.keys(overviewMetrics);
  function readings(run,did,key){
    return (did?run.overview.didPairs:run.overview.pairs).map(p=>{
      const net=p.values?.[key];
      const a=did?net?.reference:overviewValue(p.a,key);
      const b=did?net?.actual??(net?net.reference+net.effect:null):overviewValue(p.b,key);
      const diff=did?net?.effect:Number.isFinite(a)&&Number.isFinite(b)?b-a:null;
      const lift=Number.isFinite(diff)&&a>0?diff/a:null;
      // Ordinary ratios use cumulative totals, including paired days with a zero denominator.
      const days=did?p.metricDays?.[key]||p:p;
      const control=overviewArm(run,p.control),treatment=overviewArm(run,p.treatment);
      const flow=typeof reportReview!=='undefined'&&(!did||p.flow?.review?.state==='suspect')?reportReview.assess(run,p):null;
      return {id:JSON.stringify([p.control,p.treatment,!!p.split]),control,treatment,days,a,b,diff,lift,flow};
    });
  }
  function summary(run,c){
    const count=c.did?[['空转期天数','integer'],['生效后天数','integer']]:[['完整天数','integer']];
    const headers=c.did?[['推算日均'],['生效后实验日均'],['净变化'],['相对净变化','change']]:
      [['对照值'],['实验值'],['绝对差'],['相对变化','change'],['对照日均'],['实验日均']];
    if(!c.did)headers.push(['折算变化','change',16],['折算依据与分流核对','text',79]);
    const columns=[['对照组','text',22],['实验组','text',24],['指标'],['最早有效日','day'],['最晚有效日','day'],...count,...headers,['说明','text',37]];
    const rows=[];
    const metrics=orderedMetrics(groupMetrics,c.stage.reportOrder).map(([,k])=>k);
    for(const k of metrics)for(const v of readings(run,c.did,k)){
      const {control,treatment,days,a,b,diff,lift}=v;
      const n=days.n;
      const adjusted=v.flow?reportReview.change(v.flow,k,a,b):null;
      const basis=v.flow?reportReview.detail(v.flow):'';
      const info=!Number.isFinite(diff)?'缺少有效配对数据':lift===null?(c.did?'推算值非正':'对照值为零')+'，无法计算相对变化':'';
      const warning=v.flow?.review?.state==='suspect'&&(c.did||!scale(k))?basis:'';
      rows.push([control,treatment,overviewMetrics[k],days.first,days.last,...(c.did?[days.pre,days.post]:[n]),
        show(a,k),show(b,k),Number.isFinite(diff)?[diff,isRate(k)?'points':'number']:null,lift,
        ...(c.did?[]:[...(scale(k)&&n>0?[show(a/n,k),show(b/n,k)]:[null,null]),
          adjusted==null?null:adjusted/100,scale(k)?basis:'组内比率，不折算']),[info,warning].filter(Boolean).join(' · ')]);
    }
    return {name:'实验概览',columns,rows,freeze:2};
  }

  // A shared control is one observation, not one per treatment. Keep unequal
  // per-pair readings separate and flag them rather than silently summing them.
  function daily(run,c,blocks,details,observations=null){
    const columns=[['日期','day'],['阶段'],['流量版位','text',26],['数据状态','text',30],['角色'],['分组','text',23],
      ['对比对象','text',34],...names.map(k=>[overviewMetrics[k]+(['cost','cpa'].includes(k)?'（元）':'')])];
    const rows=[],byArm=new Map();
    const pair=c.pair&&JSON.parse(c.pair);
    function add(date,place,status,control,treatment,a,b,metric){
      const phase=c.phase(date);
      if(!phase||pair&&control&&(control!==pair[1]||treatment!==pair[2]))return;
      if(!control){
        observations?.push({date,place,phase,status});
        rows.push([date,phase,place||'未标注',status,'','','',...names.map(()=>null)]);
        return;
      }
      for(const [role,id,other,values] of [['对照组',control,treatment,a],['实验组',treatment,control,b]]){
        const identity=JSON.stringify([date,place,role,id,metric]);
        const numbers=names.map(k=>metric?(metric===k?show(values,k):null):show(overviewValue(values,k),k));
        const signature=JSON.stringify(numbers);
        if(!byArm.has(identity))byArm.set(identity,new Map());
        const readings=byArm.get(identity);
        if(!readings.has(signature)){
          const row=[date,phase,place||'未标注',status,role,overviewArm(run,id),'',...numbers];
          readings.set(signature,{row,others:new Set(),...(observations?{sample:{date,place,role,id,phase,metric,values,name:row[5]}}:{})});
          rows.push(row);
        }
        readings.get(signature).others.add(overviewArm(run,other));
      }
    }
    if(blocks.length){
      const controls=run.arms.filter(a=>a.role==='control'),tests=run.arms.filter(a=>a.role==='treatment');
      const missing=new Set(blocks.flatMap(b=>b.days.filter(d=>d.status!=='ready').map(d=>d.date)));
      for(const block of blocks)for(const d of block.days){
        const ready=missing.has(d.date)?'已产出 · 其他版位未齐':'已产出';
        if(d.status!=='ready'){
          add(d.date,block.placement,d.status==='no_data'?'已产出，无成对数据':'待产出');
        }else if(d.groups){
          for(const a of controls)for(const b of tests)add(d.date,block.placement,ready,a.id,b.id,d.groups[a.id],d.groups[b.id]);
        }else{
          const single=run.arms.length===2;
          add(d.date,block.placement,single?ready:ready+' · 合并组',single?controls[0].id:'control',single?tests[0].id:'treatment',d.control,d.treatment);
        }
      }
    }else{
      // The overview sums a day only if the same pair has one comparable
      // record in every selected placement. Keep other rows for inspection.
      const byDay=new Map();
      const match=d=>JSON.stringify([d.date,d.control,d.treatment,!!d.custom]);
      const points=details.filter(d=>!(c.did?d.ordinaryOnly:d.dailyMetric));
      for(const d of points){
        if(d.dailyMetric)continue;
        const id=match(d);
        if(!byDay.has(id))byDay.set(id,{places:new Set(),duplicate:false,shared:true});
        const set=byDay.get(id);
        if(set.places.has(d.place))set.duplicate=true;
        set.places.add(d.place);
        if((c.did?d.didShared:d.shared)===false)set.shared=false;
      }
      for(const d of points){
        const set=byDay.get(match(d));
        const state=d.dailyMetric?'日观测 · '+overviewMetrics[d.dailyMetric]:
          set.duplicate?'同一分组有多条记录，请核对':
          set.places.size<run.overview.places?'已产出 · 其他版位未齐':!set.shared?'非共同完整日':'已产出';
        add(d.date,d.place,state,d.control,d.treatment,d.a,d.b,d.dailyMetric);
      }
    }
    for(const readings of byArm.values())for(const {row,others,sample} of readings.values()){
      row[6]=[...others].join('、');
      if(readings.size>1)row[3]='配对值不同 · 请分开核对';
      if(observations)observations.push({...sample,status:row[3]});
    }
    rows.sort((a,b)=>a[0].localeCompare(b[0])||a[2].localeCompare(b[2])||a[4].localeCompare(b[4],'zh-CN')||a[5].localeCompare(b[5]));
    return {name:'分天明细',columns,rows,freeze:2};
  }
  function provenance(run,c,blocks){
    const {stage,scope,did,row,bounds,period}=c;
    const source=blocks.length?blocks[0].source||'外部取数':'工作区数据';
    const rows=[['需求编号','AD-'+row.id],['需求名称',row.title],['实验分段','第 '+stage.number+' 段'],
      ['数据来源',source],['分析方式',did?'DID 分析':'普通实验分析'],['主指标',overviewMetrics[c.primary]||'消耗'],
      ['统计日期',c.start+' 至 '+c.through+'（北京时间，包含首尾）'],['手动排除日期',period?.excluded?.join('、')||'无'],
      ['版位',scope.selected.join('、')||'未标注'],['覆盖分组',c.pairLabel||'所选版位下所有对照组与实验组的比较，按组核对。'],
      ['聚合口径',({'source_group_mean':'组均值','source_group_sum':'组总量',workspace:'工作区观测'})[run.aggregation]||'外部取数'],
      ['统计说明','概览按所选版位共同出数的完整日计算。分天明细按版位与分组列出，共用对照只列一次。配对值不同时按对比对象分别核对。'],
      ['数值说明','消耗与 CPA 单位为元。CTR、CVR 绝对差的单位为百分点。空白表示无值或不适用，真实 0 保留。']];
    if(run.configVersion)rows.push(['取数配置版本',run.configVersion]);
    if(period?.range==='filter'){
      rows.push(['筛选性质','探索性筛选，未修改实验配置'],['排除原因',reportDates.reasonText(period)||'无排除日期']);
      if(period.adjustedAt)rows.push(['调整时间',new Date(period.adjustedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（北京时间）']);
    }
    if(did)rows.push(['空转期截至',bounds.preEnd],['策略生效日',bounds.cut],['生效后首日',revDay(bounds.cut,1)],
      ['计算口径','推算日均 = 空转期实验日均 + 生效后对照日均 − 空转期对照日均。净变化 = 生效后实验日均 − 推算日均。'],
      ['相对净变化','净变化 ÷ 推算日均，推算值非正时留空。各指标使用各自有效的配对日期。']);
    else rows.push(['计算口径','原值对比。规模数值按日累计，日均按完整日数计算。CTR、CVR、CPA 用累计分子和分母计算。'],
      ['分流与覆盖','顺序为对照 / 实验。折算仅用于规模指标，计划估算不能证明实验有效。分流异常需核实，折算变化留空表示不适用或证据不足。']);
    if(!did&&Number.isInteger(run.eligible))rows.push(['可比较日期数',String(run.eligible)+' 天，实际纳入天数见实验概览']);
    for(const block of blocks){
      const state=block.state==='failed'?' · 刷新失败，保留上次成功结果':'';
      rows.push(['数据截至 · '+block.placement,(block.dataThrough||'未知')+state]);
      if(block.lastSuccess)rows.push(['最近成功 · '+block.placement,new Date(block.lastSuccess).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})]);
    }
    rows.push(['导出时间',new Date().toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（北京时间）']);
    return {name:'统计范围',columns:[['项目','text',31],['内容','text',86]],rows,filter:false};
  }
  async function download(c,review=false){
    const detail=[],run=selectedRun(current(c,detail),c);
    if(c.pair){
      const [,a,b]=JSON.parse(c.pair);
      c.pairLabel=overviewArm(run,b)+' 对比 '+overviewArm(run,a);
    }
    const blocks=c.stack?await externalBlocks(c,run):[];
    c.check();
    if(review){
      const observations=[];
      daily(run,c,blocks,detail,observations);
      reportReview.showDaily(c,observations);
      return;
    }
    const total=summary(run,c),days=daily(run,c,blocks,detail);
    if(!total.rows.length&&!days.rows.length)invalid(none);
    if(!total.rows.length)total.rows.push(['暂无共同完整日',c.did?'需空转与生效后配对':'请看分天明细']);
    const filename=['AD-'+c.row.id,'第'+c.stage.number+'段',c.did?'DID':'普通实验',c.stack?'外部取数':'工作区',c.start+'至'+c.through].join('-');
    sheetExport.save(filename,[total,days,provenance(run,c,blocks)]);
    toast('已导出 Excel，包含实验概览、'+days.rows.length+' 行分天明细和统计范围。');
  }

  function impactRows(before,after,did,key){
    const pairs=new Map();
    for(const [side,run] of [['before',before],['after',after]]){
      for(const v of readings(run,did,key)){
        if(!pairs.has(v.id))pairs.set(v.id,{control:v.control,treatment:v.treatment});
        pairs.get(v.id)[side]=v;
      }
    }
    return [...pairs.values()].map(p=>({...p,change:Number.isFinite(p.before?.lift)&&Number.isFinite(p.after?.lift)?100*(p.after.lift-p.before.lift):null}));
  }
  function describeChange(value,unit){
    const n=Math.abs(value)<1e-10?0:value;
    const tiny=n!==0&&Math.abs(n)<0.005;
    const tag=unit===' pp'?' 个百分点':'%';
    const exact=tiny?(n>0?'上升':'下降')+'不足 0.01'+tag:n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:6,signDisplay:'exceptZero'})+tag;
    const label=tiny?(n>0?'↑':'↓')+' <0.01':n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'});
    return '<strong class="exp-delta-'+(n>0?'up':n<0?'down':'flat')+'" title="'+esc(exact)+'"><span aria-hidden="true">'+esc(label+unit)+'</span><span class="ri-sr">'+esc(exact)+'</span></strong>';
  }
  function compare(c,before,after,{full,all,narrowed}){
    const dialog=document.createElement('dialog');
    dialog.className='analysis-modal rd-impact';
    dialog.setAttribute('aria-labelledby','rd-impact-title');
    const dates=c.period.excluded;
    const baselines=new Map([[full,before]]);
    const title=dates.length?'对比排除前后':'对比整段';
    const options=names.map(k=>'<option value="'+k+'" '+(c.primary===k?'selected':'')+'>'+esc(overviewMetrics[k])+'</option>').join('');
    dialog.innerHTML='<div class="dhead"><h2 id="rd-impact-title">'+title+'</h2><button type="button" class="close" aria-label="关闭" data-dismiss>×</button></div>'+
      '<div class="at-scroll"><p>'+esc(['第 '+c.stage.number+' 段',c.stack?'外部取数':'工作区数据',c.did?'DID 分析':'普通实验分析',c.scope.selected.join('、')].filter(Boolean).join(' · '))+'<br>'+esc(c.start+' 至 '+c.through)+'</p>'+
      (dates.length?'<p class="ri-omitted">排除 '+dates.length+' 天　'+esc(dates.join('、'))+'<br>'+esc(reportDates.reasonText(c.period))+'</p>':'')+
      (dates.length&&narrowed?'<label><input type="checkbox" data-ri-whole> 与本段全部完整日对比</label>':'')+
      '<p data-ri-baseline></p>'+
      '<label>查看指标 <select>'+options+'</select></label><div data-impact-results aria-live="polite"></div>'+
      '<p>两列保持相同的分段、版位和分组。差值用未四舍五入的涨幅相减，单位为百分点（pp）。'+
      (c.did?'DID 对比相对推算值的净变化。':'按原值对比实验组相对对照组的变化。')+'</p></div>'+
      '<footer><button type="button" class="outline" data-edit>调整日期</button><button type="button" class="primary" data-dismiss>完成</button></footer>';
    const picker=dialog.querySelector('select');
    function render(){
      dialog.querySelector('[data-ri-baseline]').textContent=full&&all?'整段范围 '+all.start+' 至 '+all.through:'固定所选日期范围，仅对比手动排除的影响。';
      const entries=impactRows(baselines.get(full),after,c.did,picker.value);
      const cell=v=>{
        if(!Number.isFinite(v?.lift))return '<span>—<small>'+(Number.isFinite(v?.diff)?(c.did?'推算值非正':'对照值为零'):'无可比数据')+'</small></span>';
        const eq=v.flow&&v.flow.scale!==1?reportReview.change(v.flow,picker.value,v.a,v.b):null;
        return '<span>'+describeChange(100*v.lift,'%')+(eq===null?'':'<small>'+reportReview.name(v.flow)+' '+describeChange(eq,'%')+'</small>')+'<small>'+(c.did?'前 '+v.days.pre+' 天 / 后 '+v.days.post+' 天':v.days.n+' 个完整日')+'</small></span>';
      };
      dialog.querySelector('[data-impact-results]').innerHTML=entries.length?entries.map(p=>
        '<article><h3>'+esc(p.treatment+' 对比 '+p.control)+'</h3><div><span>'+(full?'本段全部':'排除前')+'</span><span>'+(full?'当前筛选':'排除后')+'</span><span>差值</span>'+
        cell(p.before)+cell(p.after)+'<span>'+(p.change==null?'—':describeChange(p.change,' pp'))+'</span></div></article>').join(''):
        '<p>这段时间内还没有共同出数的完整日期。</p>';
    }
    picker.onchange=render;render();
    const toggle=dialog.querySelector('[data-ri-whole]');
    if(toggle)toggle.checked=full;
    if(toggle)toggle.onchange=async()=>{
      toggle.disabled=true;
      try{
        if(!baselines.has(toggle.checked))baselines.set(toggle.checked,selectedRun(await baseline(c,after,toggle.checked),c));
        full=toggle.checked;render();
      }catch{
        toggle.checked=full;
        dialog.querySelector('[data-ri-baseline]').textContent='无法核对同一批数据。请关闭对话框并重新对比。';
      }finally{toggle.disabled=false;}
    };
    dialog.onclick=e=>{
      if(e.target.closest('[data-dismiss]'))dialog.close();
      if(e.target.closest('[data-edit]')){
        dialog.close();
        document.querySelector('#exp-content .rd-open')?.click();
      }
    };
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    document.body.append(dialog);dialog.showModal();
  }
  if(typeof document!=='undefined')document.addEventListener('click',async event=>{
    const button=event.target.closest?.('#exp-content [data-report-xlsx],#exp-content [data-report-impact],#exp-content [data-report-review]');
    if(!button||button.disabled)return;
    const exportData=button.hasAttribute('data-report-xlsx'),review=button.hasAttribute('data-report-review');
    const saved=button.innerHTML;
    try{
      const c=context(button);
      button.disabled=true;button.setAttribute('aria-busy','true');
      button.textContent=exportData?'正在导出…':review?'核对中…':'正在对比…';
      const host=c.stack?.querySelector('segment-overview');
      if(host&&!host.result?.overview){
        await host.readResult();
        c.check();
      }
      if(exportData||review)await download(c,review);
      else if(c.period?.range==='filter'){
        const after=current(c);
        const all=reportDates.limits(workspacePlacementStage(c.target,c.scope),c.method);
        const narrowed=all&&(all.start!==c.start||all.through!==c.through);
        const full=!c.period.excluded.length||Boolean(narrowed&&globalThis.FlowPreferences?.current()?.showOriginalWithExploration);
        const before=await baseline(c,after,full);
        c.check();compare(c,selectedRun(before,c),selectedRun(after,c),{full,all,narrowed});
      }else invalid(changed);
    }catch(e){
      const expected=[changed,pending,none,denied];
      const safe=expected.includes(e.message)||/^(DID 分析需要|存在超过 Excel|导出内容过多|外部取数暂不支持|当前所选版位|原外部来源不可用)/.test(e.message);
      toast(safe?e.message:e.status===403?denied:'数据暂时无法读取，请刷新实验报告后重试。');
    }finally{
      button.disabled=false;button.removeAttribute('aria-busy');button.innerHTML=saved;
    }
  });
  return {actions,matching,readings,summary,daily,impactRows,baseline,selectedRun,externalBlocks,provenance,describeChange};
})();
