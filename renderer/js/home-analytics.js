'use strict';
// 首页可分析性增量层：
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

  let mstate = (() => {
    const raw = readJSON(MODULE_KEY, {});
    const on = Object.assign({}, DEFAULT_MOD.on, raw.on || {});
    const order = Array.isArray(raw.order) ? raw.order.filter(k => MODULES.some(m => m.key === k)) : [];
    MODULES.forEach(m => { if (!order.includes(m.key)) order.push(m.key); });
    return { on, order };
  })();

  // 先取该模式最近 N 局，再在该样本内选英雄与胜负。选择结果交给
  // home.js 统一分页、渲染、关联标记，避免观察器二次改写战绩列表。
  const defaults = () => ({ champ: 'all', result: 'all', range: 'all' });
  const saved = readJSON(FILTER_KEY, {});
  const fstate = defaults();
  if (/^[1-9]\d*$/.test(saved.champ)) fstate.champ = String(saved.champ);
  if (['win', 'loss'].includes(saved.result)) fstate.result = saved.result;
  if (['10', '20', '30', '50', '100'].includes(saved.range)) fstate.range = saved.range;
  let owner, currentList = null, marksOnly = false;
  const player = g => findProfileParticipant(g, { puuid: homeGamesOwner });
  const modeGames = games => homeModeFilter === 'all' ? games : games.filter(g => g.mode === homeModeFilter);
  function prepare(games) {
    // 首次进入还原本机筛选，换人时不把上一个人的条件带到新档案。
    if (owner !== undefined && owner !== homeGamesOwner) {
      homeModeFilter = 'all';
      Object.assign(fstate, defaults());
    }
    owner = homeGamesOwner;
    if (fstate.champ !== 'all' && !games.some(g => String(player(g)?.championId) === fstate.champ)) {
      fstate.champ = 'all';
    }
  }
  function selectGames(games) {
    const sample = modeGames(games);
    const scope = fstate.range === 'all' ? sample : sample.slice(0, Number(fstate.range));
    return scope.filter(g => {
      const me = player(g);
      return me && (fstate.champ === 'all' || String(me.championId) === fstate.champ)
        && (fstate.result === 'all' || !!me.win === (fstate.result === 'win'));
    });
  }
  function canExtend(games) {
    return fstate.range === 'all' || modeGames(games).length < Number(fstate.range);
  }
  function sync(list, marked) {
    currentList = list;
    marksOnly = marked;
    const head = $('#playerPanel .hr-games-head');
    if (head) renderFilters(head);
  }
  window.PoroHomeFilters = {
    prepare, select: selectGames, canExtend, sync,
    signature: () => JSON.stringify([homeModeFilter, fstate, marksOnly])
  };

  function ensureFilterUI(head) {
    if ($('.ha-filters', head)) return;
    const bar = document.createElement('div');
    bar.className = 'ha-filters';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '战绩组合筛选');
    const mode = $('#homeModeFilter', head);
    if (mode) { mode.before(bar); bar.append(mode); }
    else head.append(bar);
    function addSelect(id, key, label, options) {
      const sel = document.createElement('select');
      sel.id = id;
      sel.className = 'ha-select';
      sel.setAttribute('aria-label', label);
      for (const [value, name] of options) sel.add(new Option(name, value));
      sel.addEventListener('change', () => {
        fstate[key] = sel.value;
        saveJSON(FILTER_KEY, fstate);
        homeGameVisible = HOME_GAME_PAGE_SIZE;
        renderHomeGameList();
      });
      bar.append(sel);
      return sel;
    }
    addSelect('haChampFilter', 'champ', '按英雄筛选', []);
    addSelect('haResultFilter', 'result', '按胜负筛选', [['all','全部胜负'], ['win','仅胜场'], ['loss','仅负场']]);
    const range = addSelect('haRangeFilter', 'range', '按场次范围筛选',
      [['all','全部场次'], ...[10,20,30,50,100].map(n => [n, '近 ' + n + ' 场'])]);
    range.title = '先取当前模式近 N 场，再筛选英雄、胜负及标记';
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'ha-reset';
    reset.id = 'haFilterReset';
    reset.textContent = '重置';
    reset.title = '清除模式、英雄、胜负、场次及标记筛选';
    reset.setAttribute('aria-label', '重置全部战绩筛选');
    reset.addEventListener('click', () => {
      Object.assign(fstate, defaults());
      saveJSON(FILTER_KEY, fstate);
      homeModeFilter = 'all';
      homeGameVisible = HOME_GAME_PAGE_SIZE;
      renderHomeModeFilter();
      const mark = $('#pf-mark-filter[aria-pressed="true"]');
      if (mark) mark.click();
      else renderHomeGameList();
      $('#homeModeFilter select')?.focus({preventScroll:true});
    });
    bar.append(reset);
    const summary = document.createElement('div');
    summary.className = 'ha-sync-summary';
    summary.id = 'haSyncSummary';
    summary.setAttribute('role','status');
    summary.setAttribute('aria-atomic','true');
    bar.after(summary);
    const toggle = $('.rk-toggle', head);
    if (toggle) toggle.title = '是否将训练和自定义对局计入统计，记住此设置';
    const marks = $('#pf-mark-filter');
    if (marks) reset.before(marks);
  }

  function refreshChampOptions(sel) {
    const counts = new Map();
    for (const g of homeGamesData) {
      const cid = Number(player(g)?.championId);
      if (cid) counts.set(cid, (counts.get(cid) || 0) + 1);
    }
    const choices = [...counts].sort((a,b) => b[1] - a[1]);
    const html = '<option value="all">全部英雄</option>' + choices.map(([cid,n]) => {
      const info = champNumMap?.[String(cid)];
      const label = info?.title || info?.name || homeChampMeta?.[cid]?.name || ('英雄 #' + cid);
      return '<option value="' + cid + '">' + esc(label) + ' (' + n + ')</option>';
    }).join('');
    if (sel.dataset.options !== html) {
      sel.innerHTML = html;
      sel.dataset.options = html;
    }
    sel.value = fstate.champ;
  }

  function renderFilters(head) {
    if (!Array.isArray(homeGamesData) || !head.closest('.home-games')?.querySelector('#homeGamesList')) return;
    ensureFilterUI(head);
    refreshChampOptions($('#haChampFilter', head));
    $('#haResultFilter', head).value = fstate.result;
    $('#haRangeFilter', head).value = fstate.range;
    let active = marksOnly;
    for (const el of $$('.ha-filters select', head)) {
      const on = el.value !== 'all';
      el.classList.toggle('ha-active', on);
      if (el.id !== 'haRangeFilter') el.title = el.selectedOptions[0]?.textContent || '';
      if (on) active = true;
    }
    const list = currentList || selectGames(homeGamesData);
    const count = $('.hr-games-count', head), summary = $('#haSyncSummary', head);
    const n = list.length;
    const players = list.map(player).filter(Boolean);
    const w = players.filter(p => p.win).length;
    const total = stat => players.reduce((s,p) => s + (Number(p[stat]) || 0),0);
    const k = total('k'), d = total('d'), a = total('a');
    const kda = ((k+a) / Math.max(1,d)).toFixed(2);
    const wr = n ? Math.round(100*w/n) : 0;
    const label = n ? w + '胜 ' + (n-w) + '负 · ' + wr + '% · KDA ' + kda : '无符合条件的对局';
    const info = '已加载 ' + homeGamesData.length + ' 场' + (active ? '，符合 ' + n + ' 场' : '') + ' · ' + label
      + (n ? ' · 场均 ' + [k,d,a].map(v => (v/n).toFixed(1)).join('/') : '');
    $('#haFilterReset', head).disabled = !active;
    head.closest('.home-games').dataset.haFilter = active ? '1' : '0';
    if (count) {
      count.textContent = (active ? '筛选 ' : '共 ') + n + ' 场';
      count.title = info;
    }
    summary.title = info;
    summary.setAttribute('aria-label', info);
    summary.innerHTML = n ? '<b class="' + (wr >= 50 ? 'pos' : 'neg') + '">' + w + '胜 ' + (n-w) +
      '负 · ' + wr + '%</b><span>KDA ' + kda + '</span>' : '暂无对局';
    summary.hidden = !active;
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
      // 排序会替换当前行，使用原始事件路径判定点击是否来自弹层内。
      if (!pop.hidden && !e.composedPath().includes(pop) && e.target !== btn) setPop(false);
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
      if (head) renderFilters(head);
      const accHead = $('.hr-acc-head', panel);
      if (accHead) ensureModuleUI(accHead);
      applyModules();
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
          if (head && panel.querySelector('#homeGamesList') && (!$('.ha-filters', head) || (champSel && !champSel.innerHTML.includes('全部英雄')))) schedule();
          if (accHead && !$('.ha-mod-btn', accHead)) schedule();
        }, 1800);
      }
      if (++tries > 80) clearInterval(timer);
    }, 100);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
