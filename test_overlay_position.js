'use strict';
// 选人浮窗的"贴客户端边缘"位置计算测试。
//
// 被测对象是 main/overlay-position.js —— 刻意做成纯函数 (不 require electron),
// 所以这里可以直接 require 进来跑, 不需要 Electron 环境。
const assert = require('assert');
const { OVERLAY_SIZE, isUsableClientRect, defaultOverlayBounds, computeOverlayBounds } =
  require('./main/overlay-position');

const W = 244, H = 336;
assert.strictEqual(OVERLAY_SIZE.width, W, '浮窗宽度应与页面设计一致');
assert.strictEqual(OVERLAY_SIZE.height, H, '浮窗高度应与页面设计一致');

// ---- 1. 哨兵矩形必须判掉 (否则浮窗会被甩到屏幕外) ----
// 实测国服客户端最小化时 Windows 给出的就是这种坐标
assert.strictEqual(isUsableClientRect({ x: -21333, y: -21333, width: 158, height: 26 }), false,
  '最小化哨兵矩形 (-21333 + 塌缩尺寸) 必须判为不可用');
assert.strictEqual(isUsableClientRect({ x: -32000, y: -32000, width: 237, height: 39 }), false,
  '移出桌面的哨兵矩形必须判为不可用');
assert.strictEqual(isUsableClientRect(null), false, 'null 必须判为不可用');
assert.strictEqual(isUsableClientRect({ x: 0, y: 0, width: NaN, height: 700 }), false,
  'NaN 必须判为不可用');
assert.strictEqual(isUsableClientRect({ x: 0, y: 0, width: 100, height: 700 }), false,
  '宽度塌缩 (100px) 必须判为不可用');
assert.strictEqual(isUsableClientRect({ x: 213, y: 101, width: 1280, height: 720 }), true,
  '正常窗口矩形应判为可用');

// ---- 2. 拿不到客户端矩形 -> 退回贴屏幕右缘、垂直居中 ----
const wa = { x: 0, y: 0, width: 1920, height: 1080 };
const fallback = computeOverlayBounds({ clientRect: null, workArea: wa, size: OVERLAY_SIZE, saved: null });
const expectFallback = defaultOverlayBounds(wa, OVERLAY_SIZE);
assert.deepStrictEqual(fallback, expectFallback, '没有客户端矩形时应退回默认位置');
assert.strictEqual(fallback.x + W <= wa.x + wa.width, true, '默认位置必须完整落在工作区内');
assert.strictEqual(fallback.y, Math.round((1080 - H) / 2), '默认位置应垂直居中');

// ---- 3. 右侧放得下 -> 贴客户端右外侧, 留 8px 缝 ----
const wide = { x: 0, y: 0, width: 2560, height: 1440 };
const right = computeOverlayBounds({
  clientRect: { x: 300, y: 200, width: 1280, height: 720 }, workArea: wide, size: OVERLAY_SIZE, saved: null
});
assert.strictEqual(right.x, 300 + 1280 + 8, '右侧有地方时应贴客户端右外侧 (间隔 8px)');
assert.strictEqual(right.y, 200, '垂直方向应与客户端顶部对齐');
assert.ok(right.x + W <= wide.width, '结果必须完整落在工作区内');

// ---- 4. 右边放不下但左边放得下 -> 贴左外侧 ----
const left = computeOverlayBounds({
  clientRect: { x: 700, y: 100, width: 1280, height: 720 },
  workArea: { x: 0, y: 0, width: 2000, height: 1080 }, size: OVERLAY_SIZE, saved: null
});
assert.strictEqual(left.x, 700 - W - 8, '右侧不够时应改贴客户端左外侧');
assert.strictEqual(left.y, 100, '垂直方向仍与客户端顶部对齐');

// ---- 5. 两侧都放不下 (客户端最大化/占满屏) -> 压回客户端右缘, 且不越界 ----
// 这是 同类参考实现 的行为, 也是玩家看到"浮窗就在客户端上"的来源
const maximized = computeOverlayBounds({
  clientRect: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1080 }, size: OVERLAY_SIZE, saved: null
});
assert.strictEqual(maximized.x, 1920 - W, '客户端占满屏时应压在右缘, 且不超出工作区');
assert.strictEqual(maximized.x + W, 1920, '右边界应正好齐平工作区右缘');
assert.strictEqual(maximized.y, 0, '垂直方向被夹在工作区顶部');

