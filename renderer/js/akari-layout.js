'use strict';
// 布局骨架: 9 个平铺页面收拢为 5 个主入口 + 二级 tab。
// 核心: 运行时重组 DOM, 不改任何原始 HTML / 页面 ID / 控件事件绑定 —— 功能零风险。
// 原 switchPage 保留为底层实现, 这里只包装它来同步新侧栏与二级 tab 的选中态。
(function () {
  const ICONS = {
    stats: '<path d="M3 3v18h18"/><rect x="7" y="12" width="3" height="6"/><rect x="12" y="8" width="3" height="10"/><rect x="17" y="5" width="3" height="13"/>',
    player: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    game: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    champion: '<path d="M12 2L3 7v6c0 5 3.8 8.3 9 9 5.2-.7 9-4 9-9V7z"/><path d="M9 12l2 2 4-4"/>',
    tools: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>'
  };
  const GROUPS = [
    { key: 'stats', label: '战绩', pages: ['home'] },
    { key: 'player', label: '玩家', pages: ['profile', 'growth', 'blacklist'] },
    { key: 'game', label: '对局', pages: ['live', 'hex'] },
    { key: 'champion', label: '英雄', pages: ['champions', 'bechroma'] },
    { key: 'tools', label: '工具', pages: ['tools'] }
  ];
  const PAGE_LABELS = {
    home: '对局战绩', profile: '我的画像', growth: '成长', blacklist: '玩家记忆',
    live: '实时对局', hex: '强化资料', champions: '英雄库', bechroma: '精粹炫彩', tools: '工具箱'
  };
  const upgraded = () => document.documentElement.dataset.glacier === 'on';
  const NEW_GROUPS = GROUPS.map(g => ({...g, pages: ({
    player: ['profile', 'friends', 'growth', 'blacklist'], game: ['live'],
    champion: ['champions', 'hex'], tools: ['tools', 'bechroma']
  })[g.key] || g.pages}));
  PAGE_LABELS.friends = '好友';
  const route = p => upgraded() && p === 'blacklist' && window._pmTab === 'friends' ? 'friends' : p;
  const groupOf = p => upgraded() ? NEW_GROUPS.find(g => g.pages.includes(p)) : PAGE_TO_GROUP[p];
  const lastPages = new Map();
  function go(p) {
    if (upgraded() && (p === 'friends' || p === 'blacklist')) window._pmTab = p === 'friends' ? 'friends' : 'memory';
    window.switchPage(p === 'friends' ? 'blacklist' : p);
  }
  const PAGE_TO_GROUP = {};
  GROUPS.forEach(g => g.pages.forEach(p => { PAGE_TO_GROUP[p] = g; }));
  const LIVE_PAGES = new Set(['live', 'hex']);

  // ---------- 1. 换侧栏: 9 个图标 -> 5 个主入口 ----------
  function buildSidebar() {
    const nav = document.querySelector('.sidebar-nav');
    if (!nav) return false;
    nav.innerHTML = GROUPS.map(g =>
      '<a href="#" class="nav-item akari-nav" data-group="' + g.key + '" data-page="' + g.pages[0] + '" title="' + g.label + '">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICONS[g.key] + '</svg>' +
        '<span>' + g.label + '</span>' +
        '<span class="akari-nav-dot" aria-hidden="true"></span>' +
      '</a>'
    ).join('');
    nav.querySelectorAll('.akari-nav').forEach(a => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const g = GROUPS.find(x => x.key === a.dataset.group);
        if (!g || typeof window.switchPage !== 'function') return;
        const last = upgraded() && lastPages.get(g.key);
        go(last && !a.classList.contains('active') ? last : g.pages[0]);
      });
    });
    return true;
  }

  // ---------- 2. 二级 tab 栏 ----------
  function buildSubTabs(group, activePage) {
    let bar = document.getElementById('akariSubTabs');
    if (!bar) {
      bar = document.createElement('nav');
      bar.id = 'akariSubTabs';
      bar.className = 'akari-subtabs';
      bar.setAttribute('aria-label', '页面子分类');
      const mc = document.querySelector('.main-content');
      if (!mc) return;
      mc.insertBefore(bar, mc.firstChild);
    }
    if (group.pages.length <= 1) {
      bar.innerHTML = '';
      bar.classList.remove('is-visible');
      return;
    }
    if (bar.dataset.pages === group.pages.join(',') && bar.childElementCount) {
      bar.querySelectorAll('button').forEach(b => {
        b.classList.toggle('active', b.dataset.page === activePage);
        if (b.dataset.page === activePage) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
      bar.classList.add('is-visible');
      return;
    }
    bar.dataset.pages = group.pages.join(',');
    bar.innerHTML = group.pages.map(p =>
      '<button type="button" class="akari-subtab' + (p === activePage ? ' active' : '') + '" data-page="' + p + '">' +
        PAGE_LABELS[p] + '</button>'
    ).join('');
    bar.classList.add('is-visible');
    bar.querySelectorAll('.akari-subtab').forEach(b => {
      if (b.dataset.page === activePage) b.setAttribute('aria-current', 'page');
      b.addEventListener('click', () => go(b.dataset.page));
    });
  }

  // ---------- 3. 侧栏状态角标 (对局组在选人/对局时亮起) ----------
  const LIVE_PHASES = ['ChampSelect', 'GameStart', 'InProgress', 'Reconnect', 'PRACTICETOOL'];
  function syncNavState() {
    const phase = window._gameflowPhase || '';
    const inGame = LIVE_PHASES.includes(phase);
    const connected = ($('#lcuStatusText')?.textContent || '').includes('已连接');
    GROUPS.forEach(g => {
      const a = document.querySelector('.akari-nav[data-group="' + g.key + '"]');
      if (!a) return;
      const needLive = g.pages.some(p => LIVE_PAGES.has(p));
      a.classList.toggle('akari-nav-live', needLive && inGame);
      a.classList.toggle('akari-nav-offline', !connected && g.key !== 'tools');
    });
  }
  const $ = (s, root) => (root || document).querySelector(s);

  // ---------- 4. 包装 switchPage (原函数照常执行, 只同步新导航) ----------
  function patchSwitchPage() {
    const orig = window.switchPage;
    if (typeof orig !== 'function') return;
    function sync() {
      const p = route($('.page.active')?.id.slice(5) || 'home');
      const g = groupOf(p) || GROUPS[0];
      if (upgraded()) lastPages.set(g.key, p);
      document.querySelectorAll('.akari-nav').forEach(a => {
        const active = a.dataset.group === g.key;
        a.classList.toggle('active', active);
        if (active) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      });
      buildSubTabs(g, p);
      window.dispatchEvent(new CustomEvent('glacier-route', {detail: {page:p, title:PAGE_LABELS[p]}}));
    }
    window.switchPage = function (page) {
      const result = orig.apply(this, arguments);
      sync();
      return result;
    };
    window.addEventListener('glacier-memory-tab', sync);
    window.addEventListener('glacier-layout', sync);
    window.addEventListener('poro:scope-changed', () => lastPages.clear());
    sync();
  }

  // ---------- 5. 启动 ----------
  function init() {
    let tries = 0;
    const timer = setInterval(() => {
      if (typeof window.switchPage === 'function' && $('.sidebar-nav')) {
        clearInterval(timer);
        buildSidebar();
        patchSwitchPage();
        syncNavState();
        setInterval(syncNavState, 1500);
        const origRefresh = window.refreshStatusCenter;
        window.refreshStatusCenter = function () {
          if (typeof origRefresh === 'function') origRefresh.apply(this, arguments);
          syncNavState();
        };
      }
      if (++tries > 60) clearInterval(timer);
    }, 100);
  }
  init();
})();
