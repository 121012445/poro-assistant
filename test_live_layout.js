'use strict';

const assert = require('assert');
const fs = require('fs');

const live = fs.readFileSync('renderer/js/live.js', 'utf8');
const css = fs.readFileSync('renderer/css/style.css', 'utf8');
const html = fs.readFileSync('renderer/index.html', 'utf8');

assert.ok(live.includes('class="lp-team-grid"'), '实时页应使用队伍卡片网格');
assert.ok(live.includes('class="lp-card-head"'), '玩家卡应有大头像信息头');
assert.ok(live.includes('class="lp-inline-stats"'), '玩家卡应在身份区显示近期胜率与 KDA');
assert.ok(live.includes('<details class="live-decision">'), '本局作战计划应默认收起，避免压缩双方战绩');
assert.ok(live.includes('class="ld-summary-plan"'), '收起状态仍应显示一句核心打法');
assert.match(css, /\.lp-team-grid\s*\{[^}]*grid-template-columns:\s*repeat\(5,/s, '宽屏每队应横排 5 张玩家卡');
assert.match(css, /\.lp-champ\s*\{[^}]*width:\s*38px;[^}]*height:\s*38px;/s, '玩家英雄头像应为 38px (再大就挤掉战绩行)');
assert.match(css, /\.ri-card img\s*\{[^}]*width:\s*18px;[^}]*height:\s*18px;/s, '近期战绩英雄图标应为 18px (随行高 24px 一起压缩)');
// 逐场战绩: 两行 (模式 / 日期+胜负) + 右侧独立 KDA 列。单行放不下日期, 而日期是判断
// "这波连败是不是当前的" 的关键; KDA 单独成列才能竖着扫等宽数字。
assert.ok(live.includes('class="ri-body"') && live.includes('class="ri-sub"'), '逐场战绩应为两行结构');
assert.ok(live.includes('class="ri-date"') && live.includes('function formatMatchTime'), '逐场战绩应显示对局日期');
assert.ok(/ts:\s*gj\.gameCreation/.test(live) && /ts:\s*game\.time/.test(live), '两条战绩来源都必须带上对局时间戳');
// 1.5.126 起字号统一走令牌，下限由 9px 提到 10px（--fs-2xs）
assert.match(css, /\.ri-sub\s*\{[^}]*font-size:\s*var\(--fs-2xs\);/s, '日期行字号必须取 --fs-2xs（10px），不得低于 10px');
// 队内占比标签: 伤害/承伤/经济/参团。没有它, 70% 胜率分不出"被带飞"还是"carry 赢"。
assert.ok(live.includes('function liveMetricPills') && live.includes('function teamShareOf'), '玩家卡应显示近 10 场队内占比');
assert.ok(live.includes("'dmg'") && live.includes("'tank'") && live.includes("'gold'") && live.includes("'kp'"), '占比应覆盖伤害/承伤/经济/参团四项');
assert.ok(/teamShareOf\(gj\.participants/.test(live) && /teamShareOf\(game\.participants/.test(live), 'SGP 与 LCU 两条战绩来源都要算占比');
assert.match(css, /\.lp-metric\s*\{[^}]*flex-shrink:\s*0;/s, '占比标签不得被压缩 (压扁后文字会溢出胶囊)');
assert.match(css, /\.lp-profile-line\s*\{[^}]*flex-wrap:\s*wrap;/s, '标签行必须允许折行, 否则窄窗口下会被卡片右边裁掉');
assert.ok(css.includes('.lp-metric-dmg') && css.includes('.lp-metric-kp'), '四类占比应各有一个色相');
// 伤转率 / 视野 / 连胜连败: 前两个补齐 同类参考实现 的信息面, 后一个是 Poro 自己算的势头
assert.ok(live.includes("'dmgGold'") && live.includes("'vision'"), '应显示伤转率与场均视野');
assert.ok(live.includes('function liveStreak') && /连胜|连败/.test(live), '应显示连胜/连败');
assert.ok(css.includes('.lp-metric-dmgGold') && css.includes('.lp-metric-vision'), '伤转/视野应有独立色相');
assert.ok(css.includes('.lp-metric-winstreak') && css.includes('.lp-metric-lossstreak'), '连胜连败应用实心色块与数据标签区分');
// 1.5.142: 作战计划头整体移除 (用户确认没有必要), 省出的 30px 全部让给战绩;
// setLiveHeadPanel 对 slot 缺失有 null 守卫, 决策逻辑保留
assert.ok(!html.includes('id="liveHeadSlot"'), '作战计划头应整体移除 (1.5.142)');
assert.ok(live.includes('function setLiveHeadPanel') && /const slot = document\.getElementById\('liveHeadSlot'\);\s*if \(!slot\) return;/.test(live), 'setLiveHeadPanel 应保留 null 守卫 (slot 已不存在)');
// 行高 24px + 1px 间隙 = 每场 25px, 与 同类参考实现 的 25px 无缝行等价 —— 这是"同尺寸也露 8 场"的唯一来源。
assert.match(css, /\.ri-card\s*\{[^}]*flex:\s*0 0 24px;/s, '战绩行高必须锁在 24px');
assert.match(css, /\.lp-recent\s*\{[^}]*gap:\s*1px;/s, '战绩行间隙必须为 1px');
// 队头 = 阵营色点 + 队名 + 近期胜率 + 全队 KDA; 人数不足时用占位卡撑住 5 列, 不留半屏空白
assert.ok(live.includes('class="lp-team-dot"') && live.includes('class="lp-team-rate'), '队头应显示阵营色点与近期胜率');
assert.ok(live.includes('lp-empty') && live.includes('Array.from({ length: slots }, emptySlot)'), '人数不足时应用占位卡补齐 5 列');
assert.match(css, /\.lp-row:has\(\.ri-card:nth-child\(9\)\)::after/, '战绩溢出时底部应有渐隐提示, 而不是露出被裁断的半行');
assert.match(css, /\.ri-win\s*\{[^}]*background:[^}]*\}/s, '胜局行应整行染色');
assert.match(css, /\.ri-loss\s*\{[^}]*background:[^}]*\}/s, '败局行应整行染色');
assert.match(live, /function recentLimit\(\)\s*\{\s*return 20;\s*\}/,
  '每张玩家卡应提供最近 20 场战绩 (1.5.138 对齐 同类参考实现 信息量, SGP 请求 30 场只存 10 是浪费)');
