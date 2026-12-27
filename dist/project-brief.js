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
    const before=briefVisit.selected.size;
    if(!before)return 0;
    const valid=new Set(rows.filter(eligible).map(r=>r.id));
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
        (a?.scope.did&&!past?'<small>DID 回执可回看并带入简报。可在项目手记记录判断，暂不联动普通实验的决定复核。</small>':
        a&&!past&&row.state==='实验中'?'<div class="vb-commit"><small>可从项目手记回查本次分析</small>'+
          '<button type="button" class="outline" data-vb="record" aria-haspopup="dialog">记决定与下一步</button></div>':'');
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
  async function readBrief(list,signal){
    const params={view:'questions',ids:list.map(r=>r.id).join(',')};
    const order=globalThis.FlowPreferences?.briefOrder();
    if(order&&!demoMode){
      try{return await read(list,{...params,metricOrder:order.join(',')},signal);}
      catch(e){if(e.status!==422||signal?.aborted)throw e;} // Older service rejects the presentation option.
    }
    return read(list,params,signal);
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
  function digest(work,memo,data,format,today,feedback){
    const {row,lead}=work,segment=activeSegment(row).number;
    const bad=issue=>({work,issue,results:[],changes:[]});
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
    const results=cards.map(card=>resultLine(card,data.projection==='brief')),more=total-cards.length;
    const extra=more>0?'已列 '+cards.length+'/'+total+' 题，另有 '+more+' 个分析问题未列入简报。':'';
    const changes=highlights(work,memo,results,feedback,format,today);
    const snapshot=briefingOrder({decisions:[...results.flatMap(r=>r.lines),extra],
      blockers:blocker&&'阻塞记录　'+blocker.text,upcoming:follow&&'下一步　'+follow});
    const recent=changes.slice(0,5),rest=changes.length-recent.length;
    const updates=recent.length?recent.map(dated).join('；')+(rest?'（另有 '+rest+' 条）':''):'本期摘要未见变动';
    const lines=format==='brief'?[row.title+' · '+row.state,...snapshot.flat(),doc&&'近期文档　'+doc.title+' v'+doc.version]:
      [row.title,'本期动态　'+updates,'当前快照　'+row.state,...snapshot.flat()];
    const mark=[row.id,version,memo.workMark,memo.updates,blocker?.id,blocker?.version,
      ...results.map(r=>[r.a.id,r.a.configVersion])];
    return {work,results,extra,blocker,doc,follow,steps,changes,recent,rest,lines:lines.filter(Boolean),mark,enabled:data.enabled};
  }
  function briefItem(item,visit){
    const {work:{row,due},results,issue,extra,blocker,doc,follow,steps,recent,rest}=item;
    const draft=visit.format!=='brief',checked=visit.selected.has(row.id);
    if(issue)return '<article class="vb-row"><div class="vb-project">'+
      (checked?'<label class="vb-choice"><input type="checkbox" data-vb-id="'+row.id+'" checked>未核对项目</label>':'未核对项目')+
      '</div><div class="vb-check">'+esc(issue)+'</div></article>';
    const actions=ProjectIntake.button(row)+ProjectInbox.launch(row,true)+(row.state==='实验中'||results.length?
      anchor(row,'experiments','实验与分析'):anchor(row,'follow','查看跟进'));
    const panel=results.map(({a,card,measurement,limits,note})=>'<section class="vb-measurement"><div class="vb-caption">'+
      anchor(row,'experiments/q-'+card.key,label(card))+tag(a,card.status)+'<span>'+esc(header(a))+'</span></div>'+
      (measurement?'<strong class="vb-result">'+esc(measurement)+'</strong>':'')+
      '<small>'+esc(summary(a)+' · '+a.scope.placements.join('、')+' · '+a.sourceLabel+' · '+time(a.generatedAt))+'</small>'+
      (a.scope.excludedDates.length?line('排除日',a.scope.excludedDates.join('、')):'')+line(note,limits)+'</section>').join('');
    const current=draft?'<div class="vb-recap"><b>本期动态</b><div>'+
      (recent.length?recent.map(c=>'<a href="'+esc(c.href)+'">'+esc(dated(c))+'</a>').join('')+
      (rest?anchor(row,'history','另有 '+rest+' 条，查看脉络'):''):'<small>本期摘要未见变动</small>')+
      '</div></div><small class="vb-now">当前快照 · '+esc(row.state)+'</small>':'';
    return '<article class="vb-row" data-vb-row="'+row.id+'"><div class="vb-project">'+
      '<label class="vb-choice"><input type="checkbox" data-vb-id="'+row.id+'" aria-label="选择项目 '+esc(row.title)+'"'+
      (checked?' checked':'')+'></label><div>'+
      '<div class="v-title">'+anchor(row,'',row.title,'vb-name')+pill(row.state,states,stateColors)+'</div>'+
      '<small>AD-'+row.id+' · '+esc(demandOwnerText(row))+'</small></div></div><div class="vb-content">'+
      current+
      briefingOrder({decisions:(panel||(row.state==='实验中'?'<small>本段暂无回传分析</small>':''))+
        (extra?anchor(row,'experiments/all',extra+'核对全部问题 →'):''),
        blockers:blocker?'<div class="vb-line"><b>阻塞记录</b>'+anchor(row,'memory/'+blocker.id+'/v'+blocker.version,blocker.text)+'</div>':'',
        upcoming:follow?'<div class="vb-line"><b class="'+(due?'vb-check':'')+'">下一步</b><div>'+
          steps.map(s=>anchor(row,s.path,s.text)).join('')+'</div></div>':''
      }).join('')+
      (!draft&&doc?'<div class="vb-line"><b>近期文档</b>'+anchor(row,'docs/'+doc.id+'/v'+doc.version,doc.title+' v'+doc.version)+'</div>':'')+
      (!draft&&!results.length&&!blocker&&!follow&&!doc&&row.state!=='实验中'?'<small>暂无新的跟进安排</small>':'')+
      '</div><div class="v-tools vb-actions">'+actions+'</div></article>';
  }

  const initialVisit=(format='brief',selected=new Set())=>({key:visitKey(),mode:selected.size?'picked':'all',
    format,selected,page:0,changed:false,emptied:false,pruned:0});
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
      return {work:w,issue:'项目记录暂不可用，请重新读取。',results:[],changes:[]};
    });
  }

  function assemble(items,total,format,today,scope){
    const good=items.filter(i=>!i.issue),skipped=total-good.length;
    const header=[demoMode?'模拟':'',format==='brief'?'项目简报':formats[format],
      format==='brief'?today:rangeText(format,today),scope,
      skipped?'仅含已核对的 '+good.length+'/'+total+' 项，跳过 '+skipped+' 项':good.length+' 项'].filter(Boolean).join(' · ');
    const note=format==='brief'?'':'动态按保存或回传日摘录，手记只列最近记录和决定的版本。当前快照按各自统计期展示。';
    const text=[[header,note].filter(Boolean).join('\n'),...good.map(i=>i.lines.join('\n'))].join('\n\n');
    return {text,count:good.length,skipped,signature:JSON.stringify([text,items.map(i=>i.mark||[i.work.row.id,i.issue])])};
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
      a.closest('.vb-actions')?'actions':'content';
    let seq=0,pending,reading=false,locked=false,needsReload=false,items=[],draft,preview,checking=null;
    let restore=null,restoreCtrl=null,baseX=window.scrollX,baseY=window.scrollY;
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
    function viewportBounds(){
      const bar=document.querySelector('.work>.top');
      const topBar=bar?Math.max(0,Math.round(bar.getBoundingClientRect().bottom)):0;
      const vh=Math.min(window.innerHeight,globalThis.visualViewport?.height||window.innerHeight);
      const safeTop=topBar+8;
      return {safeTop,safeBottom:Math.max(safeTop+40,Math.floor(vh)-8)};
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
    function begin(keepRestore=false){
      reset(keepRestore);pending=new AbortController();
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
        revealRange(info,review);
        if(!document.querySelector('dialog[open]'))cancelBtn?.focus({preventScroll:true});
      }else{
        info.innerHTML='<div class="v-line"><div><div data-vb-check-note></div><small>'+hint+'</small></div>'+
          btn('cancel-check','取消核对','outline')+'</div>';
        const note=info.querySelector('[data-vb-check-note]');
        note.textContent=statusText;
        const cancelBtn=info.querySelector('[data-vb=cancel-check]');
        checking={ticket,confirm,note,cancelBtn};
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
    }
    function halt(message,dropVisit){
      locked=true;reset();items=[];reading=false;content.replaceChildren();
      get('[data-vb-count]').textContent='';get('[data-vb-pager]').replaceChildren();
      if(dropVisit){clearReturnBoundary();briefVisit=null;}else syncVisit();
      if(briefVisit!==visit){selected.clear();visit.emptied=false;visit.pruned=0;}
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
    }
    function paint(){
      const page=visible(),count=page.filter(i=>i.results.length).length,emptied=!!visit.emptied&&!selected.size;
      const scope=visit.changed?'本页变化':'本页';
      const prunedNote=visit.pruned&&selected.size?'已移除 '+visit.pruned+' 个失效项目。':'';
      draft=assemble(page,page.length,visit.format,today,scope);
      content.innerHTML=page.map(i=>briefItem(i,visit)).join('');
      if(emptied)info.textContent='原已选项目均已失效，未自动改用本页。'+(visit.mode==='picked'?'可改用本页，或切换范围重新勾选。':'可重新勾选，或改用本页。');
      else if(!page.length)info.textContent=prunedNote+(items.length?'本页摘要未见变化。可取消筛选或翻页查看。':'当前范围暂无在办的共享项目。');
      else if(draft.skipped)info.textContent=prunedNote+draft.skipped+' 项未核对。请重新读取。'+(draft.count?'也可在查看草稿后跳过未核对项。':'');
      else info.textContent=prunedNote+(visit.format==='brief'?(page.some(i=>i.enabled)?scope+' '+count+' 个项目有本段分析。':'本页项目暂无可读取的分析应用。'):
        '动态按保存或回传日摘录，快照保留原统计期。')+'每项最多列 4 个分析问题，各取一项主口径指标。复制不含推断和建议。';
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
      reading=false;
      if(!subset.every(w=>rows.includes(w.row)&&eligible(w.row))){cancelRestore();syncVisit();return ProjectSpace.render();}
      items=pageItems;paint();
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
      review.innerHTML='<div class="v-line"><h2>'+formats[visit.format]+' · '+result.count+' 项</h2>'+btn('close','返回列表')+'</div>'+
        '<pre tabindex="0"></pre><div class="v-line">'+(result.skipped?
          '<label class="vb-choice vb-check"><input type="checkbox" data-vb-skip>确认跳过 '+result.skipped+' 个未核对项目</label>':
          '<small>复制前会再次核对项目和分析版本。</small>')+btn('confirm','确认复制','primary',!!result.skipped)+'</div>';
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
      const {request,safe,ticket}=begin(),start=workspaceState;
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
      const byId=new Map(fresh.map(i=>[i.work.row.id,i]));
      items=items.map(i=>byId.get(i.work.row.id)||i);
      const report=selected.size?fresh:visible();
      const result=assemble(report,selected.size||report.length,visit.format,today,scope);
      if(confirm&&result.signature===before.signature&&result.count){
        if(!demoMode&&subset.length>size){
          setCheckProgress('正在复核已选项目状态…（'+result.count+'/'+subset.length+'）',
            '正在复核工作区项目状态（已核对 '+result.count+'/'+subset.length+' 项），完成前不会复制。');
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
      if(op==='close'){reset();paint();copy.focus();return;}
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
        if(preview?.skipped||items.some(i=>i.issue)||needsReload||(!demoMode&&selected.size))return void reload(button);
      }
      void refresh();
    },{signal});
    node.addEventListener('change',e=>{
      if(!mounted()||document.hidden)return;
      cancelRestore();
      if(locked||!live()||briefVisit!==visit||today!==reportToday())return staleAuth();
      const el=e.target;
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
      if(!checking||!mounted()||document.hidden)return;
      if(document.querySelector('dialog[open]')||document.body.classList.contains('navopen'))return;
      e.preventDefault();
      cancelCheck();
    },{signal});
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){if(!locked){reset();items=[];info.replaceChildren();content.replaceChildren();copy.disabled=true;}}
      else if(!locked)void refresh();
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
    compareDecision,number,methods,coverage,dimensionLabels,readBrief,readAttention,pinQuestion,clearPin,current,openSelection};
})();
