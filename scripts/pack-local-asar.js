'use strict';
// 干净的本地 app.asar 打包脚本：
// 严格只打入运行时所需文件 (main / renderer / package.json / koffi / ws)，
// 排除 .git、test_*.js、docs、dist，避免把仓库历史塞进 app.asar 导致百兆膨胀。
const fs = require('fs');
const path = require('path');
const asar = require('@electron/asar');
const { pruneAsarBackups } = require('../main/updater');

const root = path.resolve(__dirname, '..');
const deployMode = process.argv.includes('--deploy');
const targetResources = deployMode ? (process.argv[3] || 'D:\\lol-assistant\\Poro\\resources') : '';
const distAsar = path.join(root, 'dist', 'app.asar');
const stage = fs.mkdtempSync(path.join(require('os').tmpdir(), 'poro-asar-stage-'));

function copyIntoStage(relPath) {
  const src = path.join(root, relPath);
  const dst = path.join(stage, relPath);
  if (!fs.existsSync(src)) return;
  fs.cpSync(src, dst, { recursive: true });
}

try {
  copyIntoStage('main');
  copyIntoStage('renderer');
  copyIntoStage('package.json');
  // 本地部署的 asar 也打上完整版标记, 避免更新器按"未提权"误判为 limited
  try {
    const pkgStage = path.join(stage, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgStage, 'utf8'));
    pkg.buildEdition = 'full';
    fs.writeFileSync(pkgStage, JSON.stringify(pkg, null, 2) + '\n');
  } catch (e) { console.warn('写入本地构建版本标记失败: ' + e.message); }
  copyIntoStage('node_modules/koffi');
  copyIntoStage('node_modules/ws');
  copyIntoStage('node_modules/@koromix');

  const outAsar = path.join(stage, 'app.asar');
  asar.createPackageWithOptions(stage, outAsar, {
    unpack: '{main/native/**,node_modules/koffi/**,node_modules/@koromix/**}'
  }).then(() => {
    fs.mkdirSync(path.dirname(distAsar), { recursive: true });
    fs.copyFileSync(outAsar, distAsar);
    const sizeMB = (fs.statSync(distAsar).size / 1024 / 1024).toFixed(2);
    console.log(`Built clean app.asar: ${sizeMB} MB -> ${distAsar}`);
    if (targetResources && fs.existsSync(targetResources)) {
      const destAsar = path.join(targetResources, 'app.asar');
      const stageTarget = path.join(targetResources, 'app.asar.new');
      fs.copyFileSync(outAsar, stageTarget);
      try {
        if (fs.existsSync(destAsar)) {
          const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
          fs.copyFileSync(destAsar, path.join(targetResources, `app.asar.bak-clean-${stamp}`));
        }
        fs.renameSync(stageTarget, destAsar);
        const pruned = pruneAsarBackups(targetResources, 2);
        console.log(`Deployed to ${destAsar}; pruned ${pruned.removed.length} old backup(s).`);
      } catch (err) {
        console.warn(`Live app.asar locked (${err.message}); staged clean file at ${stageTarget}`);
      }
    }
    fs.rmSync(stage, { recursive: true, force: true });
  }).catch(err => {
    console.error(err);
    fs.rmSync(stage, { recursive: true, force: true });
    process.exit(1);
  });
} catch (err) {
  console.error(err);
  fs.rmSync(stage, { recursive: true, force: true });
  process.exit(1);
}