assert.ok(live.includes('function championUsageHtml') && live.includes('lp-champ-usage'),
  '玩家卡应有最近常用英雄行 (同类参考实现 同款模块)');
assert.match(live, /recent\.length < 20/, 'SGP/LCU 两条战绩来源都要存够 20 场');
assert.match(css, /\.lp-wrap\s*\{[^}]*flex:\s*1;[^}]*overflow:\s*hidden;/s, '两支队伍应共同压缩在实时页可视高度内');
assert.match(css, /\.lp-team\s*\{[^}]*flex:\s*1;[^}]*min-height:\s*0;/s, '两支队伍应各占实时页一半高度');
assert.match(css, /\.lp-recent\s*\{[^}]*overflow-y:\s*auto;/s, '最近 10 场应在玩家卡内部独立滚动');
assert.match(css, /\.ri-card\s*\{[^}]*flex:\s*0 0 24px;/s, '滚动区内每场战绩应保持稳定高度');
assert.match(css, /\.lp-row\s*\{[^}]*background:\s*var\(--bg-card\)/s, '玩家卡应沿用 Poro 的主题卡片色');
assert.ok(css.includes('var(--shadow-soft)'), '实时队伍面板应沿用 Poro 的柔和阴影');
assert.ok(!/grid-template-columns:\s*repeat\([1234],/.test(css.slice(css.indexOf('/* 实时对局：双方上下排列'))), '实时页不得在窄窗口把五人拆成多行');
assert.ok(live.includes('list.length !== 10'), '加载页队伍兜底只能处理完整 10 人，不能误分不完整阵容');
assert.ok(live.includes('index < 5 ? 100 : 200'), '国服加载页缺少 team 字段时应按原始 5/5 顺序分队');
assert.ok(live.includes("phase !== 'ChampSelect'"), '选人阶段必须保留客户端提供的队伍数据，不应用加载页兜底');
assert.ok(live.includes('player.premadeTeamGames || []'), '阵容缓存刷新必须保留共同对局历史，不能清掉组队徽标');
assert.ok(live.includes('livePlayersCache.premadeGroups = finalGroups'), '后台推断完成后必须缓存组队分组');
assert.ok(live.includes('const cachedInferred = inferPremadeGroups'), '命中阵容缓存时必须重新推断组队关系');

// 1.5.140 §22 密度块: 默认 1200×800 窗战绩可见行 5 → 8 (同类参考实现 同几何对齐)
const v4 = fs.readFileSync('renderer/css/v4.css', 'utf8');
assert.match(v4, /22\. 玩家卡密度对齐[\s\S]*#page-live \.ri-card \{[^}]*flex-basis: 26px/, 'v4.css §22 应把实时页战绩行压到 26px (style.css 基础 24px 之外的 #page-live 覆盖)');
assert.match(v4, /22\. 玩家卡密度对齐[\s\S]*#page-live \.lp-recent-hint \{[^}]*position: absolute/, '提示行应改为 hover 浮层, 不占文档流');
assert.match(v4, /22\. 玩家卡密度对齐[\s\S]*#page-live \.lp-champ \{\s*width: 30px/, '头像应压到 30px 给战绩区让位');
assert.match(v4, /22\. 玩家卡密度对齐[\s\S]*#page-live\.live-expanded \.lp-recent-hint \{[^}]*position: static/, '展开态提示行应回文档流');


// 1.5.144 闪屏修复: 轮询重入不得把已填好的战绩重置成骨架再补回
assert.ok(live.includes('if (livePlayersCache.key === key && livePlayersCache.data) {'),
  '1.5.144 阵容缓存命中不得再要求本轮 livePlayers >= 5 (Live Client Data 抖动时跌进全量路径会闪屏)');
assert.ok(live.includes("recentEl.innerHTML !== recentHtml"),
  '1.5.144 updateLivePlayerRow 必须带差异守卫, 内容没变不动 DOM (图片重建会闪)');
assert.ok(live.includes('prev.outerHTML !== usage'),
  '1.5.144 常用英雄行同步必须带差异守卫');

// 1.5.145 标签消失防御: 全量路径骨架渲染必须合并缓存中同 puuid 的已填数据
assert.ok(live.includes('cachedProfileByPuuid?.get(p.puuid)'),
  '1.5.145 骨架渲染前应从缓存带回同 puuid 的已填数据 (标签派生自 recent, 空骨架会让标签整排消失)');
assert.ok(live.includes('recent: c?.recent || []'),
  '1.5.145 quickData 的 recent 应优先取缓存值, 不再写死空数组');

// 1.5.146 加载页标签消失治本: 骨架渲染带 key 守卫 + 标签行局部同步
assert.ok(live.includes('body.dataset.liveKey !== key || !body.querySelector(\'.lp-row\')'),
  '1.5.146 骨架渲染必须带 liveKey 守卫: DOM 已是本局渲染时不再重画空骨架 (加载页缓存建立不起来, 每 12s 骨架重置是标签消失主因)');
assert.ok((live.match(/delete body\.dataset\.liveKey/g) || []).length >= 2,
  '1.5.146 离开对局与 error 分支必须清 liveKey, 换局必须重画');
assert.ok(live.includes('function buildLivePills('),
  '1.5.146 标签行构建必须抽成 buildLivePills, 首次渲染与局部刷新共用');
// 断言只认「把 buildLivePills(p, …) 的结果赋给 pillsHtml」这件事, 不锁第二个实参的名字:
// 早先写死 'pgid', live.js 把缓存里的组队 id 改名成 knownGroupId 之后这条就一直误报。
assert.ok(/const pillsHtml = buildLivePills\(p, [\w$.]+\);/.test(live),
  '1.5.146 updateLivePlayerRow 必须局部同步标签行 (此前只更新战绩区, 标签要等全量重绘)');

// 1.5.148 顶部提示条整体移除 (用户要求不要这一行)
assert.ok(!live.includes('liveCustomHint'),
  '1.5.148 live.js 不得再含 liveCustomHint 任何引用 (提示条整体移除)');
assert.ok(!live.includes('live-custom-hint'),
  '1.5.148 live.js 不得再渲染 live-custom-hint');
assert.ok(live.includes('if (onlySelf && players.length === 1) players[0].team = 100;'),
  '1.5.148 训练模式只有自己时默认放蓝方的功能逻辑必须保留');
console.log('实时对局大卡片布局测试通过');
