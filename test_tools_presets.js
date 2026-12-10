'use strict';
// 工具箱场景预设 (tools-presets.js) 与备份清理单元测试
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, 'renderer/index.html'), 'utf8');
const { PRESETS, applyPreset, detectActivePreset } = require('./renderer/js/tools-presets.js');

// 1. HTML 挂载检查
assert.ok(html.includes('id="toolsPresets"'), 'index.html 应包含 #toolsPresets 容器');
assert.ok(html.includes('id="toolsPresetsList"'), 'index.html 应包含 #toolsPresetsList 容器');
assert.ok(html.includes('js/tools-presets.js?v='), 'index.html 应引入 tools-presets.js 并带缓存戳');
assert.ok(html.includes('css/poro-1720.css?v='), 'index.html 应引入 poro-1720.css 并带缓存戳');

// 2. 校验所有预设里的开关 ID 在 index.html 里真实存在
for (const preset of PRESETS) {
  for (const id of Object.keys(preset.settings)) {
    if (id === 'compliance') continue;
    assert.ok(html.includes(`id="${id}"`), `预设 ${preset.key} 引用了不存在的控件 ${id}`);
  }
}

// 3. 模拟 DOM 验证切换逻辑（含合规模式双向切换）
const elements = {};
const allIds = new Set(['complianceToggle', 'toolsPresets', 'toolsPresetsList', 'toolsPresetHint']);
for (const p of PRESETS) for (const k of Object.keys(p.settings)) if (k !== 'compliance') allIds.add(k);

for (const id of allIds) {
  elements[id] = {
    id,
    checked: false,
    disabled: false,
    textContent: '',
    innerHTML: '',
    attrs: {},
    classList: { toggle() {} },
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelectorAll() { return []; },
    dispatchEvent() {
      if (id === 'complianceToggle') {
        const comp = this.checked;
        for (const wid of ['autoAcceptToggle', 'autoRuneToggle', 'autoReconnectToggle', 'pickGuardToggle']) {
          if (elements[wid]) {
            elements[wid].disabled = comp;
            if (comp) elements[wid].checked = false;
          }
        }
      }
    }
  };
}

global.document = { getElementById: id => elements[id] || null };
global.Event = function (type) { this.type = type; };

// 先进入纯净只读（合规模式）
assert.strictEqual(applyPreset('safe'), true);
assert.strictEqual(elements.complianceToggle.checked, true);
assert.strictEqual(elements.autoAcceptToggle.disabled, true);
assert.strictEqual(detectActivePreset(), 'safe');

// 再切到排位上分：应先退出合规模式，再开启对应自动化开关
assert.strictEqual(applyPreset('ranked'), true);
assert.strictEqual(elements.complianceToggle.checked, false);
assert.strictEqual(elements.autoAcceptToggle.disabled, false);
assert.strictEqual(elements.autoAcceptToggle.checked, true);
assert.strictEqual(elements.bpOverlayToggle.checked, true);
assert.strictEqual(elements.benchAlertToggle.checked, false);
assert.strictEqual(detectActivePreset(), 'ranked');

// 4. 验证 updater.pruneAsarBackups 轮转只保留最新 2 份
const { pruneAsarBackups } = require('./main/updater');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poro-bak-'));
for (let i = 1; i <= 5; i++) {
  const f = path.join(tmpDir, `app.asar.bak-1.7.${i}-20261210100${i}`);
  fs.writeFileSync(f, 'x');
  const t = new Date(1700000000000 + i * 1000);
  fs.utimesSync(f, t, t);
}
fs.writeFileSync(path.join(tmpDir, 'app.asar'), 'keep');
const res = pruneAsarBackups(tmpDir, 2);
assert.strictEqual(res.kept.length, 2);
assert.strictEqual(res.removed.length, 3);
assert.ok(fs.existsSync(path.join(tmpDir, 'app.asar')), '主 asar 文件不得误删');
fs.rmSync(tmpDir, { recursive: true, force: true });

console.log('test_tools_presets: OK');
