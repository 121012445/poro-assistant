'use strict';
// 仅用合成数据。复用实际前端脚本和最小 DOM，测概览、详情及选人模型。
const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const script = name => fs.readFileSync('renderer/js/' + name + '.js', 'utf8');
const nodes = {};
const node = id => nodes[id] ||= {
  dataset: {}, innerHTML: '', classList: { add() {} }, setAttribute() {}, contains: () => false,
  querySelector: node, querySelectorAll: () => [], insertBefore() {}
};
let seq = 0;
const document = {
  readyState: 'loading', body: node('body'), addEventListener() {},
  getElementById: node, createElement: () => node(++seq), querySelectorAll: () => []
};
const c = vm.createContext({
  console, document, requestAnimationFrame: fn => fn(), escapeHtml: String, placeholder: () => '', champNumMap: {}, allChampions: {},
  nameCache: {}, inlineArg: JSON.stringify, encounterDetailHtml: () => '', limitMapSize() {},
  normalizeGame: x => x, normalizeChampId: Number, modeName: () => 'test',
  isExcludedGame: () => false, extractBehavior: () => null, summarizeFlashPreference: () => null,
  isTencentPlatform: () => true, lolAPI: {}, _poroLiveModeContext: { queueId: 420 }
});
c.window = c;
const load = name => vm.runInContext(script(name), c, { filename: name + '.js' });
load('live');
load('glacier-live');
const game = (queueId, win) => ({ queueId, win, k: 2, d: 1, a: 1, champId: 1 });
const player = { puuid: 'self', name: 'A', championId: 1, team: 100, position: 'MID', recentSettled: true,
  recent: [game(420, false), game(420, 'Fail'), ...Array.from({length: 8}, () => game(450, 'Win')),
    game(420, undefined), { ...game(420, true), winKnown: false }] };
const m = c.liveQueueMetrics(player);
assert.equal(m.summary, '单双排 · 0 胜 2 负 · 样本少');
assert.equal(m.overall, '全部模式 10 场 · 胜率 80%');
assert.equal(m.kda, '3.0');
assert.equal(m.tone, '');
assert.doesNotMatch(c.liveKdaHtml('5.0', 4), /is-good|is-poor/);
assert.doesNotMatch(c.liveKdaHtml('1.0', 2), /is-good|is-poor/);
assert.match(c.liveKdaHtml('5.0', 5), /is-good/);
assert.equal(c.liveQueueMetrics({ recent: [game(420, ' Win '),
  { ...game(420, false), compareMissing: ['win'] }, { ...game(420, false), remake: true }] }).wr, 100);
