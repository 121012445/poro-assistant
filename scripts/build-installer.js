'use strict';
// v1.8.0 安装包构建入口：应用 bundle 版 index.html → electron-builder → 恢复源码 index.html
const cp = require('child_process');
const path = require('path');
const { build } = require('./build-bundles');

const cli = path.join(__dirname, '..', 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js');
const extra = process.argv.slice(2);
const stat = build({ apply: true });
console.log('[bundle] applied: ' + stat.cssCount + ' CSS + ' + stat.jsCount + ' JS -> 2 requests');
try {
  const r = cp.spawnSync(process.execPath, [cli, '--win', 'nsis', '--x64', ...extra], { stdio: 'inherit', cwd: path.join(__dirname, '..') });
  process.exitCode = r.status == null ? 1 : r.status;
} finally {
  build({ restore: true });
}
