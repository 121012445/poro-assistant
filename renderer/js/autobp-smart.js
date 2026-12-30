'use strict';
// v1.8.0 F1：自动 BP 接入对位推荐，并跳过已被禁/已选英雄
// 推荐结果作为「智能优先池」，用户手动名单作为兜底；本模块只读，不写客户端。
(function () {
  const cache = new Map();
  const TTL = 5 * 60 * 1000;

  function unavailableOf(session) {
    const set = new Set();
    if (!session) return set;
    for (const b of (session.bannedChampions || [])) if (+b.championId > 0) set.add(+b.championId);
    for (const team of [session.myTeam, session.theirTeam]) {
      for (const p of (team || [])) if (+p.championId > 0) set.add(+p.championId);
    }
    for (const group of (session.actions || [])) {
      for (const a of (group || [])) {
        if (+a.championId > 0) set.add(+a.championId);
      }
    }
    return set;
  }

  async function loadTables(state) {
    const api = typeof lolAPI !== 'undefined' ? lolAPI : null;
    if (!api || typeof api.getOpggCounters !== 'function' || !state) return {};
    const advisors = typeof window !== 'undefined' ? window.PoroBPAdvisor : null;
    const dim = advisors && typeof advisors.filterOpts === 'function' ? JSON.stringify(advisors.filterOpts()) : '';
    const need = [];
    for (const e of (state.enemy || [])) if (e.id && e.pos) need.push(e.id + ':' + e.pos);
    const myId = state.myChampionId || state.myIntentId;
    if (myId && state.myPosition) need.push(myId + ':' + state.myPosition);
    const out = {};
    await Promise.all(need.map(async key => {
      const cached = cache.get(dim + '|' + key);
      if (cached && Date.now() - cached.at < TTL) { out[key] = cached.map; return; }
      const [id, pos] = key.split(':');
      try {
        const r = await api.getOpggCounters(+id, pos, advisors ? advisors.filterOpts() : undefined);
        if (!r || r.__error || !Array.isArray(r.rows)) return;
        const map = {};
        for (const row of r.rows) if (row && row.play > 0) map[String(row.championId)] = { play: row.play, wr: row.win / row.play };
        cache.set(dim + '|' + key, { at: Date.now(), map });
        out[key] = map;
      } catch (e) { /* 对位缺失时退回手动名单 */ }
    }));
    return out;
  }

  async function smartOrder(type, { session, manual = [] } = {}) {
    const unavailable = unavailableOf(session);
    const manualList = (Array.isArray(manual) ? manual : []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
    const advisors = typeof window !== 'undefined' ? window.PoroBPAdvisor : null;
    let smart = [];
    if (advisors && session && typeof advisors.readSession === 'function') {
      try {
        const state = advisors.readSession(session);
        const tables = await loadTables(state);
        const intents = (state.ally || []).filter(a => a.intent || a.locked).map(a => ({ id: a.id, pos: a.pos }));
        const recs = type === 'ban'
          ? advisors.recommendBans(state, tables, { intents })
          : advisors.recommendFor(state, tables, state.myPosition, { limit: 8 });
        smart = (recs || []).map(r => +r.id).filter(n => n > 0);
      } catch (e) { smart = []; }
    }
    const result = [], seen = new Set();
    for (const id of [...smart, ...manualList]) {
      if (unavailable.has(id) || seen.has(id)) continue;
      seen.add(id);
      result.push(id);
    }
    return result;
  }

  window.PoroAutoBPSmart = { unavailableOf, loadTables, smartOrder };
})();
