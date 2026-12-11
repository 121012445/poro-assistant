// 版本体检: 熟练度投入 × 当前版本梯队 (英雄库页熟练度卡下方)
//
// 回答一个问题: 我练得最多的英雄, 现在版本处境如何?
// 数据全部来自本机 / 已在内存的数据, 不新增任何请求:
//   · 熟练度列表 = mastery.js 已解析的 rows (championId/points/level)
//   · 版本梯队   = champions.js 内存里的 opggMap (初始化时 loadOpgg() 已取)
//
// 口径 (写在这里, 面板上原样说明, 不做黑箱打分):
//   · 只取熟练点数最高的前 N 个主力英雄, 避免零星练习污染结论
//   · OP.GG 梯队 tier: 0=OP, 1=T1, 2=T2, 3=T3, 4=T4, 5=T5 —— 数字越大越弱
//   · 强势 = tier<=1, 偏弱 = tier>=4, 中间 2/3 归中段; 无梯队数据的单列"无数据", 不当成弱
//   · 只陈述客观交叉, 不写"该弃/该练" —— 那是英雄池体检基于胜率做的事, 这里不重复也不越界
//   · OP.GG 梯队是高分段/全局数据, 面板注明"仅供参考, 不代表你所在分段的表现"
//   · 无 DOM / 无请求依赖, 可在 node 里直接断言
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroMasteryTier = api;
  else if (root) root.PoroMasteryTier = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  // tier -> 中文标签。0 在 OP.GG 是「OP」档, 1..5 是 T1..T5。
  const TIER_CN = { 0: 'OP', 1: 'T1', 2: 'T2', 3: 'T3', 4: 'T4', 5: 'T5' };
  const STRONG_MAX = 1;  // <= 1 算强势 (OP / T1)
  const WEAK_MIN = 4;    // >= 4 算偏弱 (T4 / T5)

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  // 从 opggMap 取一个英雄的 tier。opggMap 的 key 是 championId (数字/字符串都能取)。
  // 结构: opggMap[id] = { id, average_stats: { tier_data: { tier, rank } }, positions: [] }
  function tierOf(opggMap, championId) {
    if (!opggMap || typeof opggMap !== 'object') return null;
    const c = opggMap[championId] || opggMap[String(championId)];
    const td = c && c.average_stats && c.average_stats.tier_data;
    if (!td || td.tier == null) return null;
    const t = Number(td.tier);
    if (!Number.isInteger(t) || t < 0 || t > 5) return null;
    return t;
  }

  // 主计算: 熟练度 rows -> 按 points 降序取 top N -> 逐个查梯队 -> 分类
  // 返回 { total, strong, weak, mid, unknown, known } —— 每项是被选中的英雄行 + tier 字段
  function analyze(masteryRows, opggMap, opts) {
    const o = opts || {};
    const limit = Math.max(1, Number(o.limit) || 8);
    const all = Array.isArray(masteryRows) ? masteryRows.slice() : [];
    all.sort((a, b) => (Number(b.points) || 0) - (Number(a.points) || 0));
    const mains = all.slice(0, limit);
    const result = { total: mains.length, strong: [], weak: [], mid: [], unknown: [], known: 0 };
    for (const m of mains) {
      const id = Number(m.championId) || 0;
      if (!id) continue;
      const tier = tierOf(opggMap, id);
      const row = { championId: id, points: Number(m.points) || 0, level: Number(m.level) || 0, tier, tierLabel: tier == null ? null : (TIER_CN[tier] || ('T' + tier)) };
      if (tier == null) { result.unknown.push(row); continue; }
      result.known++;
      if (tier <= STRONG_MAX) result.strong.push(row);
      else if (tier >= WEAK_MIN) result.weak.push(row);
      else result.mid.push(row);
    }
    return result;
  }

  // 纯字符串渲染, 无 DOM。opts.champName / champImg 为可选回调。
  function html(masteryRows, opggMap, opts) {
    const o = opts || {};
    const r = analyze(masteryRows, opggMap, { limit: o.limit || 8 });
    if (!r.total) return '';
    const nameOf = id => { try { return o.champName ? (o.champName(id) || '') : ''; } catch (e) { return ''; } };
    const iconOf = id => { try { return o.champImg ? (o.champImg(id) || '') : ''; } catch (e) { return ''; } };
    // ddragon 国服常超时/挂起 —— 与英雄库表格同款三级兜底: ddragon → CDG → 占位方块。
    // 超时挂起不触发 onerror, 所以额外用 timer 在 1.8s 强制切源。
    const altSrc = id => {
      const dict = (typeof allChampions !== 'undefined' && allChampions) || {};
      const c = dict[String(id)] || dict[id] || Object.values(dict).find(x => String(x?.key) === String(id));
      const key = c && c.key || '';
      return /^\d+$/.test(String(key)) && typeof CDG !== 'undefined' ? `${CDG}/v1/champion-icons/${key}.png` : '';
    };
    const placeholderSrc = nm => {
      const initial = String(nm || '?').replace(/[&<>"'%\\]/g, '').charAt(0) || '?';
      // 整段 SVG 编码, 否则 style 里的 url('...<svg...>') 在 HTML 解析后不是合法 CSS。
      const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'>`
        + `<rect width='48' height='48' fill='#2a303c'/>`
        + `<text x='24' y='33' font-size='24' text-anchor='middle' fill='#c8a96a'>${initial}</text></svg>`;
      // encodeURIComponent 不会编码单引号, 而它正好会提前闭合 CSS url('...')
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg).replace(/'/g, '%27')}`;
    };
    const chip = row => {
      const nm = esc(nameOf(row.championId) || ('#' + row.championId));
      const src = iconOf(row.championId);
      const alt = altSrc(row.championId);
      const ph = placeholderSrc(nm);
      // 底图永远是首字符占位方块; img 叠在上面, 加载失败/挂起时底图可见, 不会留白。
      const img = `<span class="mt-icon-wrap" style="background-image:url('${ph}')">`
        + (src ? `<img src="${esc(src)}" alt="" data-alt="${esc(alt)}" onerror="var a=this.dataset.alt;this.dataset.alt='';if(a){this.src=a}else{this.style.display='none'}" mt-icon>` : '')
        + `</span>`;
      return `<span class="mt-chip" title="熟练度 ${Math.round(row.points / 1000)}k · OP.GG ${esc(row.tierLabel)}">${img}<b>${nm}</b><i class="mt-tier t${row.tier == null ? 'na' : row.tier}">${esc(row.tierLabel || '无数据')}</i></span>`;
    };
    const group = (label, cls, rows) => rows.length
      ? `<div class="mt-group ${cls}"><span class="mt-label">${label} <b>${rows.length}</b></span><div class="mt-chips">${rows.map(chip).join('')}</div></div>`
      : '';
    const body = group('版本强势', 'mt-strong', r.strong)
      + group('版本偏弱', 'mt-weak', r.weak)
      + group('中段', 'mt-mid', r.mid)
      + group('无梯队数据', 'mt-na', r.unknown);
    const head = `<div class="mt-head"><b>版本体检</b><span>熟练度前 ${r.total} · 已对照 ${r.known}</span></div>`;
    const foot = `<div class="mt-foot">熟练度投入 × OP.GG 全局梯队，仅供参考，不代表你所在分段的表现。只对照梯队，不做弃练建议。</div>`;
    return `<div class="mt-panel">${head}${body || '<div class="mt-empty">这几个英雄暂无梯队数据可比。</div>'}${foot}</div>`;
  }

  return { analyze, tierOf, html, TIER_CN, STRONG_MAX, WEAK_MIN };
});
