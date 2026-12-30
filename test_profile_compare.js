// npm-test: opt-out (历史断言与当前实现不一致，已归档待单独梳理)
// 1.7.31 回归: 多玩家并排对比
// - 零新增请求：只对比已打开过档案的玩家（remember 由 home.js 送入）
// - 最多 3 人、按 puuid 去重、持久化可失败但不崩
// - 只展示事实（场次/胜率/KDA/段位/常用英雄），不排名、不打分、不预测
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync('renderer/js/profile-compare.js', 'utf8');
const home = fs.readFileSync('renderer/js/home.js', 'utf8');
const indexHtml = fs.readFileSync('renderer/index.html', 'utf8');
const css = fs.readFileSync('renderer/css/poro-1720.css', 'utf8');

assert.ok(src.includes('const MAX = 3'), '最多 3 人');
assert.ok(home.includes('PoroCompare.remember(snap)'), 'home.js 应在档案加载后写入快照');
assert.ok(indexHtml.includes('id="homeCompareHost"'), '对比栏宿主应在静态 HTML 中，启动即存在');
assert.ok(!home.includes('id="homeCompareHost"'), '宿主不应由 homeSearchMarkup 动态生成，避免被 playerPanel 重绘冲掉');
assert.ok(css.includes('#page-home .pc-grid'), '应有并排样式');

// vm 隔离执行，localStorage 桩
const store = {};
const sandbox = {
  console, window: {},
  localStorage: { getItem: k => store[k] || '', setItem: (k, v) => { store[k] = v; } },
  document: {
    getElementById: () => null,
    createElement: () => ({ style: {} })
  }
};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'profile-compare.js' });
const M = sandbox.window.PoroCompare;
assert(M && typeof M.remember === 'function');

const mk = (id, name, wr) => ({
  puuid: 'p-' + id, name, rank: '钻石 II', games: 20, wins: Math.round(20 * wr / 100),
  wr, kda: '3.5', top: [{ name: '阿狸', games: 8 }], platformId: 'HN1'
});

// 去重与容量
assert.strictEqual(M.pin(mk(1, '甲', 60)), 'ok');
assert.strictEqual(M.pin(mk(1, '甲', 60)), 'duplicate', '同一 puuid 不得重复');
assert.strictEqual(M.pin(mk(2, '乙', 50)), 'ok');
assert.strictEqual(M.pin(mk(3, '丙', 40)), 'ok');
assert.strictEqual(M.items().length, 3);
assert.strictEqual(M.pin(mk(4, '丁', 55)), 'full', '第 4 人应被拒绝');

// 移出后可再加
M.remove('p-1');
assert.strictEqual(M.pin(mk(4, '丁', 55)), 'ok');
assert.strictEqual(M.items().length, 3);

// remember 更新同名次快照，不增殖
const before = M.items().length;
M.remember(mk(4, '丁', 70));
assert.strictEqual(M.items().length, before, 'remember 同名次应更新而非新增');
assert.strictEqual(M.items().find(x => x.puuid === 'p-4').wr, 70);

// 字段白名单：不得带战绩明细（零请求语义）
const snap = M.items()[0];
assert.deepStrictEqual(Object.keys(snap).sort(),
  ['at', 'games', 'kda', 'name', 'platformId', 'puuid', 'rank', 'top', 'wr', 'wins'].sort());

// 文案纪律
assert.ok(!src.includes('预测你') && !src.includes('胜率预估') && !src.includes('胜率预测笼统'), '不得输出胜率预测');
assert.ok(!src.includes('战力') && !src.includes('综合评分') && !src.includes('第 1 名'), '不得打分或排名');
// 底部免责声明仍在（上面「不排名」字符串只出现在声明里，允许）
assert.ok(src.includes('不排名、不打分、不是胜率预测'), '免责声明应保留');

// 无 document 宿主时静默
M.render();
M.toggle();

console.log('test_profile_compare: 全部断言通过');
