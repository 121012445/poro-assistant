'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = __dirname;
const load = (file, extra = {}) => {
  const d = {};
  const sandbox = {
    window: { addEventListener() {} },
    localStorage: { get length() { return Object.keys(d).length; }, _d: d, key(i) { return Object.keys(d)[i] || null; }, getItem(k) { return d[k] || null; }, setItem(k, v) { d[k] = String(v); } },
    document: { addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } },
    Date, Math, JSON, Promise, Array, Number, String, Set, Map, console, ...extra
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox);
  return sandbox;
};

// 1. 数据降级链：连续失败才提示，成功即恢复
const s1 = load('renderer/js/data-health.js');
const H = s1.window.PoroDataHealth;
assert.equal(H.degraded(), false);
for (let i = 0; i < 3; i++) H.report('opgg:counters', false, 'timeout');
assert.equal(H.degraded(), true);
assert(H.noteHtml().includes('不代表对位结论'));
H.report('opgg:counters', true);
assert.equal(H.degraded(), false);
assert.equal(H.noteHtml(), '');
assert(fs.readFileSync(path.join(root, 'renderer/js/bp-advisor.js'), 'utf8').includes('PoroDataHealth?.report'));

// 2. 配置包导入导出（白名单 + 隐私过滤）
const s2 = load('renderer/js/share-preset.js');
s2.localStorage.setItem('autoBPHeroes', '[1,2]');
s2.localStorage.setItem('practiceGoalCN', '{"key":"cs"}');
s2.localStorage.setItem('homePlayerCache', '{"puuid":"secret"}');
const pack = s2.window.PoroSharePreset.exportPack();
assert.equal(Object.keys(pack.items).length, 2);
assert(!JSON.stringify(pack).includes('secret'));
const bad = s2.window.PoroSharePreset.importPack('{"type":"other","items":{}}');
assert.equal(bad.ok, false);
s2.localStorage._d = {};
const ok = s2.window.PoroSharePreset.importPack(JSON.stringify(pack));
assert.equal(ok.ok, true);
assert.equal(ok.count, 2);
assert.equal(s2.localStorage.getItem('autoBPHeroes'), '[1,2]');

// 3. 双语词典与 i18n 接线
const s3 = load('renderer/i18n/zh-CN.js');
const en = (s3.PORO_I18N || s3.window.PORO_I18N).en;
assert(en['纯净只读 · 已开启'].includes('Read-only'));
assert(en['排位上分'] && en['导出写入清单'] && en['数据口径']);
assert(Object.keys(en).length >= 40, '英文词条应覆盖核心界面');
assert(fs.readFileSync(path.join(root, 'renderer/js/scene-nav.js'), 'utf8').includes('setLocale'));

// 4. 更新器镜像与重试（默认行为不变）
const updater = fs.readFileSync(path.join(root, 'main/updater.js'), 'utf8');
assert(updater.includes('PORO_UPDATE_MIRROR'));
assert(updater.includes('attempt <= 3'));
new Function(updater.replace(/^'use strict';/, '')); // 语法检查

// 5. 透明声明与接线
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
assert(/非官方|账号风险|只读/.test(readme));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
assert(pkg.scripts.test.includes('node test_v180_p3.js'));
const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
for (const f of ['data-health.js', 'share-preset.js']) assert(html.includes('js/' + f));
console.log('v1.8.0 P3 规模化基础测试通过');
