'use strict';
// 赛季战力报告: 双窗口同口径对比, 方向判断, null 不按 0 处理。
const assert = require('assert');
const s = require('./renderer/js/season-report.js');

const DAY = 86400000;
const NOW = Date.parse('2026-12-09T12:00:00Z');
const CUR = NOW - 40 * DAY;     // 近 90 天窗口内
const PREV = NOW - 130 * DAY;   // 前 90 天窗口内

function rec(t, o) {
  return {
    id: 'g' + t, t, q: 420, c: 103, p: 'MID',
    w: o.w ? 1 : 0, k: o.k, d: o.d, a: o.a,
    cs: o.cs, dur: 1800, dmg: o.dmg, kp: o.kp, vis: o.vis
  };
}
const prevRows = Array.from({ length: 6 }, (_, i) => rec(PREV + i * DAY, {
  w: i < 3, k: 5, d: 6, a: 4, cs: 150, dmg: 20, kp: 50, vis: 20
}));
const curRows = Array.from({ length: 6 }, (_, i) => rec(CUR + i * DAY, {
  w: i < 4, k: 10, d: 3, a: 8, cs: 240, dmg: 30, kp: 65, vis: 35
}));
const rows = curRows.concat(prevRows);

// ① 方向判断: 死亡下降也算进步 (better = -1)
const rep = s.build(rows, { now: NOW });
assert.strictEqual(rep.ready, true);
assert.strictEqual(rep.current.n, 6);
assert.strictEqual(rep.previous.n, 6);
const of = k => rep.deltas.find(x => x.key === k);
assert.strictEqual(of('wr').verdict, 'up');
assert.strictEqual(of('kda').verdict, 'up');
assert.strictEqual(of('dAvg').verdict, 'up', '死亡从 6 降到 3 是进步');
assert.strictEqual(of('dAvg').delta, -3);
assert.strictEqual(of('csMin').verdict, 'up');
assert.strictEqual(of('dmgAvg').verdict, 'up');
assert.strictEqual(of('kpAvg').verdict, 'up');
assert.strictEqual(of('visAvg').verdict, 'up');
assert.ok(rep.improved.length >= 6);
assert.strictEqual(rep.declined.length, 0);

// ② 小变化视为持平, 不制造噪声结论
const flat = s.build([rec(CUR, { w: true, k: 5, d: 5, a: 5, cs: 200, dmg: 25, kp: 50, vis: 25 }),
  rec(PREV, { w: true, k: 5, d: 5, a: 5, cs: 200, dmg: 25, kp: 50, vis: 25 })], { now: NOW });
assert.strictEqual(of('visAvg').verdict, 'up');
assert.strictEqual(flat.deltas.find(x => x.key === 'visAvg').verdict, 'flat');

// ③ 拿不到分母 -> null, 不是 0
const missing = prevRows.map(r => ({ ...r, dmg: null, kp: null })).concat(curRows);
const rep2 = s.build(missing, { now: NOW });
assert.strictEqual(rep2.deltas.find(x => x.key === 'dmgAvg').delta, null);
assert.strictEqual(rep2.deltas.find(x => x.key === 'dmgAvg').verdict, 'unknown');
assert.strictEqual(rep2.deltas.find(x => x.key === 'kpAvg').delta, null);
assert.strictEqual(rep2.current.dmgAvg, 30, 'current 有值仍是 30');

// ④ 样本门槛: 单边不足 5 局不给结论
const few = s.build(curRows.slice(0, 2).concat(prevRows), { now: NOW });
assert.strictEqual(few.ready, false);
assert.ok(few.reason.includes('5'));

// ⑤ 分组与面板
assert.ok(rep.byPosition.length >= 1);
assert.strictEqual(rep.byPosition[0].key, 'MID');
const html = s.panelHtml(rep, id => '英雄' + id);
assert.ok(html.includes('进步在'));
assert.ok(html.includes('近 90 天'));
assert.ok(s.panelHtml(few).includes('都需要至少'), '空态给出具体原因');

console.log('test_season_report.js OK');
