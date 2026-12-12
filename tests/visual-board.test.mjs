import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function workspace(width,viewport=1440){
  const clicks=[];
  let onResize,reads=0;
  const space={clientWidth:width,querySelector:()=>({dataset:{columns:space.innerHTML.match(/data-columns="(\d)"/)[1]}})};
  const app=vm.createContext({
    window:{innerWidth:viewport,matchMedia:()=>({matches:viewport>=1100}),addEventListener(){}},
    document:{addEventListener(type,fn){if(type==='click')clicks.push(fn);},
      querySelector:selector=>selector==='[data-board-config]'?{focus(){}}:null,getElementById:()=>null},
    ResizeObserver:class{constructor(fn){onResize=fn;}observe(el){assert.equal(el,space);}},
    $:()=>space,icon:()=>'',esc:String,canViewSchedules:()=>false,ensureHiveCatalog(){},
    databaseRecords:()=>[],demoMode:false,reportToday:()=> '2026-12-12',groupNumber:String
  });
  for(const name of ['revenue','data-board','board-dates','board-analysis','board-explorer']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),app,{filename:name});
  }
  app.boardSource=()=>{reads++;return {records:app.demoRevenue('2026-12-11'),demo:true};};
  app.renderDataBoard();
  return {
    state(columns,open){
      assert.match(space.innerHTML,new RegExp('data-columns="'+columns+'"'));
      assert.equal(space.innerHTML.includes('id="board-editor"'),open);
      assert.equal(space.innerHTML.includes('aria-controls="board-editor" aria-expanded="'+open+'"'),true);
      assert.equal(space.innerHTML.includes('class="mobile-fields"'),columns===1);
      assert.match(space.innerHTML,/id="dataset-plot"/);
    },
    resize(width){const before=reads;space.clientWidth=width;onResize();return reads-before;},
    toggle(close=false){
      const button={getAttribute:()=>close?null:space.innerHTML.match(/aria-controls="board-editor" aria-expanded="(\w+)"/)[1]};
      for(const fn of clicks)fn({target:{closest:selector=>selector==='[data-board-config]'?button:null}});
    },
    openSaved(){app.openSavedBoardQuery({id:'saved'},vm.runInContext('boardSnapshot(dataBoard)',app));}
  };
}

test('free analysis uses available board width on both sides of the old 1100px viewport breakpoint',()=>{
  workspace(807,1099).state(2,false);
  workspace(808,1100).state(2,false);
  workspace(808,1600).state(2,false);
  workspace(1056,1099).state(3,true);
});

test('resizing changes layout only at column boundaries and keeps manual editing choices',()=>{
  const board=workspace(1200);
  board.state(3,true);
  assert.equal(board.resize(1056),0);
  board.resize(1055);board.state(2,false);
  board.toggle();board.state(2,true);
  board.resize(804);board.state(2,true);
  board.resize(380);board.state(1,true);
  board.toggle(true);board.state(1,false);
  board.resize(1300);board.state(3,false);
});

test('saved boards open in reading mode and still allow explicit editing',()=>{
  const board=workspace(1200);
  board.openSaved();board.state(3,false);
  board.resize(360);board.state(1,false);
  board.resize(1170);board.state(3,false);
  board.toggle();board.state(3,true);
  board.toggle();board.state(3,false);
});
