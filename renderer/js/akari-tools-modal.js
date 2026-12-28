'use strict';
// 工具箱模态窗: 左侧竖排分类 + 右侧内容。
// 核心: 运行时把 #page-tools 整个搬进模态, 76 个控件及其事件绑定跟着 DOM 走, 零风险。
// 关闭时搬回原位; 原 switchPage('tools') 的全部初始化逻辑照常执行(包装保留)。
(function () {
  let modal = null, panel = null, sideNav = null, contentEl = null;
  let toolsPage = null, origParent = null, origNext = null;
  let isOpen = false, catsBuilt = false;

  function ensureModal() {
    if (modal) return true;
    toolsPage = document.getElementById('page-tools');
    if (!toolsPage) return false;
    origParent = toolsPage.parentNode;
    origNext = toolsPage.nextSibling;

    modal = document.createElement('div');
    modal.id = 'akariToolsModal';
    modal.className = 'akari-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '工具箱');
    modal.innerHTML =
      '<div class="akari-modal-backdrop" data-close></div>' +
      '<div class="akari-modal-panel">' +
        '<header class="akari-modal-head">' +
          '<div class="akari-modal-title">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>' +
            '<span>工具箱</span>' +
          '</div>' +
          '<div class="akari-modal-search">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>' +
            '<input id="akariToolsSearch" type="text" placeholder="筛选设置…" aria-label="筛选设置">' +
          '</div>' +
          '<button class="akari-modal-close" type="button" data-close aria-label="关闭">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
          '</button>' +
        '</header>' +
        '<div class="akari-modal-body">' +
          '<nav class="akari-modal-side" id="akariToolsSide" aria-label="工具分类"></nav>' +
          '<div class="akari-modal-content"></div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);
    panel = modal.querySelector('.akari-modal-panel');
    sideNav = document.getElementById('akariToolsSide');
    contentEl = modal.querySelector('.akari-modal-content');

    // 关闭: 点遮罩 / 关闭按钮 / Esc
    modal.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen) { e.stopPropagation(); closeModal(); }
    });
    // 搜索: 复用现有 filterTools
    const search = document.getElementById('akariToolsSearch');
    search.addEventListener('input', () => {
      if (typeof window.filterTools === 'function') window.filterTools(search.value);
    });
    return true;
  }

  // 左侧分类栏: 从 .tools-section 现算, 和 tools-nav.js 同源
  function buildCats() {
    if (catsBuilt || !toolsPage) return;
    const sections = Array.from(toolsPage.querySelectorAll('.tools-section'));
    if (!sections.length) return;
    sideNav.innerHTML = sections.map((sec, i) => {
      const label = sec.dataset.cat || sec.textContent.trim();
      const stop = sections[i + 1];
      let n = 0;
      for (let el = sec.nextElementSibling; el && el !== stop; el = el.nextElementSibling) {
        if (el.classList.contains('tool-card') && !el.classList.contains('legal-card')) n++;
      }
      return '<button type="button" class="akari-modal-cat' + (i === 0 ? ' active' : '') + '" data-target="' + sec.id + '">' +
        '<span class="amc-label">' + label + '</span><span class="amc-count">' + n + '</span></button>';
    }).join('');
    sideNav.querySelectorAll('.akari-modal-cat').forEach(btn => {
      btn.addEventListener('click', () => {
        const sec = document.getElementById(btn.dataset.target);
        if (!sec) return;
        sideNav.querySelectorAll('.akari-modal-cat').forEach(b => b.classList.toggle('active', b === btn));
        const top = sec.offsetTop - contentEl.offsetTop - 16;
        contentEl.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      });
    });
    catsBuilt = true;
  }

  function openModal() {
    if (document.documentElement.dataset.glacier === 'on') return false;
    if (!ensureModal()) return false;
    buildCats();
    if (!isOpen) {
      contentEl.appendChild(toolsPage);
      isOpen = true;
      document.body.classList.add('akari-modal-open');
    }
    modal.classList.add('is-open');
    // 原 switchPage('tools') 的初始化照常由包装外调用; 这里只重置滚动
    contentEl.scrollTop = 0;
    try {
      const search = document.getElementById('akariToolsSearch');
      if (search) search.value = '';
      if (typeof window.filterTools === 'function') window.filterTools('');
    } catch (e) {}
    return true;
  }

  function closeModal() {
    if (!isOpen || !modal) return;
    modal.classList.remove('is-open');
    document.body.classList.remove('akari-modal-open');
    // 搬回原位
    if (origParent && toolsPage) {
      if (origNext && origNext.parentNode === origParent) origParent.insertBefore(toolsPage, origNext);
      else origParent.appendChild(toolsPage);
    }
    isOpen = false;
  }

  window.akariToolsModal = { open: openModal, close: closeModal, isOpen: () => isOpen };

  // 包装 switchPage: 'tools' 走模态, 其它页先关模态再正常切
  (function patch() {
    let tries = 0;
    const timer = setInterval(() => {
      if (typeof window.switchPage === 'function') {
        clearInterval(timer);
        const orig = window.switchPage;
        window.switchPage = function (page) {
          if (page === 'tools') {
            // 原逻辑照常执行(初始化 presets/overview/spell-lock 等), 再开模态
            const ret = orig.apply(this, arguments);
            openModal();
            return ret;
          }
          if (isOpen) closeModal();
          return orig.apply(this, arguments);
        };
      }
      if (++tries > 60) clearInterval(timer);
    }, 100);
  })();
})();
