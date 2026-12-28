'use strict';

// Poro UI Phase 1
// 可选、可回退的视觉层。增加首页/实时页/工具箱的上下文入口，并保留强化资料的搜索意图。
(function () {
  const KEY = 'poroUiPhase1V1';
  const PHASE_TEXT = {
    None: ['客户端已就绪', '可以查看战绩、工具和玩家记忆', 'home', '打开首页'],
    Lobby: ['队伍已创建', '可以查看队伍状态和实时页', 'live', '查看实时页'],
    Matchmaking: ['正在匹配', '等待客户端进入准备确认', 'live', '查看实时页'],
    ReadyCheck: ['准备确认', '检查自动接受和延迟设置', 'tools', '打开工具箱'],
    ChampSelect: ['进入选人阶段', '查看阵容、对位和备战建议', 'live', '打开实时对局'],
    GameStart: ['游戏启动中', '准备摘要仍会保留在实时页', 'live', '打开实时对局'],
    InProgress: ['对局进行中', '优先查看双方阵容和关键提醒', 'live', '打开实时对局'],
    Reconnect: ['正在重连', '已显示的信息会继续保留', 'live', '查看重连状态'],
    EndOfGame: ['结算中', '只更新新增战绩，当前筛选会保留', 'home', '查看首页战绩'],
    WaitingForStats: ['等待战绩', '结算数据生成后会自动补刷首页', 'home', '查看首页战绩']
  };

  const $ = (selector, root) => (root || document).querySelector(selector);
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  function readEnabled() {
    try {
      const saved = localStorage.getItem(KEY);
      return saved == null ? true : saved === '1';
    } catch (e) { return false; }
  }

  function writeEnabled(value) {
    try { localStorage.setItem(KEY, value ? '1' : '0'); } catch (e) {}
  }

  function currentContext() {
    const phase = String(window._gameflowPhase || 'None');
    const known = PHASE_TEXT[phase] || ['等待客户端', phase || '等待客户端状态同步', 'tools', '打开工具箱'];
    const status = String($('#lcuStatusText')?.textContent || '');
    const connected = status.includes('已连接');
    const checking = status.includes('检测中');
    const active = typeof window.getActiveAutomationCount === 'function'
      ? Number(window.getActiveAutomationCount()) || 0 : 0;
    const mode = window.getAutomationModeContext?.();
    const state = phase === 'InProgress' ? 'live' : connected ? 'online' : checking ? 'checking' : 'offline';
    const statusText = connected ? '客户端已连接' : checking ? '正在检测客户端' : '客户端未连接';
    const activeText = active ? `${active} 项自动化运行${mode?.known ? ` · ${mode.label}` : ''}` : '暂无自动化运行';
    return { phase, title: known[0], detail: known[1], page: known[2], action: known[3], state, statusText, activeText };
  }

  function switchTo(page) {
    if (typeof window.switchPage === 'function') window.switchPage(page);
  }

  function openStatusCenter() {
    if (typeof window.toggleStatusCenter === 'function') window.toggleStatusCenter(true);
    else switchTo('tools');
  }

  function focusTools() {
    switchTo('tools');
    setTimeout(() => {
      const input = $('#toolsSearch');
      if (input) input.focus();
    }, 90);
  }

  function runAudit() {
    switchTo('tools');
    setTimeout(() => {
      const output = $('#diagnosticsOutput');
      output?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (typeof window.poroRunUiAudit === 'function') window.poroRunUiAudit();
    }, 120);
  }

  function makeHomeRail() {
    const page = $('#page-home');
    const player = $('#playerPanel');
    if (!page || !player || $('#poroUiHomeRail')) return;
    const rail = document.createElement('section');
    rail.id = 'poroUiHomeRail';
    rail.className = 'poro-ui-phase1-rail';
    rail.setAttribute('aria-label', '当前对局上下文');
    rail.innerHTML =
      '<div class="pu1-rail-main">' +
        '<span class="pu1-rail-kicker">当前上下文</span>' +
        '<strong class="pu1-rail-title" data-pu1="title">客户端已就绪</strong>' +
        '<span class="pu1-rail-detail" data-pu1="detail">可以查看战绩、工具和玩家记忆</span>' +
        '<span class="pu1-rail-meta"><span class="pu1-state"><i class="pu1-state-dot" data-pu1="dot"></i><span data-pu1="status">客户端未连接</span></span><span class="pu1-active-count" data-pu1="active">暂无自动化运行</span></span>' +
      '</div>' +
      '<div class="pu1-rail-actions"><button type="button" class="pu1-action is-primary" data-pu1-action="primary">打开首页</button><button type="button" class="pu1-action" data-pu1-action="status">状态中心</button></div>';
    page.insertBefore(rail, player);
  }

  function makeLiveRail() {
    const page = $('#page-live');
    const host = $('#liveGameArea');
    if (!page || !host || $('#poroUiLiveRail')) return;
    const rail = document.createElement('section');
    rail.id = 'poroUiLiveRail';
    rail.className = 'poro-ui-phase1-rail';
    rail.setAttribute('aria-label', '实时对局上下文');
    rail.innerHTML =
      '<div class="pu1-rail-main">' +
        '<span class="pu1-rail-kicker">实时对局</span>' +
        '<strong class="pu1-rail-title" data-pu1="title">等待客户端</strong>' +
        '<span class="pu1-rail-detail" data-pu1="detail">对局阶段同步后显示阵容与关键提醒</span>' +
        '<span class="pu1-rail-meta"><span class="pu1-state"><i class="pu1-state-dot" data-pu1="dot"></i><span data-pu1="status">客户端未连接</span></span><span class="pu1-active-count" data-pu1="active">暂无自动化运行</span></span>' +
      '</div>' +
      '<div class="pu1-rail-actions"><button type="button" class="pu1-action" data-pu1-action="home">回到首页</button><button type="button" class="pu1-action" data-pu1-action="tools">打开工具箱</button></div>';
    page.insertBefore(rail, host);
  }

  function makeToolsRail() {
    const page = $('#page-tools');
    const header = page?.querySelector('.page-header');
    if (!page || !header || $('#poroUiToolsRail')) return;
    const rail = document.createElement('section');
    rail.id = 'poroUiToolsRail';
    rail.className = 'poro-ui-phase1-tools-rail';
    rail.setAttribute('aria-label', '工具箱快速入口');
    rail.innerHTML =
      '<div class="pu1-tools-main"><span class="pu1-tools-kicker">聚焦配置</span><strong class="pu1-tools-title">先看运行状态，再改具体开关</strong><span class="pu1-tools-detail">搜索、预设和分类导航继续保留，常用入口集中到这里。</span></div>' +
      '<div class="pu1-tools-actions"><button type="button" class="pu1-action" data-pu1-action="focus">查找设置</button><button type="button" class="pu1-action" data-pu1-action="audit">运行体检</button></div>';
    header.insertAdjacentElement('afterend', rail);
  }

  function updateRail(rail) {
    if (!rail) return;
    const ctx = currentContext();
    const set = (key, value) => { const el = $(`[data-pu1="${key}"]`, rail); if (el) el.textContent = value; };
    set('title', ctx.title);
    set('detail', ctx.detail);
    set('status', ctx.statusText);
    set('active', ctx.activeText);
    const dot = $('[data-pu1="dot"]', rail);
    if (dot) dot.className = 'pu1-state-dot is-' + ctx.state;
    const primary = $('[data-pu1-action="primary"]', rail);
    if (primary) primary.textContent = ctx.action;
    rail.dataset.phase = ctx.phase;
  }

  function updateAllRails() {
    updateRail($('#poroUiHomeRail'));
    updateRail($('#poroUiLiveRail'));
  }

  const HEX_INTENT_KEY = 'poroUiHexIntentV1';
  function restoreHexIntent() {
    const fields = [
      ['hexChampSearch', 'champ'], ['hexScope', 'scope'], ['hexStage', 'stage'], ['hexSearch', 'search']
    ];
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(HEX_INTENT_KEY) || '{}') || {}; } catch (e) {}
    const persist = () => {
      const next = {};
      fields.forEach(([id, key]) => { const el = $('#' + id); if (el) next[key] = el.value; });
      try { localStorage.setItem(HEX_INTENT_KEY, JSON.stringify(next)); } catch (e) {}
    };
    fields.forEach(([id, key]) => {
      const el = $('#' + id);
      if (!el) return;
      if (saved[key] != null && String(saved[key]) !== '') el.value = String(saved[key]);
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', persist);
    });
    const champ = $('#hexChampSearch');
    const scope = $('#hexScope');
    const stage = $('#hexStage');
    const search = $('#hexSearch');
    if (champ && champ.value && typeof window.renderHexChampPicker === 'function') window.renderHexChampPicker(champ.value);
    if (scope && typeof window.setHexDataScope === 'function') window.setHexDataScope(scope.value);
    if (stage && typeof window.setHexBrowseStage === 'function') window.setHexBrowseStage(stage.value);
    if (search && search.value && typeof window.filterHexList === 'function') window.filterHexList();
  }

  function bindActions() {
    document.addEventListener('click', event => {
      const button = event.target.closest('[data-pu1-action]');
      if (!button) return;
      const action = button.getAttribute('data-pu1-action');
      if (action === 'primary') switchTo(currentContext().page);
      if (action === 'status') openStatusCenter();
      if (action === 'focus') focusTools();
      if (action === 'audit') runAudit();
      if (action === 'home') switchTo('home');
      if (action === 'tools') switchTo('tools');
    });
  }

  function updateToggle(button) {
    if (!button) return;
    const on = readEnabled();
    button.setAttribute('aria-pressed', String(on));
    const state = button.querySelector('[data-pu1-toggle-state]');
    if (state) state.textContent = on ? '已启用' : '未启用';
  }

  function applyEnabled() {
    const on = readEnabled();
    document.body.classList.toggle('poro-ui-phase1', on);
    updateAllRails();
    updateToggle($('#poroUiPhase1Toggle'));
    window.dispatchEvent(new CustomEvent('poro:layout-change', { detail: { enabled: on } }));
  }

  function injectToggle() {
    const popover = $('#themePopover');
    if (!popover || $('#poroUiPhase1Toggle')) return;
    const wrap = document.createElement('div');
    wrap.className = 'theme-phase1-row';
    wrap.innerHTML = '<button type="button" class="pu1-phase-toggle" id="poroUiPhase1Toggle" aria-pressed="false"><span><b>升级布局</b><small>冰川蓝与雪雾白主题、战绩卡和实时对局</small></span><strong data-pu1-toggle-state>未启用</strong></button>';
    popover.appendChild(wrap);
    const button = $('#poroUiPhase1Toggle', wrap);
    button.addEventListener('click', () => {
      const on = !readEnabled();
      writeEnabled(on);
      applyEnabled();
      if (typeof window.showToast === 'function') window.showToast(on ? '已启用升级布局' : '已关闭升级布局');
      else if (typeof window.toast === 'function') window.toast(on ? '已启用升级布局' : '已关闭升级布局');
    });
    updateToggle(button);
  }

  function init() {
    makeHomeRail();
    makeLiveRail();
    makeToolsRail();
    restoreHexIntent();
    injectToggle();
    bindActions();
    applyEnabled();
    const status = $('#lcuStatusText');
    if (status) new MutationObserver(updateAllRails).observe(status, { childList: true, characterData: true, subtree: true });
    setInterval(() => { if (!document.hidden) updateAllRails(); }, 2500);
  }

  window.poroUiPhase1 = { enable: () => { writeEnabled(true); applyEnabled(); }, disable: () => { writeEnabled(false); applyEnabled(); }, isEnabled: readEnabled };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
