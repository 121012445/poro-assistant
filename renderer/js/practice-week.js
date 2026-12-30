// v1.8.0 F3：练习目标 → 赛后判定 → 周达成率 + 下一局建议目标（本地规则版）
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root.PoroPracticeModel || (typeof require === 'function' ? require('./practice-model.js') : null));
  else root.PoroPracticeWeek = factory(root.PoroPracticeModel);
})(globalThis, function (M) {
  'use strict';
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function weekly(state, list, now = Date.now()) {
    const hist = (state?.history || []).filter(h => h?.row && Number(h.row.time) >= now - WEEK_MS && M.evaluate(h.row, h.goal));
    const done = hist.filter(h => M.evaluate(h.row, h.goal).ok).length;
    return { done, total: hist.length, rate: hist.length ? Math.round(done / hist.length * 100) : null };
  }
  function nextGoal(state, list) {
    const opts = M ? M.options(list || []) : [];
    if (!opts.length) return null;
    const base = opts[0];
    const last = state?.history?.[0];
    let target = base.target;
    if (last && last.goal?.key === base.key && M.validGoal(last.goal)) {
      const prev = last.goal.target;
      const ok = M.evaluate(last.row, last.goal)?.ok;
      const delta = base.key === 'cs' ? (ok ? 0.5 : -0.5) : (ok ? -1 : 1);
      target = Math.round((prev + delta) * 10) / 10;
      const lo = base.key === 'cs' ? 0.1 : 0, hi = base.key === 'cs' ? 20 : 50;
      target = Math.max(lo, Math.min(hi, target));
    }
    const goal = { ...base, target };
    return M.validGoal(goal) ? goal : base;
  }
  function localReview(state, list) {
    const h = state?.history?.[0];
    if (!h || !M.evaluate(h.row, h.goal)) return null;
    const r = M.evaluate(h.row, h.goal), g = h.goal;
    const actual = r.actual;
    const dim = g.key === 'cs' ? '补刀节奏' : '阵亡控制';
    const verdict = r.ok ? '达标' : '未达标';
    const basis = g.key === 'cs'
      ? '本局分均 ' + actual.toFixed(2) + ' 刀，目标 ' + g.target + ' 刀' + (r.ok ? '，完成本周目标' : '，差 ' + Math.ceil(r.gap) + ' 刀')
      : '本局阵亡 ' + h.row.d + ' 次，上限 ' + g.target + ' 次' + (r.ok ? '，完成本周目标' : '，超出 ' + r.gap + ' 次');
    return { dim, verdict, basis, evidence: h.compare ? '已找到同英雄对照局，可点「对照局」查看差异' : '暂无同英雄对照局，下局继续同分路练习即可' };
  }
  function html(state, list) {
    const w = weekly(state, list);
    const next = nextGoal(state, list);
    const review = localReview(state, list);
    const metric = g => g.key === 'cs' ? '分均补刀 ≥ ' + g.target : '阵亡 ≤ ' + g.target;
    return '<div class="pg-week">'
      + '<div class="gw-head"><b>本周练习循环</b><span>本地规则版 · 无需 API Key</span></div>'
      + '<div class="pg-line"><strong>近 7 天达成率</strong><span>' + (w.total ? (w.done + '/' + w.total + '（' + w.rate + '%）') : '暂无已结算练习局') + '</span></div>'
      + (next ? '<div class="pg-line"><strong>下一局建议</strong><span>' + esc(metric(next)) + '</span></div>' : '')
      + (review ? '<div class="pg-sub">复盘 · ' + esc(review.dim + review.verdict + '：' + review.basis + '；' + review.evidence) + '</div>' : '')
      + '</div>';
  }
  return { weekly, nextGoal, localReview, html, WEEK_MS };
});
