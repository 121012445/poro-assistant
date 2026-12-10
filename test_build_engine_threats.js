'use strict';
// build-engine 敌方阵容针对性出装提醒单元测试
const assert = require('assert');
global.logDebug = () => {};
const { poroBuildEngine } = require('./renderer/js/build-engine.js');

const sampleChamps = {
  Aatrox: { key: '266', id: 'Aatrox', name: '暗裔剑魔', tags: ['Fighter', 'Tank'], info: { attack: 8, magic: 2 } },
  Sylas: { key: '517', id: 'Sylas', name: '解脱者', tags: ['Mage', 'Assassin'], info: { attack: 2, magic: 9 } },
  Ahri: { key: '103', id: 'Ahri', name: '九尾妖狐', tags: ['Mage', 'Assassin'], info: { attack: 2, magic: 8 } },
  Lux: { key: '99', id: 'Lux', name: '光辉女郎', tags: ['Mage', 'Support'], info: { attack: 1, magic: 9 } },
  Ornn: { key: '516', id: 'Ornn', name: '山隐之焰', tags: ['Tank', 'Fighter'], info: { attack: 3, magic: 3 } },
  Braum: { key: '201', id: 'Braum', name: '弗雷尔卓德之心', tags: ['Tank', 'Support'], info: { attack: 2, magic: 3 } },
  Jinx: { key: '222', id: 'Jinx', name: '暴走萝莉', tags: ['Marksman'], info: { attack: 9, magic: 1 } }
};

poroBuildEngine.initialize({}, sampleChamps);

// 1. 空敌方不编造提示
assert.deepStrictEqual(poroBuildEngine.analyzeCounterHints([], 'marksman'), []);

// 2. 多回复 + 多 AP
const apHealHints = poroBuildEngine.analyzeCounterHints(
  [{ championId: 266 }, { championId: 517 }, { championId: 103 }, { championId: 99 }],
  'marksman'
);
assert.ok(apHealHints.some(h => h.level === 'danger' && h.text.includes('重伤')), '应识别多回复并提示重伤');
assert.ok(apHealHints.some(h => h.text.includes('多 AP')), '应识别多 AP 并提示魔抗');

// 3. 多坦克前排
const tankHints = poroBuildEngine.analyzeCounterHints(
  [{ championId: 516 }, { championId: 201 }, { championId: 222 }],
  'marksman'
);
assert.ok(tankHints.some(h => h.text.includes('前排较厚') && h.text.includes('多米尼克')), '射手遇到双坦应提示百分比穿甲');

console.log('test_build_engine_threats: OK');
