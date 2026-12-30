'use strict';
// v1.8.0 F1：BP 复盘 —— 选人结束时落盘双方阵容、禁用名单与建议摘要
(function () {
  const KEY = 'poroBpReviews';
  const MAX = 20;
  let lastSession = null;

  function read() {
    try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function write(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch (e) {}
  }
  function namesOf(team) {
    return (team || []).map(p => {
      const c = (typeof champNumMap !== 'undefined' && champNumMap) ? champNumMap[String(p.championId)] : null;
      return { id: +p.championId || 0, name: c ? c.name : String(p.championId || '?'), pos: p.assignedPosition || p.position || '' };
    });
  }
  function remember(session) {
    if (session && session.myTeam) lastSession = session;
  }
  function capture(phase, prev) {
    if (!lastSession || phase === prev) return null;
    if (!(prev === 'ChampSelect' || lastSession._poroWasChampSelect)) return null;
    const review = {
      ts: new Date().toISOString(),
      myTeam: namesOf(lastSession.myTeam),
      theirTeam: namesOf(lastSession.theirTeam),
      bans: (lastSession.bannedChampions || []).map(b => +b.championId || 0).filter(Boolean),
      advice: lastSession._poroAdvice || ''
    };
    if (!review.myTeam.length && !review.theirTeam.length) return null;
    write([...read(), review]);
    lastSession = null;
    if (typeof window.refreshStatusCenter === 'function') window.refreshStatusCenter();
    return review;
  }
  function html() {
    const list = read().slice(-5).reverse();
    if (!list.length) return '<div class="bp-empty">暂无 BP 复盘记录，完成一局选人后自动生成</div>';
    return list.map(r => '<div class="sc-entry" style="cursor:default">'
      + '<b>' + new Date(r.ts).toLocaleString('zh-CN') + '</b>'
      + '<small>我方：' + r.myTeam.map(x => x.name).join('、') + '</small>'
      + '<small>敌方：' + r.theirTeam.map(x => x.name).join('、') + '</small>'
      + (r.advice ? '<small>建议：' + r.advice + '</small>' : '')
      + '</div>').join('');
  }
  window.PoroBPReview = { remember, capture, html, read, KEY };
})();
