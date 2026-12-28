'use strict';
// Offline integration checks. No LCU, game, network or real user data.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {createConfigStore,portableStore,readText,atomicWrite} = require('../main/config-store');
const read = name => readFileSync(path.join(__dirname,'..',name),'utf8').replace(/\r\n/g,'\n');
const main = read('main/index.js');
function segment(start, end) {
  const a = main.indexOf(start), b = main.indexOf(end,a+1);
  assert.ok(a >= 0 && b > a,start);
  return main.slice(a,b);
}
const rows = n => JSON.stringify({__v:5,map:Object.fromEntries(Array.from({length:n},(_,i)=>
  ['demo-'+i,{name:'训练样本'+i, count:1, seenGames:['g:'+i], note:'模拟数据'.repeat(15)}]))});
const history = rows(5076), foreign = rows(2551);
const sample = {theme:'dark',encounters:history,'encounters@JP1:demo':foreign,hotkey_f6:'F6',lpHistory:'[]',gameLedger:'[]'};
const noop = ()=>{};
const tick = () => new Promise(resolve=>setImmediate(resolve));
async function fixture(t,initial) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'poro-stability-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file = path.join(dir,'poro-config.json'), bak = file+'.bak';
  const json = async (p=file)=>JSON.parse(await fs.readFile(p,'utf8'));
  if (initial) await fs.writeFile(file, JSON.stringify(initial));
  const side = async (p=file)=>path.join(dir,'poro-encounters-'+(await json(p)).__poroEncountersV1+'.json');
  return {dir,file,bak,side,json,store:createConfigStore(dir)};
}

