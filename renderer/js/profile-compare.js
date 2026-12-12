// 1.7.31 多玩家并排对比。
// 设计纪律：
//   1. 零新增请求 —— 只对比"已经打开过档案"的玩家，数据由 home.js 加载完后 remember() 送入；
//   2. 最多 3 人，超出提示先移除，避免并排列被挤成读不清的窄条；
//   3. 只做事实并排（场次/胜率/KDA/段位/常用英雄），不排名、不打分、不预测；
//   4. 不碰首页 20+ 变量的 buildHomeTemplate，独立浮层渲染，避免污染已稳定的布局。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroCompare = api;
  else if (root) root.PoroCompare = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const MAX = 3;
  const STORE_KEY = 'poroProfileCompare.v1';
  let items = [];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
  function safeRead() {
    try {
      const raw = (typeof localStorage !== 'undefined' && localStorage.getItem(STORE_KEY)) || '';
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter(x => x && x.puuid).slice(0, MAX) : [];
    } catch (e) { return []; }
  }
  function persist() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORE_KEY, JSON.stringify(items));
    } catch (e) {}
  }
  function init() { if (!items.length) items = safeRead(); }

  // home.js 在档案加载完成后调用；只更新同 puuid 的快照，不自动钉住。
  function remember(snap) {
    if (!snap || !snap.puuid) return;
    init();
    const i = items.findIndex(x => x.puuid === snap.puuid);
    const clean = {
      puuid: snap.puuid,
      name: String(snap.name || '未知'),
      rank: String(snap.rank || ''),
      games: Number(snap.games) || 0,
      wins: Number(snap.wins) || 0,
      wr: Number(snap.wr) || 0,
      kda: String(snap.kda || '--'),
      top: Array.isArray(snap.top) ? snap.top.slice(0, 3) : [],
      platformId: String(snap.platformId || ''),
      at: Date.now()
    };
    if (i >= 0) items[i] = clean; else items.push(clean);
    if (items.length > MAX) items = items.slice(-MAX);
    persist();
    render();
  }

  // 把当前已加载档案加入对比；返回 'ok' | 'duplicate' | 'full'
  function pin(snap) {
    if (!snap || !snap.puuid) return 'duplicate';
    init();
    if (items.some(x => x.puuid === snap.puuid)) return 'duplicate';
    if (items.length >= MAX) return 'full';
    remember(snap);
    return 'ok';
  }
  function remove(puuid) {
    init();
    items = items.filter(x => x.puuid !== puuid);
    persist();
    render();
  }
  function clear() {
    items = [];
    persist();
    render();
  }
  function snapshotOfCurrent() {
    return (typeof window !== 'undefined' && window._poroCurrentProfileSnapshot) || null;
  }

  function row(label, value, cls) {
    return `<div class="pc-row"><span>${esc(label)}</span><b${cls ? ` class="${esc(cls)}"` : ''}>${esc(value)}</b></div>`;
  }
  function columnHtml(x) {
    const wrCls = Number(x.wr) >= 55 ? 'up' : Number(x.wr) <= 45 ? 'down' : '';
    const tops = x.top.length
      ? x.top.map(t => `<span class="pc-champ" title="${esc(t.name)} ${t.games} 场">${esc(t.name || '?')}<i>${Number(t.games) || 0}</i></span>`).join('')
      : '<span class="pc-none">暂无</span>';
    return `<div class="pc-col">
      <div class="pc-col-head"><b title="${esc(x.name)}">${esc(x.name)}</b><button type="button" class="pc-x" onclick="event.stopPropagation();PoroCompare.remove('${esc(x.puuid)}')" title="移出对比">×</button></div>
      ${row('段位', x.rank || '--')}
      ${row('场次', x.games || 0)}
      ${row('胜率', (x.games ? x.wr + '%' : '--'), wrCls)}
      ${row('KDA', x.kda || '--')}
      <div class="pc-top"><small>常用英雄 · 近 ${x.games} 场</small><div class="pc-champs">${tops}</div></div>
    </div>`;
  }
  function render() {
    if (typeof document === 'undefined') return;
    const host = document.getElementById('homeCompareHost');
    if (!host) return;
    if (!items.length) { host.innerHTML = ''; host.hidden = true; return; }
    host.hidden = false;
    host.innerHTML = `<div class="pc-card">
      <div class="pc-head"><b>玩家对比</b><span>${items.length} / ${MAX} 人 · 仅对比已打开过档案的玩家</span>
        <button type="button" class="pc-clear" onclick="PoroCompare.clear()">清空</button></div>
      <div class="pc-grid">${items.map(columnHtml).join('')}</div>
      <p class="pc-foot">只并排展示已有数据，不排名、不打分、不是胜率预测。</p>
    </div>`;
  }
  function toggle() {
    const host = document.getElementById('homeCompareHost');
    if (!host) return;
    render();
    host.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function pinCurrent() {
    const snap = snapshotOfCurrent();
    if (!snap) {
      try { if (typeof showToast === 'function') showToast('先打开一名玩家的档案，再加入对比', 'info'); } catch (e) {}
      return;
    }
    const r = pin(snap);
    if (r === 'full') {
      try { if (typeof showToast === 'function') showToast('最多对比 3 人，请先移出一位', 'warning'); } catch (e) {}
      return;
    }
    if (r === 'duplicate') {
      try { if (typeof showToast === 'function') showToast('这名玩家已在对比中', 'info'); } catch (e) {}
      return;
    }
    render();
    const host = document.getElementById('homeCompareHost');
    if (host) host.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  return { MAX, remember, pin, remove, clear, render, toggle, pinCurrent, items: () => items.slice() };
});
