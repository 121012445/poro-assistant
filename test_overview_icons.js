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

// 1.6.99: 国服 SGP 的 basicPings 从来不上报, 一局里三五个人信号是 0 次属于常态,
// 原来整格换成「—」看着像缺数据 —— 改成一律画满 6 格。
ok('信号为 0 的行也画满 6 格, 不用「—」占位', () => {
  assert.ok(!hex.includes('ak-ping-none'), '不应再有「—」占位');
  assert.ok(!hex.includes('if (!pg.total) return'), '不应在 total 为 0 时提前返回整格');
  assert.ok(hex.includes('本局没有任何信号记录'), '0 次应给出说明性 tooltip');
  assert.ok(/\.ak-ping-cell\.is-zero \{[^}]*opacity/.test(css), '0 次的格子应淡出');
});

ok('「全是 0」和「根本没这些字段」要分开: 前者出列, 后者不出列', () => {
  assert.ok(home.includes('hasOwnProperty.call(src, field)'), 'pingFieldsOf 应按字段名判断是否存在');
  assert.ok(home.includes('let known = false'), '应记录报文里有没有信号字段');
  assert.ok(hex.includes('p.pings.total > 0 || p.pings.known'), '整列是否出现按 known 判断, 不按总和');
});

// ---------- 3) 概览移除符文列, 独立符文页保留 ----------
ok('概览不再渲染符文列, 符文页照常完整', () => {
  assert.ok(!hex.includes('ak-runeslot'), 'playerRow 不应再有符文容器');
  assert.ok(!hex.includes('ak-c-runes'), '列头不应再有「符文」');
  assert.ok(hex.includes('function ogdRunesHtml(') && hex.includes('data-pane="runes"'),
    '独立符文页仍在, 用户仍可一次看全 10 人符文');
});

// ---------- 4) 1.6.97: 能力图 = 参考图的五边形五项, 每角「名称 + 真实数值」 ----------
ok('能力图是五边形, 五项分别是 参团/分均输出/分均承伤/输出转化/承伤转化', () => {
  const seg = hex.slice(hex.indexOf('const RADAR_AXES'), hex.indexOf('const radarMax'));
  for (const name of ['参团', '分均输出', '分均承伤', '输出转化', '承伤转化']) {
    assert.ok(seg.includes("'" + name + "'"), '应包含能力 ' + name);
  }
  assert.ok(hex.includes('Math.PI * 2 / N') && hex.includes('N = 5'), '应按 5 等分画角');
  assert.ok(hex.includes('const VBW = 220, VBH = 156'), '画布应容得下两侧文字');
  assert.ok(hex.includes('ak-radar-val'), '每个角都要输出数值, 不只是名称');
  assert.ok(css.includes('.ak-radar-val'), '数值应有独立样式');
  assert.ok(/\.ak-radarwrap \{[^}]*flex: 0 0 220px/.test(css), '列宽应容纳五角标签');
});

ok('能力图不再用「占全场最高」的六边形, 转化率按参考图口径可复算', () => {
  assert.ok(!hex.includes("['dmg', '伤害'], ['dmgTaken', '承伤']"), '旧的六维原始值口径应已移除');
  assert.ok(hex.includes('takenConv') && hex.includes('dmgConv'), '应输出两项转化率');
  assert.ok(hex.includes("conv(p.dmgTaken, sumTaken)"), '承伤转化 = 承伤占队比 ÷ 经济占队比');
  assert.ok(hex.includes('0.12 + 0.88 * Math.min(1'), '形状归一应留 12% 下限, 顶点不塌到圆心');
  assert.ok(!hex.includes('radarPcts'), '旧的旁挂百分比应已移除');
});

