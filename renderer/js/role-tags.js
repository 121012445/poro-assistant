// 实时对局卡片 · 对局风格称号 (K头能手 / 输出核心 / 团战发动机 / 前排肉盾 ...)
//
// 为什么只看历史战绩 recent, 不看本局实时数据:
//   Live Client Data (/liveclientdata/allgamedata) 只有实时 KDA / 补刀 / 装备,
//   没有"伤害占比 / 承伤占比 / 参团率"这类需要全队分母的字段 —— 算不出"人头多但输出占比低"。
//   这些占比在 recent 的每一行里由 teamShareOf 事先算好 (kde / dmgPct / tankPct / kp ...),
//   与「好抓 / 大腿 / 本命 / 行为」标签同一数据源, 零新增请求。
//
// 口径 (写进模块, tooltip 原样交代, 不做"孤儿指数"之类没有依据的打分):
//   · 至少 MIN_GAMES 场"带该字段"的对局才判定, 且这些场次要占收盘样本的多数;
//     字段缺失 = 未知, 绝不当 0 去拉低/拉高均值 (外服单人返回时占比字段全缺, 直接不出标签)
//   · 每人最多贴 1 个称号 —— 标签行空间有限, 按 RULES 顺序取第一个命中项
//   · 阈值是经验值, 只作提示; 这是对局风格描述, 不是对人的评价, 不上传、不发聊天
//   · kde (击杀伤害效率) = 击杀占比 ÷ 伤害占比, ≥1.4 即"人头占比远超输出占比" = 收头型
//
// 纯函数, 无 DOM / 无 IO, 可在 node 里直接断言。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroRoleTags = api;
  else if (root) root.PoroRoleTags = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const MIN_GAMES = 8;           // 少于 8 场统计噪声太大
  const MIN_FIELD_RATIO = 0.6;   // 某字段的有效场次要占收盘样本 60% 以上才用它
  const NOTE = '风格称号按近期战绩的队内占比统计，阈值经验值，仅供参考，不代表对该玩家的评价';

  function num(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function r1(n) { return Math.round(n * 10) / 10; }
  function r2(n) { return Math.round(n * 100) / 100; }

  // 某字段的有效均值; 样本/覆盖不足返回 null (= 未知)
  function avgField(list, field) {
    const vals = [];
    for (const g of list) { const v = num(g && g[field]); if (v != null) vals.push(v); }
    if (vals.length < MIN_GAMES || vals.length / list.length < MIN_FIELD_RATIO) return null;
    return { avg: vals.reduce((a, b) => a + b, 0) / vals.length, n: vals.length };
  }
  // 分均补刀: 逐局 cs/(dur/60) 再平均 (分均口径, 时长不同也能横向比)
  function avgCsm(list) {
    const vals = [];
    for (const g of list) {
      const cs = num(g && g.cs), dur = num(g && g.dur);
      if (cs != null && dur != null && dur > 0) vals.push(cs / (dur / 60));
    }
    if (vals.length < MIN_GAMES || vals.length / list.length < MIN_FIELD_RATIO) return null;
    return { avg: vals.reduce((a, b) => a + b, 0) / vals.length, n: vals.length };
  }

  // 规则按优先级排列; test(ctx) 命中时返回 detail 字符串, 否则返回 null。
  // label 只用 2-4 字, 能一眼看懂; detail 交代数字与口径。
  const RULES = [
    { key: 'ks', label: 'K头能手', level: 'warn',
      test: c => c.kde && c.kde.avg >= 1.4
        ? `近 ${c.kde.n} 场击杀占比约为伤害占比的 ${r2(c.kde.avg)} 倍 — 人头收得多、输出贡献偏低，偏收头型打法`
        : null },
    { key: 'carry', label: '输出核心', level: 'good',
      test: c => c.dmgPct && c.dmgPct.avg >= 28
        ? `近 ${c.dmgPct.n} 场队内伤害占比均值 ${r1(c.dmgPct.avg)}% — 伤害主要靠他打，优先保他输出`
        : null },
    { key: 'engine', label: '团战发动机', level: 'good',
      test: c => c.kp && c.kp.avg >= 78
        ? `近 ${c.kp.n} 场击杀参与率均值 ${r1(c.kp.avg)}% — 大部分击杀都有他，开团/跟团积极`
        : null },
    { key: 'front', label: '前排肉盾', level: 'info',
      test: c => c.tankPct && c.tankPct.avg >= 28
        ? `近 ${c.tankPct.n} 场队内承伤占比均值 ${r1(c.tankPct.avg)}% — 抗伤主要靠他，别让他孤军深入`
        : null },
    { key: 'solo', label: '单杀达人', level: 'good',
      test: c => c.solo && c.solo.avg >= 1.5
        ? `近 ${c.solo.n} 场场均单杀 ${r1(c.solo.avg)} 次 — 单挑能力强，对位要留心`
        : null },
    { key: 'vision', label: '视野担当', level: 'info',
      test: c => c.vision && c.vision.avg >= 40
        ? `近 ${c.vision.n} 场场均视野得分 ${r1(c.vision.avg)} — 视野主要靠他做，可围绕他的视野行动`
        : null },
    { key: 'farm', label: '补刀机器', level: 'info',
      test: c => c.csm && c.csm.avg >= 9
        ? `近 ${c.csm.n} 场分均补刀 ${r1(c.csm.avg)} — 发育快、装备成型早，别让他无压力刷线`
        : null },
    { key: 'value', label: '性价比之王', level: 'good',
      test: c => c.dmgGold && c.dmgGold.avg >= 220
        ? `近 ${c.dmgGold.n} 场伤害/经济均值 ${r1(c.dmgGold.avg)}% — 钱花得值，低经济也能打出高伤害`
        : null },
    { key: 'lone', label: '独行侠', level: 'warn',
      test: c => c.kp && c.kp.avg <= 45
        ? `近 ${c.kp.n} 场击杀参与率均值 ${r1(c.kp.avg)}% — 参团偏低，多半在带线/发育，团战前留意他是否到场`
        : null },
    { key: 'setup', label: '补伤位', level: 'info',
      test: c => c.kde && c.kde.avg <= 0.65
        ? `近 ${c.kde.n} 场伤害占比约为击杀占比的 ${r1(1 / Math.max(0.01, c.kde.avg))} 倍 — 输出打了不少但人头被收走，常见补伤/工具位`
        : null },
  ];

  function judge(recent) {
    const list = Array.isArray(recent) ? recent.filter(g => g && typeof g === 'object') : [];
    const games = list.length;
    if (games < MIN_GAMES) return { hit: false, games, reason: `样本不足 (${games} 场)` };
    const ctx = {
      games,
      kde: avgField(list, 'kde'),
      dmgPct: avgField(list, 'dmgPct'),
      tankPct: avgField(list, 'tankPct'),
      kp: avgField(list, 'kp'),
      goldPct: avgField(list, 'goldPct'),
      dmgGold: avgField(list, 'dmgGold'),
      vision: avgField(list, 'vision'),
      solo: avgField(list, 'solo'),
      csm: avgCsm(list)
    };
    for (const rule of RULES) {
      let detail = null;
      try { detail = rule.test(ctx); } catch (e) { detail = null; }
      if (detail) return { hit: true, games, key: rule.key, label: rule.label, level: rule.level, detail };
    }
    return { hit: false, games, reason: '未命中任何风格' };
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  // 生成标签 HTML; 未命中返回空串。title 里带口径说明, 鼠标悬浮可看。
  function tagHtml(recent) {
    const t = judge(recent);
    if (!t.hit) return '';
    return `<span class="lp-role lp-role-${t.level} lp-role-${t.key}" title="${escapeHtml(t.detail + '。' + NOTE)}">${escapeHtml(t.label)}</span>`;
  }

  return { judge, tagHtml, RULES, MIN_GAMES, MIN_FIELD_RATIO, NOTE };
});
