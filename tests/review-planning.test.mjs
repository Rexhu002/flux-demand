import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=file=>readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8');

test('quick edit failure restores category, priority and status from the current row', async()=>{
  const row={id:1,cat:'A',priority:'P1',state:'开发中',logs:[]};
  for(const [field,value] of Object.entries({cat:'B',priority:'P2',state:'实验中'})){
    const select={value};
    const ctx={rows:[row],prs:['P1','P2'],cats:['A','B'],states:['开发中','实验中'],defaultExperimentScope:'全部',
      save:async()=>false,document:{addEventListener(){},querySelector:s=>s.includes('data-quick-select="'+field+'"')?select:null}};
    runInNewContext(source('pool'),ctx);
    await ctx.quickSave(row.id,field,value,row[field]);
    assert.equal(select.value,row[field]);
  }
});

test('undo a newly scheduled experiment across a month boundary without changing the observation window',async()=>{
  const row={id:1,title:'跨月',expStart:'2026-01-02',expEnd:'2026-01-16',ganttExperimentPlan:{segment:1,start:'',end:''},logs:[]};
  let pane={scrollLeft:460},undo;
  const ctx={rows:[row],companyId:'one',reportToday:()=> '2026-12-31',view:{nav:'需求空间',layout:'gantt'},
    document:{addEventListener(){},querySelector:()=>pane},window:{addEventListener(){}},performance:{now:()=>0},
    toast:(message,action)=>{undo=action;},cancelAnimationFrame(){},render(){pane={scrollLeft:0};},
    save:async next=>{ctx.rows=next;return true;}};
  const sourceElement={classList:{remove(){}},hasPointerCapture:()=>false};
  ctx.drag={active:true,source:sourceElement,scroll:pane,hint:{remove(){}},row,backlog:true,create:'exp',
    date:'2026-12-31',patch:{expStart:'2026-12-31',expEnd:'2026-12-31'}};
  await runInNewContext(source('workflow')+'\n'+source('drag')+'\ngesture=drag;finishDrag(true);',ctx);
  assert.equal(ctx.rows[0].ganttExperimentPlan.start,ctx.drag.date);
  assert.equal(ctx.rows[0].expStart,row.expStart);
  assert.equal(pane.scrollLeft,460);
  assert.equal(undo?.label,'撤销');
  runInNewContext("ganttMonth='2027-01'",ctx);
  pane={scrollLeft:115};
  await undo.run();
  assert.equal(ctx.rows[0].ganttExperimentPlan.start,'');
  assert.equal(ctx.rows[0].expEnd,row.expEnd);
  assert.equal(pane.scrollLeft,115);
});

test('status refresh updates the visible row and counts with or without the optional date column',()=>{
  const app=source('app');
  const refresh=app.slice(app.indexOf('function refreshDemandState('),app.indexOf('function draw(){'));
  for (const compact of [true,false]){
    const record={id:17,state:'开发中',updated:'2026-12-31'};
    const metrics={},date={},experiment={},select={previousElementSibling:{},setAttribute(){}};
    const row={dataset:{id:'17'},querySelector:s=>({
      '[data-quick-select="state"]':select,'.date':compact?null:date,'.pool-exp-cell':experiment
    })[s]};
    const table={querySelector:()=>row,querySelectorAll:()=>[row]};
    const ctx={rows:[record],view:{page:1},per:8,states:['开发中'],stateColors:[],overviewRows:()=>[record],
      filtered:group=>group,pill:s=>s,demandCards:group=>group[0].state,displayDate:s=>s.slice(5),
      poolExperimentCell:r=>r.state,$:s=>({'#request-pool':{hidden:false},'#results .tablewrap':table,'#metrics':metrics})[s]};
    runInNewContext(refresh+'\nrefreshDemandState(17)',ctx);
    assert.equal(metrics.innerHTML,'开发中');
    assert.equal(select.value,'开发中');
    assert.equal(select.previousElementSibling.outerHTML,'开发中');
    assert.equal(experiment.innerHTML,'开发中');
    if(!compact)assert.equal(date.textContent,'12-31');
  }
});
