// 1.7.31 回归: 实时卡「近期状态」角标
// - 复用 scout-report.js 的 evalPlayer 加权评分, 不新增数据源
// - 样本 < 5 场不渲染 (不拿一局巧合当证据)
// - 内联在 lp-kda 行内, 不新增 inline-stats 的 flex 子项 (否则撑高卡片)
// - 文案叫「状态」不叫「战力/评分/预测」, tooltip 必须交代口径与理由
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const live = fs.readFileSync('renderer/js/live.js', 'utf8');
const css = fs.readFileSync('renderer/css/poro-1720.css', 'utf8');

// 静态结构断言
assert.ok(live.includes('function liveFormBadgeHtml'), '应有角标生成函数');
assert.ok(live.includes('PoroScout.evalPlayer(p || {})'), '必须委托给 scout-report 的评分, 不内联阈值');
assert.ok(live.includes('${liveKdaHtml(kda, p.recent.length)}${liveFormBadgeHtml(p)}'), '角标必须内联在 lp-kda 内, 不新增 flex 子项');
assert.ok(!live.includes('preview ? \'\' : liveFormBadgeHtml'), '预览卡也须显示角标, 与游戏中一致');
assert.ok(css.includes('#page-live .lp-inline-stats .lp-kda .lp-form'), '样式须限定在 lp-kda 内, 不逃逸到标签行');

// 动态执行: 注入真实 PoroScout + 最小 DOM 桩
const scoutSrc = fs.readFileSync('renderer/js/scout-report.js', 'utf8');
const scoutSandbox = { module: { exports: {} }, window: undefined };
vm.runInNewContext(scoutSrc, scoutSandbox, { filename: 'scout-report.js' });
const PoroScout = scoutSandbox.module.exports;
assert(PoroScout && typeof PoroScout.evalPlayer === 'function', 'scout-report 应导出 evalPlayer');

const ctx = vm.createContext({
  console, window: {}, PoroScout,
  document: {
    querySelectorAll: () => [], getElementById: () => null, addEventListener: () => {},
    createElement: () => ({ style: {}, addEventListener: () => {} }), body: { appendChild: () => {} }
  },
  escapeHtml: s => String(s), poroIcon: () => '', toggleLiveMetricsPop: () => {}
});
vm.runInContext(live, ctx, { filename: 'live.js' });

const recent = (n, win) => Array.from({ length: n }, (_, i) => ({
  champId: 1, win: win ? 'Win' : 'Loss', k: 8, d: 2, a: 6
}));

// 样本不足: 不渲染
const few = ctx.liveFormBadgeHtml({ recent: recent(4, true), rank: '钻石 II' });
assert.strictEqual(few, '', '不足 5 场不得渲染角标');

// 样本足够: 渲染 + 口径文案
const many = ctx.liveFormBadgeHtml({ recent: recent(10, true), rank: '钻石 II' });
assert.ok(many.includes('lp-form'), '应渲染角标');
assert.ok(many.includes('状态 ') && many.includes('/10'), '文案应是「状态 N/10」');
assert.ok(many.includes('不是胜率预测'), 'tooltip 须声明不是胜率预测');
assert.ok(many.includes('胜率') && many.includes('KDA') && many.includes('段位'), 'tooltip 须交代加权口径');
assert.ok(many.includes('近 10 场胜率'), 'tooltip 须带可反推的理由');
assert.ok(!/战力|评分/.test(many.replace('加权得出', '')), '不得出现战力/评分类措辞');

// 弱状态分档
const bad = ctx.liveFormBadgeHtml({ recent: recent(10, false), rank: '青铜 IV' });
assert.ok(bad.includes('is-poor'), '低分应走 is-poor 档');

// PoroScout 缺失时安全降级
const ctx2 = vm.createContext({ console, window: {}, document: ctx.document, escapeHtml: s => String(s), poroIcon: () => '' });
vm.runInContext(live, ctx2, { filename: 'live.js' });
assert.strictEqual(ctx2.liveFormBadgeHtml({ recent: recent(10, true) }), '', 'PoroScout 缺失时应静默降级');

console.log('test_live_form_badge: 全部断言通过');
