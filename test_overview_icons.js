'use strict';
// 1.6.93 回归: 对局详情「概览」页按参考图补齐图标化 + 能力图放大, 同时移除概览符文列。
// 全部是静态断言 —— 概览渲染依赖大量全局 DOM/图标函数, 全量 vm 化成本过高,
// 这里钉死的是"接线还在 / 结构没退化", 视觉效果另由 gen_overview_preview.js 截图核对。
const assert = require('assert');
const fs = require('fs');

const hex = fs.readFileSync('renderer/js/hex.js', 'utf8');
const css = fs.readFileSync('renderer/css/style.css', 'utf8');
const home = fs.readFileSync('renderer/js/home.js', 'utf8');
let pass = 0;
const ok = (name, fn) => { fn(); pass++; console.log('ok ' + pass + ' - ' + name); };

// ---------- 1) 技能释放列: 真图标, 不是纯文字格子 ----------
ok('技能释放列渲染英雄 Q/W/E/R 图标占位 + 召唤师技能图标', () => {
  assert.ok(hex.includes('data-cast-cell='), '概览应有可异步补图标的技能列容器');
  assert.ok(hex.includes('ak-cast-ph'), '首屏应有字母占位 (不阻塞渲染)');
  assert.ok(hex.includes('ak-cast-img'), '应输出技能 <img>');
  assert.ok(hex.includes('ssUrlById'), '召唤师技能图标应由 spellMap 拼 URL, 不是文字');
});

ok('英雄技能图标异步补渲染: 按 key 去重 + 缓存 + 只替换占位', () => {
  assert.ok(hex.includes("typeof lolAPI.getChampionDetail === 'function'"), '应走 champion detail 接口');
  assert.ok(hex.includes('window.__akChampSpells'), '应有跨对局缓存, 10 人同英雄只拉一次');
  assert.ok(hex.includes('new Set(cells.map(el => el.dataset.champ)'), '应按英雄 key 去重');
  assert.ok(hex.includes('ph.replaceWith(img)'), '拉到后应只替换占位, 不重绘整行');
  assert.ok(hex.includes("/img/spell/${full}"), '图标 URL 应来自 champion detail 的 image.full');
});

ok('技能释放次数仍来自实测字段 (文字改图标不能把数据也丢了)', () => {
  assert.ok(home.includes('castFieldsOf(p)'), 'normalizeGame 仍映射 casts');
  assert.ok(home.includes('src.spell1Casts') && home.includes('src.spell4Casts'), 'Q~R 次数仍在');
  assert.ok(home.includes('src.summoner1Casts') && home.includes('src.summoner2Casts'), '召唤师技能次数仍在');
});

// ---------- 2) 信号列: 6 个彩色 SVG 符号, 不是纯文字 ----------
ok('信号列用内联 SVG 图标 (不依赖 CDN), 6 类覆盖 14 种 ping', () => {
  assert.ok(hex.includes('const PING_SVG'), '应有内联 SVG 符号表');
  assert.ok(hex.includes('const PING_GROUPS'), '应有 6 类图标分组');
  assert.ok(hex.includes('<svg viewBox="0 0 16 16"'), '应输出内联 SVG 而非 <img>');
  assert.ok(hex.includes('ak-ping-ico'), '图标容器应存在');
  // 6 组覆盖实测 14 种, 逐一核对 key 名
  const seg = hex.slice(hex.indexOf('const PING_GROUPS'), hex.indexOf('const PING_SVG'));
  for (const k of ['onMyWay', 'push', 'allIn', 'command', 'basic', 'enemyMissing',
    'getBack', 'retreat', 'assistMe', 'hold', 'danger',
    'needVision', 'enemyVision', 'visionCleared']) {
    assert.ok(seg.includes("'" + k + "'"), '分组应覆盖 ' + k);
  }
});