// ---- 6. 真机数据回归 (2026-09-17 国服实测) ----
// 客户端 RCLIENT {213,101,1280x720} 在 1707x960 的工作区里:
//   贴右需 x=1501 但最大允许 1463; 贴左需 x=-39 但工作区从 0 开始 —— 两侧都放不下,
//   于是压回客户端右缘 = min(213+1280-244, 1463) = 1249。
const real = computeOverlayBounds({
  clientRect: { x: 213, y: 101, width: 1280, height: 720 },
  workArea: { x: 0, y: 0, width: 1707, height: 960 }, size: OVERLAY_SIZE, saved: null
});
assert.strictEqual(real.x, 1249, '真机场景应压在客户端右缘 (两侧外侧都放不下)');
assert.strictEqual(real.y, 101, '真机场景垂直方向与客户端顶部对齐 (未触发夹边界)');
assert.ok(real.x >= 0 && real.x + W <= 1707, '真机场景结果必须完整落在工作区内');

// ---- 7. 垂直方向夹边界: 客户端贴底时浮窗不能掉出屏幕 ----
const bottom = computeOverlayBounds({
  clientRect: { x: 400, y: 1300, width: 800, height: 140 },
  workArea: { x: 0, y: 0, width: 2560, height: 1440 }, size: OVERLAY_SIZE, saved: null
});
assert.ok(bottom.y + H <= 1440, `浮窗底部不得超出工作区 (实际 y=${bottom.y}, 底=${bottom.y + H})`);
assert.strictEqual(bottom.y, 1440 - H, '贴底时应被夹到"刚好放得下"的位置');
// 反过来: 客户端靠上但没到顶部时, 应保持与客户端顶部对齐而不被夹
const notClamped = computeOverlayBounds({
  clientRect: { x: 400, y: 800, width: 800, height: 600 },
  workArea: { x: 0, y: 0, width: 2560, height: 1440 }, size: OVERLAY_SIZE, saved: null
});
assert.strictEqual(notClamped.y, 800, '放得下时不该夹, 否则浮窗会莫名往上跳');
assert.strictEqual(notClamped.x, 400 + 800 + 8, '同场景下水平方向应贴右外侧');

// ---- 8. 用户拖过的位置优先于一切 ----
const saved = { x: 42, y: 43, width: W, height: H };
const withSaved = computeOverlayBounds({
  clientRect: { x: 300, y: 200, width: 1280, height: 720 }, workArea: wide, size: OVERLAY_SIZE, saved: saved
});
assert.deepStrictEqual(withSaved, saved, '用户手动摆过的位置必须原样沿用, 自动吸附不得覆盖');
const savedNoClient = computeOverlayBounds({ clientRect: null, workArea: wa, size: OVERLAY_SIZE, saved: saved });
assert.deepStrictEqual(savedNoClient, saved, '没有客户端矩形时也应沿用用户位置');

// ---- 9. 多屏/副屏: workArea 非零原点时也要正确夹边界 ----
const sec = computeOverlayBounds({
  clientRect: { x: 2000, y: 100, width: 600, height: 500 },
  workArea: { x: 1920, y: 0, width: 1280, height: 1024 }, size: OVERLAY_SIZE, saved: null
});
assert.ok(sec.x >= 1920 && sec.x + W <= 1920 + 1280, '副屏上不得越过该屏工作区左缘');
assert.ok(sec.y >= 0 && sec.y + H <= 1024, '副屏上不得超出该屏工作区高度');

console.log('选人浮窗位置计算测试通过 (9 组断言: 哨兵矩形判据 / 兜底位置 / 贴右外侧 / 改贴左外侧 / 占满屏压回右缘 / 真机数据回归 / 垂直夹边界与不误夹 / 用户位置优先 / 副屏边界)');

