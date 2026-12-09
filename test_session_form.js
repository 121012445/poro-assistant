'use strict';
// renderer/js/session-form.js: 本次连排状态（会话切分 / 连胜连败 / 与上一次会话对照）。
// 全部用固定时间戳，不依赖当前时间。
const assert = require('assert');
const fs = require('fs');
const S = require('./renderer/js/session-form');

const NOW = Date.UTC(2026, 11, 9, 8, 0, 0);   // 2026-12-09 16:00 GMT+8
const MIN = 60000;
const g = (minsAgo, over) => Object.assign({
  id: String(minsAgo), t: NOW - minsAgo * MIN, q: 420, c: 1, w: 1,
  k: 5, d: 3, a: 6, cs: 180, dur: 1800
}, over || {});

// ---------- 1. 样本不足 ----------
assert.strictEqual(S.brief([], NOW).ready, false, '空台账不出简报');
assert.strictEqual(S.brief([g(10)], NOW).ready, false, '只有 1 局不出简报');

// ---------- 2. 三局连排 ----------
const b = S.brief([g(10, { w: 1 }), g(60, { w: 0, d: 5 }), g(110, { w: 1 })], NOW);
assert.strictEqual(b.ready, true);
assert.strictEqual(b.session.n, 3);
assert.strictEqual(b.session.wins, 2);
assert.strictEqual(b.session.losses, 1);
assert(b.lines[0].text.includes('本次已打 3 局'), '会话行要有局数');
assert(b.lines[0].text.includes('2 胜 1 负'), '会话行要有胜负');
// 胜负序列（新→旧）胜-负-胜，连胜只有 1，不写
assert(!b.lines[0].text.includes('连胜'), '1 连胜不写');

// ---------- 3. 连败 ----------
const streak = S.brief([g(10, { w: 0 }), g(50, { w: 0 }), g(90, { w: 1 })], NOW);
assert(streak.lines[0].text.includes('当前 2 连败'), '连败要写出来');

// ---------- 4. 间隔 > 90 分钟切会话，并与上一次会话对照 ----------
const splitRows = [
  g(10, { w: 1, d: 8 }), g(60, { w: 1, d: 7 }),
  g(200, { w: 1, d: 3 }), g(250, { w: 1, d: 4 })
];
const c = S.current(splitRows, NOW);
assert.strictEqual(c.session.n, 2, '当前会话 2 局');
assert.strictEqual(c.previous.n, 2, '上一次会话 2 局');
assert.strictEqual(c.session.dAvg, 7.5);
assert.strictEqual(c.previous.dAvg, 3.5);
const b2 = S.brief(splitRows, NOW);
assert(b2.lines.some(l => l.key === 'form' && l.text.includes('上一次会话') && l.text.includes('高 4')), '死亡明显升高要提示');

// ---------- 5. 12 小时之外不计入本次 ----------
const old = [g(10, { w: 1 }), g(20, { w: 1 }), g(13 * 60, { w: 1 }), g(13 * 60 + 30, { w: 1 })];
assert.strictEqual(S.current(old, NOW).session.n, 2, '昨天那段不算本次');

// ---------- 6. 变化不足 1.5 不写 ----------
const near = [g(10, { w: 1, d: 5 }), g(50, { w: 1, d: 5 }), g(200, { w: 1, d: 4 }), g(240, { w: 1, d: 4 })];
assert(!S.brief(near, NOW).lines.some(l => l.key === 'form'), '噪声不写');

// ---------- 7. 乱序输入按时间切 ----------
const shuffled = [g(50, { w: 0 }), g(10, { w: 1 }), g(200, { w: 1 })];
assert.strictEqual(S.current(shuffled, NOW).session.n, 2, '乱序也要正确切会话');

// ---------- 8. 首页接线（静态检查） ----------
const home = fs.readFileSync('renderer/js/home.js', 'utf8');
assert(home.includes('PoroSessionForm.brief(growthLedger()'), '首页简报要读本机台账');
assert(home.includes('postgame-session'), '首页简报样式挂钩');
assert(home.includes('postgame-habit'), '重复失误行');

console.log('test_session_form: 全部通过');
