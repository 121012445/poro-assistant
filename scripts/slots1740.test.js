'use strict';
// Isolated renderer with the real settings store. All UI interaction goes
// through the modal's handlers, including confirmations and retry after restart.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createConfigStore,portableStore} = require('../main/config-store');

const LIST = 'poroConfigSlotsV1', UNDO = 'poroConfigUndoV1';
const DENSITY = 'poroUiDensityV1', ROWS = 'poroHomeRowDensity';
const bp = JSON.stringify({ban:[],pick:[]});
const old = {theme:'dark',autoAccept:'1',autoBPHeroes:'{"ban":[1],"pick":[2]}',blacklist:'["keep"]'};
const slot = (id = 'A') => ({
  id, name:id, kind:'poro-config-slot', version:1, at:123,
  config:{theme:id,autoAccept:'0',hotkey_f6:'F7',autoBPHeroes:bp},
  prefs:{[ROWS]:'detailed',[DENSITY]:'"relaxed"'}
});
async function fixture(t, slots = [slot()]) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'poro-slots-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const disk = createConfigStore(dir);
  await disk.load();
  await disk.save(old);
  const data = new Map([[LIST,JSON.stringify(slots)],[DENSITY,'1']]);
  const initial = Object.fromEntries(data);
  const read = async () => (await createConfigStore(dir).load()).store;
  const app = async () => {
    const store = createConfigStore(dir);
    const els = new Map(), messages = [], events = {}, timers = new Map(), writes = [];
    let counter = 0;
    const controls = {confirm:true, allowLocal:()=>true, allowDisk:()=>true};
    function element(id) {
      if (!els.has(id)) els.set(id, {
        id,dataset:{},events:{},style:{},classList:{contains:()=>false,toggle(){},add(){},remove(){}},
        addEventListener(k,fn){ this.events[k] = fn; },
        querySelector:element,querySelectorAll:()=>[],appendChild(){},focus(){}
      });
      return els.get(id);
    }
    function writeLocal(k,v) {
      if (!controls.allowLocal(k,v)) throw Error('unavailable');
      if (v === null) data.delete(k);
      else data.set(k,v);
    }
    const c = {
      document:{querySelector:element,querySelectorAll:()=>[],createElement:element,getElementById:element,
        documentElement:element('html'),body:element('body'),addEventListener(){}},
      CustomEvent:class {},dispatchEvent(){},addEventListener:(k,fn)=>events[k]=fn,
      localStorage:{getItem:k=>data.get(k) ?? null,setItem:writeLocal,removeItem:k=>writeLocal(k,null)},
      // Electron IPC copies data. Mutating the renderer's store must not also
      // change the main process's last committed state before the save.
      lolAPI:{loadConfig:async()=>structuredClone(await store.load()),saveConfigPatch:async patch=>{
        writes.push({...patch});
        if (!await controls.allowDisk(patch)) return false;
        return store.save(structuredClone(patch));
      }},
      confirm:()=>controls.confirm,toolMsg:m=>messages.push(m),
      setTimeout:(fn,ms)=>{timers.set(++counter,{fn,ms});return counter;},clearTimeout:i=>timers.delete(i)
    };
    c.window = c;
    vm.createContext(c);
    for (const file of ['ui-density','persist','poro-next']) {
      vm.runInContext(await fs.readFile(path.join(__dirname,'../renderer/js',file+'.js'),'utf8'),c,{filename:file+'.js'});
    }
    await c.loadStore();
    c.poroOpenConfigSlots();
    const click = async (act = 'restore',id = 'A') => {
      const button = {dataset:{act},closest:()=>({dataset:{id}})};
      await element('#poroSlotList').events.click({target:{closest:()=>button}});
      return element('#poroSlotStatus').textContent;
    };
    return {c,click,controls,writes,messages,element,events,run:expr=>vm.runInContext(expr,c),
      pendingRetries:()=>[...timers.values()].filter(x=>x.ms >= 2000)};
  };
  return {data,initial,read,app,dir};
}

