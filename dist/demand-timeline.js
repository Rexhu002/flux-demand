'use strict';

(() => {
  const statuses=new Set(['产品方案设计','技术/设计方案产出','待排期','开发中','实验中','已结束','暂停']);
  const planned=[
    ['productDesignStart','产品方案设计开始'],['productDesignEnd','产品方案设计结束'],
    ['technicalDesignStart','技术 / 设计方案开始'],['technicalDesignEnd','技术 / 设计方案产出'],
    ['scheduleQueueDate','待排期'],['planStart','研发开始'],['planEnd','研发结束']
  ];

  function instant(value){
    if(value.length===10)return Date.parse(value+'T00:00:00+08:00');
    return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)?value:value+'+08:00');
  }
  function businessDay(value){
    if(typeof value!=='string')return '';
    const prefix=value.slice(0,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(prefix))return '';
    const midnight=Date.parse(prefix+'T00:00:00Z');
    if(!Number.isFinite(midnight)||new Date(midnight).toISOString().slice(0,10)!==prefix)return '';
    if(value===prefix)return value;
    if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value))return '';
    const time=instant(value);
    return Number.isFinite(time)?new Date(time+8*3600000).toISOString().slice(0,10):'';
  }

  // Older saves stored only the operation text. Project known field names, never free-form notes.
  const settingNames=new Set(['实验追踪版位','版位合计','实验编号','实际上线日','观察开始','观察结束','日报指标','指标单位',
    '对照组数值','实验组数值','护栏指标与表现','实际回收日期','数据来源','回收结论','分组名称']);
  function configurationChange(text){
    if(text.startsWith('设置实验分组：'))return {title:'登记实验分组',stage:1};
    if(text.startsWith('切换流量组：'))return {title:'保存新流量组配置'};
    const segment=text.match(/^更新第 (\d+) 段(分组名称|实验设置)(?:：(.+))?$/);
    if(segment){
      const fields=(segment[3]||'').split('、').filter(name=>settingNames.has(name));
      return {title:segment[2]==='分组名称'?'修改实验分组名称':'修改实验配置'+(fields.length?' · '+fields.join('、'):''),
        stage:Number(segment[1])};
    }
    const settings=text.split(' · ');
    const fields=[];
    for(const part of settings){
      if(part==='更新实验分组草稿')fields.push('分组草稿');
      else if(part.startsWith('调整实验追踪版位：'))fields.push('追踪版位');
      else if(part.startsWith('更新实验设置：'))fields.push(...part.slice('更新实验设置：'.length).split('、').filter(name=>settingNames.has(name)));
    }
    return fields.length?{title:'修改实验配置 · '+fields.join('、')}:null;
  }

  // The editor and the reviewed change command have distinct audit formats.
  // A proposal, a free-form progress note or a planned end is not a change.
  function statusChange(log){
    if(typeof log?.text!=='string'||!businessDay(log.at))return null;
    const reviewed=/^确认需求状态（([^\r\n]+)） ([^ →]+) → ([^ ，]+)(?:，外部取数截至 (\d{4}-\d\d-\d\d))?$/.exec(log.text);
    const plain=!reviewed&&/(?:^|；)状态由「([^」]+)」调整为「([^」]+)」(?:；|$)/.exec(log.text);
    if(!plain&&!reviewed)return null;
    const [from,to]=reviewed?reviewed.slice(2,4):plain.slice(1,3);
    if(!statuses.has(from)||!statuses.has(to)||from===to)return null;
    return {from,to,at:log.at,actor:typeof log.actor==='string'?log.actor:'',
      label:reviewed?.[1]||'',externalEnd:reviewed?.[4]||''};
  }
  function events(row){
    const result=[];
    function add(value,title,kind,stage=0){
      const day=businessDay(value);
      if(!day)return;
      result.push({time:instant(value),event:{day,title,kind,stage}});
    }
    add(row.created,'创建需求','记录');
    for(const [key,title] of planned)add(row[key],title,'计划');
    const history=Array.isArray(row.segmentHistory)?row.segmentHistory:[];
    const stages=[...history,row];
    stages.forEach((s,i)=>{
      if(!s)return;
      const stage=stages.length>1?i+1:0;
      add((i===history.length?s.sidStart:s.start)||history[i-1]?.closed,i?'调整实验分组':'流量组生效','记录',stage);
      add(s.launchDate,'实验上线','记录',stage);
      // A superseded window may originally have been scheduled beyond the switch.
      const closed=i<history.length?businessDay(s.closed):'';
      for(const [key,label] of [['expStart','实验观察开始'],['expEnd','实验观察结束']]){
        const plan=s.ganttExperimentPlan;
        const date=plan?.segment===i+1?plan[key==='expStart'?'start':'end']:s[key];
        const inherited=key==='expStart'&&s.expStartMode==='inherit'&&plan?.segment!==i+1;
        if(!closed||businessDay(date)<=closed)add(date,inherited?'沿用上一段统计起点':label,'计划',stage);
      }
      for(const decision of Array.isArray(s.experimentDecisions)?s.experimentDecisions:[]){
        if(['继续观察','放量','回滚'].includes(decision?.outcome))add(decision.at,'实验决策 · '+decision.outcome,'记录',stage);
      }
      add(s.collected,'实验数据回收','记录',stage);
    });
    add(row.pauseDate,'暂停节点','排期');
    add(row.demandEnd,'需求结束节点','排期');
    for(const log of Array.isArray(row.logs)?row.logs:[]){
      if(typeof log?.text!=='string')continue;
      const config=configurationChange(log.text);
      if(config)add(log.at,config.title,'记录',config.stage||0);
      const change=statusChange(log);
      if(change)add(change.at,change.from+' → '+change.to,'状态');
    }
    return result.sort((a,b)=>a.time-b.time).map(item=>item.event);
  }

  const periods=[
    ['产品方案设计','产品方案设计开始','产品方案设计结束'],
    ['技术/设计方案产出','技术 / 设计方案开始','技术 / 设计方案产出'],
    ['计划研发','研发开始','研发结束'],
    ['计划实验观察','实验观察开始','实验观察结束']
  ];
  function planEntries(items){
    const ranges=new Map(),entries=[];
    for(const e of items){
      const range=periods.find(([,start,end])=>e.title===start||e.title===end);
      if(!range){
        const label={'需求结束节点':'需求结束','暂停节点':'暂停'}[e.title]||e.title;
        entries.push({day:e.day,date:e.day,title:label,stage:e.stage});
        continue;
      }
      const [title,start]=range,key=title+'-'+e.stage;
      if(!ranges.has(key))ranges.set(key,{title,stage:e.stage});
      ranges.get(key)[e.title===start?'start':'end']=e.day;
    }
    for(const {title,stage,start,end} of ranges.values()){
      const date=start&&end?(start===end?start:start+' 至 '+end):
        start?start+' 起':end+' 截止';
      entries.push({day:start||end,date,title,stage});
    }
    return entries.sort((a,b)=>a.day.localeCompare(b.day));
  }
  function timelineTrack(groups,label){
    return '<div class="timeline-scroll" tabindex="0" role="region" aria-label="'+label+'"><ol class="timeline-days">'+
      groups.map(([date,entries])=>'<li><b class="timeline-date">'+esc(date)+'</b><ul>'+
        entries.map(e=>'<li>'+esc(e.title)+(e.stage?' <em>第 '+esc(e.stage)+' 段</em>':'')+'</li>').join('')+'</ul></li>').join('')+'</ol></div>';
  }
  let sequence=0;
  function render(items,state){
    const history=new Map(),plans=[];
    for(const e of items){
      if(e.kind==='计划'||e.kind==='排期'){plans.push(e);continue;}
      if(!history.has(e.day))history.set(e.day,[]);
      history.get(e.day).push(e);
    }
    const activity=[...history].sort(([a],[b])=>a.localeCompare(b));
    const schedule=planEntries(plans);
    const name='timeline-view-'+(++sequence);
    const usePlan=schedule.length>0&&activity.every(([,entries])=>entries.every(e=>e.title==='创建需求'));
    const heading='<h3>需求时间线</h3>'+(statuses.has(state)?'<small>当前状态 · '+esc(state)+'</small>':'');
    if(!items.length)return '<section class="demand-timeline"><header>'+heading+'</header><p>暂无进展记录或计划排期。</p></section>';
    const choice=(value,label,checked)=>'<label><input type="radio" name="'+name+'" value="'+value+'"'+(checked?' checked':'')+'><span>'+label+'</span></label>';
    const controls='<div class="timeline-switch" role="radiogroup" aria-label="时间线视图">'+choice('history','进展记录',!usePlan)+choice('plan','计划排期',usePlan)+'</div>';
    const records=activity.length?timelineTrack(activity,'进展记录，按日期从早到晚'):'<p>暂无已登记的进展。</p>';
    const planned=schedule.length?timelineTrack(schedule.map(e=>[e.date,[e]]),'计划排期，按日期从早到晚'):'<p>暂无已登记的排期。</p>';
    return '<section class="demand-timeline" aria-label="需求时间线"><header>'+heading+controls+'</header>'+
      '<div class="timeline-history">'+records+'</div><div class="timeline-plan">'+planned+'</div></section>';
  }
  globalThis.DemandTimeline=Object.freeze({events,render,statusChange});
})();
