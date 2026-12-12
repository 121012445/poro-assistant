// 载入侦察面板测试 (1.6.85)。
// 守的是两条显示纪律:
//   1. 「最该盯」只出现一次 —— 行内标记, 不再独立出卡与 rows 首行重复;
//   2. 没有「建议禁用」区 —— 载入阶段 ban 已结束, 且它取历史常用英雄会与本局英雄撞名。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, 'renderer/js/scout-report.js');
const CSS = path.join(__dirname, 'renderer/css/poro-1630.css');
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const eq = (a, b, msg) => { assert.strictEqual(a, b, msg); n++; };

const sandbox = { console, window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox);
const M = sandbox.window.PoroScout;

// 造一名玩家: 近 20 场按胜率取胜负, k/d/a 固定。team 100=蓝 200=红, self 在蓝。
function player(name, team, wr, k, d, a, rank, champId) {
  const total = 20, wins = Math.round(total * wr / 100);
  return {
    name, team, puuid: 'p-' + name, championId: champId || 1, rank: rank || '',
    recent: Array.from({ length: total }, (_, i) => ({
      win: i < wins, k: k || 5, d: d == null ? 3 : d, a: a || 5, champId: champId || 1
    }))
  };
}
function self() { return player('自己', 100, 50, 5, 4, 5, '铂金1', 10); }

const names = id => '英雄' + id;
function build(players, selfPuuid) {
  return M.build(players, { selfPuuid: selfPuuid || 'p-自己', champName: names });
}

// ---- 1. 基本判定 ----
{
  const r = build([self(), player('敌A', 200, 80, 9, 2, 8, '钻石1', 2), player('敌B', 200, 40, 4, 6, 3, '', 3)]);
  ok(r.ready, '双方识别后 ready');
  ok(r.diff != null && r.verdict, '给出强度差与结论');
  ok(r.watch && r.watch.name === '敌A', '威胁最高的是敌A');
  ok(r.enemies.find(e => e.name === '敌A').isWatch === true, '敌A 被标记为最该盯');
  ok(!r.enemies.find(e => e.name === '敌B').isWatch, '敌B 未标记');
}

// ---- 2. 只有一个 isWatch ----
{
  const r = build([self(), player('敌A', 200, 80, 9, 2, 8, '钻石1', 2), player('敌B', 200, 79, 8, 2, 7, '钻石2', 3)]);
  eq(r.enemies.filter(e => e.isWatch).length, 1, '无论分差多小, 只标一个最该盯');
}

// ---- 3. html: 最该盯只出现一次, 无 bans 区 ----
{
  const r = build([self(), player('敌A', 200, 80, 9, 2, 8, '钻石1', 2), player('敌B', 200, 40, 4, 6, 3, '', 3)]);
  const h = M.html(r);
  eq((h.match(/最该盯/g) || []).length, 1, 'HTML 里「最该盯」只出现一次');
  ok(h.includes('is-watch'), '行内有 is-watch 标记类');
  ok(h.includes('sr-watch-tag'), '行内有 sr-watch-tag 标记');
  ok(!h.includes('sr-bans') && !h.includes('sr-ban'), 'HTML 完全没有 ban 建议区');
  ok(!h.includes('建议禁用') && !h.includes('优先考虑 ban'), '没有 ban 相关文案');
  ok(h.includes('我方最稳'), '我方最稳仍在 (不重复, 是队友不在敌方列表)');
  ok(h.includes('不是胜率预测'), '免责声明仍在');
  // 名字不重复出现两次: 敌A 的行只有一行
  eq((h.match(/敌A/g) || []).length, 1, '同一玩家在面板里只出现一次');
}

// ---- 4. 样本不足边界 ----
{
  const few = Object.assign(self(), { recent: self().recent.slice(0, 2) });
  const e = M.evalPlayer(few);
  eq(e.score, null, '样本不足不给分');
  eq(e.threat, null, '样本不足不给威胁');
  const r = build([few, player('敌A', 200, 80, 9, 2, 8, '钻石1', 2)]);
  const h = M.html(r);
  ok(h.includes('样本少') || h.includes('样本不足'), '样本不足有明示');
}

// ---- 5. 双方均分对比条 (1.7.31) ----
{
  const r = build([self(), player('敌A', 200, 80, 9, 2, 8, '钻石1', 2), player('敌B', 200, 40, 4, 6, 3, '', 3)]);
  const h = M.html(r);
  ok(h.includes('sr-compare'), '展开体内应有双方对比条');
  ok(h.includes('我方均分') && h.includes('敌方均分') && h.includes('差值'), '三列文案齐全');
  ok(h.indexOf('sr-compare') < h.indexOf('sr-focus'), '对比条应排在「我方最稳」之前');
  ok(h.includes('不是胜率预测'), '对比条 tooltip 保留非预测声明');
  const few = Object.assign(self(), { recent: self().recent.slice(0, 2) });
  const h2 = M.html(build([few, player('敌A', 200, 80, 9, 2, 8, '钻石1', 2)]));
  ok(h2.includes('样本不足'), '样本不足时对比条应明示而非画 0 分');
}

// ---- 6. CSS 与回归 ----
{
  const css = fs.readFileSync(CSS, 'utf8');
  ok(css.includes('.sr-watch-tag'), 'watch 标记样式已定义');
  ok(!css.includes('.sr-ban {'), '旧 ban 样式已清除');
  const src = fs.readFileSync(SRC, 'utf8');
  ok(!src.includes('bans:'), 'build 不再输出 bans 字段');
  ok(!src.includes('report.bans'), 'html 不再读 bans');
  ok(src.includes('isWatch'), 'build/html 用 isWatch 去重');
}

console.log(`scout-report: ${n} checks passed`);
