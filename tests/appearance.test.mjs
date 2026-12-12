import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read=name=>readFileSync(new URL('../dist/'+name,import.meta.url),'utf8');
const key='flowdesk.appearance.v1';
function page(values,blocked=false){
  const registry={},views=[],events={};
  const root={dataset:{},removeAttribute(name){if(name==='data-skin')delete this.dataset.skin;}};
  const localStorage={
    setItem(k,v){if(blocked)throw Error('blocked');values.set(k,v);},
    getItem(k){if(blocked)throw Error('blocked');return values.get(k);}
  };
  const window={localStorage,addEventListener(name,fn){events[name]=fn;}};
  const document={documentElement:root,querySelectorAll:()=>views};
  vm.runInNewContext(read('appearance.js'),{document,window,localStorage,customElements:{define(name,type){registry[name]=type;}},HTMLElement:class{}});
  function picker(){
    const view=new registry['flow-skin-picker'](),note={},reset={};
    const buttons=['classic','bay','iris','amber'].map(chooseSkin=>({
      dataset:{chooseSkin},setAttribute(name,value){this[name]=value;}
    }));
    view.querySelector=selector=>selector==='.skin-reset'?reset:note;
    view.querySelectorAll=()=>buttons;
    view.addEventListener=(name,fn)=>{view[name]=fn;};
    views.push(view);
    view.connectedCallback();
    return {view,buttons,note,reset,select:id=>view.click({target:{closest:()=>({dataset:{chooseSkin:id}})}})};
  }
  return {root,picker,sync:()=>events.storage({key,storageArea:localStorage})};
}
test('skin changes affect this browser only, sync between pickers and tabs, and restore the original cascade',()=>{
  const values=new Map([['workspace','unchanged']]);
  const a=page(values),b=page(values),top=a.picker(),settings=a.picker();
  assert.equal(a.root.dataset.skin,undefined);
  assert.equal(top.reset.disabled,true);
  for(const id of ['bay','iris','amber']){
    top.select(id);
    assert.equal(a.root.dataset.skin,id);
    assert.deepEqual(settings.buttons.filter(el=>el['aria-pressed']==='true').map(el=>el.dataset.chooseSkin),[id]);
    assert.equal(page(values).root.dataset.skin,id);
    b.sync();assert.equal(b.root.dataset.skin,id);
  }
  settings.select('classic');b.sync();
  assert.equal(a.root.dataset.skin,undefined);assert.equal(b.root.dataset.skin,undefined);
  assert.deepEqual([...values],[['workspace','unchanged'],[key,'classic']]);
  assert.equal(page(new Map([[key,'unknown']])).root.dataset.skin,undefined);
});
test('storage restrictions still allow a temporary skin without submitting company settings',()=>{
  const values=new Map(),a=page(values,true),panel=a.picker();
  panel.select('iris');assert.equal(a.root.dataset.skin,'iris');
  assert.match(panel.note.textContent,/仅本页/);assert.equal(values.size,0);
  assert.equal(panel.view.innerHTML.match(/<svg data-skin=/g).length,4);
  assert.doesNotMatch(panel.view.innerHTML,/<button(?! type="button")|<input/);
  assert.match(read('member.js'),/<flow-skin-trigger>/);
  assert.match(read('companies.js'),/panel\('appearance'/);
  const index=read('index.html');
  assert.match(index,/<flow-skin-trigger>/);
  assert.ok(index.indexOf('appearance.js')>0&&index.indexOf('appearance.js')<index.indexOf('style.css'));
});
function light(hex){
  const rgb=hex.slice(1).match(/../g).map(s=>parseInt(s,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
  return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
}
test('new palettes keep text readable and leave status, experiment direction and schedule colors alone',()=>{
  const css=read('appearance.css');
  assert.doesNotMatch(css,/exp-delta|--phase-|\.gbar|\.home-experiment-change/);
  for(const id of ['bay','iris','amber']){
    const block=css.split('[data-skin='+id+']{')[1].split('}')[0];
    const colors=Object.fromEntries([...block.matchAll(/--([a-z-]+):(#[a-f\d]{3,6})/g)].map(([,k,v])=>[k,v==='#fff'?'#ffffff':v]));
    for(const [fg,bg] of [['ink','canvas'],['muted','canvas'],['on-accent','accent'],['accent-ink','wash'],['rail-text','rail'],['rail-muted','rail'],['rail-selected','rail-active'],['spark-hot','income-end'],['forest','leaf']]){
      const values=[light(colors[fg]),light(colors[bg])];
      assert.ok((Math.max(...values)+.05)/(Math.min(...values)+.05)>=4.5,id+' '+fg+' / '+bg);
    }
  }
});

test('all eleven dense labels and the empty revenue state meet the ordinary text contrast target',()=>{
  const line=read('app.js').split('\n').find(s=>s.startsWith('const stateColors='));
  const pairs=[...line.matchAll(/\['(#[a-f\d]{6})','(#[a-f\d]{6})'\]/g)];
  assert.equal(pairs.length,11);
  const css=read('workbench.css');
  const banner=css.match(/\.desk-revenue\{[^}]*color:(#[a-f\d]{6});background:(#[a-f\d]{6})/);
  assert.match(css,/\.desk-revenue \.home-quiet\{[^}]*color:inherit/);
  for(const [,ink,surface] of [...pairs,banner]){
    const [dark,bright]=[light(ink),light(surface)].sort((a,b)=>a-b);
    assert.ok((bright+.05)/(dark+.05)>=4.5,ink+' and '+surface);
  }
});

test('the settings scope follows navigation without saving the company form',()=>{
  const js=read('companies.js'),ctx={browserCompanyProfiles:false,settingsSection:'rules'};
  vm.runInNewContext(js.slice(js.indexOf('function settingsScope('),js.indexOf('function renderCompanyPage('))+
    js.slice(js.indexOf('function selectSettingsSection('),js.indexOf('function settingsDirty(')),ctx);
  const actions={},scope={},fields={'.settings-actions':actions,'[data-settings-scope]':scope};
  const form={querySelector:s=>fields[s],querySelectorAll:()=>[]};
  ctx.selectSettingsSection(form,'appearance');
  assert.equal(actions.hidden,true);
  assert.match(scope.textContent,/个人偏好.*当前浏览器/);
  ctx.selectSettingsSection(form,'rules');
  assert.equal(actions.hidden,false);
  assert.match(scope.textContent,/公司设置.*团队共享/);
  ctx.browserCompanyProfiles=true;
  ctx.selectSettingsSection(form,'rules');
  assert.doesNotMatch(scope.textContent,/团队共享/);
});
