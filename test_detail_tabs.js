// 1.6.25 回归: 对局详情页多标签 (对齐 同类参考实现 的 match-card)
// - 概览 / 数据 / 符文 三页常驻; 事件 / 曲线 只在国服 SGP (withTimeline) 下出现
// - 切标签只切 class, 不重渲染; 点击必须 stopPropagation (详情挂在卡片 onclick 上)
// - 数据页是 指标 × 10 玩家 矩阵, 每行标最优 (死亡越低越好), 全 0 行不标
// - 符文页直接铺开 10 人完整符文卡, 不再依赖 hover
// - 事件页来自 SGP 时间线, 只渲染 击杀/野怪/建筑, 文案必须中文
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const hex = fs.readFileSync('renderer/js/hex.js', 'utf8');
const review = fs.readFileSync('renderer/js/review.js', 'utf8');
const home = fs.readFileSync('renderer/js/home.js', 'utf8');
const live = fs.readFileSync('renderer/js/live.js', 'utf8');
const css = fs.readFileSync('renderer/css/style.css', 'utf8');

let pass = 0;
const ok = (name, fn) => { fn(); pass++; console.log('ok ' + pass + ' - ' + name); };

// ---------- 静态: 结构接得上 ----------
ok('详情容器带标签栏与五种 pane', () => {
  assert.ok(hex.includes("const tabs = [['summary', '概览'], ['data', '数据'], ['runes', '符文']]"), '三个常驻标签');
  assert.ok(hex.includes("if (withTimeline) tabs.push(['events', '事件'], ['curve', '曲线'])"), '时间线两页按开关追加');
  for (const k of ['summary', 'data', 'runes', 'events', 'curve']) {
    assert.ok(hex.includes(`data-pane="${k}"`), '缺少 pane: ' + k);
  }
});

ok('切标签只切 class 且阻止冒泡', () => {
  assert.ok(hex.includes("pane.classList.toggle('is-on', pane.dataset.pane === key)"), '按 data-pane 切显示');
  assert.ok(hex.includes("b.classList.toggle('active', b === btn)"), '按钮态跟随');
  assert.ok(/tabbar\.addEventListener\('click',[\s\S]{0,400}ev\.stopPropagation\(\)/.test(hex), '切标签必须 stopPropagation');
});

ok('只有战绩页传 withTimeline, 实时浮窗不出现空标签', () => {
  // 1.6.95: 详情展开还要把 gameId / 大区传下去 (概览「属性面板」列靠它拉 DETAILS 最后一帧)
  assert.ok(/renderOpggGameDetail\(norm, detail, \{ withTimeline: true[^}]*\}\)/.test(home), '战绩页应开启时间线两页并带上 gameId/大区');
  assert.ok(home.includes('gameId, platformId: el.dataset.platform'), '应把 gameId 与大区一并传给概览');
  assert.ok(live.includes('renderOpggGameDetail(norm, holder)'), '实时浮窗保持两参调用');
});

ok('复盘填曲线页, 事件页单独填', () => {
  assert.ok(review.includes("detail.querySelector('[data-pane=\"curve\"]')"), '应定位曲线 pane');
  assert.ok(review.includes("detail.querySelector('[data-pane=\"events\"]')"), '应定位事件 pane');
  assert.ok(review.includes('if (curvePane) { curvePane.innerHTML = \'\'; curvePane.appendChild(box); }'), '曲线页应清空后放复盘块');
  assert.ok(review.includes('else detail.appendChild(box)'), '没有 pane 时退回老行为');
});

