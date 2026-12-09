// 赛季战力报告
//
// 复用本机对局台账 (growth-model.js 的 ledger), 把最近 90 天与之前 90 天做同口径
// 对比, 回答一个具体问题: 「这个赛季我到底进步在哪」。
//
// 刻意不做综合分数 —— 没有权威公式的分数就是编数。报告只给每个可观测指标的
// 变化方向和幅度, 以及"进步项 / 退步项"的结论; 所有结论都能回溯到台账里的局。
// null (拿不到分母) 与 0 (真的是 0) 严格区分, 不拿 null 当 0 画成断崖。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroSeason = api;
  else if (root) root.PoroSeason = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const DAY = 86400000;
  const WINDOW_DAYS = 90;
  const MIN_SIDE = 5;          // 单边少于 5 局不给结论
  const METRICS = [
    { key: 'wr', label: '胜率', unit: '%', better: 1 },
    { key: 'kda', label: 'KDA', unit: '', better: 1, digits: 2 },
    { key: 'dAvg', label: '场均死亡', unit: '', better: -1, digits: 1 },
    { key: 'csMin', label: '补刀/分钟', unit: '', better: 1, digits: 1 },
    { key: 'dmgAvg', label: '伤害占比', unit: '%', better: 1, digits: 1 },
    { key: 'kpAvg', label: '参团率', unit: '%', better: 1, digits: 1 },
    { key: 'visAvg', label: '场均视野', unit: '', better: 1, digits: 1 }
  ];

  function numOrNull(v) { return (v == null || !Number.isFinite(+v)) ? null : +v; }

  /** 对一组台账记录算同口径指标 */
  function statsOf(rows) {
    const arr = (Array.isArray(rows) ? rows : []).filter(r => r && Number(r.t));
    const n = arr.length;
    if (!n) return { n: 0 };
    let w = 0, k = 0, d = 0, a = 0, cs = 0, dur = 0, vis = 0;
    let dmgSum = 0, dmgN = 0, kpSum = 0, kpN = 0;
    for (const r of arr) {
      if (r.w) w++;
      k += Number(r.k) || 0; d += Number(r.d) || 0; a += Number(r.a) || 0;
      cs += Number(r.cs) || 0; dur += Number(r.dur) || 0; vis += Number(r.vis) || 0;
      const dv = numOrNull(r.dmg); if (dv != null) { dmgSum += dv; dmgN++; }
      const kv = numOrNull(r.kp); if (kv != null) { kpSum += kv; kpN++; }
    }
    const mins = dur / 60;
    return {
      n,
      wins: w,
      wr: Math.round(w / n * 1000) / 10,
      kda: +((k + a) / Math.max(1, d)).toFixed(2),
      dAvg: +(d / n).toFixed(1),
      csMin: mins > 0 ? +(cs / mins).toFixed(1) : null,
      dmgAvg: dmgN ? +(dmgSum / dmgN).toFixed(1) : null,
      kpAvg: kpN ? +(kpSum / kpN).toFixed(1) : null,
      visAvg: +(vis / n).toFixed(1)
    };
  }

  /**
   * @param {Array} records ledger (新局在前)
   * @param {object} opts { now, seasonStart, days }
   *   seasonStart 若提供, current = [seasonStart, now], previous = 之前等长窗口;
   *   否则统一用 days (默认 90) 天窗口。
   */
  function build(records, opts) {
    const o = opts || {};
    const now = Number(o.now) || Date.now();
    const days = Number(o.days) || WINDOW_DAYS;
    const curStart = Number(o.seasonStart) || (now - days * DAY);
    const windowMs = now - curStart;
    const prevStart = curStart - windowMs;
    const rows = (Array.isArray(records) ? records : []).filter(r => r && Number(r.t));
    const curRows = rows.filter(r => +r.t >= curStart && +r.t <= now);
    const prevRows = rows.filter(r => +r.t >= prevStart && +r.t < curStart);
    const cur = statsOf(curRows), prev = statsOf(prevRows);

    const deltas = METRICS.map(m => {
      const c = numOrNull(cur[m.key]), p = numOrNull(prev[m.key]);
      if (c == null || p == null) return { ...m, cur: c, prev: p, delta: null, verdict: 'unknown' };
      const delta = Math.round((c - p) * 100) / 100;
      // 极小变化视为持平, 避免 0.1 的噪声被写成"进步"
      const eps = m.unit === '%' ? 0.5 : (m.digits === 2 ? 0.05 : 0.1);
      const verdict = Math.abs(delta) < eps ? 'flat' : (delta * m.better > 0 ? 'up' : 'down');
      return { ...m, cur: c, prev: p, delta, verdict };
    });

    const ready = cur.n >= MIN_SIDE && prev.n >= MIN_SIDE;
    const improved = deltas.filter(x => x.verdict === 'up').sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const declined = deltas.filter(x => x.verdict === 'down').sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    // 按位置 / 英雄拆: 只用 current 窗口, 样本 <3 不列
    const groupOf = key => {
      const m = new Map();
      for (const r of curRows) {
        const v = key === 'p' ? String(r.p || '未识别').trim() : String(Number(r.c) || 0);
        if (!v || v === '0') continue;
        if (!m.has(v)) m.set(v, []);
        m.get(v).push(r);
      }
      return [...m.entries()].map(([k, list]) => ({ key: k, ...statsOf(list) }))
        .filter(x => x.n >= 3).sort((a, b) => b.n - a.n).slice(0, 8);
    };

    return {
      ready,
      windowDays: days,
      curStart, prevStart, now,
      current: cur, previous: prev,
      deltas, improved, declined,
      byPosition: groupOf('p'),
      byChampion: groupOf('c'),
      reason: ready ? '' : `两个窗口都需要至少 ${MIN_SIDE} 局（当前 ${cur.n} / 对照 ${prev.n}）`
    };
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  const SIGN = { up: '↑', down: '↓', flat: '→', unknown: '—' };

  function panelHtml(report, nameOf) {
    if (!report || !report.ready) {
      return `<div class="sr-empty">${esc((report && report.reason) || '战绩台账不足，暂时出不了赛季对比')}</div>
        <div class="sr-note">报告只对比本机已记录的对局；打开首页加载战绩后，台账会自动积累。</div>`;
    }
    const nm = typeof nameOf === 'function' ? nameOf : (id => String(id));
    const row = m => {
      const cls = m.verdict === 'up' ? 'up' : m.verdict === 'down' ? 'down' : '';
      const d = m.delta == null ? '—'
        : (m.delta > 0 ? '+' : '') + m.delta + (m.unit || '');
      return `<div class="sr-row"><span>${esc(m.label)}</span>
        <span class="sr-pair">${m.prev == null ? '—' : m.prev}${m.unit} → <b>${m.cur == null ? '—' : m.cur}${m.unit}</b></span>
        <b class="${cls}">${SIGN[m.verdict]} ${d}</b></div>`;
    };
    const top = (arr, word) => arr.length
      ? `<div class="sr-verdict-line"><b>${word}</b>${arr.slice(0, 3).map(x => `${esc(x.label)} ${x.delta > 0 ? '+' : ''}${x.delta}${x.unit}`).join(' · ')}</div>`
      : '';
    const posRows = report.byPosition.map(x =>
      `<div class="sr-chip"><b>${esc(x.key)}</b><span>${x.n} 局 · ${x.wr}%</span><i>KDA ${x.kda}</i></div>`).join('');
    const champRows = report.byChampion.slice(0, 6).map(x =>
      `<div class="sr-chip"><b>${esc(nm(x.key))}</b><span>${x.n} 局 · ${x.wr}%</span><i>KDA ${x.kda}</i></div>`).join('');
    return `<div class="sr-head">
        <div><b>近 ${report.windowDays} 天</b><span>${report.current.n} 局 · 胜率 ${report.current.wr}%</span></div>
        <div><b>前 ${report.windowDays} 天</b><span>${report.previous.n} 局 · 胜率 ${report.previous.wr}%</span></div>
      </div>
      ${top(report.improved, '进步在')}
      ${top(report.declined, '退步在')}
      <div class="sr-grid">${report.deltas.map(row).join('')}</div>
      <div class="sr-sub">按位置</div><div class="sr-chips">${posRows || '<span class="sr-none">样本不足</span>'}</div>
      <div class="sr-sub">按英雄</div><div class="sr-chips">${champRows || '<span class="sr-none">样本不足</span>'}</div>
      <div class="sr-note">两项对比窗口各需至少 ${MIN_SIDE} 局；拿不到分母的指标显示「—」，不按 0 处理。变化是相对你自己，不是相对全服。</div>`;
  }

  return { WINDOW_DAYS, MIN_SIDE, METRICS, statsOf, build, panelHtml };
});
