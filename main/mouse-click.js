'use strict';
/**
 * 模拟鼠标点击 —— 备战席换人"模拟点击"模式用。
 *
 * 用 koffi 直调 user32.dll, 与 win-rect.js / foreground.js 同一套无编译链方案。
 * 只做两件事: 移动光标到屏幕坐标 + 发一次左键按下/抬起。坐标由调用方
 * (bench-locate + Electron screen 的 DIP→物理换算) 给出, 本模块不猜坐标。
 *
 * 设计原则与 win-rect.js 一致: **任何环节失败都返回结构化失败, 绝不抛异常**。
 * 点击是可选模式, 绝不能因为它把主进程弄崩。
 */

let api = null;
let tried = false;

function load() {
  if (tried) return api;
  tried = true;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const POINT = koffi.struct('PORO_POINT', { x: 'long', y: 'long' });
    api = {
      SetCursorPos: user32.func('bool SetCursorPos(int x, int y)'),
      GetCursorPos: user32.func('bool GetCursorPos(_Out_ PORO_POINT *pt)'),
      mouse_event: user32.func('void mouse_event(uint32 dwFlags, uint32 dx, uint32 dy, uint32 dwData, uintptr_t dwExtraInfo)'),
      LEFTDOWN: 0x0002,
      LEFTUP: 0x0004,
      _koffi: koffi
    };
  } catch (e) { api = null; }
  return api;
}

function spin(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* busy wait, 保持点击间隔 */ }
}

function moveTo(x, y) {
  const a = load();
  if (!a || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  try { return !!a.SetCursorPos(Math.round(x), Math.round(y)); } catch (e) { return false; }
}

function getPos() {
  const a = load();
  if (!a) return null;
  try {
    const pt = {};
    if (!a.GetCursorPos(pt)) return null;
    return { x: pt.x, y: pt.y };
  } catch (e) { return null; }
}

/**
 * 在屏幕物理像素坐标 (x,y) 点一次左键。
 * 点击前记住当前光标位置, 点完还原, 避免把用户鼠标留在客户端上。
 * @returns {{ok:boolean, x?:number, y?:number, restored?:boolean, reason?:string}}
 */
function clickAt(x, y) {
  const a = load();
  if (!a) return { ok: false, reason: 'koffi-unavailable' };
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: 'bad-coords' };
  const before = getPos();
  if (!moveTo(x, y)) return { ok: false, reason: 'move-failed' };
  try {
    spin(70); // 让客户端先收到 hover
    a.mouse_event(a.LEFTDOWN, 0, 0, 0, 0);
    spin(70);
    a.mouse_event(a.LEFTUP, 0, 0, 0, 0);
    const restored = before ? moveTo(before.x, before.y) : false;
    return { ok: true, x: Math.round(x), y: Math.round(y), restored };
  } catch (e) {
    if (before) { try { moveTo(before.x, before.y); } catch (e2) {} }
    return { ok: false, reason: String((e && e.message) || e) };
  }
}

module.exports = {
  moveTo, getPos, clickAt,
  available: () => !!load(),
  loadError: () => { try { load(); return null; } catch (e) { return String((e && e.message) || e); } }
};
