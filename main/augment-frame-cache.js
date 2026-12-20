'use strict';
// 海克斯识别帧缓存: 三选一画面在未换卡时是完全静态的, 但每轮扫描都要重跑
// "抓屏 -> 约700个图标模板比对 -> 每张卡最多2次 Windows OCR", 实测约 1.1 秒/轮。
// 这里对三张卡的图标区域做廉价指纹(每卡 12x12 灰度采样), 画面没变时直接复用上轮
// 识别结果, 跳过视觉与 OCR —— 稳定期响应从 ~1.1s 降到只剩抓屏耗时。
// 换卡/光效变化会被指纹差异捕捉; 另设 maxAgeMs 兜底, 即使指纹误判也会定期强制重识别。

const vision = require('./augment-vision');

const GRID = 12;                 // 每卡采样网格 12x12
const PER_CARD = GRID * GRID;    // 144 字节
const DEFAULT_TOLERANCE = 10;    // 允许变化的采样点总数(3卡=432点), 容忍光效微动
const DEFAULT_MAX_AGE_MS = 2500; // 缓存最长有效时间, 超时强制重识别

function createFrameCache(options) {
  const opts = options || {};
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const maxAgeMs = Number(opts.maxAgeMs) > 0 ? Number(opts.maxAgeMs) : DEFAULT_MAX_AGE_MS;
  const tolerance = Number(opts.tolerance) >= 0 ? Number(opts.tolerance) : DEFAULT_TOLERANCE;
  let last = null; // { fp: Buffer, result: Object, at: number }

  // 对三张卡图标区域生成指纹: 每卡 12x12 灰度, 量化到 0..3。
  // 只取图标区(vision.offerIconRects 已避开卡框金边), 边框光效不会误触发换卡。
  function fingerprint(screenshot) {
    try {
      if (!screenshot || screenshot.isEmpty()) return null;
      const size = screenshot.getSize();
      const rects = vision.offerIconRects(size.width, size.height);
      const bytes = new Uint8Array(PER_CARD * rects.length);
      let off = 0;
      for (const rect of rects) {
        const thumb = screenshot.crop(rect).resize({ width: GRID, height: GRID, quality: 'good' });
        const bmp = thumb.toBitmap();
        for (let i = 0; i < PER_CARD; i++) {
          const p = i * 4;
          const lum = (bmp[p] * 3 + bmp[p + 1] * 6 + bmp[p + 2]) / 10;
          bytes[off + i] = Math.min(3, lum >> 6);
        }
        off += PER_CARD;
      }
      return Buffer.from(bytes);
    } catch (e) {
      log('[AUGMENT FRAME CACHE] 指纹计算失败: ' + (e && e.message));
      return null;
    }
  }

  function diffCount(a, b) {
    if (!a || !b || a.length !== b.length) return Infinity;
    let d = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
    return d;
  }

  // 命中返回缓存的识别结果(含 offers), 未命中/过期返回 null。
  function get(fp) {
    if (!fp || !last) return null;
    if (now() - last.at > maxAgeMs) return null;
    if (diffCount(fp, last.fp) > tolerance) return null;
    return last.result;
  }

  function put(fp, result) {
    if (!fp || !result) return;
    last = { fp, result, at: now() };
  }

  function clear() { last = null; }

  function status() {
    return {
      hasCache: !!last,
      ageMs: last ? Math.max(0, now() - last.at) : 0,
      maxAgeMs,
      tolerance
    };
  }

  return { fingerprint, get, put, clear, diffCount, status };
}

module.exports = { createFrameCache, GRID, PER_CARD, DEFAULT_TOLERANCE, DEFAULT_MAX_AGE_MS };
