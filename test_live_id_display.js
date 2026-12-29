// 1.5.150: 玩家卡头部重排 (ID 两行全宽显示) + 战绩折叠态每页固定 6 场
// 根因: premium.css 把 lp-info 排成 [identity|inline-stats] 横排, ARAM 徽章
// (flex:0 0 auto 不压缩) + 胜率块远超 identity 列宽, 名字被 flex-shrink 压到 0 宽。
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, 'renderer');
const live = fs.readFileSync(path.join(ROOT, 'js', 'live.js'), 'utf8');
const v4 = fs.readFileSync(path.join(ROOT, 'css', 'v4.css'), 'utf8');

// ---- live.js: 1.5.160 起改为「卡内滚动」, 不再按容量隐藏场次 ----
// 旧逻辑按容量隐藏多余行 + 把剩余高度摊进 gap, 结果每张卡只看得到 5~6 场,
// 想看更多只能点「展开全部战绩」(整页变高)。现在行不隐藏、间距固定, 溢出交给 CSS 滚动。
assert.ok(live.includes('const LIVE_RECENT_PAGE = 6'), '常量保留 (展开档位仍以 6 场为基准)');
assert.ok(live.includes("list.querySelectorAll('.ri-card').forEach(el => { el.hidden = false; })"),
  '卡内滚动模式下不得再隐藏战绩行');
assert.ok(!live.includes('if (i >= visible) el.hidden = true'), '不得恢复"按容量隐藏"旧逻辑');

// ---- live.js: 提示行已退役 (恒返回空), 展开改由按钮承担 ----
assert.ok(/function liveRecentHint\(\)\s*\{\s*return '';\s*\}/.test(live),
  'liveRecentHint 应恒返回空 (1.5.160 卡内滚动后提示行不再需要)');
assert.ok(!live.includes('lp-recent-hint is-more'), '提示行可点类不应再出现在 live.js');
assert.ok(live.includes('function toggleLiveRecentExpanded('), '展开/收起入口仍在 (按钮承担)');
assert.ok(live.includes("storeSet('liveRecentExpanded'"), '展开档位应记住 (一局内翻几次、下局保持)');

// ---- live.js: 头部重排 ----
const head = live.slice(live.indexOf('function buildLiveCardHtml('), live.indexOf('lp-profile-line">${pills}'));
assert.ok(head.includes('<div class="lp-name-line"><span class="lp-name lp-name-link"'), '名字应独占 name-line (不与徽章同排)');
// 名字行尾部带徽章 (自己/挑战/平衡性/标记), 段位行只放段位与闪现偏好
assert.ok(head.includes('${tag}${challengeHtml}${balanceHtml}${marksHtml}</div>'), '徽章应跟在名字行尾部');
assert.ok(head.includes('<div class="lp-rank">${p.rank ?'), '段位行独立成行');
assert.ok(head.includes('class="lp-tier" data-tier="${p.tier || \'\'}"'), '段位文本带 data-tier 以套段位色阶');
assert.ok(head.includes('<span class="lp-flash-slot">'), '段位行尾部应留闪现偏好槽位');
// 胜率/KDA 不再塞进段位行, 而是作为独立的 inlineStats 块 (1.6.x 起)
assert.ok(head.includes('${inlineStats}'), '胜率/KDA 应作为独立 inlineStats 块渲染');
assert.ok(!head.includes('<div class="lp-rank">${inlineStats}'), '胜率/KDA 不得再塞回段位行 (会挤掉段位文本)');

// ---- live.js: 展开切换后提示行重刷 ----
assert.ok(live.includes('syncLiveRecentHint(row, p);'), '展开/收起后仍走统一的重刷入口 (提示行已空, 但收口逻辑保留)');

// ---- v4.css: 名字两行 + 隐藏恢复 + 渐隐退役 ----
assert.ok(v4.includes('-webkit-line-clamp: 2;'), '名字应两行截断 (line-clamp 2)');
assert.ok(v4.includes('#page-live .ri-card[hidden] { display: none; }'), '作者样式 display:grid 会压过 UA [hidden], 必须显式恢复');
assert.ok(v4.includes('#page-live .lp-row:has(.ri-card:nth-child(9))::after { opacity: 0; }'), '分页模式下卡底渐隐应退役');
assert.ok(v4.includes('#page-live .lp-recent-hint.is-more { pointer-events: auto; cursor: pointer; }'), '可点提示行需恢复 pointer-events');
assert.ok(v4.includes('#page-live .lp-info { display: flex; flex-direction: column; gap: 0; }'), 'lp-info 应改纵排, identity 独占全宽');
assert.ok(v4.includes('#page-live .lp-rank .lp-inline-stats'), '段位行内的胜率块需单独排版覆盖');

console.log('test_live_id_display: all assertions passed');