// ---------- 5) 浅色主题强化图标对比度 ----------
ok('强化词条图标加大到 18px + 固定深色底 + 稀有度描边', () => {
  assert.ok(/\.ak-aug img \{[^}]*width: 18px/.test(css), '图标应 18px (原来 12px 太淡)');
  assert.ok(/\.ak-aug img \{[^}]*background: #171a21/.test(css), '应有深色底衬');
  assert.ok(/\.ak-aug\[data-r\] img \{[^}]*box-shadow/.test(css), '稀有度应叠描边');
});

// ---------- 6) 1.6.94 / 1.6.96: 六项数据竖排同一列 + 稀有度/成就标签分色 ----------
ok('伤害/承伤/治疗/视野/补刀/经济 六项竖排同一列, 每项各有条长与占队比', () => {
  assert.ok(!hex.includes('ak-stats'), 'playerRow 不应再有独立统计列');
  assert.ok(!hex.includes('ak-c-stats'), '列头不应再有独立的「视野/补刀/经济」格');
  for (const k of ['伤害', '承伤', '治疗', '视野', '补刀', '经济']) {
    assert.ok(hex.includes(`statBar('${k}'`), '六项都应走同一个 statBar 行');
  }
  assert.ok(!hex.includes('ak-sbar-x'), '1.6.94 的右侧小格应已移除 (数值被拆成两段)');
  assert.ok(hex.includes('class="ak-sbar-top"'), '每项应为「标签|数值|占比」+ 下方整宽条的两行结构');
  assert.ok(/\.ak-bars \{[^}]*flex: 0 0 148px/.test(css), '六行竖排后列宽应收到 148px');
  assert.ok(hex.includes("const wFmt = v => (v >= 10000"), '上万数据按参考图用「万」');
  assert.ok(/\.ak-sbar-t em \{[^}]*clip-path: polygon/.test(css), '条右端应有箭头尖 (参考图形状)');
  assert.ok(/\.ak-row, \.ak-colhead \{[^}]*min-width: 1276px/.test(css), '整行最小宽度应随五边形列宽调整');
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

// ---------- 7) 1.6.95: 属性面板列 (数据来自 DETAILS 时间轴最后一帧) ----------
ok('属性面板紧跟强化词条/技能装备之前 (与参考图同位), LCU 对局不渲染', () => {
  assert.ok(hex.indexOf('${panelCell(idx)}') > hex.indexOf('data-aug-cell'), '面板应在强化词条之后');
  assert.ok(hex.indexOf('${panelCell(idx)}') < hex.indexOf('<div class="ak-mid">'), '面板应在技能/装备之前');
  assert.ok(hex.includes('HEX_PANEL_FIELDS'), '应有六项面板字段表');
  assert.ok(hex.includes('data-panel-cell='), '应有可异步补渲染的面板容器');
  assert.ok(hex.includes('const panelOn = !!(options && options.withTimeline'), '只有 SGP 时间轴对局才出该列');
  assert.ok(hex.includes('<span class="ak-c-panel">属性面板</span>'), '列头应存在');
  assert.ok(/\.ak-c-panel \{[^}]*flex: 0 0 152px/.test(css) && /\.ak-panel \{[^}]*flex: 0 0 152px/.test(css), '列宽应一致');
  assert.ok(hex.indexOf('<span class="ak-c-panel">属性面板</span>') < hex.indexOf('<span class="ak-c-mid">技能 / 装备</span>'), '列头顺序应与行内一致');
});

ok('面板数据取自 frames 最后一帧的 championStats', () => {
  assert.ok(hex.includes("frames[frames.length - 1]"), '应取时间轴最后一帧');
  assert.ok(hex.includes('last.participantFrames'), '应从 participantFrames 取');
  assert.ok(hex.includes('championStats'), '应读 championStats');
  assert.ok(hex.includes('const statOf = id => (pf[id] && pf[id].championStats)'), '按 participantId 取该玩家面板');
});

// ---------- 8) 1.6.98: 面板照参考图改成「血量/蓝量横条 + 2×3 图标网格」 ----------
ok('血量/蓝量取最后一帧的 当前值/上限, 不是满血上限', () => {
  assert.ok(hex.includes('s.health, s.healthMax'), '血量应读 health / healthMax');
  assert.ok(hex.includes('s.power, s.powerMax'), '蓝量应读 power / powerMax');
  assert.ok(hex.includes('is-hp') && hex.includes('is-mp'), '两条应有独立配色 class');
  assert.ok(hex.includes('const pct = m > 0 ? Math.min(100, c / m * 100) : 0'), '条长 = 当前值占上限');
  assert.ok(hex.includes('fmtNum(c)} / ${fmtNum(m)'), '条内应写「当前 / 上限」');
  assert.ok(/\.ak-vbar\.is-hp em \{/.test(css) && /\.ak-vbar\.is-mp em \{/.test(css), '血条绿 / 蓝条蓝应有样式');
});

ok('数值网格 2 列 × 3 行, 每格带图标, 攻速除以 100', () => {
  assert.ok(/\.ak-pgrid \{[^}]*grid-template-columns: 1fr 1fr/.test(css), '网格应两列');
  assert.ok(hex.includes('${poroIcon(icon)}'), '每格应带图标');
  assert.ok(hex.includes("['attackSpeed', '攻速', 'zap', v => (v / 100).toFixed(2)]"), '攻速按百分之一单位换算');
  for (const k of ['攻击', '法强', '护甲', '魔抗', '攻速', '移速']) {
    assert.ok(hex.includes(`'${k}'`), '网格应含 ' + k);
  }
  assert.ok(!hex.includes("['healthMax', '生命']"), '生命已挪到横条, 网格里不应再有一格');
});

// ---------- 9) 1.6.98: ID 区照参考图重排 ----------
ok('名字独占一行, KDA 单独一行用斜杠分隔', () => {
  assert.ok(hex.includes('class="ak-kdarow"'), '应有独立的 KDA 行');
  assert.ok(/\.ak-kda i \{[^}]*font-style: normal/.test(css), '斜杠应是普通字符, 不是斜体');
  assert.ok(hex.includes('<b class="ak-k">${p.k}</b><i>/</i>'), 'K/D/A 之间应有斜杠');
  const nameRow = hex.slice(hex.indexOf('class="ak-name-row"'), hex.indexOf('class="ak-kdarow"'));
  assert.ok(!nameRow.includes('ak-opsc'), '评分徽章应移出名字行, 别再和名字抢宽度');
  assert.ok(!nameRow.includes('ak-picon'), '名字行不再挂 16px 小头像');
  assert.ok(/\.ak-namecol \{[^}]*flex: 1 1 230px/.test(css), 'ID 列应加宽到 230px');
  assert.ok(/\.ak-row, \.ak-colhead \{[^}]*min-width: 1276px/.test(css), '整行最小宽度应随之调整');
});

ok('DETAILS 走共享缓存, 概览与曲线页只拉一次', () => {
  assert.ok(hex.includes('window.poroSgpDetails = sgpDetailsCached'), '应暴露共享取数函数');
  const review = fs.readFileSync('renderer/js/review.js', 'utf8');
  assert.ok(review.includes('window.poroSgpDetails'), '复盘页应复用同一份缓存');
  assert.ok(fs.readFileSync('renderer/js/home.js', 'utf8').includes('withTimeline: true, gameId, platformId'), '详情展开应把 gameId/大区传给概览');
});

console.log('\nPASS ' + pass + ' cases');
