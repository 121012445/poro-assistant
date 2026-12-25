// 英雄熟练度 + 挑战进度 (英雄库页顶部区块)
//
// 数据全部来自本机客户端, 只读:
//   GET /lol-champion-mastery/v1/local-player/champion-mastery          熟练度列表
//   GET /lol-challenges/v1/summary-player-data/local-player             挑战汇总
//   GET /lol-challenges/v1/challenges/local-player                      挑战逐条 (兜底)
//
// 这两组接口在不同版本/大区可能返回不同结构, 所以解析一律"能取到多少算多少",
// 取不到就显示"当前客户端没有返回" —— 不编造进度。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  // window.X 形式既是浏览器里的真实赋值, 也让静态检查 (test_undef_globals) 认得出这个名字
  if (typeof window !== 'undefined') window.PoroMastery = api;
  else if (root) root.PoroMastery = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function rows(raw) {
    const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.championMasteries) ? raw.championMasteries : []);
    return list.filter(x => x && (x.championId || x.championID)).map(x => ({
      championId: Number(x.championId || x.championID) || 0,
      level: Number(x.championLevel) || 0,
      points: Number(x.championPoints) || 0,
      lastPlay: Number(x.lastPlayTime) || 0,
      tokens: Number(x.tokensEarned) || 0,
      chest: !!x.chestGranted
    })).filter(x => x.championId);
  }

  function top(list, limit) {
    return rows(list).sort((a, b) => b.points - a.points).slice(0, limit || 8);
  }

  // 等级分布: 5/6/7 级各几个, 以及总点数
  function buckets(list) {
    const all = rows(list);
    const byLevel = {};
    let points = 0;
    for (const r of all) {
      byLevel[r.level] = (byLevel[r.level] || 0) + 1;
      points += r.points;
    }
    return { total: all.length, byLevel, points, l5: byLevel[5] || 0, l6: byLevel[6] || 0, l7: byLevel[7] || 0 };
  }

  // 挑战分类名中文化（LCU 常返回英文枚举，与首页称号墙口径一致）
  const CAT_CN = {
    COLLECTION: '收藏', TEAMWORK: '团队协作', EXPERTISE: '专精',
    VETERANCY: '资历', IMAGINATION: '创意', MASTERY: '熟练',
    CHAMPIONSHIP: '赛事', SOCIAL: '社交', LEGENDS: '传奇'
  };
  function catCn(c) {
    const s = String(c == null ? '' : c).trim();
    return CAT_CN[s.toUpperCase()] || s || '—';
  }
  function firstNum(c, keys) {
    for (const k of keys) {
      const v = c[k];
      if (v == null) continue;
      if (Array.isArray(v)) return v.length;
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) return n;
    }
    return 0;
  }

  // 挑战: 结构不稳定, 只做"总数 / 已完成 / 按分类前几"的宽松解析。
  // 全部为 0 时返回 null —— 客户端未同步挑战进度时不渲染无意义的 0/0。
  function challengeSummary(raw) {
    if (!raw || raw.__error) return null;
    const arr = Array.isArray(raw) ? raw : (Array.isArray(raw.challenges) ? raw.challenges : null);
    if (arr) {
      const isDone = c => {
        if (!c) return false;
        if (Array.isArray(c.completedIds)) return c.completedIds.length > 0;
        if (c.isCompleted != null) return !!c.isCompleted;
        return !!(c.maxLevel && c.currentLevel === c.maxLevel);
      };
      const done = arr.filter(isDone);
      const total = arr.length;
      return (total || done.length) ? { total, done: done.length, categories: [] } : null;
    }
    // summary-player-data 的形态: { categoryProgress: [{category, completedIds:[], totalIds?}] }
    // 不同客户端版本字段名可能变化，按优先级兼容常见命名。
    const cats = Array.isArray(raw.categoryProgress) ? raw.categoryProgress : [];
    if (!cats.length) return null;
    let total = 0, done = 0;
    const categories = cats.map(c => {
      c = c || {};
      const d = firstNum(c, ['completedIds', 'completed', 'completedCount', 'completedChallenges', 'unlocked', 'done']);
      const t = Math.max(d, firstNum(c, ['totalIds', 'total', 'totalCount', 'totalChallenges', 'challengeCount', 'count']));
      total += t; done += d;
      return { name: catCn(c.category || c.categoryName || c.name || c.id), done: d, total: t };
    });
    return (total || done) ? { total, done, categories } : null;
  }

  function html(masteryRaw, challengeRaw, opts) {
    const o = opts || {};
    const tb = buckets(masteryRaw);
    if (!tb.total && !challengeSummary(challengeRaw)) {
      return `<div class="ms-empty">客户端没有返回熟练度/挑战数据（未登录或该大区不支持）。</div>`;
    }
    const nameOf = id => { try { return o.champName ? (o.champName(id) || '') : ''; } catch (e) { return ''; } };
    const iconOf = id => { try { return o.champImg ? (o.champImg(id) || '') : ''; } catch (e) { return ''; } };
    // 1.7.22: 与「版本体检」同款三级兜底。ddragon 超时挂起不会触发 onerror,
    // 所以永远先画首字符占位底图, 再把 img 叠上去; 失败时至少不是一片空白。
    const altSrc = id => {
      const dict = (typeof allChampions !== 'undefined' && allChampions) || {};
      const c = dict[String(id)] || dict[id] || Object.values(dict).find(x => String(x?.key) === String(id));
      const key = c && c.key || '';
      return /^\d+$/.test(String(key)) && typeof CDG !== 'undefined' ? `${CDG}/v1/champion-icons/${key}.png` : '';
    };
    const placeholderSrc = nm => {
      const initial = String(nm || '?').replace(/[&<>"'%\\]/g, '').charAt(0) || '?';
      // 整段 SVG 必须 encodeURIComponent: 直接把 <svg> 塞进 style 的 url('...')
      // 会被 HTML 转义后变成无效 CSS, computed background-image 直接是 none。
      const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'>`
        + `<rect width='48' height='48' fill='#2a303c'/>`
        + `<text x='24' y='33' font-size='24' text-anchor='middle' fill='#c8a96a'>${initial}</text></svg>`;
      // encodeURIComponent 不会编码单引号, 而它正好会提前闭合 CSS url('...')
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg).replace(/'/g, '%27')}`;
    };
    const list = top(masteryRaw, o.limit || 8).map(m => {
      const nm = nameOf(m.championId) || ('#' + m.championId);
      const src = iconOf(m.championId);
      const alt = altSrc(m.championId);
      const ph = placeholderSrc(nm);
      const img = `<span class="ms-icon-wrap" style="background-image:url('${ph}')">`
        + (src ? `<img src="${esc(src)}" alt="" data-alt="${esc(alt)}" onerror="var a=this.dataset.alt;this.dataset.alt='';if(a){this.src=a}else{this.style.display='none'}" ms-icon>` : '')
        + `</span>`;
      return `<div class="ms-item" title="${m.points} 点 · ${m.lastPlay ? new Date(m.lastPlay).toLocaleDateString() : '未记录最近使用'}">
      ${img}<span class="ms-lv l${m.level}">${m.level}</span>
      <b>${esc(nm)}</b><i>${Math.round(m.points / 1000)}k</i>
    </div>`;
    }).join('');
    const cs = challengeSummary(challengeRaw);
    const chHtml = (cs && (cs.done || cs.total))
      ? `<div class="ms-ch"><b>挑战</b><span>${cs.done}/${cs.total}</span>${cs.categories.slice(0, 3).map(c => `<em>${esc(c.name)} ${c.done}/${c.total}</em>`).join('')}</div>`
      : '';
    return `<div class="ms-head"><b>熟练度</b><span>${tb.total} 个英雄 · ${Math.round(tb.points / 1000)}k 点</span>
        <span class="ms-lvcount">5级 ${tb.l5} · 6级 ${tb.l6} · 7级 ${tb.l7}</span></div>
      <div class="ms-list">${list}</div>${chHtml}`;
  }

  // ---------- 运行时 ----------
  let loading = false;

  async function load() {
    const box = document.getElementById('masteryPanel');
    if (!box || loading) return;
    loading = true;
    box.innerHTML = '<div class="ms-empty">读取客户端熟练度…</div>';
    let m = null, c = null;
    try { m = await lolAPI.lcuRequest('GET', '/lol-champion-mastery/v1/local-player/champion-mastery'); } catch (e) {}
    try { c = await lolAPI.lcuRequest('GET', '/lol-challenges/v1/summary-player-data/local-player'); } catch (e) {}
    if (!challengeSummary(c)) {
      try { c = await lolAPI.lcuRequest('GET', '/lol-challenges/v1/challenges/local-player'); } catch (e) {}
    }
    loading = false;
    const opts = {
      limit: 8,
      champName: id => (typeof champNameOf === 'function' ? champNameOf(id) : ''),
      champImg: id => (typeof champImg === 'function' ? champImg(id) : '')
    };
    box.innerHTML = html(m, c, opts) + masteryTierHtml(m, opts);
  }

  // 版本体检: 熟练度投入 × OP.GG 梯队。opggMap 是 app.js 顶层的 let, 这里只在运行时读,
  // 单独 require 本文件的测试里没有它, 用 typeof 守卫; 模块缺失也直接降级为空串。
  function masteryTierHtml(masteryRaw, opts) {
    if (typeof PoroMasteryTier === 'undefined' || !PoroMasteryTier || typeof PoroMasteryTier.html !== 'function') return '';
    const map = (typeof opggMap !== 'undefined' && opggMap) ? opggMap : {};
    try { return PoroMasteryTier.html(rows(masteryRaw), map, opts || {}); } catch (e) { return ''; }
  }

  return { rows, top, buckets, challengeSummary, html, load };
});
