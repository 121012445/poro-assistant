'use strict';
// v1.8.0 打包期资源合并：
// 将 index.html 中的全部外链 CSS / JS（含 assets、i18n）按原始顺序合并为 1 CSS + 1 JS，
// 旧主题 CSS 归入 @layer legacy，新组件样式留在 app 层，避免旧规则覆盖新组件。
// 源码 index.html 默认不改动；--apply 用于 electron-builder 打包前后临时切换，--restore 恢复。
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const rendererDir = path.join(root, 'renderer');
const outDir = path.join(rendererDir, 'dist');
const htmlPath = path.join(rendererDir, 'index.html');
const backupPath = path.join(rendererDir, 'index.html.bundle-src');
const LEGACY_CSS = /^(style|extras|dark|premium|ui-polish|ui-system-v3|v[4-9]|v10|poro-16|poro-17|akari|commercial|regression|hex-champ|season-honor|theme-moods|home-|poro-resilience|poro-next|poro-p[23]|poro-skin|poro-ui|poro-flow|poro-play|glacier)/i;

function readOrder(html) {
  const css = [...html.matchAll(/<link\s+rel="stylesheet"\s+href="((?!https?:)[^"?]+)(?:\?[^"]*)?"/g)].map(m => m[1]);
  const js = [...html.matchAll(/<script\s+src="((?!https?:)[^"?]+)(?:\?[^"]*)?"><\/script>/g)].map(m => m[1]);
  return { css, js };
}

function build({ apply = false, restore = false } = {}) {
  if (restore) {
    if (fs.existsSync(backupPath)) {
      fs.copyFileSync(backupPath, htmlPath);
      fs.unlinkSync(backupPath);
      console.log('Restored renderer/index.html from bundle source.');
    }
    return null;
  }
  let html = fs.readFileSync(htmlPath, 'utf8');
  if (apply && fs.existsSync(backupPath)) html = fs.readFileSync(backupPath, 'utf8');
  const { css, js } = readOrder(html);
  if (!css.length || !js.length) throw new Error('index.html 中未找到外链 CSS/JS');

  const legacyParts = [], appParts = [];
  for (const rel of css) {
    const file = path.join(rendererDir, rel);
    if (!fs.existsSync(file)) throw new Error('缺少 CSS: ' + rel);
    const body = fs.readFileSync(file, 'utf8').replace(/\/\*# sourceMappingURL=.*\*\//g, '');
    const chunk = '\n/* ==== ' + rel + ' ==== */\n' + body + '\n';
    const safeWrap = !/@import\b|@layer\b/i.test(body);
    if (LEGACY_CSS.test(path.basename(rel)) && safeWrap) legacyParts.push(chunk);
    else appParts.push(chunk);
  }
  const cssOut = '@layer legacy, app;\n'
    + '@layer legacy {' + legacyParts.join('\n') + '\n}\n'
    + '@layer app {' + appParts.join('\n') + '\n}\n';

  const jsParts = [];
  for (const rel of js) {
    const file = path.join(rendererDir, rel);
    if (!fs.existsSync(file)) throw new Error('缺少 JS: ' + rel);
    const body = fs.readFileSync(file, 'utf8').replace(/\/\/# sourceMappingURL=.*/g, '');
    jsParts.push('/* ==== ' + rel + ' ==== */\n' + body + '\n;\n');
  }
  const jsOut = jsParts.join('\n');
  const mapOut = JSON.stringify({ version: 3, file: 'app.bundle.js', sources: js, names: [], mappings: '' });

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'app.bundle.css'), cssOut, 'utf8');
  fs.writeFileSync(path.join(outDir, 'app.bundle.js'), jsOut, 'utf8');
  fs.writeFileSync(path.join(outDir, 'app.bundle.js.map'), mapOut, 'utf8');

  let stripped = html
    .replace(/[ \t]*<link\s+rel="stylesheet"\s+href="((?!https?:)[^"?]+)(?:\?[^"]*)?">\r?\n?/g, '')
    .replace(/[ \t]*<script\s+src="((?!https?:)[^"?]+)(?:\?[^"]*)?"><\/script>\r?\n?/g, '');
  const makeHtml = prefix => {
    let s = stripped.replace('</head>', '  <link rel="stylesheet" href="' + prefix + 'app.bundle.css?v=v180">\n</head>');
    return s.replace('</body>', '  <script src="' + prefix + 'app.bundle.js?v=v180"></script>\n</body>');
  };
  const applyHtml = makeHtml('dist/');   // 写入 renderer/index.html 时的路径
  const stageHtml = makeHtml('');        // 与 app.bundle.* 同目录时的路径
  // 不把 bundle 版 index.html 落盘到源码树，避免静态测试重复扫描打包产物。
  if (apply) {
    if (!fs.existsSync(backupPath)) fs.copyFileSync(htmlPath, backupPath);
    fs.writeFileSync(htmlPath, applyHtml, 'utf8');
  }
  const stat = { cssCount: css.length, jsCount: js.length, legacyCss: legacyParts.length, appCss: appParts.length,
    cssBytes: Buffer.byteLength(cssOut), jsBytes: Buffer.byteLength(jsOut), applyHtml, stageHtml };
  console.log('Bundles built: ' + JSON.stringify({ cssCount: stat.cssCount, jsCount: stat.jsCount, legacyCss: stat.legacyCss, appCss: stat.appCss, cssBytes: stat.cssBytes, jsBytes: stat.jsBytes }));
  return stat;
}

if (require.main === module) {
  build({ apply: process.argv.includes('--apply'), restore: process.argv.includes('--restore') });
}
module.exports = { build, readOrder };
