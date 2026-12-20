'use strict';
// 交互增量层: 全局搜索 / 深层导航跳转高亮 / 侧栏状态感知 / 侧栏宽度拖拽。
// 设计原则: 只监听已有状态与 DOM, 不修改任何现有函数在途逻辑; 全部走增量包装。
// 依赖: switchPage(), storeGet/storeSet(), window._gameflowPhase, #lcuStatusText。
(function () {
  const $ = (s, root) => (root || document).querySelector(s);
  const $$ = (s, root) => Array.from((root || document).querySelectorAll(s));

  // ---------- 2. 深层导航跳转 + 高亮 ----------
  // navigateTo(page, targetId): 切页 -> 滚动到目标 -> 高亮 2 秒。
  // targetId 可以是工具的 tools-sec-* 分区 id, 或任意元素 id。
  let highlightTimer = null;
  window.poroNavigateTo = function poroNavigateTo(page, targetId) {
    if (page && typeof window.switchPage === 'function') {
      const before = $('.page.active')?.id;
      window.switchPage(page);
      // 切页是同步的; 若目标就在当前页, 无需等待。
      void before;
    }
    const target = targetId ? document.getElementById(targetId) : null;
    if (!target) return false;
    // 高亮目标: 若目标是隐藏在 switch 里的 input, 改高亮其 .tool-row 祖先才看得见
    const highlightEl = target.closest('.tool-row') || target;
    // 等一帧让 display 切换生效, 再滚动 + 高亮
    requestAnimationFrame(() => {
      try { target.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { target.scrollIntoView(); }
      $$('.poro-nav-highlight').forEach(el => el.classList.remove('poro-nav-highlight'));
      highlightEl.classList.add('poro-nav-highlight');
      clearTimeout(highlightTimer);
      highlightTimer = setTimeout(() => highlightEl.classList.remove('poro-nav-highlight'), 2200);
    });
    return true;
  };

  // 把带 data-nav-page/data-nav-target 的元素(提示语里的链接)接成可点击跳转
  document.addEventListener('click', (e) => {
    const link = e.target && e.target.closest ? e.target.closest('[data-nav-page]') : null;
    if (!link) return;
    e.preventDefault();
    window.poroNavigateTo(link.getAttribute('data-nav-page'), link.getAttribute('data-nav-target'));
  });

  // ---------- 1. 全局搜索面板 (Ctrl+K) ----------
  // 索引来源: 工具箱 5 个 .tools-section 的标题 + 其下 h3 / label 文本。
  // 不改动 HTML 结构, 运行时动态建索引。
  function buildSettingIndex() {
    const index = [];
    $$('.tools-section').forEach(sec => {
      const cat = sec.getAttribute('data-cat') || '';
      const secTitle = sec.textContent.trim().slice(0, 20) || cat;
      index.push({ id: sec.id, title: secTitle, cat, kind: 'section' });
      // 收集该分区后续的 tool-card 标题(直到下一个 .tools-section)
      let node = sec.nextElementSibling;
      while (node && !node.classList.contains('tools-section')) {
        if (node.classList && node.classList.contains('tool-card')) {
          const h3 = $('h3', node);
          if (h3) index.push({ id: node.id || sec.id, title: h3.textContent.trim(), cat, kind: 'card' });
        }
        node = node.nextElementSibling;
      }
    });
    return index;
  }

  let searchIndex = [];
  function ensureSearchUI() {
    if ($('#poroSearchModal')) return;
    const modal = document.createElement('div');
    modal.id = 'poroSearchModal';
    modal.className = 'poro-search-modal';
    modal.innerHTML =
      '<div class="poro-search-box" role="dialog" aria-modal="true" aria-label="全局搜索">' +
        '<div class="poro-search-input-wrap">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>' +
          '<input id="poroSearchInput" type="text" placeholder="搜索设置项…" autocomplete="off" aria-label="搜索设置">' +
          '<kbd>Esc</kbd>' +
        '</div>' +
        '<div class="poro-search-results" id="poroSearchResults"></div>' +
      '</div>';
    document.body.appendChild(modal);
    const input = $('#poroSearchInput');
    input.addEventListener('input', renderSearchResults);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeSearch(); e.stopPropagation(); }
      if (e.key === 'Enter') { const first = $('.poro-search-item', $('#poroSearchResults')); if (first) first.click(); }
    });
    modal.addEventListener('click', (e) => { if (e.target === modal) closeSearch(); });
  }

  function renderSearchResults() {
    const q = ($('#poroSearchInput')?.value || '').trim().toLowerCase();
    const box = $('#poroSearchResults');
    if (!box) return;
    if (!q) {
      box.innerHTML = '<div class="poro-search-hint">输入关键词，例如「接受」「符文」「海克斯」「热键」</div>';
      return;
    }
    if (!searchIndex.length) searchIndex = buildSettingIndex();
    const hits = searchIndex.filter(x => (x.title + x.cat).toLowerCase().includes(q)).slice(0, 12);
    if (!hits.length) { box.innerHTML = '<div class="poro-search-hint">没有匹配的设置项</div>'; return; }
    box.innerHTML = hits.map((x, i) =>
      '<button type="button" class="poro-search-item' + (i === 0 ? ' is-first' : '') + '" data-target="' + x.id + '" data-cat="' + x.cat + '">' +
        '<span class="poro-search-item-title">' + escapeHtml(x.title) + '</span>' +
        '<span class="poro-search-item-cat">' + escapeHtml(x.cat) + '</span>' +
      '</button>').join('');
    $$('.poro-search-item', box).forEach(btn => {
      btn.addEventListener('click', () => {
        window.poroNavigateTo('tools', btn.getAttribute('data-target'));
        closeSearch();
      });
    });
  }

  function openSearch() {
    ensureSearchUI();
    if (!searchIndex.length) searchIndex = buildSettingIndex();
    const modal = $('#poroSearchModal');
    modal.classList.add('is-open');
    const input = $('#poroSearchInput');
    input.value = '';
    renderSearchResults();
    setTimeout(() => input.focus(), 30);
  }
  function closeSearch() { $('#poroSearchModal')?.classList.remove('is-open'); }
  window.poroOpenSearch = openSearch;

  document.addEventListener('keydown', (e) => {
    // Ctrl+K / Cmd+K 唤出; 避开正在输入的元素之外的冲突
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if ($('#poroSearchModal')?.classList.contains('is-open')) closeSearch(); else openSearch();
    }
    if (e.key === 'Escape' && $('#poroSearchModal')?.classList.contains('is-open')) closeSearch();
  });

  // ---------- 3. 侧栏状态感知 ----------
  // 给"实时对局"加角标; 客户端断开时置灰。复用 home-status.js 已在监听的状态源。
  function ensureSidebarBadges() {
    const live = $('.nav-item[data-page="live"]');
    if (live && !$('.poro-nav-badge', live)) {
      const badge = document.createElement('span');
      badge.className = 'poro-nav-badge';
      badge.setAttribute('aria-hidden', 'true');
      live.appendChild(badge);
    }
  }
  const LIVE_PHASES = ['ChampSelect', 'GameStart', 'InProgress', 'Reconnect', 'PRACTICETOOL'];
  function syncSidebarState() {
    ensureSidebarBadges();
    const live = $('.nav-item[data-page="live"]');
    if (!live) return;
    const phase = window._gameflowPhase || '';
    const statusText = $('#lcuStatusText')?.textContent || '';
    const connected = statusText.includes('已连接');
    const inGame = LIVE_PHASES.includes(phase);
    live.classList.toggle('poro-nav-live', inGame);
    live.classList.toggle('poro-nav-disabled', !connected);
    live.title = !connected ? '客户端未连接' : (inGame ? '对局进行中' : '实时对局');
  }
  // 包装 refreshStatusCenter: 状态面板每次刷新时同步侧栏
  const origRefresh = window.refreshStatusCenter;
  window.refreshStatusCenter = function () {
    if (typeof origRefresh === 'function') origRefresh.apply(this, arguments);
    syncSidebarState();
  };
  // 独立的低频保底轮询(状态源本身是事件驱动, 这里只兜底角标)
  setInterval(syncSidebarState, 1500);
  setTimeout(syncSidebarState, 400);

  // ---------- 7. 侧栏宽度拖拽 + 记忆 ----------
  function initSidebarResize() {
    const sidebar = $('.sidebar');
    if (!sidebar || $('#poroResizeHandle')) return;
    const handle = document.createElement('div');
    handle.id = 'poroResizeHandle';
    handle.className = 'poro-resize-handle';
    handle.title = '拖拽调整侧栏宽度';
    sidebar.appendChild(handle);
    try {
      const saved = Number(localStorage.getItem('poro.sidebarWidth'));
      if (saved >= 160 && saved <= 320) document.documentElement.style.setProperty('--poro-sidebar-width', saved + 'px');
    } catch (e) {}
    let dragging = false, startX = 0, startW = 0;
    const onMove = (e) => {
      if (!dragging) return;
      const w = Math.max(160, Math.min(320, startW + e.clientX - startX));
      document.documentElement.style.setProperty('--poro-sidebar-width', w + 'px');
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('poro-resizing');
      const w = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--poro-sidebar-width')) || 188;
      try { localStorage.setItem('poro.sidebarWidth', String(Math.round(w))); } catch (e) {}
    };
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startW = sidebar.getBoundingClientRect().width;
      document.body.classList.add('poro-resizing');
    });
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }
  setTimeout(initSidebarResize, 300);

  // ---------- 4. 玩家名上下文跳转增强 ----------
  // Poro 已有 searchPlayerByPuuid(切到首页档案), 不重复造轮子 —— 只在高亮上补一步:
  // 查完玩家后把首页档案区高亮 2 秒, 让用户一眼看到"跳到哪了"。
  (function wrapPlayerJump() {
    let tries = 0;
    const timer = setInterval(() => {
      const orig = window.searchPlayerByPuuid;
      if (typeof orig !== 'function') { if (++tries > 40) clearInterval(timer); return; }
      clearInterval(timer);
      window.searchPlayerByPuuid = function () {
        const result = orig.apply(this, arguments);
        setTimeout(() => {
          const panel = document.getElementById('playerPanel');
          if (panel) {
            $$('.poro-nav-highlight').forEach(el => el.classList.remove('poro-nav-highlight'));
            panel.classList.add('poro-nav-highlight');
            clearTimeout(highlightTimer);
            highlightTimer = setTimeout(() => panel.classList.remove('poro-nav-highlight'), 2200);
          }
        }, 120);
        return result;
      };
    }, 100);
  })();

  // ---------- 6. 浮窗管理一览 (只读状态 + 深层跳转, 不重复做开关) ----------
  // 工具箱已有各浮窗开关, 分散在不同分区。这里动态注入一个"浮窗一览"卡片,
  // 只显示状态并用 poroNavigateTo 跳到对应开关位置, 避免两处开关状态不同步。
  function injectOverlayOverview() {
    const sec = $('#tools-sec-data') || $('.tools-section');
    if (!sec || $('#poroOverlayOverview')) return;
    const card = document.createElement('div');
    card.id = 'poroOverlayOverview';
    card.className = 'tool-card span-all';
    card.innerHTML =
      '<h3>浮窗一览</h3>' +
      '<p>下列浮窗的开关分散在工具箱各处，点击可直达对应设置。</p>' +
      '<div class="tool-row"><span>备战区换人浮窗</span>' +
        '<button type="button" class="btn-secondary" data-nav-target="benchOverlayToggle">前往设置</button></div>' +
      '<div class="tool-row"><span>BP 建议浮窗</span>' +
        '<button type="button" class="btn-secondary" data-nav-target="bpOverlayToggle">前往设置</button></div>' +
      '<div class="tool-row"><span>游戏内聊天翻译</span>' +
        '<button type="button" class="btn-secondary" data-nav-target="gameTranslateToggle">前往设置</button></div>';
    sec.parentNode.insertBefore(card, sec.nextSibling);
    $$('button[data-nav-target]', card).forEach(btn => {
      btn.addEventListener('click', () => window.poroNavigateTo('tools', btn.getAttribute('data-nav-target')));
    });
  }
  setTimeout(injectOverlayOverview, 600);

  // ---------- 工具: HTML 转义 ----------
  function escapeHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
})();
