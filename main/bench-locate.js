'use strict';
/**
 * 备战席图标定位 —— 纯函数, 可单测。
 *
 * 模拟点击换人需要知道"目标英雄图标在屏幕上的哪个位置"。大乱斗备战席在客户端
 * 窗口顶部一排, 数量随版本变(5~10+), 随分辨率/缩放缩放。这里用**相对窗口比例**
 * 描述备战席区域, 再按可换英雄数量等分成槽位, 取目标 index 的中心点。
 *
 * 用户可校准 4 个比例参数(区域左/上/宽/高), 一套参数适配不同分辨率与版本。
 * 定位只产出"窗口内相对坐标"(0~1), 由调用方叠加窗口矩形得到屏幕坐标 —— 这样
 * 纯函数不依赖 Electron / 屏幕, 可以 node 直接单测。
 */

// 默认备战席区域 (相对客户端窗口)。这是大乱斗选人界面顶部共享备战席的估计值,
// 用户可在设置里校准。口径: 左边缘 12%、顶部 12%、宽 76%、高 16%。
const DEFAULT_AREA = { left: 0.12, top: 0.12, width: 0.76, height: 0.16 };

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function normArea(input) {
  const a = input && typeof input === 'object' ? input : {};
  const area = {
    left: clamp(Number(a.left) || 0, 0, 0.9),
    top: clamp(Number(a.top) || 0, 0, 0.9),
    width: clamp(Number(a.width) || DEFAULT_AREA.width, 0.05, 1),
    height: clamp(Number(a.height) || DEFAULT_AREA.height, 0.02, 1)
  };
  // 防止区域右/下越界
  if (area.left + area.width > 1) area.width = 1 - area.left;
  if (area.top + area.height > 1) area.height = 1 - area.top;
  return area;
}

/**
 * 目标英雄在备战席中的槽位中心 (窗口内相对坐标 0~1)。
 * @param {number} index 目标在可换列表中的序号(0-based)
 * @param {number} count 可换英雄总数
 * @param {object} areaInput 校准区域(可选)
 * @param {number} perRow 每行最多槽位数(可选, 0=单行铺满)
 * @returns {{x:number,y:number,slot:number,rows:number,cols:number}|null}
 */
function slotCenter(index, count, areaInput, perRow) {
  if (!Number.isInteger(index) || !Number.isInteger(count) || index < 0 || index >= count || count <= 0) return null;
  const area = normArea(areaInput);
  const cols = Math.min(count, Math.max(1, Number(perRow) || count));
  const rows = Math.ceil(count / cols);
  const row = Math.floor(index / cols);
  const col = index % cols;
  // 每个槽位占区域宽度的 1/cols、高度的 1/rows, 取中心
  const cellW = area.width / cols;
  const cellH = area.height / rows;
  const x = area.left + cellW * (col + 0.5);
  const y = area.top + cellH * (row + 0.5);
  return { x: clamp(x, 0, 1), y: clamp(y, 0, 1), slot: index, rows, cols };
}

/**
 * 相对坐标 → 屏幕 DIP 坐标 (需要调用方传入窗口矩形)。
 * @returns {{x:number,y:number}|null}
 */
function toScreen(rel, rect) {
  if (!rel || !rect || !(rect.width > 0) || !(rect.height > 0)) return null;
  return {
    x: Math.round(rect.x + rel.x * rect.width),
    y: Math.round(rect.y + rel.y * rect.height)
  };
}

module.exports = { DEFAULT_AREA, normArea, slotCenter, toScreen };
