'use strict';
// 隐藏分: LP 反演的最小二乘、同局段位交叉验证、置信度与口径透明。
const assert = require('assert');
const m = require('./renderer/js/mmr-model.js');

const DAY = 86400000;
const T0 = Date.parse('2026-12-01T10:00:00Z');
const entry = { tier: 'GOLD', division: 'IV', leaguePoints: 0 };

// ① 绝对 LP 与旧 MMR 尺度对齐 (黄金 IV = 2100)
assert.strictEqual(m.absLpOf(entry), 1200);
assert.strictEqual(m.mmrFromAbs(1200), 2100);
assert.strictEqual(m.mmrFromAbs(m.absLpOf({ tier: 'EMERALD', division: 'IV', leaguePoints: 0 })), 2500);
assert.strictEqual(m.absLpOf({ tier: '' }), null, '无段位不给数');

// ② LP 反演: 构造每胜 +23 / 每负 -13 的真实序列, 验证能精确还原
// 胜负比例必须有变化, 否则正规方程奇异 —— 这本身就是一条测试。
const samples = [
  { t: T0, queue: 'RANKED_SOLO_5x5', abs: 1200, wins: 10, losses: 10 },
  { t: T0 + DAY, queue: 'RANKED_SOLO_5x5', abs: 1233, wins: 12, losses: 11 }, // 2胜1负: +46-13 = +33
  { t: T0 + 2 * DAY, queue: 'RANKED_SOLO_5x5', abs: 1230, wins: 13, losses: 13 }, // 1胜2负: +23-26 = -3
  { t: T0 + 3 * DAY, queue: 'RANKED_SOLO_5x5', abs: 1286, wins: 16, losses: 14 }  // 3胜1负: +69-13 = +56
];
const fit = m.fitLpGain(samples);
assert.strictEqual(fit.ready, true, JSON.stringify(fit));
assert.strictEqual(fit.gainWin, 23, '还原每胜增益');
assert.strictEqual(fit.gainLoss, -13, '还原每负损失');
assert.strictEqual(fit.net, 10, '净增益 +10');

// ③ 净增益为正 = MMR 高于显示段位; 系数为 10 MMR / 净 LP
const lpSig = m.inferFromLp(samples, entry);
assert.strictEqual(lpSig.ready, true);
assert.strictEqual(lpSig.base, 2100);
assert.strictEqual(lpSig.offset, 100);
assert.strictEqual(lpSig.mmr, 2200);
assert.strictEqual(lpSig.confidence, 'low', '3 个区间只能给低置信');

// ④ 净增益为负时向下偏移
// 构造每胜 +15 / 每负 -25 (净 -10): 2胜1负 +5, 1胜2负 -35, 3胜1负 +20
const downAbs = [1200, 1205, 1170, 1190];
const down = samples.map((s, i) => ({ ...s, abs: downAbs[i] }));
const downSig = m.inferFromLp(down, entry);
assert.strictEqual(downSig.ready, true, JSON.stringify(downSig));
assert.strictEqual(downSig.offset, -100, '赢少扣多 → MMR 低于显示段位');

// ⑤ 老采样没有 wins/losses: 明确不可用, 不硬算
const old = samples.map(s => ({ t: s.t, queue: s.queue, abs: s.abs }));
assert.strictEqual(m.fitLpGain(old).ready, false, '缺胜负场数不估算');
assert.strictEqual(m.inferFromLp(old.slice(0, 2), entry).ready, false);

// ⑥ 晋级赛 / 赛季重置造成的 LP 跳变被丢弃, 不污染拟合
const jump = samples.map((s, i) => i === 2 ? { ...s, abs: 1600 } : s);
const jumpFit = m.fitLpGain(jump);
assert.strictEqual(jumpFit.ready, false, '有效区间剩 2 个, 应当拒绝估算');
assert.ok(jumpFit.skipped >= 1, '跳变区间被记为跳过');

// ⑦ 同局段位: 别人比自己高 100 绝对 LP → +50 MMR
const peers = Array.from({ length: 10 }, () => ({ tier: 'GOLD', division: 'III', leaguePoints: 0 }));
const peerSig = m.inferFromPeers(peers, entry);
assert.strictEqual(peerSig.ready, true);
assert.strictEqual(peerSig.offset, 50);
assert.strictEqual(peerSig.mmr, 2150);
assert.strictEqual(m.inferFromPeers(peers.slice(0, 3), entry).ready, false, '少于 6 人不估算');

// ⑧ 合成: 两信号都在时取置信度加权, 且保留来源说明
const both = m.combine(lpSig, peerSig, entry);
assert.strictEqual(both.ready, true);
assert.strictEqual(both.signals.length, 2);
assert.strictEqual(both.basis, 'LP 反演 + 同局段位');
assert.ok(both.mmr > 2100 && both.mmr < 2300);
assert.ok(both.disclaimer.includes('私有'), '必须声明非官方');
const onlyLp = m.combine(lpSig, null, entry);
assert.strictEqual(onlyLp.signals.length, 1);
assert.strictEqual(m.combine({ ready: false, reason: 'x' }, { ready: false, reason: 'y' }, entry).ready, false);

// ⑨ 面板: 有数时给依据, 无数时给原因, 都不冒充官方
const html = m.panelHtml(both);
assert.ok(html.includes('Riot 真实 MMR'));
assert.ok(html.includes('每胜约'));
assert.ok(m.panelHtml({ ready: false, reason: '样本不足' }).includes('样本不足'));

console.log('test_mmr_model.js OK');
