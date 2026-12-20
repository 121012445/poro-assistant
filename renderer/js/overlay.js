'use strict';
// 备战区浮窗渲染层。它刻意很笨: 不做任何 LCU 判断, 只把主窗口推来的按钮画出来、
// 把点击回传回去。所有门禁/重试/合规拦截都在主窗口的 bench.js 里完成, 避免两套逻辑走偏。
(function () {
  const listEl = document.getElementById('list');
  const stateEl = document.getElementById('state');
  const titleEl = document.getElementById('title');
  const dotEl = document.getElementById('dot');
  const viewToggle = document.getElementById('viewToggle');
  const api = window.lolAPI || null;

  // 视图偏好: 列表 / 网格。存 localStorage, 浮窗重建后仍记住用户选择。
  const VIEW_KEY = 'poro-bench-overlay-view';
  let viewMode = 'list';
  try { if (localStorage.getItem(VIEW_KEY) === 'grid') viewMode = 'grid'; } catch (e) {}
  function applyView() {
    if (!listEl) return;
    listEl.classList.toggle('grid-view', viewMode === 'grid');
    if (viewToggle) viewToggle.title = viewMode === 'grid' ? '切换到列表视图' : '切换到网格视图';
  }
  applyView();

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  let lastKey = '';

  function render(data) {
    const d = data || {};
    const items = Array.isArray(d.items) ? d.items : [];
    const state = String(d.state || '');
    const stateClass = String(d.stateClass || '');

    titleEl.textContent = d.title || '备战区';
    dotEl.className = 'dot' + (items.length ? ' on' : '');

    // 只在内容真的变了才重绘, 否则每帧重建 DOM 会让按钮闪(包括头像)
    const key = items.map(it => it.id + ':' + it.tag + ':' + it.comparison + ':' + (it.icon || '') + ':' + (it.winRate == null ? '-' : Number(it.winRate).toFixed(5))).join(',') + '|' + state + '|' + stateClass;
    if (key === lastKey) return;
    lastKey = key;

    if (!items.length) {
      listEl.innerHTML = '<div class="empty">' + esc(state || '当前没有可换的英雄') + '</div>';
      stateEl.textContent = '';
      stateEl.className = 'state';
      return;
    }

    // 胜率语义色: 一眼可分强弱。50% 为基准, 高/低各分两档。
    // 阈值只影响颜色, 不改变任何数据与排序; 无胜率就不上色。
    const rateClass = (r) => {
      if (r == null || !Number.isFinite(Number(r))) return '';
      const p = Number(r) * 100;
      if (p >= 56) return ' rate-high';
      if (p >= 52) return ' rate-good';
      if (p <= 44) return ' rate-low';
      if (p <= 48) return ' rate-bad';
      return '';
    };
    // 头像: 有 URL 就渲染 img, 加载失败 onerror 时切到首字圆形占位。
    // 首字取英雄名第一个字符, 纯展示, 转义后拼接。
    const avatarHtml = (it) => {
      const initial = esc(String(it.name || '?').trim().charAt(0) || '?');
      if (it.icon) {
        return '<img class="avatar" src="' + esc(it.icon) + '" alt="" ' +
          'onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'grid\'">' +
          '<span class="avatar-ph" style="display:none">' + initial + '</span>';
      }
      return '<span class="avatar-ph">' + initial + '</span>';
    };
    listEl.innerHTML = items.map(it => {
      const hasRate = it.winRate != null && Number.isFinite(Number(it.winRate));
      const rate = hasRate ? (Number(it.winRate) * 100).toFixed(1) + '%' : '';
      const tip = hasRate
        ? '历史胜率 ' + rate + (it.comparison ? ' · ' + it.comparison : '')
        : (it.comparison || '');
      return '<button class="item" title="' + esc(tip) + '" data-id="' + it.id + '">' +
        avatarHtml(it) +
        '<span class="name">' + esc(it.name) + '</span>' +
        (hasRate ? '<span class="rate' + rateClass(it.winRate) + '">' + rate + '</span>' : '') +
        (it.tag ? '<span class="tag' + (it.tag === '备选' ? ' subset' : '') + '">' + esc(it.tag) + '</span>' : '') +
      '</button>';
    }).join('');

    stateEl.textContent = state;
    stateEl.className = 'state' + (stateClass ? ' ' + stateClass : '');
  }

  listEl.addEventListener('click', e => {
    const btn = e.target && e.target.closest ? e.target.closest('.item') : null;
    if (!btn) return;
    const id = Number(btn.getAttribute('data-id'));
    if (!Number.isInteger(id) || id <= 0) return;
    if (api && api.overlaySwap) api.overlaySwap(id);
  });

  if (viewToggle) {
    viewToggle.addEventListener('click', () => {
      viewMode = viewMode === 'grid' ? 'list' : 'grid';
      try { localStorage.setItem(VIEW_KEY, viewMode); } catch (e) {}
      applyView();
    });
  }

  document.getElementById('hide').addEventListener('click', () => {
    if (api && api.overlayHide) api.overlayHide();
  });

  // 主进程在 did-finish-load 时会推第一帧; 页面脚本在 load 之前就跑完了, 不会漏。
  if (api && api.onOverlayData) api.onOverlayData(render);
  else render({ state: '浮窗未连接到主进程, 请重启 Poro' });
})();