test('legacy migration preserves 5,076 + 2,551 records, rotated backups are independent',async t=>{
  const {store,dir,file,bak,json,side}=await fixture(t,sample);
  const found=await store.load();
  assert.equal(found.migrate,true);
  await store.save({});
  assert.deepEqual(await json(bak),sample);
  const one = await side();
  const stamp = (await fs.stat(one)).mtimeMs;
  assert.equal((await json()).encounters,undefined);
  assert.ok((await fs.stat(file)).size < 1024);
  await store.save({theme:'light'});
  const two = await side(bak);
  assert.notEqual(one,two);
  await store.save({hotkey_f6:'F2'});
  assert.equal(await side(),one);
  assert.equal(await side(bak),two);
  assert.equal((await fs.stat(one)).mtimeMs,stamp);
  const next = await createConfigStore(dir).load();
  assert.deepEqual(next.store,{...sample,theme:'light',hotkey_f6:'F2'});
  await fs.writeFile(one,Buffer.alloc(22));
  await assert.rejects(store.save({theme:'other'}));
  const restored=await store.load();
  assert.equal(restored.status,'recovered');
  assert.deepEqual(restored.store,{...sample,theme:'light'});
  await store.save({theme:'fixed'});
  assert.equal((await createConfigStore(dir).load()).store.encounters,history);
});
test('full-size history import, account keys and device exclusions are symmetric',()=>{
  const portable=portableStore({...sample,unknown:'ignore',aiApiKey:'local',lastUpdateCheck:'0'});
  assert.deepEqual(portable.store,sample);
  assert.equal(portable.encounters,7627);
  assert.equal(portable.skipped,3);
  assert.deepEqual(portableStore(JSON.parse(JSON.stringify(portable.store))).store,sample);
  for(const encounters of ['null','[]','{"map":[]}','{"map":{"bad":1}}','{"map":{"test":{"seenGames":{}}}}'])
    assert.throws(()=>portableStore({encounters}));
  assert.throws(()=>portableStore({theme:'a'.repeat(5*1024*1024+1)}));
  assert.throws(()=>portableStore({aiApiKey:'no transferable data'}));
});
test('writes are serialized, unchanged values are not rotated, history stays bounded',async t=>{
  const {store,dir,bak,file}=await fixture(t);
  assert.equal((await store.load()).status,'new');
  await Promise.all([store.save({theme:'a'}),store.save({hotkey_f6:'F7'}),store.save({theme:'b'})]);
  assert.deepEqual((await store.load()).store,{theme:'b',hotkey_f6:'F7'});
  const previous=await fs.readFile(bak);
  await store.save({theme:'b'});
  assert.deepEqual(await fs.readFile(bak),previous);
  for(let i=1;i<=5;i++){
    await store.save({encounters:rows(i)});
    await store.save({theme:String(i)});
    assert.equal((await fs.readdir(dir)).filter(x=>x.startsWith('poro-encounters')).length,2);
  }
  assert.ok((await fs.stat(file)).size>0);
});
test('bad or oversize files freeze, cannot be mistaken for a first install',async t=>{
  const {store,file,bak}=await fixture(t);
  await fs.writeFile(file,'');
  await fs.writeFile(bak,'\0\0');
  assert.equal((await store.load()).status,'frozen');
  await assert.rejects(store.save({theme:'x'}));
  assert.equal((await fs.stat(file)).size,0);
  await fs.truncate(file,40*1024*1024+1);
  await fs.writeFile(bak,'{"theme":"backup"}');
  const result = await store.load();
  assert.equal(result.status,'frozen');
  assert.equal(result.store.theme,'backup');
  await assert.rejects(store.save({theme:'x'}));
  assert.equal((await fs.stat(file)).size,40*1024*1024+1);
});
test('recovery preserves original bytes and detects later external changes',async t=>{
  const {store,dir,file,bak}=await fixture(t);
  await store.load();
  const bad=Buffer.from([0,0xff,0,0]);
  await fs.writeFile(file,bad);
  await assert.rejects(store.save({theme:'x'}));
  await fs.writeFile(bak,'{"theme":"prior"}');
  assert.equal((await store.load()).status,'recovered');
  const preserved=(await fs.readdir(dir)).find(x=>x.includes('.corrupt-'));
  assert.deepEqual(await fs.readFile(path.join(dir,preserved)),bad);
  await fs.writeFile(file,'{"theme":"other"}');
  await assert.rejects(store.save({theme:'should not replace'}));
  assert.equal((await store.load()).store.theme,'other');
  await fs.writeFile(file,'{"theme":"newest"}');
  await assert.rejects(store.save({theme:'should not replace'}));
  assert.equal((await store.load()).store.theme,'newest');
});
test('failed last rename leaves previous data readable, no partial history or tmp file',async t=>{
  const {store,dir,file,bak,json} = await fixture(t,{theme:'original',encounters:rows(1)});
  await store.load();
  const rename=fs.rename;
  const patched=t.mock.method(fs,'rename',async (src,dst)=>{
    if (dst===file) throw Object.assign(new Error('disk full'),{code:'ENOSPC'});
    return rename(src,dst);
  });
  await assert.rejects(store.save({encounters:rows(2)}),/disk full/);
  patched.mock.restore();
  assert.deepEqual(await json(),await json(bak));
  assert.deepEqual((await fs.readdir(dir)).sort(),['poro-config.json','poro-config.json.bak']);
  await store.save({encounters:rows(3)});
  assert.equal((await store.load()).store.encounters,rows(3));
});
test('invalid settings and truncated backups are rejected without changing disk',async t=>{
  const {store,file}=await fixture(t,{theme:'x'});
  await store.load();
  await assert.rejects(store.save({constructor:'no'}));
  await assert.rejects(store.save({__poroEncountersV1:'not a record'}));
  await assert.rejects(store.save({theme:false}));
  await assert.rejects(atomicWrite(file,'a'.repeat(1000),999));
  await assert.rejects(readText(file,1));
  assert.equal((await store.load()).store.theme,'x');
});
test('real IPC import and export handlers, both versions, cancellation and invalid data',async t=>{
  const {dir}=await fixture(t);
  const saved=path.join(dir,'export.json');
  const handlers={}, e={sender:{id:1}};
  let cancel=false;
  const ctx={ipcMain:{handle:(name,fn)=>handlers[name]=fn,on:noop},Buffer,path,
    USER_DATA:path.join(dir,'data'),mainWindow:{webContents:{id:1},isDestroyed:()=>false},
    logErr:noop,require:()=>require('../main/config-store'),
    dialog:{showOpenDialog:async()=>({filePaths:[saved],canceled:cancel}),showSaveDialog:async()=>({filePath:saved,canceled:cancel})}};
  vm.runInNewContext(segment('const { createConfigStore','const ALLOWED_USER_DATA_FILES')+
    segment("ipcMain.handle('backup:export'","ipcMain.handle('app:userData'"),ctx);
  const out=await handlers['backup:export'](e,{kind:'poro-backup',store:{...sample,aiApiKey:'no'}});
  assert.equal(out.ok,true,out.__error);
  assert.equal(out.skipped,1);
  const obj=JSON.parse(await fs.readFile(saved,'utf8'));
  assert.equal(obj.version,2);
  assert.deepEqual(obj.store,sample);
  for (const version of [2,1]) {
    await fs.writeFile(saved,JSON.stringify({...obj,version}));
    const input=await handlers['backup:import'](e);
    assert.equal(input.encounters,7627);
    assert.deepEqual(input.payload.store,sample);
    await handlers['config:load'](e);
    assert.equal(await handlers['config:save'](e,input.payload.store),true);
    assert.deepEqual((await handlers['config:load'](e)).store,sample);
  }
  await fs.writeFile(saved,'{"kind":"poro-backup","version":99,"store":{}}');
  assert.ok((await handlers['backup:import'](e)).__error);
  cancel=true;
  assert.ok((await handlers['backup:import'](e)).canceled);
  assert.equal(await handlers['config:save']({sender:{id:2}},{theme:'no'}),false);
});
function ui(api={},elements={}) {
  const events={},notices=[],timers=new Map();
  let tid=0;
  const c={lolAPI:api,location:{reload:()=>events.reloaded=true},addEventListener:(k,fn)=>events[k]=fn,
    document:{getElementById:id=>elements[id]||null,querySelector:()=>null},confirm:()=>true,
    localStorage:{getItem:()=>null},setTimeout:(fn,ms)=>{timers.set(++tid,{fn,ms});return tid;},
    clearTimeout:k=>timers.delete(k),clearInterval:noop,showToast:(...args)=>notices.push(args),
    logDebug:noop,console:{error:(...args)=>{throw args.at(-1)}},escapeHtml:String};
  c.window=c;
  vm.createContext(c);
  const run=code=>vm.runInContext(code,c);
  const load=(...names)=>{for(const f of names) vm.runInContext(read('renderer/js/'+f+'.js'),c,{filename:f+'.js'});};
  return {c,run,load,events,notices,timers};
}
test('write failure is visible and retries, clean unload does not double-save',async()=>{
  const calls=[],btn={hidden:true};
  const {run,load,c,events,notices,timers}=ui({
    saveConfigPatch:async v=>{calls.push({...v});return calls.length>1},
    flushOnUnload:()=>assert.fail('already clean')
  },{configSaveRetry:btn});
  load('persist');
  c.storeSet('uiTheme','dark');
  const first=[...timers.values()][0];
  assert.equal(first.ms,400);
  assert.equal(await first.fn(),false);
  assert.match(notices[0][0],/保存失败/);
  assert.equal(btn.hidden,false);
  assert.equal([...timers.values()].at(-1).ms,2000);
  await c.retryStoreSave();
  assert.equal(run('_storePending.size'),0);
  assert.equal(btn.hidden,true);
  events.beforeunload({});
  assert.deepEqual(calls,[{uiTheme:'dark'},{uiTheme:'dark'}]);
});
test('edits made while a write is in flight are flushed in order and on close',async()=>{
  const calls=[];
  let release,tail;
  const {c,load,events}=ui({saveConfigPatch:patch=>{
    calls.push({...patch});return calls.length===1?new Promise(resolve=>release=resolve):true;
  },flushOnUnload:v=>{tail={...v};return true}});
  load('persist');
  c.storeSet('theme','1');
  const save=c.flushStoreSave();
  c.storeSet('theme','2');
  release(true);
  assert.equal(await save,true);
  assert.deepEqual(calls,[{theme:'1'},{theme:'2'}]);
  c.storeSet('theme','3');
  events.beforeunload({});
  assert.deepEqual(tail,{theme:'3'});
});
test('canceled or unsuccessful import is never retried as an ordinary setting',async()=>{
  let ok=false,calls=0;
  const {c,load,events,timers}=ui({loadConfig:async()=>({status:'ok',store:{theme:'old'}}),
    importBackup:async()=>({ok:true,count:1,skipped:0,payload:{store:{theme:'new'}}}),
    saveConfigPatch:async()=>{calls++;return ok}});
  load('persist');
  await c.loadStore();
  c.confirm=()=>false;
  await c.importPoroBackup();
  assert.equal(calls,0);
  c.confirm=()=>true;
  await c.importPoroBackup();
  assert.equal(c.storeGet('theme'),'old');
  assert.equal(timers.size,0);
  assert.equal(events.reloaded,undefined);
  ok=true;
  await c.importPoroBackup();
  assert.equal(c.storeGet('theme'),'new');
  assert.ok(events.reloaded);
});
test('failed load disables background writes and import',async()=>{
  let calls=0;
  const {c,load,timers}=ui({loadConfig:async()=>{throw Error('read')},saveConfigPatch:()=>calls++,importBackup:()=>calls++});
  load('persist'); await c.loadStore();
  c.storeSet('theme','change');
  assert.equal(await c.flushStoreSave(),false);
  await c.importPoroBackup();
  assert.equal(calls,0);
  assert.equal(timers.size,0);
});

