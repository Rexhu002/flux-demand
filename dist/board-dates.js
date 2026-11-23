'use strict';

const boardDatePresets={'1':'昨天','7':'近 7 天','30':'近 30 天'};
function boardPeriod(q,latest){
  const days=Number(q.days),end=q.end||latest,start=revDay(end,1-days);
  const week=days<=7&&(q.compare==='week'||(q.compare==='default'&&days===1));
  const offset=week?7:days;
  return {days,start,end,compare:week?'week':'previous',priorStart:revDay(start,-offset),priorEnd:revDay(end,-offset)};
}
function boardDateLabel(start,end){return start===end?start:start+' 至 '+end;}
function boardDateControls(q,latest,first){
  const p=boardPeriod(q,latest),options={previous:p.days===1?'前一天':'上一等长周期'};
  if(p.days<=7)options.week=p.days===1?'上周同日':'上周同期';
  const presets=Object.entries(boardDatePresets).map(([days,label])=>'<button type="button" data-board-days="'+days+'" aria-pressed="'+(!q.end&&q.days===days)+'">'+label+'</button>').join('');
  return '<div class="board-dates"><strong>日期范围</strong><div class="board-date-options">'+presets+
    '<button type="button" id="board-custom-range" aria-haspopup="dialog" data-first="'+first+'" data-latest="'+latest+'" aria-pressed="'+!!q.end+'">自定义日期</button></div>'+
    '<div class="board-date-preview"><span>'+boardDateLabel(p.start,p.end)+'</span>'+boardSelect('board-compare','对比',options,p.compare)+
    '<span>'+boardDateLabel(p.priorStart,p.priorEnd)+'</span></div></div>';
}
function openBoardDates(trigger){
  const {first,latest}=trigger.dataset,period=boardPeriod(explorerDraft,latest);
  const dialog=document.createElement('dialog');
  dialog.className='board-date-dialog';dialog.setAttribute('aria-labelledby','board-date-title');
  dialog.innerHTML='<div class="dhead"><h2 id="board-date-title">自定义日期范围</h2><button type="button" data-dismiss aria-label="关闭日期选择">×</button></div>'+
    '<div class="board-calendar-body"><p>可选完整自然日　'+boardDateLabel(first,latest)+'</p>'+
    '<div class="board-month"><button type="button" data-step="-1" aria-label="上个月">‹</button><strong></strong><button type="button" data-step="1" aria-label="下个月">›</button></div>'+
    '<div class="board-calendar-grid" role="group" aria-label="选择日期"></div>'+
    '<div class="board-calendar-foot"><span role="status"></span><button type="button" class="outline" data-single hidden>仅选这一天</button></div></div>';
  document.body.appendChild(dialog);
  let month=period.end.slice(0,7),anchor='',focusDate=period.end;
  function draw(){
    const firstOfMonth=month+'-01',weekday=(new Date(firstOfMonth+'T00:00:00Z').getUTCDay()+6)%7;
    const next=revDay(firstOfMonth,32).slice(0,7)+'-01',count=Number(revDay(next,-1).slice(-2));
    const cells=[...'一二三四五六日'].map(x=>'<small>'+x+'</small>');
    for(let i=0;i<weekday;i++)cells.push('<span></span>');
    for(let i=1;i<=count;i++){
      const day=month+'-'+String(i).padStart(2,'0'),disabled=day<first||day>latest;
      const selected=anchor?day===anchor:day>=period.start&&day<=period.end;
      cells.push('<button type="button" data-day="'+day+'" aria-label="'+day+'" aria-pressed="'+selected+'" tabindex="'+(day===focusDate?'0':'-1')+'" '+(disabled?'disabled':'')+'>'+i+'</button>');
    }
    dialog.querySelector('.board-month strong').textContent=month.slice(0,4)+' 年 '+Number(month.slice(5))+' 月';
    dialog.querySelector('[data-step="-1"]').disabled=month<=first.slice(0,7);
    dialog.querySelector('[data-step="1"]').disabled=month>=latest.slice(0,7);
    const grid=dialog.querySelector('.board-calendar-grid');
    grid.innerHTML=cells.join('');
    dialog.querySelector('[role="status"]').textContent=anchor?'已选 '+anchor+'，请选择另一端日期':'请选择开始日期';
    dialog.querySelector('[data-single]').hidden=!anchor;
  }
  function focusDay(day){
    focusDate=day<first?first:day>latest?latest:day;
    month=focusDate.slice(0,7);draw();dialog.querySelector('[data-day="'+focusDate+'"]').focus();
  }
  function finish(day){
    const [start,end]=[anchor,day].sort();
    const days=String(1+Math.round((Date.parse(end)-Date.parse(start))/86400000));
    dialog.close();changeBoardRange(days,end);
  }
  dialog.addEventListener('close',()=>{dialog.remove();document.querySelector('#board-custom-range')?.focus({preventScroll:true});},{once:true});
  dialog.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(!b){if(e.target===dialog)dialog.close();return;}
    if(b.hasAttribute('data-dismiss')){dialog.close();return;}
    if(b.dataset.step){
      const next=b.dataset.step==='1'?revDay(month+'-01',32).slice(0,7)+'-01':revDay(month+'-01',-1);
      focusDay(next);return;
    }
    if(b.hasAttribute('data-single')){finish(anchor);return;}
    if(b.dataset.day){if(anchor)finish(b.dataset.day);else{anchor=b.dataset.day;focusDay(anchor);}}
  });
  dialog.addEventListener('keydown',e=>{
    const day=e.target.dataset.day,steps={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7};
    if(day&&Object.hasOwn(steps,e.key)){e.preventDefault();focusDay(revDay(day,steps[e.key]));}
  });
  draw();dialog.showModal();dialog.querySelector('[data-day="'+focusDate+'"]').focus();
}
function changeBoardRange(days,end){
  const change={days,end};
  if(Number(days)>7&&explorerDraft.compare==='week')change.compare='previous';
  editBoard(change);
}
