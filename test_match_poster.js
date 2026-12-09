// 战绩长图 (match-poster) 渲染单测 — 纯 build(), 无 DOM
const assert = require('assert');
const M = require('./renderer/js/match-poster.js');

function player(id, over) {
  return Object.assign({
    puuid: 'p' + id, teamId: '100', championId: id, level: 13, name: '玩家' + id,
    k: 5, d: 4, a: 6, win: true, dmg: 15000, dmgTaken: 12000, healing: 1000,
    gold: 13000, cs: 160, visionScore: 22, position: 'MIDDLE',
    items: [1001, 1002, 1003], spells: [4, 7], perkIds: [8005, 8112], augmentIds: []
  }, over || {});
}

// --- 空输入 ---
assert.strictEqual(M.build(null), '', 'null 不渲染');
assert.strictEqual(M.build({}), '', '无 participants 不渲染');
assert.strictEqual(M.build({ participants: [] }), '', '空数组不渲染');

// --- 基本结构 ---
const norm = {
  mode: '海克斯大乱斗', dur: 1250, time: 1733731200000,
  teamsObj: { 100: { tower: 5, dragon: 2, baron: 1 }, 200: { tower: 2, dragon: 1 } },
  participants: [
    player(1, { puuid: 'me', teamId: '100', k: 9, d: 2, a: 11, win: true, position: 'MIDDLE' }),
    player(2, { teamId: '100', position: 'TOP' }),
    player(3, { teamId: '200', win: false, position: 'JUNGLE', k: 2, d: 9 }),
    player(4, { teamId: '200', win: false, position: 'BOTTOM' })
  ]
};
const h = M.build(norm, { myPuuid: 'me', mode: '海克斯大乱斗' });
assert.ok(h.includes('mp-wrap'), '有根容器');
assert.ok(h.includes('海克斯大乱斗'), '有模式名');
assert.ok(h.includes('mp-score'), '有比分区');
assert.ok(h.includes('蓝方') && h.includes('红方'), '蓝红两队表头');
assert.ok(h.includes('mp-team mp-win') && h.includes('mp-team mp-loss'), '胜/负样式正确');
assert.ok(h.includes('mp-me'), '本机玩家高亮');
assert.ok(h.includes('塔 5') && h.includes('男爵 1'), '队伍目标数渲染');
assert.strictEqual((h.match(/class="mp-row/g) || []).length, 4, '四个玩家各一行');

// --- 比分: 蓝 9+5=14, 红 2+? 用实际 k 求和 ---
// 蓝 k = 9+5=14, 红 k = 2+5=7
assert.ok(h.includes('<b class="w">14</b>'), '蓝方击杀求和且标胜');

// --- KDA / 参团 / 位置 ---
assert.ok(h.includes('<b>9</b> / <b>2</b> / <b>11</b>'), 'KDA 数字渲染');
assert.ok(h.includes('中单') && h.includes('上单') && h.includes('打野') && h.includes('下路'), '位置中文');
assert.ok(h.includes('KDA'), 'KDA 比率标签');

// --- 强化词条: 真实 augmentIds 才出, 名称来自 hexAugMeta ---
global.hexAugMeta = {
  100: { name: '潘多拉的盒子', icon: 'http://x/a.png', rarity: '传说' },
  200: { name: '巨人捕手', icon: 'http://x/b.png', rarity: '稀有' }
};
const withAug = Object.assign({}, norm, {
  participants: [player(1, { augmentIds: [100, 200] }), player(2, { teamId: '200', win: false, augmentIds: [] })]
});
const ha = M.build(withAug, {});
assert.ok(ha.includes('潘多拉的盒子') && ha.includes('巨人捕手'), '强化中文名来自元数据');
assert.ok(ha.includes('data-r="传说"'), '稀有度标记');
assert.ok(ha.includes('该模式无强化'), '无强化的玩家给出占位, 不编造');
delete global.hexAugMeta;
// 元数据缺失时不编造名字
const hNoMeta = M.build(withAug, {});
assert.ok(hNoMeta.includes('强化 100'), '元数据缺失时显示 id, 不编造名字');
assert.ok(!hNoMeta.includes('潘多拉的盒子'), '无元数据不残留旧名字');

// --- 数据条: 三项归一, 有数值 ---
assert.ok(h.includes('mp-dmg') && h.includes('mp-taken') && h.includes('mp-heal'), '伤害/承伤/治疗三条');
assert.ok(h.includes('mp-bar-t'), '数据条轨道');

// --- XSS 转义 ---
const hx = M.build(Object.assign({}, norm, {
  participants: [player(1, { name: '<img src=x onerror=alert(1)>' })]
}), {});
assert.ok(!hx.includes('<img src=x onerror=alert(1)>'), '玩家名被转义');
assert.ok(hx.includes('&lt;img'), '转义后可见');

// --- 无符文玩家: 占位, 不崩 ---
const hNoRune = M.build(Object.assign({}, norm, {
  participants: [player(1, { perkIds: [] })]
}), {});
assert.ok(hNoRune.includes('mp-rune-ph'), '无符文时占位');

// --- 单队也不崩 ---
const hOne = M.build(Object.assign({}, norm, { participants: [player(1)] }), {});
assert.ok(hOne.includes('蓝方'), '单队渲染');
assert.ok(!hOne.includes('红方'), '无红队不渲染红区块');

// --- 英雄图标必须用 key 而非数字 id (1.6.91 修的真实 bug) ---
// allChampions 按 key 索引, 直接 champImg(103) 会退回拼 "103.png" -> 404 -> onerror 隐藏 -> 空白头像。
{
  const seen = [];
  global.champNumMap = { '103': { id: 'Ahri', name: '阿狸' }, '2': { id: 'Olaf', name: '奥拉夫' } };
  global.window = {
    champImg: (k) => { seen.push(k); return `https://ddragon.leagueoflegends.com/cdn/16.17.1/img/champion/${k}.png`; }
  };
  const hIcon = M.build({ participants: [player(103), player(2)] }, {});
  assert.deepStrictEqual(seen.slice().sort(), ['Ahri', 'Olaf'], '传给 champImg 的必须是英雄 key, 不是数字 id');
  assert.ok(hIcon.includes('/champion/Ahri.png'), '头像 URL 用 key');
  assert.ok(!hIcon.includes('/champion/103.png'), '不得出现数字 id 拼出来的 404 地址');
  // 拿不到 key 时宁可留空, 不猜错英雄
  global.champNumMap = {};
  const hNoKey = M.build({ participants: [player(999)] }, {});
  assert.ok(!hNoKey.includes('/champion/999.png'), '无 key 时不拼数字 id');
  delete global.champNumMap;
  delete global.window;
}

console.log('战绩长图单测通过');