// ---------- 运行时: 数据页矩阵 ----------
const matrixSrc = hex.slice(hex.indexOf('const OGD_POS_ORDER'), hex.indexOf('function renderOpggGameDetail'));
const mctx = vm.createContext({
  console,
  cachedSummoner: { puuid: 'me' },
  champNumMap: { 1: { id: 'Annie', name: '黑暗之女' }, 2: { id: 'Olaf', name: '狂战士' }, 3: { id: 'Galio', name: '正义巨像' } },
  champImg: id => 'champ/' + id + '.png',
  placeholder: () => 'ph.png',
  POS_MAP: { TOP: '上单', JUNGLE: '打野', MIDDLE: '中单', BOTTOM: '下路', UTILITY: '辅助' },
  getName: p => p.name,
  escapeHtml: s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
  runePageCardHtml: p => (p.perkIds && p.perkIds.length ? '<div class="rune-pop-card">card</div>' : '')
});
vm.runInContext(matrixSrc, mctx, { filename: 'hex.tabs.js' });

const mk = (name, teamId, position, o) => Object.assign({
  puuid: name, name, teamId, position, championId: 1, k: 1, d: 1, a: 1, dmg: 1000, gold: 1000,
  cs: 100, level: 10, visionScore: 10, wardsPlaced: 1, wardsKilled: 0, dmgTaken: 1000,
  physDmg: 500, magicDmg: 500, trueDmg: 0, mitigated: 0, healing: 0, allyHeal: 0, shielding: 0, win: teamId === 100
}, o);

const buildNorm = () => {
  const blue = [
    mk('b-top', 100, 'TOP', { k: 5, d: 2, a: 3 }),
    mk('b-jug', 100, 'JUNGLE', { k: 3, d: 6, a: 8 }),
    mk('b-mid', 100, 'MIDDLE', { k: 9, d: 1, a: 4 }),
    mk('b-adc', 100, 'BOTTOM', { k: 7, d: 3, a: 5 }),
    mk('b-sup', 100, 'UTILITY', { k: 1, d: 4, a: 12, visionScore: 55, wardsPlaced: 18, wardsKilled: 5, allyHeal: 3000 })
  ];
  const red = [
    mk('r-top', 200, 'TOP', { k: 2, d: 5, a: 2, win: false }),
    mk('r-jug', 200, 'JUNGLE', { k: 1, d: 7, a: 3, win: false }),
    mk('r-mid', 200, 'MIDDLE', { k: 3, d: 6, a: 4, win: false }),
    mk('r-adc', 200, 'BOTTOM', { k: 2, d: 8, a: 2, win: false }),
    mk('r-sup', 200, 'UTILITY', { k: 0, d: 9, a: 6, visionScore: 30, win: false })
  ];
  const participants = blue.concat(red);
  const teams = { 100: blue, 200: red };
  return { norm: { participants, dur: 1800, teamsObj: {} }, teams, tids: ['100', '200'] };
};
const rating = () => 5;
// 1.6.27 起行上带分组 class (<tr class="ogd-mx-row mx-basic">), 不能再用 '<tr>' 硬切
const rowOf = (html, label) => html.split(/<tr[^>]*>/).find(r => r.includes('>' + label + '<'));

