'use strict';
// 构建版本标记: 区分"完整版 / 受限版", 供更新器选对应安装包。
//
// 背景: 旧逻辑按"当前是否以管理员权限运行"推断版本, 但两个包的 Poro.exe
// 都是 asInvoker(完整版靠 elevate.exe 运行时提权), 完整版普通双击并不提权,
// 于是被判成 limited → 点更新下载了受限包 → 游戏内热键失效。
//
// 现在构建时把版本写进 app.asar 内 package.json 的 buildEdition 字段
// (electron-builder 的 extraMetadata), 运行时读这个标记, 与提权状态解耦。
// 读不到标记时返回 null, 由调用方回退旧逻辑, 保证老包行为不变。

const fs = require('fs');
const path = require('path');

function readBuildEdition(appPath) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(appPath, 'package.json'), 'utf8'));
    if (pkg.buildEdition === 'full' || pkg.buildEdition === 'limited') return pkg.buildEdition;
  } catch (e) {}
  return null;
}

module.exports = { readBuildEdition };
