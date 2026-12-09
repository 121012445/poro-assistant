// 版本体检 (熟练度 × OP.GG 梯队) 纯计算单测
const assert = require('assert');
const M = require('./renderer/js/mastery-tier.js');

// --- tierOf: 从 opggMap 取梯队 ---
const map = {
  1: { average_stats: { tier_data: { tier: 0, rank: 1 } } },      // OP
  2: { average_stats: { tier_data: { tier: 1, rank: 5 } } },      // T1
  3: { average_stats: { tier_data: { tier: 3, rank: 20 } } },     // T3 中段
  4: { average_stats: { tier_data: { tier: 5, rank: 60 } } },     // T5 偏弱
  '5': { average_stats: { tier_data: { tier: 4, rank: 55 } } },   // 字符串 key
  6: { average_stats: { tier_data: { tier: 9, rank: 1 } } },      // 越界 -> null
  7: { positions: [] },                                          // 无 tier_data -> null
};
assert.strictEqual(M.tierOf(map, 1), 0, 'tier 0 = OP');
assert.strictEqual(M.tierOf(map, 2), 1);
assert.strictEqual(M.tierOf(map, 4), 5);
assert.strictEqual(M.tierOf(map, 5), 4, '字符串 key 也能取');
assert.strictEqual(M.tierOf(map, 6), null, '越界 tier 不当有效数据');
assert.strictEqual(M.tierOf(map, 7), null, '无 tier_data 返回 null');
assert.strictEqual(M.tierOf(map, 999), null, '未收录英雄返回 null');
assert.strictEqual(M.tierOf(null, 1), null, 'opggMap 缺失返回 null');

// --- analyze: 分类 ---
const rows = [
  { championId: 1, points: 50000, level: 7 },   // OP  强势
  { championId: 2, points: 40000, level: 6 },   // T1  强势
  { championId: 3, points: 30000, level: 5 },   // T3  中段
  { championId: 4, points: 20000, level: 5 },   // T5  偏弱
  { championId: 5, points: 10000, level: 4 },   // T4  偏弱(字符串key)
  { championId: 6, points: 9000, level: 4 },    // 越界 -> 无数据
  { championId: 999, points: 8000, level: 3 },  // 未收录 -> 无数据
];
const a = M.analyze(rows, map, { limit: 8 });
assert.strictEqual(a.total, 7, '取全部 7 个');
assert.strictEqual(a.known, 5, '5 个有有效梯队');
assert.strictEqual(a.strong.length, 2, 'OP/T1 两个强势');
assert.strictEqual(a.weak.length, 2, 'T4/T5 两个偏弱');
assert.strictEqual(a.mid.length, 1, 'T3 一个中段');
assert.strictEqual(a.unknown.length, 2, '越界+未收录两个无数据');
assert.deepStrictEqual(a.strong.map(x => x.championId).sort(), [1, 2]);
assert.deepStrictEqual(a.weak.map(x => x.championId).sort(), [4, 5]);
assert.strictEqual(a.strong[0].tierLabel, 'OP');
assert.strictEqual(a.weak.find(x => x.championId === 5).tierLabel, 'T4');

// --- limit: 只取熟练点数最高的前 N ---
const b = M.analyze(rows, map, { limit: 3 });
assert.strictEqual(b.total, 3, 'limit=3 只取前 3');
assert.strictEqual(b.strong.length, 2, '前3里两个强势');
assert.strictEqual(b.mid.length, 1, '前3里一个中段');
assert.strictEqual(b.weak.length, 0, '偏弱的排在前3之外, 不出现');

// --- 排序: 输入乱序也按 points 降序取 ---
const shuffled = [rows[4], rows[0], rows[3], rows[1]];
const c = M.analyze(shuffled, map, { limit: 2 });
assert.deepStrictEqual(c.strong.map(x => x.championId).sort(), [1, 2], '乱序输入仍取最高熟练的 1/2');

// --- 空 / 边界 ---
assert.strictEqual(M.analyze([], map).total, 0, '空输入');
assert.strictEqual(M.analyze(null, map).total, 0, 'null 输入');
const noTier = M.analyze(rows, {}, { limit: 8 });
assert.strictEqual(noTier.known, 0, '梯队全空时 known=0');
assert.strictEqual(noTier.unknown.length, 7, '全部归入无数据, 不误判为偏弱');
assert.strictEqual(noTier.weak.length, 0, '无数据时绝不输出"版本偏弱" —— 不编造');

// --- html: 渲染不编造 ---
const h = M.html(rows, map, { limit: 8, champName: id => '英雄' + id });
assert.ok(h.includes('版本体检'), '有标题');
assert.ok(h.includes('版本强势'), '有强势组');
assert.ok(h.includes('版本偏弱'), '有偏弱组');
assert.ok(h.includes('仅供参考'), '注明仅供参考');
assert.ok(h.includes('英雄1') && h.includes('英雄4'), '英雄名渲染');
assert.ok(!h.includes('该弃') && !h.includes('该练'), '不输出该弃/该练');
const hEmpty = M.html(rows, {}, { limit: 8 });
assert.ok(hEmpty.includes('无梯队数据'), '无数据时归入"无梯队数据"组');
assert.ok(hEmpty.includes('mt-na'), '无数据组带样式标记');
assert.ok(!hEmpty.includes('版本偏弱') && !hEmpty.includes('版本强势'), '无数据时不渲染强势/偏弱组');
assert.strictEqual(M.html([], map), '', '空输入不渲染');

// --- XSS 转义 ---
const hx = M.html([{ championId: 1, points: 100, level: 1 }], map, { champName: () => '<img onerror=x>' });
assert.ok(!hx.includes('<img onerror=x>'), '英雄名被转义');

console.log('版本体检单测通过');