assert.equal(c.liveQueueView(player).recent.length, 2);
assert.equal(player.recent.length, 12);
c._poroLivePlayerMap = new Map([['self', player]]);
c.PoroGlacierLive.render([player], 'self', false);
const score = node('[data-gl-player="0"]').innerHTML;
assert.match(score, /0胜2负/);
assert.match(score, /样本少/);
assert.doesNotMatch(score, /80%|class="poor"|class="good"/);
assert.match(node('.glv-compare').innerHTML, /全部模式 10 场 · 胜率 80%/);
c.openLivePlayerDrawer(null, 'self');
const details = () => node('livePlayerDrawerBody').innerHTML;
assert.match(details(), /单双排 · 0 胜 2 负 · 样本少/);
assert.equal((details().match(/class="ri-card /g) || []).length, 2);
c.setLiveDrawerFilter('queue', 'all');
assert.equal((details().match(/class="ri-card /g) || []).length, 10);
c._poroLiveModeContext.queueId = 440;
assert.equal(c.liveQueueMetrics(player).empty, '本队列无样本');
assert.equal(c.liveQueueMetrics({}).empty, '加载中');
assert.equal(c.liveQueueMetrics({ recentSettled: true }).empty, '暂无战绩');
assert.equal(c.liveQueueMetrics({ recentFailed: true }).empty, '查询失败');
assert.equal(c.liveQueueMetrics({ recent: [game(440, null)] }).empty, '缺少胜负结果');
assert.equal(c.liveQueueMetrics({ recent: [game(440, true), game(420, false)] }).wr, 100);
c._poroLiveModeContext.queueId = 450;
assert.equal(c.liveQueueMetrics(player).n, 8);
assert.equal(c.liveQueueMetrics(player).tone, 'good');
c._poroLiveModeContext.queueId = 0;
assert.equal(c.liveQueueMetrics(player).label, '全部模式');
assert.match(c.liveQueueMetrics(player).title, /全部模式/);
assert.equal(c.liveQueueMetrics(player).wr, 80);

load('counter-matrix');
load('bp-team');
load('bp-advisor');
const match = gid => ({
  gid, queueId: 420, platformId: 'HN1',
  participants: ['MID','TOP','BOTTOM','UTILITY','JUNGLE','TOP','MID','BOTTOM','UTILITY','JUNGLE']
    .map((position, i) => ({ position, teamId: i < 5 ? 100 : 200, puuid: i ? 'x' + i : 'self',
      championId: i + 1, win: i >= 5 }))
});
// 实际转换也要保留两份分路。阵容完整时有冲突仍只算同场，别名一致才计同路。
const homeSource = script('home');
const normalizer = vm.createContext({
  modeName: () => '', normalizeChampId: Number, perkPageFields: () => ({}),
  augmentIdsOf: () => [], castFieldsOf: () => ({}), pingFieldsOf: () => ({})
});
vm.runInContext(homeSource.slice(homeSource.indexOf('function normalizeGame('), homeSource.indexOf('const nameCache = {}')), normalizer);
for (const isSgp of [true, false]) {
  const participants = match(10).participants.map((p, i) => ({
    ...p, participantId: i + 1, stats: { win: p.win }, teamPosition: p.position, individualPosition: p.position
  }));
  const raw = { gameId: 10, queueId: 420, participants,
    participantIdentities: participants.map(p => ({ participantId: p.participantId, player: { puuid: p.puuid } })) };
  const encounter = () => c.PoroCounter.build([normalizer.normalizeGame(raw, isSgp)], 'self').encounters.find(r => r.id === 7);
  const otherField = isSgp ? 'individualPosition' : 'teamPosition';
  participants[6][otherField] = 'TOP';
  assert.equal(encounter().n, 1);
  assert.equal(encounter().laneN, 0);
  participants[6][otherField] = 'MIDDLE';
  assert.equal(encounter().laneN, 1);
  participants[0][otherField] = 'UTILITY';
  assert.equal(encounter().laneN, 0);
}
const games = [1,2,3].map(match);
// 盲选等没有可靠分路的队列即便返回 10 人和完整位置，也不能加入同路、禁用或个人英雄池。
for (const queueId of [400,420,430,440,480,490]) {
  const roster = games.map(g => ({ ...g, queueId }));
  const matrix = c.PoroCounter.build(roster, 'self', { family: 'rift', role: 'mid' });
  const vs = matrix.encounters.find(r => r.id === 7);
  const reliable = ![430,480].includes(queueId);
  assert.equal(vs.n, 3);
  assert.equal(vs.laneN, reliable ? 3 : 0);
  assert.equal(matrix.heroPool.length, reliable ? 1 : 0);
}
const broken = match(8);
broken.participants[6].puuid = broken.participants[7].puuid;
const badRoster = c.PoroCounter.build([broken], 'self');
assert.equal(badRoster.incomplete, 1);
assert.equal(badRoster.encounters.find(r => r.id === 7).laneN, 0);
broken.participants[6].puuid = 'self';
assert.equal(c.PoroCounter.build([broken], 'self').considered, 0);
const ambiguous = match(9);
ambiguous.participants[6].teamPosition = 'TOP';
assert.equal(c.PoroCounter.build([ambiguous], 'self').encounters.find(r => r.id === 7).laneN, 0);
ambiguous.participants[0].compareMissing = ['win'];
assert.equal(c.PoroCounter.build([ambiguous], 'self').considered, 0);
const other = match(12);
other.participants[0].championId = 11;
other.participants.pop();
const panel = c.PoroCounter.build([...games, other], 'self');
assert.match(c.PoroCounter.panelHtml(panel, { myChamp: 1 }), /0 局阵容不完整/);
assert.match(c.PoroCounter.panelHtml(panel, { myChamp: 11 }), /1 局阵容不完整/);
c.homeGamesData = games;
c.homeGamesOwner = 'self';
c.homeGamesOwnerIsSelf = true;
c.poroSession = { snapshot: () => ({ accountPuuid: 'self', platformId: 'HN1' }) };
c.benchPoolSnapshot = () => ({ pickable: [1] });
vm.runInContext("champNumMap = { 1: { id: 'A', name: '甲' } }", c);
c.allChampions = { A: { tags: ['Tank'] } };
const bp = { enemy: [{id: 6}], myPosition: 'mid' };
const html = extra => c.PoroBPAdvisor.personalBlock({ ...bp, ...extra }, [], {
  needs: [{ weight: 1, tags: ['Tank'], label: '补前排' }] });
assert.match(html(), /同路 0 场 · 敌方阵容出现 3 场/);
assert.match(html(), /个人禁用参考 · 7（同路 0 胜 3 负）/);
assert.match(html(), /甲 · 中单 3 场 · 补前排/);
for (const excluded of [{ bannedTheir: [1] }, { unavailable: [1] }, { ally: [{ id: 1 }] }, { myChampionId: 2 }]) {
  assert.doesNotMatch(html(excluded), /替代选择/);
}
c.benchPoolSnapshot = () => ({ pickable: [] });
assert.doesNotMatch(html(), /替代选择/);
for (const g of games.slice(0,2)) {
  g.participants[5].position = 'MID';
  g.participants[6].position = 'TOP';
}
assert.match(html(), /同路 2 场（0 胜 2 负） · 样本少/);
assert.doesNotMatch(html(), /个人禁用参考/);
games.push(games[0]);
assert.match(html(), /敌方阵容出现 3 场/);
games[1].participants = [games[1].participants[0], games[1].participants[5]];
assert.match(html(), /同路 1 场/);
assert.match(html(), /1 场阵容不完整/);
c.homeGamesOwnerIsSelf = false;
assert.equal(html(), '');

(async () => {
  const history = { games: [{ queueId: 420, participants: [{ puuid: 'p', championId: 1 }] }] };
  c.lolAPI.sgpMatchHistory = async () => history;
  c.lolAPI.lcuRequest = async () => history;
  for (const fetchHistory of [c.sgpProfileFor, c.lcuProfileFor]) {
    const partial = await fetchHistory('HN1', 'p');
    assert.equal(partial.recentIncomplete, true);
    assert.equal(partial.recent.length, 0);
  }
  c.lolAPI.sgpMatchHistory = c.lolAPI.lcuRequest = async () => ({ __error: 'offline' });
  assert.equal((await c.recentProfileFor('HN1', 'q')).recentFailed, true);
  c.lolAPI.lcuRequest = async () => ({ games: [] });
  assert.equal((await c.recentProfileFor('HN1', 'q')).recentFailed, undefined);
  console.log('实时队列、胜负缺失、同路对位和替代候选验证通过');
})().catch(e => { console.error(e); process.exitCode = 1; });