ok('矩阵列出 10 个玩家列 + 五组指标', () => {
  const { norm, teams, tids } = buildNorm();
  const html = mctx.ogdMatrixHtml(norm, { teams, tids, rating });
  assert.strictEqual((html.match(/class="ogd-mx-col/g) || []).length, 10, '应有 10 列');
  for (const g of ['基础', '输出', '生存', '经济', '视野']) assert.ok(html.includes('>' + g + '<'), '缺少分组: ' + g);
  for (const label of ['评分', 'KDA', '参团率', '总伤害', '队内伤害占比', '视野得分', '分均补刀']) {
    assert.ok(html.includes('>' + label + '<'), '缺少指标: ' + label);
  }
});

ok('死亡行按"越低越好"标最优', () => {
  const { norm, teams, tids } = buildNorm();
  const html = mctx.ogdMatrixHtml(norm, { teams, tids, rating });
  const row = rowOf(html, '死亡');
  assert.ok(row, '应能找到死亡行');
  const cells = row.match(/<td class="ogd-mx-cell[^"]*">\d+<\/td>/g);
  assert.ok(cells, '死亡行应有单元格');
  // 蓝色中单 1 死最少 → 高亮; 红色辅助 9 死最多 → 不高亮
  const topCells = cells.filter(c => c.includes('is-top'));
  assert.strictEqual(topCells.length, 1, '死亡行只应有一个最优');
  assert.ok(topCells[0].includes('>1<'), '最优应是 1 死的玩家, 实际 ' + topCells[0]);
});

ok('全 0 的行不标最优 (没有"0 排眼最佳")', () => {
  const { norm, teams, tids } = buildNorm();
  // 除辅助外所有人的 wardsKilled 置 0, 但排眼行仍有一人非 0 → 正常; 这里把所有人置 0
  for (const p of norm.participants) p.wardsKilled = 0;
  htmlless: {
    const html = mctx.ogdMatrixHtml(norm, { teams, tids, rating });
    const row = rowOf(html, '排眼');
    assert.ok(!row.includes('is-top'), '全 0 行不应有最优标记');
  }
});

ok('参团率按本队击杀数算', () => {
  const { norm, teams, tids } = buildNorm();
  const html = mctx.ogdMatrixHtml(norm, { teams, tids, rating });
  // 蓝队击杀 5+3+9+7+1=25, 中单 9+4=13 → 52%
  const row = rowOf(html, '参团率');
  assert.ok(row.includes('52%'), '中单参团率应为 52%, 行内容: ' + row.slice(0, 200));
});

ok('自己的列有 is-me', () => {
  const { norm, teams, tids } = buildNorm();
  norm.participants[0].puuid = 'me';
  const html = mctx.ogdMatrixHtml(norm, { teams, tids, rating });
  assert.strictEqual((html.match(/ogd-mx-col is-me/g) || []).length, 1, '应只有一列标自己');
});

// ---------- 运行时: 符文页 ----------
ok('符文页铺开 10 人, 缺数据的人给明确提示', () => {
  const { norm, teams, tids } = buildNorm();
  norm.participants.forEach((p, i) => { if (i < 8) p.perkIds = [8010, 9111]; });
  const html = mctx.ogdRunesHtml(norm, { teams, tids });
  assert.strictEqual((html.match(/class="ogd-rune-cell/g) || []).length, 10, '应有 10 个符文格');
  assert.strictEqual((html.match(/rune-pop-card/g) || []).length, 8, '8 人应有符文卡');
  assert.strictEqual((html.match(/该局没有符文数据/g) || []).length, 2, '2 人应提示无数据');
  assert.ok(html.includes('蓝队') && html.includes('红队'), '应按队伍分组');
});

// ---------- 运行时: 事件页 ----------
const evSrc = review.slice(review.indexOf('const OGD_MONSTER_CN'), review.indexOf('async function renderGameReview'));
const ectx = vm.createContext({
  console,
  champNumMap: { 1: { id: 'Annie', name: '黑暗之女' }, 2: { id: 'Olaf', name: '狂战士' } },
  champImg: id => 'champ/' + id + '.png',
  poroIcon: n => '<svg class="pi pi-' + n + '"></svg>',
  escapeHtml: s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
});
vm.runInContext(evSrc, ectx, { filename: 'review.events.js' });

const makeP = (name, teamId, championId, puuid) => ({ name, teamId, championId, puuid });
const norms = {
  participants: [makeP('甲', 100, 1, 'p1'), makeP('乙', 100, 2, 'p2'), makeP('丙', 200, 2, 'p3')]
};
const pidPuuid = { 1: 'p1', 2: 'p2', 3: 'p3' };

ok('击杀事件写中文, 首次击杀带一血角标', () => {
  const first = { t: 3.5, kind: 'kill', team: 100, killer: 1, victim: 3, assists: [] };
  const chart = { evts: [first], firstKill: first };
  const html = ectx.ogdEventTimelineHtml(norms, chart, pidPuuid);
  assert.ok(html.includes('03:30'), '应有 03:30 时间戳, 实际: ' + html.slice(0, 200));
  assert.ok(html.includes('<b>甲</b>') && html.includes('击杀') && html.includes('<span>丙</span>'), '击杀文案应含双方玩家');
  assert.ok(html.includes('一血'), '首杀应带一血角标');
  assert.ok(!html.includes('undefined'), '不能出现 undefined');
});

ok('龙/塔/水晶换成中文 + 顶部统计', () => {
  const chart = {
    evts: [
      { t: 9, kind: 'monster', team: 100, monster: 'DRAGON', sub: 'FIRE_DRAGON', killer: 2 },
      { t: 12, kind: 'monster', team: 200, monster: 'BARON_NASHOR', sub: '', killer: 3 },
      { t: 15, kind: 'building', team: 100, building: 'TOWER_BUILDING', tower: 'OUTER_TURRET', killer: 1 },
      { t: 18, kind: 'building', team: 200, building: 'INHIBITOR_BUILDING', tower: '', killer: 3 }
    ],
    firstKill: null
  };
  const html = ectx.ogdEventTimelineHtml(norms, chart, pidPuuid);
  assert.ok(html.includes('小龙(火)'), '龙应带属性');
  assert.ok(html.includes('大龙'), '大龙应中文');
  assert.ok(html.includes('一塔') && html.includes('水晶'), '建筑应中文');
  assert.ok(/小龙\(火\)/.test(html) && html.includes('蓝方') && html.includes('红方'), '应标阵营');
  // 统计: 塔 1:0, 龙 1:0, 大龙 0:1
  assert.ok(html.includes('关键事件'), '应有头部');
  assert.ok(/ogd-ev-sum/.test(html), '应有统计项');
});

ok('没有事件时给空态而不是空白', () => {
  const html = ectx.ogdEventTimelineHtml(norms, { evts: [] }, pidPuuid);
  assert.ok(html.includes('ogd-empty'), '应返回空态');
});

ok('CSS 补齐了标签/矩阵/符文/事件四组样式', () => {
  for (const sel of ['.ogd-tabs', '.ogd-pane.is-on', '.ogd-matrix', '.ogd-mx-cell.is-top', '.ogd-rune-grid', '.ogd-ev-list']) {
    assert.ok(css.includes(sel), '缺少样式: ' + sel);
  }
});

// 1.6.27: 数据页原来是整片黑字, 分不出重点。按指标组上色 (五个组各一个 --data-* 语义色),
// 死亡行是"越低越好"的负面指标, 不跟基础组共用蓝色。
ok('矩阵按指标组带色板 class, 死亡行单独标红', () => {
  const { norm, teams, tids } = buildNorm();
  const html = mctx.ogdMatrixHtml(norm, { teams, tids, rating });
  for (const cls of ['mx-basic', 'mx-out', 'mx-survive', 'mx-gold', 'mx-vision']) {
    assert.ok(html.includes(cls), '缺少分组色板 class: ' + cls);
  }
  const deathTag = html.match(/<tr class="([^"]*)">\s*<td class="ogd-mx-label">死亡<\/td>/);
  assert.ok(deathTag, '应能找到死亡行');
  assert.ok(deathTag[1].includes('mx-death'), '死亡行应带 mx-death, 实际 ' + deathTag[1]);
  // 死亡行若同时带基础组色, 得靠 CSS 顺序压过 mx-basic (见下一条用例)
  assert.ok(deathTag[1].includes('mx-basic'), '死亡仍属于基础组');
  // 分组抬头也要跟着分组走色, 否则标题和内容对不上号
  assert.ok(/<tr class="ogd-mx-group mx-out">/.test(html), '输出分组抬头应带 mx-out');
});

ok('五组颜色都取自分类色环令牌, 不新增硬编码色值', () => {
  // 只截取 1.6.27 这段色板规则, 不然会把文件后面别的组件的 --data-* 用法一起算进来
  const from = css.indexOf('1.6.27: 数据页整片黑字');
  const to = css.indexOf('/* 符文页: 10 人完整符文卡');
  assert.ok(from > 0 && to > from, '找不到 1.6.27 色板规则的边界');
  const block = css.slice(from, to);
  for (const g of ['mx-basic', 'mx-out', 'mx-survive', 'mx-gold', 'mx-vision', 'mx-death']) {
    assert.ok(block.includes('tr.' + g + ' .ogd-mx-cell'), '缺少样式: ' + g);
  }
  // --cat-* 是 v4.css 里亮/暗两套的 6 色分类环; --data-violet 在浅色下等于 --data-blue,
  // 用它会跟基础组撞色 (1.6.27 实测过一版才发现)
  for (const token of ['var(--cat-blue)', 'var(--cat-rose)', 'var(--cat-teal)', 'var(--cat-amber)', 'var(--cat-violet)', 'var(--negative)']) {
    assert.ok(block.includes(token), '应使用主题令牌: ' + token);
  }
  // 只查真正被用作颜色值的写法, 注释里解释"为什么不用它"不算违规
  assert.ok(!/color:\s*var\(--data-violet\)/.test(block), '不该再用 --data-violet (浅色下与蓝色同值)');
  // 顺序: mx-death 的规则必须排在 mx-basic 之后, 否则同样特异性下被蓝色盖掉
  assert.ok(block.indexOf('tr.mx-death') > block.indexOf('tr.mx-basic'), 'mx-death 需排在 mx-basic 之后');
  // is-top 不再把颜色统一改成 accent —— 组色要留着
  const top = css.match(/\.ogd-mx-cell\.is-top\s*\{([^}]*)\}/);
  assert.ok(top && !/var\(--accent\)/.test(top[1]), 'is-top 不该覆盖组色');
  assert.ok(/font-weight:\s*800/.test(top[1]), '最优值应加粗');
});
// 所以符文网格改成固定 5 列; 窄窗口才退回自适应。
ok('符文网格固定 5 列, 一队一行不折行', () => {
  const first = css.match(/\.ogd-rune-grid\s*\{([^}]*)\}/);
  assert.ok(first, '缺少符文网格主规则');
  assert.ok(/grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/.test(first[1]),
    '符文网格应为固定 5 列');
  assert.ok(!/auto-fill/.test(first[1]), '主规则里不该再留 auto-fill');
});

ok('窄窗口下符文网格退回自适应, 不把文案挤成竖线', () => {
  const m = css.match(/@media\s*\(max-width:\s*1180px\)\s*\{[\s\S]{0,200}?\.ogd-rune-grid\s*\{[^}]*\}/);
  assert.ok(m, '缺少窄窗口媒体查询');
  assert.ok(/auto-fill/.test(m[0]), '窄窗口应允许折行');
});

// 五列并排需要整页够宽: 主窗口默认宽必须 ≥ 1400, 且要按屏幕工作区收窄, 不能撑出屏幕。
ok('主窗口默认宽够 5 列并排, 且按屏幕工作区收窄', () => {
  const mainSrc = fs.readFileSync('main/index.js', 'utf8');
  assert.ok(/let defWinW = 1440/.test(mainSrc), '默认宽应为 1440');
  assert.ok(/workAreaSize/.test(mainSrc), '应按工作区尺寸收窄');
  assert.ok(/Math\.min\(1440,\s*Math\.max\(900,\s*wa\.width/.test(mainSrc), '宽度需 clamp 在 [900, 1440]');
  assert.ok(/width:\s*defWinW,\s*height:\s*defWinH/.test(mainSrc), '窗口应使用算出来的尺寸');
});

// 1.6.28: 表格拉满 100% 宽时, table-layout:auto 会把剩余宽度全给没有定宽的"指标"列
// (实测 1166px 里它独占 480px), 10 列数字被挤成右边一小条。改 fixed 布局才行。
ok('矩阵改成 fixed 布局, 指标列定宽、玩家列均分', () => {
  const rule = css.match(/\.ogd-matrix\s*\{([^}]*)\}/);
  assert.ok(rule, '缺少 .ogd-matrix 主规则');
  assert.ok(/table-layout:\s*fixed/.test(rule[1]), '必须用 fixed 布局, 否则指标列会吃掉全部余量');
  assert.ok(/min-width:\s*760px/.test(rule[1]), '窄窗口应横向滚动而不是把列压到字都放不下');

  const label = css.match(/\.ogd-mx-label\s*\{([^}]*)\}/);
  assert.ok(label, '缺少 .ogd-mx-label 规则');
  assert.ok(/width:\s*104px/.test(label[1]), '指标列应定宽');
  assert.ok(/position:\s*sticky/.test(label[1]), '横向滚动时指标列要钉在左边');

  // 玩家列不能再写死宽度 —— 写死 46px 正是"挤在右边"的直接原因
  const col = css.match(/\.ogd-mx-col\s*\{([^}]*)\}/);
  assert.ok(col, '缺少 .ogd-mx-col 规则');
  assert.ok(/width:\s*auto/.test(col[1]), '玩家列应交由 fixed 布局均分');
  assert.ok(!/\.ogd-mx-col\s*\{[^}]*46px/.test(css), '玩家列不该再写死 46px 宽');
});

ok('数据页按 蓝队/红队 分段, 队边界有分隔线', () => {
  const { norm, teams, tids } = buildNorm();
  const html = mctx.ogdMatrixHtml(norm, { teams, tids, rating });
  const head = html.match(/<tr class="ogd-mx-team">[\s\S]*?<\/tr>/);
  assert.ok(head, '缺少阵营抬头行');
  assert.ok(head[0].includes('蓝队') && head[0].includes('红队'), '两队抬头都要有');
  const spans = [...head[0].matchAll(/colspan="(\d+)"/g)].map(m => Number(m[1]));
  const sizes = tids.map(t => (teams[t] || []).length);
  assert.deepStrictEqual(spans, sizes, '抬头 colspan 应等于各队人数');
  // 抬头要跨满整张表: 各队人数之和 = 玩家列数
  assert.strictEqual(spans.reduce((a, b) => a + b, 0), 10, '抬头应覆盖全部 10 列');
  // 第二队第一列的左边要竖一道分隔线, 否则 10 列糊成一片
  assert.ok(/class="ogd-mx-col[^"]*is-team-start"/.test(html), '红队首列表头应带 is-team-start');
  // 每个指标行都要恰好一个"队首"单元格, 否则分隔线断断续续
  const metricRows = (html.match(/class="ogd-mx-row /g) || []).length;
  const teamStartCells = (html.match(/class="ogd-mx-cell[^"]*is-team-start"/g) || []).length;
  assert.ok(metricRows > 20, '指标行数异常: ' + metricRows);
  assert.strictEqual(teamStartCells, metricRows, '每行应有一列作为队首');
  assert.ok(css.includes('.ogd-matrix .is-team-start { border-left:'), '缺少队分隔线样式');
});

ok('阵营抬头按队色区分, 且不会把两队都认成蓝队', () => {
  const { norm, teams, tids } = buildNorm();
  const html = mctx.ogdMatrixHtml(norm, { teams, tids, rating });
  // tids 是字符串 "100"/"200", 直接 === 200 会全落进蓝队分支 (1.6.28 首版实际踩到)
  assert.ok(/class="ogd-mx-team-head t-blue/.test(html), '蓝队抬头应用蓝队色');
  assert.ok(/class="ogd-mx-team-head t-red/.test(html), '红队抬头应用红队色');
  assert.ok(css.includes('.ogd-mx-team-head.t-red { color: var(--cat-rose); }'), '红队抬头应有红队色样式');
});

console.log('\nPASS ' + pass + ' cases');
