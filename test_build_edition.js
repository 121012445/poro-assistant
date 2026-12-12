'use strict';
// 构建版本标记回归: 完整版更新完整版, 受限版更新受限版。
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { readBuildEdition } = require('./main/build-edition');
const pkg = require('./package.json');
const limitedCfg = require('./electron-builder.limited.js');
const indexSrc = fs.readFileSync('main/index.js', 'utf8');
const packSrc = fs.readFileSync('scripts/pack-local-asar.js', 'utf8');

// 1. 标记读取: 三种取值
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poro-edition-'));
function writePkg(edition) {
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ buildEdition: edition }));
}
writePkg('full');
assert.strictEqual(readBuildEdition(tmp), 'full', '应读出 full');
writePkg('limited');
assert.strictEqual(readBuildEdition(tmp), 'limited', '应读出 limited');
writePkg('bogus');
assert.strictEqual(readBuildEdition(tmp), null, '非法值回退 null');
fs.writeFileSync(path.join(tmp, 'package.json'), '{broken');
assert.strictEqual(readBuildEdition(tmp), null, '损坏 JSON 回退 null');
assert.strictEqual(readBuildEdition(path.join(tmp, 'no-such-dir')), null, '缺文件回退 null');

// 2. 构建配置: 完整版写 full, 受限版覆盖为 limited
assert.strictEqual(pkg.build.extraMetadata.buildEdition, 'full', '完整版配置应带 full 标记');
assert.strictEqual(limitedCfg.extraMetadata.buildEdition, 'limited', '受限版配置应带 limited 标记');

// 3. 本地部署脚本也写 full 标记
assert.ok(packSrc.includes("pkg.buildEdition = 'full'"), '本地部署脚本应写 full 标记');

// 4. 更新器判定: 优先读标记, 读不到才回退提权
assert.ok(indexSrc.includes('readBuildEdition(app.getAppPath())'), '应先读构建标记');
assert.ok(indexSrc.indexOf('readBuildEdition') < indexSrc.indexOf("isElevated() ? 'full' : 'limited'"), '标记判定应在提权回退之前');
assert.ok(indexSrc.includes("marked === 'full' || marked === 'limited'"), '只接受合法标记值');

// 5. updater 选包逻辑本身按 edition 名匹配, 未被改动
const updaterSrc = fs.readFileSync('main/updater.js', 'utf8');
assert.ok(updaterSrc.includes('Poro-Setup-${version}-limited.exe'), '受限包命名应保持不变');

console.log('build-edition tests OK');
