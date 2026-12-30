'use strict';
// 干净的本地 app.asar 打包脚本：
// 严格只打入运行时所需文件 (main / renderer / package.json / koffi / ws)，
// 排除 .git、test_*.js、docs、dist，避免把仓库历史塞进 app.asar 导致百兆膨胀。
const fs = require('fs');
const path = require('path');
const asar = require('@electron/asar');
// Preserve rollback history. Cleanup is an explicit maintenance operation.

const root = path.resolve(__dirname, '..');
const deployMode = process.argv.includes('--deploy');
const targetResources = deployMode ? (process.argv[3] || 'D:\\lol-assistant\\Poro\\resources') : '';
const distAsar = path.join(root, 'dist', 'app.asar');
const stage = fs.mkdtempSync(path.join(require('os').tmpdir(), 'poro-asar-stage-'));

function copyIntoStage(relPath) {
  const src = path.join(root, relPath);
  const dst = path.join(stage, relPath);
  if (!fs.existsSync(src)) throw new Error('缺少运行依赖 ' + relPath);
  fs.cpSync(src, dst, { recursive: true, filter: p => !/\.(?:bak.*|orig|tmp)$/i.test(path.basename(p)) });
}

try {
  copyIntoStage('main');
  copyIntoStage('renderer');
  // v1.8.0: 打包期合并 188 个外链 CSS/JS 为 2 个 bundle，源码 index.html 保持不变
  try {
    const { build } = require('./build-bundles');
    const stat = build();
    const stageRenderer = path.join(stage, 'renderer');
    const bundleDir = path.join(stageRenderer, 'dist');
    fs.mkdirSync(bundleDir, { recursive: true });
    for (const f of ['app.bundle.css', 'app.bundle.js', 'app.bundle.js.map']) {
      fs.copyFileSync(path.join(root, 'renderer', 'dist', f), path.join(bundleDir, f));
    }
    fs.writeFileSync(path.join(bundleDir, 'index.html'), stat.stageHtml, 'utf8');
    fs.writeFileSync(path.join(stageRenderer, 'index.html'), stat.applyHtml, 'utf8');
    console.log(`Bundled ${stat.cssCount} CSS + ${stat.jsCount} JS -> 2 requests`);
  } catch (e) { console.warn('Bundle build failed, fallback to unbundled index.html: ' + e.message); }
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

  const outAsar = distAsar;
  fs.mkdirSync(path.dirname(distAsar), { recursive: true });
  asar.createPackageWithOptions(stage, outAsar, {
    unpackDir: '{main/native,node_modules/koffi,node_modules/@koromix}'
  }).then(() => {
    const external = asar.listPackage(outAsar).map(f=>f.slice(1)).filter(f=>{
      const item = asar.statFile(outAsar,f);
      return item.unpacked && !item.files;
    });
    if (!external.some(f=>f.endsWith('PoroChatOcrWorker.ps1')) || !external.some(f=>f.endsWith('koffi.node'))) {
      throw new Error('解包依赖不完整，请使用完整安装包。');
    }
    const sizeMB = (fs.statSync(distAsar).size / 1024 / 1024).toFixed(2);
    console.log(`Built clean app.asar: ${sizeMB} MB -> ${distAsar}`);
    if (targetResources && fs.existsSync(targetResources)) {
      const destAsar = path.join(targetResources, 'app.asar');
      // An ASAR-only replacement is safe only with matching native files.
      for (const rel of external) {
        const oldFile = path.join(destAsar+'.unpacked',rel);
        if (!fs.existsSync(oldFile) || !fs.readFileSync(oldFile).equals(fs.readFileSync(path.join(outAsar+'.unpacked',rel))))
          throw new Error('解包依赖不匹配，请改用完整安装包：' + rel);
      }
      const stageTarget = path.join(targetResources, 'app.asar.new');
      fs.copyFileSync(outAsar, stageTarget);
      try {
        if (fs.existsSync(destAsar)) {
          const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
          fs.copyFileSync(destAsar, path.join(targetResources, `app.asar.bak-clean-${stamp}`));
        }
        fs.renameSync(stageTarget, destAsar);
        console.log('Deployed to ' + destAsar + '. Existing backups retained.');
      } catch (err) {
        process.exitCode = 1;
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