// ---- 10. 聊天框 OCR 裁剪区 (1.5.51) ----
// 18:31 局日志实证: x 0~30% / y 5~60% 把 "/help 获取命令列表" 提示、队伍面板
// 和浮窗压住的那条带全截进来了, 每轮 OCR 都在读杂音。
{
  const { chatOcrCrop } = require('./main/overlay-position');
  const size = { width: 2560, height: 1440 };

  const plain = chatOcrCrop(size, null);
  assert.deepStrictEqual(plain, { x: 0, y: 576, width: 640, height: 252 },
    '基础裁剪区: 聊天列 25% 宽、y 40%~57.5% (26 分钟对局真实帧实测)');
  assert.ok(plain.width < size.width * 0.30, '宽度必须收回到聊天列, 不能还是左三分之一');
  assert.ok(plain.height < size.height * 0.30, '高度必须收回到聊天带, 不能还是 57% 高');
  // 1.5.54: 上一版 0.22 宽把 "hi everyone i'm from shenzhen" 截成 "shenzhe",
  // 0.45 的起点把 9 行列表的上面 3 行切掉了。这两条必须守住。
  assert.ok(plain.width >= size.width * 0.23,
    '宽度必须覆盖最长真实聊天行 (实测右端到 23%), 否则末尾单词被切断');
  assert.ok(plain.y <= size.height * 0.407,
    '起点必须在 9 行列表的首行 (40.7%) 之上, 否则最早的几条消息读不到');
  assert.ok(plain.y + plain.height >= size.height * 0.54,
    '下沿必须盖住聊天列表底部 (53.7%), 否则最新消息读不到');

  // 浮窗压在裁剪区下沿 -> 抬高下沿避开
  const overlapped = chatOcrCrop(size, { x: 16, y: 800, width: 370, height: 300 });
  assert.ok(overlapped.height < plain.height, '浮窗压住下沿时必须缩小裁剪高度');
  assert.strictEqual(overlapped.y + overlapped.height, 800 - 6,
    '裁剪区下沿应停在浮窗上边之上 (留 6px 缝)');
  assert.strictEqual(overlapped.x, plain.x, '避开浮窗不应改变左边界');

  // 浮窗在聊天列右侧 (不重叠): 不能白缩
  const rightSide = chatOcrCrop(size, { x: 1200, y: 700, width: 370, height: 300 });
  assert.deepStrictEqual(rightSide, plain, '浮窗不在裁剪区内时不得改变裁剪区');

  // 浮窗几乎盖满裁剪区: 宁可糊也不能把区域压没
  const covering = chatOcrCrop(size, { x: 0, y: 660, width: 800, height: 900 });
  assert.ok(covering.height >= plain.height * 0.5, '浮窗吃掉超过一半高度时不裁剪 (否则等于关掉 OCR)');

  // 尺寸畸形 (0/负) 不能算出 0 或负宽高, 否则 crop() 直接抛
  const bad = chatOcrCrop({ width: 0, height: 0 }, null);
  assert.ok(bad.width >= 1 && bad.height >= 1, '畸形尺寸也要给出可用的正数矩形');

  // 1.5.72: 放大倍数改成按目标宽度反推。05:44 局真实帧实测: 1.5x/2x 词边界全对,
  // 2.5x 起开始断词, 5x 最差 ("our to p 地 0 strong"), 连时间戳都被读成 "山：18"。
  const { chatOcrScales, CHAT_OCR_TARGET_W } = require('./main/overlay-position');
  assert.ok(CHAT_OCR_TARGET_W >= 1100 && CHAT_OCR_TARGET_W <= 1500,
    'OCR 输入宽度目标要在引擎的舒适区 (实测 1280 宽词边界最稳)');
  const s2560 = chatOcrScales(plain.width);
  assert.ok(s2560.length === 2, '仍然要跑两档 (单档必然有一类帧读不对)');
  // 1.5.74: 大的一档必须排前面 —— 去重层只认先到的那条, 顺序就是"谁说了算"。
  // 14:14 局实证 2.0x 把 "how are u" 读成 "hö/are u"(机翻成"豪阿乌"), 2.4x 才对。
  assert.ok(s2560[0] > s2560[1], '大的一档必须排前面, 实际 ' + JSON.stringify(s2560));
  assert.ok(Math.abs(plain.width * s2560[1] - CHAT_OCR_TARGET_W) <= 8,
    `第二档必须落回目标宽度 (它是基准), 实际 ${plain.width}x${s2560[1]}`);
  for (const k of s2560) {
    assert.ok(k >= 1.5 && k <= 3, `倍数必须在 1.5~3 之间 (高倍会把单词切断), 实际 ${k}`);
    assert.ok(plain.width * k <= 1600, `任何一档都不许超过 1600 宽 (断词从 2.5x 就开始了), 实际 ${plain.width * k}`);
  }
  // 1920 分辨率下也要落到同一个目标宽度 —— 倍数随分辨率走, 字高才不会漂
  const s1920 = chatOcrScales(chatOcrCrop({ width: 1920, height: 1080 }, null).width);
  const w1920 = chatOcrCrop({ width: 1920, height: 1080 }, null).width;
  assert.ok(Math.abs(w1920 * s1920[1] - CHAT_OCR_TARGET_W) <= 8,
    `1920 分辨率下基准档也要落到目标宽度, 实际 ${w1920}x${s1920[1]}`);
  assert.ok(s1920[0] > s1920[1], '1920 下同样是大的排前面');
  // 4K 下原生字已经够大, 倍数必须被下限挡住, 不能小于 1
  const s4k = chatOcrScales(chatOcrCrop({ width: 3840, height: 2160 }, null).width);
  assert.ok(s4k[0] >= 1, '4K 下倍数不得小于 1 (原生字已经够大)');
  // 畸形输入不能算出 0 / NaN 倍数 (resize 会直接抛)
  const sBad = chatOcrScales(0);
  assert.ok(sBad.every(k => Number.isFinite(k) && k >= 1.5 && k <= 3), '畸形宽度也要给出可用倍数');
}

console.log('聊天框 OCR 裁剪区测试通过 (基础区域 / 避开浮窗 / 浮窗不重叠时不缩 / 覆盖过半不裁 / 畸形尺寸)');
