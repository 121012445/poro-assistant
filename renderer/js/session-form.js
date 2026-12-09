// 会话状态（本次连排打到第几局、状态有没有下滑）
//
// 为什么单独一个模块: 成长页的趋势是 30/90 天口径, 看不到"今天这一段"。
// 真正影响下一局的是"本次已经打了 5 局、场均死亡从 4.1 涨到 9.2"这种短期信号。
//
// 数据源: 对局台账 gameLedger（growth-model 的 compactGame 产物），只读、纯计算。
// 口径: 两局间隔 > 90 分钟算新会话；最近 12 小时之外的对局不计入"本次"。
// **只陈述数字，不下"你上头了"这种诊断** —— 与 repeat-mistakes / enemy-intel 一致。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroSessionForm = api;
  else if (root) root.PoroSessionForm = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const GAP_MIN = 90;              // 两局间隔超过这么久算新会话
  const WINDOW_HOURS = 12;         // 只把最近 12 小时内的局当"本次"
  const MIN_SESSION = 2;           // 少于 2 局不给会话结论
  const DEATH_DELTA = 1.5;         // 场均死亡变化小于这个数不写，避免噪声

  function norm(rows) {
    return (Array.isArray(rows) ? rows : [])
      .filter(r => r && +r.t)
      .slice()
      .sort((a, b) => +b.t - +a.t);
  }

  // 按间隔切会话。rows 为新局在前，所以相邻两条的差 = 上一局结束到下一局开始。
  function split(rows) {
    const out = [];
    let cur = [];
    for (const r of rows) {
      if (!cur.length || (cur[cur.length - 1].t - r.t) <= GAP_MIN * 60000) cur.push(r);
      else { out.push(cur); cur = [r]; }
    }
    if (cur.length) out.push(cur);
    return out;
  }

  function summarize(list) {
    const n = list.length;
    let wins = 0, d = 0, k = 0, a = 0;
    for (const r of list) {
      if (r.w) wins++;
      d += +r.d || 0;
      k += +r.k || 0;
      a += +r.a || 0;
    }
    // 连胜/连败：从最新一局往回数
    let streak = 0, type = '';
    for (const r of list) {
      const win = !!r.w;
      if (!type) { type = win ? 'win' : 'loss'; streak = 1; }
      else if ((type === 'win') === win) streak++;
      else break;
    }
    return {
      n,
      wins,
      losses: n - wins,
      wr: n ? Math.round(wins / n * 100) : null,
      dAvg: n ? +(d / n).toFixed(1) : null,
      kda: n ? +((k + a) / Math.max(1, d)).toFixed(1) : null,
      streak: { type, n: streak },
      from: list.length ? +list[list.length - 1].t : 0,
      to: list.length ? +list[0].t : 0
    };
  }

  /**
   * 当前会话 + 上一次会话。
   * @param {Array} rows 台账（新局在前；乱序也可，内部会排序）
   * @param {number} now 当前时间
   */
  function current(rows, now) {
    const t0 = +now || Date.now();
    const recent = norm(rows).filter(r => +r.t >= t0 - WINDOW_HOURS * 3600000 && +r.t <= t0 + 60000);
    const sessions = split(recent);
    const cur = sessions[0] || [];
    const prev = sessions[1] || [];
    return {
      games: cur.length,
      session: summarize(cur),
      previous: prev.length ? summarize(prev) : null,
      enough: cur.length >= MIN_SESSION
    };
  }

  /**
   * 开局前简报（1~2 行）。只给能数出来的事实：
   *   本次已打 N 局 · X 胜 Y 负 [· 当前 N 连胜/连败]
   *   [场均死亡 A，上一次会话 B（高/低 D）]
   */
  function brief(rows, now) {
    const c = current(rows, now);
    const lines = [];
    const s = c.session;
    if (!c.enough) return { ready: false, lines, session: s, previous: c.previous };
    let text = '本次已打 ' + s.n + ' 局 · ' + s.wins + ' 胜 ' + s.losses + ' 负';
    if (s.streak.n >= 2) text += ' · 当前 ' + s.streak.n + (s.streak.type === 'win' ? ' 连胜' : ' 连败');
    lines.push({ key: 'session', text });
    const p = c.previous;
    if (p && p.n >= MIN_SESSION && s.dAvg != null && p.dAvg != null) {
      const delta = +(s.dAvg - p.dAvg).toFixed(1);
      if (Math.abs(delta) >= DEATH_DELTA) {
        lines.push({
          key: 'form',
          text: '场均死亡 ' + s.dAvg + '，上一次会话 ' + p.dAvg + '（' + (delta > 0 ? '高' : '低') + ' ' + Math.abs(delta) + '）'
        });
      }
    }
    return { ready: true, lines, session: s, previous: p };
  }

  return { GAP_MIN, WINDOW_HOURS, MIN_SESSION, DEATH_DELTA, split, summarize, current, brief };
});