ok('信号图标有固定语义色 + 深色底衬 (浅色主题也清晰)', () => {
  assert.ok(hex.includes('--ping-c:'), '应逐格注入语义色变量');
  assert.ok(css.includes('.ak-ping-ico svg'), '应有 SVG 着色规则');
  assert.ok(/\.ak-ping-ico \{[^}]*background: #171a21/.test(css), '图标应有深色底衬');
  assert.ok(css.includes('.ak-ping-cell.is-zero'), '0 次的图标应淡出但仍占位对齐');
});

// ---------- 3) 概览移除符文列, 独立符文页保留 ----------
ok('概览不再渲染符文列, 符文页照常完整', () => {
  assert.ok(!hex.includes('ak-runeslot'), 'playerRow 不应再有符文容器');
  assert.ok(!hex.includes('ak-c-runes'), '列头不应再有「符文」');
  assert.ok(hex.includes('function ogdRunesHtml(') && hex.includes('data-pane="runes"'),
    '独立符文页仍在, 用户仍可一次看全 10 人符文');
});

// ---------- 4) 能力图放大 + 六角能力名 ----------
ok('雷达图画布放大到 136px, 六角均有中文标签', () => {
  assert.ok(hex.includes('viewBox="0 0 136 136" width="136" height="136"'), '画布应放大到 136px');
  assert.ok(hex.includes('ak-radar-lbl'), '应输出角标签');
  assert.ok(hex.includes('ak-radar-spoke'), '应有六条轴线便于对应角度');
  assert.ok(css.includes('.ak-radar-lbl'), '角标签应有样式');
  assert.ok(/\.ak-radarwrap \{[^}]*flex: 0 0 196px/.test(css), '列宽应容纳放大后的雷达');
  assert.ok(/\.ak-rowmain \{[^}]*min-height: 140px/.test(css), '行高应同步加高, 不然内容被裁');
});

// ---------- 5) 浅色主题强化图标对比度 ----------
ok('强化词条图标加大到 18px + 固定深色底 + 稀有度描边', () => {
  assert.ok(/\.ak-aug img \{[^}]*width: 18px/.test(css), '图标应 18px (原来 12px 太淡)');
  assert.ok(/\.ak-aug img \{[^}]*background: #171a21/.test(css), '应有深色底衬');
  assert.ok(/\.ak-aug\[data-r\] img \{[^}]*box-shadow/.test(css), '稀有度应叠描边');
});

// ---------- 6) 1.6.94: 数据条与统计同列 + 稀有度/成就标签分色 ----------
ok('「视野/补刀/经济」并进数据条列, 不再单独占列', () => {
  assert.ok(!hex.includes('ak-stats'), 'playerRow 不应再有独立统计列');
  assert.ok(!hex.includes('ak-c-stats'), '列头不应再有独立的「视野/补刀/经济」格');
  assert.ok(hex.includes('ak-sbar-x'), '三项应作为数据条的右侧小格');
  assert.ok(!css.includes('.ak-stats {'), '独立统计列样式应一并移除');
  assert.ok(/\.ak-bars \{[^}]*flex: 0 0 252px/.test(css), '合并列宽应容纳五项');
  assert.ok(/\.ak-row, \.ak-colhead \{[^}]*min-width: 1150px/.test(css), '整行最小宽度应随之收窄');
});

ok('强化词条按稀有度分色 (白银/黄金/棱彩)', () => {
  assert.ok(css.includes('.ak-aug[data-r="白银"]'), '白银应有独立色');
  assert.ok(css.includes('.ak-aug[data-r="黄金"]'), '黄金应有独立色');
  assert.ok(css.includes('.ak-aug[data-r="棱彩"]'), '棱彩应有独立色');
});

ok('成就标签按类型分色, 不再统一金色', () => {
  for (const k of ['is-first', 'is-multi', 'is-penta', 'is-vision', 'is-cc', 'is-mit', 'is-heal']) {
    assert.ok(css.includes('.ak-feat.' + k), '应有 ' + k + ' 配色');
  }
  assert.ok(!hex.includes("'is-gold'"), '旧的单一金色 class 应已全部替换');
  assert.ok(hex.includes("tags.push([`控制 ${Math.round(p.ccTime)}s`, 'is-cc'])"), '控制应归紫色');
  assert.ok(hex.includes("tags.push([`减伤 ${fmtNum(p.mitigated)}`, 'is-mit'])"), '减伤应归蓝色');
});

console.log('\nPASS ' + pass + ' cases');
