'use strict';
// 回归测试：不在对局 / 阶段残留时，实时页必须回退到「自己」的卡片，
// 不能卡在「未获取到对局玩家数据」或初始占位文案。
const fs = require('fs');
const assert = require('assert');

const live = fs.readFileSync('renderer/js/live.js', 'utf8');
const app = fs.readFileSync('renderer/js/app.js', 'utf8');

// 1. 取不到阵容的分支：先尝试 renderIdleSelfCard，只有失败才写错误提示
const failBlock = (live.match(/if \(!parts\.length && !livePlayers\) \{([\s\S]*?)\n  \}/) || [])[1] || '';
assert.ok(failBlock.includes('renderIdleSelfCard(body)'), '取不到阵容时必须尝试回退到空闲卡');
assert.ok(failBlock.includes('if (!shown)'), '只有回退失败才显示错误提示');
assert.ok(failBlock.indexOf('renderIdleSelfCard(body)') < failBlock.indexOf('未获取到对局玩家数据'),
  '必须先尝试回退，再落错误提示');
assert.ok(failBlock.includes('delete body.dataset.liveKey'), '回退路径必须清掉骨架 key 守卫');

// 2. 切页补渲染：非对局直接出卡；选人/对局阶段主动取数（失败会走上面的回退）
const switchBlock = (app.match(/if \(page === "live"\) \{([\s\S]*?)\n  \}/) || [])[1] || '';
assert.ok(switchBlock.includes('!area.querySelector(".lp-wrap")'), '已有卡片时不得重复渲染');
assert.ok(switchBlock.includes('renderIdleSelfCard(area)'), '非对局阶段应直接渲染空闲卡');
assert.ok(switchBlock.includes('updateLivePage(phase)'), '选人/对局阶段切页应主动取数');
assert.ok(switchBlock.indexOf('renderIdleSelfCard(area)') < switchBlock.indexOf('updateLivePage(phase)'),
  '两条路径顺序应保持非对局在前');

// 3. 共用 DOM 约束不变：空闲卡仍走 buildLiveCardHtml，所见即所得
const idleBlock = (live.match(/async function renderIdleSelfCard\(body\) \{([\s\S]*?)\n\}/) || [])[1] || '';
assert.ok(idleBlock.includes('buildLiveCardHtml(p, selfCtx)'), '空闲卡必须复用真实卡 DOM');
assert.ok(idleBlock.includes('lp-wrap'), '空闲卡必须沿用真实 5 列网格容器');

console.log('idle fallback checks OK');
