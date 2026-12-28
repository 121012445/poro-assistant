'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../renderer/js/ui-density.js'),'utf8');
const key='poroUiDensityV1';
const labels={compact:'紧凑',normal:'标准',relaxed:'宽松'};
function run(initial,locked=false){
  let stored=initial, writes=0, refuse=false;
  const window=new EventTarget(),document=new EventTarget(),root=document.documentElement={dataset:{glacier:'on'}};
  const localStorage={
    getItem(k){assert.equal(k,key);if(locked)throw Error('storage disabled');return stored},
    setItem(k,v){assert.equal(k,key);if(locked)throw Error('storage disabled');if(refuse)return;writes++;stored=v}
  };
  vm.runInNewContext(source,{window,document,CustomEvent,localStorage});
  const first=root.dataset.density;
  const body=document.body={dataset:{},classList:{compact:false,
    contains(k){assert.equal(k,'poro-ui-compact');return this.compact},
    toggle(k,b){assert.equal(k,'poro-ui-compact');this.compact=b}
  }};
  document.dispatchEvent(new Event('DOMContentLoaded'));
  function make(){
    const button=new EventTarget();button.dataset={};button.setAttribute=(k,v)=>button[k]=v;
    window.poroUiDensity.bindCycle(button,(value,label,target)=>{button.current={value,label,target}});
    return button;
  }
  const top=make(),popover=make();
  function verify(mode){
    assert.equal(window.poroGetUiDensity(),mode);
    assert.equal(root.dataset.density,mode);assert.equal(body.dataset.poroDensity,mode);
    assert.equal(body.classList.compact,root.dataset.glacier==='on'&&mode==='compact');
    for(const btn of [top,popover]){
      const next={normal:'relaxed',relaxed:'compact',compact:'normal'}[mode];
      assert.equal(btn.dataset.density,mode);
      assert.deepEqual(btn.current,{value:mode,label:labels[mode],target:labels[next]});
      assert(btn.title.includes(labels[mode])&&btn.title.includes(labels[next]));
      assert.equal(btn.title,btn['aria-label']);
    }
  }
  return {window,top,popover,root,verify,first,setLocked(value){locked=value},setRefuse(value){refuse=value},get stored(){return stored},get writes(){return writes},replace(v){stored=v}};
}
const test=require('node:test');
for(const [raw,want] of [[null,'normal'],['1','compact'],['0','normal'],['"compact"','compact'],['"normal"','normal'],['"relaxed"','relaxed'],['relaxed','relaxed'],['"1"','compact'],['"0"','normal'],['bad','normal'],['"constructor"','normal'],['"__proto__"','normal'],['["compact"]','normal'],['true','normal']]){
  test('decode '+JSON.stringify(raw)+' without writing',()=>{const t=run(raw);assert.equal(t.first,want);t.verify(want);assert.equal(t.writes,0);assert.equal(t.stored,raw)});
}
for(const locked of [false,true]){
  test('cycle, layout, storage events and restore, locked='+locked,()=>{const t=run(null,locked);
  t.top.dispatchEvent(new Event('click')); t.verify('relaxed');
  t.popover.dispatchEvent(new Event('click'));t.verify('compact');
  t.root.dataset.glacier='off';t.window.dispatchEvent(new CustomEvent('poro:layout-change',{detail:{enabled:false}}));t.verify('compact');
  t.root.dataset.glacier='on';t.window.dispatchEvent(new CustomEvent('poro:layout-change',{detail:{enabled:true}}));t.verify('compact');
  t.top.dispatchEvent(new Event('click'));t.verify('normal');
  t.window.poroSetUiDensity('relaxed',true);t.verify('relaxed');
  t.window.poroSetUiDensity('constructor');t.verify('relaxed');assert.equal(t.writes,locked?0:4);assert.equal(t.stored,locked?null:'"relaxed"');
  t.replace('1');t.window.poroUiDensity.restore();t.verify(locked?'normal':'compact');
  const change=new Event('storage');change.key=key;t.replace('"relaxed"');t.window.dispatchEvent(change);t.verify(locked?'normal':'relaxed');
  const clear=new Event('storage');clear.key=null;t.replace(null);t.window.dispatchEvent(clear);t.verify('normal');  });
}
test('show an unsaved preview, retry the selected value, reopen',()=>{
  const t=run('1');
  t.setLocked(true);
  assert.equal(t.window.poroSetUiDensity('relaxed'),false);
  t.verify('relaxed');
  assert.equal(t.window.poroDensityDirty(),true);
  assert.match(t.top.title,/仅本次有效/);
  assert.equal(t.window.poroUiDensity.retry(),false);
  const e=new Event('storage');e.key=key;t.window.dispatchEvent(e);
  t.verify('relaxed');
  assert.equal(t.stored,'1');
  t.setLocked(false);
  assert.equal(t.window.poroUiDensity.retry(),true);
  assert.equal(t.window.poroDensityDirty(),false);
  assert.doesNotMatch(t.top.title,/仅本次有效/);
  assert.equal(t.writes,1);run(t.stored).verify('relaxed');
  assert.equal(t.window.poroUiDensity.retry(),true);
  assert.equal(t.writes,1);
});
test('read back the stored value and reject changes while restoring',()=>{
  const t=run('0');t.setRefuse(true);
  assert.equal(t.window.poroSetUiDensity('compact'),false);
  assert.equal(t.window.poroDensityDirty(),true);
  t.setRefuse(false);t.window.poroRestoreBusy=()=>true;
  assert.equal(t.window.poroSetUiDensity('normal'),false);
  assert.equal(t.window.poroUiDensity.retry(),false);
  t.verify('compact');assert.equal(t.stored,'0');
  t.window.poroRestoreBusy=()=>false;
  assert.equal(t.window.poroUiDensity.retry(),true);
  run(t.stored).verify('compact');
});