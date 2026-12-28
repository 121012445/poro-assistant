'use strict';
// 首页体验打磨增量层（只补强 home-redesign.js 已重组的 DOM，不改 home.js 数据与事件）：
//   ① 战绩行「精简 / 详细」双视图（默认精简，状态记忆；详细=原完整字段）
//   ② 近 10 场走势条可交互（hover 详情 + 点击直达对应战绩行）
//   ③ 时长单位标注 + 常用英雄中文名回填（字典懒加载后自动补齐）
// 所有节点带幂等标记，异常时静默退回原页面。
(function () {
  const PANEL_ID = 'playerPanel';
  const DENSITY_KEY = 'poroHomeRowDensity';
  const DENSITY_DEFAULT = 'compact';

  function $(s, root) { return (root || document).querySelector(s); }
  function $$(s, root) { return Array.from((root || document).querySelectorAll(s)); }

  function readDensity() {
    try { return localStorage.getItem(DENSITY_KEY) === 'detailed' ? 'detailed' : DENSITY_DEFAULT; }
    catch (e) { return DENSITY_DEFAULT; }
  }
  function saveDensity(v) {
    if (!['compact', 'detailed'].includes(v) || window.poroRestoreBusy?.()) return;
    try {
      localStorage.setItem(DENSITY_KEY, v);
    } catch {
      window.showToast?.('战绩行视图未保存，请重试。', 'negative');
    }
    syncDensity();
  }
  // 首页、全局搜索与存档共用同一套战绩行选项，独立于全局界面密度。
  window.poroHomeRows = Object.freeze({ read: readDensity, set: saveDensity, sync: syncDensity });
  window.addEventListener('storage', event => {
    if (event.key === DENSITY_KEY || event.key === null) syncDensity();
  });

  function readGames() {
    try { if (typeof homeGamesData !== 'undefined' && Array.isArray(homeGamesData)) return homeGamesData; }
    catch (e) {}
    return [];
  }
  function readOwner() {
    try { if (typeof homeGamesOwner !== 'undefined') return homeGamesOwner; }
    catch (e) {}
    return '';
  }
  // 与 home-redesign.js 的 myRows(10) 同序（新→旧），再 reverse 与柱序一致
  function myRows(limit) {
    const games = readGames(), owner = readOwner(), out = [];
    if (!owner) return out;
    for (let i = 0; i < games.length && out.length < limit; i++) {
      const g = games[i] || {};
      const me = (g.participants || []).find(p => p && p.puuid === owner);
      if (!me) continue;
      out.push({
        gid: g.gid, win: !!me.win,
        k: Number(me.k) || 0, d: Number(me.d) || 0, a: Number(me.a) || 0,
        dur: Number(g.dur) || 0, championId: Number(me.championId) || 0,
        mode: g.mode || ''
      });
    }
    return out;
  }

  function champNameOf(cid) {
    try {
      if (typeof champNumMap === 'object' && champNumMap) {
        const m = champNumMap[String(cid)];
        if (m) return m.title || m.name || '';
      }
    } catch (e) {}
    return '';
  }
  function champNameByKey(key) {
    if (!key) return '';
    try {
      const c = allChampions && allChampions[key];
      if (c) return c.title || c.name || '';
    } catch (e) {}
    return '';
  }
  function keyFromImg(src) {
    const m = String(src || '').match(/\/img\/champion\/([A-Za-z0-9_]+)\.png/i);
    return m ? m[1] : '';
  }
  function fmtDur(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  // ---------- ① 战绩行密度切换 ----------
  function ensureDensityControl(head) {
    if (!head || $('.hr-density', head)) return null;
    const box = document.createElement('div');
    box.className = 'hr-density';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', '战绩行密度');
    ['compact', 'detailed'].forEach(mode => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hr-density-btn';
      b.dataset.density = mode;
      b.textContent = mode === 'compact' ? '精简' : '详细';
      b.title = mode === 'compact' ? '保留 KDA、伤害与承伤，收起阵容和伤害转化' : '显示完整字段与双方名单';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        saveDensity(mode);
      });
      box.appendChild(b);
    });
    head.appendChild(box);
    return box;
  }

  function syncDensity() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    const density = readDensity();
    $$('.hr-matches, .home-games', panel).forEach(el => { el.dataset.density = density; });
    $$('.hr-density', panel).forEach(box => {
      $$('.hr-density-btn', box).forEach(b => {
        const on = b.dataset.density === density;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
  }

  // 名单 hover 显示完整 ID（原节点只有截断文本，无 title）
  function decorateRosters(panel) {
    $$('#homeGamesList .ako-card .ako-player', panel).forEach(el => {
      if (el.dataset.hrTip === '1') return;
      el.dataset.hrTip = '1';
      const who = el.classList.contains('ako-me') ? '（我）' : '';
      el.title = (el.textContent || '').trim() + who + ' · 点击查看该玩家战绩';
    });
  }

  // ---------- ② 走势条交互 ----------
  function decorateSpark(panel) {
    const rows = myRows(10).reverse();
    if (!rows.length) return;
    const bars = $$('.hr-spark-bars', panel);
    const dots = $$('.hr-acc-dots', panel);
    [bars, dots].forEach(group => {
      group.forEach(container => {
        const nodes = $$(':scope > span', container);
        if (nodes.length !== rows.length) return;
        nodes.forEach((s, i) => {
          const r = rows[i];
          if (!r) return;
          const cn = champNameOf(r.championId);
          s.dataset.gid = r.gid ? String(r.gid) : '';
          s.title = (r.win ? '胜' : '负') + (cn ? ' · ' + cn : '')
            + ' · ' + r.k + '/' + r.d + '/' + r.a
            + (r.dur ? ' · ' + fmtDur(r.dur) : '')
            + (r.mode ? ' · ' + r.mode : '');
        });
      });
    });
  }

  let flashTimer = null;
  function jumpToGame(gid) {
    const panel = document.getElementById(PANEL_ID);
    if (!panel || !gid) return;
    const card = $('#homeGamesList .ako-card[data-gid="' + gid.replace(/["\\]/g, '') + '"]', panel);
    if (!card) return;
    try {
      if (typeof expandOpggGame === 'function' && !card.classList.contains('expanded')) {
        expandOpggGame(card, card.dataset.gid || gid);
      }
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {}
    $$('.hr-row-flash', panel).forEach(el => el.classList.remove('hr-row-flash'));
    card.classList.add('hr-row-flash');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => card.classList.remove('hr-row-flash'), 2000);
  }

  // 委托绑定一次，走势条重绘后仍有效
  function bindSparkDelegation() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel || panel.dataset.hrPolishBind === '1') return;
    panel.dataset.hrPolishBind = '1';
    panel.addEventListener('click', (e) => {
      const hit = e.target && e.target.closest ? e.target.closest('.hr-spark-bars > span, .hr-acc-dots > span') : null;
      if (!hit || !hit.dataset.gid) return;
      e.stopPropagation();
      jumpToGame(hit.dataset.gid);
    });
  }

  // ---------- ③ 单位标注 + 常用英雄中文名 ----------
  function decorateStatLabels(panel) {
    const map = {
      '总游戏时长': '总游戏时长（时:分）',
      '场均用时': '场均用时（分:秒）'
    };
    $$('.hr-stats .stat-card-label', panel).forEach(el => {
      const raw = el.dataset.hrRawLabel || (el.dataset.hrRawLabel = el.textContent.trim());
      if (map[raw]) el.textContent = map[raw];
    });
  }

  let dictRetries = 0;
  function decorateChampNames(panel) {
    let pending = false;
    const rows = $$('.home-champ-row', panel);
    rows.forEach((row, idx) => {
      const label = $('.home-champ-row-name', row);
      if (!label) return;
      const text = label.textContent.trim();
      const key = keyFromImg($('img', row)?.src);
      let cn = key ? champNameByKey(key) : '';
      if (!cn) {
        // 从英文 ID 反查（如 Viego / Qiyana / Aatrox）
        try {
          const hit = Object.keys(allChampions || {}).find(k => k.toLowerCase() === text.toLowerCase());
          if (hit) cn = champNameByKey(hit);
        } catch (e) {}
      }
      if (!cn) { if (key || /^[A-Za-z0-9_ ]+$/.test(text)) pending = true; return; }
      if (text !== cn) {
        label.textContent = cn;
        const chip = $$('.hr-acc-preview .hr-chip b', panel)[idx];
        if (chip && /^[A-Za-z0-9_ ]+$/.test(chip.textContent.trim())) chip.textContent = cn;
      }
    });
    if (pending && dictRetries < 6) {
      dictRetries++;
      try { if (typeof ensureHexChampDict === 'function') ensureHexChampDict(); } catch (e) {}
      setTimeout(() => apply(), 1200);
    }
  }

  function apply() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    try {
      const head = $('.hr-matches .hr-games-head, .home-games .hr-games-head', panel);
      if (head) {
        ensureDensityControl(head);
        window.PoroPlay?.mountHome(head);
        syncDensity();
      }
      decorateRosters(panel);
      decorateSpark(panel);
      decorateStatLabels(panel);
      decorateChampNames(panel);
      bindSparkDelegation();
    } catch (e) {
      try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[HOME-POLISH] apply failed: ' + (e && e.message)); } catch (_) {}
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
      const panel = document.getElementById(PANEL_ID);
      if (panel) {
        clearInterval(timer);
        const mo = new MutationObserver(schedule);
        mo.observe(panel, { childList: true });
        schedule();
        setInterval(() => {
          const l = panel.querySelector('.home-layout');
          const m = panel.querySelector('.hr-matches');
          const head = panel.querySelector('.hr-games-head');
          if (l && l.dataset.hrDone === '1' && ((m && m.dataset.density !== readDensity()) || (head && !$('.hr-density', head)))) {
            schedule();
          }
        }, 1500);
      }
      if (++tries > 80) clearInterval(timer);
    }, 100);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
