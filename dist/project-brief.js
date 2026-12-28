'use strict';
// Analysis is read-only. Saving a personal decision is a separate, explicit journal action.
globalThis.ProjectBrief=(()=>{
  const methods={sid_macro_mean:'SID 宏平均',pooled_weighted:'合并加权',group_sum:'组总量',group_mean:'组均值'};
  const coverage={complete:'完整',partial:'部分覆盖',pending:'待产出',no_data:'已产出无数据',rendered_scope_only:'仅页面可见范围'};
  const hex64Re=/^[a-f0-9]{64}$/;
  const uuidRe=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  const demandIdRe=/^[1-9]\d{0,15}$/;
  const nonNegInt=n=>Number.isSafeInteger(n)&&n>=0;
  const maxAttentionPages=100;
  const allowed=()=>!workspaceState.access?.restricted&&!workspaceState.access?.publicReadOnly&&
    (demoMode||!!workspaceState.access?.managementRole);
  const authKey=()=>[ProjectSpace.userKey(),workspaceState.access?.managementRole||'',
    workspaceState.projection||'',Boolean(workspaceState.access?.publicReadOnly),
    Boolean(workspaceState.access?.restricted)].join('/');
  const eligible=r=>allowed()&&r&&!r.archived&&r.visibility!=='private'&&!['已结束','已完成','已回收'].includes(r.state);
  const link=()=>allowed()?'<a class="outline" href="#projects/morning">'+icon('docs')+' 早间简报</a>':'';
  const slot=r=>eligible(r)?'<section class="v-card vb-analysis" data-vb-slot hidden></section>':'';
  const time=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const date=t=>new Date(Date.parse(t)+28800000).toISOString().slice(0,10);
  const btn=(key,title,cls='v-link',disabled=false)=>'<button type="button" class="'+cls+'" data-vb="'+key+'"'+(disabled?' disabled':'')+'>'+title+'</button>';
  const back=()=>'<div class="v-crumb"><a class="v-link" href="#projects">'+icon('left')+' 项目空间</a></div>';
  const anchor=(r,path,title,cls='v-link')=>'<a class="'+cls+'" href="'+esc(ProjectSpace.path(r,path))+'">'+esc(title)+'</a>';
  const line=(label,value)=>value?'<div class="vb-line"><b>'+esc(label)+'</b><span>'+esc(value)+'</span></div>':'';
  const period=a=>a.scope.startDate===a.scope.endDate?a.scope.startDate:a.scope.startDate+' 至 '+a.scope.endDate;
  const summary=a=>(a.baseline?'空转 '+a.baseline.coveredDays+'/'+a.baseline.eligibleDays+' 天 · 干预后 ':'')+a.coveredDays+'/'+a.eligibleDays+' 天 · '+(a.provenance.dataThrough?'数据截至 '+a.provenance.dataThrough:'产出日期未确认');
  const number=(v,unit)=>v===null?'缺失':v.toLocaleString('zh-CN',{maximumFractionDigits:6})+(unit==='%'?'':' ')+unit;
  const basis=f=>f.basis==='daily_mean'?'日均':'周期比率';
  function netLines(a,f){
    const net=a.didComparison;
    if(!net?.complete)return ['两期覆盖不完整，暂不计算净变化'];
    const name=id=>a.arms.find(arm=>arm.id===id)?.name||id;
    const data=net.pairs.filter(p=>p.key===f.key&&p.aggregation===(f.aggregation||a.scope.aggregation));
    const unit=f.unit==='%'?'个百分点':f.unit;
    const signed=(x,u)=>(x>0?'+':'')+number(x,u);
    return data.map(p=>name(p.treatment)+' 对比 '+name(p.control)+'　'+(p.effect===null?'两期缺值':
      signed(p.effect,unit)+'（相对净变化 '+(p.relativePct===null?'推算值非正，无法计算':signed(p.relativePct,'%'))+'）'));
  }
  function literal(a,f,title){
    const values=key=>a.arms.map(x=>x.name+' '+number(f[key][x.id],f.unit)).join(' / ');
    if(!a.scope.did)return (title===f.label?'':f.label+'　')+values('values');
    const nets=netLines(a,f);
    return f.label+'（'+basis(f)+'）空转期 '+values('before')+'；干预后 '+values('values')+
      '；DID 净变化　'+nets.join('；')+(a.didComparison?.complete&&a.didComparison.total>nets.length?'（仅列前 '+nets.length+' 组）':'')+
      '。平行趋势和同期干预需另行核对。';
  }
  const header=a=>'第 '+a.segment+' 段 · '+(a.scope.did?'DID 空转 '+a.scope.did.startDate+' 至 '+a.scope.did.baselineEnd+
    (a.scope.did.excludedDates.length?'（排除 '+a.scope.did.excludedDates.join('、')+'）':'')+' · '+a.scope.did.intervention+' 干预 · 干预后 ':'')+period(a)+' · '+methods[a.scope.aggregation];
  const analysisView=(a,projected)=>globalThis.FlowPreferences?.analysisView(a,projected)||
    {rows:a.facts,lead:a.facts.find(f=>!f.aggregation||f.aggregation===a.scope.aggregation),notice:''};
  const current=(a,row)=>a&&a.demandId===String(row.id)&&a.demandVersion&&a.demandVersion===(demoMode?'demo':workspaceState.access.demandVersions?.[row.id])&&
    (a.historical||a.segment===activeSegment(row).number);
  const label=q=>(q.latestAttempt.scope.did?'DID · ':'')+(q.question.origin==='skill'?analysisView(q.latestAttempt).lead?.label||q.question.label:q.question.label);
  const short=(a,status)=>[a.historical?'历史配置':date(a.receivedAt||a.generatedAt)!==reportToday()?(a.receivedAt?'此前回传':'此前生成'):'',
    status==='needs_review'?'待复核':a.provenance.coverage==='complete'?'已出数':coverage[a.provenance.coverage]].filter(Boolean).join(' · ');
  function tag(a,status){
    const tone=a.provenance.coverage==='pending'?' vb-wait':
      a.historical||status==='needs_review'||a.provenance.coverage!=='complete'||date(a.receivedAt||a.generatedAt)!==reportToday()?' vb-warn':'';
    return '<span class="vb-tag'+tone+'">'+esc(short(a,status))+'</span>';
  }
  const dimensionLabels={primaryMetric:'主指标',skillVersion:'方法版本',provider:'数据来源',startDate:'开始日',
    endDate:'截止日',aggregation:'汇总方式',excludedDates:'排除日',placements:'版位',armIds:'分组',baseline:'空转期或干预日',baselineExcluded:'空转排除日',metrics:'指标、单位或计算方式'};
  const reference=q=>q&&q.latestValidResult?.id!==q.latestAttempt.id&&(q.latestValidResult||q.otherScopeResult);
  const source=a=>a.sourceLabel+' · '+a.provenance.provider+' · '+a.skill.id+' v'+a.skill.version;

  // Explicit, fixed rehearsal for the original demo arms only. Never used for a signed-in company.
  function sample(r){
    const stage=activeSegment(r),end=revDay(reportToday(),-1);
    if(!demoCanRefill(r,stage)||!stage.start||stage.start>=end||stage.expEnd&&stage.expEnd<end)return [];
    const arms=stage.experimentArms.map((a,i)=>({id:'arm-'+(i+1),name:a.name,role:a.role}));
    const at=new Date(reportToday()+'T00:00:00+08:00').toISOString();
    const base={demandId:'1001',demandVersion:'demo',id:'quality',segment:2,configVersion:'demo',sourceLabel:'模拟分析',connector:'demo',
      generatedAt:at,receivedAt:at,skill:{id:'lead-quality',version:'1.0'},
      provenance:{coverage:'complete',provider:'模拟数仓',jobRef:'demo',dataThrough:end},eligibleDays:1,coveredDays:1,
      arms,scope:{startDate:end,endDate:end,excludedDates:[],placements:['周边推荐卡'],aggregation:'sid_macro_mean'},
      qualityChecks:[],inferences:[],limitations:[],recommendations:[]};
    const metric=(key,label,unit,values)=>({key,label,unit,values:Object.fromEntries(arms.map((a,i)=>[a.id,values[i]]))});
    const validity=metric('rate','线索有效率','%',[24.1,25.3,23.8]);
    const quality={...base,facts:[validity,{...validity,aggregation:'pooled_weighted'}],
      qualityChecks:[{key:'missing',label:'无法关联',unit:'条',value:3,status:'review'}],
      inferences:['策略 B 的差异可能受关联缺口影响。'],limitations:['3 条线索未关联。模拟数据不参与实验结论。'],
      recommendations:['先核对无法关联的线索，再比较各组。']};
    const spend={...base,id:'spend',facts:[metric('spend','日均消耗','元',[825,872,844])]};
    const earlier={...base,id:'clicks-previous',facts:[metric('clicks','点击','次',[112,123,116])]};
    const wait={...base,id:'clicks',coveredDays:0,facts:[],provenance:{...base.provenance,coverage:'pending',dataThrough:null},
      limitations:['正在核对点击分区，暂不引用上次结果。']};
    return [[quality,'线索有效率','needs_review'],[spend,'消耗变化','ready'],[wait,'点击变化','pending',earlier]].map(([a,name,status,old])=>{
      // Never resolve a previous day's demo receipt against today's numbers.
      const question={id:a.id,label:name},prefix='demo-'+end+'-';
      const latestAttempt={...a,id:prefix+a.id,question,status,currentAttempt:true};
      const previous=old&&{...old,id:prefix+old.id,question,status:'ready',currentAttempt:false};
      return {key:a.id,demandId:a.demandId,question,status,attemptCount:old?2:1,latestAttempt,
        latestValidResult:previous||(status==='ready'?latestAttempt:null),previous};
    });
  }
  async function read(list,params,signal){
    if(demoMode){
      const cards=list.flatMap(sample);
      let items=cards;
      if(params.view==='history'){
        items=cards.filter(q=>!params.focus||params.focus===q.latestAttempt.id).flatMap(q=>[q.latestAttempt,q.previous])
          .filter(a=>a&&(!params.receipt||params.receipt===a.id));
      }
      return {items,next:null,enabled:true,totals:{1001:cards.length}};
    }
    const url=new URL('/api/agent/v1/analysis-results',location.origin);
    url.search=new URLSearchParams({company:companyId,...params});
    const deadline=globalThis.AbortSignal?.any&&AbortSignal.timeout?AbortSignal.timeout(15000):null;
    const res=await fetch(url,{credentials:'same-origin',cache:'no-store',
      signal:deadline&&signal?AbortSignal.any([signal,deadline]):deadline||signal});
    if(!res.ok)throw Object.assign(Error('读取失败'),{status:res.status});
    const result=await res.json();
    if(result.company!==companyId||result.view!==params.view)throw Error('分析空间或视图不匹配');
    return result;
  }

  async function linked(row,receipt,topic=false){
    if(!eligible(row))throw Error('当前项目无法查看关联分析。');
    const data=await read([row],{view:'history',demandId:String(row.id),[topic?'focus':'receipt']:receipt});
    const a=data.items[0];
    if(!a||!current(a,row)||(topic?!a.currentAttempt:a.id!==receipt))throw Error('分析已变化，请刷新项目后核对。');
    return a;
  }
  async function compareDecision(row,note){
    if(demoMode||!eligible(row)||row.state!=='实验中')throw Error();
    const key=ProjectSpace.userKey(),url=new URL('/api/agent/v1/projects/'+row.id+'/decision-review',location.origin);
    url.search=new URLSearchParams({company:companyId,thread:note.id,version:note.version});
    const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(key!==ProjectSpace.userKey()||data.company!==companyId||data.demandId!==String(row.id)||
        data.note?.id!==note.id||data.note.version!==note.version||data.demandVersion!==workspaceState.access.demandVersions?.[row.id]||
        data.comparison?.original?.id!==note.analysisReceipt||data.comparison.segment!==activeSegment(row).number)throw Error();
    return data.comparison;
  }
  const demoCurrent=(row,receipt)=>demoMode&&eligible(row)&&sample(row).some(q=>q.latestAttempt.id===receipt);
  function table(a){
    if(!a.facts.length)return '<p class="vb-empty">'+(a.provenance.coverage==='pending'?'等待上游产出，暂时没有可展示的指标。':'数据已产出，所选范围内没有可用指标。')+'</p>';
    const {rows,notice}=analysisView(a);
    if(a.scope.did){
      const net=a.didComparison;
      return '<section class="vb-did"><div class="vb-scroll" tabindex="0" role="region" aria-label="两期指标，可左右滚动"><table>'+
        '<thead><tr><th scope="col">指标与阶段</th>'+a.arms.map(x=>'<th scope="col">'+esc(x.name)+
        '<small>'+(x.role==='control'?'对照':'实验')+'</small></th>').join('')+'</tr></thead><tbody>'+
        rows.map(f=>['before','values'].map(k=>'<tr><th scope="row">'+esc(f.label)+'<small>'+
          (k==='before'?'空转期':'干预后')+' · '+basis(f)+(f.aggregation&&f.aggregation!==a.scope.aggregation?' · 审计 '+esc(methods[f.aggregation]):'')+
          '</small></th>'+a.arms.map(x=>'<td>'+esc(number(f[k][x.id],f.unit))+'</td>').join('')+'</tr>').join('')).join('')+
        '</tbody></table></div><h3>DID 净变化</h3>'+
        (net?.complete?rows.map(f=>line(f.label+(f.aggregation&&f.aggregation!==a.scope.aggregation?' · 审计':''),netLines(a,f).join('；'))).join('')+
          (net.pairs.length<net.total?'<small>列出前 '+net.pairs.length+' / '+net.total+' 个比较。</small>':''):
          '<p class="vb-check">两期覆盖不完整，暂不计算净变化。</p>')+
        '<small>净变化为实验组前后差减对照组前后差。相对净变化以未干预推算值为分母。平行趋势和同期干预需另行核对。</small>'+
        (notice?'<p class="vb-check">'+esc(notice)+'</p>':'')+'</section>';
    }
    return '<div class="vb-scroll" tabindex="0" role="region" aria-label="各组指标，可左右滚动"><table>'+
      '<thead><tr><th scope="col">指标与口径</th>'+a.arms.map(x=>'<th scope="col">'+esc(x.name)+'<small>'+
        (x.role==='control'?'对照':'实验')+'</small></th>').join('')+'</tr></thead><tbody>'+
      rows.map(f=>'<tr><th scope="row">'+esc(f.label)+'<small>'+esc(f.aggregation&&f.aggregation!==a.scope.aggregation?
        '审计 · '+methods[f.aggregation]:methods[a.scope.aggregation])+'</small></th>'+
        a.arms.map(x=>'<td>'+esc(number(f.values[x.id],f.unit))+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+
        (notice?'<p class="vb-check">'+esc(notice)+'</p>':'');
  }
  const scrollHintTexts={right:'可左右滑动或按方向键查看',both:'左右滑动或按方向键查看各列',left:'已到最右，可向左滑动返回'};
  const scrollControllers=new WeakMap();
  const scrollSteps=new WeakMap();
  let pendingDialogScan=false;
  function measureCellInk(cell,rect,originX){
    let inkL=Infinity,inkR=-Infinity;
    if(typeof document.createRange==='function'){
      const range=document.createRange();
      const visit=node=>{
        if(node.nodeType===3){
          if(!/\S/.test(node.nodeValue||''))return;
          range.selectNodeContents(node);
          for(const r of range.getClientRects()){
            if(r.width>0){
              const l=r.left-originX,ri=r.right-originX;
              if(l<inkL)inkL=l;
              if(ri>inkR)inkR=ri;
            }
          }
          return;
        }
        for(let child=node.firstChild;child;child=child.nextSibling)visit(child);
      };
      visit(cell);
    }
    if(!Number.isFinite(inkL)){inkL=rect.left-originX;inkR=rect.right-originX;}
    return [inkL,inkR];
  }
  function getScrollStops(region){
    const maxScroll=Math.max(0,region.scrollWidth-region.clientWidth);
    if(maxScroll<=1||region.clientWidth<=0)return [0];
    const box=region.getBoundingClientRect();
    const csRegion=getComputedStyle(region);
    const borderL=parseFloat(csRegion.borderLeftWidth)||region.clientLeft||0;
    const borderR=parseFloat(csRegion.borderRightWidth)||0;
    const vpLeft=box.left+(region.clientLeft||borderL);
    const innerWidth=Math.min(region.clientWidth,Math.max(0,box.width-borderL-borderR));
    const originX=vpLeft-region.scrollLeft;
    const tbl=region.querySelector('table');
    const cols=new Map();
    let stickyOcc=0;
    if(tbl){
      for(const row of tbl.rows){
        let colIdx=0;
        for(const cell of row.cells){
          const span=cell.colSpan||1;
          const rect=cell.getBoundingClientRect();
          if(rect.width>0||rect.height>0){
            const cs=getComputedStyle(cell);
            const stickyLeft=cs.position==='sticky'&&cs.left!=='auto'?parseFloat(cs.left):NaN;
            if(Number.isFinite(stickyLeft)){
              const occ=Math.max(0,stickyLeft+rect.width);
              if(occ>stickyOcc)stickyOcc=occ;
            }else if(span===1){
              const [inkL,inkR]=measureCellInk(cell,rect,originX);
              let entry=cols.get(colIdx);
              if(!entry){
                entry={inkL,inkR,cells:[[inkL,inkR]]};
                cols.set(colIdx,entry);
              }else{
                if(inkL<entry.inkL)entry.inkL=inkL;
                if(inkR>entry.inkR)entry.inkR=inkR;
                entry.cells.push([inkL,inkR]);
              }
            }
          }
          colIdx+=span;
        }
      }
    }
    const usable=innerWidth-stickyOcc;
    if(!cols.size||usable<=8){
      const step=Math.max(48,Math.round(Math.max(innerWidth*0.55,usable*0.75)));
      const fallback=[0];
      for(let x=step;x<maxScroll-1.5;x+=step)fallback.push(x);
      fallback.push(maxScroll);
      return fallback;
    }
    const ordered=[...cols.entries()].sort((a,b)=>a[0]-b[0]).map(([,c])=>c);
    const clamp=x=>Math.max(0,Math.min(maxScroll,x));
    const bestRange=(l,r)=>{
      for(const pad of [1.5,0.5,0]){
        const lo=r+pad-innerWidth,hi=l-pad-stickyOcc;
        if(lo<=hi)return [lo,hi];
      }
      return null;
    };
    const intervals=[];
    const addSpan=(l,r)=>{
      const found=bestRange(l,r);
      if(!found)return false;
      const [lo,hi]=found;
      if((lo<=0&&hi>=0)||(lo<=maxScroll&&hi>=maxScroll))return true;
      const cLo=clamp(lo),cHi=clamp(hi);
      if(cLo<=cHi)intervals.push([cLo,cHi]);
      return true;
    };
    for(const c of ordered){
      if(addSpan(c.inkL,c.inkR))continue;
      for(const [cl,cr] of c.cells)addSpan(cl,cr);
      const start=clamp(c.inkL-stickyOcc),end=clamp(c.inkR-innerWidth);
      const step=Math.max(24,Math.floor(usable*0.75));
      for(let x=start;x<end-1;x+=step)intervals.push([x,x]);
      intervals.push([end,end]);
    }
    intervals.sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
    const pick=(lo,hi)=>{
      const cLo=Math.ceil(lo),fHi=Math.floor(hi);
      let s;
      if(cLo<=fHi){
        const minS=Math.max(cLo,Math.min(fHi,2));
        const maxS=Math.min(fHi,Math.max(minS,Math.floor(maxScroll)-2));
        s=Math.round((minS+maxS)/2);
      }else{
        s=Math.round((lo+hi)/2);
      }
      return clamp(s);
    };
    const stops=[0];
    let curLo=null,curHi=null;
    const flush=()=>{
      if(curLo===null)return;
      const s=pick(curLo,curHi);
      const prev=stops[stops.length-1];
      if(s>(prev===0?1:prev+0.6)&&s<maxScroll-1)stops.push(s);
      curLo=curHi=null;
    };
    for(const [lo,hi] of intervals){
      if(curLo===null){
        curLo=lo;curHi=hi;
      }else{
        const nLo=Math.max(curLo,lo),nHi=Math.min(curHi,hi);
        if(Math.ceil(nLo)<=Math.floor(nHi)){
          curLo=nLo;curHi=nHi;
        }else{
          flush();
          curLo=lo;curHi=hi;
        }
      }
    }
    flush();
    stops.push(maxScroll);
    return stops;
  }
  function getHintElement(region,create){
    const next=region.nextElementSibling;
    if(next?.matches?.('[data-vb-scroll-hint]'))return next;
    if(!create)return null;
    const bar=document.createElement('div');
    bar.className='vb-scroll-hint';
    bar.setAttribute('data-vb-scroll-hint','');
    bar.innerHTML='<span class="vb-scroll-hint-text"></span><span class="vb-scroll-hint-nav">'+
      '<button type="button" class="vb-scroll-hint-btn" data-vb-scroll-step="-1" aria-label="向左滚动表格" title="向左滚动">←</button>'+
      '<button type="button" class="vb-scroll-hint-btn" data-vb-scroll-step="1" aria-label="向右滚动表格" title="向右滚动">→</button></span>';
    region.after(bar);
    return bar;
  }
  function syncScrollRegion(region){
    if(!region?.isConnected)return;
    const maxScroll=Math.max(0,region.scrollWidth-region.clientWidth);
    const overflows=region.clientWidth>0&&maxScroll>1;
    if(!overflows){
      scrollSteps.delete(region);
      if(region.hasAttribute('data-vb-scroll'))region.removeAttribute('data-vb-scroll');
      const bar=getHintElement(region,false);
      if(bar&&!bar.hidden){
        const active=document.activeElement;
        if(active&&bar.contains(active)&&region.clientWidth>0)region.focus({preventScroll:true});
        bar.hidden=true;
      }
      return;
    }
    const left=region.scrollLeft,canLeft=left>1,canRight=left<maxScroll-1;
    const state=canLeft&&canRight?'both':canRight?'right':'left';
    if(region.dataset.vbScroll!==state)region.dataset.vbScroll=state;
    const bar=getHintElement(region,true);
    if(bar.hidden)bar.hidden=false;
    const label=bar.firstElementChild,text=scrollHintTexts[state];
    if(label&&label.textContent!==text)label.textContent=text;
    const prev=bar.querySelector('[data-vb-scroll-step="-1"]'),next=bar.querySelector('[data-vb-scroll-step="1"]');
    if(prev&&prev.disabled===canLeft)prev.disabled=!canLeft;
    if(next&&next.disabled===canRight)next.disabled=!canRight;
    const active=document.activeElement;
    if(active===next&&next?.disabled&&prev&&!prev.disabled)prev.focus({preventScroll:true});
    else if(active===prev&&prev?.disabled&&next&&!next.disabled)next.focus({preventScroll:true});
  }
  function bindScrollHints(host,signal){
    if(!host||signal?.aborted)return {refresh(){},clear(){}};
    let regions=[],raf=0;
    const clear=()=>{
      if(raf){cancelAnimationFrame(raf);raf=0;}
      ro?.disconnect();
      for(const region of regions)scrollSteps.delete(region);
      regions=[];
    };
    const updateAll=()=>{
      raf=0;
      if(signal?.aborted||!host.isConnected)return;
      for(const region of regions){
        scrollSteps.delete(region);
        syncScrollRegion(region);
      }
    };
    const schedule=()=>{if(!raf&&!signal?.aborted)raf=requestAnimationFrame(updateAll);};
    const ro=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null;
    const refresh=()=>{
      clear();
      if(signal?.aborted||!host.isConnected)return;
      regions=[...host.querySelectorAll('.vb-scroll')];
      for(const region of regions){
        ro?.observe(region);
        const tbl=region.querySelector('table');
        if(tbl)ro?.observe(tbl);
        syncScrollRegion(region);
      }
    };
    const cancelStep=e=>{
      const reg=e.target instanceof Element?e.target.closest('.vb-scroll'):null;
      if(reg)scrollSteps.delete(reg);
    };
    for(const type of ['pointerdown','touchstart','wheel','keydown'])
      host.addEventListener(type,cancelStep,{capture:true,passive:true,signal});
    host.addEventListener('scrollend',e=>{
      if(e.target instanceof Element&&e.target.matches('.vb-scroll'))scrollSteps.delete(e.target);
    },{capture:true,passive:true,signal});
    host.addEventListener('scroll',e=>{
      if(!(e.target instanceof Element&&e.target.matches('.vb-scroll')))return;
      const pending=scrollSteps.get(e.target);
      if(pending){
        const cur=e.target.scrollLeft;
        const arrived=Math.abs(cur-pending.target)<=1;
        const reversed=pending.dir>0?cur<pending.last-1||cur>pending.target+1:cur>pending.last+1||cur<pending.target-1;
        if(arrived||reversed)scrollSteps.delete(e.target);
        else pending.last=cur;
      }
      syncScrollRegion(e.target);
    },{capture:true,passive:true,signal});
    host.addEventListener('toggle',e=>{
      if(e.target instanceof HTMLDetailsElement){
        for(const region of e.target.querySelectorAll('.vb-scroll')){
          scrollSteps.delete(region);
          syncScrollRegion(region);
        }
        schedule();
      }
    },{capture:true,signal});
    host.addEventListener('click',e=>{
      const stepBtn=e.target.closest?.('[data-vb-scroll-step]');
      if(!stepBtn||!host.contains(stepBtn))return;
      const bar=stepBtn.closest('[data-vb-scroll-hint]'),region=bar?.previousElementSibling;
      if(!region?.matches?.('.vb-scroll'))return;
      const dir=Number(stepBtn.dataset.vbScrollStep)||0;
      if(!dir)return;
      const stops=getScrollStops(region),maxScroll=stops[stops.length-1];
      if(maxScroll<=1)return;
      const cur=region.scrollLeft,now=globalThis.performance?.now?.()??Date.now();
      const pending=scrollSteps.get(region);
      let base=cur;
      if(pending&&now-pending.at<650&&pending.maxScroll===maxScroll&&Math.abs(cur-pending.target)>1&&
        (pending.dir>0?cur>=pending.start-1&&cur<=pending.target+1:cur<=pending.start+1&&cur>=pending.target-1)){
        if(dir===pending.dir)base=pending.target;
      }else if(pending){
        scrollSteps.delete(region);
      }
      let target;
      if(dir>0){
        target=stops.find(s=>s>base+0.6);
        if(target===undefined)target=maxScroll;
      }else{
        for(let i=stops.length-1;i>=0;i--){
          if(stops[i]<base-0.6){target=stops[i];break;}
        }
        if(target===undefined)target=0;
      }
      const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if(!reduced&&Math.abs(target-cur)>0.5)scrollSteps.set(region,{start:cur,last:cur,target,dir,maxScroll,at:now});
      else scrollSteps.delete(region);
      if(typeof region.scrollTo==='function')region.scrollTo({left:target,behavior:reduced?'instant':'smooth'});
      else region.scrollLeft=target;
      if(reduced)syncScrollRegion(region);
    },{signal});
    if(!ro)window.addEventListener('resize',schedule,{passive:true,signal});
    document.fonts?.ready?.then(()=>{if(!signal?.aborted)updateAll();},()=>{});
    signal?.addEventListener('abort',clear,{once:true});
    return {refresh,clear};
  }
  function syncDialogScrollHints(){
    if(pendingDialogScan||typeof document!=='object'||typeof document?.querySelectorAll!=='function'||
      typeof globalThis.queueMicrotask!=='function'||typeof globalThis.AbortController!=='function')return;
    pendingDialogScan=true;
    globalThis.queueMicrotask(()=>{
      pendingDialogScan=false;
      for(const dialog of document.querySelectorAll('dialog.va-note[open]')){
        let entry=scrollControllers.get(dialog);
        if(!entry){
          const ctrl=new AbortController();
          dialog.addEventListener('close',()=>{ctrl.abort();scrollControllers.delete(dialog);},{once:true});
          entry=bindScrollHints(dialog,ctrl.signal);
          scrollControllers.set(dialog,entry);
        }
        entry.refresh();
      }
    });
  }
  function details(a,status,showStatus){
    syncDialogScrollHints();
    const q=a.qualityChecks.map(c=>'<span class="'+(c.status==='ok'?'':'vb-check')+'">'+esc(c.label+' '+number(c.value,c.unit)+
      (c.status==='review'?' · 需核对':c.status==='unknown'?' · 暂不能判断':''))+'</span>').join('');
    return '<div class="v-line"><div class="v-title">'+(showStatus?tag(a,status):'')+'<strong>'+esc(header(a))+'</strong></div>'+
      '<small>'+esc(summary(a))+'</small></div><div class="v-meta"><span>'+esc(a.scope.placements.join('、'))+'</span><span>'+
      esc(source(a))+'</span><span>生成于 '+esc(time(a.generatedAt))+'</span></div>'+
      (a.historical?'<p class="vb-check">此记录对应此前的项目状态、实验配置或授权，只供回看。</p>':'')+
      line('排除日期',a.scope.excludedDates.join('、'))+table(a)+(globalThis.FlowBriefMetrics?.leadPanel?.(a)||'')+
      (q?'<div class="vb-quality"><b>质量核查</b>'+q+'</div>':'')+
      line('局限',a.limitations.join('  '))+line('推断',a.inferences.join('  '))+line('建议',a.recommendations.join('  '))+
      '<details class="vb-provenance"><summary>查看分析依据</summary>'+
      (a.scope.did?line('空转配对日',a.scope.did.coveredDates?.join('、')||'暂无有效指标'):'')+
      line(a.scope.did?'干预后覆盖日期':'覆盖日期',a.scope.coveredDates?.join('、')||(a.coveredDays?'所选范围内的全部有效日期':'暂无有效指标'))+
      line('回传时间',date(a.receivedAt)+' '+time(a.receivedAt).slice(-5)+' 北京时间')+
      (!q?line('质量核查','本次未提供核查项，无法据此判断实验有效性。'):'')+
      line('分析回执',a.id)+line('作业引用',a.provenance.jobRef)+line('配置快照',a.configVersion)+
      '<small>结果由接入应用提供。推断与建议尚未确认，不参与原实验报告计算。</small></details>';
  }
  // Keep navigation hints in this tab only. Never persist a result, question
  // title or source text. A fresh read is required on every return.
  let controller,briefVisit,returnBoundary,questionPin=null,questionPinGuard=null;
  const visitKey=()=>ProjectSpace.userKey()+'/'+reportToday();
  const pinScopeKey=()=>[ProjectSpace.visitKey(),authKey(),reportToday()].join('/');
  function clearPin(){
    questionPin=null;
    questionPinGuard?.abort();
    questionPinGuard=null;
  }
  function pinQuestion(input){
    clearPin();
    if(demoMode||!allowed()||!input||typeof input!=='object'||
        Object.hasOwn(input,'eventId')||input.kind==='review_event')return false;
    const demandId=typeof input.demandId==='number'&&Number.isSafeInteger(input.demandId)&&input.demandId>0?
      String(input.demandId):typeof input.demandId==='string'?input.demandId:'';
    const key=typeof input.key==='string'?input.key:'';
    const receipt=typeof input.receipt==='string'?input.receipt:'';
    if(!demandIdRe.test(demandId)||!hex64Re.test(key)||!uuidRe.test(receipt))return false;
    const expectedHash=ProjectSpace.path({id:Number(demandId)},'experiments','q-'+key);
    const scope=pinScopeKey();
    questionPin={scope,demandId,key,receipt,fromToday:input.fromToday!==false};
    const ctrl=new AbortController();
    questionPinGuard=ctrl;
    const {signal}=ctrl;
    window.addEventListener('hashchange',()=>{
      if(location.hash!==expectedHash||pinScopeKey()!==scope||!allowed())clearPin();
    },{signal});
    window.addEventListener('pagehide',clearPin,{signal});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)clearPin();},{signal});
    return true;
  }
  function takePin(demandId,key){
    const pin=questionPin;
    clearPin();
    if(demoMode||!allowed()||!pin)return null;
    if(pin.scope!==pinScopeKey()||pin.demandId!==demandId||pin.key!==key||!uuidRe.test(pin.receipt))return null;
    return pin;
  }
  function clearReturnBoundary(){returnBoundary?.abort();returnBoundary=null;}
  function clearReturnHint(visit=briefVisit){
    clearReturnBoundary();
    if(visit){visit.returnTo=null;visit.focus=null;}
  }
  function trackReturnBoundary(visit,root){
    clearReturnBoundary();
    if(!visit?.returnTo)return;
    const ctrl=new AbortController();
    returnBoundary=ctrl;
    const {signal}=ctrl,rowId=String(visit.returnTo.rowId);
    const leave=()=>{if(briefVisit===visit)clearReturnHint(visit);else clearReturnBoundary();};
    window.addEventListener('hashchange',()=>{
      const hash=location.hash;
      if(hash==='#projects/morning')return;
      if(ProjectSpace.route(hash)?.[1]!==rowId)leave();
    },{signal});
    window.addEventListener('pagehide',leave,{signal});
    const observer=root&&typeof MutationObserver==='function'?new MutationObserver(()=>{if(root.hidden)leave();}):null;
    observer?.observe(root,{attributes:true,attributeFilter:['hidden']});
    signal.addEventListener('abort',()=>observer?.disconnect(),{once:true});
  }
  function pruneVisit(){
    if(!briefVisit)return 0;
    if(!allowed()||briefVisit.key!==visitKey()){clearReturnBoundary();briefVisit=null;return -1;}
    const valid=new Set(rows.filter(eligible).map(r=>r.id));
    if(briefVisit.scopes){
      if(briefVisit.auth!==authKey()){
        briefVisit.scopes.clear();
        briefVisit.auth=authKey();
      }else{
        for(const id of [...briefVisit.scopes.keys()])if(!valid.has(id))briefVisit.scopes.delete(id);
      }
    }
    const origin=briefVisit.returnQuestion;
    if(origin&&(origin.scope!==pinScopeKey()||!valid.has(origin.id)))delete briefVisit.returnQuestion;
    const before=briefVisit.selected.size;
    if(!before)return 0;
    for(const id of [...briefVisit.selected])if(!valid.has(id))briefVisit.selected.delete(id);
    const removed=before-briefVisit.selected.size;
    if(removed){
      briefVisit.pruned=(briefVisit.pruned||0)+removed;
      if(!briefVisit.selected.size)briefVisit.emptied=true;
    }
    return removed;
  }
  function syncVisit(){pruneVisit();return briefVisit;}
  const statusNames={ready:'已出数',pending:'待产出',needs_review:'待复核',gap:'覆盖不足'};
  function questionProgress(progress,range,interrupted=0){
    if(!progress?.total||!range||!interrupted&&progress.total===range.last&&range.first===1)return '';
    const {total,through,counts}=progress;
    const show=interrupted?'第 '+interrupted+' 页读取中断':'当前第 '+range.first+'–'+range.last+' 题';
    const labels=Object.keys(counts).filter(k=>counts[k]).map(k=>statusNames[k]+' '+counts[k]);
    return '<div class="vb-progress"><div role="status"><b>'+esc(show)+'</b> · 已核对 '+through+'/'+total+
      ' 题的状态'+(through<total?' · '+(total-through)+' 题未核对':'')+
      '<small>'+esc(labels.join(' · '))+'</small></div>'+
      (interrupted?btn('resume','重试第 '+interrupted+' 页','outline'):
       through<total?btn('scan','核对全部问题','outline'):'')+'</div>';
  }
  function stop(){controller?.abort();controller=null;syncVisit();}
  function session(node){
    stop();
    const ctrl=new AbortController();
    controller=ctrl;
    const {signal}=ctrl,auth=authKey(),hash=location.hash;
    const mounted=()=>!signal.aborted&&node.isConnected&&!node.closest('[hidden]')&&hash===location.hash;
    const live=()=>mounted()&&auth===authKey()&&allowed();
    const drop=()=>{
      if(mounted())return;
      if(controller===ctrl)controller=null;
      ctrl.abort();
    };
    const host=node.closest('#project-space')||node.parentElement;
    const observer=host&&typeof MutationObserver==='function'?new MutationObserver(drop):null;
    observer?.observe(host,{childList:true,attributes:true,attributeFilter:['hidden']});
    window.addEventListener('hashchange',drop,{signal});
    signal.addEventListener('abort',()=>observer?.disconnect(),{once:true});
    return {signal,live,mounted};
  }
  function mount(root,row,target){
    const node=root.querySelector('[data-vb-slot]');
    if(!node||!eligible(row)){clearPin();return;}
    const demandId=String(row.id);
    let active=target?.startsWith('q-')&&(demoMode||/^q-[a-f0-9]{64}$/.test(target))?target.slice(2):'';
    // Consume the one-time same-tab locator hint before session() invokes stop().
    let selectionPin=takePin(demandId,active);
    let legacyVerifyPin=null;
    let openedFromToday=Boolean(selectionPin?.fromToday);
    let deniedDirect=false;
    node.hidden=false;
    const {signal,live}=session(node);
    const scroller=bindScrollHints(node,signal);
    let page=1,ticket=0;
    let cards=[],next=null,mode='current',records=[],historyPage=1,more=null,selected='',notice='';
    let progress,range,retry,selection=null,staleDirect=null,staleDirectKind='';
    const pin=briefVisit?.key===visitKey()&&briefVisit.focus;
    const requested=!selectionPin&&pin&&pin.demand===demandId&&pin.key===active?pin:null;
    const different=q=>requested&&q?.key===requested.key&&q.latestAttempt.id!==requested.id;
    const canBackToday=()=>Boolean(openedFromToday&&globalThis.ProjectToday?.hasReturn?.());
    const backTodayHtml=()=>canBackToday()?btn('back-today','<span aria-hidden="true">←</span> 返回今日','outline vb-back-today'):'';
    function focusIdle(){
      const cur=document.activeElement;
      return !cur||cur===document.body||cur===document.documentElement||node.contains(cur);
    }
    function focusIntoView(el){
      if(!el||!focusIdle())return;
      el.focus({preventScroll:true});
      if(globalThis.ProjectSpace?.revealFocused)ProjectSpace.revealFocused(el);
      else el.scrollIntoView({block:'nearest'});
    }
    function validateSelection(data,expectedPin){
      if(!data||data.schemaVersion!==1||data.company!==companyId||data.view!=='questions'||
          data.projection!=='selection'||data.page!==1||data.next!==null||
          data.range!==undefined||data.totals!==undefined||
          !Array.isArray(data.items)||data.items.length!==1)return null;
      const s=data.selection,card=data.items[0],a=card?.latestAttempt;
      if(!s||typeof s!=='object'||!Number.isSafeInteger(s.position)||!Number.isSafeInteger(s.total)||
          s.position<1||s.position>s.total||!s.demandVersion)return null;
      if(!card||card.demandId!==demandId||card.key!==expectedPin.key||
          !a||a.id!==expectedPin.receipt||a.historical||!current(a,row)||
          s.demandVersion!==a.demandVersion)return null;
      return {card,selection:{position:s.position,total:s.total,demandVersion:s.demandVersion}};
    }
    // Count a continuous prefix of an authorized, immutable result set. Keep
    // only counters beyond the displayed page, never another copy of facts.
    function include(data,n){
      const r=data.range;
      if(!r){
        if(progress)throw Error();
        return; // Single-page rehearsal or a pre-range server.
      }
      if(data.page!==n||!r.revision||!Number.isSafeInteger(r.total)||r.total<0||
          !Number.isSafeInteger(r.first)||!Number.isSafeInteger(r.last)||r.last>r.total||
          (data.items.length?r.last-r.first+1!==data.items.length||r.first<1:r.total!==0)||
          (r.last<r.total?data.next!==n+1:data.next!==null))throw Error();
      if(!r.total){progress=null;return n===1;}
      if(progress?.revision!==r.revision){
        if(n!==1)return false;
        progress={revision:r.revision,total:r.total,through:0,next:1,counts:{ready:0,pending:0,needs_review:0,gap:0}};
      }
      if(r.total!==progress.total||n===progress.next&&r.last<=progress.through)throw Error();
      if(r.last<=progress.through)return true;
      if(n!==progress.next||r.first!==progress.through+1)throw Error();
      for(const card of data.items){
        const k=card.status;
        progress.counts[Object.hasOwn(statusNames,k)?k:'gap']++;
      }
      progress.through=r.last;progress.next=data.next;
      return true;
    }
    const chosen=()=>cards.find(q=>q.key===active);
    const safe=()=>live()&&!document.hidden&&rows.includes(row)&&eligible(row);
    function currentLocator(){
      const q=chosen(),a=q?.latestAttempt;
      if(!safe()||mode!=='current'||!selection||!selectionPin?.fromToday||selectionPin.scope!==pinScopeKey()||
          !q||q.key!==selectionPin.key||!current(a,row)||a.historical||a.id!==selectionPin.receipt||
          selection.demandVersion!==a.demandVersion)return null;
      return {id:row.id,key:q.key,receipt:a.id,position:selection.position,total:selection.total,
        version:a.demandVersion,scope:selectionPin.scope};
    }
    function openLocated(){
      const target=currentLocator();
      if(!target)return;
      const prior=syncVisit();
      if(prior&&(prior.selected.size||[...prior.scopes.values()].some(s=>s.picks.size||s.recheck.size))){
        if(!confirm('已有简报选项。仅带入当前项目会替换原来选择的项目和补入题，继续吗？'))return;
        const fresh=currentLocator();
        if(!fresh||fresh.receipt!==target.receipt||fresh.key!==target.key)return;
      }
      // Keep just a same-tab locator. The board reads its own authorized snapshot.
      if(openSelection([row.id],'day'))briefVisit.locator=target;
    }
    function failStale(message,kind,shouldFocus){
      cards=[];selection=null;progress=null;range=null;next=null;mode='current';records=[];
      if(kind!=='direct')active='';
      staleDirect=message;staleDirectKind=kind;
      node.hidden=false;paint();
      if(shouldFocus)focusIntoView(node.querySelector('.vb-stale-notice'));
    }
    function failUnauthorized(){
      deniedDirect=true;
      selectionPin=null;legacyVerifyPin=null;selection=null;staleDirect=null;staleDirectKind='';
      progress=null;range=null;cards=[];active='';page=1;mode='current';records=[];historyPage=1;
      const backHtml=backTodayHtml();
      node.hidden=false;
      node.innerHTML='<div class="v-line"><h2>Agent 分析</h2></div><p role="status">当前账号无权查看本段分析，请刷新工作台或核对权限。</p>'+
        (backHtml?'<div class="vb-selection-actions">'+backHtml+'</div>':'');
      scroller.refresh();
    }
    function paint(){
      if(staleDirect){
        node.innerHTML='<div class="v-line"><h2>Agent 分析</h2></div>'+
          '<div class="vb-stale-notice" role="status" tabindex="-1"><p>'+esc(staleDirect)+'</p>'+
          '<div class="vb-selection-actions">'+btn('all-questions','查看全部题','outline')+
          (staleDirectKind==='direct'?btn('read','重新读取','outline'):'')+
          (staleDirectKind==='route'?btn('all','全部历史','outline'):'')+
          backTodayHtml()+'</div></div>';
        scroller.refresh();
        return;
      }
      const q=chosen(),past=mode!=='current';
      const a=past?(records.find(x=>x.id===selected)||records[0]):q?.latestAttempt;
      const ref=reference(q),changed=ref?.differences?.map(k=>dimensionLabels[k]||k).join('、');
      const prior=ref&&(q.otherScopeResult?'其他口径，仅供回看'+(changed?' · '+changed+'不同':''):'上次同口径结果');
      const controls=mode==='current'?
        (q?.attemptCount>1?btn('topic','本题记录 · '+q.attemptCount):'')+btn('all','全部历史')+btn('read','重新读取'):
        btn('read','返回当前分析');
      const choices=records.map(x=>'<option value="'+esc(x.id)+'"'+(x===a?' selected':'')+'>'+esc('第 '+x.segment+' 段 · '+
        time(x.generatedAt)+(x.scope.did?' · DID · ':' · 普通实验 · ')+(x.question?.label||x.skill.id)+' · '+short(x,x.status))+'</option>').join('');
      const history=past?'<div class="vb-past"><div class="v-line"><strong>'+
        esc(mode==='brief'?'简报当时的分析':mode==='reference'?prior:mode==='topic'?label(q)+' · 历次记录':'全部分析记录')+'</strong><div class="v-tools">'+
        (records.length>1?'<select aria-label="查看历次分析">'+choices+'</select>':'')+(historyPage>1?btn('prev','上一页'):'')+
        (more?btn('next','下一页'):'')+'</div></div>'+
        (a?'<small>'+esc((a.question?.label||a.skill.id)+' · '+date(a.generatedAt)+' '+time(a.generatedAt).slice(-5)+' 北京时间')+
          ' · 正在回看独立回执，不替换当前结果。</small>':'')+'</div>':'';
      const sources=new Set(cards.map(c=>source(c.latestAttempt)));
      const selector=!past&&cards.length>1?'<div class="vb-choices" role="group" aria-label="分析问题">'+cards.map(c=>
        '<button type="button" data-vb-question="'+esc(c.key)+'" aria-pressed="'+(c===q)+'"><b title="'+esc(label(c))+'">'+esc(label(c))+
        '</b>'+tag(c.latestAttempt,c.status)+(sources.size>1?'<small>'+esc(source(c.latestAttempt))+'</small>':'')+'</button>').join('')+'</div>':'';
      const selectionBar=!past&&selection?'<div class="vb-selection-bar" tabindex="-1"><div class="vb-selection-meta">'+
        '<span class="vb-position-badge">第 '+selection.position+' 题 / 共 '+selection.total+' 题</span>'+
        '<span class="vb-selection-note">仅核对本题，未读取其余题页</span></div>'+
        '<div class="vb-selection-actions">'+
        (globalThis.ProjectToday?.reviewNavigation?.(selectionPin,row.title,(k,t)=>btn(k,t,'outline'))||'')+
        btn('all-questions','查看全部题','outline')+backTodayHtml()+'</div></div>':'';
      const bodyHtml=a?details(a,past?a.status:q.status,!selector):'<p class="v-dim">'+(past?'暂无分析记录。':'本段尚未收到分析。以前的回传可在“全部历史”中查看。')+'</p>';
      node.innerHTML='<div class="v-line"><h2 tabindex="-1">Agent 分析'+(demoMode?' · 模拟':'')+(!past&&cards.length===1&&q?' · '+esc(label(q)):'')+'</h2><div class="v-tools">'+
        (!past&&!selection&&page>1?btn('prev','上页问题'):'')+(!past&&!selection&&next?btn('next','更多问题'):'')+controls+'</div></div>'+
        selectionBar+
        (!past&&!selection?questionProgress(progress,range):'')+
        (notice?'<p class="vb-check" role="status">'+esc(notice)+'</p>':'')+selector+history+
        (!past&&different(q)?'<div class="vb-reference"><small>本题已有新回传，下面显示最新尝试。</small>'+
          btn('brief','查看简报当时的分析')+'</div>':'')+
        (past?bodyHtml:'<div class="vb-current-section">'+bodyHtml+'</div>')+
        (!past&&ref?'<div class="vb-reference"><small>'+esc(prior+' · '+time(ref.generatedAt)+' 北京时间。未代入本次结果。')+
          '</small>'+btn('reference',q.otherScopeResult?'查看其他口径':'查看上次结果')+'</div>':'')+
        (a&&!past&&(a.scope.did||row.state==='实验中')?'<div class="vb-commit">'+
          (a.scope.did?'<small>DID 回执可回看并带入简报。可在项目手记记录判断，暂不联动普通实验的决定复核。</small>':
            '<small>可从项目手记回查本次分析</small>')+
          (currentLocator()?btn('locate-day','去日会核对','outline'):'')+
          (a.scope.did?'':'<button type="button" class="outline" data-vb="record" aria-haspopup="dialog">记决定与下一步</button>')+'</div>':'');
      scroller.refresh();
    }
    async function load(action='read',n=page,verifyPin=null,pinRetried=false){
      if(!safe())return;
      const id=++ticket,q=chosen(),prior=reference(q);
      retry=null;
      const history=['topic','reference','all','brief'].includes(action);
      const fromAllQuestions=action==='all-questions';
      if(fromAllQuestions){
        openedFromToday=false;deniedDirect=false;
        selectionPin=null;legacyVerifyPin=null;selection=null;staleDirect=null;staleDirectKind='';
        progress=null;range=null;cards=[];active='';page=1;mode='current';records=[];historyPage=1;notice='';
        action='read';n=1;
      }
      if(action==='scan')legacyVerifyPin=null;
      const activeLegacyPin=action==='legacy-pin'?verifyPin:action==='read'&&!selectionPin?legacyVerifyPin:null;
      const legacyPin=Boolean(activeLegacyPin);
      const direct=!history&&!legacyPin&&Boolean(selectionPin)&&(action==='open'||action==='read');
      const all=!direct&&!legacyPin&&(action==='scan'||action==='open'&&target==='all');
      const seek=!direct&&!legacyPin&&action==='open'&&active;
      const params=direct?{view:'questions',demandId,receipt:selectionPin.receipt}:
        {view:history?'history':'questions',demandId,page:history?historyPage:legacyPin?1:n};
      if(!direct&&!legacyPin){
        if(action==='topic')params.focus=q.latestAttempt.id;
        if(action==='reference')params.receipt=prior.id;
        if(action==='brief')params.receipt=requested.id;
      }
      const fromNode=node.contains(document.activeElement);
      scroller.clear();
      node.setAttribute('aria-busy','true');
      node.innerHTML='<small role="status">正在核对分析…</small>';
      try{
        if(direct){
          const data=await read([row],params,signal);
          if(!safe()||id!==ticket)return;
          const valid=data.enabled?validateSelection(data,selectionPin):null;
          if(!valid){
            failStale(!data.enabled?'原分析来源已停用或无可用分析，未自动切换其他问题。可查看全部题核对最新状态。':
              '原分析回执已过期或已更新，未自动切换其他问题。可查看全部题核对最新状态。','direct',action==='open'||fromNode);
            return;
          }
          staleDirect=null;staleDirectKind='';deniedDirect=false;notice='';progress=null;range=null;next=null;mode='current';records=[];
          selection=valid.selection;
          cards=[{...valid.card,reviewEnabled:data.reviewEnabled===true}];
          active=valid.card.key;
          node.hidden=false;paint();
          if(action==='open')focusIntoView(node.querySelector('.vb-selection-bar'));
          return chosen();
        }
        if(legacyPin){
          progress=null;range=null;cards=[];next=null;mode='current';records=[];selection=null;staleDirect=null;staleDirectKind='';notice='';
          let pages=0,matched=null,matchedPage=1,matchedData=null;
          while(pages<maxAttentionPages){
            if(demoMode||pinScopeKey()!==activeLegacyPin.scope||activeLegacyPin.demandId!==demandId){
              failStale('原分析回执已失效或权限已变化，未自动切换其他问题。可查看全部题核对最新状态。','pin',true);
              return;
            }
            const data=await read([row],params,signal);
            if(!safe()||id!==ticket)return;
            if(demoMode||pinScopeKey()!==activeLegacyPin.scope||activeLegacyPin.demandId!==demandId){
              failStale('原分析回执已失效或权限已变化，未自动切换其他问题。可查看全部题核对最新状态。','pin',true);
              return;
            }
            if(!data.enabled){
              failStale('原分析来源已停用或无可用分析，未自动切换其他问题。可查看全部题核对最新状态。','pin',true);
              return;
            }
            if(!Array.isArray(data.items)||data.items.some(c=>!current(c.latestAttempt,row)||c.latestAttempt.historical)){
              failStale('原分析回执已失效或项目版本已变化，未自动切换其他问题。可查看全部题核对最新状态。','pin',true);
              return;
            }
            if(include(data,params.page)===false){
              progress=null;
              if(!pinRetried)return load('legacy-pin',1,activeLegacyPin,true);
              failStale('原分析回执已失效或分析范围已更新，未自动切换其他问题。可查看全部题核对最新状态。','pin',true);
              return;
            }
            const candidate=data.items.find(c=>c.key===activeLegacyPin.key);
            if(candidate){
              const a=candidate.latestAttempt;
              if(candidate.demandId===demandId&&a&&a.id===activeLegacyPin.receipt&&!a.historical&&current(a,row)){
                matched=candidate;matchedPage=params.page;matchedData=data;
              }else{
                failStale('原分析回执已失效或已更新，未自动切换其他问题。可查看全部题核对最新状态。','pin',true);
                return;
              }
              break;
            }
            pages++;
            const nextPage=data.range?progress?.next:(Number.isSafeInteger(data.next)&&data.next===params.page+1?data.next:null);
            if(!nextPage)break;
            params.page=nextPage;
            if(progress)node.querySelector('small').textContent='已核对 '+progress.through+'/'+progress.total+' 题，正在读取第 '+params.page+' 页…';
          }
          if(!matched){
            failStale('原分析回执已失效或已不在当前范围，未自动切换其他问题。可查看全部题核对最新状态。','pin',true);
            return;
          }
          legacyVerifyPin=activeLegacyPin;
          page=matchedPage;range=matchedData.range;next=matchedData.next;mode='current';records=[];
          cards=matchedData.items.map(item=>({...item,reviewEnabled:matchedData.reviewEnabled===true}));
          active=matched.key;
          node.hidden=false;paint();
          if(action==='legacy-pin'&&focusIdle())node.scrollIntoView({block:'nearest'});
          return chosen();
        }
        if(!history){staleDirect=null;staleDirectKind='';selection=null;deniedDirect=false;}
        notice=action==='changed'?'问题或回传有更新。已回到新版本的第一页，请重新核对。':'';
        for(;;){
          const data=await read([row],params,signal);
          if(!safe()||id!==ticket)return;
          if(!data.enabled||demoMode&&!data.items.length){
            if(seek){
              failStale('原分析来源已停用或无可用分析，未自动切换其他问题。可查看全部题核对最新状态。','route',true);
              return;
            }
            if(!demoMode&&(cards.length||action==='read'||selection)){
              cards=[];selection=null;progress=null;range=null;next=null;mode='current';records=[];active='';
              node.hidden=false;
              node.innerHTML='<div class="v-line"><h2>Agent 分析</h2><div class="v-tools">'+btn('read','重新读取')+'</div></div>'+
                '<div class="vb-stale-notice" role="status"><p>当前暂无可读取的分析应用（来源已停用或未授权），旧回执已清空。</p>'+
                '<div class="vb-selection-actions"><a class="outline" href="#company/agent">前往接入管理</a>'+backTodayHtml()+'</div></div>';
              scroller.refresh();
              return;
            }
            node.replaceChildren();node.hidden=true;return;
          }
          if(history){
            if(data.items.some(x=>!current(x,row))||params.receipt&&
              (data.items.length!==1||data.items[0].id!==params.receipt||data.items[0].historical))throw Error();
            if(action==='topic'&&historyPage===1&&data.items[0]?.id!==q.latestAttempt.id)return load();
            staleDirect=null;staleDirectKind='';selection=null;
            selected='';records=data.items;more=data.next;mode=action;
            break;
          }
          if(data.items.some(c=>!current(c.latestAttempt,row)||c.latestAttempt.historical)){
            if(seek){
              failStale('原分析问题已失效或项目版本已变化，未自动切换其他问题。可查看全部题或全部历史核对最新状态。','route',true);
              return;
            }
            throw Error();
          }
          if(include(data,params.page)===false){
            progress=null;
            if(seek){
              if(!pinRetried)return load('open',1,null,true);
              failStale('原分析问题范围已更新，未自动切换其他问题。可查看全部题或全部历史核对最新状态。','route',true);
              return;
            }
            active='';return load('changed',1);
          }
          if(params.page===n||seek&&data.items.some(c=>c.key===seek)){
            page=params.page;range=data.range;next=data.next;mode='current';records=[];
            cards=data.items.map(item=>({...item,reviewEnabled:data.reviewEnabled===true}));
          }
          if(!(all||seek&&!chosen())||!progress?.next)break;
          params.page=progress.next;
          node.querySelector('small').textContent='已核对 '+progress.through+'/'+progress.total+' 题，正在读取第 '+params.page+' 页…';
        }
        if(!history){
          if(seek&&!chosen()){
            failStale('原分析问题已失效或已不在当前范围，未自动切换其他问题。可查看全部题或全部历史核对最新状态。','route',true);
            return;
          }
          if(active&&!chosen())notice='原问题已不在当前范围，请核对列表或查看全部历史。';
          active=chosen()?.key||cards[0]?.key||'';
        }
        node.hidden=false;paint();
        if(fromAllQuestions)focusIntoView(node.querySelector('[data-vb-question][aria-pressed=true]')||node.querySelector('h2'));
        else if(action==='open'&&target&&chosen()&&focusIdle())node.scrollIntoView({block:'nearest'});
        if(!history)return chosen();
      }catch(error){
        if(!live()||id!==ticket)return;
        if(direct){
          // Only a first valid direct-open 422 degrades to strict legacy receipt verification.
          if(action==='open'&&error.status===422){
            const expectedPin=selectionPin;
            selectionPin=null;legacyVerifyPin=expectedPin;selection=null;staleDirect=null;staleDirectKind='';
            return load('legacy-pin',1,expectedPin);
          }
          if([401,403].includes(error.status)){
            failUnauthorized();
            return;
          }
          if(error.status===409||error.status===404){
            failStale(error.status===409?'原分析回执已过期或已更新，未自动切换其他问题。可查看全部题核对最新状态。':
              '原分析回执已失效、来源已停用或项目范围已变化，未自动切换其他问题。可查看全部题核对最新状态。','direct',action==='open'||fromNode);
            return;
          }
          cards=[];selection=null;progress=null;range=null;next=null;mode='current';records=[];
          retry=()=>load(action,n);
          node.innerHTML='<h2>Agent 分析</h2><p role="status">未能核对本题分析，请重试或查看全部题。</p><div class="vb-selection-actions">'+
            btn('resume','重试','outline')+btn('all-questions','查看全部题','outline')+backTodayHtml()+'</div>';
          return;
        }
        if(legacyPin){
          if([401,403].includes(error.status)){
            failUnauthorized();
            return;
          }
          failStale('原分析回执未能核实或已失效，未自动切换其他问题。可查看全部题核对最新状态。','pin',true);
          return;
        }
        if(seek){
          if([401,403].includes(error.status)){
            failUnauthorized();
            return;
          }
          if(error.status===404){
            failStale('原分析问题已失效或已不在当前范围，未自动切换其他问题。可查看全部题或全部历史核对最新状态。','route',true);
            return;
          }
          progress=null;range=null;cards=[];page=1;mode='current';records=[];historyPage=1;
          retry=()=>load('open',1);
          node.innerHTML='<h2>Agent 分析</h2><p role="status">未能核对原分析问题，请重试或查看全部题。</p><div class="vb-selection-actions">'+
            btn('resume','重试','outline')+btn('all-questions','查看全部题','outline')+backTodayHtml()+'</div>';
          return;
        }
        // A failed page must not make stale facts actionable. On an access
        // error discard even the counters and start again from the first page.
        if([401,403,404].includes(error.status)){
          if([401,403].includes(error.status)){selectionPin=null;legacyVerifyPin=null;selection=null;staleDirect=null;staleDirectKind='';}
          progress=null;range=null;cards=[];active='';page=1;mode='current';records=[];historyPage=1;
        }
        const interrupted=!history&&progress&&params.page>1;
        retry=()=>load(action,n);
        node.innerHTML='<h2>Agent 分析</h2>'+(interrupted?questionProgress(progress,range,params.page)+btn('read','从头读取'):
          '<p role="status">未能核对本段分析，请重新读取或刷新工作台。</p>'+btn('read','重试'));
      }finally{if(id===ticket)node.removeAttribute('aria-busy');}
    }
    // The open decision form and the underlying list share one foreground read.
    let foreground;
    const refresh=()=>foreground??=load().finally(()=>{foreground=null;});
    node.addEventListener('click',e=>{
      const choice=e.target.closest('[data-vb-question]');
      if(choice&&safe()){
        if(choice.dataset.vbQuestion!==active)legacyVerifyPin=null;
        active=choice.dataset.vbQuestion;notice='';paint();
        node.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
        return;
      }
      const key=e.target.closest('[data-vb]')?.dataset.vb;
      if(!key||!safe())return;
      if(key==='locate-day')return openLocated();
      if(key==='next-review'&&selection&&mode==='current'){
        if(!globalThis.ProjectToday?.openNextReview?.(selectionPin))e.target.closest('[data-vb]').disabled=true;
        return;
      }
      if(key==='back-today'){
        if(globalThis.ProjectSpace?.returnToToday)ProjectSpace.returnToToday();
        else location.hash='#projects';
        return;
      }
      if(key==='record'){
        if(mode==='current'&&chosen()&&!chosen().latestAttempt.scope.did)ProjectAnalysisNotes.capture(row,chosen(),signal,refresh);
        return;
      }
      if(key==='resume'){void retry();return;}
      if(key==='prev'||key==='next'){
        if(mode==='current'){legacyVerifyPin=null;active='';void load(mode,key==='next'?next:page-1);}
        else{historyPage=key==='next'?more:historyPage-1;void load(mode);}
      }else{
        historyPage=1;
        if(key==='read'&&node.querySelector('[data-vb=resume]')){progress=null;active='';page=1;}
        void load(key);
      }
    },{signal});
    node.addEventListener('change',e=>{
      if(safe()&&e.target.matches('select')){selected=e.target.value;paint();node.querySelector('select')?.focus();}
    },{signal});
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden)return;
      if(deniedDirect||(staleDirect&&!selectionPin))return;
      if(node.querySelector('[data-vb=resume]')&&retry){void retry();return;}
      if(['reference','brief'].includes(mode))void load(mode);
      else void refresh();
    },{signal});
    queueMicrotask(()=>void load('open'));
  }

  // Full-question attention index for Today Workbench. Never attaches metricOrder or verify.
  // Paginates with ids+revision (including empty pages) until next===null, retries 409 once.
  async function readAttention(list,signal,{onPage}={}){
    if(demoMode||!allowed())throw Object.assign(Error('当前无法读取全量分析索引'),{status:403});
    if(!Array.isArray(list)||!list.length||list.length>20)throw Error('分析索引项目数无效');
    const byId=new Map();
    const ids=[];
    for(const row of list){
      const id=row&&demandIdRe.test(String(row.id))?String(row.id):'';
      if(!id||byId.has(id)||!rows.includes(row)||!eligible(row)||row.state!=='实验中')
        throw Error('分析索引项目范围已变化');
      byId.set(id,row);
      ids.push(id);
    }
    const idParam=ids.join(',');
    const startAuth=authKey(),startToday=reportToday();
    const checkAuth=()=>{
      if(signal?.aborted)throw Object.assign(Error('已取消'),{name:'AbortError'});
      if(!allowed()||authKey()!==startAuth||reportToday()!==startToday)
        throw Object.assign(Error('权限或日期已变化'),{status:403,authChanged:true});
    };
    const conflictError=()=>Object.assign(Error('分析回传刚有更新，分页版本已变化，请重新核对'),{status:409,conflict:true});

    for(let attempt=0;attempt<2;attempt++){
      checkAuth();
      const acc=new Map();
      const absentFirst=new Set();
      let page=1,revision=null,pages=0,hitConflict=false;
      while(page!==null&&pages<maxAttentionPages){
        checkAuth();
        if(page>1)onPage?.(page);
        const params=page===1?{view:'attention',ids:idParam}:{view:'attention',ids:idParam,page:String(page),revision};
        let data;
        try{
          data=await read(list,params,signal);
        }catch(error){
          if(signal?.aborted||error?.name==='AbortError')throw error;
          if(error?.status===401||error?.status===403)throw error;
          if(error?.status===422){
            throw Object.assign(Error(error.message||'读取失败'),{status:422,firstPage:page===1&&!revision&&attempt===0});
          }
          if(error?.status===409){hitConflict=true;break;}
          throw error;
        }
        checkAuth();
        if(!data||data.schemaVersion!==1||data.company!==companyId||data.view!=='attention'||
            data.projection!=='attention'||data.page!==page||typeof data.enabled!=='boolean'||
            typeof data.revision!=='string'||!hex64Re.test(data.revision)||
            (revision!==null&&data.revision!==revision)||
            !data.projects||typeof data.projects!=='object'||Array.isArray(data.projects)||
            !Array.isArray(data.items)||(data.next!==null&&data.next!==page+1)){
          throw Error('分析索引响应结构异常');
        }
        for(const key of Object.keys(data.projects)){
          if(!byId.has(key))throw Error('分析索引包含未请求的项目');
        }
        if(revision===null)revision=data.revision;
        const pageItems=new Map();
        for(const item of data.items){
          if(!item||typeof item!=='object'||typeof item.demandId!=='string'||
              !Object.hasOwn(data.projects,item.demandId)||
              (item.kind!=='review'&&item.kind!=='wait')||
              typeof item.key!=='string'||!hex64Re.test(item.key)||
              typeof item.receipt!=='string'||!uuidRe.test(item.receipt)||
              !item.question||typeof item.question!=='object'||typeof item.status!=='string'){
            throw Error('分析索引信号结构异常');
          }
          let bucket=pageItems.get(item.demandId);
          if(!bucket){bucket=[];pageItems.set(item.demandId,bucket);}
          bucket.push(item);
        }
        let anyMore=false;
        for(const id of ids){
          const hasProject=Object.hasOwn(data.projects,id);
          if(!hasProject){
            if(page===1){absentFirst.add(id);continue;}
            if(absentFirst.has(id))continue;
            hitConflict=true;break;
          }
          if(absentFirst.has(id)){hitConflict=true;break;}
          const p=data.projects[id],row=byId.get(id);
          if(!p||typeof p!=='object'||!p.demandVersion||!Number.isSafeInteger(p.segment)||p.segment<1||
              typeof p.hasSource!=='boolean'||!nonNegInt(p.total)||!nonNegInt(p.checked)||
              !nonNegInt(p.review)||!nonNegInt(p.wait)||typeof p.more!=='boolean'||
              p.review+p.wait>p.checked||(p.more&&p.checked<=0)||(p.total>0&&!p.hasSource)){
            throw Error('分析索引项目计数异常');
          }
          let state=acc.get(id);
          if(!state){
            state={demandVersion:p.demandVersion,segment:p.segment,hasSource:p.hasSource,total:p.total,
              checked:0,review:0,wait:0,more:p.more,mismatch:false,seen:new Set(),items:[]};
            acc.set(id,state);
          }else if(state.demandVersion!==p.demandVersion||state.segment!==p.segment||
              state.hasSource!==p.hasSource||state.total!==p.total){
            hitConflict=true;break;
          }
          if(state.checked+p.checked>state.total||p.more!==(state.checked+p.checked<state.total)){
            throw Error('分析索引翻页累计越界');
          }
          const expectedVer=workspaceState.access?.demandVersions?.[row.id];
          if(!rows.includes(row)||!eligible(row)||row.state!=='实验中'||
              !expectedVer||p.demandVersion!==expectedVer||p.segment!==activeSegment(row).number){
            state.mismatch=true;
          }
          const signals=pageItems.get(id)||[];
          let localReview=0,localWait=0;
          for(const s of signals){
            if(state.seen.has(s.key))throw Error('分析索引包含重复问题');
            state.seen.add(s.key);
            if(s.kind==='review')localReview++;else localWait++;
            state.items.push(s);
          }
          if(localReview!==p.review||localWait!==p.wait)throw Error('分析索引计数与信号不符');
          state.checked+=p.checked;
          state.review+=p.review;
          state.wait+=p.wait;
          state.more=p.more;
          if(p.more)anyMore=true;
        }
        if(hitConflict)break;
        if(anyMore!==(data.next!==null))throw Error('分析索引续页标记不符');
        pages++;
        page=data.next;
      }
      if(hitConflict){
        if(attempt===0)continue;
        throw conflictError();
      }
      const allDone=page===null;
      const projects={};
      const items=[];
      let anySource=false;
      for(const id of ids){
        const state=acc.get(id);
        if(!state)continue;
        const complete=allDone&&!state.mismatch&&!state.more&&state.checked===state.total;
        projects[id]={
          demandVersion:state.demandVersion,
          segment:state.segment,
          hasSource:state.hasSource,
          total:state.total,
          checked:state.checked,
          review:state.review,
          wait:state.wait,
          complete,
          mismatch:state.mismatch
        };
        if(state.hasSource)anySource=true;
        if(!state.mismatch)items.push(...state.items);
      }
      return {view:'attention',projection:'attention',enabled:anySource,revision,pages,complete:allDone,projects,items};
    }
    throw conflictError();
  }

  // Keep the brief deliberately narrower than the private reading surface.
  // No unreviewed excerpts, model assumptions, raw SIDs, links or job references in the draft.
  const briefPageSize=8;
  async function readBrief(list,signal){
    const params={view:'questions',ids:list.map(r=>r.id).join(',')};
    const order=globalThis.FlowPreferences?.briefOrder();
    if(order&&!demoMode){
      try{return await read(list,{...params,metricOrder:order.join(',')},signal);}
      catch(e){if(e.status!==422||signal?.aborted)throw e;} // Older service rejects the presentation option.
    }
    return read(list,params,signal);
  }
  // Single-project brief-projected question pagination for daily/weekly draft scope selection.
  // Never falls back to the full private question page if projection=brief is rejected (422).
  async function readBriefPage(row,page,signal){
    if(!eligible(row)||!Number.isSafeInteger(page)||page<1)throw Error('分析分页参数无效');
    if(demoMode){
      const allCards=sample(row),total=allCards.length,start=(page-1)*briefPageSize;
      const slice=allCards.slice(start,start+briefPageSize);
      return {schemaVersion:1,enabled:true,company:companyId,view:'questions',projection:'brief',page,
        next:start+slice.length<total?page+1:null,
        totals:slice.length?{[row.id]:total}:{},
        range:{revision:'demo-'+reportToday()+'-'+row.id+'-'+total,first:slice.length?start+1:0,last:slice.length?start+slice.length:0,total},
        items:slice};
    }
    const params={view:'questions',demandId:String(row.id),projection:'brief',page:String(page)};
    const order=globalThis.FlowPreferences?.briefOrder();
    if(order){
      try{return await read([row],{...params,metricOrder:order.join(',')},signal);}
      catch(e){if(e.status!==422||signal?.aborted)throw e;}
    }
    try{
      return await read([row],params,signal);
    }catch(e){
      if(e.status===422&&!signal?.aborted)throw Object.assign(Error('当前服务只支持最近 4 题'),{status:422,legacyBriefPage:true});
      throw e;
    }
  }
  function validateBriefPage(row,page,data){
    if(!data||typeof data!=='object')throw Error('分析分页响应异常');
    if(!demoMode&&data.company!==companyId)throw Error('分析空间不匹配');
    if(data.view!=='questions'||data.projection!=='brief')throw Error('分析视图投影不符');
    if(!data.enabled)return {ok:false,disabled:true,reason:'原分析来源已停用或无可用分析'};
    if(data.page!==page||!Array.isArray(data.items)||data.items.length>briefPageSize)throw Error('分析分页结构异常');
    const r=data.range;
    if(!r||typeof r!=='object'||typeof r.revision!=='string'||!r.revision||
        !nonNegInt(r.total)||!nonNegInt(r.first)||!nonNegInt(r.last)||r.last>r.total)
      throw Error('分析分页范围异常');
    const offset=(page-1)*briefPageSize;
    if(data.items.length){
      if(r.first!==offset+1||r.last!==offset+data.items.length)throw Error('分析分页起止位置异常');
      if(r.last<r.total?data.next!==page+1:data.next!==null)throw Error('分析分页续页标记异常');
    }else{
      if(r.first!==0||r.last!==0||data.next!==null)throw Error('分析空页范围异常');
    }
    if(!data.totals||typeof data.totals!=='object'||Array.isArray(data.totals)||
        !Object.keys(data.totals).every(k=>k===String(row.id)))throw Error('分析总数结构异常');
    if(data.items.length&&data.totals[row.id]!==r.total)throw Error('分析总数与分页范围不符');
    const seen=new Set();
    for(const card of data.items){
      const a=card?.latestAttempt;
      if(!card||typeof card!=='object'||card.demandId!==String(row.id)||
          typeof card.key!=='string'||!card.key||seen.has(card.key)||
          !a||typeof a!=='object'||typeof a.id!=='string'||!a.id||
          !current(a,row)||a.historical)
        throw Error('分析题目版本或回执异常');
      seen.add(card.key);
    }
    return {ok:true,page,range:r,next:data.next,items:data.items};
  }
  function matchesBaseTop4(page1,baseCards,baseTotal){
    if(!page1?.ok||page1.page!==1||page1.range.total!==baseTotal)return false;
    const expectedLen=Math.min(4,baseTotal);
    if(baseCards.length!==expectedLen||page1.items.length<expectedLen)return false;
    for(let i=0;i<expectedLen;i++){
      const b=baseCards[i],p=page1.items[i];
      if(!b||!p||p.demandId!==b.demandId||p.key!==b.key||p.status!==b.status||
          p.latestAttempt?.id!==b.latestAttempt?.id||
          p.latestAttempt?.demandVersion!==b.latestAttempt?.demandVersion||
          p.latestAttempt?.segment!==b.latestAttempt?.segment||
          p.latestAttempt?.configVersion!==b.latestAttempt?.configVersion)
        return false;
    }
    return true;
  }
  const createScope=()=>({open:false,page:1,revision:'',total:0,demandVersion:'',segment:0,
    picks:new Map(),recheck:new Map(),loading:false,legacy422:false,error:'',verifyError:'',pageData:null});
  function getScope(visit,rowId,create=false){
    if(!visit?.scopes)return null;
    let s=visit.scopes.get(rowId);
    if(!s&&create){s=createScope();visit.scopes.set(rowId,s);}
    return s||null;
  }
  function movePicksToRecheck(scope,reason,keys=null){
    if(!scope?.picks?.size)return;
    const list=keys?[...keys]:[...scope.picks.keys()];
    for(const key of list){
      const p=scope.picks.get(key);
      if(!p)continue;
      scope.recheck.set(key,{key:p.key??key,page:p.page,position:p.position,reason});
      scope.picks.delete(key);
    }
  }
  function clearScopePayloads(visit){
    if(!visit?.scopes)return;
    for(const s of visit.scopes.values()){
      s.pageData=null;
      s.loading=false;
      for(const p of s.picks.values())p.card=null;
    }
  }
  function verifiedExtraFromScope(scope,baseCards,row){
    if(!scope?.picks?.size||scope.verifyError)return null;
    const baseKeys=new Set(baseCards.map(c=>c.key));
    const expectedVersion=demoMode?'demo':workspaceState.access.demandVersions?.[row.id];
    const seg=activeSegment(row).number;
    const picks=[];
    for(const p of scope.picks.values()){
      if(!p?.card||baseKeys.has(p.key))continue;
      const a=p.card.latestAttempt;
      if(!a||a.id!==p.receipt||a.demandVersion!==expectedVersion||a.segment!==seg||!current(a,row)||a.historical)continue;
      picks.push(p);
    }
    if(!picks.length)return null;
    picks.sort((x,y)=>x.position-y.position);
    return {revision:scope.revision||'',picks};
  }
  async function verifyProjectExtras(row,baseCards,baseTotal,scope,signal){
    if(!scope?.picks?.size)return {status:'ok',revision:scope?.revision||'',picks:[]};
    const startAuth=authKey(),startToday=reportToday();
    const expectedVersion=demoMode?'demo':workspaceState.access.demandVersions?.[row.id];
    const expectedSegment=activeSegment(row).number;
    const checkLive=()=>{
      if(signal?.aborted)return 'aborted';
      if(!allowed()||authKey()!==startAuth||reportToday()!==startToday)return 'denied';
      if(!rows.includes(row)||!eligible(row)||!expectedVersion||
          (demoMode?'demo':workspaceState.access.demandVersions?.[row.id])!==expectedVersion||
          activeSegment(row).number!==expectedSegment)return 'changed';
      return 'ok';
    };
    const initState=checkLive();
    if(initState!=='ok'){
      if(initState==='changed'){
        movePicksToRecheck(scope,'项目版本、分段或状态已变化，请重新核对');
        scope.revision='';scope.pageData=null;scope.verifyError='';
      }
      return {status:initState};
    }
    const pagesToRead=[...new Set([1,...[...scope.picks.values()].map(p=>p.page).filter(p=>Number.isSafeInteger(p)&&p>=1)])]
      .sort((a,b)=>a-b);
    const readOne=async p=>{
      const raw=await readBriefPage(row,p,signal);
      const state=checkLive();
      if(state!=='ok')return {state};
      const vp=validateBriefPage(row,p,raw);
      return {state:'ok',vp};
    };
    const pageMap=new Map();
    try{
      const first=await readOne(1);
      if(first.state==='aborted'||first.state==='denied')return {status:first.state};
      if(first.state==='changed'){
        movePicksToRecheck(scope,'项目版本或分段已变化，请重新核对');
        scope.revision='';scope.pageData=null;scope.verifyError='';
        return {status:'changed'};
      }
      const p1=first.vp;
      if(!p1.ok){
        movePicksToRecheck(scope,p1.reason+'，请重新核对');
        scope.revision='';scope.pageData=null;scope.verifyError='';
        return {status:'changed'};
      }
      if(!matchesBaseTop4(p1,baseCards,baseTotal)){
        movePicksToRecheck(scope,'分析列表已更新，请重新核对并选择');
        scope.revision='';scope.pageData=null;scope.verifyError='';
        return {status:'changed'};
      }
      const rev=p1.range.revision,total=p1.range.total;
      const baseKeySet=new Set(baseCards.map(c=>c.key));
      const revMismatch=[...scope.picks.values()].filter(p=>p.revision!==rev).map(p=>p.key);
      if(revMismatch.length){
        movePicksToRecheck(scope,'分析范围或最新结果已更新，请重新核对并选择',revMismatch);
        scope.revision=rev;scope.total=total;scope.demandVersion=expectedVersion;scope.segment=expectedSegment;
        scope.verifyError='';scope.legacy422=false;
        scope.pageData=scope.page===1?p1:null;
        return {status:'changed'};
      }
      pageMap.set(1,p1);
      for(const p of pagesToRead){
        if(p===1)continue;
        const res=await readOne(p);
        if(res.state==='aborted'||res.state==='denied')return {status:res.state};
        if(res.state==='changed'){
          movePicksToRecheck(scope,'项目版本或分段已变化，请重新核对');
          scope.revision='';scope.pageData=null;scope.verifyError='';
          return {status:'changed'};
        }
        const vp=res.vp;
        if(!vp.ok||vp.range.revision!==rev||vp.range.total!==total){
          movePicksToRecheck(scope,'读取期间分析范围已更新，请重新核对并选择');
          scope.revision='';scope.pageData=null;scope.verifyError='';
          return {status:'changed'};
        }
        pageMap.set(p,vp);
      }
      const failedKeys=[];
      const verified=[];
      for(const pick of scope.picks.values()){
        const vp=pageMap.get(pick.page);
        const idx=vp?vp.items.findIndex(c=>c.key===pick.key):-1;
        const card=idx>=0?vp.items[idx]:null;
        const actualPos=idx>=0?vp.range.first+idx:0;
        let reason='';
        if(!card)reason='原题已不在当前范围，请重新核对';
        else if(baseKeySet.has(pick.key))reason='本题已进入默认前 4 题，无需重复补入';
        else if(actualPos!==pick.position)reason='题目顺序已变化，请重新核对并选择';
        else if(card.latestAttempt.id!==pick.receipt)reason='本题已有新结果，请重新核对后再选择';
        else if(card.latestAttempt.demandVersion!==pick.demandVersion||card.latestAttempt.demandVersion!==expectedVersion)
          reason='项目版本已变化，请重新核对';
        else if(card.latestAttempt.segment!==pick.segment||card.latestAttempt.segment!==expectedSegment)
          reason='实验分段已变化，请重新核对';
        else if(card.status!==pick.status)reason='题目状态已更新，请重新核对';
        if(reason){
          failedKeys.push([pick.key,reason]);
        }else{
          pick.card=card;
          pick.label=label(card);
          verified.push(pick);
        }
      }
      scope.revision=rev;scope.total=total;scope.demandVersion=expectedVersion;scope.segment=expectedSegment;
      scope.verifyError='';scope.legacy422=false;
      if(pageMap.has(scope.page))scope.pageData=pageMap.get(scope.page);
      if(failedKeys.length){
        for(const [k,reason] of failedKeys)movePicksToRecheck(scope,reason,[k]);
        return {status:'changed'};
      }
      verified.sort((x,y)=>x.position-y.position);
      return {status:'ok',revision:rev,picks:verified};
    }catch(error){
      if(signal?.aborted||error?.name==='AbortError')return {status:'aborted'};
      if([401,403].includes(error?.status))return {status:'denied'};
      if(error?.status===404){
        scope.revision='';scope.pageData=null;scope.verifyError='';
        movePicksToRecheck(scope,'原项目或分析来源不可用，请重新读取后核对');
        return {status:'changed'};
      }
      if(error?.status===422&&error?.legacyBriefPage){
        scope.legacy422=true;scope.revision='';scope.pageData=null;scope.verifyError='';
        movePicksToRecheck(scope,'当前服务只支持最近 4 题，请移除原补入项');
        return {status:'legacy422'};
      }
      scope.verifyError='未能重新核对已补入的题目，请重试。';
      return {status:'error',message:scope.verifyError};
    }
  }
  function resultLine(card,projected){
    const a=card.latestAttempt,{lead:f,notice}=analysisView(a,projected),measurement=f?literal(a,f,label(card)):'';
    const checks=a.qualityChecks.filter(c=>c.status!=='ok')
      .map(c=>c.label+' '+number(c.value,c.unit)+(c.status==='unknown'?'（暂不能判断）':''));
    const limits=[a.leadReview?.attention&&a.leadReview.summary,...checks,...a.limitations,notice].filter(Boolean).join('。'),note=a.provenance.coverage==='pending'?'进度':'需核对';
    const caption=[label(card),short(a,card.status),header(a),a.scope.placements.join('、'),summary(a),source(a),
      '生成于 '+time(a.generatedAt)].join(' · ');
    const lines=[caption,a.scope.excludedDates.length&&'排除日　'+a.scope.excludedDates.join('、'),
      measurement,limits&&note+'　'+limits].filter(Boolean);
    return {a,card,measurement,checks,limits,note,lines};
  }
  const briefingOrder=parts=>globalThis.FlowPreferences?.homeParts(parts)||[parts.decisions,parts.blockers,parts.upcoming];
  const formats={brief:'简报',day:'日会草稿',week:'周报草稿'},size=12;
  const rangeFor=(format,today)=>ProjectPeriod.range(format==='week'?'本周':'近2天',today);
  const rangeText=(format,today)=>{
    const {from,through}=rangeFor(format,today);
    return reportDateRange(from,through)+' · 北京时间';
  };

  // Read the same retained changes as project history, with a small, shareable
  // projection. Never promote an upcoming task or measurement date to a change.
  function highlights(work,memo,results,feedback,format,today){
    const {row,refs}=work,{from,through}=rangeFor(format,today);
    const events=ProjectRecent.feed(row,{docs:ProjectWriter.docs(row).filter(d=>!d.assistant),feedback,refs,
      note:memo.updates[0],notes:memo.updates.slice(1)});
    const changes=events.map(({source,stamp,label,preview,origin})=>{
      const detail=source.type==='docs'||label==='状态变更'||label==='分段切换'?preview:origin;
      const text=[label,detail,source.version&&'v'+source.version].filter(Boolean).join(' · ');
      return {text,stamp,href:FlowEvidence.href(row,source)};
    });
    for(const {a,card} of results)changes.push({
      stamp:FlowStory.time(a.receivedAt||a.generatedAt),text:(a.receivedAt?'分析回传':'分析生成')+' · '+label(card),
      href:ProjectSpace.path(row,'experiments','q-'+card.key)
    });
    return changes.filter(c=>c.stamp.slice(0,10)>=from&&c.stamp.slice(0,10)<=through)
      .sort((a,b)=>b.stamp.localeCompare(a.stamp));
  }
  const dated=c=>c.stamp.slice(5,10)+' '+c.text;
  function digest(work,memo,data,format,today,feedback,extraScope=null){
    const {row,lead}=work,segment=activeSegment(row).number;
    const bad=issue=>({work,issue,results:[],changes:[],baseCards:[],questionTotal:0,baseCount:0,extraCount:0});
    const version=demoMode?'demo':workspaceState.access.demandVersions?.[row.id];
    if(!version||!memo||memo.error||memo.version!==version||!Array.isArray(memo.updates))
      return bad('项目版本或权限有变化，请刷新工作台后核对。');
    if(memo.workMark!==FlowMemory.workMark(feedback))return bad('跟进已变化，请刷新工作台后核对。');
    if(!Array.isArray(data?.items)||!data.totals)return bad('分析读取失败，请重试。');
    const cards=data.items.filter(c=>c.demandId===String(row.id)),total=data.totals[row.id]??0;
    if(!Number.isSafeInteger(total)||Math.min(4,total)!==cards.length||
      cards.some(c=>!current(c.latestAttempt,row)||c.latestAttempt.historical))
      return bad('实验版本有变化，请刷新工作台后核对。');
    const blocker=memo.items.find(n=>!n.personal&&n.kind==='blocker'&&n.state==='open'&&(!n.segment||n.segment===segment));
    const doc=ProjectWriter.docs(row).filter(d=>!d.archived&&!d.assistant&&FlowStory.time(d.updated).slice(0,10)>=revDay(today,-1)&&FlowStory.time(d.updated).slice(0,10)<=today)
      .sort((x,y)=>Date.parse(y.updated)-Date.parse(x.updated))[0];
    // A projected schedule is still worth showing, but it may precede an
    // overdue human follow-up. A stand-up needs both, even on a quiet day.
    const tasks=[...(lead?[lead]:[]),...(format==='day'?work.recorded.filter(t=>t!==lead&&t.date&&t.date<=today):[])];
    const steps=tasks.map(t=>({path:t.feedback?'follow/f-'+t.feedback.id:t.ref?'follow/r-'+t.ref.id:'follow',
      text:[format==='day'&&t.date&&t.date<=today&&(t.date===today?'今天':'已逾期'),t.date,t.text].filter(Boolean).join(' · ')}));
    const follow=steps.map(s=>s.text).join('；');
    const baseResults=cards.map((card,i)=>({...resultLine(card,data.projection==='brief'),isExtra:false,position:i+1}));
    const validExtras=[];
    if(format!=='brief'&&extraScope?.picks?.length){
      const seenKeys=new Set(cards.map(c=>c.key));
      for(const pick of extraScope.picks){
        const card=pick?.card;
        if(!card||seenKeys.has(card.key)||!current(card.latestAttempt,row)||card.latestAttempt.historical)continue;
        seenKeys.add(card.key);
        validExtras.push({pick,result:{...resultLine(card,true),isExtra:true,position:pick.position}});
      }
    }
    const results=[...baseResults,...validExtras.map(x=>x.result)];
    const extraCount=validExtras.length,includedCount=results.length,more=Math.max(0,total-includedCount);
    const extra=format==='brief'?(more>0?'已列 '+cards.length+'/'+total+' 题，另有 '+more+' 个分析问题未列入简报。':''):
      extraCount>0?(more>0?'已列 '+includedCount+'/'+total+' 题（默认最近 '+cards.length+' 题，另补入 '+extraCount+' 题），另有 '+more+' 个分析问题未列入草稿。':
        '已列全部 '+includedCount+'/'+total+' 题（默认最近 '+cards.length+' 题，另补入 '+extraCount+' 题）。'):
      (more>0?'已列 '+includedCount+'/'+total+' 题，另有 '+more+' 个分析问题未列入草稿。':'');
    const changes=highlights(work,memo,results,feedback,format,today);
    const snapshot=briefingOrder({decisions:[...results.flatMap(r=>r.lines),extra],
      blockers:blocker&&'阻塞记录　'+blocker.text,upcoming:follow&&'下一步　'+follow});
    const recent=changes.slice(0,5),rest=changes.length-recent.length;
    const updates=recent.length?recent.map(dated).join('；')+(rest?'（另有 '+rest+' 条）':''):'本期摘要未见变动';
    const lines=format==='brief'?[row.title+' · '+row.state,...snapshot.flat(),doc&&'近期文档　'+doc.title+' v'+doc.version]:
      [row.title,'本期动态　'+updates,'当前快照　'+row.state,...snapshot.flat()];
    const mark=format==='brief'?
      [row.id,version,memo.workMark,memo.updates,blocker?.id,blocker?.version,...results.map(r=>[r.a.id,r.a.configVersion])]:
      [row.id,version,memo.workMark,memo.updates,blocker?.id,blocker?.version,total,extraScope?.revision||'',
        ...validExtras.map(({pick})=>[pick.key,pick.receipt,pick.position]),
        ...results.map(r=>[r.a.id,r.a.configVersion])];
    return {work,results,extra,blocker,doc,follow,steps,changes,recent,rest,lines:lines.filter(Boolean),mark,enabled:data.enabled,
      baseCards:cards,questionTotal:total,baseCount:cards.length,extraCount,
      _source:{memo,cards,total,projection:data.projection,enabled:data.enabled,feedback}};
  }
  function scopeBarCountsHtml(item,scope){
    const {work:{row},results,questionTotal:total,extraCount}=item;
    const included=results.length,unlisted=Math.max(0,total-included);
    const recheckCount=scope?.recheck?.size||0,hasVerifyErr=Boolean(scope?.verifyError);
    return '<span>已列 <strong>'+included+'/'+total+'</strong> 题</span>'+
      (extraCount?'<span class="vb-scope-badge vb-scope-badge-picked">补入 '+extraCount+' 题</span>':'')+
      '<span>未列 <strong>'+unlisted+'</strong> 题</span>'+
      (recheckCount?'<span class="vb-scope-badge vb-scope-badge-warn" data-vb-scope-recheck-badge="'+row.id+'">需重新核对 '+recheckCount+' 题</span>':'')+
      (hasVerifyErr?'<span class="vb-scope-badge vb-scope-badge-warn">补入核对失败</span>':'')+
      (scope?.legacy422?'<span class="vb-scope-badge">仅支持最近 4 题</span>':'');
  }
  function scopeBrowserInnerHtml(item,scope){
    const {work:{row},baseCards,questionTotal:total}=item;
    if(!(total>0))return '<p class="vb-scope-all-note">当前分段暂无可用题。</p>';
    if(total<=4)return '<p class="vb-scope-all-note">当前分段共 '+total+' 题，已全部纳入草稿。</p>';
    const baseKeySet=new Set(baseCards.map(c=>c.key));
    if(scope?.legacy422){
      return '<div class="vb-scope-limit" role="status" data-vb-scope-legacy="'+row.id+'">'+
        '<p>当前服务只支持最近 4 题，暂无法在草稿中按页补入更多分析题。可打开项目查看全部题，或稍后重试。</p>'+
        '<div class="v-tools">'+anchor(row,'experiments/all','打开项目全部题 →')+
        '<button type="button" class="outline" data-vb-scope-op="reload" data-vb-scope-row="'+row.id+'">重试</button></div></div>';
    }
    if(scope?.loading){
      return '<div class="vb-scope-loading" role="status">正在读取第 '+scope.page+' 页分析题…</div>';
    }
    if(scope?.error){
      const curPage=scope.page||1;
      return '<div class="vb-scope-error" role="status" data-vb-scope-error="'+row.id+'">'+
        '<p>'+esc(scope.error)+'</p><div class="v-tools">'+
        '<button type="button" class="outline" data-vb-scope-op="reload" data-vb-scope-row="'+row.id+'">重试第 '+curPage+' 页</button>'+
        (curPage>1?'<button type="button" class="v-link" data-vb-scope-op="page" data-vb-scope-row="'+row.id+'" data-vb-scope-page="1">回到第 1 页</button>':'')+
        '</div></div>';
    }
    if(scope?.pageData){
      const pd=scope.pageData,r=pd.range,totalPages=Math.max(1,Math.ceil(r.total/briefPageSize));
      const pageOptions=Array.from({length:totalPages},(_,idx)=>{
        const p=idx+1,from=idx*briefPageSize+1,to=Math.min(r.total,p*briefPageSize);
        return '<option value="'+p+'"'+(p===pd.page?' selected':'')+'>第 '+p+' 页（第 '+from+'–'+to+' 题）</option>';
      }).join('');
      const pageItems=pd.items.map((card,idx)=>{
        const pos=r.first+idx,a=card.latestAttempt,rl=resultLine(card,true),title=label(card);
        const isDefault=baseKeySet.has(card.key);
        const isPicked=!isDefault&&scope.picks.has(card.key);
        const isRecheck=!isDefault&&!isPicked&&scope.recheck.has(card.key);
        const located=scope.origin?.key===card.key&&scope.origin.receipt===a.id&&
          scope.origin.total===total&&scope.origin.position===pos;
        const cls=isDefault?'is-default':isPicked?'is-picked':isRecheck?'is-recheck':'';
        const stateBadge=isDefault?'<span class="vb-scope-badge">默认已纳入</span>':
          isPicked?'<span class="vb-scope-badge vb-scope-badge-picked">已补入</span>':
          isRecheck?'<span class="vb-scope-badge vb-scope-badge-warn">需重新核对</span>':
          '<span class="vb-scope-badge">未纳入</span>';
        const control=isDefault?'<span class="vb-scope-lock" aria-hidden="true">✓</span>':
          '<label class="vb-choice vb-scope-check"><input type="checkbox" data-vb-scope-pick="'+row.id+'" data-vb-scope-key="'+esc(card.key)+
          '" aria-label="'+(isPicked?'撤销补入':'补入')+'第 '+pos+' 题 '+esc(title)+'"'+(isPicked?' checked':'')+'></label>';
        return '<div class="vb-scope-item '+cls+'" data-vb-scope-item="'+esc(card.key)+'" data-vb-scope-pos="'+pos+'">'+
          control+'<div class="vb-scope-item-body"><div class="vb-scope-item-top">'+
          '<span class="vb-scope-pos">第 '+pos+' 题</span><strong>'+esc(title)+'</strong>'+
          tag(a,card.status)+stateBadge+
          (located?'<span class="vb-scope-badge vb-scope-badge-picked">刚核对</span>':'')+
          (located&&isPicked?'<button type="button" class="outline" data-vb-scope-op="preview" data-vb-scope-row="'+row.id+'" hidden>预览日会</button>':'')+'</div>'+
          (rl.measurement?'<div class="vb-scope-measure">'+esc(rl.measurement)+'</div>':'')+
          '<small>'+esc(header(a)+' · '+summary(a)+' · '+a.sourceLabel+' · '+time(a.generatedAt))+'</small>'+
          (rl.limits?'<small class="vb-check">'+esc(rl.note+'：'+rl.limits)+'</small>':'')+
          '</div></div>';
      }).join('');
      return '<div class="vb-scope-pager" data-vb-scope-pager="'+row.id+'">'+
        '<span class="vb-scope-pager-info">更多分析题 · 第 '+r.first+'–'+r.last+' / '+r.total+' 题</span>'+
        '<div class="v-tools">'+
        '<button type="button" class="outline" data-vb-scope-op="page" data-vb-scope-row="'+row.id+'" data-vb-scope-page="'+(pd.page-1)+'"'+(pd.page<=1?' disabled data-vb-scope-disabled="1"':'')+'>上一页</button>'+
        (totalPages>1?'<select class="vb-scope-jump" data-vb-scope-jump="'+row.id+'" aria-label="选择 AD-'+row.id+' 分析题页码">'+pageOptions+'</select>':'')+
        '<button type="button" class="outline" data-vb-scope-op="page" data-vb-scope-row="'+row.id+'" data-vb-scope-page="'+(pd.page+1)+'"'+(!pd.next?' disabled data-vb-scope-disabled="1"':'')+'>下一页</button>'+
        '</div></div>'+
        '<div class="vb-scope-list" data-vb-scope-list="'+row.id+'">'+
        (pageItems||'<small>当前页没有可展示的分析题。</small>')+'</div>';
    }
    const p=scope?.page||1;
    return '<div class="v-tools"><small>可按页浏览更多分析题（每页最多 8 题）。</small>'+
      '<button type="button" class="outline" data-vb-scope-op="reload" data-vb-scope-row="'+row.id+'">读取第 '+p+' 页</button></div>';
  }
  function scopePanelHtml(item,visit){
    const {work:{row},results,questionTotal:total,baseCount,extraCount}=item;
    const scope=getScope(visit,row.id,false);
    if(!scope?.open)return '';
    const included=results.length;
    const recheckList=scope.recheck?[...scope.recheck.values()]:[];
    const recheckCount=recheckList.length,hasVerifyErr=Boolean(scope.verifyError),hasPicks=Boolean(scope.picks?.size);
    const recheckHtml=recheckCount||hasVerifyErr?'<div class="vb-scope-recheck" role="status" data-vb-scope-recheck="'+row.id+'">'+
      (hasVerifyErr?'<div class="vb-scope-recheck-row"><span>'+esc(scope.verifyError)+'</span>'+
        '<button type="button" class="outline" data-vb-scope-op="retry-verify" data-vb-scope-row="'+row.id+'">重试核对</button></div>':'')+
      (recheckCount?'<div class="vb-scope-recheck-head"><strong>需重新核对（'+recheckCount+'）</strong>'+
        (recheckCount>1?'<button type="button" class="v-link" data-vb-scope-op="clear-recheck" data-vb-scope-row="'+row.id+'">清空待核对</button>':'')+
        '</div><p class="vb-scope-sub">已移出当前草稿，请重新选择或移除。</p>'+
        recheckList.map(entry=>{
          const maxPage=Math.max(1,Math.ceil(total/briefPageSize));
          const jumpPage=entry.page>=1?Math.min(entry.page,maxPage):1;
          const loc=[entry.page>=1?'原第 '+entry.page+' 页':'',entry.position>=1?'原第 '+entry.position+' 题':''].filter(Boolean).join(' · ');
          return '<div class="vb-scope-recheck-row"><div>'+
            (loc?'<span class="vb-scope-pos">'+esc(loc)+'</span> ':'')+
            '<small>'+esc(entry.reason)+'</small></div><div class="v-tools">'+
            (total>4&&!scope.legacy422?'<button type="button" class="v-link" data-vb-scope-op="page" data-vb-scope-row="'+row.id+'" data-vb-scope-page="'+jumpPage+'">查看第 '+jumpPage+' 页</button>':'')+
            '<button type="button" class="outline" data-vb-scope-op="dismiss-recheck" data-vb-scope-row="'+row.id+'" data-vb-scope-key="'+esc(entry.key)+'">移除</button></div></div>';
        }).join(''):'')+
      '</div>':'';
    const includedHtml='<div class="vb-scope-included" data-vb-scope-included="'+row.id+'">'+
      '<div class="vb-scope-subhead"><b>已纳入（'+included+'）</b>'+
      '<small>默认前 '+baseCount+' 题'+(extraCount?' + 补入 '+extraCount+' 题':'')+'</small></div>'+
      (results.length?'<div class="vb-scope-chips">'+results.map(r=>{
        const title=label(r.card);
        return '<div class="vb-scope-chip '+(r.isExtra?'is-picked':'is-default')+'">'+
          '<span class="vb-scope-pos">第 '+r.position+' 题</span>'+
          '<span class="vb-scope-chip-name">'+esc(title)+'</span>'+
          tag(r.a,r.card.status)+
          (r.isExtra?'<span class="vb-scope-badge vb-scope-badge-picked">已补入</span>'+
            '<button type="button" class="v-link vb-scope-revoke" data-vb-scope-op="revoke" data-vb-scope-row="'+row.id+
            '" data-vb-scope-key="'+esc(r.card.key)+'" aria-label="撤销补入第 '+r.position+' 题 '+esc(title)+'">撤销</button>':
            '<span class="vb-scope-badge">默认已纳入</span>')+
          '</div>';
      }).join('')+'</div>':'<small>当前没有纳入汇报的分析题。</small>')+'</div>';
    const browserWrap=total>4?'<div class="vb-scope-browser" data-vb-scope-browser="'+row.id+'">'+scopeBrowserInnerHtml(item,scope)+'</div>':
      scopeBrowserInnerHtml(item,scope);
    return '<section id="vb-scope-'+row.id+'" class="vb-scope-panel" data-vb-scope-panel="'+row.id+
      '" role="region" aria-label="AD-'+row.id+' 分析汇报范围"><div class="vb-scope-head">'+
      '<div class="vb-scope-head-meta"><strong>核对汇报范围</strong></div>'+
      '<div class="v-tools">'+
      (hasPicks?'<button type="button" class="v-link" data-vb-scope-op="reset" data-vb-scope-row="'+row.id+'">恢复默认前 4 题</button>':'')+
      (total>4?'<button type="button" class="v-link" data-vb-scope-op="reload" data-vb-scope-row="'+row.id+'">刷新本页</button>':'')+
      anchor(row,'experiments/all','打开全部题 →')+
      '</div></div>'+recheckHtml+includedHtml+browserWrap+'</section>';
  }
  function scopeSection(item,visit){
    const {work:{row},questionTotal:total}=item;
    const scope=getScope(visit,row.id,false);
    const recheckCount=scope?.recheck?.size||0,hasVerifyErr=Boolean(scope?.verifyError),hasPicks=Boolean(scope?.picks?.size);
    if(!total&&!recheckCount&&!hasPicks&&!hasVerifyErr)return '';
    const isOpen=Boolean(scope?.open),warn=recheckCount>0||hasVerifyErr;
    return '<div class="vb-scope-host" data-vb-scope-host="'+row.id+'">'+
      '<div class="vb-scope-bar'+(warn?' has-warn':'')+'" data-vb-scope-bar="'+row.id+'">'+
      '<div class="vb-scope-counts" data-vb-scope-counts="'+row.id+'">'+scopeBarCountsHtml(item,scope)+'</div>'+
      '<div class="vb-scope-bar-actions" data-vb-scope-bar-actions="'+row.id+'">'+
      (hasVerifyErr?'<button type="button" class="v-link" data-vb-scope-op="retry-verify" data-vb-scope-row="'+row.id+'">重试核对</button>':'')+
      '<button type="button" class="outline vb-scope-toggle" data-vb-scope-toggle="'+row.id+'" aria-expanded="'+isOpen+
      '" aria-controls="vb-scope-'+row.id+'">'+(isOpen?'收起范围':'核对范围')+'</button></div></div>'+
      '<div class="vb-scope-panel-slot" data-vb-scope-panel-slot="'+row.id+'">'+scopePanelHtml(item,visit)+'</div></div>';
  }
  function measurementsHtml(item){
    const {work:{row},results}=item;
    const panel=results.map(({a,card,measurement,limits,note,isExtra,position})=>'<section class="vb-measurement"'+
      (isExtra?' data-vb-extra="1"':'')+'><div class="vb-caption">'+
      anchor(row,'experiments/q-'+card.key,label(card))+tag(a,card.status)+
      (isExtra?'<span class="vb-tag vb-extra-tag">已补入 · 第 '+position+' 题</span>':'')+
      '<span>'+esc(header(a))+'</span></div>'+
      (measurement?'<strong class="vb-result">'+esc(measurement)+'</strong>':'')+
      '<small>'+esc(summary(a)+' · '+a.scope.placements.join('、')+' · '+a.sourceLabel+' · '+time(a.generatedAt))+'</small>'+
      (a.scope.excludedDates.length?line('排除日',a.scope.excludedDates.join('、')):'')+line(note,limits)+'</section>').join('');
    return panel||(row.state==='实验中'?'<small>本段暂无回传分析</small>':'');
  }
  function recapHtml(item){
    const {work:{row},recent,rest}=item;
    return '<div class="vb-recap"><b>本期动态</b><div>'+
      (recent.length?recent.map(c=>'<a href="'+esc(c.href)+'">'+esc(dated(c))+'</a>').join('')+
      (rest?anchor(row,'history','另有 '+rest+' 条，查看脉络'):''):'<small>本期摘要未见变动</small>')+
      '</div></div><small class="vb-now">当前快照 · '+esc(row.state)+'</small>';
  }
  function briefItem(item,visit){
    const {work:{row,due},results,issue,extra,blocker,doc,follow,steps}=item;
    const draft=visit.format!=='brief',checked=visit.selected.has(row.id);
    if(issue)return '<article class="vb-row"><div class="vb-project">'+
      (checked?'<label class="vb-choice"><input type="checkbox" data-vb-id="'+row.id+'" checked>未核对项目</label>':'未核对项目')+
      '</div><div class="vb-check">'+esc(issue)+'</div></article>';
    const actions=ProjectIntake.button(row)+ProjectInbox.launch(row,true)+(row.state==='实验中'||results.length?
      anchor(row,'experiments','实验与分析'):anchor(row,'follow','查看跟进'));
    const current=draft?'<div class="vb-recap-slot" data-vb-recap-slot="'+row.id+'">'+recapHtml(item)+'</div>':'';
    const decisionBody=draft?'<div class="vb-measurements-slot" data-vb-measurements-slot="'+row.id+'">'+measurementsHtml(item)+'</div>'+scopeSection(item,visit):
      measurementsHtml(item)+(extra?anchor(row,'experiments/all',extra+'核对全部问题 →'):'');
    return '<article class="vb-row" data-vb-row="'+row.id+'"><div class="vb-project">'+
      '<label class="vb-choice"><input type="checkbox" data-vb-id="'+row.id+'" aria-label="选择项目 '+esc(row.title)+'"'+
      (checked?' checked':'')+'></label><div>'+
      '<div class="v-title">'+anchor(row,'',row.title,'vb-name')+pill(row.state,states,stateColors)+'</div>'+
      '<small>AD-'+row.id+' · '+esc(demandOwnerText(row))+'</small></div></div><div class="vb-content">'+
      current+
      briefingOrder({decisions:decisionBody,
        blockers:blocker?'<div class="vb-line"><b>阻塞记录</b>'+anchor(row,'memory/'+blocker.id+'/v'+blocker.version,blocker.text)+'</div>':'',
        upcoming:follow?'<div class="vb-line"><b class="'+(due?'vb-check':'')+'">下一步</b><div>'+
          steps.map(s=>anchor(row,s.path,s.text)).join('')+'</div></div>':''
      }).join('')+
      (!draft&&doc?'<div class="vb-line"><b>近期文档</b>'+anchor(row,'docs/'+doc.id+'/v'+doc.version,doc.title+' v'+doc.version)+'</div>':'')+
      (!draft&&!results.length&&!blocker&&!follow&&!doc&&row.state!=='实验中'?'<small>暂无新的跟进安排</small>':'')+
      '</div><div class="v-tools vb-actions">'+actions+'</div></article>';
  }

  const initialVisit=(format='brief',selected=new Set())=>({key:visitKey(),auth:authKey(),mode:selected.size?'picked':'all',
    format,selected,page:0,changed:false,emptied:false,pruned:0,scopes:new Map()});
  function openSelection(ids,format='brief'){
    syncVisit();
    if(!Array.isArray(ids)||!Object.hasOwn(formats,format)||!allowed())return false;
    const visible=new Set(rows.filter(eligible).map(r=>String(r.id)));
    if(!ids.length||!ids.every(id=>visible.has(String(id))))return false;
    clearReturnBoundary();
    briefVisit=initialVisit(format,new Set(ids.map(Number)));
    if(location.hash==='#projects/morning')ProjectSpace.render();
    else location.hash='#projects/morning';
    return true;
  }
  async function batch(subset,format,today,signal){
    const list=subset.map(w=>w.row);
    const timeout=globalThis.AbortSignal?.any&&AbortSignal.timeout?AbortSignal.any([signal,AbortSignal.timeout(15000)]):signal;
    const [analyses,memory]=await Promise.allSettled([readBrief(list,timeout),FlowMemoryStore.brief(list,timeout)]);
    if(signal?.aborted)return [];
    const denied=[analyses,memory].some(r=>[401,403].includes(r.reason?.status));
    if(denied)return null;
    const feedback=feedbackRecords();
    return subset.map(w=>{
      try{
        if(memory.value)return digest(w,memory.value.find(n=>n.demand===w.row.id),analyses.value,format,today,
          feedback.filter(f=>f.demandId===w.row.id));
      }catch{/* Treat an unrecognized or incomplete response as unverified. */}
      return {work:w,issue:'项目记录暂不可用，请重新读取。',results:[],changes:[],baseCards:[],questionTotal:0,baseCount:0,extraCount:0};
    });
  }

  function assemble(items,total,format,today,scope){
    const good=items.filter(i=>!i.issue),skipped=total-good.length;
    const extraCount=format==='brief'?0:good.reduce((n,i)=>n+(i.extraCount||0),0);
    const includedQuestions=good.reduce((n,i)=>n+i.results.length,0);
    const totalQuestions=good.reduce((n,i)=>n+(i.questionTotal||0),0);
    const header=[demoMode?'模拟':'',format==='brief'?'项目简报':formats[format],
      format==='brief'?today:rangeText(format,today),scope,
      skipped?'仅含已核对的 '+good.length+'/'+total+' 项，跳过 '+skipped+' 项':good.length+' 项',
      extraCount?'含补入分析 '+extraCount+' 题':''].filter(Boolean).join(' · ');
    const note=format==='brief'?'':'动态按保存或回传日摘录，手记只列最近记录和决定的版本。当前快照按各自统计期展示。';
    const text=[[header,note].filter(Boolean).join('\n'),...good.map(i=>i.lines.join('\n'))].join('\n\n');
    return {text,count:good.length,skipped,extraCount,includedQuestions,totalQuestions,
      signature:JSON.stringify([text,items.map(i=>i.mark||[i.work.row.id,i.issue])])};
  }
  function board(root){
    const fromProject=root.querySelector('[data-v-switch]')?.value;
    syncVisit();
    root.innerHTML=back();
    if(!allowed()){clearReturnHint();return;}
    const today=reportToday(),work=projectProgress.list(rows,feedbackRecords(),today).filter(w=>eligible(w.row))
      .sort((x,y)=>Number(y.due)-Number(x.due)||Number(y.row.state==='实验中')-Number(x.row.state==='实验中'));
    if(!briefVisit)briefVisit=initialVisit();
    const visit=briefVisit,{selected}=visit;
    if(!visit.scopes)visit.scopes=new Map();
    const locator=visit.locator?.scope===pinScopeKey()&&visit.format==='day'&&selected.has(visit.locator.id)?visit.locator:null;
    delete visit.locator;
    // Locate and move focus once. History traversal may revisit the same draft.
    if(locator)visit.returnQuestion={id:locator.id,key:locator.key,receipt:locator.receipt,scope:locator.scope};
    const backQuestion=visit.returnQuestion;
    const pendingReturn=visit.returnTo;
    clearReturnHint(visit);
    root.insertAdjacentHTML('beforeend','<div class="v-line v-lead"><div><h1>早间简报'+(demoMode?' <small>模拟</small>':'')+'</h1>'+
      '<p>在办共享项目 · 到期跟进优先 · <span data-vb-date></span></p></div><div class="v-tools">'+
      btn('read','重新读取','outline')+btn('copy','复制本页简报','primary',true)+'</div></div>'+
      '<section class="v-card vb-board"><div class="v-line"><div class="v-scopes" role="group" aria-label="简报格式">'+
      Object.entries(formats).map(([k,label])=>btn(k,label,'')).join('')+'</div><div class="v-tools">'+
      '<select aria-label="简报项目范围"><option value="all">全部在办</option><option value="running">实验中</option>'+
      '<option value="due">今天及逾期</option><option value="picked">只看已选</option></select>'+
      '<small data-vb-count></small><div class="v-tools" data-vb-pager></div></div></div>'+
      '<div class="v-line vb-options"><div class="v-tools">'+
      '<label class="vb-choice"><input type="checkbox" data-vb-all disabled>全选本页</label>'+
      '<label class="vb-choice"><input type="checkbox" data-vb-changes>仅看本页变化 <span data-vb-changed></span></label></div>'+
      '<div class="v-tools"><small data-vb-summary></small>'+btn('clear','清空已选')+btn('use-page','改用本页')+'</div></div>'+
      '<div role="status" aria-live="polite" data-vb-status></div><section class="vb-review" hidden aria-label="草稿核对"></section>'+
      '<div data-vb-content></div></section>');
    const get=s=>root.querySelector(s),node=get('.vb-board'),{signal,live,mounted}=session(node);
    const copy=get('[data-vb=copy]'),content=get('[data-vb-content]'),info=get('[data-vb-status]'),review=get('.vb-review');
    const filter=get('[aria-label=简报项目范围]'),changed=get('[data-vb-changes]'),all=get('[data-vb-all]');
    const anchorSlot=a=>a.matches('.vb-name')?'title':
      a.closest('.vb-recap')?'recap':
      a.closest('.vb-measurement')?'measurement':
      a.closest('.vb-scope-panel')?'scope':
      a.closest('.vb-actions')?'actions':'content';
    let seq=0,pending,reading=false,locked=false,needsReload=false,items=[],draft,preview,checking=null;
    let restore=null,restoreCtrl=null,baseX=window.scrollX,baseY=window.scrollY;
    const panelCtrls=new Map(),panelSeq=new Map();
    let userMoved=false;
    if(locator){
      for(const type of ['pointerdown','keydown','wheel','touchstart','focusin']){
        document.addEventListener(type,()=>{userMoved=true;},{once:true,signal,capture:true,passive:true});
      }
    }
    if(backQuestion){
      // Every Back must reverify the receipt, including after a browser Forward.
      const {id,key,receipt,scope}=backQuestion;
      const origin=ProjectSpace.path({id},'experiments','q-'+key);
      window.addEventListener('popstate',()=>{
        if(!locked&&!document.hidden&&briefVisit===visit&&visit.returnQuestion===backQuestion&&
            location.hash===origin&&scope===pinScopeKey()&&rows.some(row=>row.id===id&&eligible(row)))
          pinQuestion({demandId:id,key,receipt});
      },{signal,capture:true});
    }
    function abortPanel(rowId,{markCancelled=false,patchDom=false}={}){
      const ctrl=panelCtrls.get(rowId);
      if(ctrl){ctrl.abort();panelCtrls.delete(rowId);}
      panelSeq.set(rowId,(panelSeq.get(rowId)||0)+1);
      const scope=getScope(visit,rowId,false);
      const wasBusy=Boolean(ctrl||scope?.loading);
      if(scope&&wasBusy){
        scope.loading=false;
        scope.page=1;
        scope.pageData=null;
        scope.error=markCancelled&&scope.open?'上次读取已取消，请重新读取。':'';
        if(patchDom&&scope.open&&!locked&&mounted()&&!document.hidden&&visit.format!=='brief'){
          const item=items.find(i=>i.work.row.id===rowId);
          const browserEl=content.querySelector('[data-vb-scope-browser="'+rowId+'"]');
          if(item&&!item.issue&&browserEl){
            browserEl.innerHTML=scopeBrowserInnerHtml(item,scope);
            syncScopeDisabled();
          }
        }
      }
    }
    function abortAllPanels(opts={}){
      const ids=new Set([...panelCtrls.keys(),...(visit.scopes?visit.scopes.keys():[])]);
      for(const id of ids)abortPanel(id,opts);
    }
    signal.addEventListener('abort',()=>abortAllPanels(),{once:true});
    function cancelRestore(){
      restore=null;
      restoreCtrl?.abort();
      restoreCtrl=null;
    }
    function findRestoreTarget(target){
      if(!Number.isSafeInteger(target?.rowId)||target.rowId<=0)return null;
      const rowEl=content.querySelector('[data-vb-row="'+target.rowId+'"]');
      if(!rowEl)return null;
      const links=[...rowEl.querySelectorAll('a[href]')];
      const bySlot=links.filter(a=>anchorSlot(a)===target.slot&&a.getAttribute('href')===target.href);
      if(bySlot.length)return bySlot[Math.min(target.index||0,bySlot.length-1)];
      const byHref=links.find(a=>a.getAttribute('href')===target.href);
      if(byHref)return byHref;
      return rowEl.querySelector('a.vb-name');
    }
    if(pendingReturn&&!document.hidden&&fromProject===String(pendingReturn.rowId)&&
        pendingReturn.auth===authKey()&&pendingReturn.today===today&&
        pendingReturn.format===visit.format&&pendingReturn.mode===visit.mode&&
        pendingReturn.page===visit.page&&pendingReturn.changed===visit.changed){
      restore=pendingReturn;
      restoreCtrl=new AbortController();
      signal.addEventListener('abort',cancelRestore,{once:true,signal:restoreCtrl.signal});
      for(const type of ['pointerdown','keydown','wheel','touchstart','pagehide'])
        window.addEventListener(type,cancelRestore,{signal:restoreCtrl.signal,capture:true,passive:true});
      document.addEventListener('focusin',cancelRestore,{signal:restoreCtrl.signal,capture:true,passive:true});
      document.addEventListener('visibilitychange',()=>{if(document.hidden)cancelRestore();},{signal:restoreCtrl.signal});
    }
    filter.value=visit.mode;changed.checked=visit.changed;
    const visible=()=>items.filter(i=>!visit.changed||i.changes.length||i.issue);
    const ready=()=>visible().filter(i=>!i.issue);
    function rebuildItem(item,scope,verified=null){
      if(!item||item.issue||!item._source)return item;
      const {memo,cards,total,projection,enabled,feedback}=item._source;
      const data={items:cards,totals:{[item.work.row.id]:total},projection,enabled};
      const extra=visit.format==='brief'?null:(verified||verifiedExtraFromScope(scope,cards,item.work.row));
      return digest(item.work,memo,data,visit.format,today,feedback,extra);
    }
    function syncScopeDisabled(){
      const busy=locked||reading||Boolean(checking);
      for(const el of content.querySelectorAll('[data-vb-scope-toggle],[data-vb-scope-op],[data-vb-scope-pick],[data-vb-scope-jump]')){
        if(el.dataset.vbScopeOp==='preview')
          el.hidden=visit.format!=='day'||selected.size!==1||!selected.has(Number(el.dataset.vbScopeRow));
        el.disabled=busy||el.dataset.vbScopeDisabled==='1';
      }
    }
    function viewportBounds(){
      const bar=document.querySelector('.work>.top');
      const topBar=bar?Math.max(0,Math.round(bar.getBoundingClientRect().bottom)):0;
      const vh=Math.min(window.innerHeight,globalThis.visualViewport?.height||window.innerHeight);
      const safeTop=topBar+8;
      const toast=document.querySelector('#toast.show')?.getBoundingClientRect();
      const bottom=toast?.height?Math.min(vh,toast.top):vh;
      return {safeTop,safeBottom:Math.max(safeTop+40,Math.floor(bottom)-8)};
    }
    function revealRange(first,last=first){
      if(!(first instanceof Element)||!first.isConnected)return;
      const end=last instanceof Element&&last.isConnected?last:first;
      const a=first.getBoundingClientRect(),b=end.getBoundingClientRect();
      if((a.width<=0&&a.height<=0)||(b.width<=0&&b.height<=0))return;
      const top=Math.min(a.top,b.top),bottom=Math.max(a.bottom,b.bottom);
      const {safeTop,safeBottom}=viewportBounds();
      if(top>=safeTop&&bottom<=safeBottom)return;
      if(bottom-top<=safeBottom-safeTop){
        if(top<safeTop)window.scrollBy({top:top-safeTop,behavior:'instant'});
        else if(bottom>safeBottom)window.scrollBy({top:bottom-safeBottom,behavior:'instant'});
      }else if(b.height<=safeBottom-safeTop){
        if(b.top<safeTop)window.scrollBy({top:b.top-safeTop,behavior:'instant'});
        else if(b.bottom>safeBottom)window.scrollBy({top:b.bottom-safeBottom,behavior:'instant'});
      }else if(a.top<safeTop||a.bottom>safeBottom){
        window.scrollBy({top:a.top-safeTop,behavior:'instant'});
      }
    }
    function revealFocusTarget(el){
      if(!(el instanceof Element)||!el.isConnected)return;
      if(globalThis.ProjectSpace?.revealFocused)ProjectSpace.revealFocused(el);
      else revealRange(el);
    }
    function hadCheckFocus(){
      const active=document.activeElement;
      return !active||active===document.body||active===document.documentElement||
        review.contains(active)||info.contains(active);
    }
    function endCheck(){
      checking=null;preview=null;review.hidden=true;review.replaceChildren();
    }
    function reset(keepRestore=false){
      if(!keepRestore)cancelRestore();
      pending?.abort();seq++;endCheck();
    }
    function begin(keepRestore=false,panelOpts={}){
      reset(keepRestore);abortAllPanels(panelOpts);pending=new AbortController();
      const ticket=seq;
      const safe=()=>!locked&&ticket===seq&&live()&&briefVisit===visit&&!document.hidden&&today===reportToday();
      const request=globalThis.AbortSignal?.any?AbortSignal.any([signal,pending.signal]):pending.signal;
      if(!globalThis.AbortSignal?.any)signal.addEventListener('abort',()=>pending.abort(),{once:true,signal:pending.signal});
      copy.disabled=all.disabled=true;
      return {safe,request,ticket};
    }
    function startCheck(ticket,confirm,total,statusText,detailText){
      const hint=selected.size?'可按 Esc 或点击“取消核对”停止，保留已选 '+selected.size+' 项。':
        '可按 Esc 或点击“取消核对”停止，保留当前范围与页面。';
      if(confirm){
        info.textContent=statusText;
        review.innerHTML='<div class="vb-content"><div class="v-line"><h2>正在核对'+formats[visit.format]+' · '+total+' 项</h2>'+
          btn('cancel-check','取消核对','outline')+'</div><p data-vb-check-note></p><small>'+hint+'</small></div>';
        const note=review.querySelector('[data-vb-check-note]');
        note.textContent=detailText;
        review.hidden=false;
        const cancelBtn=review.querySelector('[data-vb=cancel-check]');
        checking={ticket,confirm,note,cancelBtn};
        syncScopeDisabled();
        revealRange(info,review);
        if(!document.querySelector('dialog[open]'))cancelBtn?.focus({preventScroll:true});
      }else{
        info.innerHTML='<div class="v-line"><div><div data-vb-check-note></div><small>'+hint+'</small></div>'+
          btn('cancel-check','取消核对','outline')+'</div>';
        const note=info.querySelector('[data-vb-check-note]');
        note.textContent=statusText;
        const cancelBtn=info.querySelector('[data-vb=cancel-check]');
        checking={ticket,confirm,note,cancelBtn};
        syncScopeDisabled();
        revealRange(info);
        if(!document.querySelector('dialog[open]'))cancelBtn?.focus({preventScroll:true});
      }
    }
    function setCheckProgress(statusText,detailText){
      if(!checking)return;
      if(checking.confirm){
        info.textContent=statusText;
        checking.note.textContent=detailText;
      }else{
        checking.note.textContent=statusText;
      }
    }
    function cancelCheck(){
      if(!checking||!mounted()||document.hidden)return;
      if(locked||!live()||briefVisit!==visit||today!==reportToday())return staleAuth();
      const keepFocus=hadCheckFocus();
      reset();
      controls();
      const count=selected.size;
      info.textContent=count?'已取消核对，保留已选 '+count+' 项。可再次预览并确认。':
        '已取消核对，保留当前范围与页面。可再次预览并确认。';
      if(keepFocus){
        const target=!copy.disabled?copy:get('[data-vb=read]');
        if(target){
          target.focus({preventScroll:true});
          revealRange(info,target);
          revealFocusTarget(target);
          return;
        }
      }
      revealRange(info);
    }
    function lockControls(){
      copy.disabled=all.disabled=changed.disabled=filter.disabled=get('[data-vb=clear]').disabled=true;
      const usePage=get('[data-vb=use-page]');
      if(usePage){usePage.hidden=true;usePage.disabled=true;}
      for(const b of node.querySelectorAll('.v-scopes [data-vb]'))b.disabled=true;
      syncScopeDisabled();
    }
    function halt(message,dropVisit){
      locked=true;abortAllPanels();reset();items=[];reading=false;content.replaceChildren();
      get('[data-vb-count]').textContent='';get('[data-vb-pager]').replaceChildren();
      if(dropVisit){clearReturnBoundary();briefVisit=null;}else syncVisit();
      if(briefVisit!==visit){selected.clear();visit.scopes?.clear();visit.emptied=false;visit.pruned=0;}
      info.textContent=message;
      controls();lockControls();
      if(mounted())revealRange(info);
    }
    function staleAuth(){
      halt(allowed()?'权限或视图已变化，已停止当前操作。请点击“重新读取”核对。':'登录或权限已变化，请刷新工作台。',false);
    }
    function ended(){
      halt('登录或权限已变化，请重新读取或刷新工作台。',true);
    }
    function stale(ticket){
      if(ticket!==seq||!mounted()||document.hidden)return false;
      if(locked||!live()||briefVisit!==visit||today!==reportToday()){staleAuth();return true;}
      return false;
    }
    async function reload(button){
      if(locked||!live()||briefVisit!==visit||today!==reportToday())return void (allowed()?ProjectSpace.render():staleAuth());
      const row=work.find(w=>rows.includes(w.row)&&eligible(w.row))?.row;
      if(!row)return void refresh();
      const {safe,ticket}=begin();
      button.disabled=true;info.textContent='正在重新读取共享项目和跟进…';
      try{
        const ok=await ProjectSpace.reload(row,safe);
        if(!ok)stale(ticket);
      }catch(e){
        if(safe()){info.textContent=e.message;controls();}
        else stale(ticket);
      }finally{button.disabled=false;}
    }
    function controls(){
      const page=visible(),ok=ready(),count=selected.size,emptied=!!visit.emptied&&!count;
      const here=page.filter(i=>selected.has(i.work.row.id)).length;
      const usePage=get('[data-vb=use-page]');
      if(locked){
        all.checked=all.indeterminate=false;
        get('[data-vb-summary]').textContent='';
        get('[data-vb=clear]').hidden=true;
        if(usePage)usePage.hidden=true;
        get('[data-vb-changed]').textContent='';
        copy.textContent='待重新读取';
        syncScopeDisabled();
        return;
      }
      changed.disabled=get('[data-vb=clear]').disabled=reading;
      filter.disabled=false;
      for(const b of node.querySelectorAll('.v-scopes [data-vb]'))b.disabled=false;
      if(usePage){usePage.hidden=!emptied;usePage.disabled=reading;}
      all.checked=!!ok.length&&ok.every(i=>selected.has(i.work.row.id));
      all.indeterminate=!all.checked&&here>0;all.disabled=!ok.length||reading;
      get('[data-vb-summary]').textContent=count?'已选 '+count+' 项'+(!reading&&count>here?'，含当前列表外 '+(count-here)+' 项':''):
        emptied?'已选 0 项':'未勾选时使用本页，可跨页勾选';
      get('[data-vb=clear]').hidden=!count;
      filter.querySelector('[value=picked]').disabled=!count;
      get('[data-vb-changed]').textContent=items.length?items.filter(i=>i.changes.length).length+'/'+items.length:'';
      get('[data-vb-date]').textContent=rangeText(visit.format,today);
      for(const b of node.querySelectorAll('.v-scopes [data-vb]'))b.setAttribute('aria-pressed',b.dataset.vb===visit.format);
      copy.disabled=reading||emptied||(!count&&!ok.length);
      copy.textContent=count?'预览已选 '+count+' 项':emptied?'预览已选 0 项':
        (page.length!==ok.length?'核对本页':visit.format==='brief'?'复制本页':'预览本页')+formats[visit.format];
      syncScopeDisabled();
    }
    function statusSummaryText(page,count,emptied,scope,prunedNote){
      if(emptied)return '原已选项目均已失效，未自动改用本页。'+(visit.mode==='picked'?'可改用本页，或切换范围重新勾选。':'可重新勾选，或改用本页。');
      if(!page.length)return prunedNote+(items.length?'本页摘要未见变化。可取消筛选或翻页查看。':'当前范围暂无在办的共享项目。');
      if(draft.skipped)return prunedNote+draft.skipped+' 项未核对。请重新读取。'+(draft.count?'也可在查看草稿后跳过未核对项。':'');
      if(visit.format==='brief'){
        return prunedNote+(page.some(i=>i.enabled)?scope+' '+count+' 个项目有本段分析。':'本页项目暂无可读取的分析应用。')+
          '每项最多列 4 个分析问题，各取一项主口径指标。复制不含推断和建议。';
      }
      const extraTotal=page.reduce((n,i)=>n+(i.extraCount||0),0);
      const recheckTotal=page.reduce((n,i)=>n+(getScope(visit,i.work.row.id)?.recheck.size||0),0);
      const verifyErrTotal=page.filter(i=>getScope(visit,i.work.row.id)?.verifyError).length;
      const scopeHint=[
        extraTotal?'已额外补入 '+extraTotal+' 题':'',
        recheckTotal?recheckTotal+' 题需重新核对':'',
        verifyErrTotal?verifyErrTotal+' 项待重试':''
      ].filter(Boolean).join('，');
      return prunedNote+'动态按保存或回传日摘录，快照保留原统计期。默认每项列最近 4 题，可展开「核对范围」按需补入；'+
        (scopeHint?scopeHint+'。':'')+'各取一项主口径指标，复制不含推断和建议。';
    }
    function paint(){
      const page=visible(),count=page.filter(i=>i.results.length).length,emptied=!!visit.emptied&&!selected.size;
      const scope=visit.changed?'本页变化':'本页';
      const prunedNote=visit.pruned&&selected.size?'已移除 '+visit.pruned+' 个失效项目。':'';
      draft=assemble(page,page.length,visit.format,today,scope);
      content.innerHTML=page.map(i=>briefItem(i,visit)).join('');
      info.textContent=statusSummaryText(page,count,emptied,scope,prunedNote);
      controls();
      if(restore){
        const target=restore;
        cancelRestore();
        const idle=!document.activeElement||document.activeElement===document.body||document.activeElement===document.documentElement;
        if(idle&&!document.hidden&&!document.querySelector('dialog[open]')&&
            window.scrollX===baseX&&window.scrollY===baseY){
          const back=findRestoreTarget(target);
          if(back){
            back.focus({preventScroll:true});
            back.scrollIntoView({block:'nearest',behavior:'instant'});
          }
        }
      }
    }
    function syncBoardSummary(){
      const page=visible(),count=page.filter(i=>i.results.length).length,emptied=!!visit.emptied&&!selected.size;
      const scope=visit.changed?'本页变化':'本页';
      const prunedNote=visit.pruned&&selected.size?'已移除 '+visit.pruned+' 个失效项目。':'';
      draft=assemble(page,page.length,visit.format,today,scope);
      info.textContent=statusSummaryText(page,count,emptied,scope,prunedNote);
      controls();
    }
    function resolveScopeFocus(rowId,hint){
      const rowEl=content.querySelector('[data-vb-row="'+rowId+'"]');
      if(!rowEl)return get('[data-vb-changes]')||info;
      const panel=rowEl.querySelector('[data-vb-scope-panel="'+rowId+'"]');
      if(hint?.kind==='pick'&&hint.key){
        const box=panel?.querySelector('[data-vb-scope-pick="'+rowId+'"][data-vb-scope-key="'+CSS.escape(hint.key)+'"]');
        if(box&&!box.disabled)return box;
      }
      if(hint?.kind==='jump'){
        const sel=panel?.querySelector('[data-vb-scope-jump="'+rowId+'"]');
        if(sel&&!sel.disabled)return sel;
        const errRetry=panel?.querySelector('[data-vb-scope-error="'+rowId+'"] [data-vb-scope-op="reload"],[data-vb-scope-legacy="'+rowId+'"] [data-vb-scope-op="reload"]');
        if(errRetry&&!errRetry.disabled)return errRetry;
      }
      if(hint?.kind==='page'){
        const dir=hint.dir;
        const buttons=[...(panel?.querySelectorAll('[data-vb-scope-pager="'+rowId+'"] [data-vb-scope-op="page"]')||[])];
        const pref=dir>0?buttons[1]:buttons[0];
        const alt=dir>0?buttons[0]:buttons[1];
        if(pref&&!pref.disabled)return pref;
        if(alt&&!alt.disabled)return alt;
        const sel=panel?.querySelector('[data-vb-scope-jump="'+rowId+'"]');
        if(sel&&!sel.disabled)return sel;
        const errRetry=panel?.querySelector('[data-vb-scope-error="'+rowId+'"] [data-vb-scope-op="reload"],[data-vb-scope-legacy="'+rowId+'"] [data-vb-scope-op="reload"]');
        if(errRetry&&!errRetry.disabled)return errRetry;
      }
      if(hint?.kind==='revoke'){
        const nextBtn=panel?.querySelector('[data-vb-scope-op="revoke"]');
        if(nextBtn&&!nextBtn.disabled)return nextBtn;
        if(hint.key){
          const box=panel?.querySelector('[data-vb-scope-pick="'+rowId+'"][data-vb-scope-key="'+CSS.escape(hint.key)+'"]');
          if(box&&!box.disabled)return box;
        }
      }
      if(hint?.kind==='recheck'){
        const nextBtn=panel?.querySelector('[data-vb-scope-op="dismiss-recheck"],[data-vb-scope-op="retry-verify"]');
        if(nextBtn&&!nextBtn.disabled)return nextBtn;
      }
      if(hint?.kind==='reload'){
        const errRetry=panel?.querySelector('[data-vb-scope-error="'+rowId+'"] [data-vb-scope-op="reload"],[data-vb-scope-legacy="'+rowId+'"] [data-vb-scope-op="reload"]');
        if(errRetry&&!errRetry.disabled)return errRetry;
        const sel=panel?.querySelector('[data-vb-scope-jump="'+rowId+'"]');
        if(sel&&!sel.disabled)return sel;
        const reloadBtn=panel?.querySelector('[data-vb-scope-op="reload"]');
        if(reloadBtn&&!reloadBtn.disabled)return reloadBtn;
      }
      return rowEl.querySelector('[data-vb-scope-toggle="'+rowId+'"]');
    }
    function focusAndReveal(target){
      if(!target||target.disabled)return;
      if(document.activeElement!==target)target.focus({preventScroll:true});
      revealFocusTarget(target);
      const card=target.closest('.vb-scope-item');
      if(card?.querySelector('[data-vb-scope-op="preview"]:not([hidden])'))revealRange(card);
    }
    // Patch only the affected row's dynamic slots so independent controls (such as
    // this row's or another row's project checkbox) are never detached or robbed of focus.
    function patchRow(rowId,{mode='panel',focusHint=null,triggerEl=null,asyncOp=false}={}){
      const item=items.find(i=>i.work.row.id===rowId);
      const scope=getScope(visit,rowId,false);
      const domIds=[...content.querySelectorAll('[data-vb-row]')].map(el=>Number(el.dataset.vbRow));
      const nextIds=visible().map(i=>i.work.row.id);
      const listChanged=domIds.length!==nextIds.length||domIds.some((id,idx)=>id!==nextIds[idx]);
      const active=document.activeElement;
      const isIdle=!active||active===document.body||active===document.documentElement;
      const rowEl=content.querySelector('[data-vb-row="'+rowId+'"]');
      const scopeHost=rowEl?.querySelector('[data-vb-scope-host="'+rowId+'"]');
      const panelSlot=rowEl?.querySelector('[data-vb-scope-panel-slot="'+rowId+'"]');
      const browserEl=rowEl?.querySelector('[data-vb-scope-browser="'+rowId+'"]');
      if(listChanged||!rowEl||!item||item.issue){
        const keep=Boolean(focusHint)&&(isIdle||active===triggerEl||Boolean(scopeHost?.contains(active)));
        let preserveSelector='';
        if(!keep&&active instanceof Element&&content.contains(active)){
          if(active.hasAttribute('data-vb-id'))preserveSelector='[data-vb-id="'+CSS.escape(active.dataset.vbId)+'"]';
          else if(active.hasAttribute('data-vb-scope-toggle'))preserveSelector='[data-vb-scope-toggle="'+CSS.escape(active.dataset.vbScopeToggle)+'"]';
        }
        paint();
        if(keep)focusAndReveal(resolveScopeFocus(rowId,focusHint));
        else if(preserveSelector)content.querySelector(preserveSelector)?.focus({preventScroll:true});
        return;
      }
      if(mode==='browser'&&browserEl&&scope?.open){
        const keep=Boolean(focusHint)&&(isIdle||active===triggerEl||browserEl.contains(active));
        browserEl.innerHTML=scopeBrowserInnerHtml(item,scope);
        const countsEl=rowEl.querySelector('[data-vb-scope-counts="'+rowId+'"]');
        if(countsEl)countsEl.innerHTML=scopeBarCountsHtml(item,scope);
        const barEl=rowEl.querySelector('[data-vb-scope-bar="'+rowId+'"]');
        if(barEl)barEl.classList.toggle('has-warn',Boolean((scope?.recheck?.size||0)>0||scope?.verifyError));
        syncScopeDisabled();
        if(keep)focusAndReveal(resolveScopeFocus(rowId,focusHint));
        return;
      }
      const replacedScope=asyncOp?(panelSlot||scopeHost):scopeHost;
      const keep=Boolean(focusHint)&&(isIdle||active===triggerEl||Boolean(replacedScope?.contains(active)));
      const recapSlot=rowEl.querySelector('[data-vb-recap-slot="'+rowId+'"]');
      if(recapSlot)recapSlot.innerHTML=recapHtml(item);
      const measSlot=rowEl.querySelector('[data-vb-measurements-slot="'+rowId+'"]');
      if(measSlot)measSlot.innerHTML=measurementsHtml(item);
      const barEl=rowEl.querySelector('[data-vb-scope-bar="'+rowId+'"]');
      const countsEl=rowEl.querySelector('[data-vb-scope-counts="'+rowId+'"]');
      const toggleBtn=rowEl.querySelector('[data-vb-scope-toggle="'+rowId+'"]');
      const barActions=rowEl.querySelector('[data-vb-scope-bar-actions="'+rowId+'"]');
      const hasScope=Boolean(item.questionTotal||(scope?.recheck?.size||0)||(scope?.picks?.size||0)||scope?.verifyError);
      if(hasScope&&barEl&&countsEl&&toggleBtn&&panelSlot){
        const isOpen=Boolean(scope?.open),hasVerifyErr=Boolean(scope?.verifyError),warn=(scope?.recheck?.size||0)>0||hasVerifyErr;
        barEl.classList.toggle('has-warn',warn);
        countsEl.innerHTML=scopeBarCountsHtml(item,scope);
        toggleBtn.setAttribute('aria-expanded',String(isOpen));
        toggleBtn.textContent=isOpen?'收起范围':'核对范围';
        const existingRetry=barActions?.querySelector('[data-vb-scope-op="retry-verify"]');
        if(hasVerifyErr&&!existingRetry&&barActions){
          toggleBtn.insertAdjacentHTML('beforebegin','<button type="button" class="v-link" data-vb-scope-op="retry-verify" data-vb-scope-row="'+rowId+'">重试核对</button>');
        }else if(!hasVerifyErr&&existingRetry){
          existingRetry.remove();
        }
        panelSlot.innerHTML=scopePanelHtml(item,visit);
      }else if(scopeHost){
        scopeHost.outerHTML=scopeSection(item,visit);
      }
      syncBoardSummary();
      if(keep)focusAndReveal(resolveScopeFocus(rowId,focusHint));
    }
    async function loadScopePage(rowId,targetPage,focusHint=null,triggerEl=null){
      if(locked||!live()||briefVisit!==visit||document.hidden||today!==reportToday()||visit.format==='brief')return;
      const itemIdx=items.findIndex(i=>i.work.row.id===rowId);
      if(itemIdx<0||items[itemIdx].issue)return;
      const item=items[itemIdx],row=item.work.row,baseCards=item.baseCards,baseTotal=item.questionTotal;
      if(baseTotal<=4||!Number.isSafeInteger(targetPage)||targetPage<1)return;
      const maxPage=Math.max(1,Math.ceil(baseTotal/briefPageSize));
      targetPage=Math.min(targetPage,maxPage);
      const scope=getScope(visit,rowId,true);
      abortPanel(rowId);
      const mySeq=(panelSeq.get(rowId)||0)+1;
      panelSeq.set(rowId,mySeq);
      const ctrl=new AbortController();
      panelCtrls.set(rowId,ctrl);
      const reqSignal=globalThis.AbortSignal?.any?AbortSignal.any([signal,ctrl.signal]):ctrl.signal;
      const startAuth=authKey(),expectedVersion=demoMode?'demo':workspaceState.access.demandVersions?.[row.id];
      const expectedSegment=activeSegment(row).number;
      scope.page=targetPage;scope.loading=true;scope.error='';scope.legacy422=false;scope.pageData=null;
      const hadPanel=Boolean(content.querySelector('[data-vb-scope-browser="'+rowId+'"]'));
      patchRow(rowId,{mode:hadPanel?'browser':'panel',focusHint:null,triggerEl,asyncOp:true});
      let itemMutated=false;
      const stillValid=()=>!reqSignal.aborted&&panelSeq.get(rowId)===mySeq&&!locked&&live()&&
        authKey()===startAuth&&briefVisit===visit&&!document.hidden&&today===reportToday()&&
        visit.format!=='brief'&&rows.includes(row)&&eligible(row);
      const reconcilePagePicks=vp=>{
        if(!scope.picks.size)return;
        const baseKeys=new Set(baseCards.map(c=>c.key));
        let mutated=false;
        for(const pick of [...scope.picks.values()]){
          if(pick.page!==vp.page)continue;
          const idx=vp.items.findIndex(c=>c.key===pick.key);
          const card=idx>=0?vp.items[idx]:null;
          const actualPos=idx>=0?vp.range.first+idx:0;
          let reason='';
          if(!card)reason='原题已不在当前范围，请重新核对';
          else if(baseKeys.has(pick.key))reason='本题已进入默认前 4 题，无需重复补入';
          else if(actualPos!==pick.position)reason='题目顺序已变化，请重新核对并选择';
          else if(card.latestAttempt.id!==pick.receipt)reason='本题已有新结果，请重新核对后再选择';
          else if(card.latestAttempt.demandVersion!==pick.demandVersion||card.latestAttempt.demandVersion!==expectedVersion)
            reason='项目版本已变化，请重新核对';
          else if(card.latestAttempt.segment!==pick.segment||card.latestAttempt.segment!==expectedSegment)
            reason='实验分段已变化，请重新核对';
          else if(card.status!==pick.status)reason='题目状态已更新，请重新核对';
          if(reason){movePicksToRecheck(scope,reason,[pick.key]);mutated=true;}
          else{pick.card=card;pick.label=label(card);}
        }
        if(mutated){items[itemIdx]=rebuildItem(items[itemIdx],scope);itemMutated=true;}
      };
      try{
        let baselineP1=null;
        if(targetPage>1&&(!scope.revision||scope.total!==baseTotal||scope.demandVersion!==expectedVersion||scope.segment!==expectedSegment)){
          const raw1=await readBriefPage(row,1,reqSignal);
          if(!stillValid())return;
          baselineP1=validateBriefPage(row,1,raw1);
          if(!baselineP1.ok){
            if(scope.picks.size){movePicksToRecheck(scope,baselineP1.reason+'，请重新核对');itemMutated=true;}
            scope.revision='';scope.pageData=null;scope.error=baselineP1.reason+'。';
            if(itemMutated)items[itemIdx]=rebuildItem(items[itemIdx],scope);
            return;
          }
          if(!matchesBaseTop4(baselineP1,baseCards,baseTotal)){
            if(scope.picks.size){movePicksToRecheck(scope,'分析列表已更新，请重新核对并选择');itemMutated=true;}
            scope.revision='';scope.pageData=null;
            scope.error='分析列表刚有更新，请点击顶部「重新读取」后再核对范围。';
            if(itemMutated)items[itemIdx]=rebuildItem(items[itemIdx],scope);
            return;
          }
          if(scope.revision&&scope.revision!==baselineP1.range.revision&&scope.picks.size){
            movePicksToRecheck(scope,'分析范围或最新结果已更新，请重新核对并选择');
            items[itemIdx]=rebuildItem(items[itemIdx],scope);itemMutated=true;
          }
          scope.revision=baselineP1.range.revision;scope.total=baselineP1.range.total;
          scope.demandVersion=expectedVersion;scope.segment=expectedSegment;
        }
        const raw=await readBriefPage(row,targetPage,reqSignal);
        if(!stillValid())return;
        const vp=validateBriefPage(row,targetPage,raw);
        if(!vp.ok){
          if(scope.picks.size){movePicksToRecheck(scope,vp.reason+'，请重新核对');itemMutated=true;}
          scope.revision='';scope.pageData=null;scope.error=vp.reason+'。';
          if(itemMutated)items[itemIdx]=rebuildItem(items[itemIdx],scope);
          return;
        }
        if(targetPage===1){
          if(!matchesBaseTop4(vp,baseCards,baseTotal)){
            if(scope.picks.size){movePicksToRecheck(scope,'分析列表已更新，请重新核对并选择');itemMutated=true;}
            scope.revision='';scope.pageData=null;
            scope.error='分析列表刚有更新，请点击顶部「重新读取」后再核对范围。';
            if(itemMutated)items[itemIdx]=rebuildItem(items[itemIdx],scope);
            return;
          }
          if(scope.revision&&scope.revision!==vp.range.revision&&scope.picks.size){
            movePicksToRecheck(scope,'分析范围或最新结果已更新，请重新核对并选择');
            items[itemIdx]=rebuildItem(items[itemIdx],scope);itemMutated=true;
          }
          scope.revision=vp.range.revision;scope.total=vp.range.total;
          scope.demandVersion=expectedVersion;scope.segment=expectedSegment;
          scope.pageData=vp;scope.error='';
          reconcilePagePicks(vp);
        }else{
          const baseKeys=new Set(baseCards.map(c=>c.key));
          if(vp.range.revision!==scope.revision||vp.range.total!==baseTotal||vp.items.some(c=>baseKeys.has(c.key))){
            if(scope.picks.size){movePicksToRecheck(scope,'翻页期间分析范围已更新，请重新核对并选择');itemMutated=true;}
            scope.revision='';scope.pageData=null;
            scope.error='翻页期间分析范围已更新，请回到第 1 页或点击顶部「重新读取」后重新核对。';
            if(itemMutated)items[itemIdx]=rebuildItem(items[itemIdx],scope);
            return;
          }
          scope.pageData=vp;scope.error='';
          reconcilePagePicks(vp);
        }
      }catch(error){
        if(reqSignal.aborted||panelSeq.get(rowId)!==mySeq)return;
        if([401,403].includes(error?.status)){ended();return;}
        if(error?.status===404){
          scope.revision='';scope.pageData=null;
          scope.error='原项目或分析来源已不可用，请点击顶部「重新读取」核对最新范围。';
          if(scope.picks.size){
            movePicksToRecheck(scope,'原项目或分析来源不可用，请重新读取后核对');
            items[itemIdx]=rebuildItem(items[itemIdx],scope);itemMutated=true;
          }
        }else if(error?.status===422&&error?.legacyBriefPage){
          scope.legacy422=true;scope.revision='';scope.pageData=null;scope.error='';
          if(scope.picks.size){
            movePicksToRecheck(scope,'当前服务只支持最近 4 题，请移除原补入项');
            items[itemIdx]=rebuildItem(items[itemIdx],scope);itemMutated=true;
          }
        }else{
          scope.pageData=null;
          scope.error='第 '+targetPage+' 页分析题读取失败，请重试。';
        }
      }finally{
        if(panelCtrls.get(rowId)===ctrl)panelCtrls.delete(rowId);
        if(panelSeq.get(rowId)===mySeq&&!locked&&live()&&briefVisit===visit&&!document.hidden&&today===reportToday()){
          scope.loading=false;
          const canPatchBrowser=!itemMutated&&Boolean(content.querySelector('[data-vb-scope-browser="'+rowId+'"]'));
          patchRow(rowId,{mode:canPatchBrowser?'browser':'panel',focusHint,triggerEl,asyncOp:true});
        }
      }
    }
    async function retryVerifyRow(rowId,triggerEl=null){
      if(locked||!live()||briefVisit!==visit||document.hidden||today!==reportToday()||visit.format==='brief'||reading||checking)return;
      const itemIdx=items.findIndex(i=>i.work.row.id===rowId);
      if(itemIdx<0||items[itemIdx].issue)return;
      const item=items[itemIdx],scope=getScope(visit,rowId,false);
      if(!scope?.picks?.size)return;
      abortPanel(rowId);
      const mySeq=(panelSeq.get(rowId)||0)+1;
      panelSeq.set(rowId,mySeq);
      const ctrl=new AbortController();
      panelCtrls.set(rowId,ctrl);
      const reqSignal=globalThis.AbortSignal?.any?AbortSignal.any([signal,ctrl.signal]):ctrl.signal;
      scope.verifyError='';scope.loading=true;
      patchRow(rowId,{mode:'panel',focusHint:null,triggerEl,asyncOp:true});
      try{
        const res=await verifyProjectExtras(item.work.row,item.baseCards,item.questionTotal,scope,reqSignal);
        if(reqSignal.aborted||panelSeq.get(rowId)!==mySeq||locked||!live()||briefVisit!==visit)return;
        if(res.status==='denied'){ended();return;}
        if(res.status==='ok')items[itemIdx]=rebuildItem(items[itemIdx],scope,res);
        else items[itemIdx]=rebuildItem(items[itemIdx],scope);
      }finally{
        if(panelCtrls.get(rowId)===ctrl)panelCtrls.delete(rowId);
        if(panelSeq.get(rowId)===mySeq&&!locked&&live()&&briefVisit===visit){
          scope.loading=false;
          patchRow(rowId,{mode:'panel',focusHint:{kind:'recheck'},triggerEl,asyncOp:true});
        }
      }
    }
    async function write(result,safe){
      if(!safe())return;
      try{
        await navigator.clipboard.writeText(result.text);
        if(safe())info.textContent=(selected.size?'已选项目':'本页')+formats[visit.format]+'已复制'+
          (result.skipped?'，已跳过 '+result.skipped+' 项':'')+'，未向群聊发送。';
      }catch{if(safe()){
        info.textContent='浏览器未允许复制，可选中下方简报手动复制。';
        const field=document.createElement('textarea');field.readOnly=true;field.value=result.text;field.rows=6;
        field.setAttribute('aria-label','简报文本');info.append(field);field.select();
      }}
    }
    async function showLocated(target,safe){
      const {id,key,receipt,position,total,version}=target;
      const entry=items.find(i=>i.work.row.id===id);
      const valid=()=>safe()&&visit.format==='day'&&selected.has(id)&&target.scope===pinScopeKey();
      const canMove=()=>!userMoved&&hadCheckFocus()&&!document.querySelector('dialog[open]');
      const mismatch=()=>{info.textContent='原题或项目已变化，请在当前范围重新核对。';};
      const matches=card=>card?.key===key&&card.latestAttempt?.id===receipt&&
        card.latestAttempt.demandVersion===version&&current(card.latestAttempt,entry.work.row);
      if(!valid())return;
      if(!entry||entry.issue||entry.questionTotal!==total||
          workspaceState.access.demandVersions?.[id]!==version||position<1||position>total)return mismatch();
      if(position<=4){
        if(!matches(entry.baseCards[position-1]))return mismatch();
        info.textContent='第 '+position+' 题已在默认范围，可直接预览日会。';
        const href=ProjectSpace.path(entry.work.row,'experiments','q-'+key);
        if(canMove())focusAndReveal(content.querySelector('[data-vb-row="'+id+'"] .vb-measurement a[href="'+CSS.escape(href)+'"]'));
        return;
      }
      const page=Math.ceil(position/briefPageSize);
      const scope=getScope(visit,id,true);
      scope.open=true;
      scope.origin={key,receipt,position,total};
      const loading=loadScopePage(id,page);
      const generation=panelSeq.get(id);
      info.textContent='正在核对第 '+position+' 题…';
      await loading;
      if(!valid()||!scope.open||scope.page!==page||panelSeq.get(id)!==generation)return;
      const result=scope.pageData;
      if(!result){
        info.textContent=scope.error||'原题暂时无法定位，请展开范围重新核对。';
        return;
      }
      if(result.range.total!==total||!matches(result.items[position-result.range.first]))return mismatch();
      const pick=resolveScopeFocus(id,{kind:'pick',key});
      if(!pick?.matches('[data-vb-scope-pick]'))return mismatch();
      info.textContent='已定位第 '+position+' 题，勾选后带入日会。';
      if(canMove()){
        focusAndReveal(pick);
        revealRange(pick.closest('.vb-scope-item'));
      }
    }
    async function refresh(copying=false,returning=false){
      if(!returning)cancelRestore();
      if(!mounted()||document.hidden){cancelRestore();return;}
      if(locked||!live()||briefVisit!==visit){cancelRestore();return staleAuth();}
      if(today!==reportToday()){cancelRestore();syncVisit();return ProjectSpace.render();}
      if(copying&&visit.emptied&&!selected.size){cancelRestore();return;}
      const pruned=pruneVisit();
      if(pruned<0){cancelRestore();return staleAuth();}
      if(pruned>0){cancelRestore();return ProjectSpace.render();}
      const {request,safe,ticket}=begin(returning),mode=filter.value,before=draft;
      const chosen=work.filter(w=>mode==='running'?w.row.state==='实验中':mode==='due'?w.due:mode==='picked'?selected.has(w.row.id):true);
      const page=Math.max(0,Math.min(visit.page,Math.ceil(chosen.length/size)-1));
      Object.assign(visit,{page,mode});
      const subset=chosen.slice(page*size,(page+1)*size);
      if(!subset.every(w=>rows.includes(w.row)&&eligible(w.row))){cancelRestore();syncVisit();return ProjectSpace.render();}
      get('[data-vb-count]').textContent=chosen.length+' 个项目';
      get('[data-vb-pager]').innerHTML=chosen.length<=size?'':btn('prev','上一页','v-link',!page)+
        '<small>'+(page+1)+' / '+Math.ceil(chosen.length/size)+'</small>'+btn('next','下一页','v-link',(page+1)*size>=chosen.length);
      items=[];reading=true;controls();content.replaceChildren();
      info.textContent=copying?'正在核对项目版本和最新结果…':'正在核对实验与项目记录…';
      const pageItems=subset.length?await batch(subset,visit.format,today,request):[];
      if(!safe()){cancelRestore();stale(ticket);return;}
      if(!pageItems)return ended();
      if(!subset.every(w=>rows.includes(w.row)&&eligible(w.row))){cancelRestore();syncVisit();return ProjectSpace.render();}
      const reloadOpenIds=[];
      if(visit.format!=='brief'){
        for(let i=0;i<pageItems.length;i++){
          const item=pageItems[i],row=item.work.row,scope=getScope(visit,row.id,false);
          if(!scope)continue;
          if(item.issue){scope.pageData=null;continue;}
          const expectedVersion=demoMode?'demo':workspaceState.access.demandVersions?.[row.id];
          const expectedSegment=activeSegment(row).number;
          if(scope.picks.size){
            info.textContent='正在核对 AD-'+row.id+' 补入的分析题…';
            const res=await verifyProjectExtras(row,item.baseCards,item.questionTotal,scope,request);
            if(!safe()){cancelRestore();stale(ticket);return;}
            if(res.status==='aborted')return;
            if(res.status==='denied')return ended();
            if(res.status==='ok')pageItems[i]=rebuildItem(item,scope,res);
          }else if(scope.pageData&&(scope.total!==item.questionTotal||scope.demandVersion!==expectedVersion||scope.segment!==expectedSegment)){
            scope.pageData=null;scope.revision='';scope.error='';
          }
          if(scope.open&&!scope.pageData&&!scope.legacy422&&item.questionTotal>4){
            scope.page=Math.min(Math.max(1,scope.page||1),Math.max(1,Math.ceil(item.questionTotal/briefPageSize)));
            reloadOpenIds.push(row.id);
          }
        }
      }
      reading=false;
      items=pageItems;paint();
      if(returning&&locator)void showLocated(locator,safe);
      for(const rid of reloadOpenIds){
        const s=getScope(visit,rid,false);
        if(s?.open)void loadScopePage(rid,s.page||1,null);
      }
      if(!copying)return;
      if(visit.emptied&&!selected.size)return;
      if(!draft.count||draft.skipped||before.signature!==draft.signature)info.textContent='内容有更新，请核对后再复制。';
      else await write(draft,safe);
    }
    function display(result,message,moveFocus=false){
      preview=result;
      info.textContent=message||'请核对下方草稿，确认后复制。';
      if(!result.count){
        preview=null;review.hidden=true;review.replaceChildren();
        info.textContent='本次没有可核对的项目，请重新读取。';
        const target=!copy.disabled?copy:get('[data-vb=read]');
        if(moveFocus&&target){
          target.focus({preventScroll:true});
          revealRange(info,target);
        }else revealRange(info);
        return;
      }
      const unlistedTotal=Math.max(0,(result.totalQuestions||0)-(result.includedQuestions||0));
      const scopeSummary=visit.format!=='brief'&&result.totalQuestions>0?
        '<small class="vb-review-scope" data-vb-review-scope>分析范围：已纳入 '+result.includedQuestions+'/'+result.totalQuestions+
        ' 题'+(result.extraCount?'（补入 '+result.extraCount+' 题）':'')+'，未列 '+unlistedTotal+
        ' 题；仅含摘要指标与核查提示。</small>':'';
      review.innerHTML='<div class="v-line"><h2>'+formats[visit.format]+' · '+result.count+' 项</h2>'+btn('close','返回列表')+'</div>'+
        scopeSummary+'<pre tabindex="0"></pre><div class="v-line">'+(result.skipped?
          '<label class="vb-choice vb-check"><input type="checkbox" data-vb-skip>确认跳过 '+result.skipped+' 个未核对项目</label>':
          '<small>'+(visit.format==='brief'?'复制前会再次核对项目和分析版本。':'复制前会再次核对项目、范围和最新结果。')+'</small>')+
        btn('confirm','确认复制','primary',!!result.skipped)+'</div>';
      review.querySelector('pre').textContent=result.text;
      review.hidden=false;
      revealRange(info,review);
      if(moveFocus)review.querySelector('pre')?.focus({preventScroll:true});
    }
    async function verifyBatch(list,start,abortSignal){
      if(abortSignal?.aborted)return 'aborted';
      let latest;
      try{
        const req=workspaceRequest('GET',undefined,start.projection==='reporting'?'reporting':'work');
        latest=await new Promise((resolve,reject)=>{
          if(abortSignal?.aborted)return reject(Object.assign(Error('aborted'),{name:'AbortError'}));
          const onAbort=()=>reject(Object.assign(Error('aborted'),{name:'AbortError'}));
          abortSignal?.addEventListener('abort',onAbort,{once:true});
          req.then(
            data=>{abortSignal?.removeEventListener('abort',onAbort);resolve(data);},
            error=>{abortSignal?.removeEventListener('abort',onAbort);reject(error);}
          );
        });
      }catch(error){
        if(abortSignal?.aborted)return 'aborted';
        return [401,403].includes(error.status)?'denied':'error';
      }
      if(abortSignal?.aborted)return 'aborted';
      const access=latest?.access;
      if(!access||access.restricted||access.publicReadOnly||
          access.preferenceOwner!==start.access?.preferenceOwner||
          access.managementRole!==start.access?.managementRole)return 'denied';
      const demands=latest.records?.demands,versions=access.demandVersions;
      if(!Array.isArray(demands)||!versions||typeof versions!=='object')return 'error';
      const byId=new Map(demands.map(r=>[String(r.id),r]));
      const nextFeedback=Array.isArray(latest.records?.feedback)?latest.records.feedback:null;
      const localFeedback=nextFeedback?feedbackRecords():null;
      for(const {row} of list){
        const id=row.id,beforeVersion=start.access?.demandVersions?.[id];
        if(!eligible(byId.get(String(id)))||!beforeVersion||versions[id]!==beforeVersion)return 'changed';
        if(nextFeedback&&FlowMemory.workMark(localFeedback.filter(f=>f.demandId===id))!==
            FlowMemory.workMark(nextFeedback.filter(f=>f.demandId===id)))return 'changed';
      }
      return 'ok';
    }
    async function check(confirm){
      if(!mounted()||document.hidden)return;
      if(locked||!live()||briefVisit!==visit)return staleAuth();
      if(today!==reportToday()){syncVisit();return ProjectSpace.render();}
      if(visit.emptied&&!selected.size)return;
      const before=preview;
      if(confirm&&(!before||before.skipped&&!get('[data-vb-skip]')?.checked))return;
      const pruned=pruneVisit();
      if(pruned<0)return staleAuth();
      if(pruned>0)return ProjectSpace.render();
      const subset=selected.size?work.filter(w=>selected.has(w.row.id)):items.map(i=>i.work);
      if(selected.size&&subset.length!==selected.size||!subset.every(w=>rows.includes(w.row)&&eligible(w.row))){
        syncVisit();return ProjectSpace.render();
      }
      if(!subset.length)return;
      const activeIds=selected.size?null:visit.changed?new Set(visible().map(i=>i.work.row.id)):null;
      if(visit.format!=='brief'){
        const activeRows=activeIds?subset.filter(w=>activeIds.has(w.row.id)):subset;
        const blocked=activeRows.filter(w=>getScope(visit,w.row.id)?.recheck.size>0);
        if(blocked.length){
          const keepFocus=hadCheckFocus();
          for(const w of blocked){const s=getScope(visit,w.row.id);if(s)s.open=true;}
          endCheck();
          paint();
          const codes=blocked.map(w=>'AD-'+w.row.id);
          const offPage=blocked.some(w=>!content.querySelector('[data-vb-row="'+w.row.id+'"]'));
          info.textContent='以下项目的补入分析题需要重新核对（'+codes.join('、')+'），已停止'+(confirm?'复制':'预览')+
            '。请先在「核对范围」重新选择或移除待核对项'+(offPage?'（可切换「只看已选」或翻页定位）':'')+'。';
          const target=content.querySelector('[data-vb-scope-toggle="'+blocked[0].row.id+'"]')||copy;
          if(keepFocus&&target&&!target.disabled){
            target.focus({preventScroll:true});
            revealRange(info,target);
          }else revealRange(info);
          return;
        }
      }
      const {request,safe,ticket}=begin(false,{markCancelled:true,patchDom:true}),start=workspaceState;
      const scope=selected.size?'已选项目':visit.changed?'本页变化':'本页';
      const batches=Math.ceil(subset.length/size);
      const statusText=i=>'正在核对项目、跟进与分析版本… '+i+'/'+subset.length+
        (batches>1?'（第 '+(Math.floor(i/size)+1)+'/'+batches+' 批）':'');
      const detailText=i=>batches>1?'正在核对第 '+(Math.floor(i/size)+1)+'/'+batches+' 批（已完成 '+i+'/'+subset.length+' 项），核对通过后才会复制。':
        '正在核对 '+i+'/'+subset.length+' 项，核对通过后才会复制。';
      startCheck(ticket,confirm,subset.length,statusText(0),detailText(0));
      const fresh=[];
      for(let i=0;i<subset.length;i+=size){
        if(!safe()){stale(ticket);return;}
        const slice=subset.slice(i,i+size);
        if(!slice.every(w=>rows.includes(w.row)&&eligible(w.row))){syncVisit();return ProjectSpace.render();}
        if(i>0)setCheckProgress(statusText(i),detailText(i));
        const chunk=await batch(slice,visit.format,today,request);
        if(!safe()){stale(ticket);return;}
        if(!chunk)return ended();
        fresh.push(...chunk);
      }
      if(!safe()){stale(ticket);return;}
      if(!subset.every(w=>rows.includes(w.row)&&eligible(w.row))){syncVisit();return ProjectSpace.render();}
      let hasExtras=false;
      if(visit.format!=='brief'){
        const extraTargets=[];
        for(let i=0;i<fresh.length;i++){
          const item=fresh[i],s=getScope(visit,item.work.row.id,false);
          if(!item.issue&&s?.picks?.size&&(!activeIds||activeIds.has(item.work.row.id)))extraTargets.push([i,item,s]);
        }
        hasExtras=extraTargets.length>0;
        const changedIds=[],failedIds=[],legacyIds=[];
        for(let idx=0;idx<extraTargets.length;idx++){
          if(!safe()){stale(ticket);return;}
          const [freshIdx,item,rowScope]=extraTargets[idx],row=item.work.row;
          setCheckProgress('正在重新核对已补入的题目和最新结果… '+(idx+1)+'/'+extraTargets.length,
            '正在重新核对 AD-'+row.id+' 已补入的题目和最新结果（'+(idx+1)+'/'+extraTargets.length+'），核对通过后才会复制。');
          const res=await verifyProjectExtras(row,item.baseCards,item.questionTotal,rowScope,request);
          if(!safe()){stale(ticket);return;}
          if(res.status==='aborted')return;
          if(res.status==='denied')return ended();
          if(res.status==='ok'){
            fresh[freshIdx]=rebuildItem(item,rowScope,res);
          }else if(res.status==='legacy422'){
            legacyIds.push(row.id);
            rowScope.open=true;
          }else if(res.status==='changed'){
            changedIds.push(row.id);
            rowScope.open=true;
          }else{
            failedIds.push(row.id);
          }
        }
        if(changedIds.length||failedIds.length||legacyIds.length){
          const byId=new Map(fresh.map(i=>[i.work.row.id,i]));
          items=items.map(i=>byId.get(i.work.row.id)||i);
          const keepFocus=hadCheckFocus();
          endCheck();
          paint();
          const allBad=[...changedIds,...legacyIds,...failedIds];
          const offPage=allBad.some(id=>!content.querySelector('[data-vb-row="'+id+'"]'));
          const offNote=offPage?'（可切换「只看已选」或翻页定位）':'';
          if(changedIds.length){
            info.textContent='已补入的题目或最新结果有变化（'+changedIds.map(id=>'AD-'+id).join('、')+'），已停止'+
              (confirm?'复制':'预览')+'。请展开「核对范围」重新选择或移除待核对项'+offNote+'。';
          }else if(legacyIds.length){
            info.textContent='当前服务只支持最近 4 题（'+legacyIds.map(id=>'AD-'+id).join('、')+'），已停止'+
              (confirm?'复制':'预览')+'。请移除待核对项后再试'+offNote+'。';
          }else{
            info.textContent='未能核对已补入的题目（'+failedIds.map(id=>'AD-'+id).join('、')+'），已停止'+
              (confirm?'复制':'预览')+'。请重试后再试'+offNote+'。';
          }
          const firstId=allBad[0];
          const target=content.querySelector('[data-vb-scope-toggle="'+firstId+'"]')||
            content.querySelector('[data-vb-scope-op="retry-verify"][data-vb-scope-row="'+firstId+'"]')||copy;
          if(keepFocus&&target&&!target.disabled){
            target.focus({preventScroll:true});
            revealRange(info,target);
          }else revealRange(info);
          return;
        }
      }
      const byId=new Map(fresh.map(i=>[i.work.row.id,i]));
      items=items.map(i=>byId.get(i.work.row.id)||i);
      const report=selected.size?fresh:visible();
      const result=assemble(report,selected.size||report.length,visit.format,today,scope);
      if(confirm&&result.signature===before.signature&&result.count){
        if(!demoMode&&(subset.length>size||hasExtras)){
          setCheckProgress('正在复核已选项目状态…（'+result.count+'/'+subset.length+'）',
            '正在复核工作区项目状态与权限（已核对 '+result.count+'/'+subset.length+' 项），完成前不会复制。');
          const verdict=await verifyBatch(report.filter(i=>!i.issue).map(i=>i.work),start,request);
          if(!safe()){stale(ticket);return;}
          if(verdict==='aborted')return;
          if(verdict==='denied')return ended();
          if(workspaceState!==start||!subset.every(w=>rows.includes(w.row)&&eligible(w.row))){
            syncVisit();return ProjectSpace.render();
          }
          if(verdict!=='ok'){
            const keepFocus=hadCheckFocus();
            needsReload=true;
            endCheck();
            paint();
            info.textContent=verdict==='changed'?
              '已选项目或跟进刚有变化，已停止复制。请点击“重新读取”核对最新选择后再复制。':
              '未能复核已选项目状态，已停止复制。请重新核对或点击“重新读取”。';
            const target=verdict==='changed'?get('[data-vb=read]'):copy;
            if(keepFocus&&target&&!target.disabled){
              target.focus({preventScroll:true});
              revealRange(info,target);
            }else revealRange(info);
            return;
          }
        }
        // Once clipboard writing starts, cancellation is no longer available.
        const keepFocus=hadCheckFocus();
        endCheck();
        paint();
        copy.disabled=true;
        info.textContent='正在写入剪贴板…';
        await write(result,safe);
        if(safe()){
          controls();
          if(keepFocus&&!info.querySelector('textarea')&&hadCheckFocus()){
            copy.focus({preventScroll:true});
            revealRange(info,copy);
          }else revealRange(info);
        }else stale(ticket);
      }else{
        const keepFocus=hadCheckFocus();
        endCheck();
        paint();
        display(result,confirm?'内容有更新，请重新核对后再复制。':'',keepFocus);
      }
    }
    function selection(){
      reset();
      if(reading||visit.mode==='picked'){
        if(!selected.size&&visit.mode==='picked')filter.value='all';
        void refresh();
      }else{
        for(const el of content.querySelectorAll('[data-vb-id]'))el.checked=selected.has(Number(el.dataset.vbId));
        controls();
        info.textContent=selected.size?'预览将合并所有已勾选项目，不受当前页或筛选限制。':'将使用本页显示的项目。';
      }
    }
    content.onclick=e=>{
      if(e.defaultPrevented||e.button||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
      const a=e.target.closest('a[href]');
      const href=a?.getAttribute('href');
      if(!href||locked||!live())return;
      const rowEl=a.closest('[data-vb-row]');
      const rowId=Number(rowEl?.dataset.vbRow)||Number(ProjectSpace.route(href)?.[1])||0;
      if(!rowId)return;
      const slot=anchorSlot(a);
      const same=rowEl?[...rowEl.querySelectorAll('a[href]')].filter(x=>anchorSlot(x)===slot&&x.getAttribute('href')===href):[];
      visit.returnTo={auth:authKey(),today,format:visit.format,mode:visit.mode,page:visit.page,changed:visit.changed,
        href,rowId,slot,index:Math.max(0,same.indexOf(a))};
      const linked=items.flatMap(i=>i.results).find(r=>href===ProjectSpace.path({id:r.a.demandId},'experiments','q-'+r.card.key));
      visit.focus=linked&&{demand:linked.a.demandId,key:linked.card.key,id:linked.a.id};
      trackReturnBoundary(visit,root);
    };
    node.addEventListener('click',e=>{
      const toggleBtn=e.target.closest('[data-vb-scope-toggle]');
      const opBtn=e.target.closest('[data-vb-scope-op]');
      if(!toggleBtn&&!opBtn)return;
      if(!mounted()||document.hidden)return;
      cancelRestore();
      if(locked||!live()||briefVisit!==visit||today!==reportToday())return staleAuth();
      if(reading||checking||visit.format==='brief')return;
      if(toggleBtn){
        const rowId=Number(toggleBtn.dataset.vbScopeToggle);
        const item=items.find(i=>i.work.row.id===rowId);
        if(!item||item.issue)return;
        const scope=getScope(visit,rowId,true);
        scope.open=!scope.open;
        if(!scope.open){
          abortPanel(rowId);
          patchRow(rowId,{mode:'panel',focusHint:{kind:'toggle'},triggerEl:toggleBtn,asyncOp:false});
          return;
        }
        const expectedVersion=demoMode?'demo':workspaceState.access.demandVersions?.[rowId];
        const expectedSegment=activeSegment(item.work.row).number;
        const freshCache=Boolean(scope.pageData&&scope.revision&&scope.total===item.questionTotal&&
          scope.demandVersion===expectedVersion&&scope.segment===expectedSegment&&!scope.error&&!scope.legacy422);
        if(item.questionTotal<=4||freshCache){
          patchRow(rowId,{mode:'panel',focusHint:{kind:'toggle'},triggerEl:toggleBtn,asyncOp:false});
        }else{
          void loadScopePage(rowId,scope.page||1,{kind:'toggle'},toggleBtn);
        }
        return;
      }
      const op=opBtn.dataset.vbScopeOp,rowId=Number(opBtn.dataset.vbScopeRow);
      if(op==='preview'){
        if(!opBtn.hidden&&!copy.disabled&&visit.format==='day'&&selected.size===1&&selected.has(rowId))void check(false);
        return;
      }
      const itemIdx=items.findIndex(i=>i.work.row.id===rowId);
      if(itemIdx<0||items[itemIdx].issue)return;
      const scope=getScope(visit,rowId,true);
      if(op==='page'){
        const targetPage=Number(opBtn.dataset.vbScopePage);
        if(!Number.isSafeInteger(targetPage)||targetPage<1)return;
        const dir=targetPage>(scope.page||1)?1:-1;
        void loadScopePage(rowId,targetPage,{kind:'page',dir},opBtn);
      }else if(op==='reload'){
        void loadScopePage(rowId,scope.page||1,{kind:'reload'},opBtn);
      }else if(op==='retry-verify'){
        void retryVerifyRow(rowId,opBtn);
      }else if(op==='revoke'){
        const key=opBtn.dataset.vbScopeKey;
        if(!key||!scope.picks.has(key))return;
        reset();
        scope.picks.delete(key);
        if(!scope.picks.size)scope.verifyError='';
        items[itemIdx]=rebuildItem(items[itemIdx],scope);
        patchRow(rowId,{mode:'panel',focusHint:{kind:'revoke',key},triggerEl:opBtn,asyncOp:false});
      }else if(op==='reset'){
        reset();
        scope.picks.clear();scope.recheck.clear();scope.verifyError='';
        items[itemIdx]=rebuildItem(items[itemIdx],scope);
        patchRow(rowId,{mode:'panel',focusHint:{kind:'toggle'},triggerEl:opBtn,asyncOp:false});
      }else if(op==='dismiss-recheck'){
        const key=opBtn.dataset.vbScopeKey;
        if(!key)return;
        reset();
        scope.recheck.delete(key);
        patchRow(rowId,{mode:'panel',focusHint:{kind:'recheck'},triggerEl:opBtn,asyncOp:false});
      }else if(op==='clear-recheck'){
        reset();
        scope.recheck.clear();
        patchRow(rowId,{mode:'panel',focusHint:{kind:'toggle'},triggerEl:opBtn,asyncOp:false});
      }
    },{signal});
    root.addEventListener('click',e=>{
      const button=e.target.closest('[data-vb]');
      if(!button||!mounted()||document.hidden)return;
      cancelRestore();
      const op=button.dataset.vb;
      if(locked||!live()||briefVisit!==visit||today!==reportToday()){
        if(op==='read'&&allowed())return void ProjectSpace.render();
        return staleAuth();
      }
      if(op==='cancel-check')return void cancelCheck();
      if(op==='copy'){
        if(visit.emptied&&!selected.size)return;
        return void (selected.size||draft.skipped||visit.format!=='brief'?check(false):refresh(true));
      }
      if(op==='confirm')return void check(true);
      if(op==='close'){reset();paint();focusAndReveal(copy);return;}
      if(op==='clear'){selected.clear();visit.emptied=false;visit.pruned=0;selection();return;}
      if(op==='use-page'){
        visit.emptied=false;visit.pruned=0;
        if(visit.mode==='picked'){filter.value='all';visit.page=0;return void refresh();}
        reset();paint();copy.focus();return;
      }
      if(Object.hasOwn(formats,op)){visit.format=op;visit.pruned=0;}
      if(op==='prev'){visit.page--;visit.pruned=0;}if(op==='next'){visit.page++;visit.pruned=0;}
      if(op==='read'){
        void ProjectInbox.refreshCounts();
        const hasScopeWork=[...visit.scopes.values()].some(s=>s.picks.size||s.recheck.size||s.error||s.verifyError);
        if(preview?.skipped||items.some(i=>i.issue)||needsReload||(!demoMode&&(selected.size||hasScopeWork)))return void reload(button);
      }
      void refresh();
    },{signal});
    node.addEventListener('change',e=>{
      if(!mounted()||document.hidden)return;
      cancelRestore();
      if(locked||!live()||briefVisit!==visit||today!==reportToday())return staleAuth();
      const el=e.target;
      if(el.hasAttribute('data-vb-scope-jump')){
        if(reading||checking||visit.format==='brief')return;
        const rowId=Number(el.dataset.vbScopeJump),targetPage=Number(el.value);
        if(Number.isSafeInteger(rowId)&&Number.isSafeInteger(targetPage)&&targetPage>=1)
          void loadScopePage(rowId,targetPage,{kind:'jump'},el);
        return;
      }
      if(el.hasAttribute('data-vb-scope-pick')){
        if(reading||checking||visit.format==='brief')return;
        const rowId=Number(el.dataset.vbScopePick),key=el.dataset.vbScopeKey;
        const itemIdx=items.findIndex(i=>i.work.row.id===rowId);
        if(itemIdx<0||items[itemIdx].issue||!key)return;
        const item=items[itemIdx],scope=getScope(visit,rowId,false);
        if(!scope)return;
        reset();
        if(el.checked){
          const pd=scope.pageData;
          const idx=pd?pd.items.findIndex(c=>c.key===key):-1;
          const card=idx>=0?pd.items[idx]:null;
          const baseKeys=new Set(item.baseCards.map(c=>c.key));
          if(!card||baseKeys.has(key)||!pd.range?.revision||pd.range.revision!==scope.revision||
              pd.range.total!==item.questionTotal||!current(card.latestAttempt,item.work.row)||card.latestAttempt.historical){
            el.checked=false;
            scope.error='当前分页已过期，请刷新本页后再勾选。';
            patchRow(rowId,{mode:'panel',focusHint:{kind:'reload'},triggerEl:el,asyncOp:false});
            return;
          }
          const pos=pd.range.first+idx;
          scope.picks.set(key,{key,receipt:card.latestAttempt.id,page:pd.page,position:pos,
            revision:pd.range.revision,demandVersion:card.latestAttempt.demandVersion,
            segment:card.latestAttempt.segment,label:label(card),status:card.status,card});
          scope.recheck.delete(key);
          scope.verifyError='';
        }else{
          scope.picks.delete(key);
          if(!scope.picks.size)scope.verifyError='';
        }
        items[itemIdx]=rebuildItem(item,scope);
        patchRow(rowId,{mode:'panel',focusHint:{kind:'pick',key},triggerEl:el,asyncOp:false});
        return;
      }
      if(el===filter){visit.page=0;visit.pruned=0;return void refresh();}
      if(el===changed){visit.changed=changed.checked;visit.pruned=0;reset();paint();return;}
      if(el.hasAttribute('data-vb-skip')){get('[data-vb=confirm]').disabled=!el.checked;return;}
      if(el!==all&&!el.hasAttribute('data-vb-id'))return;
      const ids=el===all?ready().map(i=>i.work.row.id):[Number(el.dataset.vbId)];
      for(const id of ids)if(el.checked)selected.add(id);else selected.delete(id);
      if(selected.size)visit.emptied=false;
      visit.pruned=0;
      selection();
      if(el!==all)get('[data-vb-id="'+ids[0]+'"]')?.focus({preventScroll:true});
    },{signal});
    document.addEventListener('keydown',e=>{
      if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
      if(!mounted()||document.hidden)return;
      if(document.querySelector('dialog[open]')||document.body.classList.contains('navopen'))return;
      if(checking){
        e.preventDefault();
        cancelCheck();
        return;
      }
      const openPanel=document.activeElement?.closest?.('[data-vb-scope-panel]');
      if(openPanel&&content.contains(openPanel)&&!locked&&live()&&briefVisit===visit){
        const rowId=Number(openPanel.dataset.vbScopePanel);
        const scope=getScope(visit,rowId,false);
        if(scope?.open){
          e.preventDefault();
          const activeEl=document.activeElement;
          scope.open=false;
          abortPanel(rowId);
          patchRow(rowId,{mode:'panel',focusHint:{kind:'toggle'},triggerEl:activeEl,asyncOp:false});
        }
      }
    },{signal});
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){
        if(!locked){
          abortAllPanels();clearScopePayloads(visit);
          reset();items=[];info.replaceChildren();content.replaceChildren();copy.disabled=true;
        }
      }else if(!locked)void refresh();
    },{signal});
    document.addEventListener('project-memory-changed',e=>{
      if(!locked&&e.detail?.key===ProjectSpace.userKey()&&work.some(w=>w.row.id===e.detail.id))void refresh();
    },{signal});
    queueMicrotask(()=>{
      if(restore&&restoreCtrl&&!restoreCtrl.signal.aborted){
        baseX=window.scrollX;baseY=window.scrollY;
        window.addEventListener('scroll',e=>{
          if(e.target!==document&&e.target!==window||window.scrollX!==baseX||window.scrollY!==baseY)cancelRestore();
        },{signal:restoreCtrl.signal,capture:true,passive:true});
      }
      void refresh(false,true);
    });
  }
  return {link,slot,board,mount,stop,eligible,linked,demoCurrent,details,resultLine,tag,header,summary,label,
    compareDecision,number,methods,coverage,dimensionLabels,readBrief,readBriefPage,readAttention,pinQuestion,clearPin,current,openSelection};
})();
