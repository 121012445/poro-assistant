'use strict';

// 在样式表加载前读取首屏密度。所有入口共用此处的档位、状态与存储格式。
(() => {
  const key = 'poroUiDensityV1';
  const labels = Object.freeze({ compact: '紧凑', normal: '标准', relaxed: '宽松' });
  const order = Object.keys(labels);
  const root = document.documentElement;
  const change = 'poro:density-change';

  function decode(raw) {
    // 老顶栏写入 1/0，老首页保存 JSON 字符串。读取时不改写用户设置。
    if (typeof raw !== 'string' && typeof raw !== 'number') return null;
    let value = raw;
    try { value = JSON.parse(raw); } catch { /* 兼容直接保存的档位名 */ }
    if (value === 1 || value === '1') return 'compact';
    if (value === 0 || value === '0') return 'normal';
    return order.includes(value) ? value : null;
  }
  function read() {
    try { return decode(localStorage.getItem(key)) || 'normal'; } catch { return 'normal'; }
  }
  let current = read();
  let dirty = false;
  const next = () => order[(order.indexOf(current) + 1) % order.length];
  function apply(upgraded = root.dataset.glacier === 'on') {
    root.dataset.density = current;
    if (!document.body) return;
    document.body.dataset.poroDensity = current;
    const tight = upgraded && current === 'compact';
    if (document.body.classList.contains('poro-ui-compact') !== tight) {
      document.body.classList.toggle('poro-ui-compact', tight);
    }
  }
  function update(value, silent, pending = false) {
    current = value;
    dirty = pending;
    apply();
    window.dispatchEvent(new CustomEvent(change, { detail: { value, silent, dirty } }));
  }
  function set(value, silent = false) {
    if (!order.includes(value) || window.poroRestoreBusy?.()) return false;
    // 手动修改可先预览。恢复存档走严格写入路径，全部提交后才调用 restore。
    let saved = false;
    try {
      const raw = JSON.stringify(value);
      localStorage.setItem(key, raw);
      saved = localStorage.getItem(key) === raw;
    } catch { /* 写入被拒绝，保留预览和重试入口 */ }
    update(value, silent, !saved);
    return saved;
  }
  function bindCycle(button, render) {
    const sync = () => {
      const label = labels[current], target = labels[next()];
      button.dataset.density = current;
      button.title = '界面密度 · ' + label + (dirty ? '（仅本次有效）' : '') + '，点击切换为' + target;
      button.setAttribute('aria-label', button.title);
      render(current, label, target);
    };
    button.addEventListener('click', () => set(next()));
    window.addEventListener(change, sync);
    sync();
  }
  // 方向键只移动焦点，Enter / 空格交给原生按钮确认。每次重新打开从当前档开始。
  function bindChoices(group, className, close) {
    const buttons = order.map(value => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.dataset.den = value;
      button.textContent = labels[value];
      button.addEventListener('click', () => {
        set(value);
        close();
      });
      group.appendChild(button);
      return button;
    });
    function sync() {
      for (const button of buttons) {
        const on = button.dataset.den === current;
        button.classList.toggle('is-active', on);
        button.setAttribute('aria-pressed', String(on));
        button.tabIndex = on ? 0 : -1;
      }
    }
    group.addEventListener('keydown', e => {
      const index = buttons.indexOf(e.target);
      if (index < 0 || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const next = { ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1,
        ArrowDown: index + 1, Home: 0, End: buttons.length - 1 }[e.key];
      if (!Number.isInteger(next)) return;
      e.preventDefault();
      e.stopPropagation();
      buttons[(next + buttons.length) % buttons.length].focus();
    });
    window.addEventListener(change, sync);
    sync();
  }
  window.poroGetUiDensity = () => current;
  window.poroSetUiDensity = set;
  window.poroDensityDirty = () => dirty;
  window.poroUiDensity = Object.freeze({
    labels, bindCycle, bindChoices,
    isValid: raw => decode(raw) !== null,
    retry: () => !dirty || set(current),
    restore() {
      update(read(), true);
      window.poroHomeRows?.sync();
    }
  });
  window.addEventListener('storage', event => {
    if (!dirty && (event.key === key || event.key === null)) update(read(), true);
  });
  window.addEventListener('poro:layout-change', event => apply(event.detail.enabled));
  apply();
  document.addEventListener('DOMContentLoaded', () => apply(), { once: true });
})();
