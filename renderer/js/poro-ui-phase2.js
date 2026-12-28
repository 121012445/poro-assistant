'use strict';

// Poro UI Phase 2
// 把原型中“当前页面只保留当前任务”的交互接入正式页面。
// 仅增加本地视图状态，不改变 LCU 请求、配置写入和对局数据。
(function () {
  const SEARCH_KEY = 'poroUiToolsSearchV1';
  const FOCUS_KEY = 'poroUiLiveFocusV1';
  const PHASE_TEXT = {
    None: ['客户端已就绪', '可以查看战绩、工具和玩家记忆'],
    Lobby: ['队伍已创建', '可查看队伍状态并准备进入选人'],
    Matchmaking: ['正在匹配', '自动化和连接状态仍在工具箱可查'],
    ReadyCheck: ['准备确认', '确认自动接受和延迟设置'],
    ChampSelect: ['选人阶段', '先看阵容、分路和备战建议'],
    GameStart: ['游戏启动中', '准备摘要会继续保留'],
    InProgress: ['对局进行中', '优先看双方阵容和关键提醒'],
    Reconnect: ['正在重连', '已显示的信息会继续保留'],
    EndOfGame: ['结算中', '只更新新增战绩，当前页面意图不变'],
    WaitingForStats: ['等待战绩', '结算数据生成后会自动补刷首页']
  };
  const ACTIVE_PHASES = new Set(['ChampSelect', 'GameStart', 'InProgress', 'Reconnect']);
  const $ = (s, r) => (r || document).querySelector(s);

  function phase() { return String(window._gameflowPhase || 'None'); }
  function phaseText() { return PHASE_TEXT[phase()] || ['等待客户端', '等待客户端状态同步']; }
  // “本局收起”只对当前选人会话有效：用 poroSession.generation 作为会话身份，
  // 同一会话内 ChampSelect → GameStart → InProgress 的阶段切换不会重置收起状态，
  // 只有进入下一局（generation 递增）或切换账号才重置。
  function liveKey() {
    const area = $('#liveGameArea');
    const session = window.poroSession?.snapshot?.() || {};
    return [session.generation || 0, session.accountPuuid || '', area?.dataset?.liveKey || ''].join('|');
  }
  function readSearch() {
    try { return localStorage.getItem(SEARCH_KEY) || ''; } catch (e) { return ''; }
  }
  function writeSearch(value) {
    try {
      const next = String(value || '').slice(0, 120);
      if (next) localStorage.setItem(SEARCH_KEY, next);
      else localStorage.removeItem(SEARCH_KEY);
    } catch (e) {}
  }
  function showToast(text) {
    try {
      if (typeof window.showToast === 'function') window.showToast(text);
      else if (typeof window.toast === 'function') window.toast(text);
    } catch (e) {}
  }

  function makeLiveFocus() {
    const page = $('#page-live');
    const host = $('#liveGameArea');
    if (!page || !host || $('#poroUiLiveFocus')) return;
    const el = document.createElement('section');
    el.id = 'poroUiLiveFocus';
    el.className = 'poro-ui-phase2-focus';
    el.setAttribute('aria-label', '本局聚焦');
    el.innerHTML =
      '<div class="pu2-focus-mark" aria-hidden="true"></div>' +
      '<div class="pu2-focus-main">' +
        '<span class="pu2-focus-kicker">本局聚焦</span>' +
        '<strong class="pu2-focus-title" data-pu2="title">客户端已就绪</strong>' +
        '<span class="pu2-focus-detail" data-pu2="detail">可以查看战绩、工具和玩家记忆</span>' +
      '</div>' +
      '<div class="pu2-focus-actions">' +
        '<button type="button" class="pu2-focus-toggle" data-pu2-action="toggle" aria-expanded="true">收起本局建议</button>' +
        '<button type="button" class="pu2-focus-link" data-pu2-action="tools">工具箱</button>' +
      '</div>';
    page.insertBefore(el, host);
    el.dataset.sessionKey = liveKey();
    el.addEventListener('click', event => {
      const button = event.target.closest('[data-pu2-action]');
      if (!button) return;
      const action = button.getAttribute('data-pu2-action');
      if (action === 'tools' && typeof window.switchPage === 'function') window.switchPage('tools');
      if (action === 'toggle') {
        const collapsed = el.classList.toggle('is-collapsed');
        button.setAttribute('aria-expanded', String(!collapsed));
        button.textContent = collapsed ? '展开本局建议' : '收起本局建议';
        try { sessionStorage.setItem(FOCUS_KEY, collapsed ? '1' : '0'); } catch (e) {}
      }
    });
  }

  function syncLiveFocus() {
    const el = $('#poroUiLiveFocus');
    if (!el) return;
    const key = liveKey();
    if (el.dataset.sessionKey !== key) {
      el.dataset.sessionKey = key;
      el.classList.remove('is-collapsed');
      const toggle = $('[data-pu2-action="toggle"]', el);
      if (toggle) { toggle.setAttribute('aria-expanded', 'true'); toggle.textContent = '收起本局建议'; }
      try { sessionStorage.removeItem(FOCUS_KEY); } catch (e) {}
    }
    const text = phaseText();
    const title = $('[data-pu2="title"]', el);
    const detail = $('[data-pu2="detail"]', el);
    if (title && title.textContent !== text[0]) title.textContent = text[0];
    if (detail && detail.textContent !== text[1]) detail.textContent = text[1];
    const p = phase();
    if (el.dataset.phase !== p) el.dataset.phase = p;
    el.classList.toggle('is-active', ACTIVE_PHASES.has(p));
  }

  function restoreToolsSearch() {
    const input = $('#toolsSearch');
    if (!input || input.dataset.pu2Bound === '1') return;
    input.dataset.pu2Bound = '1';
    input.addEventListener('input', () => writeSearch(input.value));
  }
  function applyToolsSearch() {
    const page = $('#page-tools');
    const input = $('#toolsSearch');
    if (!page || !input || !page.classList.contains('active')) return;
    restoreToolsSearch();
    const saved = readSearch();
    if (!saved || input.value) return;
    input.value = saved;
    if (typeof window.filterTools === 'function') window.filterTools(saved);
    input.setAttribute('data-pu2-restored', '1');
  }
  function clearToolsSearch() {
    const input = $('#toolsSearch');
    if (!input) return;
    input.value = '';
    writeSearch('');
    if (typeof window.filterTools === 'function') window.filterTools('');
    input.focus();
  }
  function exposeReset() {
    window.poroUiPhase2 = {
      getToolsSearch: readSearch,
      resetToolsSearch: clearToolsSearch,
      getLiveFocusKey: liveKey,
      sync: () => { makeLiveFocus(); syncLiveFocus(); applyToolsSearch(); }
    };
  }
  function init() {
    makeLiveFocus();
    exposeReset();
    syncLiveFocus();
    restoreToolsSearch();
    applyToolsSearch();
    // 只观察实时页容器的 direct childList（#liveGameArea 被替换时补挂本局聚焦栏），
    // 不再观察整个 body 子树：全树 observer 会与本模块自身的 DOM 写入形成反馈循环，
    // 实测会把渲染主线程打满并导致 CDP 无响应。其余同步由阶段事件与低频轮询承担。
    let scheduled = false;
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        makeLiveFocus();
        syncLiveFocus();
        applyToolsSearch();
      });
    };
    const livePage = $('#page-live');
    if (livePage) {
      const liveObserver = new MutationObserver(schedule);
      liveObserver.observe(livePage, { childList: true });
    }
    const phaseObserver = $('#lcuStatusText');
    if (phaseObserver) new MutationObserver(syncLiveFocus).observe(phaseObserver, { childList: true, characterData: true, subtree: true });
    window.addEventListener('storage', event => {
      if (event.key === SEARCH_KEY) applyToolsSearch();
    });
    setInterval(() => {
      if (document.hidden) return;
      makeLiveFocus();
      syncLiveFocus();
      applyToolsSearch();
    }, 1500);
    window.addEventListener('poro:phase-change', syncLiveFocus);
    window.addEventListener('poro:page-change', () => { syncLiveFocus(); applyToolsSearch(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