test('actual offline metadata sorts and filters when a description has no companion name',()=>{
  const list={scrollTop:0};
  const {run,load,c}=ui({}, {hexList:list,hexSearch:{value:'珠光'}});
  c.ensureChampMap=noop;c.champNumMap={};
  run(read('renderer/assets/augment-desc-zh.js'));
  run(read('renderer/assets/augments-meta.js'));
  c.PORO_AUG_DESC[999999]='仅描述';
  load('hex');
  assert.ok(c.hexAugList(1).every(row=>typeof row.name==='string' && row.name));
  c.setHexManualChampion(1);
  assert.match(list.innerHTML,/珠光护手/);
  assert.match(list.innerHTML,/assets\/aug\/\d+\.png/);
  assert.doesNotMatch(list.innerHTML,/未知 #/);
});
function game() {
  const counts={bench:0,bp:0,aug:0,home:0,query:0,lists:0,live:0,phase:0};
  let html='',listener,ws;
  const search={value:'alpha'};
  const list={scrollTop:84,childElementCount:1,
    get innerHTML(){return html},set innerHTML(v){html=v;this.scrollTop=0;counts.lists++},
    querySelector:()=>html.includes('hex-row')};
  const api={overlayUpdate:async()=>{counts.bench++;return true},
    bpOverlayUpdate:async()=>{counts.bp++;return true},augmentOverlayUpdate:async()=>{counts.aug++;return true},
    reportPhase:()=>counts.phase++,onWsState:fn=>ws=fn,onLcuEvent:fn=>listener=fn,
    getHexChampionAugments:async()=>{counts.query++;return {augments:{}}},
    lcuRequest:async()=>null,lcuStatus:async()=>({connected:true,wsConnected:true})};
  const env=ui(api,{hexList:list,hexSearch:search}),{c,run,load}=env;
  Object.assign(c,{livePlayersCache:{},liveRenderToken:0,gsAppliedPhase:null,livePremadeSticky:{},setLiveHeadPanel:noop,
    switchPage:noop,updateLivePage:()=>counts.live++,resetChampSelectSideAnnouncement:noop,
    homeStatsLoaded:true,homeStatsLoading:false,profileOverride:null,autoAcceptOn:false,complianceOn:false,
    ensureChampMap:noop,champNumMap:{},lcuConnected:true,refreshViewedProfile:noop});
  c.document.querySelector=k=>k==='.page.active'?{id:'page-hex'}:null;
  load('lcu-events','hex','bench','bp-advisor');
  c.refreshAfterGameEnd=()=>counts.home++;
  c.hexAugList=()=>[{name:'alpha',rarity:'a',icon:''},{name:'beta',rarity:'b',icon:''}];
  c.wireLcuEvents();
  return {...env,counts,api,list,search,emit:(uri,data,eventType='Update')=>listener({uri,data,eventType}),ws:v=>ws({connected:v})};
}
test('100 settlement notifications yield one initial hide per overlay, one home refresh',()=>{
  const {c,counts}=game();
  for(let i=0;i<100;i++)c.handleGameflowPhase('EndOfGame');
  assert.deepEqual(counts,{bench:1,bp:1,aug:1,home:1,query:0,lists:0,live:0,phase:1});
});
test('manual search and scroll survive 10 identical reports and delayed stats',async()=>{
  const {c,api,list,search,counts}=game();
  c.handleGameflowPhase('EndOfGame');
  let release;
  api.getHexChampionAugments=()=>{counts.query++;return new Promise(resolve=>release=resolve)};
  c.setHexManualChampion(1);
  assert.ok(list.innerHTML.includes('alpha')&&!list.innerHTML.includes('beta'));
  const before={...counts};
  for(let i=0;i<10;i++)c.handleGameflowPhase('EndOfGame');
  assert.deepEqual(counts,before);
  search.value='beta';c.filterHexList();
  list.scrollTop=32;
  release({augments:{}});await tick();
  assert.equal(list.scrollTop,32);
  assert.ok(!list.innerHTML.includes('alpha')&&list.innerHTML.includes('beta'));
  search.value='absent';c.filterHexList();assert.match(list.innerHTML,/没有匹配/);
  search.value='';c.filterHexList();assert.equal((list.innerHTML.match(/class="hex-row"/g)||[]).length,2);
});
test('active game updates continue, reconnect and the next session do not lose context',async()=>{
  const {c,counts,run}=game();
  for(const p of ['ChampSelect','GameStart','InProgress','InProgress','Reconnect','InProgress']) c.handleGameflowPhase(p);
  assert.equal(counts.live,5);
  c.handleGameflowPhase('EndOfGame');
  const first={...counts};
  c.handleGameflowPhase(null);
  c.handleGameflowPhase('EndOfGame');
  assert.deepEqual(counts,first);
  assert.equal(run('_augmentScanTimer'),null);
  c.handleGameflowPhase('ChampSelect');
  assert.equal(counts.live,6);
  assert.equal(c._gameflowPhase,'ChampSelect');
  await tick();
});
test('custom selections in Lobby are retained until a real session Delete',()=>{
  const {c,run,emit}=game();
  run('_benchLastSession={myTeam:[]}');
  for(let i=0;i<5;i++)c.handleGameflowPhase('Lobby');
  assert.ok(run('_benchLastSession'));
  emit('/lol-champ-select/v1/session',null,'Delete');
  assert.equal(run('_benchLastSession'),null);
});
test('stale champion pools are ignored even when the next request has started',async()=>{
  const {c,run,api}=game();
  let release;
  api.lcuRequest=()=>new Promise(resolve=>release=resolve);
  const old=c.benchFetchLists(true), finish=release;
  c._benchAlertReset();
  const fresh=c.benchFetchLists(true);
  finish([111]);await old;
  assert.equal(run('_benchListsInFlight'),true);
  assert.equal(run('_benchSubsetIds.length'),0);
  release([222]);await tick();release([222]);await fresh;
  assert.equal(run('_benchListsInFlight'),false);
  assert.equal(run('_benchSubsetIds.includes(222)'),true);
});
test('a pending BP response cannot revive a cleared overlay',async()=>{
  const {c,counts}=game();
  const session={localPlayerCellId:1,myTeam:[{cellId:1,championId:1}],theirTeam:[],timer:{phase:'BAN_PICK'}};
  const pending=c.PoroBPAdvisor.refresh(session,true);
  c.PoroBPAdvisor.clear();
  const hides=counts.bp;
  await pending;
  assert.equal(counts.bp,hides);
});
test('poll after renderer reload restores 12s, falls to 4s on disconnect, then recovers',async()=>{
  const {c,api,ws,timers}=game();
  const interval=async()=>{await c.pollLoop();return [...timers.values()].at(-1).ms};
  assert.equal(await interval(),12000);
  api.lcuStatus=async()=>{ws(false);return {connected:true,wsConnected:true}};
  assert.equal(await interval(),4000);
  api.lcuStatus=async()=>({connected:true,wsConnected:true});
  assert.equal(await interval(),12000);
  api.lcuStatus=async()=>({connected:false,wsConnected:false});
  assert.equal(await interval(),1500);
});
test('a stale fallback cannot undo a newer phase event',async()=>{
  const {api,c,emit}=game();
  api.lcuRequest=async()=>{emit('/lol-gameflow/v1/gameflow-phase','EndOfGame');return 'ChampSelect'};
  await c.pollLoop();
  assert.equal(c._gameflowPhase,'EndOfGame');
});
test('BP dismissal resets after 2.5s away and cancels on transient loss',()=>{
  const {c,timers,run}=ui();
  c.Date={now:()=>10000};
  run(segment('let bpOverlayDismissed = false;', 'const BP_OVERLAY_BOUNDS_FILE'));
  run('bpOverlayDismissed=true;bpOverlayAwaySince=10000;syncDismissTimer()');
  assert.equal([...timers.values()][0].ms,2500);
  run('bpOverlayAwaySince=0; syncDismissTimer()');
  assert.equal(timers.size,0);
  assert.equal(run('bpOverlayDismissed'),true);
  run('bpOverlayAwaySince=10000; syncDismissTimer()');
  [...timers.values()][0].fn();
  assert.equal(run('bpOverlayDismissed'),false);
});
test('no timed main-page reload, only hidden idle secondary windows are reclaimed',()=>{
  const {c,run}=ui();
  let fired,reloads=0,disposed=0,logs=0,time=1000;
  const win=(visible,loading=false)=>({isDestroyed:()=>false,isVisible:()=>visible,
    webContents:{isLoading:()=>loading},destroy(){disposed++}});
  Object.assign(c,{lastReportedPhase:'Lobby',setInterval:fn=>{fired=fn;return {}},Date:{now:()=>time},
    overlayWindow:win(false),bpOverlayWindow:win(true),gameLiveWindow:win(false,true),
    augmentOverlayWindow:null,gameTranslateWindow:null,shareCardWin:null,
    mainWindow:{isDestroyed:()=>false,webContents:{reload:()=>reloads++,getOSProcessId:()=>2}},
    app:{getAppMetrics:()=>[{pid:2,memory:{workingSetSize:600*1024}}]},logErr:msg=>{assert.match(msg,/sustained/);logs++}});
  run(segment('const idleWindows = new WeakMap()', 'function handlePhaseChange(phase)'));
  c.startMemoryGuard(); fired();
  for(const p of ['Matchmaking','ReadyCheck','ChampSelect','GameStart','InProgress','Reconnect','WaitingForStats']){
    c.lastReportedPhase=p;time+=90*60000;fired();
  }
  assert.equal(disposed,0);
  c.lastReportedPhase='EndOfGame';fired();time+=599999;fired();assert.equal(disposed,0);
  time++;fired();assert.equal(disposed,1);
  assert.equal(reloads,0);
  assert.equal(logs,1);
});

// Exercise the real F9/F11 handlers without an Electron window or keyboard access.
function battleHud() {
  const {EventEmitter}=require('node:events');
  const polls=[], running=new Set(), logs=[];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options=options;
      this.webContents=Object.assign(new EventEmitter(),{
        setWindowOpenHandler:noop,
        send:(topic,value)=>{if(topic==='game-live:cd-interactive')this.armed=value}
      });
    }
    setIgnoreMouseEvents(value){this.passThrough=value}
    setAlwaysOnTop(){} setVisibleOnAllWorkspaces(){} moveTop(){} loadFile(){}
    show(){this.visible=true}
    hide(){this.visible=false}
    isVisible(){return this.visible}
    isDestroyed(){return !!this.destroyed}
    destroy(){this.destroyed=true;this.emit('closed')}
  }
  const c={BrowserWindow,path,__dirname,app:{isPackaged:true},rendererCompatActive:false,
    hotkeyPhase:'InProgress',gameLiveWindow:null,gameLiveVisible:false,hudLayout:{compact:true},
    gameLiveMetrics:()=>({bounds:{}}),applyHudBounds:noop,trackIdleWindow:noop,
    pushGameLiveData:noop,pushGameLiveBoard:noop,logErr:msg=>logs.push(msg),
    hotkeyPollerFactory:{createNativePoller(press,logger,options){
      const poll={options,press:()=>press('escape'),
        start(){running.add(poll);return true},stop(){return running.delete(poll)}};
      polls.push(poll);
      return poll;
    }}};
  vm.runInNewContext(segment('let gameLiveCd = { rows: [] };','function boundedCount(')+
    '\nthis.isArmed=()=>gameLiveCdInteractive;',c);
  const check=active=>{
    assert.equal(c.isArmed(),active);
    assert.equal(running.size,active?1:0);
    if(c.gameLiveWindow){
      assert.equal(c.gameLiveWindow.passThrough,!active);
      assert.equal(c.gameLiveWindow.armed,active);
    }
  };
  return {c,polls,check,logs};
}
test('HUD listens only for Escape while interactive and ignores stale callbacks',()=>{
  const {c,polls,check,logs}=battleHud();
  c.toggleGameLiveWindow();
  assert.equal(c.gameLiveWindow.options.focusable,false);
  check(false);
  c.toggleGameLiveCdInteractive();
  c.setGameLiveCdInteractive(true);
  c.gameLiveWindow.webContents.emit('did-finish-load');
  check(true);
  assert.equal(polls.length,1);
  assert.deepEqual({...polls[0].options.keys},{escape:0x1b});
  assert.equal(polls[0].options.detectShortPress,true);
  polls[0].press();
  check(false);
  assert.equal(c.gameLiveWindow.isVisible(),true);
  c.setGameLiveCdInteractive(false);
  c.toggleGameLiveCdInteractive();
  polls[0].press();
  check(true);
  polls[1].press();
  check(false);
  assert.deepEqual(logs,[]);
});
test('HUD stops listening on hide, phase exit and close, and reopens cleanly',()=>{
  const {c,polls,check,logs}=battleHud();
  c.toggleGameLiveCdInteractive();
  check(true);
  c.toggleGameLiveWindow();
  c.setGameLiveCdInteractive(true);
  check(false);
  assert.equal(c.gameLiveWindow.isVisible(),false);
  c.toggleGameLiveCdInteractive();
  check(true);
  c.hotkeyPhase='EndOfGame';
  c.hideGameLiveWindow();
  check(false);
  c.toggleGameLiveWindow();
  c.setGameLiveCdInteractive(true);
  check(false);
  assert.equal(polls.length,2);
  c.hotkeyPhase='InProgress';
  c.toggleGameLiveCdInteractive();
  check(true);
  const old=c.gameLiveWindow;
  old.destroy();
  assert.equal(c.gameLiveWindow,null);
  assert.equal(c.gameLiveVisible,false);
  check(false);
  c.toggleGameLiveCdInteractive();
  assert.notEqual(c.gameLiveWindow,old);
  polls[2].press();
  check(true);
  c.setGameLiveCdInteractive(false);
  check(false);
  assert.deepEqual(logs,[]);
});
test('HUD Escape restores mouse pass-through even if compact resizing fails',()=>{
  const {c,polls,check,logs}=battleHud();
  c.toggleGameLiveCdInteractive();
  check(true);
  c.applyHudBounds=()=>{throw Error('simulated resize failure')};
  polls[0].press();
  check(false);
  assert.match(logs.join('\n'),/simulated resize failure/);
});

test('Escape taps between samples count only after activation, not for regular bindings',()=>{
  const {createPoller}=require('../main/hotkey-poller');
  let key=1;
  const hits=[];
  const options={keys:{escape:0x1b},detectShortPress:true,debounceMs:0,
    setIntervalFn:()=>1,clearIntervalFn:noop};
  const readKey=vk=>{assert.equal(vk,0x1b);const value=key;key&=0x8000;return value};
  const poll=createPoller(readKey,action=>hits.push(action),options);
  poll.start();
  poll.tick();
  assert.deepEqual(hits,[]);
  key=1;poll.tick();poll.tick();
  assert.deepEqual(hits,['escape']);
  poll.stop();
  key=0x8001;poll.start();poll.tick();
  assert.equal(hits.length,1);
  key=0;poll.tick();key=0x8000;poll.tick();poll.tick();
  assert.deepEqual(hits,['escape','escape']);
  poll.stop();
  key=1;
  createPoller(readKey,()=>hits.push('unexpected'),{keys:options.keys}).tick();
  assert.equal(hits.length,2);
});


