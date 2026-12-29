'use strict';
// 个人反制矩阵: 完整 10 人战绩才推断分路, 小样本不给定论, 平滑到自己的英雄基线。
const assert = require('assert');
const c = require('./renderer/js/counter-matrix.js');

const ME = 'me-puuid';
function game(gid, enemies, win, opts) {
  const o = opts || {};
  const parts = [{ puuid: ME, championId: 103, teamId: 100, win: !!win, k: 8, d: 3, a: 6 }];
  for (let i = 0; i < 4; i++) parts.push({ puuid: 'ally' + gid + i, championId: 200 + i, teamId: 100, win: !!win });
  enemies.forEach((id, i) => parts.push({ puuid: 'foe' + gid + i, championId: id, teamId: 200, win: !win }));
  return { gid, queueId: 420, time: Date.parse('2026-12-01T10:00:00Z') + Number(gid) * 1000, participants: parts, ...o };
}

// 5 局: 对手 1 出现 3 局(赢2), 对手 2 出现 2 局(全输) -> 自己的英雄基线 40%
const games = [
  game(1, [1, 10, 11, 12, 13], true),
  game(2, [1, 10, 11, 12, 13], true),
  game(3, [1, 10, 11, 12, 13], false),
  game(4, [2, 20, 21, 22, 23], false),
  game(5, [2, 20, 21, 22, 23], false)
];
const map = c.build(games, ME);
assert.strictEqual(map.considered, 5);
assert.strictEqual(map.skipped, 0);

const r1 = c.indexOf(map, 103, 1);
assert.ok(r1, '应有 103 打 1 的对位');
assert.strictEqual(r1.n, 3);
assert.strictEqual(r1.wins, 2);
assert.strictEqual(r1.rawWr, 66.7);
assert.strictEqual(r1.baseline, 40, '基线 = 自己用 103 的总体胜率');
assert.ok(r1.edge > 0, '赢多输少 → 正指数');
assert.ok(r1.adjWr < r1.rawWr, '小样本被平滑向基线');

const r2 = c.indexOf(map, 103, 2);
assert.strictEqual(r2.n, 2);
assert.strictEqual(r2.edge, null, '少于 3 局不给指数');

// ① 外服列表接口只给 1 人: 整局跳过, 绝不算出 100% 假胜率
const soloOnly = [{ gid: 9, queueId: 420, participants: [{ puuid: ME, championId: 103, teamId: 100, win: true }] }];
const bad = c.build(soloOnly, ME);
assert.strictEqual(bad.considered, 0);
assert.strictEqual(bad.skipped, 1);
assert.strictEqual(bad.rows.length, 0, '单人数据不进矩阵');

// ② 阵营/英雄缺失的局跳过
const broken = c.build([{ gid: 8, participants: [
  { puuid: ME, championId: 0, teamId: 100, win: true },
  { puuid: 'x', championId: 1, teamId: 200, win: false }
] }], ME);
assert.strictEqual(broken.rows.length, 0);

// ③ 队列过滤
const flex = c.build(games, ME, { queueId: 440 });
assert.strictEqual(flex.considered, 0);

// ④ summary 只收样本足够的对位
const s = c.summary(map, 103);
assert.ok(s.total >= 1);
assert.ok(s.best.length >= 1);
assert.ok(s.best[0].n >= c.MIN_GAMES);

// ⑤ 面板能渲染, 且写明口径
const html = c.panelHtml(map, { myChamp: 103 }, id => '英雄' + id);
assert.ok(html.includes('同路对位') && html.includes('敌方阵容出现'));
assert.ok(!html.includes('好打'), '整局胜负不代表对线胜负');
assert.ok(html.includes('贝叶斯平滑'));
assert.ok(c.panelHtml(bad, {}, id => id).includes('还没有可用的对位数据'));

console.log('test_counter_matrix.js OK');
