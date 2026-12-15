// 1.7.34 「我 vs 他」多维度对比。
// 设计纪律：
//   1. 零新增请求 —— 取"打开档案"时已算好的逐场精简明细 (home.js 的 rows)；
//   2. 只做事实对比，不打分、不排名、不预测；
//   3. 自动跟随档案：看自己时隐藏，看别人时自动出现；
//   4. 不碰 buildHomeTemplate，独立浮层 #homeCompareHost。
// 四个维度：共同英雄 / 英雄池偏好 / 场均对线 / 近期走势。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroCompare = api;
  else if (root) root.PoroCompare = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const BASE_KEY = 'poroVsMine.v1';
  let mine = null;
  let other = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
  function num(v) {
    if (v === null || v === undefined || v === '' || v === '--') return null;
    const n = Number(v);
    return isFinite(n) ? n : null;
  }
  function clean(snap) {
    if (!snap || !snap.puuid) return null;
    // 逐场行只留对比需要的数字, 且压到最近 40 场, 防止 localStorage 超量。
    const rows = Array.isArray(snap.rows) ? snap.rows.slice(0, 40).map(r => ({
      c: String(r.c || ''), n: String(r.n || ''), w: r.w ? 1 : 0,
      k: Number(r.k) || 0, d: Number(r.d) || 0, a: Number(r.a) || 0,
      cs: Number(r.cs) || 0, dg: Number(r.dg) || 0, vs: Number(r.vs) || 0,
      kp: r.kp == null ? null : Math.max(0, Math.min(100, Number(r.kp) || 0))
    })) : [];
    return {
      puuid: String(snap.puuid),
      name: String(snap.name || '未知'),
      rank: String(snap.rank || ''),
      platformId: String(snap.platformId || ''),
      games: Number(snap.games) || 0,
      wins: Number(snap.wins) || 0,
      wr: Number(snap.wr) || 0,
      kda: String(snap.kda || '--'),
      at: Date.now(),
      rows
    };
  }
  function loadMine() {
    try {
      const raw = (typeof localStorage !== 'undefined' && localStorage.getItem(BASE_KEY)) || '';
      const o = raw ? JSON.parse(raw) : null;
      return o && o.puuid ? o : null;
    } catch (e) { return null; }
  }
  function saveMine(o) {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(BASE_KEY, JSON.stringify(o)); } catch (e) {}
  }

  function setMine(snap) {
    const s = clean(snap);
    if (!s) return;
    mine = s;
    saveMine(s);
    other = null;
    render();
  }
  function compareWithMe(snap) {
    const s = clean(snap);
    if (!s) return;
    other = s;
    if (!mine) mine = loadMine();
    render();
  }
  function clear() { other = null; render(); }

  // ---------- 数据聚合 ----------
  function aggregate(rows) {
    const byChamp = new Map();
    let n = 0, w = 0, k = 0, d = 0, a = 0, cs = 0, dg = 0, vs = 0, kpSum = 0, kpN = 0;
    for (const r of rows) {
      n++; w += r.w; k += r.k; d += r.d; a += r.a;
      cs += r.cs; dg += r.dg; vs += r.vs;
      if (r.kp != null) { kpSum += r.kp; kpN++; }
      const key = r.c || r.n || '?';
      let e = byChamp.get(key);
      if (!e) { e = { c: key, name: r.n, n: 0, w: 0, k: 0, d: 0, a: 0 }; byChamp.set(key, e); }
      e.n++; e.w += r.w; e.k += r.k; e.d += r.d; e.a += r.a;
      if (!e.name && r.n) e.name = r.n;
    }
    const kda = n ? ((k + a) / Math.max(1, d)).toFixed(2) : '--';
    return {
      n, wins: w, wr: n ? Math.round(w / n * 100) : 0,
      kda, cs: n ? Math.round(cs / n) : 0, dg: n ? Math.round(dg / n) : 0,
      vis: n ? Math.round(vs / n) : 0, kp: kpN ? Math.round(kpSum / kpN) : null,
      byChamp
    };
  }
  function hiClass(v, leader) { return leader === v ? ' pv-hi' : ''; }
  function fmtDelta(a, b, unit) {
    if (a == null || b == null) return { html: '<span class="pv-same">—</span>', lead: null };
    const d = b - a;
    if (Math.abs(d) < 1e-9) return { html: '<span class="pv-same">持平</span>', lead: null };
    const txt = unit === 'pp' ? Math.abs(d).toFixed(0) + 'pp'
      : unit === 'x' ? Math.abs(d).toFixed(2)
      : Math.round(Math.abs(d)).toLocaleString('en-US');
    const lead = d > 0 ? 'b' : 'a';
    return { html: `<span class="pv-lead">${lead === 'b' ? '他' : '我'} +${txt}</span>`, lead };
  }
  function val(v, unit) {
    if (v == null) return '--';
    return unit === 'pp' ? v + '%' : unit === 'x' ? String(v) : Number(v).toLocaleString('en-US');
  }

  // ---------- 各维度渲染 ----------
  function sectionCommonHeroes(am, ao) {
    // 共同英雄：两边都玩过，按"我的场次"降序，最多 6 个。
    const shared = [];
    for (const [key, e] of am.byChamp) {
      const o = ao.byChamp.get(key);
      if (o) shared.push({ key, me: e, ot: o });
    }
    shared.sort((x, y) => y.me.n - x.me.n);
    if (!shared.length) {
      return '<div class="pv-sec"><h4>共同英雄</h4><p class="pc-none">两名玩家近期没有重合的英雄，暂无可比项。</p></div>';
    }
    const rows = shared.slice(0, 6).map(({ key, me, ot }) => {
      const mwr = Math.round(me.w / me.n * 100), owr = Math.round(ot.w / ot.n * 100);
      const mkda = ((me.k + me.a) / Math.max(1, me.d)).toFixed(2);
      const okda = ((ot.k + ot.a) / Math.max(1, ot.d)).toFixed(2);
      const name = me.name || ot.name || key;
      const leader = mwr === owr ? null : (mwr > owr ? 'a' : 'b');
      return `<div class="pv-row pv-hero">
        <span class="pv-k" title="${esc(name)}">${esc(name)}</span>
        <span class="pv-v${hiClass('a', leader)}">${mwr}% <i>· ${me.n}场</i></span>
        <span class="pv-d">${esc(mkda)} / ${esc(okda)}</span>
        <span class="pv-v${hiClass('b', leader)}">${owr}% <i>· ${ot.n}场</i></span>
      </div>`;
    }).join('');
    return `<div class="pv-sec"><h4>共同英雄 <small>我/他 KDA(中) · 两侧为胜率与场次</small></h4>
      <div class="pv-table"><div class="pv-row pv-hero pv-thead"><span>英雄</span><span>我</span><span>KDA 我/他</span><span>他</span></div>${rows}</div></div>`;
  }

  function sectionPool(am, ao) {
    const top = agg => [...agg.byChamp.values()].sort((a, b) => b.n - a.n).slice(0, 5);
    const tm = top(am), to = top(ao);
    const fmt = list => list.length
      ? list.map(e => `<span class="pc-champ">${esc(e.name || e.c)}<i>${e.n}</i></span>`).join('')
      : '<span class="pc-none">—</span>';
    const nm = tm.map(e => e.c).filter(c => ao.byChamp.has(c)).length;
    const no = to.map(e => e.c).filter(c => am.byChamp.has(c)).length;
    return `<div class="pv-sec"><h4>英雄池偏好 <small>Top5 常用 · 数字为场次</small></h4>
      <div class="pv-pool"><div class="pv-pool-col"><b>我 <em>${nm}/5 与他重合</em></b><div class="pc-champs">${fmt(tm)}</div></div>
      <div class="pv-pool-col"><b>他 <em>${no}/5 与我重合</em></b><div class="pc-champs">${fmt(to)}</div></div></div></div>`;
  }

  function sectionLane(am, ao) {
    const rows = [
      ['场均补刀', am.cs, ao.cs, '', false],
      ['场均伤害', am.dg, ao.dg, '', false],
      ['场均视野', am.vis, ao.vis, '', false],
      ['参团率', am.kp, ao.kp, 'pp', false]
    ];
    const body = rows.map(([label, a, b, unit]) => {
      const dl = fmtDelta(a, b, unit);
      const lead = a === b ? null : (b > a ? 'b' : 'a');
      return `<div class="pv-row"><span class="pv-k">${esc(label)}</span>
        <span class="pv-v${hiClass('a', lead)}">${val(a, unit)}</span>
        <span class="pv-d">${dl.html}</span>
        <span class="pv-v${hiClass('b', lead)}">${val(b, unit)}</span></div>`;
    }).join('');
    return `<div class="pv-sec"><h4>场均对线 <small>基于各自最近 ${Math.max(am.n, ao.n)} 场</small></h4>
      <div class="pv-table"><div class="pv-row pv-thead"><span>指标</span><span>我</span><span>差值</span><span>他</span></div>${body}</div></div>`;
  }

  function sectionTrend(am, ao) {
    // 胜负条：最近 12 场，绿胜红负；下方给出近 5 场胜率。
    const bars = (rows, label) => {
      const rs = (rows || []).slice(0, 12);
      const cells = rs.map(r => `<i class="pv-bar ${r.w ? 'w' : 'l'}" title="${esc(r.n || r.c)}"></i>`).join('');
      const last5 = rs.slice(0, 5);
      const w5 = last5.filter(r => r.w).length;
      return `<div class="pv-trend-row"><b>${label}</b><div class="pv-bars">${cells || '<span class="pc-none">—</span>'}</div>
        <span class="pv-t5">近5场 ${last5.length ? Math.round(w5 / last5.length * 100) + '%' : '—'}</span></div>`;
    };
    return `<div class="pv-sec"><h4>近期走势 <small>最近 12 场 · 绿胜红负</small></h4>
      <div class="pv-trend">${bars(mine.rows, '我')}${bars(other.rows, '他')}</div></div>`;
  }

  function render() {
    if (typeof document === 'undefined') return;
    const host = document.getElementById('homeCompareHost');
    if (!host) return;
    if (!other) { host.innerHTML = ''; host.hidden = true; return; }
    if (!mine) {
      host.hidden = false;
      host.innerHTML = '<div class="pc-card pv-card"><p class="pc-foot">先打开自己的首页档案建立基准，再查看他人即可自动对比。</p></div>';
      return;
    }
    if (other.puuid === mine.puuid) { host.innerHTML = ''; host.hidden = true; return; }

    const am = aggregate(mine.rows || []), ao = aggregate(other.rows || []);
    if (!am.n || !ao.n) {
      host.hidden = false;
      host.innerHTML = '<div class="pc-card pv-card"><p class="pc-foot">基准或对方的战绩明细尚未加载完整，打开各自首页档案后重试即可。</p></div>';
      return;
    }
    host.hidden = false;
    const d = new Date(mine.at || Date.now());
    const dateStr = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    host.innerHTML = `<div class="pc-card pv-card">
      <div class="pc-head"><b>我 vs 他</b><span>${esc(other.name)} · ${esc(other.platformId || '')} · 基准：${dateStr} 我的档案（各 ${am.n} / ${ao.n} 场）</span></div>
      ${sectionCommonHeroes(am, ao)}
      ${sectionPool(am, ao)}
      ${sectionLane(am, ao)}
      ${sectionTrend(am, ao)}
      <p class="pc-foot">仅比较本机已加载的档案明细，不打分、不预测。想更新基准？打开一次自己的首页档案即可。</p>
    </div>`;
  }

  return { setMine, compareWithMe, clear, render, mine: () => mine, other: () => other };
});
