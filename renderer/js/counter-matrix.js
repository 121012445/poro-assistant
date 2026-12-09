// 个人反制指数矩阵 (P1)
//
// 通用克制表告诉你「亚索理论上打不过谁」, 但那是全体玩家的平均。这里算的是
// **你自己**用某英雄打某个对手英雄的历史表现 —— 同样的对位, 你的实际胜率可能
// 和通用表完全不同, 这才是 BP 阶段真正能用的信息。
//
// 数据源: 原始战绩的 participants (必须完整 10 人)。国服列表接口通常已带全;
// 外服(日服)列表接口每局只有自己 1 人, 需先经 hydrateLcuParticipants 补详情。
// ** participants 不足 2 人的对局一律跳过, 绝不拿单人数据算出 100% 假胜率。
//
// 防误判: 用贝叶斯平滑把小样本往该英雄自己的总体胜率拉, 样本 < MIN_GAMES
// 只给场次不给指数。纯计算模块, Node 下可直接 require。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroCounter = api;
  else if (root) root.PoroCounter = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const MIN_GAMES = 3;        // 低于此样本只报场次, 不给反制指数
  const PRIOR_W = 6;          // 平滑强度: 相当于先假设有 6 局该英雄平均水平
  const MAX_ROWS = 400;       // 矩阵上限, 防止极端玩家数据撑爆配置

  function sideOf(p) {
    const v = p && p.teamId != null ? +p.teamId : (p && p.team != null ? +p.team : NaN);
    return Number.isFinite(v) && v !== 0 ? v : null;
  }

  function champIdOf(p) {
    const v = p && (p.championId != null ? p.championId : p.champion);
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  /**
   * 从原始战绩构建矩阵。
   * @param {Array} games normalizeGame 之后的对局, participants 为完整 10 人
   * @param {string} puuid 本机主人
   * @param {object} opts { queueId: 只统计指定队列, family: 'rift'|'aram'|'mayhem'|'arena' }
   */
  function build(games, puuid, opts) {
    const o = opts || {};
    const map = new Map();
    const myTotals = new Map();   // myChamp -> {n, w}
    let skipped = 0, considered = 0;

    for (const g of Array.isArray(games) ? games : []) {
      if (!g || !Array.isArray(g.participants)) { skipped++; continue; }
      const ps = g.participants;
      if (ps.length < 2) { skipped++; continue; }   // 单人列表数据, 不碰
      if (o.queueId != null && Number(g.queueId) !== Number(o.queueId)) continue;
      const me = ps.find(p => p && p.puuid && puuid && p.puuid === puuid);
      if (!me) continue;
      const mySide = sideOf(me);
      const myChamp = champIdOf(me);
      if (mySide == null || !myChamp) { skipped++; continue; }
      const enemy = ps.filter(p => p && sideOf(p) !== mySide && champIdOf(p) > 0);
      if (!enemy.length) { skipped++; continue; }
      considered++;
      let mt = myTotals.get(myChamp);
      if (!mt) { mt = { n: 0, w: 0 }; myTotals.set(myChamp, mt); }
      mt.n++; if (me.win) mt.w++;
      for (const e of enemy) {
        const ec = champIdOf(e);
        const key = myChamp + ':' + ec;
        let row = map.get(key);
        if (!row) { row = { myChamp, enemyChamp: ec, n: 0, wins: 0, k: 0, d: 0, a: 0 }; map.set(key, row); }
        row.n++;
        if (me.win) row.wins++;
        row.k += Number(me.k) || 0;
        row.d += Number(me.d) || 0;
        row.a += Number(me.a) || 0;
      }
    }

    const rows = [...map.values()].map(r => {
      const mt = myTotals.get(r.myChamp) || { n: r.n, w: r.wins };
      const baseline = mt.n ? mt.w / mt.n : 0.5;
      // 平滑到该英雄自己的总体胜率, 而不是全局 50% —— 冷门英雄本身胜率就低,
      // 拿 50% 当先验会把"用这个英雄本来就更难赢"误算成对手克制。
      const adjWr = (r.wins + PRIOR_W * baseline) / (r.n + PRIOR_W);
      const rawWr = r.wins / r.n;
      return {
        myChamp: r.myChamp, enemyChamp: r.enemyChamp,
        n: r.n, wins: r.wins,
        rawWr: Math.round(rawWr * 1000) / 10,
        adjWr: Math.round(adjWr * 1000) / 10,
        baseline: Math.round(baseline * 1000) / 10,
        edge: r.n >= MIN_GAMES ? Math.round((adjWr - baseline) * 1000) / 10 : null,
        kda: +((r.k + r.a) / Math.max(1, r.d)).toFixed(2)
      };
    }).sort((a, b) => b.n - a.n || (b.edge || 0) - (a.edge || 0)).slice(0, MAX_ROWS);

    return { rows, considered, skipped, myTotals: Object.fromEntries(myTotals) };
  }

  function indexOf(map, myChamp, enemyChamp) {
    if (!map) return null;
    return map.rows.find(r => r.myChamp === Number(myChamp) && r.enemyChamp === Number(enemyChamp)) || null;
  }

  /** 某个自己英雄的最强/最弱对手 (只取样本足够的) */
  function summary(map, myChamp, limit) {
    const rows = (map && map.rows || []).filter(r => r.myChamp === Number(myChamp) && r.edge != null);
    const n = limit || 5;
    return {
      best: rows.slice().sort((a, b) => b.edge - a.edge || b.n - a.n).slice(0, n),
      worst: rows.slice().sort((a, b) => a.edge - b.edge || b.n - a.n).slice(0, n),
      total: rows.length
    };
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  /**
   * 成长页面板。nameOf(champId) 由调用方提供 (英雄名), 没有则回退显示 id。
   * state.myChamp 为当前选中的自己英雄。
   */
  function panelHtml(map, state, nameOf) {
    const st = state || {};
    const nm = typeof nameOf === 'function' ? nameOf : (id => String(id));
    if (!map || !map.rows || !map.rows.length) {
      return `<div class="cm-empty">还没有可用的对位数据。需要完整 10 人的对局战绩；外服如果只拉到单人数据，本模块会跳过这些局。</div>`;
    }
    const myIds = [...new Set(map.rows.map(r => r.myChamp))]
      .sort((a, b) => (map.myTotals[b]?.n || 0) - (map.myTotals[a]?.n || 0));
    const sel = Number(st.myChamp) || myIds[0];
    const mine = map.rows.filter(r => r.myChamp === sel);
    const options = myIds.slice(0, 40).map(id =>
      `<option value="${id}"${id === sel ? ' selected' : ''}>${esc(nm(id))} (${map.myTotals[id]?.n || 0} 局)</option>`).join('');
    const s = summary(map, sel);
    const rowHtml = r => {
      const cls = r.edge == null ? '' : r.edge > 0 ? 'up' : r.edge < 0 ? 'down' : '';
      const edge = r.edge == null
        ? '<em>样本不足</em>'
        : `<b class="${cls}">${r.edge > 0 ? '+' : ''}${r.edge}</b>`;
      return `<div class="cm-row"><span class="cm-enemy">${esc(nm(r.enemyChamp))}</span>
        <span class="cm-stat">${r.wins}/${r.n} 胜</span>
        <span class="cm-wr">${r.rawWr}%</span>${edge}</div>`;
    };
    return `<div class="cm-head">
        <span>我用</span>
        <select class="cm-select" onchange="growthCounterSet('myChamp',this.value)">${options}</select>
        <span>打这些对手的历史表现</span>
      </div>
      <div class="cm-sum">${sel ? esc(nm(sel)) : ''} · ${map.myTotals[sel]?.n || 0} 局 · 基线胜率 ${map.myTotals[sel] ? Math.round(map.myTotals[sel].w / map.myTotals[sel].n * 100) : 0}%；反制指数 = 平滑胜率 − 基线（百分点）</div>
      <div class="cm-grid">
        <div class="cm-col"><div class="cm-col-head good">好打</div>${s.best.map(rowHtml).join('') || '<div class="cm-none">样本不足</div>'}</div>
        <div class="cm-col"><div class="cm-col-head bad">难打</div>${s.worst.map(rowHtml).join('') || '<div class="cm-none">样本不足</div>'}</div>
      </div>
      <div class="cm-note">每个对位至少 ${MIN_GAMES} 局才给指数；小样本已用贝叶斯平滑拉回该英雄自身基线。这是你的历史手感，不是版本强度表。</div>`;
  }

  return { MIN_GAMES, PRIOR_W, build, indexOf, summary, panelHtml };
});
