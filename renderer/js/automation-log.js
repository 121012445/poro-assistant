'use strict';

// Lightweight in-memory activity log shared by automation modules and the
// status center. It intentionally keeps only short, non-sensitive summaries.
const poroAutomationLogEntries = [];
function automationLog(label, state, detail) {
  poroAutomationLogEntries.unshift({
    at: Date.now(), label: String(label || '自动化'), state: String(state || 'info'),
    detail: String(detail || '').slice(0, 160)
  });
  if (poroAutomationLogEntries.length > 20) poroAutomationLogEntries.length = 20;
  if (typeof refreshAutomationLog === 'function') refreshAutomationLog();
}
function automationLogText() {
  const item = poroAutomationLogEntries[0];
  if (!item) return '暂无自动化记录';
  const age = Math.max(0, Math.round((Date.now() - item.at) / 1000));
  return `${item.label} · ${item.state}${item.detail ? ' · ' + item.detail : ''} · ${age}s 前`;
}
function stopPoroAutomation() {
  const failed = [];
  try { if (typeof cancelAutoReturn === 'function') cancelAutoReturn(); } catch (e) { failed.push('自动回房'); }
  const calls = [
    ['toggleAutoAccept','autoAcceptToggle'], ['toggleAutoBP','autoBPToggle'],
    ['toggleAutoRune','autoRuneToggle'], ['toggleAutoHonor','autoHonorToggle'],
    ['toggleAutoReconnect','autoReconnectToggle'], ['toggleAutoReturnLobby','autoReturnLobbyToggle'],
    ['toggleAutoReturnQueue','autoReturnQueueToggle'], ['togglePickGuard','pickGuardToggle'],
    ['toggleGameTranslate','gameTranslateToggle'], ['toggleBenchAutoGrab','benchAutoGrabToggle'],
    ['toggleSpellLock','spellLockToggle'], ['toggleLiveTipsMaster','liveTipsMaster']
  ];
  for (const [fn,id] of calls) {
    try {
      window[fn](false);
      const input = document.getElementById(id);
      if (input) input.checked = false;
    } catch (e) { failed.push(id); }
  }
  // 语音总开关会按需停采样，不打断独立的 F9 浮窗。独立提醒和游戏设置快照保持原状。
  window.refreshToolsOverview?.();
  window.refreshStatusCenter?.();
  window.reloadAutomationModeMatrix?.();
  window.PoroToolPresets?.syncActivePreset?.();
  document.getElementById('page-tools')?.dispatchEvent(new Event('change'));
  const message = failed.length ? '部分自动化未能停止，请检查工具开关' : '已停止对局自动化和语音提示';
  automationLog('对局自动化', failed.length ? '部分失败' : '已停止', failed.join('、') || '用户手动停止');
  if (typeof showToast === 'function') showToast(message, failed.length ? 'negative' : 'positive');
}
function refreshAutomationLog() {
  const node = document.getElementById('automationLogSummary');
  if (node) node.textContent = automationLogText();
}
window.refreshAutomationLog = refreshAutomationLog;
window.automationLog = automationLog;
window.stopPoroAutomation = stopPoroAutomation;
window.addEventListener('DOMContentLoaded', refreshAutomationLog);
