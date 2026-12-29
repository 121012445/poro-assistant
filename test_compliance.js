'use strict';
// 使用真正的全局词法绑定、虚拟控件与内存存储，绝不调用客户端。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const controls = {};
const store = { spellLockOn: '1', spellLockIds: '[4,14]', compliance: '1' };
const prompts = [], notices = [], writes = [], modes = [];
let allow = false;
const get = id => {
  if (['automationModeMatrix', 'spellLockBox', 'toolsPresets'].includes(id)) return null;
  return controls[id] ||= { id, checked: false, disabled: false, style: {}, dataset: {},
    textContent: '', classList: { toggle() {} }, dispatchEvent() {
      if (id === 'complianceToggle') ctx.toggleCompliance(this.checked);
      if (id === 'autoAcceptToggle') ctx.autoAcceptOn = this.checked;
      if (id === 'autoRuneToggle') ctx.autoRuneEnabled = this.checked;
    } };
};
const ctx = vm.createContext({
  document: { getElementById: get }, addEventListener() {}, Event: class {},
  autoAcceptOn: false, autoRuneEnabled: false, gtAutoMine: true,
  gtQueue: [], gtEchoQueue: [], _autoReturn: { enabled: false, autoQueue: false },
  storeGet: key => store[key], storeSet: (key, value) => { store[key] = value; },
  confirm: msg => { prompts.push(msg); return allow; }, toolMsg: msg => notices.push(msg),
  lolAPI: { setClientReadOnly: value => modes.push(value), lcuRequest: async method => {
    if (method !== 'GET') writes.push(method);
    return null;
  } }
});
ctx.window = ctx;
for (const file of ['compliance','automation-matrix','spell-lock','tools-presets','home-status','tools-overview']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'renderer/js',file+'.js'),'utf8'), ctx, { filename:file });
}
function assertSummary(count, active, paused, blocked) {
  ctx.refreshStatusCenter();
  ctx.refreshToolsOverview();
  const state = ctx.getAutomationSummary();
  assert.deepEqual([state.count,state.active.length,state.paused.length,state.blocked.length],
    [count,active,paused,blocked]);
  assert.equal(get('homeStatusAutomation').textContent, state.text);
  assert.equal(get('toolsOverviewSummary').textContent, (state.readOnly ? '纯净只读 · ' : '') + state.text);
  assert.doesNotMatch(state.text, /运行|成功/);
}
(async () => {
  vm.runInContext("complianceOn = storeGet('compliance') === '1'; applyComplianceState()",ctx);
  const spells = ctx.PoroSpellLock;
  for (const id of ['spellLockToggle','spellLock1','spellLock2','spellLockSave']) assert.equal(get(id).disabled,true);
  assert.equal(modes.at(-1), true);
  assert.equal(spells.enabled(),false);
  assert.equal(spells.set(true,11,4).ok,false);
  assert.equal(store.spellLockIds,'[4,14]');
  await spells.run();
  assertSummary(1,0,0,1);
  const old = ctx.clientActionGuard();
  const before = JSON.stringify([controls,store,modes]);
  assert.equal(ctx.PoroToolPresets.applyPreset('ranked'), false);
  assert.equal(JSON.stringify([controls,store,modes]), before);
  assert.match(prompts[0], /技能锁定/);
  assert.match(prompts[0], /自动接受/);
  allow = true;
  ctx.toggleCompliance(false);
  assert.equal(old(),false);
  assert.equal(spells.enabled(),true);
  assertSummary(1,1,0,0);
  let resolve;
  const pending = spells.enforceOnce(() => new Promise(done => { resolve = done; }), body => writes.push(body));
  ctx.gtQueue.push({mine:true},{mine:false});
  ctx.gtEchoQueue.push({});
  ctx.toggleCompliance(true);
  ctx.toggleCompliance(false);
  resolve({spell1Id:11,spell2Id:4});
  assert.equal((await pending).reason,'cancelled');
  assert.deepEqual(writes,[]);
  assert.equal(ctx.gtEchoQueue.length,0);
  assert.equal(ctx.gtQueue.length,1);
  assert.equal(ctx.gtQueue[0].mine,false);
  spells.set(false);
  spells.restoreUi();
  for (const id of ['benchAlertToggle','friendNotifyToggle','gameTranslateToggle','gsLockToggle','autoAcceptToggle']) {
    get(id).checked = true;
    assertSummary(1,1,0,0);
    assert.equal(ctx.getAutomationSummary().active[0].id,id);
    get(id).checked = false;
  }
  store.automationModeMatrix = JSON.stringify({ autoRuneToggle: { aram:false } });
  ctx.reloadAutomationModeMatrix();
  ctx.updateAutomationModeContext(450,'ARAM');
  ctx._autoReturn.enabled = ctx._autoReturn.autoQueue = true;
  ctx.toggleCompliance(true);
  assert.equal(ctx.PoroToolPresets.applyPreset('ranked'), true);
  assert.match(notices.at(-1), /已开启 .*自动接受/);
  assert.match(notices.at(-1), /自动排队/);
  assert.match(notices.at(-1), /跳过或暂停 .*符文与出装/);
  assert.doesNotMatch(notices.at(-1), /自动发送译文/);
  assertSummary(5,4,1,0);
  assert.equal(modes.at(-1),false);
  assert.deepEqual(writes,[]);
  console.log('只读启动、技能偏好、跨切换取消、预设确认、翻译队列与双面板计数通过');
})().catch(e => { console.error(e); process.exitCode = 1; });
