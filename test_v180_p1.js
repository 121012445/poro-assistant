'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = __dirname;
const { build, readOrder } = require(path.join(root, 'scripts/build-bundles.js'));

// 1. 资源合并：188 外链 -> 2 bundle，旧样式归入 @layer legacy
const html = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
const order = readOrder(html);
assert(order.css.length >= 55, 'CSS 外链应在 55 个以上');
assert(order.js.length >= 130, 'JS 外链应在 130 个以上');
const stat = build();
assert.equal(stat.cssCount, order.css.length);
assert.equal(stat.jsCount, order.js.length);
const links = [...stat.applyHtml.matchAll(/<(?:link rel="stylesheet" href|script src)="([^"]+)"/g)].map(m => m[1]);
assert.equal(links.length, 2, '打包期应只剩 CSS + JS 两个外链');
assert(links[0].includes('dist/app.bundle.css') && links[1].includes('dist/app.bundle.js'));
assert(!fs.existsSync(path.join(root, 'renderer/dist/index.html')), '打包中间 HTML 不应落盘到源码树');
const cssBundle = fs.readFileSync(path.join(root, 'renderer/dist/app.bundle.css'), 'utf8');
assert(cssBundle.startsWith('@layer legacy, app;'));
assert(cssBundle.includes('@layer legacy {') && cssBundle.includes('@layer app {'));
assert(stat.legacyCss > 30 && stat.appCss > 5);
assert(fs.existsSync(path.join(root, 'renderer/dist/app.bundle.js.map')));

// 2. 渐进轮询与限并发
const vm = require('vm');
const sandbox = { window: {}, localStorage: { getItem: () => null, setItem() {} }, JSON, Date, Math, Promise, Array, Number, String };
vm.runInNewContext(fs.readFileSync(path.join(root, 'renderer/js/progressive-home.js'), 'utf8'), sandbox);
const P = sandbox.window.PoroProgressive;
assert.equal(P.pollInterval({ phase: 'ChampSelect', ws: true, connected: true }), 3000);
assert.equal(P.pollInterval({ phase: 'InProgress', ws: true, connected: true }), 10000);
assert.equal(P.pollInterval({ phase: 'Lobby', ws: true, connected: true }), 30000);
assert.equal(P.pollInterval({ phase: 'InProgress', ws: false, connected: true }), 4000);
assert.equal(P.pollInterval({ connected: false }), 1500);
assert.deepStrictEqual(P.firstBatch([1, 2, 3, 4], 2), [1, 2]);
let running = 0, peak = 0;
P.mapLimit(Array.from({ length: 10 }, (_, i) => i), 3, async () => {
  running++; peak = Math.max(peak, running);
  await new Promise(r => setTimeout(r, 1));
  running--;
}).then(() => {
  assert.equal(peak, 3, '并发应限制为 3');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert(pkg.scripts.dist.includes('build-installer.js'));
  assert(pkg.scripts['build:limited'].includes('build-installer.js'));
  assert(fs.readFileSync(path.join(root, 'renderer/js/bench.js'), 'utf8').includes('PoroProgressive.pollInterval'));
  assert(fs.readFileSync(path.join(root, 'renderer/js/scene-nav.js'), 'utf8').includes('数据口径'));
  console.log('v1.8.0 P1 资源合并与渐进性能测试通过');
}).catch(e => { console.error(e); process.exit(1); });
