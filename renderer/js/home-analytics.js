'use strict';
// 首页可分析性增量层（只补强 home-redesign.js / home-polish.js 已重组的 DOM，不改 home.js 数据与事件）：
//   ① 战绩组合筛选（模式 × 英雄 × 胜负 × 近 N 场）与筛选后汇总实时重算
//   ② 首页摘要模块显隐与拖拽排序（常用英雄 / 常一起玩 / 模式统计 / 最近复盘 / 近10场走势）
// 状态存 localStorage；异常时静默退回原页面。
(function () {
  const PANEL = 'playerPanel';
  const FILTER_KEY = 'poroHomeFiltersV1';
  const MODULE_KEY = 'poroHomeModulesV1';
  const MODULES = [
    { key: 'champs', label: '常用英雄' },
    { key: 'friends', label: '常一起玩' },
    { key: 'modes', label: '模式统计' },
    { key: 'coach', label: '最近复盘' },
    { key: 'spark', label: '近10场走势' }
  ];
  const DEFAULT_MOD = {
    on: { champs: 1, friends: 1, modes: 1, coach: 1, spark: 1 },
    order: MODULES.map(m => m.key)
  };

  function $(s, root) { return (root || document).querySelector(s); }
  function $$(s, root) { return Array.from((root || document).querySelectorAll(s)); }
  function readJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v && typeof v === 'object' ? v : fallback; }
    catch (e) { return fallback; }
  }
  function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  let fstate = Object.assign({ champ: 'all', result: 'all', range: 'all' }, readJSON(FILTER_KEY, {}));
  let mstate = (() => {
    const raw = readJSON(MODULE_KEY, {});
    const on = Object.assign({}, DEFAULT_MOD.on, raw.on || {});
    const order = Array.isArray(raw.order) ? raw.order.filter(k => MODULES.some(m => m.key === k)) : [];
    MODULES.forEach(m => { if (!order.includes(m.key)) order.push(m.key); });
    return { on, order };
  })();

  function readGames() {
    try { if (typeof homeGamesData !== 'undefined' && Array.isArray(homeGamesData)) return homeGamesData; } catch (e) {}
    return [];
  }
  function readOwner() {
    try { if (typeof homeGamesOwner !== 'undefined') return homeGamesOwner; } catch (e) {}
    return '';
  }
  function readMode() {
    try { if (typeof homeModeFilter !== 'undefined' && homeModeFilter) return homeModeFilter; } catch (e) {}
    return 'all';
  }
  function pageSize() {
    try { return Number(homeGameVisible) || Number(HOME_GAME_PAGE_SIZE) || 20; } catch (e) { return 20; }
  }
  function champNameOf(cid) {
    try {
      const m = champNumMap && champNumMap[String(cid)];
      if (m) return m.title || m.name || '';
    } catch (e) {}
    return '';
  }
  function myRows() {
    const games = readGames(), owner = readOwner(), out = [];
    for (let i = 0; i < games.length; i++) {
      const g = games[i] || {};
      const me = (g.participants || []).find(p => p && (p.puuid === owner || p.isLocalPlayer));
      if (!me) continue;
      out.push({
        g, win: !!me.win,
        cid: Number(me.championId) || 0,
        mode: g.mode || '',
        k: Number(me.k) || 0, d: Number(me.d) || 0, a: Number(me.a) || 0
      });
    }
    return out;
  }
  function isFiltering() {
    return fstate.champ !== 'all' || fstate.result !== 'all' || fstate.range !== 'all';
  }
  function filteredRows() {
    let rows = myRows();
    const mode = readMode();
    if (mode !== 'all') rows = rows.filter(r => r.mode === mode);
    if (fstate.range !== 'all') rows = rows.slice(0, Number(fstate.range) || 100);
    if (fstate.champ !== 'all') rows = rows.filter(r => String(r.cid) === String(fstate.champ));
    if (fstate.result !== 'all') rows = rows.filter(r => r.win === (fstate.result === 'win'));
    return rows;
  }

  // ---------- ① 组合筛选 + 汇总联动 ----------
  function ensureFilterUI(head) {
    if (!head || $('.ha-filters', head)) return null;
    const bar = document.createElement('div');
    bar.className = 'ha-filters';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '战绩组合筛选');

    const champ = document.createElement('select');
    champ.className = 'ha-select';
    champ.id = 'haChampFilter';
    champ.setAttribute('aria-label', '按英雄筛选');

    const result = document.createElement('select');
    result.className = 'ha-select';
    result.id = 'haResultFilter';
    result.setAttribute('aria-label', '按胜负筛选');
    result.innerHTML = '<option value="all">全部胜负</option><option value="win">仅胜场</option><option value="loss">仅负场</option>';

    const range = document.createElement('select');
    range.className = 'ha-select';
    range.id = 'haRangeFilter';
    range.setAttribute('aria-label', '按场次范围筛选');
    range.innerHTML = '<option value="all">全部场次</option><option value="10">近 10 场</option><option value="30">近 30 场</option><option value="100">近 100 场</option>';

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'ha-reset';
    reset.id = 'haFilterReset';
    reset.textContent = '清除筛选';

    const summary = document.createElement('div');
    summary.className = 'ha-sync-summary';
    summary.id = 'haSyncSummary';
    summary.hidden = true;

    champ.addEventListener('change', () => { fstate.champ = champ.value; onFilterChange(); });
    result.addEventListener('change', () => { fstate.result = result.value; onFilterChange(); });
    range.addEventListener('change', () => { fstate.range = range.value; onFilterChange(); });
    reset.addEventListener('click', () => {
      fstate = { champ: 'all', result: 'all', range: 'all' };
      onFilterChange();
    });

    [champ, result, range, reset].forEach(el => bar.appendChild(el));
    head.appendChild(bar);
    head.appendChild(summary);
    return bar;
  }

  function onFilterChange() {
    saveJSON(FILTER_KEY, fstate);
    syncFilterUI();
    if (isFiltering()) renderFilteredList();
    else {
      // 清除筛选后交还 home.js 自己渲染；不存在则主动重绘一次
      const list = document.getElementById('homeGamesList');
      const matches = list && $$('.ako-card', list).length;
      const expected = Math.min(pageSize(), myRows().filter(r => readMode() === 'all' || r.mode === readMode()).length);
      if (!matches || matches < expected) {
        try { if (typeof renderHomeGameList === 'function') renderHomeGameList(); } catch (e) {}
      }
    }
  }

  function refreshChampOptions() {
    const sel = $('#haChampFilter');
    if (!sel) return;
    const counts = {};
    myRows().forEach(r => { if (r.cid) counts[r.cid] = (counts[r.cid] || 0) + 1; });
    const ids = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    const html = '<option value="all">全部英雄</option>' + ids.map(cid =>
      '<option value="' + esc(cid) + '">' + esc(champNameOf(cid) || ('英雄 #' + cid)) + ' (' + counts[cid] + ')</option>'
    ).join('');
    if (sel.innerHTML !== html) {
      sel.innerHTML = html;
      if (fstate.champ !== 'all' && !counts[fstate.champ]) {
        fstate.champ = 'all';
        saveJSON(FILTER_KEY, fstate);
      }
    }
    sel.value = fstate.champ;
  }

  function syncFilterUI() {
    const panel = document.getElementById(PANEL);
    if (!panel) return;
    const on = isFiltering();
    $$('.hr-matches, .home-games', panel).forEach(el => { el.dataset.haFilter = on ? '1' : '0'; });
    const champ = $('#haChampFilter', panel);
    const result = $('#haResultFilter', panel);
    const range = $('#haRangeFilter', panel);
    const reset = $('#haFilterReset', panel);
    if (champ) champ.value = fstate.champ;
    if (result) result.value = fstate.result;
    if (range) range.value = fstate.range;
    if (reset) reset.hidden = !on;
    const count = $('.hr-games-count', panel);
    if (count) {
      if (on) {
        if (!count.dataset.haOrig) count.dataset.haOrig = count.textContent.trim();
        count.textContent = '筛选 ' + filteredRows().length + ' 场';
      } else if (count.dataset.haOrig) {
        count.textContent = count.dataset.haOrig;
      }
    }
    renderSummary(filteredRows());
  }

  function renderSummary(rows) {
    const el = $('#haSyncSummary');
    if (!el) return;
    if (!isFiltering()) { el.hidden = true; return; }
    const n = rows.length;
    const w = rows.filter(r => r.win).length;
    const wr = n ? Math.round(w / n * 100) : 0;
    const k = rows.reduce((s, r) => s + r.k, 0);
    const d = rows.reduce((s, r) => s + r.d, 0);
    const a = rows.reduce((s, r) => s + r.a, 0);
    const kda = ((k + a) / Math.max(1, d)).toFixed(2);
    el.hidden = false;
    el.innerHTML = '<span>筛选结果</span><b>' + n + ' 场</b>'
      + '<b class="' + (wr >= 50 ? 'pos' : 'neg') + '">' + w + '胜 ' + (n - w) + '负 (' + wr + '%)</b>'
      + '<span>场均 <b>' + (n ? (k / n).toFixed(1) : '0.0') + '/' + (n ? (d / n).toFixed(1) : '0.0') + '/' + (n ? (a / n).toFixed(1) : '0.0') + '</b></span>'
      + '<span>KDA <b>' + kda + '</b></span>';
  }

  let rebuilding = false;
  function renderFilteredList() {
    const list = document.getElementById('homeGamesList');
    if (!list || !isFiltering()) return;
    const rows = filteredRows();
    const visible = rows.slice(0, pageSize());
    let html = '';
    if (!visible.length) {
      html = '<div class="meta-loading">当前筛选条件下暂无对局，试试「清除筛选」</div>';
    } else {
      try { html = visible.map(r => buildHomeGameCard(r.g, { puuid: homeGamesOwner })).join(''); }
      catch (e) { return; }
      if (rows.length > visible.length) {
        html += '<button class="btn-secondary" style="width:100%;margin:8px 0;" onclick="loadMoreHomeGames()">继续加载 ('
          + visible.length + '/' + rows.length + ')</button>';
      }
    }
    rebuilding = true;
    list.innerHTML = html;
    setTimeout(() => { rebuilding = false; }, 0);
    syncFilterUI();
  }

  let observedList = null;
  let listObserver = null;
  function bindListObserver() {
    const list = document.getElementById('homeGamesList');
    if (!list) return;
    if (observedList === list) return;
    if (listObserver) listObserver.disconnect();
    observedList = list;
    listObserver = new MutationObserver(muts => {
      if (!isFiltering() || rebuilding) return;
      const bulk = muts.some(m => m.type === 'childList' && Array.from(m.addedNodes || [])
        .some(n => n && n.nodeType === 1 && (n.classList.contains('ako-card') || n.classList.contains('meta-loading'))));
      if (bulk) renderFilteredList();
    });
    listObserver.observe(list, { childList: true });
  }

  // ---------- ② 首页模块显隐与排序 ----------
  function ensureModuleUI(head) {
    if (!head || $('.ha-mod-btn', head)) return null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ha-mod-btn';
    btn.textContent = '自定义';
    btn.title = '自定义首页摘要模块的显隐与排序';
    btn.setAttribute('aria-expanded', 'false');

    const pop = document.createElement('div');
    pop.className = 'ha-mod-pop';
    pop.hidden = true;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '首页模块自定义');
    const title = document.createElement('div');
    title.className = 'ha-mod-pop-title';
    title.innerHTML = '<b>首页模块</b><small>勾选显隐 · 拖拽排序</small>';
    const rows = document.createElement('div');
    rows.className = 'ha-mod-rows';
    const tip = document.createElement('div');
    tip.className = 'ha-mod-pop-tip';
    tip.textContent = '设置仅保存在本机，不影响战绩数据';
    pop.appendChild(title);
    pop.appendChild(rows);
    pop.appendChild(tip);

    function setPop(open) {
      pop.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      const acc = head.closest('.hr-acc');
      if (acc) acc.classList.toggle('ha-pop-open', open);
      if (open) renderModulePop();
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setPop(pop.hidden);
    });
    document.addEventListener('click', (e) => {
      if (!pop.hidden && !pop.contains(e.target) && e.target !== btn) setPop(false);
    });
    head.appendChild(btn);
    head.appendChild(pop);
    return btn;
  }

  function renderModulePop() {
    const rows = $('.ha-mod-rows');
    if (!rows) return;
    let dragKey = null;
    rows.innerHTML = mstate.order.map((key, idx) => {
      const m = MODULES.find(x => x.key === key);
      if (!m) return '';
      const on = !!mstate.on[key];
      return '<div class="ha-mod-row' + (on ? '' : ' is-off') + '" draggable="true" data-key="' + key + '">'
        + '<span class="ha-mod-grip" title="拖拽排序">⋮⋮</span>'
        + '<label><input type="checkbox" data-key="' + key + '"' + (on ? ' checked' : '') + '> ' + esc(m.label) + '</label>'
        + '<span class="ha-mod-move"><button type="button" data-move="-1" title="上移"' + (idx === 0 ? ' disabled' : '') + '>↑</button>'
        + '<button type="button" data-move="1" title="下移"' + (idx === mstate.order.length - 1 ? ' disabled' : '') + '>↓</button></span>'
        + '</div>';
    }).join('');

    $$('input[type="checkbox"]', rows).forEach(cb => {
      cb.addEventListener('change', () => {
        mstate.on[cb.dataset.key] = cb.checked ? 1 : 0;
        saveJSON(MODULE_KEY, mstate);
        applyModules();
        renderModulePop();
      });
    });
    $$('[data-move]', rows).forEach(b => {
      b.addEventListener('click', () => {
        const key = b.closest('.ha-mod-row').dataset.key;
        const i = mstate.order.indexOf(key);
        const j = i + Number(b.dataset.move);
        if (i < 0 || j < 0 || j >= mstate.order.length) return;
        mstate.order.splice(i, 1);
        mstate.order.splice(j, 0, key);
        saveJSON(MODULE_KEY, mstate);
        applyModules();
        renderModulePop();
      });
    });
    $$('.ha-mod-row', rows).forEach(row => {
      row.addEventListener('dragstart', (e) => { dragKey = row.dataset.key; row.classList.add('is-drag'); try { e.dataTransfer.effectAllowed = 'move'; } catch (_) {} });
      row.addEventListener('dragend', () => { row.classList.remove('is-drag'); $$('.ha-mod-row.is-over', rows).forEach(x => x.classList.remove('is-over')); });
      row.addEventListener('dragover', (e) => { if (!dragKey) return; e.preventDefault(); row.classList.add('is-over'); });
      row.addEventListener('dragleave', () => row.classList.remove('is-over'));
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        row.classList.remove('is-over');
        const to = row.dataset.key;
        if (!dragKey || dragKey === to) return;
        const from = mstate.order.indexOf(dragKey), dest = mstate.order.indexOf(to);
        if (from < 0 || dest < 0) return;
        mstate.order.splice(from, 1);
        mstate.order.splice(dest, 0, dragKey);
        saveJSON(MODULE_KEY, mstate);
        applyModules();
        renderModulePop();
      });
    });
  }

  function applyModules() {
    const panel = document.getElementById(PANEL);
    if (!panel) return;
    const idx = k => mstate.order.indexOf(k);
    const body = $('.hr-acc-body', panel);
    const bottom = $('.home-bottom', body);
    const champs = $('.home-champs', body);
    const friends = $('.home-friends', body);
    const modes = $('.home-mode-stats', body);
    const coach = $('.postgame-coach', body);
    const spark = $('.hr-spark', panel);
    const sparkDots = $('.hr-acc-dots', panel);

    if (champs) { champs.hidden = !mstate.on.champs; champs.style.order = String(Math.max(0, idx('champs'))); }
    if (friends) { friends.hidden = !mstate.on.friends; friends.style.order = String(Math.max(0, idx('friends'))); }
    if (bottom) {
      const any = !!(mstate.on.champs || mstate.on.friends);
      bottom.hidden = !any;
      bottom.style.order = String(Math.max(0, Math.min(idx('champs') < 0 ? 99 : idx('champs'), idx('friends') < 0 ? 99 : idx('friends'))));
      bottom.classList.toggle('is-single', !(mstate.on.champs && mstate.on.friends));
    }
    if (modes) { modes.hidden = !mstate.on.modes; modes.style.order = String(Math.max(0, idx('modes'))); }
    if (coach) { coach.hidden = !mstate.on.coach; coach.style.order = String(Math.max(0, idx('coach'))); }
    if (spark) spark.hidden = !mstate.on.spark;
    if (sparkDots) sparkDots.hidden = !mstate.on.spark;

    let hint = $('.ha-mod-empty', body);
    const anyAcc = !!(mstate.on.champs || mstate.on.friends || mstate.on.modes || mstate.on.coach);
    if (!anyAcc && body) {
      if (!hint) { hint = document.createElement('div'); hint.className = 'ha-mod-empty'; hint.textContent = '摘要模块已全部隐藏，点右上角「自定义」恢复'; body.appendChild(hint); }
      hint.hidden = false;
    } else if (hint) hint.hidden = true;
  }

  function apply() {
    const panel = document.getElementById(PANEL);
    if (!panel) return;
    try {
      const head = $('.hr-games-head', panel);
      if (head) {
        ensureFilterUI(head);
        refreshChampOptions();
        syncFilterUI();
      }
      const accHead = $('.hr-acc-head', panel);
      if (accHead) ensureModuleUI(accHead);
      applyModules();
      bindListObserver();
      if (isFiltering()) renderFilteredList();
    } catch (e) {
      try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[HOME-ANALYTICS] apply failed: ' + (e && e.message)); } catch (_) {}
    }
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; apply(); });
  }

  function init() {
    let tries = 0;
    const timer = setInterval(() => {
      const panel = document.getElementById(PANEL);
      if (panel) {
        clearInterval(timer);
        new MutationObserver(schedule).observe(panel, { childList: true });
        schedule();
        setInterval(() => {
          const head = panel.querySelector('.hr-games-head');
          const accHead = panel.querySelector('.hr-acc-head');
          const champSel = $('#haChampFilter', panel);
          if (head && (!$('.ha-filters', head) || (champSel && !champSel.innerHTML.includes('全部英雄')))) schedule();
          if (accHead && !$('.ha-mod-btn', accHead)) schedule();
        }, 1800);
      }
      if (++tries > 80) clearInterval(timer);
    }, 100);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
