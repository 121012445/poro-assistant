'use strict';
// P0 预览：写入能力风险分级、默认只读与首次引导的离线守卫
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const html = read('renderer/index.html');
const app = read('renderer/js/app.js');
const compliance = read('renderer/js/compliance.js');
const safety = read('renderer/js/safety-center.js');

assert.match(app, /complianceOn\s*=\s*storeGet\('compliance'\)\s*!==\s*'0'/, '新装/未显式设置时应默认开启纯净只读');
assert.match(html, /id="safetyGuard"/, '工具箱应有安全状态面板');
assert.match(html, /js\/safety-center\.js/, '应加载安全中心模块');
assert.match(html, /css\/safety-center\.css/, '应加载安全中心样式');
assert.match(html, /纯净只读（默认开启）/, '合规卡片文案应体现默认只读');
assert.match(compliance, /refreshSafetyGuard/, '合规状态变化应同步安全中心');

function makeCard(title, spanAll) {
  const badge = { html: '' };
  const h = {
    textContent: title,
    querySelector: sel => sel === '.risk-badge' ? null : null,
    insertAdjacentHTML: (_pos, s) => { badge.html += s; }
  };
  const cls = new Set(spanAll ? ['tool-card', 'span-all'] : ['tool-card']);
  return {
    dataset: {}, badge,
    classList: {
      contains: c => cls.has(c),
      toggle: (c, on) => { if (on) cls.add(c); else cls.delete(c); },
      has: c => cls.has(c)
    },
    querySelector: sel => sel === 'h3' ? h : null
  };
}
const TITLES = [
  '自动接受对局', '自动 BP (禁/选)', '自动符文与出装', '对局结束自动点赞',
  '掉线自动重连', '对局结束自动化', '选人助手浮窗', '备战区助手', '选人保底',
  '生涯背景设置', '头像框与勋章', '伪造排位段位', '锁定游戏设置', '软件更新',
  '合规模式（默认开启）', '诊断中心'
];
const cards = TITLES.map(t => makeCard(t));
const buttons = {
  sgToggleRo: { addEventListener() {} },
  sgToggleL2: { addEventListener() {} }
};
const guard = {
  innerHTML: '',
  querySelector: sel => buttons[String(sel).replace(/^#/, '')] || null
};
const storage = {};
const listeners = {};
const ctx = vm.createContext({
  console,
  complianceOn: true,
  document: {
    getElementById: id => id === 'safetyGuard' ? guard : id === 'page-tools' ? { querySelectorAll: () => cards } : null,
    createElement: () => ({ remove() {}, querySelector: () => null, querySelectorAll: () => [], className: '', id: '' }),
    body: { appendChild() {} },
    addEventListener: (name, fn) => { listeners[name] = fn; },
    hidden: false
  },
  localStorage: {
    getItem: k => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); }
  },
  confirm: () => true,
  addEventListener() {},
  setTimeout: () => 0,
  showToast() {},
  toolMsg() {}
});
ctx.window = ctx;
vm.runInContext(safety, ctx, { filename: 'safety-center.js' });

ctx.refreshSafetyGuard();
const byTitle = Object.fromEntries(cards.map(c => [c.querySelector('h3').textContent, c]));
assert.equal(byTitle['自动接受对局'].dataset.risk, 'L1');
assert.equal(byTitle['自动 BP (禁/选)'].dataset.risk, 'L2');
assert.equal(byTitle['伪造排位段位'].dataset.risk, 'L2');
assert.equal(byTitle['选人助手浮窗'].dataset.risk, 'L0');
assert.equal(byTitle['诊断中心'].dataset.risk, 'L0');
assert.match(byTitle['伪造排位段位'].badge.html, /L2 高风险/);
assert.match(guard.innerHTML, /纯净只读 · 已开启/);
assert.match(guard.innerHTML, /L2 已锁定 \(10\)/);
for (const c of cards.filter(c => c.dataset.risk === 'L2')) {
  assert.equal(c.classList.has('risk-locked'), true, '只读模式下 L2 必须隐藏');
}
assert.equal(cards.filter(c => c.dataset.risk === 'L2').length, 10);

ctx.complianceOn = false;
storage.poroHighRiskUnlocked = '1';
ctx.refreshSafetyGuard();
assert.match(guard.innerHTML, /写入已解锁/);
for (const c of cards.filter(c => c.dataset.risk === 'L2')) {
  assert.equal(c.classList.has('risk-locked'), false, '解锁后 L2 应展开');
}
ctx.complianceOn = true;
ctx.refreshSafetyGuard();
for (const c of cards.filter(c => c.dataset.risk === 'L2')) {
  assert.equal(c.classList.has('risk-locked'), true, '重新开启只读应再次锁定 L2');
}
delete storage.poroHighRiskUnlocked;
ctx.complianceOn = false;
ctx.refreshSafetyGuard();
assert.equal(cards.filter(c => c.dataset.risk === 'L2' && !c.classList.has('risk-locked')).length, 0,
  '未解锁时即使退出只读，L2 也应保持隐藏');

console.log('安全中心风险分级、默认只读与锁定联动测试通过');
