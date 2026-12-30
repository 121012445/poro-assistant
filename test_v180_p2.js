'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = __dirname;
const load = (file, extra = {}) => {
  const sandbox = {
    window: { addEventListener() {} }, localStorage: { _d: {}, getItem(k) { return this._d[k] || null; }, setItem(k, v) { this._d[k] = String(v); } },
    document: { addEventListener() {}, createElement() { return {}; }, getElementById() { return null; } },
    setInterval() {}, clearInterval() {}, Date, Math, JSON, Promise, Array, Number, String, Set, Map, console,
    ...extra
  };
  sandbox.window = sandbox.window || {};
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox);
  return sandbox;
};

// 1. 自动 BP 智能优先池 + 跳过禁/选
const s1 = load('renderer/js/autobp-smart.js');
const smart = s1.window.PoroAutoBPSmart;
const session = {
  bannedChampions: [{ championId: 10 }],
  myTeam: [{ championId: 20 }], theirTeam: [{ championId: 30 }],
  actions: [[{ championId: 40, completed: true }]]
};
assert.deepStrictEqual([...smart.unavailableOf(session)].sort((a, b) => a - b), [10, 20, 30, 40]);
s1.window.PoroBPAdvisor = {
  readSession: () => ({ enemy: [], myPosition: 'mid', myChampionId: 0, myIntentId: 0, ally: [] }),
  filterOpts: () => ({}),
  recommendFor: () => [{ id: 101 }, { id: 102 }, { id: 20 }],
  recommendBans: () => [{ id: 201 }]
};
smart.smartOrder('pick', { session, manual: [102, 103, 10] }).then(order => {
  assert.deepStrictEqual([...order], [101, 102, 103], '推荐优先 + 手动兜底 + 过滤不可用');
  return smart.smartOrder('ban', { session, manual: [201, 202] });
}).then(order => {
  assert.deepStrictEqual([...order], [201, 202]);
  // 2. BP 复盘落盘
  const s2 = load('renderer/js/bp-review.js');
  const rev = s2.window.PoroBPReview;
  rev.remember({ myTeam: [{ championId: 1, assignedPosition: 'MIDDLE' }], theirTeam: [{ championId: 2 }], bannedChampions: [{ championId: 3 }] });
  assert.equal(rev.capture('GameStart', 'ChampSelect')?.myTeam[0].id, 1);
  assert.equal(rev.read().length, 1);
  // 3. 浮窗调度与播报等级
  const s3 = load('renderer/js/overlay-scheduler.js');
  const sh = s3.window.PoroOverlayScheduler;
  assert.equal(sh.phaseSlot('ChampSelect'), 'champselect');
  assert.equal(sh.request('champselect').active, 'champselect');
  assert.equal(sh.request('inprogress').active, 'inprogress');
  assert.equal(sh.active(), 'inprogress');
  assert.equal(sh.setLevel('quiet'), 'quiet');
  assert.equal(sh.shouldSpeak('critical'), false);
  sh.setLevel('key');
  assert.equal(sh.shouldSpeak('key'), true);
  assert.equal(sh.shouldSpeak('creep10'), false);
  sh.setLevel('detail');
  assert.equal(sh.shouldSpeak('creep10'), true);
  assert.equal(sh.augmentConfidence({ candidates: [1] }).reliable, false);
  assert.equal(sh.augmentConfidence({ confidence: 0.9 }).reliable, true);
  // 4. 练习周循环
  const M = require(path.join(root, 'renderer/js/practice-model.js'));
  const W = require(path.join(root, 'renderer/js/practice-week.js'));
  const now = Date.now();
  const goal = { key: 'cs', target: 7, q: 420, lane: 'MIDDLE', base: 6.5, count: 5, at: now - 86400000, source: '0' };
  const state = { goal: null, off: false, history: [{
    goal, row: { gid: '999', time: now - 3600000, q: 420, lane: 'MIDDLE', dur: 1200, cs: 180, d: 3, cid: 1, reason: '' },
    result: { ok: true, gap: 0, actual: 9 }, compare: null
  }] };
  const list = [{ gid: '999', time: now - 3600000, q: 420, lane: 'MIDDLE', dur: 1200, cs: 180, d: 3, cid: 1, platformId: 'CN', participants: [{ puuid: 'me', cs: 180, d: 3, championId: 1 }] }];
  assert.deepStrictEqual(W.weekly(state, list, now), { done: 1, total: 1, rate: 100 });
  assert.equal(W.localReview(state, list).verdict, '达标');
  assert(W.html(state, list).includes('近 7 天达成率'));
  // 5. 接线与入口
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert(pkg.scripts.test.includes('node test_v180_p2.js'));
  const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
  for (const f of ['autobp-smart.js', 'bp-explain.js', 'bp-review.js', 'overlay-scheduler.js', 'practice-week.js']) {
    assert(html.includes('js/' + f), '缺少脚本 ' + f);
  }
  assert(fs.readFileSync(path.join(root, 'renderer/js/autobp.js'), 'utf8').includes('PoroAutoBPSmart.smartOrder'));
  console.log('v1.8.0 P2 三条主线闭环测试通过');
}).catch(e => { console.error(e); process.exit(1); });