test('restoring the oldest of ten does not touch the list, and undo survives restart and removes new keys',async t=>{
  const {app,read,initial,data} = await fixture(t,[...Array.from({length:9},(_,i)=>slot('s'+i)),slot()]);
  const {click,c,element,messages} = await app();
  assert.match(await click(),/已恢复/);
  assert.equal(element('#poroSlotStatus').textContent,messages.at(-1));
  assert.match(element('#poroSlotList').innerHTML,/撤销上次恢复/);
  assert.equal(data.get(LIST),initial[LIST]);
  assert.equal(c.poroGetUiDensity(),'relaxed');
  assert.equal((await read()).autoBPHeroes,bp);
  assert.equal((await read()).hotkey_f6,'F7');
  const again = await app();
  assert.match(await again.click('undo'),/已撤销/);
  assert.equal(again.c.poroGetUiDensity(),'compact');
  assert.deepEqual(Object.fromEntries(data),initial);
  assert.deepEqual(await read(),old);
  assert.equal(again.c.storeGet('hotkey_f6'),null);
});
test('A then B then undo returns to A, a failed restore never replaces the last good undo',async t=>{
  const {app,read,data} = await fixture(t,[slot(),{...slot('B'),prefs:{[DENSITY]:'0'},config:{theme:'B'}}]);
  const {click,controls,c} = await app();
  await click();
  const previous = data.get(UNDO), a = await read();
  controls.allowDisk = ()=>false;
  assert.match(await click('restore','B'),/未能写入/);
  assert.equal(data.get(UNDO),previous);
  controls.allowDisk = ()=>true;
  await click('restore','B');
  assert.equal((await read()).theme,'B');
  assert.equal((await read()).hotkey_f6,'F7');
  assert.equal(c.poroGetUiDensity(),'normal');
  assert.equal(data.get(ROWS),'detailed');
  await click('undo');
  assert.deepEqual(await read(),a);
  assert.equal(c.poroGetUiDensity(),'relaxed');
  assert.equal(data.has(UNDO),false);
});
test('editing one setting before restart cannot overwrite a restored BP list or other toggles',async t=>{
  const target = slot();
  Object.assign(target.config,{autoAccept:'1',autoBPEnabled:'1',autoAcceptDelaySec:'6',autoRune:'1'});
  const {app,read} = await fixture(t,[target]);
  const {click,run,c,writes} = await app();
  for (const file of ['autobp','compliance']) {
    run(await fs.readFile(path.join(__dirname,'../renderer/js',file+'.js'),'utf8'));
  }
  run('autoBPHeroes = JSON.parse(storeGet("autoBPHeroes")); autoBPEnabled = true;');
  Object.assign(c,{autoAcceptOn:true,autoAcceptDelaySec:0,autoRuneEnabled:false});
  assert.match(await click(),/已恢复/);
  for (const [change,expected] of [
    ['setAutoAcceptDelay(3)',{autoAcceptDelaySec:'3'}],
    ['toggleAutoBP(false)',{autoBPEnabled:''}],
    ['toggleAutoAccept(false)',{autoAccept:''}]
  ]) {
    run(change);
    assert.equal(await c.flushStoreSave(),true);
    assert.deepEqual(writes.at(-1),expected);
    const saved = await read();
    assert.equal(saved.autoBPHeroes,bp);
    assert.equal(saved.autoRune,'1');
  }
  assert.match(await click('undo'),/已撤销/);
  assert.deepEqual(await read(),old);
});
test('editing a restored empty BP list and reopening after undo uses the saved list and rules',async t=>{
  const target = slot();
  target.config.autoBPRules = JSON.stringify({mode:'aram',position:'all'});
  const {app,read} = await fixture(t,[target]);
  const {click,run,c,element} = await app();
  run(await fs.readFile(path.join(__dirname,'../renderer/js/autobp.js'),'utf8'));
  Object.assign(c,{allChampions:{},champNumMap:{},escapeHtml:String});
  c.showAutoBPConfig();
  assert.equal(run('JSON.stringify(autoBPHeroes)'),old.autoBPHeroes);
  c.closeAutoBPModal();
  assert.match(await click(),/已恢复/);
  c.showAutoBPConfig();
  assert.equal(element('autoBPMode').value,'aram');
  element('autoBPPickInput').value = '42';
  c.addAutoBPHero('pick');
  assert.equal(await c.flushStoreSave(),true);
  assert.deepEqual(JSON.parse((await read()).autoBPHeroes),{ban:[],pick:[42]});
  c.closeAutoBPModal();
  assert.match(await click('undo'),/已撤销/);
  c.showAutoBPConfig();
  assert.equal(element('autoBPMode').value,'all');
  assert.equal(run('JSON.stringify(autoBPHeroes)'),old.autoBPHeroes);
  assert.deepEqual(await read(),old);
});
test('spell pairs support existing array and object backups and reject invalid pairs before writing',async t=>{
  const pairs = ['[4,14]','{"ids":["4",14]}','[4,"4"]','[4,0]','{"ids":[4]}','[null,14]'];
  const {app,read} = await fixture(t,pairs.map((pair,i)=>({...slot(String(i)),config:{spellLockIds:pair}})));
  const {click,writes} = await app();
  for (let i=0;i<pairs.length;i++) {
    const message = await click('restore',String(i));
    assert.match(message,i<2 ? /已恢复/ : /无效/);
    assert.equal((await read()).spellLockIds,pairs[Math.min(1,i)]);
  }
  assert.equal(writes.length,2);
});
for (const [what,key,reason] of [['snapshot',UNDO,/恢复前快照/],['density',DENSITY,/界面密度/],['settings',null,/配置文件/]]) {
  test(what+' write failure preserves data, reports one failure, queues no delayed retry and permits a fresh attempt',async t=>{
    const {app,read,data,initial} = await fixture(t);
    const {click,c,controls,writes,messages,run,pendingRetries,events} = await app();
    controls.allowLocal = k=>k!==key;
    controls.allowDisk = ()=>key!==null;
    const message = await click();
    assert.match(message,reason);
    assert.deepEqual(messages,[message]);
    assert.doesNotMatch(message,/已恢复|undefined/);
    assert.equal(c.poroGetUiDensity(),'compact');
    assert.equal(c.storeGet('theme'),'dark');
    assert.deepEqual(Object.fromEntries(data),initial);
    assert.deepEqual(await read(),old);
    assert.equal(run('_storePending.size'),0);
    assert.equal(pendingRetries().length,0);
    events.beforeunload({});
    assert.equal(writes.length,key===null ? 1 : 0);
    controls.allowLocal = controls.allowDisk = ()=>true;
    assert.match(await click(),/已恢复/);
  });
}
test('final undo pointer failure rolls settings back, including previously absent keys',async t=>{
  const {app,read,data,initial} = await fixture(t);
  const {click,controls,writes} = await app();
  controls.allowLocal = (k,v)=>k!==UNDO || v===null || !!JSON.parse(v).pending;
  assert.match(await click(),/撤销记录未能更新/);
  assert.equal(writes.length,2);
  assert.deepEqual(await read(),old);
  assert.deepEqual(Object.fromEntries(data),initial);
});
test('incomplete rollback is protected across restarts and can be retried',async t=>{
  const {app,read,data,initial} = await fixture(t);
  const {click,controls,c,writes} = await app();
  controls.allowLocal = (k,v)=>k!==UNDO || v===null || !!JSON.parse(v).pending;
  controls.allowDisk = patch=>patch.theme!=='dark';
  assert.match(await click(),/重试回退/);
  assert.equal(c.poroStoreBusy(),true);
  assert.equal(JSON.parse(data.get(UNDO)).pending.config.theme,'dark');
  await click();
  assert.equal(writes.length,2);
  const again = await app();
  assert.equal(again.c.poroRestoreBusy(),true);
  assert.match(again.element('#poroSlotList').innerHTML,/重试回退/);
  again.c.storeSet('theme','do not overwrite');
  assert.equal(again.c.storeGet('theme'),'A');
  assert.match(await again.click('recover'),/回退成功/);
  assert.equal(again.c.poroStoreBusy(),false);
  assert.deepEqual(await read(),old);
  assert.deepEqual(Object.fromEntries(data),initial);
});
test('duplicate submits, premature unload and concurrent edits during write',async t=>{
  const {app,read} = await fixture(t);
  const {click,controls,c,writes,events} = await app();
  let start,done;
  const waiting = new Promise(resolve=>start=resolve);
  controls.allowDisk = ()=>new Promise(resolve=>{done=resolve;start();});
  const first = click();
  await waiting;
  assert.equal(c.poroStoreBusy(),true);
  assert.equal(c.poroSetUiDensity('normal'),false);
  await click();
  let prevented = false;
  events.beforeunload({preventDefault(){prevented=true;}});
  assert.ok(prevented);
  c.storeSet('theme','stale');
  c.storeSet('unrelated','keep');
  done(true);
  await first;
  assert.equal(writes.length,1);
  assert.equal(c.storeGet('theme'),'A');
  assert.equal(c.poroStoreBusy(),true);
  controls.allowDisk = ()=>true;
  await c.flushStoreSave();
  assert.equal((await read()).unrelated,'keep');
  assert.equal(c.poroStoreBusy(),false);
});
test('unsaved unrelated edits are retried independently and flushed before taking the snapshot',async t=>{
  const {app,read,data,initial} = await fixture(t);
  const {click,controls,c,pendingRetries} = await app();
  c.storeSet('theme','unsaved');
  controls.allowDisk = ()=>false;
  assert.match(await click(),/尚未保存/);
  assert.deepEqual(Object.fromEntries(data),initial);
  controls.allowDisk = ()=>true;
  await pendingRetries()[0].fn();
  assert.equal((await read()).theme,'unsaved');
  await click();
  await click('undo');
  assert.equal((await read()).theme,'unsaved');
});
test('cancel, invalid fields, and an unsaved density preview stop before snapshot',async t=>{
  const bad = [{version:2},{config:[]},{config:{theme:null}},{config:{autoBPHeroes:'{}'}},{prefs:{[DENSITY]:'bad'}},{prefs:{[ROWS]:'bad'}}];
  const {app,initial,data} = await fixture(t,[slot(),...bad.map((x,i)=>({...slot('bad'+i),...x}))]);
  const {click,controls,writes,c} = await app();
  controls.confirm=false;
  await click();
  controls.confirm=true;
  for (let i=0;i<bad.length;i++) assert.match(await click('restore','bad'+i),/无效/);
  controls.allowLocal = ()=>false;
  c.poroSetUiDensity('normal');
  assert.match(await click(),/密度尚未保存/);
  assert.deepEqual(Object.fromEntries(data),initial);
  assert.equal(writes.length,0);
});
test('slot import only adds a filtered entry, preserves data and never evicts at capacity',async t=>{
  const {app,initial,data} = await fixture(t,Array.from({length:9},(_,i)=>slot('s'+i)));
  const {element,writes} = await app();
  const input = element('#poroSlotFile');
  input.files = [{text:()=>JSON.stringify({...slot(),config:{...slot().config,blacklist:'[]'}})}];
  await input.events.change({target:input});
  const added = JSON.parse(data.get(LIST));
  assert.equal(added.length,10);
  assert.equal(added[0].config.blacklist,undefined);
  assert.deepEqual(added.slice(1),JSON.parse(initial[LIST]));
  await input.events.change({target:input});
  element('#poroSlotSaveBtn').events.click();
  assert.deepEqual(JSON.parse(data.get(LIST)),added);
  assert.equal(data.get(DENSITY),initial[DENSITY]);
  assert.equal(writes.length,0);
});
test('only slot settings support deletion, never portable data or arbitrary keys',async t=>{
  const {dir,read} = await fixture(t);
  const disk = createConfigStore(dir);
  await disk.load();
  for (const key of ['blacklist','encounters','playerMarks','gameLedger','hotkey_custom','any']) {
    await assert.rejects(disk.save({[key]:null}));
  }
  assert.throws(()=>portableStore({theme:null}));
  await disk.save({theme:null});
  assert.equal((await read()).theme,undefined);
});
