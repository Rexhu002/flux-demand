import vm from 'node:vm';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ctx=vm.createContext({assert,URL,document:{addEventListener(){}},window:{addEventListener(){}}});
for(const name of ['china-calendar','workflow','did','segments','experiments','revenue','reports','group-report']){
  vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx);
}
vm.runInContext(`{
  globalThis.esc=s=>String(s??'').replace(/</g,'&lt;');
  const after='2025-04-15T00:01:00+08:00',row={id:3,title:'比较',owner:'李',state:'实验中',logs:[],sid:'B',launchDate:'2025-04-10'};
  const raw='2025-04-10,100,200,12,25,10,25,1,2\\n2025-04-11,100,200,10,30,20,40,1,6\\n2025-04-12,900,800,180,120,180,160,18,24';
  const g={name:'B',share:40,sid:'B',controlSid:'A',change:'调整提示',screenshot:'javascript:bad',custom:false,days:parseGroupDays(raw,false,after),note:''};row.metricGroups=[g];
  const days=groupDays(row,g);
  assert.equal(days.length,2);
  const a=groupTotals(days,0,false),b=groupTotals(days,1,false);
  assert.equal(a.imp,500);assert.equal(a.ctr,19);assert.equal(b.ctr,15);
  assert.equal(a.cvr,10);assert.equal(b.cvr,20);assert.equal(relativeLift(a.cvr,b.cvr),100);
  assert.equal(b.cpa,200/30);assert.equal(relativeLift(0,10),null);
  assert.equal(groupTotals([],0,false).ctr,null);
  assert.equal(groupTotals([{values:[100,100,10,8,4,5,1,2,3,6,20,25]}],1,true).cvr,24);
  assert.equal(groupDays({...row,closed:'2025-04-12'},g).length,1);
  assert.equal(groupDays(row,{days:[{...days[0],updatedAt:days[0].date+'T10:00:00+08:00'}]}).length,0);
  assert.throws(()=>parseGroupDays(raw+'\\n'+raw,false,after));assert.throws(()=>parseGroupDays('2025-02-30,1,2,3,4,5,6,7,8',false,after));
  const markup=groupTable(row,g);assert.ok(markup.includes('+10 pp'));assert.ok(!markup.includes('javascript:'));assert.ok(markup.includes('连续 2 个自然日'));
  const next=switchSegment(row,{sid:'C',original:'B',start:'2025-04-12',reason:'切换'},after,'2025-04-14');
  assert.equal(next.metricGroups.length,0);assert.equal(next.segmentHistory[0].metricGroups[0].days.length,3);
  const period=workPeriod('day','2025-04-11','2025-04-14');
  const report=createWorkReport(period,{records:[],demo:false},[next]);
  assert.equal(report.matrices.length,1);assert.ok(report.matrices[0].html.includes('1 个完整观测日'));
  assert.ok(workMarkdown(report).includes('| CPA |'));
}`,ctx);
console.log('PASS group comparisons, weighted rates, pp, CVR bases, empty denominators, excluded dates, revisions boundary, period report and SID history.');
