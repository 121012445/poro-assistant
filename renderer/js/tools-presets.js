'use strict';
// 工具箱一键场景预设（参考 同类参考实现 / 同类工具 零配置模式包）：
// 根据不同游玩场景批量联动现有开关，不引入独立存储键，直接读取/驱动页面真实控件。
(function (root) {
  const PRESETS = [
    {
      key: 'ranked',
      label: '排位上分',
      hint: '开启自动接受/符文、选人助手、选人保底与组队提示',
      settings: {
        compliance: false,
        autoAcceptToggle: true,
        autoRuneToggle: true,
        autoReconnectToggle: true,
        bpOverlayToggle: true,
        pickGuardToggle: true,
        premadeNotifyToggle: true,
        benchAlertToggle: false,
        benchOverlayToggle: false,
        gameTranslateToggle: false
      }
    },
    {
      key: 'aram',
      label: '海斗 / 大乱斗',
      hint: '开启自动接受/符文、备战区浮窗与组队提示',
      settings: {
        compliance: false,
        autoAcceptToggle: true,
        autoRuneToggle: true,
        autoReconnectToggle: true,
        bpOverlayToggle: false,
        benchAlertToggle: true,
        benchOverlayToggle: true,
        pickGuardToggle: false,
        premadeNotifyToggle: true,
        gameTranslateToggle: false
      }
    },
    {
      key: 'foreign',
      label: '外服开黑',
      hint: '开启双向聊天翻译、对局提示、好友提醒与选人助手',
      settings: {
        compliance: false,
        autoAcceptToggle: true,
        autoRuneToggle: true,
        autoReconnectToggle: true,
        bpOverlayToggle: true,
        premadeNotifyToggle: true,
        gameTranslateToggle: true,
        friendNotifyToggle: true,
        liveTipsMaster: true
      }
    },
    {
      key: 'safe',
      label: '纯净只读（合规）',
      hint: '停用所有客户端写入与自动化，仅保留纯数据与浮窗查看',
      settings: {
        compliance: true,
        bpOverlayToggle: true,
        premadeNotifyToggle: true
      }
    }
  ];

  function getEl(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  function setToggle(id, want) {
    const el = getEl(id);
    if (!el || el.disabled) return false;
    const next = !!want;
    if (!!el.checked === next) return false;
    el.checked = next;
    if (typeof Event === 'function') el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function applyPreset(key) {
    const preset = PRESETS.find(p => p.key === key);
    if (!preset) return false;
    const s = preset.settings || {};

    // 在派发任何变更事件之前确认。取消时连非写入类控件也保持不变。
    const leaving = s.compliance === false && getEl('complianceToggle')?.checked;
    if (leaving && typeof toggleCompliance === 'function') {
      if (!toggleCompliance(false, s)) return false;
    } else if (leaving) setToggle('complianceToggle', false);
    if (s.compliance === true) setToggle('complianceToggle', true);
    if (!!getEl('complianceToggle')?.checked !== s.compliance) return false;
    const names = { bpOverlayToggle: '选人助手', premadeNotifyToggle: '组队提示', benchOverlayToggle: '备战浮窗' };
    const enabled = [], skipped = [], disabled = [];
    for (const [id, val] of Object.entries(s)) {
      if (id === 'compliance') continue;
      setToggle(id, val);
      const el = getEl(id);
      const name = root.automationLabel?.(id) || names[id] || id;
      const paused = root.getAutomationModeContext?.().known && root.automationModeAllows?.(id) === false;
      if (!el || el.disabled || !!el.checked !== val || (val && paused)) skipped.push(name);
      else (val ? enabled : disabled).push(name);
    }
    if (leaving && typeof clientPreferences === 'function') {
      for (const [id, on] of Object.entries(clientPreferences())) {
        if (!on || Object.hasOwn(s, id)) continue;
        if (id === 'gtAutoMineToggle' && !getEl('gameTranslateToggle')?.checked) continue;
        if (id === 'autoReturnQueueToggle' && !getEl('autoReturnLobbyToggle')?.checked) continue;
        const name = root.automationLabel?.(id) || ({ autoReturnQueueToggle: '自动排队', gtAutoMineToggle: '自动发送译文' })[id];
        if (!name) continue;
        const modeKey = id === 'autoReturnQueueToggle' ? 'autoReturnLobbyToggle' : id;
        const paused = root.getAutomationModeContext?.().known && root.automationModeAllows?.(modeKey) === false;
        (paused ? skipped : enabled).push(name);
      }
    }
    syncActivePreset();
    try { if (typeof window.refreshToolsOverview === 'function') window.refreshToolsOverview(); } catch (e) {}
    try {
      if (typeof toolMsg === 'function') {
        const result = [`已应用「${preset.label}」`, '已开启 ' + (enabled.join('、') || '无')];
        if (disabled.length) result.push('已关闭 ' + disabled.join('、'));
        result.push('跳过或暂停 ' + (skipped.join('、') || '无'));
        toolMsg(result.join(' · '));
      }
    } catch (e) {}
    return true;
  }

  function detectActivePreset() {
    const compEl = getEl('complianceToggle');
    const compOn = !!(compEl && compEl.checked);
    for (const preset of PRESETS) {
      const s = preset.settings || {};
      if (!!s.compliance !== compOn) continue;
      let match = true;
      for (const [id, val] of Object.entries(s)) {
        if (id === 'compliance') continue;
        const el = getEl(id);
        if (!el || !!el.checked !== !!val) { match = false; break; }
      }
      if (match) return preset.key;
    }
    return '';
  }

  function syncActivePreset() {
    const host = getEl('toolsPresets');
    if (!host) return;
    const active = detectActivePreset();
    const hintEl = getEl('toolsPresetHint');
    host.querySelectorAll('.tools-preset-btn').forEach(btn => {
      const on = btn.dataset.preset === active;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (hintEl) {
      const hit = PRESETS.find(p => p.key === active);
      hintEl.textContent = hit ? hit.hint : '当前为自定义组合';
    }
  }

  function init() {
    const list = getEl('toolsPresetsList');
    if (!list) return;
    list.innerHTML = PRESETS.map(p =>
      `<button type="button" class="tools-preset-btn" data-preset="${p.key}" aria-pressed="false" title="${p.hint}">${p.label}</button>`
    ).join('');
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('.tools-preset-btn');
      if (!btn) return;
      applyPreset(btn.dataset.preset);
    });
    const page = getEl('page-tools');
    if (page) {
      page.addEventListener('change', (e) => {
        if (e.target && e.target.matches('input[type="checkbox"]')) syncActivePreset();
      });
    }
    syncActivePreset();
    setTimeout(syncActivePreset, 300);
  }

  const api = { PRESETS, applyPreset, detectActivePreset, syncActivePreset, init };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PoroToolPresets = api;
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('DOMContentLoaded', init);
  }
})(typeof window !== 'undefined' ? window : globalThis);
