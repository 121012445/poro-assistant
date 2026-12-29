// 敌方阵容和同路对位分开统计。仅有部分参与者时，可确认的敌人仍计入同场。
// 同路要求完整的 5 对 5 峡谷阵容，双方在同一位置各有唯一一人。胜负始终指整局。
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

  const ROLES = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', MID: 'mid',
    BOTTOM: 'adc', ADC: 'adc', BOT: 'adc', UTILITY: 'support', SUPPORT: 'support' };
  function roleOf(p) {
    const roles = new Set([p?.position, p?.teamPosition, p?.individualPosition]
      .map(v => ROLES[String(v || '').trim().toUpperCase()]).filter(Boolean));
    return roles.size === 1 ? [...roles][0] : '';
  }
  function isRift(g) {
    return [400, 420, 430, 440, 480, 490].includes(Number(g?.queueId));
  }

  // heroPool 按本人实际位置累计。role 指定时，只向 BP 提供该位置的同路记录。
  function build(games, puuid, opts) {
    const o = opts || {};
    const map = new Map();
    const myTotals = new Map();   // myChamp -> {n, w}
    const heroPool = new Map();
    const encounters = new Map();
    const seen = new Set();
    let skipped = 0, considered = 0, incomplete = 0;

    for (const g of Array.isArray(games) ? games : []) {
      if (!g || g.pendingSettlement || g.wasRemake || g.remake || !Array.isArray(g.participants)) { skipped++; continue; }
      if (o.queueId != null && Number(g.queueId) !== Number(o.queueId)) continue;
      if (o.family === 'rift' && !isRift(g)) continue;
      const ps = g.participants;
      const mine = ps.filter(p => p && puuid && p.puuid === puuid);
      const me = mine.length === 1 ? mine[0] : null;
      if (!me || me.wasRemake || me.winKnown === false || me.compareMissing?.includes('win')
          || ![true, false, 'Win', 'Fail', 'Loss'].includes(me.win)) { skipped++; continue; }
      const win = me.win === true || me.win === 'Win';
      const mySide = sideOf(me);
      const myChamp = champIdOf(me);
      if (mySide == null || !myChamp) { skipped++; continue; }
      const gameId = g.gid || g.gameId;
      if (gameId) {
        const key = String(g.platformId || '').toUpperCase() + ':' + gameId;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      // 与 app.js 的 hasRealPositions 一致。盲选等队列的楼层位置仅可用于同场统计。
      const role = [400, 420, 440, 490].includes(Number(g.queueId)) && roleOf(me);
      const allies = ps.filter(p => sideOf(p) === mySide);
      const knownRole = role && allies.filter(p => roleOf(p) === role).length === 1;
      if (knownRole && role === o.role) heroPool.set(myChamp, (heroPool.get(myChamp) || 0) + 1);
      const enemy = ps.filter(p => sideOf(p) != null && sideOf(p) !== mySide && champIdOf(p));
      if (!enemy.length) { skipped++; continue; }
      const knownPlayers = ps.map(p => p?.puuid).filter(Boolean);
      const slots = ps.map(p => +p?.participantId).filter(id => id > 0);
      const complete = ps.length === 10 && allies.length === 5 && enemy.length === 5
        && new Set(knownPlayers).size === knownPlayers.length && new Set(slots).size === slots.length
        && allies.every(champIdOf) && new Set(enemy.map(sideOf)).size === 1
        && new Set(enemy.map(champIdOf)).size === 5 && new Set(allies.map(champIdOf)).size === 5;
      if (!complete) incomplete++;
      const opposite = complete && knownRole && (!o.role || role === o.role)
        ? enemy.filter(p => roleOf(p) === role) : [];
      considered++;
      let mt = myTotals.get(myChamp);
      if (!mt) { mt = { n: 0, w: 0, incomplete: 0 }; myTotals.set(myChamp, mt); }
      if (!complete) mt.incomplete++;
      mt.n++; if (win) mt.w++;
      for (const ec of new Set(enemy.map(champIdOf))) {
        const key = myChamp + ':' + ec;
        let row = map.get(key);
        if (!row) {
          row = { myChamp, enemyChamp: ec, n: 0, wins: 0, laneN: 0, laneWins: 0, k: 0, d: 0, a: 0 };
          map.set(key, row);
        }
        if (!encounters.has(ec)) encounters.set(ec, { id: ec, n: 0, wins: 0, laneN: 0, laneWins: 0 });
        for (const stat of [row, encounters.get(ec)]) {
          stat.n++;
          if (win) stat.wins++;
          if (opposite.length === 1 && champIdOf(opposite[0]) === ec) {
            stat.laneN++;
            if (win) stat.laneWins++;
          }
        }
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
        n: r.n, wins: r.wins, laneN: r.laneN, laneWins: r.laneWins,
        rawWr: Math.round(rawWr * 1000) / 10,
        adjWr: Math.round(adjWr * 1000) / 10,
        baseline: Math.round(baseline * 1000) / 10,
        edge: r.n >= MIN_GAMES ? Math.round((adjWr - baseline) * 1000) / 10 : null,
        kda: +((r.k + r.a) / Math.max(1, r.d)).toFixed(2)
      };
    }).sort((a, b) => b.n - a.n || (b.edge || 0) - (a.edge || 0)).slice(0, MAX_ROWS);

    return { rows, considered, skipped, incomplete, myTotals: Object.fromEntries(myTotals),
      encounters: [...encounters.values()], heroPool: [...heroPool].map(([id, n]) => ({ id, n })) };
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
      return `<div class="cm-empty">还没有可用的对位数据。需要至少一名已确认的敌方英雄和本人的胜负记录。</div>`;
    }
    const myIds = [...new Set(map.rows.map(r => r.myChamp))]
      .sort((a, b) => (map.myTotals[b]?.n || 0) - (map.myTotals[a]?.n || 0));
    const sel = Number(st.myChamp) || myIds[0];
    const mine = map.rows.filter(r => r.myChamp === sel);
    const options = myIds.slice(0, 40).map(id =>
      `<option value="${id}"${id === sel ? ' selected' : ''}>${esc(nm(id))} (${map.myTotals[id]?.n || 0} 局)</option>`).join('');
    const byLane = mine.filter(r => r.laneN).sort((a, b) => b.laneN - a.laneN).slice(0, 5);
    const laneRow = r => `<div class="cm-row"><span class="cm-enemy">${esc(nm(r.enemyChamp))}</span>
      <span class="cm-stat">${r.laneWins} 胜 ${r.laneN - r.laneWins} 负</span>
      <span class="cm-wr">${r.laneN} 场</span><em>${r.laneN < MIN_GAMES ? '样本少' : ''}</em></div>`;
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
        <span>时的整局胜负</span>
      </div>
      <div class="cm-sum">${sel ? esc(nm(sel)) : ''} · ${map.myTotals[sel]?.n || 0} 局 · 基线胜率 ${map.myTotals[sel] ? Math.round(map.myTotals[sel].w / map.myTotals[sel].n * 100) : 0}% · ${map.myTotals[sel]?.incomplete || 0} 局阵容不完整，仅计入敌方阵容</div>
      <div class="cm-grid">
        <div class="cm-col"><div class="cm-col-head">同路对位</div>${byLane.map(laneRow).join('') || '<div class="cm-none">没有可确认的同路记录</div>'}</div>
        <div class="cm-col"><div class="cm-col-head">敌方阵容出现</div>${mine.slice(0, 5).map(rowHtml).join('')}</div>
      </div>
      <div class="cm-note">两栏各列出现最多的 5 名英雄，胜负按整局计算。敌方阵容满 ${MIN_GAMES} 场后显示胜率相对基线的差值（百分点），用贝叶斯平滑减小小样本的影响。</div>`;
  }

  return { MIN_GAMES, PRIOR_W, build, indexOf, summary, panelHtml };
});
