'use strict';

// Electron globalShortcut can register successfully while a fullscreen game still
// consumes the key before Chromium receives it.  This fallback reads only the keys
// used by Poro and emits a rising-edge event; it is not a keyboard logger.
// 键位定义: 纯数字 = 单键; { vk, mods } = 组合键 (mods 全部按下才算, 用来躲开游戏占用)。
// F10 是国服客户端的举报键, 聊天输入呼出必须带修饰键 (Ctrl+F10)。
const VK = Object.freeze({ f6: 0x75, f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, control: 0x11 });
const ACTION_KEYS = Object.freeze({
  f6: VK.f6, f7: VK.f7, f8: VK.f8, f9: VK.f9,
  f10: { vk: VK.f10, mods: [VK.control] }
});

function keyDown(def, isDown) {
  if (typeof def === 'number') return isDown(def);
  if (!def || !isDown(def.vk)) return false;
  return (def.mods || []).every(m => isDown(m));
}

function createPoller(readKey, onHotkey, options) {
  const opts = options || {};
  const keys = opts.keys || ACTION_KEYS;   // 自定义热键时传入 {action: {vk, mods}|vk}
  const intervalMs = Number(opts.intervalMs) > 0 ? Number(opts.intervalMs) : 25;
  const debounceMs = Number(opts.debounceMs) >= 0 ? Number(opts.debounceMs) : 250;
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const setTimer = typeof opts.setIntervalFn === 'function' ? opts.setIntervalFn : setInterval;
  const clearTimer = typeof opts.clearIntervalFn === 'function' ? opts.clearIntervalFn : clearInterval;
  // 动作集合由调用方决定 (对局内 f6-f11 / 选人阶段 duty), 这里不写死键名
  const previous = {};
  const lastFiredAt = {};
  let timer = null;

  function isDown(vk, detectShortPress = false) {
    // The high bit is authoritative. On Windows the low bit may also report a
    // tap between ticks, but another process can consume it. Only opt in for
    // individual, non-destructive actions, never for a chord or modifier.
    try { return (Number(readKey(vk)) & (detectShortPress ? 0x8001 : 0x8000)) !== 0; }
    catch (e) { return false; }
  }

  function tick() {
    for (const action of Object.keys(keys)) {
      const def = keys[action];
      const pressed = typeof def === 'number' && opts.detectShortPress
        ? isDown(def, true) : keyDown(def, isDown);
      if (pressed && !previous[action]) {
        const timestamp = now();
        if (timestamp - (lastFiredAt[action] || -Infinity) >= debounceMs) {
          lastFiredAt[action] = timestamp;
          onHotkey(action);
        }
      }
      previous[action] = pressed;
    }
  }

  function start() {
    if (timer !== null) return false;
    if (opts.detectShortPress) {
      // Discard taps which preceded activation, including a key still held.
      for (const [action, def] of Object.entries(keys)) {
        if (typeof def === 'number') previous[action] = isDown(def);
      }
    }
    timer = setTimer(tick, intervalMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
    return true;
  }

  function stop() {
    if (timer === null) return false;
    clearTimer(timer);
    timer = null;
    for (const action of Object.keys(previous)) previous[action] = false;
    return true;
  }

  return { start, stop, tick, isRunning: () => timer !== null };
}

function createNativePoller(onHotkey, logger, options) {
  try {
    if (process.platform !== 'win32') throw new Error('Win32 only');
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const getAsyncKeyState = user32.func('short GetAsyncKeyState(int vKey)');
    const poller = createPoller(getAsyncKeyState, onHotkey, options);
    return Object.assign(poller, { available: true, error: null });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    if (typeof logger === 'function') logger('[HOTKEY POLL] unavailable: ' + message);
    return {
      available: false,
      error: message,
      start: () => false,
      stop: () => false,
      isRunning: () => false
    };
  }
}

module.exports = { VK, createPoller, createNativePoller };
