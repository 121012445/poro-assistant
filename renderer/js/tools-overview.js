'use strict';

// 工具箱的轻量状态层：只读取界面当前值，帮助用户确认哪些自动化正在运行。
(function () {
  function escapeText(value) {
    return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  let lastSignature = '';
  function render() {
    if (document.hidden) return;
    const chips = document.getElementById('toolsOverviewChips');
    const summary = document.getElementById('toolsOverviewSummary');
    const dot = document.getElementById('toolsOverviewDot');
    if (!chips || !summary || !dot) return;
    const state = window.getAutomationSummary();
    const { active, paused, blocked, readOnly } = state;
    const signature = JSON.stringify(state);
    if (signature === lastSignature && chips.childElementCount) return;
    lastSignature = signature;
    const chip = (feature, suffix = '') => '<span class="tools-overview-chip">' + escapeText(feature.label + suffix) + '</span>';
    chips.innerHTML = [
      ...active.map(item => chip(item)),
      ...paused.map(item => chip(item, ' · 模式暂停')),
      ...blocked.map(item => chip(item, ' · 只读停用'))
    ].join('') || '<span class="tools-overview-empty">暂无已开启的功能</span>';
    summary.textContent = (readOnly ? '纯净只读 · ' : '') + state.text;
    dot.classList.toggle('is-active', active.length > 0 && !readOnly);
    dot.classList.toggle('is-safe', readOnly);
  }

  window.refreshToolsOverview = render;
  window.addEventListener('DOMContentLoaded', () => {
    render();
    document.addEventListener('change', event => {
      if (event.target.id !== 'complianceToggle' && !window.getTrackedAutomationIds().includes(event.target.id)) return;
      render();
      window.refreshStatusCenter?.();
    });
    // Settings and automation modules restore persisted checkboxes after this script's
    // DOMContentLoaded callback, so render again once startup restoration has settled.
    setTimeout(render, 0);
    setTimeout(render, 250);
    document.addEventListener('visibilitychange', render);
    window.addEventListener('focus', render);
    // Programmatic checkbox updates do not always dispatch change.
    setInterval(() => { if (!document.hidden && document.querySelector('#page-tools.active')) render(); }, 10000);
  });
})();
