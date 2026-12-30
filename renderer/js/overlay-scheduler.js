'use strict';
// v1.8.0 F2：浮窗统一调度 + 播报等级 + 强化识别可信度
(function () {
  const KEY_LEVEL = 'poroBroadcastLevel';
  const SLOTS = {
    champselect: { window: 'bp-overlay', hotkey: 'F10', title: '选人 BP 浮窗' },
    inprogress: { window: 'game-live', hotkey: 'F9', title: '对局战报浮窗' },
    augment: { window: 'augment-overlay', hotkey: 'F11', title: '强化选择浮窗' },
    translate: { window: 'game-translate', hotkey: 'Ctrl+F10', title: '聊天翻译浮窗' }
  };
  let active = '';
  let lastReason = '';

  function level() {
    try { return localStorage.getItem(KEY_LEVEL) || 'key'; } catch (e) { return 'key'; }
  }
  function setLevel(v) {
    const next = ['quiet', 'key', 'detail'].includes(v) ? v : 'key';
    try { localStorage.setItem(KEY_LEVEL, next); } catch (e) {}
    renderCheatSheet();
    return next;
  }
  function shouldSpeak(key = '') {
    const lv = level();
    if (lv === 'quiet') return false;
    if (lv === 'detail') return true;
    const k = String(key || '');
    return /^(critical|key|spike|mu:|tips:|danger|alert)/.test(k);
  }

  // 同一时刻只保留一个主浮窗；其他浮窗请求让位并记下原因
  function request(slot, { show = true, reason = '' } = {}) {
    const cfg = SLOTS[slot];
    if (!cfg) return { ok: false, reason: '未知浮窗槽位' };
    if (!show) {
      if (active === slot) { active = ''; lastReason = reason; }
      renderCheatSheet();
      return { ok: true, active, reason };
    }
    if (active && active !== slot) {
      lastReason = '已让位给 ' + (SLOTS[active]?.title || active);
      try { window.PoroOverlayScheduler?._hide?.(active); } catch (e) {}
    }
    active = slot;
    lastReason = reason;
    renderCheatSheet();
    return { ok: true, active, reason };
  }
  function phaseSlot(phase) {
    if (phase === 'ChampSelect') return 'champselect';
    if (phase === 'InProgress' || phase === 'GameStart') return 'inprogress';
    return '';
  }
  function renderCheatSheet() {
    const box = document.getElementById('overlayCheatSheet');
    if (!box) return;
    const cfg = active ? SLOTS[active] : null;
    box.innerHTML = '<b>当前浮窗</b>：' + (cfg ? cfg.title + '（' + cfg.hotkey + '）' : '无')
      + ' · <b>播报等级</b>：'
      + ['quiet', 'key', 'detail'].map(l => '<button type="button" class="sg-btn' + (level() === l ? ' sg-btn-primary' : '') + '" data-level="' + l + '">'
        + ({ quiet: '安静', key: '关键', detail: '详细' }[l]) + '</button>').join(' ')
      + (lastReason ? ' <small>' + lastReason + '</small>' : '');
    box.querySelectorAll('[data-level]').forEach(b => b.addEventListener('click', () => setLevel(b.dataset.level)));
  }
  // 强化识别可信度与降级提示
  function augmentConfidence(payload) {
    const p = payload || {};
    const cand = Array.isArray(p.candidates) ? p.candidates : [];
    const score = Number(p.confidence);
    const conf = Number.isFinite(score) ? Math.max(0, Math.min(1, score))
      : (cand.length >= 3 ? Math.min(0.95, 0.6 + cand.length * 0.06) : 0.35);
    return {
      confidence: conf,
      reliable: conf >= 0.75,
      hint: conf >= 0.75 ? '识别可信，可直接参考' : '识别不确定，请点「重扫」或手动选择强化',
      count: cand.length
    };
  }

  window.PoroOverlayScheduler = {
    SLOTS, request, phaseSlot, level, setLevel, shouldSpeak, augmentConfidence, renderCheatSheet,
    active: () => active, reason: () => lastReason
  };
  if (typeof window !== 'undefined') window.addEventListener('DOMContentLoaded', () => setTimeout(renderCheatSheet, 400));
})();
