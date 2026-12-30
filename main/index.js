const { app, BrowserWindow, Menu, ipcMain, Tray, globalShortcut, screen: electronScreen, safeStorage, nativeImage, desktopCapturer, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { execFile, spawn } = require('child_process');
const { pathToFileURL } = require('url');

// 启动诊断必须早于本地模块加载。以前这里之后任意 require/初始化失败时，
// Electron 会在窗口出现前直接退出，用户看到的就只是“点开后消失”。
const USER_DATA = app.getPath('userData');
const LOG_FILE = path.join(USER_DATA, 'crash.log');
const STARTUP_MARKER = path.join(USER_DATA, 'startup-pending.json');
const SAFE_MODE_ARG = '--poro-safe-mode';
const RENDERER_COMPAT_ARG = '--poro-renderer-compat';
function logErr(msg) {
  try {
    fs.mkdirSync(USER_DATA, { recursive: true });
    // 日志轮转: 超过 512KB 换 .old, 防止无限增长
    try {
      const st = fs.statSync(LOG_FILE);
      if (st.size > 512 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
    } catch (e) {}
    fs.appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + msg + '\n');
  } catch (e) {}
}

let startupComplete = false;
let fatalErrorReported = false;
function formatError(error) {
  if (error instanceof Error) return error.stack || error.message;
  try { return JSON.stringify(error); } catch (e) { return String(error); }
}
// 启动环境快照: 排查"别人机器上装完闪退"时, 没有这一行就等于完全不知道对方的环境 ——
// 同一份安装包在不同 Windows 版本 / 架构 / 显卡上表现可以完全不同, 而崩溃日志本身
// 只会告诉你哪一行炸了, 不会告诉你炸在什么环境里。
// 只记版本与架构, 不记任何路径 (日志会被用户整份发出来, 里面不该出现用户名)。
// 每一段各自 try 包裹: reportFatal 可能在下方 safeModeActive 等声明初始化之前就被触发
// (比如 requestSingleInstanceLock 抛异常), 直接引用会踩 TDZ 把错误处理器自己炸掉。
function envSnapshot() {
  const flags = [];
  try { if (safeModeActive) flags.push('safeMode'); } catch (e) {}
  try { if (rendererCompatActive) flags.push('rendererCompat'); } catch (e) {}
  try { if (previousStartupInterrupted) flags.push('prevStartupInterrupted'); } catch (e) {}
  const part = (name, fn) => { try { return name + '=' + fn(); } catch (e) { return name + '=?'; } };
  return [
    part('app', () => app.getVersion()),
    part('electron', () => process.versions.electron),
    part('chrome', () => process.versions.chrome),
    part('node', () => process.versions.node),
    part('os', () => (process.getSystemVersion ? process.getSystemVersion() : process.platform)),
    part('arch', () => process.arch),
    part('ram', () => Math.round(require('os').totalmem() / 1073741824) + 'GB'),
    part('packaged', () => app.isPackaged),
    // 受限版(asInvoker)与正式版的唯一差别就是这一项。排查"游戏内热键/聊天用不了"先看它。
    // 用内联 require 而不是模块级变量: envSnapshot 可能在文件顶部 require 执行之前
    // 就被 reportFatal 调用(例如 requestSingleInstanceLock 抛异常), 那时变量还在 TDZ 里。
    part('elevated', () => require('./elevation').describe()),
    'flags=' + (flags.join('+') || 'none')
  ].join(' ');
}
function reportFatal(stage, error) {
  const detail = formatError(error);
  logErr(`[FATAL ${stage}] ${envSnapshot()}`);
  logErr(`[FATAL ${stage}] ${detail}`);
  if (fatalErrorReported) return;
  fatalErrorReported = true;
  try {
    dialog.showErrorBox(
      startupComplete ? 'Poro 运行错误' : 'Poro 启动失败',
      `${stage}\n\n${detail.substring(0, 1400)}\n\n诊断日志：${LOG_FILE}`
    );
  } catch (e) {}
  if (!startupComplete) {
    try { app.exit(1); } catch (e) { process.exitCode = 1; }
  }
}
process.on('uncaughtException', error => reportFatal('未捕获异常', error));
process.on('unhandledRejection', error => reportFatal('未处理的异步异常', error));

const hasSingleInstanceLock = app.requestSingleInstanceLock();
let previousStartupInterrupted = false;
if (hasSingleInstanceLock) {
  try { previousStartupInterrupted = fs.existsSync(STARTUP_MARKER); } catch (e) {}
}
const rendererCompatActive = process.argv.includes(RENDERER_COMPAT_ARG);
const safeModeActive = process.env.PORO_DISABLE_GPU === '1'
  || process.argv.includes(SAFE_MODE_ARG)
  || rendererCompatActive
  || previousStartupInterrupted;
// 对局提示用 <audio> 播放合成结果: 默认策略下窗口长时间无交互 (打游戏时没人点 Poro)
// 会让 play() 抛 NotAllowedError, 表现成"提示突然不响了"。这里一次性放开。
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// 1.7.35 (内存治理): 限制渲染进程 V8 老生代上限, 防止长时间挂机时 JS 堆无上限膨胀。
// 本机实测 2026-12-25: Poro 主渲染进程 12 小时从 234MB 涨到 6.3GB, 提交量逼近系统上限,
// 触发整机每秒数万次换页, 导致 LOL 对局后半段帧率断崖式下跌。
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=1024');
if (safeModeActive) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  logErr(`[STARTUP] software rendering enabled explicit=${process.argv.includes(SAFE_MODE_ARG)} previousIncomplete=${previousStartupInterrupted}`);
}
if (rendererCompatActive) {
  // 仅关闭 Poro 本地 BrowserWindow 的 renderer sandbox，不使用全局 --no-sandbox。
  // nodeIntegration/contextIsolation/webSecurity/导航白名单仍保持原来的安全边界。
  logErr('[STARTUP] renderer compatibility mode enabled (per-window sandbox disabled)');
}
if (hasSingleInstanceLock) {
  try {
    fs.mkdirSync(USER_DATA, { recursive: true });
    fs.writeFileSync(STARTUP_MARKER, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
  } catch (error) { logErr('[STARTUP MARKER WRITE FAILED] ' + formatError(error)); }
}

const lcu = require('./lcu');
const riotClient = require('./riot-client');
const sgp = require('./sgp');
const lcuWs = require('./lcu-ws');
const gameSettings = require('./game-settings');
const aramkit = require('./aramkit');
// 选人浮窗的两块支撑: 读客户端窗口矩形 (koffi 直调 user32, 无需编译) + 纯函数位置计算
const winRect = require('./win-rect');
const gtForeground = require('./foreground');   // 输入浮窗抢前台/还焦点 (koffi 直调 user32)
const mouseClick = require('./mouse-click');    // 模拟点击 (备战席换人可选模式, koffi 直调 user32)
const benchLocate = require('./bench-locate');  // 备战席槽位定位 (纯函数)
const glossary = require('./lol-glossary');
const overlayPosition = require('./overlay-position');
const augmentRecognizerFactory = require('./augment-recognizer');
const augmentVision = require('./augment-vision');
const augmentOcrMatch = require('./augment-ocr-match');
const { createFrameCache } = require('./augment-frame-cache');
// 三选一画面未换卡时完全静态; 帧缓存让稳定期跳过模板比对+OCR(约 1.1s), 只留抓屏。
const augmentFrameCache = createFrameCache({ log: logErr });
const hotkeyPollerFactory = require('./hotkey-poller');
const { createOcrWorker } = require('./ocr-worker');
const { createSgpCache } = require('./sgp-cache');
const { createOpggClient } = require('./opgg');
const { createUpdater, assertInstallReady } = require('./updater');
const { createChangeLog } = require('./log-change');
const proxyUtil = require('./proxy');
const { HttpsProxyTunnelAgent } = require('./proxy-tunnel');

// 外网 HTTPS 的代理支持：仅用于「检查更新 / 下载安装包」。
// Node 的 https 不读系统代理，国内直连 api.github.com 会超时 → 更新器一直显示检查失败。
// 用自写的零依赖 CONNECT 隧道 Agent（main/proxy-tunnel.js）——asar 只带 koffi/ws，
// 不能依赖 https-proxy-agent 这类外部包。无代理配置时返回 undefined 走直连。
let _sysProxy = null;      // 惰性读取一次 Windows 系统代理
let _agentCache = new Map();  // proxyUrl -> agent 实例
function httpsAgentFor(host) {
  try {
    if (!_sysProxy) _sysProxy = proxyUtil.readWindowsProxy(null, logErr);
    const url = proxyUtil.resolve(process.env, _sysProxy, host);
    if (!url) return undefined; // 直连
    let agent = _agentCache.get(url);
    if (!agent) { agent = new HttpsProxyTunnelAgent(url); _agentCache.set(url, agent); }
    return agent;
  } catch (e) { return undefined; }
}

// 周期性重复的日志（浮窗可见性、OCR 识别结果）只在内容变化时才写。
// 2026-09-27 实测这两类占了 crash.log 的 55%，512KB 轮转下会把
// `=== APP START ===` 挤进 .old —— 排查"装完闪退"时最需要的启动行反而先没了。
const periodicLog = createChangeLog();

if (process.platform === 'win32') app.setAppUserModelId('com.poro.assistant');

const APP_ICON_ICO = app.isPackaged
  ? path.join(process.resourcesPath, 'app-icon.ico')
  : path.join(__dirname, '..', 'build', 'icon.ico');
const APP_ICON_PNG = app.isPackaged
  ? path.join(process.resourcesPath, 'app-icon.png')
  : path.join(__dirname, '..', 'renderer', 'assets', 'icon.png');

function loadAppIcon() {
  const pngIcon = nativeImage.createFromPath(APP_ICON_PNG);
  if (!pngIcon.isEmpty()) return pngIcon;
  const icoIcon = nativeImage.createFromPath(APP_ICON_ICO);
  return icoIcon.isEmpty() ? null : icoIcon;
}

const augmentRecognizer = augmentRecognizerFactory.createRecognizer(nativeImage, USER_DATA, logErr);
// 接线自检: 下面 recognizeAugments 走的是**工厂返回的对象**, 不是模块本身。
// 曾经工厂只返回 { recognize, cacheSize }, 于是 augmentRecognizer.isSafeVisualMatch
// 恒为 undefined —— OCR 漏读一张卡时整轮识别抛错失败, 视觉兜底完全没生效,
// 用户感受就是"三选一浮窗反应慢"。这种"测试用模块、生产用工厂对象"的缺口
// 必须在启动时喊出来, 不能等它静默降级。
if (typeof augmentRecognizer.isSafeVisualMatch !== 'function') {
  logErr('[AUGMENT RECOGNIZER] 工厂未暴露 isSafeVisualMatch —— 视觉兜底将整轮失败, 请检查 augment-recognizer.js 的返回值');
}
// 视觉兜底的准入判断。启动时已自检过接线, 但这里再兜一层: 兜底本身失败只该丢
// 一张卡的视觉票(下一轮 OCR / 视觉还能补), 绝不能把整轮识别打挂。
function safeVisualMatch(offer, iconUnique) {
  try {
    return augmentRecognizer.isSafeVisualMatch(offer, iconUnique) === true;
  } catch (e) {
    logErr('[AUGMENT VISION] isSafeVisualMatch 调用失败: ' + (e && e.message));
    return false;
  }
}

let mainWindow = null;
// 初始化前先只读。所有窗口的客户端写入都在主进程复核，查询照常。
let clientReadOnly = true;
let clientWriteVersion = 0;
const readOnlyMessage = '纯净只读模式已阻止客户端操作';
function setClientReadOnly(enabled) {
  if (enabled) clientWriteVersion++;
  clientReadOnly = enabled;
}
ipcMain.on('client:read-only', (event, enabled) => {
  if (fromMainPage(event) && typeof enabled === 'boolean') setClientReadOnly(enabled);
});
if (!hasSingleInstanceLock) {
  logErr('[SINGLE INSTANCE] duplicate launch redirected to the existing instance');
  app.quit();
} else {
  logErr('=== APP START === ' + envSnapshot());
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

function log() {
  try { process.stdout.write(Array.from(arguments).join(' ') + '\n'); } catch (e) { }
}

const API_HOST = 'ddragon.leagueoflegends.com';
const FALLBACK_VERSION = '14.18.1';
const MAX_JSON_RESPONSE_BYTES = 20 * 1024 * 1024;
const MAX_USER_FILE_BYTES = 5 * 1024 * 1024;

// 通用 GET
function httpGet(hostname, urlPath, headers) {
  return new Promise((resolve, reject) => {
    const req = https.get({
      hostname, port: 443, path: urlPath, method: 'GET',
      agent: httpsAgentFor(hostname),
      headers: Object.assign({ 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' }, headers || {})
    }, (res) => {
      // 必须先收齐 Buffer 再整体按 UTF-8 解码:
      // 直接 data += chunk 会让跨 TCP 分片的 4 字节字符(emoji 等)被切成两个 U+FFFD,
      // 中文长回复里就会出现"◆◆◆"这种乱码
      const chunks = [];
      let bytes = 0;
      // A disconnected response may never emit end or a request-level error.
      const interrupted = () => reject(new Error('响应中断，请重试'));
      res.once('aborted', interrupted);
      res.once('error', reject);
      res.once('close', () => { if (res.complete === false) interrupted(); });
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > MAX_JSON_RESPONSE_BYTES) return req.destroy(new Error('响应数据过大'));
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        const data = Buffer.concat(chunks).toString('utf8');
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    });
    req.on('error', (e) => reject(e));
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

// 1.7.25: 图标盲盒因 LCU 无下单通道已移除, 商城清单读取/缓存/文本 GET 一并删除。
// 通用 POST (AI 复盘用, OpenAI 兼容接口)
function httpsPost(hostname, port, urlPath, headers, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(body, 'utf8');
    const req = https.request({
      hostname, port: port || 443, path: urlPath, method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': payload.length }, headers || {})
    }, (res) => {
      // 同 httpGet: 先攒 Buffer 再整体解码, 否则 emoji 跨分片会变成 U+FFFD 乱码
      const chunks = [];
      let bytes = 0;
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > MAX_JSON_RESPONSE_BYTES) return req.destroy(new Error('AI 响应数据过大'));
        chunks.push(chunk);
      });
      res.on('end', () => {
        const data = Buffer.concat(chunks).toString('utf8');
        try {
          const parsed = JSON.parse(data);
          // 记录状态码(不可枚举, 不会传给渲染层): 4xx/5xx 的错误体要靠它区分
          if (parsed && typeof parsed === 'object') {
            try { Object.defineProperty(parsed, '__httpStatus', { value: res.statusCode, enumerable: false, configurable: true }); } catch (e) {}
          }
          resolve(parsed);
        } catch (e) {
          reject(new Error('HTTP ' + res.statusCode + ' 响应非JSON: ' + data.substring(0, 150)));
        }
      });
    });
    req.on('error', (e) => reject(e));
    req.setTimeout(timeoutMs || 60000, () => { req.destroy(); reject(new Error('请求超时')); });
    req.write(payload);
    req.end();
  });
}

const ddragonRequest = (p) => httpGet(API_HOST, p);

// ---------- Data Dragon 静态数据磁盘缓存 ----------
// 具体实现见 main/gamedata.js (可独立单测); 这里注入 userData 目录与日志函数。
const gamedata = require('./gamedata').createStore(path.join(USER_DATA, 'gamedata'), logErr);
let versionCache = { v: null, t: 0 };
async function resolveVersion() {
  if (versionCache.v && Date.now() - versionCache.t < 30 * 60 * 1000) return versionCache.v;
  try {
    const r = await ddragonRequest('/api/versions.json');
    if (Array.isArray(r) && r[0]) {
      versionCache = { v: r[0], t: Date.now() };
      return r[0];
    }
  } catch (e) { /* 国服对 /api/ 返回 403 或超时, 交给磁盘兜底 */ }
  const cached = gamedata.cachedVersions()[0];
  return cached || FALLBACK_VERSION;
}

function createWindow() {
  const appIcon = loadAppIcon();
  if (appIcon) {
    const iconSize = appIcon.getSize();
    logErr(`[ICON] native image loaded ${iconSize.width}x${iconSize.height}`);
  } else {
    logErr('[ICON] failed to load runtime icon');
  }
  // 1.6.26: 详情「符文」页要一队 5 人排在一行不折行, 5 列符文卡至少需要 ~1160px 内容宽
  // (200px 侧栏 + 左右各 26px 内边距 + 卡片内边距), 所以默认宽从 1200 提到 1440。
  // 小屏不能撑出屏幕: 取工作区的宽高减 40px 再与默认值取小, 下限仍是 minWidth/minHeight 的 900/600。
  // 主窗口尺寸没有落盘持久化, 重启即按新默认值打开。
  let defWinW = 1440, defWinH = 900;
  try {
    const wa = electronScreen.getPrimaryDisplay().workAreaSize;
    defWinW = Math.min(1440, Math.max(900, wa.width - 40));
    defWinH = Math.min(900, Math.max(600, wa.height - 40));
  } catch (e) {}
  mainWindow = new BrowserWindow({
    width: defWinW, height: defWinH, minWidth: 900, minHeight: 600,
    frame: false, backgroundColor: '#faf6ee', show: !process.env.PORO_TEST,
    icon: appIcon || APP_ICON_ICO,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: !rendererCompatActive,
      webSecurity: true,
      // 主窗口最小化/隐藏到托盘后仍需持续监听对局阶段并扫描强化选择画面。
      // Chromium 默认会把隐藏渲染器的 setInterval 强烈节流，表现为“有时整轮不识别”。
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.js'),
      devTools: !app.isPackaged
    }
  });
  if (appIcon) mainWindow.setIcon(appIcon);
  if (process.platform === 'win32') {
    mainWindow.setAppDetails({
      appId: 'com.poro.assistant',
      appIconPath: APP_ICON_ICO,
      appIconIndex: 0,
      relaunchCommand: process.execPath,
      relaunchDisplayName: 'Poro'
    });
  }
  // 页面深链: electron . --page=tools 直接打开指定页
  const pageHintArg = process.argv.find(a => a.startsWith('--page='));
  const pageHint = pageHintArg ? { hash: pageHintArg.split('=')[1] } : undefined;
  const rendererEntry = path.join(__dirname, '..', 'renderer', 'index.html');
  const rendererUrl = pathToFileURL(rendererEntry).toString();
  mainWindow.webContents.on('did-start-navigation', (_e, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) setClientReadOnly(true);
  });
  mainWindow.webContents.on('render-process-gone', () => setClientReadOnly(true));
  mainWindow.loadFile(rendererEntry, pageHint);
  mainWindow.webContents.on('did-finish-load', () => {
    startupComplete = true;
    try { fs.unlinkSync(STARTUP_MARKER); } catch (e) {}
    logErr(`[STARTUP] renderer ready softwareRendering=${safeModeActive}`);
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(rendererUrl)) event.preventDefault();
  });
  let rendererRecoveryStarted = false;
  mainWindow.webContents.on('render-process-gone', (event, details) => {
    const reason = details?.reason || 'unknown';
    logErr('[RENDERER GONE] reason=' + reason + ' exitCode=' + (details?.exitCode ?? 'unknown'));
    if (reason === 'clean-exit' || rendererRecoveryStarted) return;
    rendererRecoveryStarted = true;
    if (!safeModeActive) {
      logErr('[STARTUP RECOVERY] relaunching once with software rendering');
      try {
        const args = process.argv.slice(1)
          .filter(arg => arg !== SAFE_MODE_ARG && arg !== RENDERER_COMPAT_ARG)
          .concat(SAFE_MODE_ARG);
        app.relaunch({ args });
        app.exit(0);
        return;
      } catch (error) { logErr('[STARTUP RECOVERY FAILED] ' + formatError(error)); }
    }
    // 软件渲染没救回来时, 再退一级: 关掉 Poro 窗口的渲染进程沙箱。
    // 2026-09-27 实测 (受限版 asInvoker, 非提权): 渲染进程沙箱初始化不了的环境里,
    // render-process-gone 报的是 reason=killed exitCode=1 —— 这类情况软件渲染完全无效,
    // 只有 --poro-renderer-compat 能起来 (对照实验: safe-mode 两次都 killed → FATAL,
    // renderer-compat 一次就 renderer ready)。原先这里限定 reason === 'launch-failed',
    // 导致 killed 直接走到 reportFatal, 用户看到的就是"装完闪退"。
    if (!rendererCompatActive) {
      logErr('[STARTUP RECOVERY] renderer died (reason=' + reason + '); relaunching with per-window sandbox compatibility');
      try {
        const args = process.argv.slice(1)
          .filter(arg => arg !== SAFE_MODE_ARG && arg !== RENDERER_COMPAT_ARG)
          .concat(SAFE_MODE_ARG, RENDERER_COMPAT_ARG);
        app.relaunch({ args });
        app.exit(0);
        return;
      } catch (error) { logErr('[RENDERER COMPAT RECOVERY FAILED] ' + formatError(error)); }
    }
    reportFatal('渲染进程异常退出（已尝试兼容模式）', new Error(`reason=${reason}, exitCode=${details?.exitCode ?? 'unknown'}`));
  });
  mainWindow.webContents.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
    logErr('[LOAD FAILED] ' + code + ' ' + desc + ' mainFrame=' + isMainFrame);
    console.error('[LOAD FAILED]', code, desc);
    if (isMainFrame && code !== -3) reportFatal('主页面加载失败', new Error(`${code} ${desc}`));
  });
  // Electron 开发模式的固有安全警告 (打包后自动消失): 只打印到控制台, 不写 crash.log
  const BENIGN_CONSOLE = [
    /Electron Security Warning/i,
    /Insecure Content-Security-Policy/i
  ];
  mainWindow.webContents.on('console-message', (e, level, msg) => {
    if (level < 2) return;
    const text = String(msg || '');
    if (!BENIGN_CONSOLE.some(re => re.test(text))) logErr('[CONSOLE ERR] ' + text.substring(0, 500));
    console.error('[CONSOLE]', text.substring(0, 200));
  });
  // 关窗进托盘常驻 (退出走托盘菜单)
  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
  const menu = Menu.buildFromTemplate([{
    label: '查看',
    submenu: [
      { label: '开发者工具', accelerator: 'Ctrl+Shift+I', click: () => mainWindow.webContents.openDevTools() },
      { label: '刷新', accelerator: 'F5', click: () => mainWindow.reload() }
    ]
  }]);
  mainWindow.setMenu(menu);
}

// ---------- 选人浮窗 (备战区助手) ----------
// 一个无边框、置顶的小窗, 选人时浮在客户端旁边, 让玩家不切回主窗口就能换备战区英雄。
// 它自己完全不碰 LCU: 按钮数据和状态文案都由主窗口渲染层推过来, 点击再回传给主窗口,
// 复用同一套换人逻辑 (门禁/重试/合规拦截) —— 浮窗只是"把那只手伸到客户端旁边"。
let overlayWindow = null;
let overlayPayload = { title: '备战区', items: [], state: '', stateClass: '' };
let overlayVisible = false;

const OVERLAY_BOUNDS_FILE = () => path.join(USER_DATA, 'overlay.json');
const OVERLAY_SIZE = overlayPosition.OVERLAY_SIZE;
let lastClientRect = null;            // 最近一次读到的客户端矩形, 仅供 overlay:status 诊断
let lastOverlayWorkArea = null;       // 同上: 上次用于夹边界的工作区
let lastOverlaySaved = null;          // 同上: 上次用到的"用户拖拽位置" (null = 走自动吸附)
let overlayProgrammaticMove = false;  // 区分"我们自己摆的"与"用户拖的" —— 只有后者才落盘

function loadOverlayBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(OVERLAY_BOUNDS_FILE(), 'utf8'));
    if (b && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(b[k]))) return b;
  } catch (e) {}
  return null;
}

function saveOverlayBounds() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try {
    if (!fs.existsSync(USER_DATA)) fs.mkdirSync(USER_DATA, { recursive: true });
    fs.writeFileSync(OVERLAY_BOUNDS_FILE(), JSON.stringify(overlayWindow.getBounds()));
  } catch (e) {}
}

// 默认贴主屏工作区右侧、垂直居中 —— 客户端通常居中或靠左, 这里不挡画面
function defaultOverlayBounds() {
  let wa = { x: 0, y: 0, width: 1280, height: 720 };
  try { wa = electronScreen.getPrimaryDisplay().workArea; } catch (e) {}
  return overlayPosition.defaultOverlayBounds(wa, OVERLAY_SIZE);
}

// 摆哪儿: 用户拖过就沿用用户的位置; 否则贴客户端外侧边缘; 拿不到客户端矩形就退回贴屏幕边缘。
// 每次显示都重算, 这样客户端换位置 / 最大化时浮窗会跟着走。
function overlayBoundsForShow() {
  const saved = loadOverlayBounds();
  lastOverlaySaved = saved;
  let clientRect = null;
  try { clientRect = winRect.getLeagueClientRect(); } catch (e) { clientRect = null; }
  lastClientRect = clientRect;
  let workArea = null;
  try {
    // 客户端在副屏时, 要按它所在那块屏的工作区来夹边界
    const display = clientRect ? electronScreen.getDisplayMatching(clientRect) : electronScreen.getPrimaryDisplay();
    if (display && display.workArea) workArea = display.workArea;
  } catch (e) {}
  lastOverlayWorkArea = workArea;
  if (!workArea) return defaultOverlayBounds();
  return overlayPosition.computeOverlayBounds({ clientRect: clientRect, workArea: workArea, size: OVERLAY_SIZE, saved: saved });
}

// setBounds 同样会触发 'moved'; 用这个标记把"程序摆的"排除掉,
// 否则自动吸附的位置会被当成用户意图存下来, 之后就不再跟着客户端走了。
function applyOverlayBounds(win, bounds) {
  overlayProgrammaticMove = true;
  try { win.setBounds(bounds); } catch (e) {}
  setTimeout(() => { overlayProgrammaticMove = false; }, 500);
}

function pushOverlayData() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try { overlayWindow.webContents.send('overlay:data', overlayPayload); } catch (e) {}
}

function createOverlayWindow() {
  if (overlayWindow && !overlayWindow.isDestroyed()) return overlayWindow;
  const bounds = overlayBoundsForShow();
  overlayWindow = new BrowserWindow(Object.assign({}, bounds, {
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    title: 'Poro 备战区浮窗',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: !rendererCompatActive,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js'),
      devTools: !app.isPackaged
    }
  }));
  // screen-saver 层级才能稳定盖在客户端之上; 主窗口那边的 alwaysOnTop 不共享
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  try { overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) {}
  overlayWindow.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'));
  overlayWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  overlayWindow.webContents.on('did-finish-load', pushOverlayData);
  overlayWindow.webContents.on('did-fail-load', (e, code, desc) => logErr('[OVERLAY LOAD FAILED] ' + code + ' ' + desc));
  overlayWindow.on('moved', () => { if (!overlayProgrammaticMove) saveOverlayBounds(); });
  trackIdleWindow(overlayWindow);
  overlayWindow.on('closed', () => {
    overlayWindow = null;
    overlayVisible = false;
  });
  return overlayWindow;
}

// 渲染层每次重绘备战区按钮/状态时调用。浮窗只是转发目标, 判定逻辑全在主窗口那边。
ipcMain.handle('overlay:update', async (e, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return false;
  const p = payload || {};
  overlayPayload = {
    title: String(p.title || '备战区').substring(0, 40),
    items: (Array.isArray(p.items) ? p.items : [])
      .filter(it => it && Number.isInteger(Number(it.id)) && Number(it.id) > 0)
      .slice(0, 24)
      .map(it => ({
        id: Number(it.id),
        name: String(it.name || ('英雄#' + it.id)).substring(0, 24),
        tag: String(it.tag || '').substring(0, 8),
        comparison: String(it.comparison || '').substring(0, 240),
        winRate: it?.winRate != null && Number.isFinite(Number(it.winRate)) ? Number(it.winRate) : null,
        games: Math.max(0, Number(it?.games) || 0),
        // 英雄头像 URL: 只放行 DDragon 的 https 图片, 防止渲染层注入任意外链。
        icon: (function () {
          const u = String(it?.icon || '');
          return /^https:\/\/ddragon\.leagueoflegends\.com\/cdn\/[\w.\/-]+\.(png|jpg|webp)$/i.test(u) ? u.substring(0, 300) : '';
        })()
      })),
    state: String(p.state || '').substring(0, 200),
    stateClass: String(p.stateClass || '').substring(0, 40)
  };
  // 主进程是最终门禁：即使渲染层收到迟到的 champ-select/列表事件，只要已经进入
  // GameStart（加载页）或 InProgress，就拒绝重新显示备战区浮窗。
  // 阶段兜底: payload 自己带 phase 时也认（Poro 中途启动会错过 phase:report）
  // 模式门禁: 只有大乱斗/海斗(aram)才有备战区; 渲染层漏判时也绝不弹到排位/峡谷模式上。
  const payloadPhase = String(p.phase || '');
  const payloadMode = String(p.mode || '').substring(0, 16);
  const want = !!p.visible && payloadMode === 'aram'
    && (lastReportedPhase === 'ChampSelect' || payloadPhase === 'ChampSelect');
  // Only log semantic changes. Ignore the two equivalent hidden payload shapes.
  try {
    const line = '[OVERLAY] want=' + want + ' visible=' + !!p.visible
      + ' reportPhase=' + lastReportedPhase + ' payloadPhase=' + payloadPhase
      + ' mode=' + payloadMode
      + ' items=' + overlayPayload.items.length
      + ' win=' + !!(overlayWindow && !overlayWindow.isDestroyed());
    if (periodicLog.shouldLog('bench-visibility', !p.visible && !want ? 'hidden:' + lastReportedPhase : line)) logErr(line);
  } catch (e) {}
  if (want) {
    const win = createOverlayWindow();
    overlayVisible = true;
    // 每次显示都重新贴一次: 期间客户端可能换过位置或被最大化
    applyOverlayBounds(win, overlayBoundsForShow());
    // showInactive: 只显示不抢焦点。抢焦点会把客户端顶到后台, 玩家会以为卡了。
    if (!win.isVisible()) win.showInactive();
    pushOverlayData();
  } else if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()) {
    overlayVisible = false;
    overlayWindow.hide();
  } else {
    overlayVisible = false;
  }
  return true;
});

// 浮窗点了某个英雄 -> 回传主窗口, 由 benchSwapNow 走完整流程
ipcMain.handle('overlay:swap', async (e, championId) => {
  if (!overlayWindow || overlayWindow.isDestroyed() || e.sender.id !== overlayWindow.webContents.id) return false;
  const id = Number(championId);
  if (!Number.isInteger(id) || id <= 0) return false;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('overlay:swap', id);
  return true;
});

// 浮窗自带的收起按钮：本局隐藏，下一局选人重新允许出现。
ipcMain.handle('overlay:hide', async (e) => {
  if (!overlayWindow || overlayWindow.isDestroyed() || e.sender.id !== overlayWindow.webContents.id) return false;
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.hide();
  overlayVisible = false;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('overlay:hidden');
  return true;
});

// 浮窗状态查询 (含诊断字段), 供渲染层与自动化探针确认浮窗真实状态与位置
ipcMain.handle('overlay:status', async () => ({
  visible: !!(overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible()),
  exists: !!(overlayWindow && !overlayWindow.isDestroyed()),
  // 下面三项只为诊断与自动化验证: 用来确认"浮窗真的贴到了客户端旁边", 而不是靠肉眼看。
  bounds: (overlayWindow && !overlayWindow.isDestroyed()) ? overlayWindow.getBounds() : null,
  clientRect: lastClientRect,
  workArea: lastOverlayWorkArea,
  savedBounds: lastOverlaySaved,
  winRectAvailable: winRect.isAvailable()
}));

// ---------- 选人助手浮窗 (阵容 BP 建议 + 克制关系) ----------
// 与备战区浮窗同构: 无边框置顶、贴客户端外侧、拖拽位置落盘、showInactive 不抢焦点。
// 差别只有两点:
//   · 内容体量大得多 (己方阵容逐位候选 + Pick/Ban + 克制网格), 所以窗口是 372x560;
//   · 可见条件不绑大乱斗备战席 —— 任何有选位环节的选人 (排位/征召) 都该看到它。
// 内容仍由主窗口算完再推过来: 浮窗不碰 LCU, 也不重复实现一遍打分。
let bpOverlayWindow = null;
let bpOverlayPayload = { html: '', cnt: '', sub: '', bpAvailable: true, filters: { region: 'kr', tier: 'all', position: 'auto', version: 'auto' }, version: '' };
let bpOverlayVisible = false;
// 1.6.82: 标题栏 × 只收本局。点 × 后本局内即使候选条件仍成立也不再自动弹回；
// 只有候选条件连续 BP_DISMISS_AWAY_MS 都不成立（真的离开选人）才解除，下一局重新出现。
// 不能用单帧空内容判定：csLive 异步回填会出现单帧 false，会误判成离开选人。
let bpOverlayDismissed = false;
let bpOverlayAwaySince = 0;
const BP_DISMISS_AWAY_MS = 2500;
let bpDismissTimer = null;
function syncDismissTimer() {
  if (!bpOverlayDismissed || !bpOverlayAwaySince) {
    clearTimeout(bpDismissTimer); bpDismissTimer = null; return;
  }
  if (bpDismissTimer) return;
  const since = bpOverlayAwaySince;
  bpDismissTimer = setTimeout(() => {
    bpDismissTimer = null;
    if (!bpOverlayDismissed || bpOverlayAwaySince !== since) return;
    bpOverlayDismissed = false; bpOverlayAwaySince = 0;
  }, Math.max(0, BP_DISMISS_AWAY_MS - (Date.now()-since)));
}
const BP_OVERLAY_BOUNDS_FILE = () => path.join(USER_DATA, 'bp-overlay.json');
const BP_OVERLAY_SIZE = { width: 466, height: 700 };
const BP_HTML_MAX = 60000;         // 推送的 HTML 上限, 防止渲染层失控时把 IPC 撑爆
let bpProgrammaticMove = false;
let lastBpClientRect = null;
// 图钉：是否始终盖在客户端之上。默认钉住（和之前的行为一致），浮窗标题栏可切换。
let bpOverlayPinned = true;

// 1.6.72 筛选条状态。浮窗改完 → 主进程落盘 + 转发主窗口 → bp-advisor 重算 → 推回浮窗。
// version 只记录展示值：OP.GG 的 /counters 不接受历史版本参数（version=14.1 实测 422），
// 所以版本控件显示的是接口 meta.version，不会假装能切版本。
const BP_FILTER_FILE = () => path.join(USER_DATA, 'bp-overlay-filter.json');
const BP_FILTER_POSITIONS = ['auto', 'top', 'jungle', 'mid', 'adc', 'support'];
const BP_FILTER_DEFAULT = { region: 'kr', tier: 'all', position: 'auto', version: 'auto' };
function normalizeBpFilter(f) {
  const o = f || {};
  return {
    region: BP_FILTER_REGIONS.includes(String(o.region || '')) ? String(o.region) : BP_FILTER_DEFAULT.region,
    tier: BP_FILTER_TIERS.includes(String(o.tier || '')) ? String(o.tier) : BP_FILTER_DEFAULT.tier,
    position: BP_FILTER_POSITIONS.includes(String(o.position || '')) ? String(o.position) : BP_FILTER_DEFAULT.position,
    version: 'auto'
  };
}
function loadBpFilter() {
  try {
    const f = JSON.parse(fs.readFileSync(BP_FILTER_FILE(), 'utf8'));
    if (f && typeof f === 'object') return normalizeBpFilter(f);
  } catch (e) {}
  return Object.assign({}, BP_FILTER_DEFAULT);
}
let bpFilter = loadBpFilter();

function loadBpOverlayBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(BP_OVERLAY_BOUNDS_FILE(), 'utf8'));
    if (b && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(b[k]))) return b;
  } catch (e) {}
  return null;
}

function saveBpOverlayBounds() {
  if (!bpOverlayWindow || bpOverlayWindow.isDestroyed()) return;
  try {
    if (!fs.existsSync(USER_DATA)) fs.mkdirSync(USER_DATA, { recursive: true });
    fs.writeFileSync(BP_OVERLAY_BOUNDS_FILE(), JSON.stringify(bpOverlayWindow.getBounds()));
  } catch (e) {}
}

function bpOverlayBoundsForShow() {
  const saved = loadBpOverlayBounds();
  let clientRect = null;
  try { clientRect = winRect.getLeagueClientRect(); } catch (e) { clientRect = null; }
  lastBpClientRect = clientRect;
  let workArea = null;
  try {
    const display = clientRect ? electronScreen.getDisplayMatching(clientRect) : electronScreen.getPrimaryDisplay();
    if (display && display.workArea) workArea = display.workArea;
  } catch (e) {}
  if (!workArea) {
    let wa = { x: 0, y: 0, width: 1280, height: 720 };
    try { wa = electronScreen.getPrimaryDisplay().workArea; } catch (e) {}
    return overlayPosition.defaultOverlayBounds(wa, BP_OVERLAY_SIZE);
  }
  return overlayPosition.computeOverlayBounds({ clientRect, workArea, size: BP_OVERLAY_SIZE, saved });
}

function applyBpOverlayBounds(win, bounds) {
  bpProgrammaticMove = true;
  try { win.setBounds(bounds); } catch (e) {}
  setTimeout(() => { bpProgrammaticMove = false; }, 500);
}

function pushBpOverlayData() {
  if (!bpOverlayWindow || bpOverlayWindow.isDestroyed()) return;
  try { bpOverlayWindow.webContents.send('bp-overlay:data', bpOverlayPayload); } catch (e) {}
}

function createBpOverlayWindow() {
  if (bpOverlayWindow && !bpOverlayWindow.isDestroyed()) return bpOverlayWindow;
  const bounds = bpOverlayBoundsForShow();
  bpOverlayWindow = new BrowserWindow(Object.assign({}, bounds, {
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    alwaysOnTop: bpOverlayPinned,
    title: 'Poro 选人助手',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: !rendererCompatActive,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js'),
      devTools: !app.isPackaged
    }
  }));
  // 跟备战区浮窗同一层级: 只有 screen-saver 才稳盖在客户端之上
  bpOverlayWindow.setAlwaysOnTop(bpOverlayPinned, 'screen-saver');
  try { bpOverlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) {}
  bpOverlayWindow.loadFile(path.join(__dirname, '..', 'renderer', 'bp-overlay.html'));
  bpOverlayWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  bpOverlayWindow.webContents.on('did-finish-load', pushBpOverlayData);
  bpOverlayWindow.webContents.on('did-fail-load', (e, code, desc) => logErr('[BP-OVERLAY LOAD FAILED] ' + code + ' ' + desc));
  bpOverlayWindow.on('moved', () => { if (!bpProgrammaticMove) saveBpOverlayBounds(); });
  trackIdleWindow(bpOverlayWindow);
  bpOverlayWindow.on('closed', () => {
    bpOverlayWindow = null;
    bpOverlayVisible = false;
  });
  return bpOverlayWindow;
}

// 渲染层每次重算完 BP/克制内容后调用。主进程只做形状校验与阶段门禁 ——
// 内容对不对是 bp-advisor 的事, 这里只保证"不该显示的时候一定不显示"。
ipcMain.handle('bp-overlay:update', async (e, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return false;
  const p = payload || {};
  const rawHtml = typeof p.html === 'string' ? p.html : '';
  const rawCnt = typeof p.cnt === 'string' ? p.cnt : '';
  bpOverlayPayload = {
    // 两个页签各一块内容, 任一块超长就整块丢弃 —— 宁可空着一页, 也不把超大字符串塞进 IPC
    html: rawHtml.length > BP_HTML_MAX ? '' : rawHtml,
    cnt: rawCnt.length > BP_HTML_MAX ? '' : rawCnt,
    sub: String(p.sub || '').substring(0, 160),
    // 1.6.76: 无分路模式（训练/盲选）没有 BP，浮窗据此藏起"选人助手"页签
    bpAvailable: p.bpAvailable !== false,
    // 1.6.72: 筛选状态跟内容一起走, 浮窗重建/切页后能恢复下拉与版本显示
    filters: normalizeBpFilter(p.filters || bpFilter),
    version: String(p.version || '').substring(0, 20)
  };
  const payloadPhase = String(p.phase || '');
  // 1.6.75: 训练/自定义选人的 gameflow phase 停在 Lobby/Matchmaking/ReadyCheck，
  // 从不到 ChampSelect。渲染层用"这一帧来自实时选人事件 + session 确实在选人"作等价信号；
  // 1.5s tick 拿缓存会话重算时 csLive=false，不会让大厅里的旧会话把浮窗叫醒。
  const csLive = p.csLive === true;
  const hasContent = !!(bpOverlayPayload.html || bpOverlayPayload.cnt);
  const candidate = !!p.visible && hasContent
    && (lastReportedPhase === 'ChampSelect' || payloadPhase === 'ChampSelect' || csLive);
  // 1.6.82: 「× 只收本局」—— 用户主动收起后, 本局内后续每帧都压住, 不再弹回。
  // 候选条件连续 2.5s 不成立 = 真的离开了选人(进游戏/结算/大厅), 此时解除,
  // 下一局再进选人就能正常出现。单帧抖动(csLive 异步回填的那一帧)不会清零计时。
  const now = Date.now();
  if (candidate) bpOverlayAwaySince = 0;
  else if (!bpOverlayAwaySince) bpOverlayAwaySince = now;
  if (bpOverlayAwaySince && now - bpOverlayAwaySince >= BP_DISMISS_AWAY_MS) {
    if (bpOverlayDismissed) logErr('[BP-OVERLAY] 本局收起已解除，下一局可再弹');
    bpOverlayDismissed = false;
    bpOverlayAwaySince = 0;
  }
  syncDismissTimer();
  const want = candidate && !bpOverlayDismissed;
  try {
    const line = '[BP-OVERLAY] want=' + want + ' visible=' + !!p.visible
      + ' reportPhase=' + lastReportedPhase + ' payloadPhase=' + payloadPhase
      + ' inCs=' + (p.inCs === true) + ' csLive=' + csLive
      + ' dismissed=' + bpOverlayDismissed
      + ' html=' + bpOverlayPayload.html.length + ' cnt=' + bpOverlayPayload.cnt.length
      + ' win=' + !!(bpOverlayWindow && !bpOverlayWindow.isDestroyed());
    if (periodicLog.shouldLog('bp-visibility', !p.visible && !want ? 'hidden:' + lastReportedPhase : line)) logErr(line);
  } catch (e2) {}
  if (want) {
    const win = createBpOverlayWindow();
    bpOverlayVisible = true;
    applyBpOverlayBounds(win, bpOverlayBoundsForShow());
    if (!win.isVisible()) win.showInactive();
    pushBpOverlayData();
  } else if (bpOverlayWindow && !bpOverlayWindow.isDestroyed() && bpOverlayWindow.isVisible()) {
    bpOverlayVisible = false;
    bpOverlayWindow.hide();
  } else {
    bpOverlayVisible = false;
  }
  return true;
});

ipcMain.handle('bp-overlay:hide', async (e) => {
  if (!bpOverlayWindow || bpOverlayWindow.isDestroyed() || e.sender.id !== bpOverlayWindow.webContents.id) return false;
  // 1.6.82: 记住"本局已收起", 否则下一次 update 推 want=true 会立刻把窗口 show 回来。
  bpOverlayDismissed = true;
  bpOverlayAwaySince = 0;
  syncDismissTimer();
  bpOverlayWindow.hide();
  bpOverlayVisible = false;
  try { logErr('[BP-OVERLAY] 用户收起本局浮窗 (dismissed=true)'); } catch (e2) {}
  return true;
});

// 1.6.82: 工具箱开关重新打开时主动召回 —— 立刻清掉"本局已收起", 不必等 2.5s 冷却。
ipcMain.handle('bp-overlay:reopen', async (e) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return false;
  bpOverlayDismissed = false;
  bpOverlayAwaySince = 0;
  syncDismissTimer();
  return true;
});

ipcMain.handle('bp-overlay:pin', async (e, pinned) => {
  if (!bpOverlayWindow || bpOverlayWindow.isDestroyed() || e.sender.id !== bpOverlayWindow.webContents.id) return false;
  bpOverlayPinned = !!pinned;
  try {
    // 层级跟创建时保持一致：只有 screen-saver 才稳盖在客户端之上
    bpOverlayWindow.setAlwaysOnTop(bpOverlayPinned, 'screen-saver');
  } catch (err) {}
  return bpOverlayPinned;
});

// 1.6.72: 浮窗改筛选 → 落盘 → 主窗口重算。主进程只做白名单校验与转发，
// 真正的取数/打分仍在 bp-advisor 一处，浮窗不自己算。
ipcMain.handle('bp-overlay:filter', async (e, f) => {
  bpFilter = normalizeBpFilter(f);
  try {
    if (!fs.existsSync(USER_DATA)) fs.mkdirSync(USER_DATA, { recursive: true });
    fs.writeFileSync(BP_FILTER_FILE(), JSON.stringify(bpFilter));
  } catch (err) {}
  bpOverlayPayload.filters = Object.assign({}, bpFilter);
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    try { mainWindow.webContents.send('bp-overlay:filter-changed', bpFilter); } catch (err) {}
  }
  return bpFilter;
});

ipcMain.handle('bp-overlay:status', async () => ({
  visible: !!(bpOverlayWindow && !bpOverlayWindow.isDestroyed() && bpOverlayWindow.isVisible()),
  exists: !!(bpOverlayWindow && !bpOverlayWindow.isDestroyed()),
  pinned: bpOverlayPinned,
  dismissed: bpOverlayDismissed,
  bounds: (bpOverlayWindow && !bpOverlayWindow.isDestroyed()) ? bpOverlayWindow.getBounds() : null,
  clientRect: lastBpClientRect,
  htmlLength: bpOverlayPayload.html.length,
  cntLength: bpOverlayPayload.cnt.length,
  bpAvailable: bpOverlayPayload.bpAvailable,
  filter: Object.assign({}, bpFilter),
  version: bpOverlayPayload.version,
  winRectAvailable: winRect.isAvailable()
}));

// ---------- 对局内强化识别与推荐浮层 ----------
// 与选人浮窗分开：前者贴 RCLIENT 并可点击，强化浮层贴 RiotWindowClass、完全穿透鼠标。
let augmentOverlayWindow = null;
let augmentOverlayPayload = { champion: '', items: [], state: '' };
const AUGMENT_OVERLAY_SIZE = { width: 410, height: 262 };
// 贴卡上方横条: 三张卡一行的精简评分条, 宽度由卡位几何算出, 高度按屏高比例。
const AUGMENT_CARDS_STRIP = { heightRatio: 0.055, minHeight: 42, maxHeight: 76, gapRatio: 0.012, sidePadRatio: 0.015 };
const AUGMENT_ANCHORS = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'above-cards'];
let lastAugmentOverlayScale = 1;
const AUGMENT_LAYOUT_FILE = () => path.join(USER_DATA, 'augment-overlay-layout.json');
function readAugmentOverlayLayout() {
  try {
    const raw = JSON.parse(fs.readFileSync(AUGMENT_LAYOUT_FILE(), 'utf8'));
    return {
      anchor: AUGMENT_ANCHORS.includes(raw?.anchor) ? raw.anchor : 'above-cards',
      scale: [0.85, 1, 1.15].includes(Number(raw?.scale)) ? Number(raw.scale) : 1
    };
  } catch (e) { return { anchor: 'above-cards', scale: 1 }; }
}

// 贴卡上方: 用与 OCR 完全相同的卡位几何 (offerCenters) 定位三张卡,
// 横条覆盖三卡宽度, 放在卡片图标上沿之上。slot 0/1/2 与识别结果一一对应。
function augmentCardsStripMetrics(game, area, layout) {
  const centers = augmentVision.offerCenters(game.width, game.height);
  const cardW = Math.max(180, Math.round(game.height * 0.245));
  const sidePad = Math.max(8, Math.round(game.height * AUGMENT_CARDS_STRIP.sidePadRatio));
  const left = Math.max(0, Math.min(centers[0] - cardW / 2, game.width - cardW));
  const rightEdge = Math.min(game.width, Math.max(centers[2] + cardW / 2, left + cardW));
  const width = Math.max(cardW, Math.round(rightEdge - left + sidePad * 2));
  const height = Math.max(AUGMENT_CARDS_STRIP.minHeight, Math.min(AUGMENT_CARDS_STRIP.maxHeight,
    Math.round(game.height * AUGMENT_CARDS_STRIP.heightRatio * layout.scale)));
  const gap = Math.max(6, Math.round(game.height * AUGMENT_CARDS_STRIP.gapRatio));
  const iconTop = Math.round(game.height * 0.205);          // 卡片图标上沿 (见 augment-vision.offerIconRects)
  let x = game.x + left - sidePad;
  let y = game.y + iconTop - height - gap;
  const bounds = {
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width: Math.min(width, area.width),
    height
  };
  return { scale: layout.scale, bounds, centers, cardW, left, sidePad };
}

function augmentOverlayMetrics() {
  let game = null;
  try { game = winRect.getLeagueGameRect(); } catch (e) {}
  let display = null;
  try { display = game ? electronScreen.getDisplayMatching(game) : electronScreen.getPrimaryDisplay(); } catch (e) {}
  const area = display?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
  const layout = readAugmentOverlayLayout();
  // 贴卡模式必须有游戏窗口矩形; 拿不到时回退到四角竖版, 避免把横条摆到屏幕角落。
  if (layout.anchor === 'above-cards' && game && game.width > 200 && game.height > 200) {
    return augmentCardsStripMetrics(game, area, layout);
  }
  // 以 1440p 为视觉基准，同时考虑系统 DPI。限制范围避免小屏不可读或大屏遮挡过多。
  const heightScale = game?.height ? game.height / 1440 : area.height / 1080;
  const dpiScale = Math.max(1, Number(display?.scaleFactor) || 1);
  const scale = Math.max(0.70, Math.min(1.30, heightScale * Math.min(1.12, Math.sqrt(dpiScale)) * layout.scale));
  const width = Math.round(AUGMENT_OVERLAY_SIZE.width * scale);
  const height = Math.round(AUGMENT_OVERLAY_SIZE.height * scale);
  const padX = 18;
  const padY = game ? Math.max(54, Math.round(game.height * 0.065)) : 60;
  const right = layout.anchor.endsWith('right');
  const bottom = layout.anchor.startsWith('bottom');
  const x = game ? (right ? game.x + game.width - width - padX : game.x + padX) : (right ? area.x + area.width - width - padX : area.x + padX);
  const y = game ? (bottom ? game.y + game.height - height - padY : game.y + padY) : (bottom ? area.y + area.height - height - padY : area.y + padY);
  return { scale, bounds: {
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width,
    height
  }};
}

function augmentOverlayBounds() { return augmentOverlayMetrics().bounds; }

ipcMain.handle('augment-overlay:layout:get', async () => readAugmentOverlayLayout());
ipcMain.handle('augment-overlay:layout:set', async (e, input) => {
  try {
    const layout = {
      anchor: AUGMENT_ANCHORS.includes(input?.anchor) ? input.anchor : 'above-cards',
      scale: [0.85, 1, 1.15].includes(Number(input?.scale)) ? Number(input.scale) : 1
    };
    fs.mkdirSync(USER_DATA, { recursive: true });
    fs.writeFileSync(AUGMENT_LAYOUT_FILE(), JSON.stringify(layout, null, 2), 'utf8');
    if (augmentOverlayWindow && !augmentOverlayWindow.isDestroyed()) showAugmentOverlayWindow(augmentOverlayWindow, 'layout-change');
    return { ok: true, layout };
  } catch (error) { return { __error: error.message }; }
});

function pushAugmentOverlayData() {
  if (!augmentOverlayWindow || augmentOverlayWindow.isDestroyed()) return;
  // 贴卡模式用横条按 slot 对齐三张卡; 四角模式保持原竖版列表。渲染层据此切换样式。
  const mode = readAugmentOverlayLayout().anchor === 'above-cards' ? 'cards' : 'corner';
  // 贴卡模式把单卡实际宽度带给渲染层, 让评分胶囊宽度与下方卡片保持一致 (不再写死 132px)。
  let cardW = 0;
  if (mode === 'cards') {
    try { cardW = Math.max(1, Math.round(augmentOverlayMetrics().cardW || 0)); } catch (e) {}
  }
  try { augmentOverlayWindow.webContents.send('augment-overlay:data', Object.assign({}, augmentOverlayPayload, { mode, cardW })); } catch (e) {}
}

function showAugmentOverlayWindow(win, reason) {
  if (!win || win.isDestroyed()) return false;
  try {
    const metrics = augmentOverlayMetrics();
    const cardsMode = readAugmentOverlayLayout().anchor === 'above-cards';
    lastAugmentOverlayScale = metrics.scale;
    win.setBounds(metrics.bounds);
    // 贴卡横条的尺寸已含 scale 且被 clamp, 再叠 zoom 会撑爆条高; 四角模式沿用原缩放。
    try { win.webContents.setZoomFactor(cardsMode ? 1 : metrics.scale); } catch (e) {}
    win.setOpacity(1);
    win.setAlwaysOnTop(true, 'screen-saver', 1);
    win.setIgnoreMouseEvents(true, { forward: false });
    // 全屏/无边框游戏切换后，showInactive 偶尔只更新 Electron 内部状态而 HWND
    // 仍是隐藏的。窗口本身不可聚焦，因此直接 show 不会抢走游戏键盘焦点。
    win.show();
    try { win.moveTop(); } catch (e) {}
    pushAugmentOverlayData();
    logErr('[AUGMENT OVERLAY] show reason=' + reason + ' visible=' + win.isVisible() + ' bounds=' + JSON.stringify(win.getBounds()));
    return win.isVisible();
  } catch (error) {
    logErr('[AUGMENT OVERLAY] show failed: ' + error.message);
    return false;
  }
}

function createAugmentOverlayWindow() {
  if (augmentOverlayWindow && !augmentOverlayWindow.isDestroyed()) return augmentOverlayWindow;
  augmentOverlayWindow = new BrowserWindow(Object.assign(augmentOverlayBounds(), {
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    focusable: false,
    alwaysOnTop: true,
    title: 'Poro 海斗强化推荐',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: !rendererCompatActive,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js'),
      devTools: !app.isPackaged
    }
  }));
  augmentOverlayWindow.setAlwaysOnTop(true, 'screen-saver');
  augmentOverlayWindow.setIgnoreMouseEvents(true, { forward: false });
  try { augmentOverlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) {}
  augmentOverlayWindow.loadFile(path.join(__dirname, '..', 'renderer', 'augment-overlay.html'));
  augmentOverlayWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  augmentOverlayWindow.webContents.on('did-finish-load', () => {
    pushAugmentOverlayData();
    if (augmentOverlayPayload.items.length) showAugmentOverlayWindow(augmentOverlayWindow, 'did-finish-load');
  });
  augmentOverlayWindow.once('ready-to-show', () => {
    if (augmentOverlayPayload.items.length) showAugmentOverlayWindow(augmentOverlayWindow, 'ready-to-show');
  });
  augmentOverlayWindow.webContents.on('did-fail-load', (e, code, desc) => logErr('[AUGMENT OVERLAY LOAD FAILED] ' + code + ' ' + desc));
  trackIdleWindow(augmentOverlayWindow);
  augmentOverlayWindow.on('closed', () => { augmentOverlayWindow = null; });
  return augmentOverlayWindow;
}

function normalizeOcrText(value) {
  return augmentOcrMatch.normalizeOcrText(value);
}

// ---------- 外服聊天翻译 (主窗口发送框与游戏内浮窗共用) ----------
const TRANSLATE_CACHE_MAX = 300;
const translateCache = new Map();   // `${target}\u0000${text}` -> 译文 (命中即刷新 LRU 位置)
function translateCacheGet(key) {
  const hit = translateCache.get(key);
  if (hit !== undefined) { translateCache.delete(key); translateCache.set(key, hit); }
  return hit;
}
function translateCacheSet(key, value) {
  if (translateCache.size >= TRANSLATE_CACHE_MAX) translateCache.delete(translateCache.keys().next().value);
  translateCache.set(key, value);
}

const TRANSLATE_LANG_NAMES = {
  'zh-CN': '简体中文', 'en': '英语', 'ja': '日语', 'ko': '韩语',
  'es': '西班牙语', 'pt': '葡萄牙语', 'ru': '俄语', 'vi': '越南语', 'th': '泰语'
};

// 优先 AI 接口: 游戏黑话/缩写 (ss, jgl diff, off cooldown) 的处理比机翻好得多
// AI 翻译失败时留痕 (限频 60 秒): 之前是静默返回 null, 于是"AI 挂了 → 悄悄退到机翻"
// 这件事在日志里完全看不出来, 用户只感觉到"翻译质量时好时坏"。
let _aiTransLogAt = 0;
function aiTransFail(reason) {
  const now = Date.now();
  if (now - _aiTransLogAt < 60000) return null;
  _aiTransLogAt = now;
  try { logErr('[TRANSLATE] AI 未使用, 退回机翻: ' + reason); } catch (e) {}
  return null;
}

// 术语表的**方向必须跟着翻译方向走**。1.5.68 之前这里永远是"上路差距=top gap"
// 这种中文→英文的写法, 而实际任务是英→中; flash 模型会照着这张表把英文原样吐回来
// (用户实测 "the top very strong" 的译文就是 "top gap"), 用户看到的就是"还是英文"。
function glossaryHint(target) {
  if (target === 'zh-CN') {
    return '固定术语 (英文→中文): top gap=上路差距, mid gap=中路差距, jungle gap=打野差距, '
      + 'bot gap=下路差距, support gap=辅助差距; baron=大龙, dragon=小龙, herald=峡谷先锋, '
      + 'flash=闪现, ult=大招, tp=传送, teamfight=打团, ward=做视野, CS=补刀, dive=越塔。';
  }
  return '固定术语 (中文→外文): 上路差距=top gap, 中路差距=mid gap, 打野差距=jungle gap, '
    + '下路差距=bot gap, 辅助差距=support gap; 大龙=baron, 小龙=dragon, 峡谷先锋=herald, '
    + '闪现=flash, 大招=ult, 传送=tp, 打团=teamfight, 做视野=ward, 补刀=CS, 越塔=dive。'
    + '表示"某路差距"一律用 gap, 不要用 diff 或 disparity。';
}

// AI 的延迟预算 (自适应): 聊天是实时场景, 模型慢 3 秒就意味着浮窗慢 3 秒。
// 机翻实测 200~300ms, 所以"慢的 AI"不如机翻 —— 连续慢了就临时让位给机翻,
// 2 分钟后再试一次, 模型恢复就自动切回来。不做这一步就只能靠用户抱怨才知道。
const aiBudget = { avgMs: 0, samples: 0, offUntil: 0, offLogged: 0 };
const AI_SLOW_MS = 1500;      // 聊天要的是"秒回", 超过这个数 AI 就不如机翻 (实测机翻 200~300ms)
const AI_OFF_MS = 300000;     // 暂停 5 分钟再试
function aiBudgetOk() { return Date.now() >= aiBudget.offUntil; }
function aiBudgetRecord(ms) {
  if (!(ms > 0)) return;
  aiBudget.samples++;
  aiBudget.avgMs = aiBudget.samples === 1 ? ms : aiBudget.avgMs * 0.7 + ms * 0.3;
  // 超时 (>5s) 一次就够 —— 那已经不是"抖动", 是这条路走不通
  if (aiBudget.avgMs > AI_SLOW_MS && (aiBudget.samples >= 2 || ms > 5000)) {
    aiBudget.offUntil = Date.now() + AI_OFF_MS;
    if (Date.now() - aiBudget.offLogged > 300000) {
      aiBudget.offLogged = Date.now();
      try {
        logErr('[TRANSLATE] AI 平均 ' + Math.round(aiBudget.avgMs) + 'ms, 太慢, 暂停 5 分钟改用机翻');
      } catch (e) {}
    }
    aiBudget.samples = 0; aiBudget.avgMs = 0;
  }
}

async function aiTranslateBatch(texts, target) {
  let cfg;
  try { cfg = readAiConfig(); } catch (e) { return aiTransFail('读取配置失败 ' + (e?.message || e)); }
  if (!cfg.apiKey || !cfg.baseUrl) return null;   // 没配就是没配, 不算失败
  if (!aiBudgetOk()) return null;
  const langName = TRANSLATE_LANG_NAMES[target] || '简体中文';
  const prompt = 'You are an in-game chat translator for League of Legends. '
    + '输入是队友在游戏里发的外语聊天, 每一行输出**必须**是' + langName + ', 不得保留原文。'
    + '保留游戏黑话/术语的习惯译法, 不要解释。'
    + glossaryHint(target)
    + '译文要短, 像真人打字, 不要加句号以外的标点。'
    + '输出一个 JSON 字符串数组, 与输入行一一对应, 不要输出任何其他内容。'
    + '数组元素里不要带序号 (输入里的 "1. " 只是行号, 不要抄进译文)。\n输入:\n'
    + texts.map((t, i) => (i + 1) + '. ' + t).join('\n');
  let targetUrl;
  try { targetUrl = resolveChatUrl(cfg.baseUrl); } catch (e) { return aiTransFail('接口地址无效 ' + (e?.message || e)); }
  const body = JSON.stringify({ model: cfg.model || 'glm-4-flash', messages: [{ role: 'user', content: prompt }], temperature: 0.1 });
  // 6 秒: 聊天是实时场景, 30 秒超时意味着模型一卡, 浮窗就静默 30 秒没反应
  // (用户报障"悬浮窗的消息要很久才出来")。超时后退回机翻只要 200~300ms。
  const tAi = Date.now();
  const resp = await httpsPost(targetUrl.hostname, targetUrl.port, targetUrl.path, { 'Authorization': 'Bearer ' + cfg.apiKey }, body, 6000);
  // 1.5.71: **失败也要记账**。之前只在成功时记录, 于是"每次都先白等 6 秒超时、
  // 再退回机翻"这种情况永远不会被闸门发现 —— 05:34 局日志实证: 单条消息
  // 用时 6263ms 源=机翻, 那 6 秒全花在注定超时的 AI 请求上。
  aiBudgetRecord(Date.now() - tAi);
  if (resp.error) return aiTransFail('请求失败 ' + resp.error);
  const content = String(resp.choices?.[0]?.message?.content || '');
  if (!content) return aiTransFail('返回为空 status=' + (resp.__httpStatus || '?'));
  const match = content.match(/\[[\s\S]*\]/);
  if (!match) return aiTransFail('返回里没有 JSON 数组: ' + content.slice(0, 80));
  let parsed;
  try { parsed = JSON.parse(match[0]); } catch (e) { return aiTransFail('JSON 解析失败: ' + (e?.message || e)); }
  // 条数对不上说明模型漏了/多翻了行, 强行按序对齐会错位 —— 宁可退回机翻
  if (!Array.isArray(parsed) || parsed.length !== texts.length) {
    return aiTransFail('条数不符 ' + (Array.isArray(parsed) ? parsed.length : 'not-array') + '/' + texts.length);
  }
  return parsed.map(x => String(x || '').trim());
}

// 兜底: Google 免费机翻端点 (无需 Key)。失败返回 null, 由调用方回退原文。
function googleTranslateOne(text, target) {  return new Promise(resolve => {
    try {
      const u = new URL('https://translate.googleapis.com/translate_a/single');
      u.searchParams.set('client', 'gtx');
      u.searchParams.set('sl', 'auto');
      u.searchParams.set('tl', target);
      u.searchParams.set('dt', 't');
      u.searchParams.set('q', text);
      const req = https.get(u, { headers: { 'User-Agent': 'Poro/1.5' } }, res => {
        if (res.statusCode !== 200) { res.resume(); return resolve(null); }
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const segs = Array.isArray(data?.[0]) ? data[0].map(seg => seg?.[0] || '').join('') : '';
            resolve(segs || null);
          } catch (e) { resolve(null); }
        });
      });
      req.on('error', () => resolve(null));
      req.setTimeout(6000, () => { req.destroy(); resolve(null); });
    } catch (e) { resolve(null); }
  });
}

// 腾讯交互翻译 (transmart): 国内可直连, 无需 Key, 实测 300ms 级。
// 这是国内用户的主力源 —— Google 端点在国内直连会 ECONNRESET (实测 2026-11-04)。
const TRANSMART_LANG = { 'zh-CN': 'zh' };
function transmartBatch(texts, target) {
  return new Promise(resolve => {
    let payload;
    try {
      payload = Buffer.from(JSON.stringify({
        header: { fn: 'auto_translation', client_key: 'browser-chrome-124.0.0-Windows 10-1730000000000-poro' },
        type: 'plain',
        model_category: 'normal',
        source: { lang: 'auto', text_list: texts },
        target: { lang: TRANSMART_LANG[target] || target }
      }), 'utf8');
    } catch (e) { return resolve(null); }
    let settled = false;
    const done = v => { if (!settled) { settled = true; resolve(v); } };
    const req = https.request({
      hostname: 'transmart.qq.com',
      path: '/api/imt',
      method: 'POST',
      timeout: 6000,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Poro/1.5'
      }
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) return done(null);
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const arr = data && Array.isArray(data.auto_translation) ? data.auto_translation : null;
          if (!arr || arr.length !== texts.length) return done(null);
          // 全是空串 = 语种不支持, 当失败处理
          if (!arr.some(x => String(x || '').trim())) return done(null);
          done(arr.map(x => String(x || '')));
        } catch (e) { done(null); }
      });
      res.on('error', () => done(null));
    });
    req.on('error', () => done(null));
    req.on('timeout', () => { req.destroy(); done(null); });
    req.write(payload);
    req.end();
  });
}

// MyMemory: 最后的兜底, 匿名有配额限制, 单条 GET
function mymemoryOne(text, target) {
  return new Promise(resolve => {
    try {
      const src = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en';
      const dst = target === 'zh-CN' ? 'zh-CN' : target;
      if (src === dst) return resolve(text);
      const u = new URL('https://api.mymemory.translated.net/get');
      u.searchParams.set('q', String(text).substring(0, 400));
      u.searchParams.set('langpair', src + '|' + dst);
      const req = https.get(u, { headers: { 'User-Agent': 'Poro/1.5' } }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve(null);
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const out = String(data?.responseData?.translatedText || '').trim();
            resolve(out || null);
          } catch (e) { resolve(null); }
        });
        res.on('error', () => resolve(null));
      });
      req.on('error', () => resolve(null));
      req.setTimeout(6000, () => { req.destroy(); resolve(null); });
    } catch (e) { resolve(null); }
  });
}

// 免费机翻多源链: 记住上次成功的源, 避免每次都先等一遍超时
let translateSourcePref = '';
function translateDelay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function translateWithTimeout(promise, ms) {
  return Promise.race([
    promise.catch(() => null),
    translateDelay(ms).then(() => null)
  ]);
}

async function freeTranslateSource(src, texts, target, timeoutMs) {
  let job;
  if (src === 'transmart') {
    job = transmartBatch(texts, target);
  } else if (src === 'google') {
    job = Promise.all(texts.map(t => googleTranslateOne(t, target)))
      .then(rows => rows.every(x => !x) ? null : rows.map((x, i) => x || texts[i]));
  } else {
    job = Promise.all(texts.map(t => mymemoryOne(t, target)))
      .then(rows => rows.every(x => !x) ? null : rows.map((x, i) => x || texts[i]));
  }
  const out = await translateWithTimeout(job, timeoutMs);
  if (!out || out.length !== texts.length) return null;
  if (translateSourcePref !== src) {
    translateSourcePref = src;
    try { logErr('[TRANSLATE] 机翻源=' + src); } catch (e) {}
  }
  return out;
}

function firstTranslateResult(jobs) {
  return new Promise(resolve => {
    let left = jobs.length;
    if (!left) return resolve(null);
    let done = false;
    jobs.forEach(job => Promise.resolve(job).then(value => {
      if (done) return;
      if (value) { done = true; resolve(value); return; }
      left--;
      if (!left) resolve(null);
    }).catch(() => {
      left--;
      if (!done && !left) resolve(null);
    }));
  });
}

async function freeTranslateBatch(texts, target, opts) {
  const order = [];
  if (translateSourcePref) order.push(translateSourcePref);
  for (const s of ['transmart', 'google', 'mymemory']) if (!order.includes(s)) order.push(s);
  if (opts && opts.fast) {
    // 实时聊天先给上次成功源 450ms 独占窗口；没有及时返回就并行启动两个备用源，
    // 谁先给出完整结果就用谁。总等待上限 3.2s，不再串行累加到十几秒。
    const primary = freeTranslateSource(order[0], texts, target, 3000);
    const fallbacks = translateDelay(450).then(() => firstTranslateResult(
      order.slice(1).map(src => freeTranslateSource(src, texts, target, 2500))
    ));
    return translateWithTimeout(firstTranslateResult([primary, fallbacks]), 3200);
  }
  for (const src of order) {
    const out = await freeTranslateSource(src, texts, target, 6000);
    if (out) return out;
  }
  return null;
}

// ========== 对局提示语音合成 ==========
// 实现放在 main/tts.js (纯模块, 可在 node 里单测);
// 这里只做 IPC 绑定 + 失败计数, 超过阈值就让渲染层整体退回本机音色。
const ttsService = require('./tts');
let ttsFailStreak = 0;

// 音色表给渲染层用: 只在主进程维护一份, 免得设置里列出服务端根本不认的音色
ipcMain.handle('tts:voices', () => ttsService.voiceList());

ipcMain.handle('tts:synthesize', async (e, text, opts) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) {
    return { ok: false, error: '无效来源' };
  }
  // 用户刚换过音色时清掉神经通道的失败冷却, 否则要干等 90 秒才听到新声音
  if (opts && typeof opts === 'object' && opts.reset) ttsService.resetCooldown();
  const res = await ttsService.synthesize(text, opts);
  if (!res.ok) {
    ttsFailStreak++;
    return { ok: false, error: res.error, streak: ttsFailStreak };
  }
  ttsFailStreak = 0;
  return res;
});

// 翻译核心: 主窗口与游戏内悬浮输入共用同一条链 (术语表 → 缓存 → AI → 免费源 → 纠正)
// AI 接口的 prompt 是"1. xxx"这种带序号的输入格式, 模型偶尔把序号一起吐进译文里
// (用户实测 "good job" → "1. 好", 浮窗上就是一条莫名其妙的 "1. 好")。
// 原文本身没有序号时, 把译文开头的序号剥掉; 原文带序号就原样保留。
function stripListNumber(src, out) {
  if (!out) return out;
  if (/^\s*\d/.test(String(src || ''))) return out;
  return String(out).replace(/^\s*\d{1,2}\s*[.、)．]\s*/, '');
}

// AI 输出的语种校验: 目标是中文时必须真的有中文。
// 1.5.68 实测 "the top very strong" 被 flash 模型译成 "top gap" —— 原文原样吐回来,
// 浮窗上就是"还是英文"。这种结果比机翻还差, 必须识别出来退回机翻。
// 逐条判断 (不整批否决): 一批里夹一条 "GG" 不至于把其余 7 条好译文一起扔掉。
function aiItemOk(one, lang) {
  const s = String(one || '').trim();
  if (!s) return false;
  return lang === 'zh-CN' ? /[\u4e00-\u9fff]/.test(s) : !/[\u4e00-\u9fff]/.test(s);
}

async function translateBatchCore(texts, target, opts) {
  const fast = !!(opts && opts.fast);
  const list = (Array.isArray(texts) ? texts : [])
    .map(t => String(t || '').trim().substring(0, 300))
    .filter(Boolean)
    .slice(0, 10);
  if (!list.length) return [];
  const lang = TRANSLATE_LANG_NAMES[target] ? target : 'zh-CN';
  const out = new Array(list.length);
  const pendingIdx = [];
  list.forEach((text, i) => {
    // 先查 LoL 术语表: 短句占聊天绝大多数, 命中就不调接口 (也不受机翻质量影响)
    const local = glossary.isInbound(lang) ? glossary.phraseIn(text) : glossary.phraseOut(text);
    if (local) { out[i] = local; return; }
    const hit = translateCacheGet(lang + '\u0000' + text);
    if (hit !== undefined) out[i] = hit;
    else pendingIdx.push(i);
  });
  if (pendingIdx.length) {
    const pending = pendingIdx.map(i => list[i]);
    let results = null;
    let src = 'ai';
    const t0 = Date.now();
    // 1.5.75: **实时通道直接跳过 AI**。游戏内聊天是"说完就要看到"的场景, 而
    // agnes 实测 2.7~6.3 秒 (14:23 局日志: AI 失败后机翻才跑, 端到端 6.8 秒;
    // 用户报障"翻译过了 20s 才出来")。AI 在这里不是"更好", 是"更慢", 而且
    // 它的预算闸门只在**事后**才学乖 —— 每 5 分钟放出来一次就又白等 6 秒。
    // 发送方向 (中→英) 和主窗口手动翻译仍然用 AI。
    if (!fast) {
      try { results = await aiTranslateBatch(pending, lang); } catch (e) { results = null; }
    }
    if (results) {
      // 逐条挑出"语种不对"的 (模型把英文原样吐回来), 只把这几条重翻一次
      const bad = [];
      results.forEach((r, i) => { if (!aiItemOk(r, lang)) bad.push(i); });
      if (bad.length) {
        try {
          logErr('[TRANSLATE] AI 有 ' + bad.length + '/' + results.length + ' 条语种不对, 单条退回机翻: '
            + JSON.stringify(bad.map(i => String(results[i] || '').slice(0, 24))));
        } catch (e) {}
        const fix = await freeTranslateBatch(bad.map(i => pending[i]), lang);
        if (fix) bad.forEach((bi, k) => { if (fix[k]) results[bi] = fix[k]; });
      }
    }
    if (!results) { results = await freeTranslateBatch(pending, lang, { fast }); src = '机翻'; }
    if (!results) { results = pending.slice(); src = '原文'; }   // 全挂: 原样返回, 调用方据此判断失败
    // 聊天是实时场景, "到底慢在哪一段"必须有据可查 (之前完全看不出来)
    if (Date.now() - t0 > 800) {
      try { logErr('[TRANSLATE] 用时 ' + (Date.now() - t0) + 'ms 源=' + src + ' 条=' + pending.length + ' 目标=' + lang); } catch (e) {}
    }
    pendingIdx.forEach((idx, i) => {
      const raw = results[i] && results[i] !== pending[i] ? results[i] : pending[i];
      // 机翻产出的固定错译 (road gap / 顶部间隙 / 拉古诺 …) 在这里纠正
      const value = raw === pending[i] ? raw : stripListNumber(pending[i], glossary.polish(raw, lang));
      out[idx] = value;
      translateCacheSet(lang + '\u0000' + pending[i], value);
    });
  }
  return out;
}

ipcMain.handle('translate:text', async (e, texts, target, opts) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return { __error: '无效来源' };
  return translateBatchCore(texts, target, opts);
});

// ---------- 外服聊天翻译浮窗 (点击穿透, 贴游戏窗口聊天区上方) ----------
let gameTranslateWindow = null;
const GAME_TRANSLATE_SIZE = { width: 370, height: 300 };

// 悬浮窗位置记忆: 用户在打字模式拖动后保存「相对游戏窗口左上角的偏移」, 存独立文件。
// 不进 poro-config.json —— persist.js 每次保存都整文件覆写, 主进程写的键会被冲掉。
let gtOverlayPos = null;
// 1.5.56: 连续多少帧 OCR 读到空 (全黑/读不出字)。空结果必须能留痕, 否则
// "OCR 在跑但什么都没读到"和"OCR 根本没跑"在日志里长得一模一样。
let _gtOcrEmptyStreak = 0;
try {
  gtOverlayPos = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'gt-overlay-pos.json'), 'utf8'));
  if (!gtOverlayPos || !Number.isFinite(gtOverlayPos.dx) || !Number.isFinite(gtOverlayPos.dy)) gtOverlayPos = null;
} catch (e) { gtOverlayPos = null; }
function saveGtOverlayPos(pos) {
  gtOverlayPos = pos;
  try { fs.writeFileSync(path.join(app.getPath('userData'), 'gt-overlay-pos.json'), JSON.stringify(pos)); } catch (e) {}
}

function gameTranslateMetrics() {
  let game = null;
  try { game = winRect.getLeagueGameRect(); } catch (e) {}
  let display = null;
  try { display = game ? electronScreen.getDisplayMatching(game) : electronScreen.getPrimaryDisplay(); } catch (e) {}
  const area = display?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
  const heightScale = game?.height ? game.height / 1440 : area.height / 1080;
  const dpiScale = Math.max(1, Number(display?.scaleFactor) || 1);
  const scale = Math.max(0.70, Math.min(1.30, heightScale * Math.min(1.12, Math.sqrt(dpiScale))));
  const width = Math.round(GAME_TRANSLATE_SIZE.width * scale);
  const height = Math.round(GAME_TRANSLATE_SIZE.height * scale);
  const padX = 16;
  // 聊天框在游戏窗口左下角 (约占底部四分之一): 浮窗贴在它上方, 避开聊天与技能区
  const bottomPad = Math.round((game ? game.height : area.height) * 0.27);
  let x = game ? game.x + padX : area.x + padX;
  let y = game ? game.y + game.height - bottomPad - height : area.y + area.height - bottomPad - height;
  // 用户拖动过: 按相对游戏窗口的偏移摆, 窗口挪了也会跟着走
  if (gtOverlayPos) {
    const ox = game ? game.x : area.x;
    const oy = game ? game.y : area.y;
    x = ox + gtOverlayPos.dx;
    y = oy + gtOverlayPos.dy;
  }
  return { scale, bounds: {
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width,
    height
  }};
}

// 程序自己 setBounds 也会触发 'moved', 用这个锁把"程序摆的"和"用户拖的"区分开
let _gtBoundsLock = false;

// ===== 1.5.73: 浮窗 z 序看门狗 =====
// 用户报障: "这把游戏悬浮窗不见了, 切出游戏又能看到"。窗口一直在 (日志里
// overlay=yes, OCR 也读得到), 只是**被游戏压在下面**。
// 原因: 置顶只在 show() 那一刻设过一次。进游戏时游戏自己会 SetWindowPos 抢 z 序,
// 之后聊天框空着就再没有 push → showGameTranslateWindow 不会再被调 → 没人拉回来。
// 所以需要一个低频看门狗: 游戏在前台时, 每 2 秒把浮窗重新插到 topmost 带的最前面。
const GT_GAME_WINDOW_CLASS = 'RiotWindowClass';
const GT_TOP_TICK_MS = 2000;
const GT_TOP_LOG_MS = 30000;
let _gtTopTimer = null;
let _gtTopLogAt = 0;
let _gtTopDiagAt = 0;
let _gtTopLost = 0;

function gtOverlayOnTopTick() {
  const w = gameTranslateWindow;
  if (!w || w.isDestroyed() || !w.isVisible()) return;
  let cls = '';
  try { cls = gtForeground.foregroundClass(); } catch (e) { cls = ''; }
  // 游戏不在前台就别抢 —— 用户切去浏览器看攻略时, 浮窗不该压在最上面
  if (cls !== GT_GAME_WINDOW_CLASS) return;
  const hadFlag = gtForeground.isTopmost(w);
  // 无条件抬一手: WS_EX_TOPMOST 还在、却被别的 topmost 窗口压住是最常见的情况
  // (游戏窗口自己也是 TOPMOST), 只看标志位会漏掉它。
  gtForeground.raiseTopmost(w);
  if (!hadFlag) {
    _gtTopLost++;
    if (Date.now() - _gtTopLogAt > GT_TOP_LOG_MS) {
      _gtTopLogAt = Date.now();
      try { logErr('[TRANSLATE OVERLAY] 置顶被系统清掉, 已拉回 (累计 ' + _gtTopLost + ' 次)'); } catch (e) {}
    }
  }
  // 一分钟留一条现场: 下次再"不见了"就有据可查, 而不是靠猜
  if (Date.now() - _gtTopDiagAt > 60000) {
    _gtTopDiagAt = Date.now();
    let game = null;
    try { game = winRect.getLeagueGameRect(); } catch (e) {}
    let b = null;
    try { b = w.getBounds(); } catch (e) {}
    try {
      logErr('[TRANSLATE OVERLAY] 现场 vis=1 topmost=' + (gtForeground.isTopmost(w) ? 1 : 0)
        + ' cls=' + cls
        + ' bounds=' + (b ? [b.x, b.y, b.width, b.height].join(',') : '?')
        + ' game=' + (game ? [game.x, game.y, game.width, game.height].join(',') : '?'));
    } catch (e) {}
  }
}

function startGtTopWatch() {
  if (_gtTopTimer) return;
  _gtTopTimer = setInterval(gtOverlayOnTopTick, GT_TOP_TICK_MS);
  if (_gtTopTimer && typeof _gtTopTimer.unref === 'function') _gtTopTimer.unref();
}
function stopGtTopWatch() {
  if (!_gtTopTimer) return;
  clearInterval(_gtTopTimer);
  _gtTopTimer = null;
}

function showGameTranslateWindow() {
  if (!gameTranslateWindow || gameTranslateWindow.isDestroyed()) return;
  try {
    const metrics = gameTranslateMetrics();
    _gtBoundsLock = true;
    gameTranslateWindow.setBounds(metrics.bounds);
    setTimeout(() => { _gtBoundsLock = false; }, 200);
    try { gameTranslateWindow.webContents.setZoomFactor(metrics.scale); } catch (e) {}
    gameTranslateWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    // 输入模式正在打字时不要重置鼠标穿透, 否则输入框点不了
    if (!gameTranslateInputMode) gameTranslateWindow.setIgnoreMouseEvents(true, { forward: false });
    gameTranslateWindow.show();
    try { gameTranslateWindow.moveTop(); } catch (e) {}
    startGtTopWatch();
  } catch (error) { logErr('[TRANSLATE OVERLAY] show failed: ' + error.message); }
}

// ---------- 悬浮窗输入模式 (F10 呼出: 浮窗获得焦点, 打中文回车即翻成外语发进游戏) ----------
// 常态: focusable=false + 鼠标穿透, 弹幕只看不碰游戏。输入模式: 临时可聚焦可点击,
// Esc/发送成功/失焦/45 秒无操作都会退回穿透态, 不给游戏留一个挡点击的透明矩形。
let gameTranslateInputMode = false;
let gameTranslateTarget = 'en';          // 最近一次由主窗口翻译页推送的目标语言
let gameTranslateInputTimer = null;

function pushGameTranslateInputState() {
  if (!gameTranslateWindow || gameTranslateWindow.isDestroyed()) return;
  try {
    gameTranslateWindow.webContents.send('game-translate:input', { on: gameTranslateInputMode, target: gameTranslateTarget });
  } catch (e) {}
}

function setGameTranslateInput(on) {
  try {
    on = !!on;
    if (!gameTranslateWindow || gameTranslateWindow.isDestroyed()) {
      if (!on) return;
      createGameTranslateWindow();   // 首次呼出时窗口可能还没建过 (没有任何消息推送时)
    }
    if (on && gameTranslateInputMode) {
      // 已经在输入模式: 再按只把焦点拉回输入框, 幂等。
      // 注意 win.focus() 在游戏持前台时会被 Windows 前台锁拒绝, 必须走原生抢前台
      try { gameTranslateWindow.focus(); } catch (e) {}
      try { gtForeground.stealFocus(gameTranslateWindow); } catch (e) {}
      pushGameTranslateInputState();
      return;
    }
    gameTranslateInputMode = on;
    if (on) {
      showGameTranslateWindow();
      gameTranslateWindow.setFocusable(true);
      gameTranslateWindow.setIgnoreMouseEvents(false, { forward: false });
      try { gameTranslateWindow.focus(); } catch (e) {}
      // 呼出时游戏几乎总是前台, 普通焦点调用会被前台锁吞掉 —— 这里用合成 ALT
      // 助攻拿回前台, 否则用户还得拿鼠标点一下输入框才能开始打字
      try { gtForeground.stealFocus(gameTranslateWindow); } catch (e) {}
      if (gameTranslateInputTimer) clearTimeout(gameTranslateInputTimer);
      gameTranslateInputTimer = setTimeout(() => setGameTranslateInput(false), 45000);   // 忘了退出也不挡游戏点击
    } else {
      if (gameTranslateInputTimer) { clearTimeout(gameTranslateInputTimer); gameTranslateInputTimer = null; }
      // 还焦点: 只有键盘焦点仍在我们浮窗上 (Esc/发送成功主动退出) 时才把前台还给游戏;
      // 如果是用户点了游戏触发的 blur, 此刻前台已经是游戏/别的窗口, 什么都不做
      const stillFocused = (() => { try { return gtForeground.isForeground(gameTranslateWindow); } catch (e) { return false; } })();
      try { gameTranslateWindow.blur(); } catch (e) {}
      gameTranslateWindow.setFocusable(false);
      gameTranslateWindow.setIgnoreMouseEvents(true, { forward: false });
      if (stillFocused) {
        try { if (!gtForeground.focusWindowClass('RiotWindowClass')) gtForeground.focusWindowClass('RCLIENT'); } catch (e) {}
      }
    }
    pushGameTranslateInputState();
  } catch (error) { logErr('[TRANSLATE OVERLAY] input mode failed: ' + error.message); }
}

function hideGameTranslateWindow() {
  stopGtTopWatch();
  if (gameTranslateInputMode) setGameTranslateInput(false);
  if (gameTranslateWindow && !gameTranslateWindow.isDestroyed() && gameTranslateWindow.isVisible()) gameTranslateWindow.hide();
}

function createGameTranslateWindow() {
  if (gameTranslateWindow && !gameTranslateWindow.isDestroyed()) return gameTranslateWindow;
  gameTranslateWindow = new BrowserWindow(Object.assign(gameTranslateMetrics().bounds, {
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    focusable: false,
    alwaysOnTop: true,
    title: 'Poro 聊天翻译',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: !rendererCompatActive,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js'),
      devTools: !app.isPackaged
    }
  }));
  gameTranslateWindow.setAlwaysOnTop(true, 'screen-saver');
  gameTranslateWindow.setIgnoreMouseEvents(true, { forward: false });
  try { gameTranslateWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) {}
  gameTranslateWindow.loadFile(path.join(__dirname, '..', 'renderer', 'game-translate.html'));
  gameTranslateWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  gameTranslateWindow.webContents.on('did-fail-load', (e, code, desc) => logErr('[TRANSLATE OVERLAY LOAD FAILED] ' + code + ' ' + desc));
  // 失焦 = 用户点了游戏或切走: 立刻退回穿透态, 别留一个吃点击的透明窗口
  gameTranslateWindow.on('blur', () => { if (gameTranslateInputMode) setGameTranslateInput(false); });
  // 打字模式下的拖动 = 记住新位置 (常态穿透拖不动, 程序定位有 _gtBoundsLock 挡着)
  gameTranslateWindow.on('moved', () => {
    if (_gtBoundsLock || !gameTranslateInputMode) return;
    try {
      const b = gameTranslateWindow.getBounds();
      let game = null;
      try { game = winRect.getLeagueGameRect(); } catch (e2) {}
      const display = electronScreen.getDisplayMatching(b);
      const area = display?.workArea || { x: 0, y: 0 };
      const ox = game ? game.x : area.x;
      const oy = game ? game.y : area.y;
      saveGtOverlayPos({ dx: b.x - ox, dy: b.y - oy });
    } catch (e2) {}
  });
  // 呼出时窗口可能还在加载: 加载完成补发一次输入状态, 否则输入条拿不到焦点
  gameTranslateWindow.webContents.on('did-finish-load', () => pushGameTranslateInputState());
  trackIdleWindow(gameTranslateWindow);
  gameTranslateWindow.on('closed', () => { gameTranslateWindow = null; });
  return gameTranslateWindow;
}

ipcMain.handle('game-translate:push', async (e, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return false;
  const lines = (Array.isArray(payload?.lines) ? payload.lines : [])
    .filter(it => it && typeof it === 'object')
    .slice(-10)
    .map(it => ({
      name: String(it.name || '玩家').substring(0, 24),
      body: String(it.body || '').substring(0, 140),
      translated: String(it.translated || '').substring(0, 200),
      ts: Number(it.ts) || Date.now(),
      // 稳定键 (LCU 是 cid:mid, OCR 是聊天框里那行的时间戳 mm:ss): 浮窗按它判定
      // "同一行的新版本", 换译文时原地更新, 不新增一行
      k: it.k ? String(it.k).substring(0, 64) : '',
      // 聊天框里的时间 (秒)。浮窗按它决定行的上下位置 —— 后补读到的一条老消息
      // 要插回它该在的位置, 而不是追加到最新一条下面
      ord: Number(it.ord) || 0
    }));
  if (payload?.target && TRANSLATE_LANG_NAMES[payload.target]) gameTranslateTarget = payload.target;
  createGameTranslateWindow();
  try { gameTranslateWindow.webContents.send('game-translate:data', { lines, target: gameTranslateTarget }); } catch (e2) {}
  // show:true = 渲染层进局时主动要求弹出 (工具箱启动/进游戏即自动打开, 不用等消息)
  if (lines.length || payload?.show) showGameTranslateWindow();
  return true;
});

// 悬浮输入框回车: 翻译 → 激活游戏窗口 → 注入发送。来源只认悬浮窗自己。
ipcMain.handle('game-translate:send', async (e, payload) => {
  if (clientReadOnly) return { ok: false, error: readOnlyMessage };
  const version = clientWriteVersion;
  if (!gameTranslateWindow || gameTranslateWindow.isDestroyed() || e.sender.id !== gameTranslateWindow.webContents.id) {
    return { ok: false, error: '无效来源' };
  }
  const text = String(payload?.text || '')
    .replace(/[\r\n]+/g, ' ')            // 注入走的是键盘流, 换行会提前把消息发出去
    .trim()
    .substring(0, 200);
  if (!text) return { ok: false, error: '内容为空' };
  const target = TRANSLATE_LANG_NAMES[payload?.target] ? payload.target : gameTranslateTarget;
  let translated;
  try { translated = (await translateBatchCore([text], target))[0]; } catch (err) { translated = null; }
  if (!translated) return { ok: false, error: '翻译失败' };
  if (translated === text) {
    // 原样返回 = 没翻动 (全是术语表/接口覆盖不到的内容), 发原文总比什么都不发强, 但要告知
    logErr('[TRANSLATE OVERLAY] send: 译文与原文相同, 按原文发送');
  }
  if (clientReadOnly || clientWriteVersion !== version) return { ok: false, error: readOnlyMessage };
  const sent = await runGameChatInput(translated, true, true);
  if (sent?.ok) setGameTranslateInput(false);   // 发完就还给游戏焦点
  return { ok: !!sent?.ok, translated, error: sent?.error || '' };
});

ipcMain.handle('game-translate:exit-input', async (e) => {
  if (!gameTranslateWindow || gameTranslateWindow.isDestroyed() || e.sender.id !== gameTranslateWindow.webContents.id) return false;
  setGameTranslateInput(false);
  return true;
});

// 双击拖动条: 清掉位置记忆, 恢复默认贴聊天框上方的摆位
ipcMain.handle('game-translate:reset-pos', async (e) => {
  if (!gameTranslateWindow || gameTranslateWindow.isDestroyed() || e.sender.id !== gameTranslateWindow.webContents.id) return false;
  gtOverlayPos = null;
  try { fs.unlinkSync(path.join(app.getPath('userData'), 'gt-overlay-pos.json')); } catch (e2) {}
  showGameTranslateWindow();
  logErr('[TRANSLATE OVERLAY] position reset to default');
  return true;
});

// 对局中切换目标语言: 主窗口下拉框即时下发, 浮窗输入框马上按新语言翻,
// 不再等下一条消息推送才刷新 (1.5.40 用户实测中途切换无效)。
ipcMain.handle('game-translate:target', async (e, target) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return false;
  if (TRANSLATE_LANG_NAMES[target]) gameTranslateTarget = target;
  pushGameTranslateInputState();   // 正在打字也让输入条拿到新语言
  return true;
});

// 1.5.46 GT 聊天框 OCR: 国服对局聊天不进 LCU 会话 (conv dump 实证, 走游戏进程
// 自己的通道), LCU 扫描永远读不到队友发言。兜底方案: 截游戏窗口聊天框
// 区域 → Windows OCR → 文本行交回渲染层进翻译管线。复用 augment 的截图与
// OCR worker; 截不到 (全屏独占/游戏未运行) 返回 null, 渲染层按失败静默。
// 1.5.48: 优先**窗口级捕获** —— 整屏截图会把 Poro 浮窗提示条 (正好压在
// 聊天框上) 和其他显示器/后台应用内容一起截进来, OCR 读到的全是杂音
// (17:31 局 [GT OCR] 日志实证)。窗口捕获天然只含游戏画面。
// 1.5.56: 判断截到的画面是不是"全黑" (捕获失败)。
// 全屏独占的 DirectX 游戏在失去前台/切场景后, desktopCapturer 会稳定返回纯黑图,
// 而且**会一直黑下去** —— 这时 OCR 永远返回空串, gtOcrScan 里 `if (!raw) return`
// 直接退出, 连日志都不留, 用户看到的就是"功能没反应"。
// 20:19 局日志实证: 12:19:29 之后再也没有任何 [GT OCR] 行。
// 采样 24x24 个点算平均亮度, 纯黑帧均值≈0, 正常游戏画面 >20。
function imageLooksBlack(img) {
  try {
    if (!img || img.isEmpty()) return true;
    const s = img.getSize();
    const bmp = img.getBitmap();      // BGRA
    const stepX = Math.max(1, Math.floor(s.width / 24));
    const stepY = Math.max(1, Math.floor(s.height / 24));
    let sum = 0, n = 0;
    for (let y = 0; y < s.height; y += stepY) {
      for (let x = 0; x < s.width; x += stepX) {
        const i = (y * s.width + x) * 4;
        sum += bmp[i] + bmp[i + 1] + bmp[i + 2];
        n++;
      }
    }
    if (!n) return true;
    return (sum / (n * 3)) < 8;
  } catch (e) { return false; }
}

// Alternate the two proven chat scales instead of running both serially in one
// request. A usable first result now returns after one OCR pass; the next scan
// automatically tries the other scale when the current frame is difficult.
let _gtChatOcrScaleIndex = 0;
let _gtLastChatOcrEngine = 'none';

ipcMain.handle('game-translate:ocr-chat', async (e) => {
  try {
    if (process.platform !== 'win32' || !chatOcrAvailable()) return null;
    const gameRect = winRect.getLeagueGameRect();
    if (!gameRect || !gameRect.width || !gameRect.height) return null;
    let screenshot = null;
    let via = '';
    // 1) 窗口级捕获: 按游戏窗标题匹配 (RiotWindowClass 的标题固定为
    //    "League of Legends (TM) Client"), 找不到再按名称宽松匹配
    const wSources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 2560, height: 1440 },
      fetchWindowIcons: false
    });
    const title = String(gameRect.title || '').trim();
    const wSrc = (title && wSources.find(s => String(s.name || '').trim() === title))
      || wSources.find(s => /league of legends/i.test(String(s.name || '')));
    if (wSrc && wSrc.thumbnail && !wSrc.thumbnail.isEmpty()) {
      // 1.5.56: 窗口捕获可能是**纯黑**的 (全屏独占游戏失去前台后一直黑)。
      // 这种"非空但全黑"的图不会被 isEmpty() 拦下, 以前就这样把 OCR 饿死了。
      if (!imageLooksBlack(wSrc.thumbnail)) {
        screenshot = wSrc.thumbnail;
        via = 'window:' + String(wSrc.name || '').substring(0, 40);
      } else {
        via = 'window-black';
      }
    }
    // 2) 回退: 整屏截图再裁游戏窗口 (会被浮窗/其他窗口遮挡, 仅兜底)
    if (!screenshot) {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 2560, height: 1440 },
        fetchWindowIcons: false
      });
      if (!sources.length) return null;
      let display = null;
      try { display = electronScreen.getDisplayMatching(gameRect); } catch (e2) {}
      const displayId = display ? String(display.id) : '';
      const source = sources.find(x => String(x.display_id || '') === displayId) || sources[0];
      screenshot = source.thumbnail;
      via = (via === 'window-black' ? 'screen(win-black)' : 'screen');
      if (!screenshot || screenshot.isEmpty()) return null;
      // 从屏幕截图裁出游戏窗口
      if (display?.bounds) {
        const size = screenshot.getSize();
        const sx = size.width / Math.max(1, display.bounds.width);
        const sy = size.height / Math.max(1, display.bounds.height);
        const crop = {
          x: Math.max(0, Math.round((gameRect.x - display.bounds.x) * sx)),
          y: Math.max(0, Math.round((gameRect.y - display.bounds.y) * sy)),
          width: Math.min(size.width, Math.max(1, Math.round(gameRect.width * sx))),
          height: Math.min(size.height, Math.max(1, Math.round(gameRect.height * sy)))
        };
        crop.width = Math.min(crop.width, size.width - crop.x);
        crop.height = Math.min(crop.height, size.height - crop.y);
        if (crop.width > 300 && crop.height > 200) screenshot = screenshot.crop(crop);
      }
    }
    const size = screenshot.getSize();
    // 1.5.51: 裁剪区交给纯函数算 (可单测), 并且把 Poro 浮窗的矩形换算到同一
    // 坐标系里避开 —— 浮窗默认贴在聊天框上方, 会压住最新几条消息。
    // 1.5.50 的 x 0~30% / y 5~60% 太宽, 每轮都把 "/help 获取命令列表" 和
    // 队伍面板一起截进来 (18:31 局 OCR 日志实证)。
    let overlayRect = null;
    try {
      const ob = gameTranslateWindow && !gameTranslateWindow.isDestroyed() ? gameTranslateWindow.getBounds() : null;
      if (ob && gameRect.width > 0 && gameRect.height > 0) {
        const kx = size.width / gameRect.width;
        const ky = size.height / gameRect.height;
        overlayRect = {
          x: (ob.x - gameRect.x) * kx,
          y: (ob.y - gameRect.y) * ky,
          width: ob.width * kx,
          height: ob.height * ky
        };
      }
    } catch (e) {}
    const chatRect = overlayPosition.chatOcrCrop(size, overlayRect);
    let crop = screenshot.crop(chatRect);
    if (crop.isEmpty()) return null;
    const cs = crop.getSize();
    // 1.5.114: 两档不再在一次 IPC 中串行执行。之前每条消息必须等两次 OCR
    // 才返回，实测固定多出约一半等待时间。现在每帧只跑一档，下一帧轮换另一档；
    // 去重层仍会把两帧里的同一句合并，所以保留容错能力但首个结果更快。
    const scales = overlayPosition.chatOcrScales(cs.width);
    // RapidOCR performs its own detector resize. Feeding the original crop is both
    // faster and sharper than enlarging the tiny UI text twice with interpolation.
    const k = chatOcrUsesRapid() ? 1 : scales[_gtChatOcrScaleIndex++ % scales.length];
    const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const ocrImage = crop.resize({ width: cs.width * k, height: cs.height * k, quality: 'best' });
    const imagePath = path.join(USER_DATA, `gt-chat-ocr-${stamp}.png`);
    fs.writeFileSync(imagePath, ocrImage.toPNG());
    let text = '';
    try { text = String(await requestChatOcr(imagePath) || ''); }
    finally { try { fs.unlinkSync(imagePath); } catch (e2) {} }
    // 诊断: OCR 原文留痕 (内容变化才写), "没翻译"时先看这里读到没读到;
    // 换行用 ⏎ 标记保留 —— OCR 是否把多条聊天合并成一行直接影响解析
    const diagText = text.replace(/\r?\n/g, ' ⏎ ').replace(/[ \t]+/g, ' ').trim().substring(0, 160);
    const diagLine = `[GT OCR] engine=${_gtLastChatOcrEngine} via=${via} scale=${k} img=${size.width}x${size.height} crop=${chatRect.x},${chatRect.y},${chatRect.width}x${chatRect.height} overlay=${overlayRect ? 'yes' : '-'} len=${text.length} text=${diagText}`;
    if (!text.length) {
      // 空结果以前被 periodicLog 去重吃掉, 日志里完全看不到 —— 表现为"功能静默消失"。
      // 每 10 次空结果强制留一行, 并带上连续空帧数。
      _gtOcrEmptyStreak++;
      if (_gtOcrEmptyStreak % 10 === 1) logErr(diagLine + ` emptyStreak=${_gtOcrEmptyStreak}`);
    } else {
      _gtOcrEmptyStreak = 0;
      if (periodicLog.shouldLog('gt-chat', diagLine)) logErr(diagLine);
    }
    return text;
  } catch (err) {
    return null;
  }
});



function augmentOcrWorkerPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'main', 'native', 'PoroOcrWorker.ps1')
    : path.join(__dirname, 'native', 'PoroOcrWorker.ps1');
}
function chatOcrWorkerPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'main', 'native', 'PoroChatOcrWorker.ps1')
    : path.join(__dirname, 'native', 'PoroChatOcrWorker.ps1');
}
function rapidChatOcrWorkerPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'main', 'native', 'PoroRapidOcrWorker.py')
    : path.join(__dirname, 'native', 'PoroRapidOcrWorker.py');
}
function rapidChatPythonPath() {
  const candidates = [
    process.env.PORO_RAPID_OCR_PYTHON,
    'D:\\PoroRuntime\\rapidocr\\Scripts\\python.exe',
    path.join(process.env.LOCALAPPDATA || '', 'PoroRuntime', 'rapidocr', 'Scripts', 'python.exe')
  ].filter(Boolean);
  return candidates.find(file => {
    try { return fs.existsSync(file); } catch (e) { return false; }
  }) || '';
}

// OCR 子进程管理见 main/ocr-worker.js (含"缺少中文 OCR 语言包时不再每轮重启 PowerShell"的退避)
// PowerShell 用 System32 绝对路径: 应用以管理员运行, 按 PATH 搜索可被同名程序劫持。
function powershellExePath() {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}
const augmentOcr = createOcrWorker({ spawn, exePath: powershellExePath(), scriptPath: augmentOcrWorkerPath, log: logErr });
const windowsChatOcr = createOcrWorker({ spawn, exePath: powershellExePath(), scriptPath: chatOcrWorkerPath, log: logErr });
const rapidChatPython = rapidChatPythonPath();
const rapidChatOcr = rapidChatPython ? createOcrWorker({
  spawn,
  exePath: rapidChatPython,
  scriptPath: rapidChatOcrWorkerPath,
  args: script => ['-u', script],
  timeoutMs: 4500,
  log: message => logErr(String(message).replace(/AUGMENT OCR WORKER/g, 'RAPID CHAT OCR'))
}) : null;
let rapidChatOcrDisabledUntil = 0;
function ensureAugmentOcrWorker() { return augmentOcr.ensure(); }
function stopAugmentOcrWorker() { augmentOcr.stop(); }
function requestAugmentOcr(imagePath) { return augmentOcr.request(imagePath); }
function chatOcrUsesRapid() {
  return !!(rapidChatOcr && Date.now() >= rapidChatOcrDisabledUntil && rapidChatOcr.isAvailable());
}
function chatOcrAvailable() { return chatOcrUsesRapid() || windowsChatOcr.isAvailable(); }
function ensureChatOcrWorker() {
  if (chatOcrUsesRapid()) return rapidChatOcr.ensure();
  return windowsChatOcr.ensure();
}
function stopChatOcrWorker() {
  try { rapidChatOcr && rapidChatOcr.stop(); } catch (e) {}
  windowsChatOcr.stop();
  rapidChatOcrDisabledUntil = 0;
}
async function requestChatOcr(imagePath) {
  if (chatOcrUsesRapid()) {
    try {
      const text = await rapidChatOcr.request(imagePath);
      _gtLastChatOcrEngine = 'rapid';
      return text;
    } catch (error) {
      rapidChatOcrDisabledUntil = Date.now() + 5 * 60 * 1000;
      logErr('[GT OCR] RapidOCR failed, Windows fallback for 5m: ' + String(error?.message || error).substring(0, 240));
    }
  }
  _gtLastChatOcrEngine = 'windows';
  return windowsChatOcr.request(imagePath);
}

async function recognizeAugmentNamesByOcr(screenshot, candidates) {
  if (process.platform !== 'win32' || !screenshot || screenshot.isEmpty()) return [];
  if (!augmentOcr.isAvailable()) return [];
  const size = screenshot.getSize();
  // 每张卡单独 OCR，才能保证结果与左/中/右槽位一一对应。整块 OCR 会按版面分析顺序
  // 返回“左、右、中”，曾导致推荐名称和游戏卡片对不上。
  // 每次使用唯一文件名；Windows OCR 对仍被上一轮 StorageFile 持有的同名文件会间歇性打开失败。
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const titleRects = augmentVision.offerTitleRects(size.width, size.height);
  const jobs = augmentVision.offerNameRects(size.width, size.height).map(async (rect, slot) => {
    const imagePath = path.join(USER_DATA, `augment-ocr-${stamp}-${slot}.png`);
    const titlePath = path.join(USER_DATA, `augment-ocr-${stamp}-${slot}-title.png`);
    try {
      // Windows OCR 对 1440p 卡面里的短标题（例如“捐赠”）会优先跳到下方较大的说明文字，
      // 造成图标明明命中却始终缺一个槽位。放大后再识别不会改变布局，但能稳定保留标题。
      const crop = screenshot.crop(rect);
      const cropSize = crop.getSize();
      const ocrImage = crop.resize({ width: cropSize.width * 2, height: cropSize.height * 2, quality: 'best' });
      fs.writeFileSync(imagePath, ocrImage.toPNG());
      const text = await requestAugmentOcr(imagePath);
      let match = augmentOcrMatch.matchAugmentNames(text, candidates, 1)[0] || null;
      let titleText = '';
      if (!match) {
        const titleCrop = screenshot.crop(titleRects[slot]);
        const titleSize = titleCrop.getSize();
        const titleImage = titleCrop.resize({ width: titleSize.width * 3, height: titleSize.height * 3, quality: 'best' });
        fs.writeFileSync(titlePath, titleImage.toPNG());
        titleText = await requestAugmentOcr(titlePath);
        match = augmentOcrMatch.matchAugmentNames(titleText, candidates, 1)[0] || null;
      }
      if (!match) {
        // 属性锻造器随机碎片不在候选库里，视觉恒 0 分、名称匹配必失败；
        // 按「XX碎片」识别成碎片卡（id=0）后照常走两帧确认，浮窗以
        // "无胜率数据"形态出现，而不是整轮静默失败。
        const shardName = augmentOcrMatch.matchShardName(String(text) + String(titleText));
        if (shardName) match = { id: 0, name: shardName, icon: '', confirmedBy: 'ocr-shard' };
      }
      // 三个槽位每轮各识别一次，空闲时识别结果完全一样。同一槽位内容没变就不重复写
      // （实测这一行占日志 483/1806 行），变化时立刻写，不丢信息。
      const ocrLine = `[AUGMENT OCR] slot=${slot + 1} text=${String(text).replace(/\s+/g, ' ').substring(0, 80)} title=${String(titleText).replace(/\s+/g, ' ').substring(0, 40)} match=${match?.name || ''}`;
      if (periodicLog.shouldLog('ocr-' + slot, ocrLine)) logErr(ocrLine);
      return match ? Object.assign({ slot }, match) : null;
    } finally {
      try { fs.unlinkSync(imagePath); } catch (e) {}
      try { fs.unlinkSync(titlePath); } catch (e) {}
    }
  });
  return (await Promise.all(jobs)).filter(Boolean);
}

ipcMain.handle('augment-overlay:update', async (e, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return false;
  const p = payload || {};
  augmentOverlayPayload = {
    champion: String(p.champion || '').substring(0, 36),
    state: String(p.state || '').substring(0, 100),
    items: (Array.isArray(p.items) ? p.items : []).slice(0, 3).map((item, index) => ({
      rank: index + 1,
      slot: Math.max(0, Math.min(2, Number(item?.slot) || 0)),
      name: String(item?.name || '').substring(0, 60),
      icon: String(item?.icon || '').startsWith('https://raw.communitydragon.org/') ? String(item.icon) : '',
      winRate: item?.winRate != null && Number.isFinite(Number(item.winRate)) ? Number(item.winRate) : null,
      recommendationScore: item?.recommendationScore != null && Number.isFinite(Number(item.recommendationScore)) ? Number(item.recommendationScore) : null,
      baselineWinRate: item?.baselineWinRate != null && Number.isFinite(Number(item.baselineWinRate)) ? Number(item.baselineWinRate) : null,
      gain: item?.gain != null && Number.isFinite(Number(item.gain)) ? Number(item.gain) : null,
      gainReliable: item?.gainReliable === true,
      games: Math.max(0, Number(item?.games) || 0),
      confidenceLevel: ['high', 'medium', 'low'].includes(String(item?.confidenceLevel)) ? String(item.confidenceLevel) : 'low',
      confidenceLabel: String(item?.confidenceLabel || '').substring(0, 12),
      reason: String(item?.reason || '').substring(0, 120),
      confidence: Math.max(0, Math.min(1, Number(item?.confidence) || 0))
    })).filter(item => item.name)
  };
  if (p.visible && augmentOverlayPayload.items.length) {
    const win = createAugmentOverlayWindow();
    const visible = showAugmentOverlayWindow(win, 'update');
    // Chromium 首次创建透明窗口时可能晚于 IPC 返回才完成合成，再补一次不抢焦点的确认。
    if (!visible || win.webContents.isLoading()) {
      setTimeout(() => {
        if (augmentOverlayPayload.items.length) showAugmentOverlayWindow(win, 'delayed-confirm');
      }, 120);
    }
  } else if (augmentOverlayWindow && !augmentOverlayWindow.isDestroyed()) {
    // 渲染层每轮都会推一次 visible=false，无条件记录会占掉日志近三成（实测 515/1806 行）。
    // 只在 payload 真的变化时写，"状态翻转过"这个信息仍然保留。
    const hideLine = 'items=' + augmentOverlayPayload.items.length + ' visible=' + !!p.visible;
    if (periodicLog.shouldLog('overlay-hide', hideLine)) {
      logErr('[AUGMENT OVERLAY] hide requested ' + hideLine);
    }
    augmentOverlayWindow.hide();
  }
  return {
    ok: true,
    visible: !!(augmentOverlayWindow && !augmentOverlayWindow.isDestroyed() && augmentOverlayWindow.isVisible()),
    bounds: augmentOverlayWindow && !augmentOverlayWindow.isDestroyed() ? augmentOverlayWindow.getBounds() : null
  };
});

ipcMain.handle('augment-overlay:status', async () => ({
  exists: !!(augmentOverlayWindow && !augmentOverlayWindow.isDestroyed()),
  visible: !!(augmentOverlayWindow && !augmentOverlayWindow.isDestroyed() && augmentOverlayWindow.isVisible()),
  bounds: augmentOverlayWindow && !augmentOverlayWindow.isDestroyed() ? augmentOverlayWindow.getBounds() : null,
  items: augmentOverlayPayload.items.length,
  scale: Number(lastAugmentOverlayScale.toFixed(2)),
  ocr: augmentOcr.status(),
  gameRectAvailable: (() => { try { return !!winRect.getLeagueGameRect(); } catch (e) { return false; } })()
}));

ipcMain.handle('game:recognizeAugments', async (e, candidates) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) {
    return { __error: '调用来源无效' };
  }
  try {
    // 抓“屏幕最终合成画面”，而不是 RiotWindowClass 的 DirectX 窗口表面。
    // 后者在部分显卡/全屏模式下只返回游戏世界，恰好会漏掉强化卡等 HUD 图层。
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 2560, height: 1440 },
      fetchWindowIcons: false
    });
    if (!sources.length) throw new Error('未能获取屏幕画面');
    const gameRect = winRect.getLeagueGameRect();
    let display = null;
    try { display = gameRect ? electronScreen.getDisplayMatching(gameRect) : electronScreen.getPrimaryDisplay(); } catch (e) {}
    const displayId = display ? String(display.id) : '';
    const source = sources.find(x => String(x.display_id || '') === displayId) || sources[0];
    let screenshot = source.thumbnail;
    // 窗口化/无边框但未铺满屏幕时，从目标显示器截图中精确裁出游戏区域。
    if (gameRect && display?.bounds && !screenshot.isEmpty()) {
      const size = screenshot.getSize();
      const sx = size.width / Math.max(1, display.bounds.width);
      const sy = size.height / Math.max(1, display.bounds.height);
      const crop = {
        x: Math.max(0, Math.round((gameRect.x - display.bounds.x) * sx)),
        y: Math.max(0, Math.round((gameRect.y - display.bounds.y) * sy)),
        width: Math.min(size.width, Math.max(1, Math.round(gameRect.width * sx))),
        height: Math.min(size.height, Math.max(1, Math.round(gameRect.height * sy)))
      };
      crop.width = Math.min(crop.width, size.width - crop.x);
      crop.height = Math.min(crop.height, size.height - crop.y);
      if (crop.width > 300 && crop.height > 200) screenshot = screenshot.crop(crop);
    }
    // 高频自动扫描先只检查六条卡框边缘；没有三选一卡片时不加载图标模板，也不启动 OCR。
    const layoutDetected = augmentVision.isLikelyOfferLayout(screenshot);
    if (!layoutDetected) {
      augmentFrameCache.clear();   // 离开三选一画面即失效, 下一局/下一轮重新识别
      return { source: source.name, width: screenshot.getSize().width, height: screenshot.getSize().height, offers: [], layoutDetected: false };
    }
    // 帧缓存: 三张卡图标区域指纹未变(用户没换卡)时, 直接复用上轮识别结果,
    // 跳过约 700 个模板比对与 3~6 次 OCR —— 这是稳定期"识别慢"的主因。
    const frameFp = augmentFrameCache.fingerprint(screenshot);
    const cached = augmentFrameCache.get(frameFp);
    if (cached) {
      return Object.assign({ source: source.name, cached: true, layoutDetected: true }, cached);
    }
    const rawCandidates = Array.isArray(candidates) ? candidates : [];
    const iconNames = new Map();
    for (const row of rawCandidates) {
      const icon = String(row?.icon || '').trim().toLowerCase();
      const name = augmentOcrMatch.normalizeOcrText(row?.name);
      if (icon && name) {
        const names = iconNames.get(icon) || new Set();
        names.add(name);
        iconNames.set(icon, names);
      }
    }
    let result;
    try {
      result = await augmentRecognizer.recognize(screenshot, rawCandidates);
    } catch (visionError) {
      // 视觉识别不可用(图标缓存未就绪/下载失败等)时退化为纯 OCR 路径,
      // 不能让这里的异常跳到外层把整轮识别(含 OCR)一起打挂。
      logErr('[AUGMENT VISION] ' + visionError.message);
      result = { width: screenshot.getSize().width, height: screenshot.getSize().height, offers: [] };
    }
    const looksLikeOfferScreen = layoutDetected || augmentVision.isLikelyOfferScreen(result.offers);
    if (looksLikeOfferScreen) {
      try {
        const names = await recognizeAugmentNamesByOcr(screenshot, candidates);
        // 每个 OCR 成功的卡槽都立即回传。后两轮强化光效较强时，常出现本次只读到
        // 2 张、下一次读到另 1 张；渲染层会在很短的同轮窗口内按 slot 汇总。
        const ocrBySlot = new Map(names.map(item => [Number(item.slot), item]));
        result.offers = result.offers.length
          ? result.offers.map((visionOffer, slot) => {
          const item = ocrBySlot.get(slot);
          if (item) return {
            slot,
            id: item.id,
            name: item.name,
            icon: item.icon,
            score: visionOffer?.score || 1,
            margin: 1,
            accepted: true,
            confirmedBy: item.confirmedBy || 'ocr',
            // 精确 OCR 命中单帧即可确认; 透传给渲染层省掉一轮 ~1s 的重复抓屏。
            matchKind: item.matchKind || '',
            alternatives: []
          };
          const iconUnique = iconNames.get(String(visionOffer?.icon || '').trim().toLowerCase())?.size === 1;
          const safeVisual = safeVisualMatch(visionOffer, iconUnique);
          return Object.assign({}, visionOffer, {
            // 同一图标可能对应多个强化名称；重复两帧只能证明图标稳定，不能证明名称正确。
            // 不同资源地址也可能使用高度相似的图形（如溢流/活力再生），因此视觉兜底
            // 还必须同时满足高分和足够大的第一、第二候选差值。
            accepted: safeVisual,
            confirmedBy: 'vision-safe',
            iconUnique
          });
        })
          // 视觉 offers 为空(退化路径)时直接采用 OCR 结果。
          : names.map(item => ({
            slot: Number(item.slot),
            id: item.id,
            name: item.name,
            icon: item.icon,
            score: 1,
            margin: 1,
            accepted: true,
            confirmedBy: item.confirmedBy || 'ocr',
            matchKind: item.matchKind || '',
            alternatives: []
          }));
      } catch (ocrError) {
        logErr('[AUGMENT OCR] ' + ocrError.message);
        result.offers.forEach(item => {
          const iconUnique = iconNames.get(String(item?.icon || '').trim().toLowerCase())?.size === 1;
          const safeVisual = safeVisualMatch(item, iconUnique);
          item.accepted = safeVisual;
          item.confirmedBy = 'vision-safe';
          item.iconUnique = iconUnique;
        });
      }
    } else {
      result.offers?.forEach(item => { item.accepted = false; });
    }
    // 只缓存"凑齐三张且都被接受"的结果: 部分识别(OCR 只读到 1~2 张)不缓存,
    // 让下一轮继续补帧, 避免把残缺结果固化。
    if (result.offers && result.offers.length === 3 && result.offers.every(o => o && o.accepted)) {
      augmentFrameCache.put(frameFp, result);
    }
    return Object.assign({ source: source.name, layoutDetected: true }, result);
  } catch (error) {
    logErr('[AUGMENT VISION] recognize failed: ' + error.message);
    return { __error: error.message };
  }
});

// ---------- 窗口控制 ----------
ipcMain.on('window:minimize', () => { if (mainWindow) mainWindow.minimize(); });
ipcMain.on('window:maximize', () => { if (mainWindow) { mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize(); } });
ipcMain.on('window:close', () => { if (mainWindow) mainWindow.close(); });

// ---------- Data Dragon ----------
// 注意: /api/ 路径对国内 IP 返回 403, 数据文件统一走 /cdn/
ipcMain.handle('ddragon:getVersion', async () => resolveVersion());

ipcMain.handle('ddragon:getChampions', async (e, version) => {
  const v = version || await resolveVersion();
  const hit = await gamedata.get('champion.json', v, ver => ddragonRequest(`/cdn/${ver}/data/zh_CN/champion.json`));
  return hit && hit.data && hit.data.data ? { version: hit.version, champions: hit.data.data } : { version: FALLBACK_VERSION, champions: {} };
});

ipcMain.handle('ddragon:getChampionDetail', async (e, version, id) => {
  // id 来自渲染层并直接参与 URL 与文件名, 只接受英雄 key 形态 (字母/数字/点)
  const key = String(id || '').replace(/[^0-9A-Za-z._-]/g, '');
  if (!key) return null;
  const v = version || await resolveVersion();
  const hit = await gamedata.get(`champion/${key}.json`, v, ver => ddragonRequest(`/cdn/${ver}/data/zh_CN/champion/${key}.json`));
  return hit && hit.data && hit.data.data ? hit.data.data[key] || null : null;
});

ipcMain.handle('ddragon:getItems', async (e, version) => {
  const v = version || await resolveVersion();
  const hit = await gamedata.get('item.json', v, ver => ddragonRequest(`/cdn/${ver}/data/zh_CN/item.json`));
  return hit && hit.data ? hit.data : { data: {} };
});

ipcMain.handle('ddragon:getSummonerSpells', async (e, version) => {
  const v = version || await resolveVersion();
  const hit = await gamedata.get('summoner.json', v, ver => ddragonRequest(`/cdn/${ver}/data/zh_CN/summoner.json`));
  return hit && hit.data ? hit.data : { data: {} };
});

// ---------- OP.GG: 大乱斗平衡性调整 + 单英雄推荐配置 (见 main/opgg.js) ----------
const opggClient = createOpggClient({ httpGet });
ipcMain.handle('opgg:aramBalance', async () => {
  try { return await opggClient.getAramBalance(); } catch (err) { return { __error: err.message }; }
});
ipcMain.handle('opgg:tiers', async (e, mode) => {
  try { return await opggClient.getTiers(String(mode || '')); } catch (err) { return { __error: err.message }; }
});
ipcMain.handle('opgg:build', async (e, mode, championId, position) => {
  try { return await opggClient.getBuild(String(mode || ''), Number(championId), String(position || '')); }
  catch (err) { return { __error: err.message }; }
});

// ---------- op.gg 同段位基准线 (1.6.31) ----------
// 一次取回该段位全部英雄的分路数据 (胜率/登场率/KDA/名次), 渲染层用它算加权分位数当参考带。
// 主进程只做校验与缓存, 不替渲染层决定"哪个段位对应哪个参数"。
ipcMain.handle('opgg:bench', async (e, tier, region) => {
  try { return await opggClient.getBench(String(tier || 'all'), String(region || 'global')); }
  catch (err) { return { __error: err.message }; }
});

// ---------- op.gg 英雄强度数据 (KR 服务器, 10分钟缓存) ----------
let opggCache = { t: 0, data: null };
ipcMain.handle('opgg:champions', async () => {
  if (opggCache.data && Date.now() - opggCache.t < 600000) return opggCache.data;
  try {
    const d = await httpGet('lol-api-champion.op.gg', '/api/KR/champions/ranked?tier=all');
    opggCache = { t: Date.now(), data: d };
    return d;
  } catch (err) { return { __error: err.message, data: [] }; }
});

// ---------- op.gg 对位胜率 (BP 建议用) ----------
// 上面那份 /champions/ranked 里每个 (英雄,位置) 只带 3 条 counters —— 做 BP 推荐太稀疏,
// 用来算"敌方亮了 A,我该选谁"会大面积无数据。单独的对位接口一次给 40+ 条:
//   GET /api/KR/champions/ranked/{championId}/{position}/counters → { data: [{champion_id, play, win}] }
// 胜率方向已实测: win 是**被列出英雄自己**的胜率, 两个方向互为补数
// (Ahri 视角 Sylas 52.31% ⇄ Sylas 视角 Ahri 47.69%, play 同为 2485)。
// 所以"我选的英雄 C 打敌方 E 的胜率" = E 的对位表里查 C, 不需要自己再取反。
const OPGG_COUNTER_TTL_MS = 30 * 60 * 1000;
const OPGG_COUNTER_CACHE_MAX = 400;
const OPGG_COUNTER_POSITIONS = ['top', 'jungle', 'mid', 'adc', 'support'];
// 1.6.72 筛选条可用的维度。region/tier 都实测对 /counters 生效：
// 同一英雄 gold 与 all 的样本/胜率不同，global 与 KR 也是两份数据。
// CN 不被 OP.GG 接受（见 opgg.js 注释），所以只给这些可选值。
const BP_FILTER_REGIONS = ['kr', 'global', 'na', 'euw', 'eune', 'br', 'jp', 'lan', 'las', 'oce', 'ru', 'tr', 'vn', 'tw', 'sg'];
const BP_FILTER_TIERS = ['all', 'iron', 'bronze', 'silver', 'gold', 'gold_plus', 'platinum', 'platinum_plus',
  'emerald', 'emerald_plus', 'diamond', 'diamond_plus', 'master', 'master_plus', 'grandmaster', 'challenger'];
const opggCounterCache = new Map();
ipcMain.handle('opgg:counters', async (e, championId, position, opts) => {
  const id = Number(championId);
  const pos = String(position || '').toLowerCase();
  if (!Number.isInteger(id) || id <= 0) return { __error: '无效的英雄 ID' };
  if (!OPGG_COUNTER_POSITIONS.includes(pos)) return { __error: '无效的位置: ' + pos };
  const f = opts || {};
  // 未传筛选时维持老口径（KR / all），既有调用方不需要改。
  const tier = BP_FILTER_TIERS.includes(String(f.tier || '')) ? String(f.tier) : 'all';
  const region = BP_FILTER_REGIONS.includes(String(f.region || '')) ? String(f.region) : 'kr';
  const key = region + '|' + tier + '|' + id + ':' + pos;
  const hit = opggCounterCache.get(key);
  if (hit && Date.now() - hit.t < OPGG_COUNTER_TTL_MS) return hit.data;
  try {
    const raw = await httpGet('lol-api-champion.op.gg',
      '/api/' + region + '/champions/ranked/' + id + '/' + pos + '/counters'
      + (tier === 'all' ? '' : '?tier=' + encodeURIComponent(tier)));
    // 渲染层只吃裁剪后的形状; 脏行(play<=0 / win>play / id 越界)在这里就丢掉
    const rows = (Array.isArray(raw && raw.data) ? raw.data : [])
      .map(r => ({ championId: Number(r && r.champion_id), play: Number(r && r.play), win: Number(r && r.win) }))
      .filter(r => Number.isInteger(r.championId) && r.championId > 0 && r.championId < 10000
        && Number.isFinite(r.play) && r.play > 0
        && Number.isFinite(r.win) && r.win >= 0 && r.win <= r.play);
    const data = { championId: id, position: pos, tier, region, rows };
    if (opggCounterCache.size >= OPGG_COUNTER_CACHE_MAX) {
      const oldest = [...opggCounterCache.entries()].sort((a, b) => a[1].t - b[1].t)[0];
      if (oldest) opggCounterCache.delete(oldest[0]);
    }
    opggCounterCache.set(key, { t: Date.now(), data });
    return data;
  } catch (err) { return { __error: err.message }; }
});

// 海克斯大乱斗：真实英雄维度强化胜率，主进程统一做校验、缓存和失败回退。
ipcMain.handle('hex:championAugments', async (e, championId, scope) => {
  try { return await aramkit.getChampionAugments(championId, USER_DATA, scope); }
  catch (error) {
    logErr('[HEX STATS] champion=' + String(championId) + ' ' + error.message);
    return { __error: true, message: error.message };
  }
});

// 反向查询: 某个强化在已缓存英雄里谁最吃香 (只读本机缓存, 不联网)
ipcMain.handle('hex:augmentFit', async (e, augmentId, scope) => {
  try { return aramkit.augmentFit(augmentId, USER_DATA, scope); }
  catch (error) {
    logErr('[HEX FIT] augment=' + String(augmentId) + ' ' + error.message);
    return { ok: false, error: error.message, champions: [], scanned: 0 };
  }
});

// ---------- LCU 本地客户端 ----------
// '/lol-lobby-team-builder' 用于取 ARAM 类模式的抽卡池 (subset-champion-list):
// 这些英雄不是"刚被重随进备战席"的, 没有 3 秒冷却, 换过去是瞬时的。
const LCU_PREFIXES = ['/lol-summoner', '/lol-ranked', '/lol-champ-select', '/lol-gameflow',
  '/lol-matchmaking', '/lol-match-history', '/lol-lobby', '/lol-spectator', '/lol-game-data', '/lol-perks',
  '/lol-chat', '/lol-regalia', '/lol-loot', '/lol-event-hub', '/lol-missions', '/lol-challenges', '/lol-game-settings', '/lol-item-sets',
  '/lol-lobby-team-builder',
  // 以下三个渲染层早就在调用, 但一直不在白名单里, 请求全被拒绝:
  //   回放观看功能曾不可用; 新账号无历史时的大区识别兜底 (home.js getPlatformId) 从未生效。
  // /riotclient 只放行这一条只读路径, 不放行整个前缀 (其下有重启客户端界面等接口)。
  '/lol-replays', '/lol-platform-config', '/riotclient/region-locale',
  // 自动点赞 (autoflow.js); 掉线重连用的 /lol-gameflow/v1/reconnect 已在 /lol-gameflow 前缀内
  '/lol-honor-v2',
  // 选人保底 (pick-guard.js): 没有配置英雄池时按熟练度补悬停，只读
  '/lol-champion-mastery',
  // 精粹炫彩批量购买 (be-chroma.js): 目录 / 库存 / 余额只读 + 明确的单笔下单
  // (1.7.0d: /swagger 已从白名单移除 —— 正式版客户端不挂文档路由, 8 条候选全 404,
  //  精粹商店也不再自省接口, 这条前缀没有调用方了)
  // 英雄荣誉里程碑 (champions.js): 只读玩家荣誉进度, 按英雄展示
  '/lol-statstones',
  '/lol-store', '/lol-inventory', '/lol-purchase-widget'];

let lcuStatusCache = { t: 0, data: null };
let lcuStatusInFlight = null;
function isReadySummoner(summoner) {
  return !!(summoner && typeof summoner === 'object' && !summoner.__error &&
    typeof summoner.puuid === 'string' && summoner.puuid.trim() &&
    (summoner.gameName || summoner.displayName || summoner.name));
}
ipcMain.handle('lcu:status', async () => ({ ...(await readLcuStatus()), wsConnected:lcuWs.isConnected() }));
async function readLcuStatus() {
  const now = Date.now();
  if (lcuStatusCache.data && now - lcuStatusCache.t < 1000) return lcuStatusCache.data;
  if (lcuStatusInFlight) return lcuStatusInFlight;
  lcuStatusInFlight = (async () => {
    try {
      let summoner = null;
      // 客户端刚登录/切区时此接口偶尔先返回 200 + 空对象。给 LCU 一个很短的
      // 就绪窗口，避免渲染端把空档案当成“未知玩家”并覆盖正常首页缓存。
      for (let attempt = 0; attempt < 3; attempt++) {
        summoner = await lcu.lcuRequest('GET', '/lol-summoner/v1/current-summoner');
        if (isReadySummoner(summoner)) break;
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 250));
      }
      lcuWs.connect();
      if (!isReadySummoner(summoner)) {
        return { connected: true, summoner: null, summonerReady: false, error: '客户端玩家档案尚未就绪' };
      }
      return { connected: true, summoner, summonerReady: true };
    } catch (err) { return { connected: false, error: err.message }; }
  })();
  try {
    const data = await lcuStatusInFlight;
    lcuStatusCache = { t: Date.now(), data };
    return data;
  } finally { lcuStatusInFlight = null; }
}

ipcMain.handle('lcu:reset', async () => {
  lcuStatusCache = { t: 0, data: null };
  lcuStatusInFlight = null;
  lcuWs.disconnect();
  lcu.reset();
  return true;
});

// 白名单之外再加路径规范化校验: 拒绝 ..、//、%2e 等形式, 防止前缀匹配被
// "/lol-summoner/v1/current-summoner/../../lol-logout" 这类路径穿越绕过。
const LCU_DEBUG = process.env.PORO_LCU_DEBUG === '1';
function isSafeLcuPath(p) {
  if (typeof p !== 'string' || !p || p.length > 512) return false;
  if (p.includes('..') || p.includes('//') || p.includes('\\') || /%2e/i.test(p)) return false;
  return LCU_PREFIXES.some(prefix => p === prefix || p.startsWith(prefix));
}

ipcMain.handle('lcu:request', async (e, method, urlPath, body) => {
  if (clientReadOnly && method !== 'GET') {
    try { recordLcuAudit({ method, path: urlPath, status: 403, blocked: true, reason: readOnlyMessage }); } catch (err) {}
    return { __error: readOnlyMessage, httpStatus: 403 };
  }
  // The main window uses just two grant operations. Keep the rest of this service unavailable.
  const deskGrant = e.sender === mainWindow?.webContents && typeof urlPath === 'string' && (
    (method === 'GET' && urlPath === '/lol-rewards/v1/grants?status=PENDING_SELECTION') ||
    (method === 'POST' && /^\/lol-rewards\/v1\/grants\/[a-zA-Z0-9_:-]{1,160}\/select$/.test(urlPath) &&
      body?.grantId === urlPath.split('/')[4] && Array.isArray(body.selections) && body.selections.length > 0 &&
      body.selections.every(id => typeof id === 'string' && /^[a-zA-Z0-9_:-]{1,160}$/.test(id))));
  if (!deskGrant && !isSafeLcuPath(urlPath)) {
    return { __error: 'LCU 路径不在白名单内' };
  }
  if (!['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) return { __error: '方法不允许' };
  try {
    if (LCU_DEBUG) console.log('[LCU-IPC]', method, urlPath, body ? JSON.stringify(body).substring(0, 300) : '(no body)');
    const result = await lcu.lcuRequest(method, urlPath, body);
    try {
      if (method !== 'GET') recordLcuAudit({
        method, path: urlPath,
        status: result && result.httpStatus != null ? result.httpStatus : (result && result.__error ? 400 : 200),
        blocked: false
      });
    } catch (auditErr) {}
    lcuWs.connect();
    return result;
  } catch (err) { return { __error: err.message }; }
});

// 按精确名字查全部 Riot ID (Riot Client 的别名服务): 只输名字就能列出该名字下
// 所有 Tag, 用于"陌生玩家不用输完整 Tag"。名字做长度/字符上限校验, 防止被当成
// 任意 URL 透传 (路径固定, 只有 gameName 进 query)。
ipcMain.handle('player:aliasLookup', async (e, gameName) => {
  const name = typeof gameName === 'string' ? gameName.trim() : '';
  if (!name || name.length > 64) return { ok: false, list: [], error: '名字为空或过长' };
  try {
    // aliasLookupEx 把"通道没通"和"没有这个人"分开返回, 渲染层据此给不同文案
    return await riotClient.aliasLookupEx(name);
  } catch (err) {
    return { ok: false, list: [], error: err.message };
  }
});

// 一批 puuid → 名字#Tag (Riot Client nameset 接口, 任意大区都有效)。
// 用于: PUUID 直查、跨区档案补名 (SGP 对外区账号只回 unnamed:true)。
ipcMain.handle('player:namesets', async (e, puuids) => {
  try {
    return await riotClient.namesetsByPuuidsEx(puuids);
  } catch (err) {
    return { ok: false, map: {}, error: err.message };
  }
});

ipcMain.handle('game-settings:capture-full', async () => {
  try { return gameSettings.capture(await lcu.getGameConfigDir(), USER_DATA); }
  catch (error) { logErr('[GS FULL] capture failed: ' + error.message); return { ok: false, error: error.message }; }
});
ipcMain.handle('game-settings:apply-full', async () => {
  try {
    if (clientReadOnly) return { ok: false, error: readOnlyMessage };
    const version = clientWriteVersion;
    const dir = await lcu.getGameConfigDir();
    if (clientReadOnly || clientWriteVersion !== version) return { ok: false, error: readOnlyMessage };
    const result = gameSettings.apply(dir, USER_DATA);
    logErr(`[GS FULL] applied files=${result.fileCount} settings=${result.settingCount} dir=${result.configDir}`);
    return result;
  } catch (error) { logErr('[GS FULL] apply failed: ' + error.message); return { ok: false, error: error.message }; }
});
ipcMain.handle('game-settings:full-status', async () => gameSettings.status(USER_DATA));
ipcMain.handle('game-settings:verify-full', async () => {
  try { return gameSettings.verify(await lcu.getGameConfigDir(), USER_DATA); }
  catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('game-settings:clear-full', async () => {
  try { return gameSettings.clear(USER_DATA); }
  catch (error) { return { ok: false, error: error.message }; }
});

// 渲染层兜底轮询上报的阶段变化 (WS 不可用时快捷键仍能联动)
let lastReportedPhase = null;
const lastHotkeyDispatchAt = {};
let hotkeyPoller = null;   // 按当前阶段懒建, 见 syncHotkeys()
let activeHotkeyActions = new Set();   // 当前阶段真正注册/轮询的动作

// ---------- 自定义热键 (工具箱改键, 存 poro-config.json 的 hotkey_* 键) ----------
// 动作 → 生效阶段: 对局键只在对局内注册, 分工表只发选人聊天所以只在 ChampSelect 注册。
// 拆开是为了不在桌面/大厅误触 (Ctrl+Shift+D 在桌面按下去不该弹"只在选人阶段可用")。
const hotkeyManager = require('./hotkey-manager');
const HOTKEY_DEFAULTS = Object.freeze({ f6: 'F6', f7: 'F7', f8: 'F8', f9: 'F9', f10: 'Ctrl+F10', f11: 'F11', mark: 'Ctrl+Shift+M', duty: 'Ctrl+Shift+D' });
const HOTKEY_ACTIONS = Object.freeze({
  f6: '强化识别 (海克斯三选一重扫)',
  f7: 'KDA 简报 · 己方',
  f8: 'KDA 简报 · 敌方',
  f9: '对局战报浮窗开关',
  f10: '聊天弹幕 · 打字输入',
  f11: '战报浮窗交互与布局调整',
  mark: '标记本局时刻',
  duty: '分工表 · 一键发到选人聊天'
});
const HOTKEY_PHASES = Object.freeze({
  f6: ['InProgress'],
  f7: ['InProgress'],
  f8: ['InProgress'],
  f9: ['InProgress'],
  f10: ['InProgress'],
  f11: ['InProgress'],
  mark: ['InProgress'],
  duty: ['ChampSelect']
});
let hotkeyBindings = Object.assign({}, HOTKEY_DEFAULTS);
let hotkeyParsed = buildHotkeyParsed();
let hotkeyPhase = null;   // 最近一次阶段 (hotkey:set 改键后按它重新注册)

function buildHotkeyParsed() {
  const out = {};
  for (const [action, combo] of Object.entries(hotkeyBindings)) {
    const parsed = hotkeyManager.parse(combo);
    if (parsed) out[action] = parsed;
  }
  return out;
}

function hotkeyActionsForPhase(phase) {
  if (!phase) return [];
  return Object.keys(hotkeyParsed).filter(action => (HOTKEY_PHASES[action] || []).includes(phase));
}

function registerHotkeys(actions) {
  const results = {};
  for (const action of actions) {
    const parsed = hotkeyParsed[action];
    if (!parsed) continue;
    try { results[action] = globalShortcut.isRegistered(parsed.accelerator) || globalShortcut.register(parsed.accelerator, () => dispatchHotkey(action, 'electron')); }
    catch (e) { results[action] = false; }
  }
  return results;
}

function unregisterHotkeys() {
  for (const parsed of Object.values(hotkeyParsed)) {
    try { if (globalShortcut.isRegistered(parsed.accelerator)) globalShortcut.unregister(parsed.accelerator); } catch (e) {}
  }
}

// 阶段切换 / 改键后统一走这里: 先全部注销, 再只注册当前阶段该生效的动作。
// 轮询器也按同一份动作集合重建, 避免选人阶段还在轮询 F6-F11 (或反之)。
function syncHotkeys(phase) {
  hotkeyPhase = phase || null;
  if (hotkeyPoller) { try { hotkeyPoller.stop(); } catch (e) {} }
  unregisterHotkeys();
  const wanted = hotkeyActionsForPhase(hotkeyPhase);
  activeHotkeyActions = new Set(wanted);
  if (!wanted.length) { hotkeyPoller = null; return { reg: {}, pollStarted: false }; }
  const keys = {};
  for (const action of wanted) {
    const parsed = hotkeyParsed[action];
    if (parsed) keys[action] = parsed.mods.length ? { vk: parsed.vk, mods: parsed.mods } : parsed.vk;
  }
  hotkeyPoller = hotkeyPollerFactory.createNativePoller(
    (action) => dispatchHotkey(action, 'win32-poll'),
    logErr,
    { keys }
  );
  const reg = registerHotkeys(wanted);
  const pollStarted = hotkeyPoller.start();
  return { reg, pollStarted };
}

ipcMain.handle('hotkey:set', async (e, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return { ok: false, error: '无效来源' };
  const action = String(payload?.action || '');
  if (!Object.prototype.hasOwnProperty.call(HOTKEY_ACTIONS, action)) return { ok: false, error: '未知功能' };
  const parsed = hotkeyManager.parse(String(payload?.combo || ''));
  if (!parsed) return { ok: false, error: '无法识别的组合 (字母/数字需要带 Ctrl、Alt 或 Shift)' };
  const clash = Object.entries(hotkeyBindings).find(([act, combo]) => act !== action && hotkeyManager.normalize(combo) === parsed.display);
  if (clash) return { ok: false, error: '与「' + (HOTKEY_ACTIONS[clash[0]] || clash[0]) + '」的键位重复' };
  hotkeyBindings[action] = parsed.display;
  hotkeyParsed = buildHotkeyParsed();
  syncHotkeys(hotkeyPhase);
  logErr('[HOTKEY] ' + action + ' -> ' + parsed.display + ' (phase=' + (hotkeyPhase || '-') + ')');
  return { ok: true, display: parsed.display };
});

ipcMain.handle('hotkey:getAll', async (e) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return { bindings: {}, actions: {} };
  return { bindings: Object.assign({}, hotkeyBindings), actions: Object.assign({}, HOTKEY_ACTIONS) };
});

ipcMain.on('phase:report', (e, phase) => {
  if (fromMainPage(e)) handlePhaseChange(phase);
});

function dispatchHotkey(action, source) {
  if (!activeHotkeyActions.has(action)) return;
  const now = Date.now();
  if (now - (lastHotkeyDispatchAt[action] || 0) < 250) return;
  lastHotkeyDispatchAt[action] = now;
  if (action === 'duty') {
    // 分工表只能发到选人聊天, 内容与发送逻辑都在渲染层 (要 PoroDuty + LCU 会话识别)
    logErr('[SHORTCUT] duty fired source=' + source + ' -> DutyChat(ChampSelect)');
    sendToWindow('shortcut:duty', true);
  } else if (action === 'f7') {
    logErr('[SHORTCUT] F7 fired source=' + source + ' -> KDABriefing(ally)');
    sendToWindow('shortcut:kda', true);
  } else if (action === 'f8') {
    logErr('[SHORTCUT] F8 fired source=' + source + ' -> KDABriefing(enemy)');
    sendToWindow('shortcut:kda', false);
  } else if (action === 'f6') {
    logErr('[SHORTCUT] F6 fired source=' + source + ' -> AugmentRecognition');
    sendToWindow('shortcut:augment', true);
  } else if (action === 'f9') {
    logErr('[SHORTCUT] F9 fired source=' + source + ' -> GameLiveBoard');
    toggleGameLiveWindow();
  } else if (action === 'f10') {
    // Ctrl+F10: 只负责"呼出输入", 不做开关切换 —— electron 和 win32 轮询会对同一次
    // 物理按键各报一次, 切换式会把状态抵消成"按了没反应" (1.5.36 实测)。退出靠 Esc/发送/失焦。
    logErr('[SHORTCUT] Ctrl+F10 fired source=' + source + ' -> ChatTranslateInput');
    setGameTranslateInput(true);
  } else if (action === 'mark') {
    sendToWindow('shortcut:moment', true);
  } else if (action === 'f11') {
    // F11: 让对局浮窗短暂可点, 用来点敌方技能开始倒计时 (平时保持穿透)
    logErr('[SHORTCUT] F11 fired source=' + source + ' -> GameLiveCdInteractive');
    toggleGameLiveCdInteractive();
  }
}

// ---------- 对局战报浮窗 (F9 呼出, 点击穿透, 贴游戏窗口右侧居中) ----------
// 数据由主窗口的实时对局页在 InProgress 期间推送 (game-live:push), 主进程缓存
// 最近一份; F9 只是显示/隐藏这个缓存, 数据拉取逻辑完全复用 live.js。
let gameLiveWindow = null;
let gameLivePayload = { players: [], ddragonVersion: '' };
// 本局实时区块 (经济/对位/成装提示). 与上面的战绩数据分开存,
// 因为两者推送节奏不同: 战绩是选人后一次推送, 这里是每 4 秒刷新一次。
let gameLiveBoard = null;
let gameLiveVisible = false;
const studioControls=require('./studio-controls');
const hudPath=path.join(USER_DATA,'battle-layout.json');
let hudLayout=studioControls.settings(null);
try {hudLayout=studioControls.settings(JSON.parse(fs.readFileSync(hudPath,'utf8')));}catch{}
function saveHudLayout(next) {
  const clean=studioControls.settings(next);
  const temp=hudPath+'.tmp';
  try {
    fs.writeFileSync(temp,JSON.stringify(clean));
    fs.renameSync(temp,hudPath);
    hudLayout=clean;return true;
  } catch {return false;}
}
function gameLiveMetrics() {
  let game=null, display=null;
  try {game=winRect.getLeagueGameRect();} catch {}
  try {display=game?electronScreen.getDisplayMatching(game):electronScreen.getPrimaryDisplay();} catch {}
  return studioControls.measure(display?.workArea||{x:0,y:0,width:1280,height:720},game,display?.scaleFactor,
    gameLiveCdInteractive?{...hudLayout,compact:false}:hudLayout);
}
let targetBounds=null, hudArea=null;
function applyHudBounds(win,metrics){
  targetBounds=metrics.bounds;hudArea=metrics.area;
  win.setBounds(targetBounds);
  win.webContents.setZoomFactor(metrics.scale);
}
function rememberHudPosition(win){
  if(win!==gameLiveWindow||!gameLiveCdInteractive||!gameLiveVisible||win.isDestroyed()||!hudArea)return;
  const b=win.getBounds();
  if(targetBounds&&Math.abs(targetBounds.x-b.x)<=1&&Math.abs(targetBounds.y-b.y)<=1)return;
  if(!saveHudLayout(studioControls.moved(hudLayout,hudArea,b))){
    win.webContents.send('game-live:feedback','位置未能保存');
  }
  targetBounds=b;
}
function fromActiveHud(e){
  return gameLiveVisible&&gameLiveCdInteractive&&hotkeyPhase==='InProgress'&&gameLiveWindow&&
    !gameLiveWindow.isDestroyed()&&gameLiveWindow.webContents===e.sender;
}
// Preview state is local to the main window until the user selects Apply.
ipcMain.handle('game-live:preferences',(e,next,original)=>{
  if(!fromMainPage(e))return false;
  if(next==null)return hudLayout;
  if(!original||JSON.stringify(studioControls.settings(original))!==JSON.stringify(hudLayout))return {changed:true};
  if(!Number.isFinite(next.zoom)||!Number.isFinite(next.opacity)||
      ![next.x,next.y].every(v=>v===null||Number.isFinite(v))||typeof next.compact!=='boolean')return false;
  if(!saveHudLayout(next))return false;
  if(gameLiveVisible&&gameLiveWindow&&!gameLiveWindow.isDestroyed()){
    applyHudBounds(gameLiveWindow,gameLiveMetrics());pushGameLiveData();
  }
  return hudLayout;
});
ipcMain.handle('game-live:follow',(e,slot,scope)=>{
  if(!fromActiveHud(e)||!Number.isSafeInteger(slot)||!gameLivePayload.scope||
      gameLivePayload.scope!==scope||slot<0||slot>gameLivePayload.players.length)return false;
  sendToWindow('game-live:follow',{slot,scope});
  return true;
});
ipcMain.handle('game-live:layout',(e,action)=>{
  if(!fromActiveHud(e))return false;
  const change={smaller:{zoom:hudLayout.zoom-5},larger:{zoom:hudLayout.zoom+5},
    compact:{compact:true},full:{compact:false},
    dim:{opacity:hudLayout.opacity-5},bright:{opacity:hudLayout.opacity+5},left:{x:.025,y:.5},right:{x:.975,y:.5}};
  if(action!=='reset'&&!Object.hasOwn(change,action))return false;
  if(!saveHudLayout(action==='reset'?null:{...hudLayout,...change[action]}))return false;
  if(action!=='dim'&&action!=='bright')applyHudBounds(gameLiveWindow,gameLiveMetrics());
  return hudLayout;
});
ipcMain.handle('game-live:moment',e=>{
  if(!fromActiveHud(e))return false;
  dispatchHotkey('mark','hud');return true;
});
ipcMain.handle('game-live:moment-result',(e,msg)=>{
  if(!fromMainPage(e)||hotkeyPhase!=='InProgress'||typeof msg!=='string')return false;
  if(gameLiveVisible&&gameLiveWindow&&!gameLiveWindow.isDestroyed())gameLiveWindow.webContents.send('game-live:feedback',msg.slice(0,46));
  return true;
});
let playbackPending=false;
ipcMain.handle('studio:playback',async(e,cmd,time,length)=>{
  if (clientReadOnly && cmd !== 'read') return { ok: false, reason: 'error', error: readOnlyMessage };
  if(!fromMainPage(e)||playbackPending)return {error:'busy'};
  playbackPending=true;
  try{return await studioControls.control(cmd,time,length);}
  finally{playbackPending=false;}
});


function pushGameLiveData() {
  if (!gameLiveWindow || gameLiveWindow.isDestroyed()) return;
  try { gameLiveWindow.webContents.send('game-live:data', { ...gameLivePayload, layout:hudLayout, keys: { show:hotkeyBindings.f9, use:hotkeyBindings.f11, mark:hotkeyBindings.mark } }); } catch (e) {}
}

function pushGameLiveBoard() {
  if (!gameLiveWindow || gameLiveWindow.isDestroyed()) return;
  try { gameLiveWindow.webContents.send('game-live:board', gameLiveBoard); } catch (e) {}
}

// ---------- 对局内技能计时 (F11) ----------
// 浮窗平时点击穿透 (不能挡视线/不能误点), 只有按 F11 才短暂变成可点,
// 让用户点敌方技能开始倒计时; 12 秒无操作由浮窗自己退回穿透态。
let gameLiveCd = { rows: [] };
let gameLiveCdInteractive = false;
let hudEscapePoller = null;

// The HUD is intentionally non-focusable. Observe only Esc during interaction,
// without registering a global accelerator that would swallow the game's key.
function watchHudEscape(active) {
  if (!active) {
    hudEscapePoller?.stop();
    hudEscapePoller = null;
    return;
  }
  if (hudEscapePoller) return;
  const poller = hotkeyPollerFactory.createNativePoller(() => {
    if (hudEscapePoller === poller && gameLiveCdInteractive) setGameLiveCdInteractive(false);
  }, logErr, { keys: { escape: 0x1b }, intervalMs: 8, detectShortPress: true });
  if (poller.start()) hudEscapePoller = poller;
}

function pushGameLiveCd() {
  if (!gameLiveWindow || gameLiveWindow.isDestroyed()) return;
  try { gameLiveWindow.webContents.send('game-live:cd', gameLiveCd); } catch (e) {}
}

function setGameLiveCdInteractive(on) {
  const want = !!on && gameLiveVisible && hotkeyPhase === 'InProgress' &&
    !!gameLiveWindow && !gameLiveWindow.isDestroyed();
  gameLiveCdInteractive = want;
  watchHudEscape(want);
  if (!gameLiveWindow || gameLiveWindow.isDestroyed()) return;
  try {
    gameLiveWindow.setIgnoreMouseEvents(!want, { forward: !want });
    gameLiveWindow.webContents.send('game-live:cd-interactive', want);
    if(gameLiveVisible&&hudLayout.compact)applyHudBounds(gameLiveWindow,gameLiveMetrics());
    if (want) gameLiveWindow.moveTop();
  } catch (e) { logErr('[GAME CD] interactive failed: ' + e.message); }
}

function toggleGameLiveCdInteractive() {
  if (!gameLiveVisible) toggleGameLiveWindow();
  setGameLiveCdInteractive(!gameLiveCdInteractive);
}

function createGameLiveWindow() {
  if (gameLiveWindow && !gameLiveWindow.isDestroyed()) return gameLiveWindow;
  gameLiveWindow = new BrowserWindow(Object.assign(gameLiveMetrics().bounds, {
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    focusable: false,
    alwaysOnTop: true,
    title: 'Poro 对局战报',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: !rendererCompatActive,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js'),
      devTools: !app.isPackaged
    }
  }));
  gameLiveWindow.setAlwaysOnTop(true, 'screen-saver');
  gameLiveWindow.setIgnoreMouseEvents(true, { forward: false });
  try { gameLiveWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) {}
  gameLiveWindow.loadFile(path.join(__dirname, '..', 'renderer', 'game-live.html'));
  gameLiveWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  gameLiveWindow.webContents.on('did-finish-load', () => {
    if (gameLiveVisible && hud === gameLiveWindow && !hud.isDestroyed()) {
      // Navigation can reset the zoom applied before loadFile completed.
      // Start with the same scale and hit targets as subsequent layout changes.
      applyHudBounds(hud, gameLiveMetrics());
      pushGameLiveData(); pushGameLiveBoard(); pushGameLiveCd();
      setGameLiveCdInteractive(gameLiveCdInteractive);
    }
  });
  gameLiveWindow.webContents.on('did-fail-load', (e, code, desc) => logErr('[GAME LIVE LOAD FAILED] ' + code + ' ' + desc));
  trackIdleWindow(gameLiveWindow);
  const hud=gameLiveWindow;
  hud.on('moved',()=>rememberHudPosition(hud));
  gameLiveWindow.on('closed', () => {
    if (gameLiveWindow !== hud) return;
    gameLiveWindow = null;
    gameLiveVisible = false;
    setGameLiveCdInteractive(false);
  });
  return gameLiveWindow;
}

function toggleGameLiveWindow() {
  try {
    if (gameLiveVisible) {
      gameLiveVisible = false;
      setGameLiveCdInteractive(false);
      if (gameLiveWindow && !gameLiveWindow.isDestroyed() && gameLiveWindow.isVisible()) gameLiveWindow.hide();
      return;
    }
    const metrics = gameLiveMetrics();
    createGameLiveWindow();
    applyHudBounds(gameLiveWindow,metrics);
    gameLiveWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    gameLiveWindow.setIgnoreMouseEvents(true, { forward: false });
    gameLiveCdInteractive = false;
    gameLiveVisible = true;
    gameLiveWindow.show();
    try { gameLiveWindow.moveTop(); } catch (e) {}
    pushGameLiveData();
    pushGameLiveBoard();
    pushGameLiveCd();
    try { gameLiveWindow.webContents.send('game-live:cd-interactive', false); } catch (e) {}
  } catch (error) { logErr('[GAME LIVE] toggle failed: ' + error.message); }
}

function hideGameLiveWindow() {
  gameLiveVisible = false;
  setGameLiveCdInteractive(false);
  if (gameLiveWindow && !gameLiveWindow.isDestroyed() && gameLiveWindow.isVisible()) gameLiveWindow.hide();
}

function boundedCount(n, max=999) {
  return Number.isFinite(+n) ? Math.min(max, Math.max(0, Math.round(+n))) : 0;
}
// A request only asks the main UI for the current player's builds. The overlay
// cannot choose a game, player, service or client action through this channel.
let gameBuildRequest = 0, lastBuildRequestAt = 0;
ipcMain.handle('game-live:build-request', e => {
  if (!gameLiveVisible || !gameLiveCdInteractive || hotkeyPhase !== 'InProgress' ||
      !gameLiveWindow || gameLiveWindow.isDestroyed() || e.sender !== gameLiveWindow.webContents ||
      !mainWindow || mainWindow.isDestroyed() || Date.now()-lastBuildRequestAt < 1200) return false;
  lastBuildRequestAt = Date.now();
  sendToWindow('game-live:build-request', ++gameBuildRequest);
  return true;
});
ipcMain.handle('game-live:build-result', (e, id, data) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender !== mainWindow.webContents ||
      !gameLiveWindow || gameLiveWindow.isDestroyed() || id !== gameBuildRequest || hotkeyPhase !== 'InProgress') return false;
  const routes = (Array.isArray(data?.routes) ? data.routes : []).slice(0,3).map(route=>({
    label:String(route?.label || '').slice(0,16), active:!!route?.active,
    items:(Array.isArray(route?.items) ? route.items : []).slice(0,7).map(it=>({
      id:boundedCount(it?.id,999999), name:String(it?.name || '').slice(0,24),
      gold:boundedCount(it?.gold,99999), summary:String(it?.summary || '').slice(0,140)
    })).filter(it=>it.id>0)
  })).filter(route=>route.items.length);
  gameLiveWindow.webContents.send('game-live:build-result', {
    champion:String(data?.champion || '').slice(0,24), real:!!data?.real,
    championKey:String(data?.championKey || '').replace(/[^0-9a-z]/ig,'').slice(0,32), routes
  });
  return true;
});
ipcMain.handle('game-live:push', async (e, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return false;
  const p = payload || {};
  gameLivePayload = {
    scope: boundedCount(p.scope,2147483647),
    follow: boundedCount(p.follow,12),
    nextItem: String(p.nextItem||'').slice(0,36),
    routeKey: String(p.routeKey||'').slice(0,32),
    owned: (Array.isArray(p.owned)?p.owned:[]).slice(0,10).map(id=>boundedCount(id,999999)).filter(Boolean),
    ddragonVersion: String(p.ddragonVersion || '').replace(/[^0-9a-z._-]/gi, '').substring(0, 20),
    updatedAt: Date.now(),
    players: (Array.isArray(p.players) ? p.players : [])
      .filter(it => it && typeof it === 'object')
      .slice(0, 12)
      .map(it => ({
        team: Number(it.team) === 200 ? 200 : 100,
        name: String(it.name || '未知').substring(0, 24),
        champKey: String(it.champKey || '').replace(/[^0-9A-Za-z._-]/g, '').substring(0, 32),
        champName: String(it.champName || '').substring(0, 16),
        isSelf: !!it.isSelf,
        isBot: !!it.isBot,
        games: Math.max(0, Math.min(99, Number(it.games) || 0)),
        wins: Math.max(0, Math.min(99, Number(it.wins) || 0)),
        k: Number(it.k) || 0, d: Number(it.d) || 0, a: Number(it.a) || 0,
        flash: String(it.flash || '').substring(0, 8),
        premade: String(it.premade || '').substring(0, 8),
        rank: String(it.rank || '').substring(0, 16),
        recent: (Array.isArray(it.recent) ? it.recent : []).slice(0,10).map(r => ({
          key: String(r?.key || '').replace(/[^a-z0-9]/ig, '').slice(0,32),
          champion: String(r?.champion || '').slice(0,18),
          mode: String(r?.mode || '').slice(0,14), same: !!r?.same, win: !!r?.win,
          k: boundedCount(r?.k), d: boundedCount(r?.d), a: boundedCount(r?.a),
          cs: boundedCount(r?.cs, 5000), dur: boundedCount(r?.dur, 36000)
        })),
        dataReady: !!it.dataReady
      }))
  };
  if (gameLiveVisible) pushGameLiveData();
  return true;
});

// 本局实时区块: 经济/对位/成装. 浮窗只做纯渲染, 所有数值在这里过一遍范围校验,
// 避免渲染层算出 NaN/Infinity 之类的东西直接把浮窗布局搞崩。
// 技能计时: 主窗口把"敌方 5 人的技能 + 基础 CD"推上来, 浮窗自己持有倒计时状态
ipcMain.handle('game-live:push-cd', async (e, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return false;
  const p = payload || {};
  gameLiveCd = {
    updatedAt: Date.now(),
    rows: (Array.isArray(p.rows) ? p.rows : []).slice(0, 5).map(r => ({
      key: String(r && r.key || '').substring(0, 64),
      name: String(r && r.name || '').substring(0, 24),
      champName: String(r && r.champName || '').substring(0, 16),
      champKey: String(r && r.champKey || '').replace(/[^0-9A-Za-z._-]/g, '').substring(0, 32),
      spells: (Array.isArray(r && r.spells) ? r.spells : []).slice(0, 2).map(s => ({
        slot: s && s.slot === 'F' ? 'F' : 'D',
        name: String(s && s.name || '').substring(0, 16),
        cd: Math.max(0, Math.min(600, Number(s && s.cd) || 0)) || null
      })),
      ult: { name: 'R', cd: Math.max(0, Math.min(300, Number(r && r.ult && r.ult.cd) || 0)) || null }
    }))
  };
  if (gameLiveVisible) pushGameLiveCd();
  return true;
});

// 浮窗自己报告"可点模式结束" (Esc 或空闲超时), 主进程负责把穿透还回去
ipcMain.handle('game-live:cd-interactive', async (e, on) => {
  if (!gameLiveWindow || gameLiveWindow.isDestroyed() || e.sender.id !== gameLiveWindow.webContents.id) return false;
  setGameLiveCdInteractive(!!on);
  return true;
});

ipcMain.handle('game-live:board', async (e, payload) => {  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return false;
  const p = payload || {};
  if (p.clear) {
    gameLiveBoard = null;
  } else {
    const num = (v, min, max) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return 0;
      return Math.min(max, Math.max(min, n));
    };
    const mu = p.matchup && typeof p.matchup === 'object' ? p.matchup : null;
    gameLiveBoard = {
      gameTime: Math.round(num(p.gameTime, 0, 36000)),
      leadPct: Math.round(num(p.leadPct, -100, 100)),
      allyValue: Math.round(num(p.allyValue, 0, 9999999)),
      enemyValue: Math.round(num(p.enemyValue, 0, 9999999)),
      matchup: mu ? {
        pos: String(mu.pos || '').substring(0, 4),
        diff: Math.round(num(mu.diff, -999999, 999999)),
        selfCs: Math.round(num(mu.selfCs, 0, 9999)),
        oppCs: Math.round(num(mu.oppCs, 0, 9999))
      } : null,
      spike: String(p.spike || '').substring(0, 40),
      updatedAt: Date.now()
    };
  }
  pushGameLiveBoard();
  return true;
});

// ---------- 分享卡保存 (渲染层拼好 HTML, 主进程离屏渲染后截图存 PNG) ----------
// 卡片样式写在 renderer/css 里，这里把应用 CSS 一起注入离屏页面。
// 之前只传卡片 HTML，导出的图是没有任何样式的裸排版 —— 样式全在外部样式表里。
let SHARE_CARD_CSS = null;
// 内联图片后的卡片 HTML 上限。旧值 500KB 会被"图多的局"撞破 (实测 520KB),
// 导致同样操作一半成功一半失败。8MB 足够容纳 60+ 张重编码图。
const SHARE_CARD_MAX_HTML = 8 * 1024 * 1024;
// 分享卡最大渲染高度 (逻辑像素)。战报卡约 412, 生涯海报满量约 2700;
// 实测 4000 高度窗口 capturePage 仍完整 (1020x6000), 这里留到 6000 做硬上限。
const SHARE_CARD_MAX_H = 6000;
function shareCardCss() {
  if (SHARE_CARD_CSS !== null) return SHARE_CARD_CSS;
  let out = '';
  // 顺序必须与 index.html 的 <link> 一致，否则后加载的档位令牌会覆盖前面
  for (const f of ['style.css', 'extras.css', 'dark.css', 'premium.css', 'ui-polish.css']) {
    try { out += fs.readFileSync(path.join(__dirname, '..', 'renderer', 'css', f), 'utf8') + '\n'; } catch (e) {}
  }
  SHARE_CARD_CSS = out;
  return out;
}

// 复用同一个离屏窗口来渲染所有分享卡。
// 实测 (Electron 44 / 本机): 「新建 → destroy → 再新建」时第二次 loadURL 稳定报
// ERR_FAILED, 而且整个进程随后退出 —— 这正是用户看到的"第一张卡能出、之后开始失败"。
// 同一个窗口反复 loadURL 连测 4 次全部正常, 所以改成常驻复用, 不再每次销毁。
let shareCardWin = null;

function dropShareCardWin() {
  const win = shareCardWin;
  shareCardWin = null;
  try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) {}
}

let _lastShareCardUse = Date.now();
function acquireShareCardWin(w, h, dark) {
  _lastShareCardUse = Date.now();
  if (shareCardWin && shareCardWin.isDestroyed()) shareCardWin = null;
  if (shareCardWin) {
    try {
      const [cw, ch] = shareCardWin.getContentSize();
      if (cw !== w || ch !== h) shareCardWin.setContentSize(w, h);
    } catch (e) { /* 尺寸没设上也不影响 capturePage 的 clip 裁剪 */ }
    return shareCardWin;
  }
  const win = new BrowserWindow({
    width: w, height: h, show: false, frame: false, transparent: false,
    // 底色只是窗口创建时的空白填充。明暗主题完全由页面里的 reset 背景决定,
    // 所以深色卡片不需要重建窗口 —— 之前"主题变了就重建"正好踩回 ERR_FAILED 那个坑。
    backgroundColor: dark ? '#14151a' : '#fafafa', resizable: false, skipTaskbar: true,
    // 1.6.81: javascript 打开只是为了「问一句排完版没有 / 内容到底多高」(见 waitShareCardReady)。
    // 卡片的 CSP 是 default-src 'none', 文档里的脚本照样跑不起来, 注入走的 executeJavaScript
    // 不受页面 CSP 限制 —— 安全性没有变化。
    // 1.7.34: 离屏窗口 show:false, 默认会被 Chromium 隐藏页节流(timer 降到 1s、rAF 可能暂停),
    // 表现为 ready timeout 甚至 executeJavaScript 一直不返回 → 预览永远「正在生成图片…」。
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, javascript: true, backgroundThrottling: false }
  });
  // 1.6.79: BrowserWindow 构造时的 height 会被主屏 workArea 高度夹住 (本机 920 逻辑像素,
  // 用户 DPI 1.5 时 1784px 的生涯海报被压到 857 → capturePage 只截到上半截, 复制出来只剩一部分)。
  // 构造后必须显式 setContentSize 才能突破 workArea 限制, 拿到完整长图。
  try { win.setContentSize(w, h); } catch (e) {}
  win.on('closed', () => { if (shareCardWin === win) shareCardWin = null; });
  shareCardWin = win;
  return win;
}

// 战报/周报卡: 只做离屏渲染成 PNG, 不弹保存框 —— 先把图给渲染层预览, 用户点「保存到…」再落盘。
// 旧实现是渲染完直接 showSaveDialog(默认桌面), 用户看不到要存的是什么, 体感上就是"点一下直接跳文件夹"。
//
// 1.6.81: 「海报底部一片空白」的根因 —— 截图截早了。
// 1.6.80 为了提速把固定等待从 600ms 压到 260ms, 但卡片上的图全是内联 dataURL (满量海报 80 多张、
// HTML 约 1MB), 260ms 时页面经常还没排完版: capturePage 拿到的是半张画面, 上半截正常、下半截
// 直接是窗口底色 (#fafafa/浅色主题), 粘出来就是底部一大片空白。
// 现在改成问页面「排完没有」(waitShareCardReady), 再问一句「实际多高」(shareCardHeightInPage),
// 按实测高度重设窗口后截图 —— 既不会截早留白, 也不会像 1.6.80 之前那样把长图截掉一块。
// 页面自己报「排完了没有」: readyState 完成 + 所有 <img> 落地 + 两帧 rAF。
// 预算 1.2s —— 卡片上的图都是内联 dataURL, 正常几十毫秒就齐; 真遇上挂住的图宁可少两个
// 图标先出图, 也不能让「复制」卡两秒多 (1.6.80 的固定 260ms 就是太短, 才有半张图)。
const SHARE_CARD_READY_BUDGET = 1200;
const SHARE_CARD_READY_JS = '(function(){return new Promise(function(resolve){'
  + 'var t0=Date.now(),budget=' + SHARE_CARD_READY_BUDGET + ',done=false;'
  + 'function fin(){if(done)return;done=true;resolve(true);}'
  + 'function tick(){'
  + 'if(done)return;'
  + 'var imgs=document.images||[],pending=0,i;'
  + 'for(i=0;i<imgs.length;i++){if(!imgs[i].complete)pending++;}'
  + 'var ready=document.readyState==="complete"&&pending===0;'
  + 'if(ready||Date.now()-t0>budget){'
  + 'requestAnimationFrame(function(){requestAnimationFrame(fin);});'
  + 'setTimeout(fin,120);return;}'   // 隐藏窗口 rAF 可能被暂停: 用定时器兜底, 保证一定 resolve
  + 'setTimeout(tick,25);'
  + '}'
  + 'tick();'
  + 'setTimeout(fin,' + (SHARE_CARD_READY_BUDGET + 500) + ');'   // 整体兜底, 绝不让主进程无限等
  + '});})()';

async function waitShareCardReady(win) {
  const budget = new Promise(resolve => setTimeout(() => resolve('timeout'), SHARE_CARD_READY_BUDGET + 600));
  const hit = await Promise.race([
    win.webContents.executeJavaScript(SHARE_CARD_READY_JS, true).then(() => 'ready', () => 'ready'),
    budget
  ]).catch(() => 'timeout');
  if (hit !== 'ready') logErr('[SHARE CARD] ready timeout');
  return hit === 'ready';
}

// 页面自己报内容高度: 海报取 .pp-wrap 的盒子 (渲染层量的是同一个), 其余卡片取滚动高度。
// 返回 0 表示问不出来 (页面没排完 / 注入失败), 调用方退回渲染层给的估计值。
// 1.7.34: 加超时竞速 —— 离屏渲染层若卡住, executeJavaScript 会永远不返回, 把整次导出卡死。
async function shareCardHeightInPage(win) {
  try {
    const timeout = new Promise(resolve => setTimeout(() => resolve(0), 900));
    const ask = win.webContents.executeJavaScript(
      '(function(){var wrap=document.querySelector(".pp-wrap");'
      + 'if(wrap){return Math.ceil(wrap.getBoundingClientRect().height);}'
      + 'var d=document.documentElement,b=document.body;'
      + 'return Math.ceil(Math.max(d?d.scrollHeight:0,b?b.scrollHeight:0));})()', true)
      .then(v => Math.ceil(Number(v) || 0)).catch(() => 0);
    const n = await Promise.race([ask, timeout]);
    return n > 0 ? n : 0;
  } catch (e) { return 0; }
}

async function renderShareCardPng(html, width, height, opts) {
  const w = Math.max(200, Math.min(1600, Number(width) || 460));
  // 1.6.80: 生涯海报是长图, 上限原来写死 2400 —— 满量内容 (10 英雄/10 装备/10 海克斯)
  // 实测就有 2394, 局数多的账号直接超出去, capturePage 只能截到 2400, 粘出来就是
  // "底部缺一块" (实测用户那张图正好 680x2400 等比缩放, 就是被这里夹的)。
  // 实测 4000 高度窗口 setContentSize 正常, capturePage 返回 1020x6000 且底部像素完整,
  // 所以把上限抬到 6000 (满量海报约 2700, 留足余量)。
  const rawH = Number(height) || 760;
  const h = Math.max(200, Math.min(SHARE_CARD_MAX_H, rawH));
  if (rawH > SHARE_CARD_MAX_H) {
    logErr('[SHARE CARD] height clamped ' + Math.round(rawH) + ' -> ' + SHARE_CARD_MAX_H);
  }
  // 上限 8MB: 卡片上的图全部内联成 dataURL 后, 单张 460x412 的战报卡实测约 200~520KB
  // (18 张图), 原来卡在 500KB 会让"图多的局"随机失败 —— 表现为有的局能出图、有的局
  // 直接弹"内容无效"。这里只防呆, 不是安全边界 (html 由本应用渲染层生成)。
  if (typeof html !== 'string' || !html.length) throw new Error('内容无效');
  if (html.length > SHARE_CARD_MAX_HTML) {
    throw new Error('卡片内容过大 (' + Math.round(html.length / 1024) + 'KB)');
  }
  const o = (opts && typeof opts === 'object') ? opts : {};
  const dark = o.theme === 'dark';
  // 1.7.22: 分享卡也要跟随「标准 / 分析台」风格。离屏窗口只注入五份 CSS，
  // 其中 style.css / premium.css 已有 body.akari-mode 令牌，所以这里把类带上即可。
  const akari = o.style === 'akari';
  const bodyCls = [dark ? 'dark' : '', akari ? 'akari-mode' : ''].filter(Boolean).join(' ');
  const pageBg = akari ? (dark ? '#15181f' : '#f4f2ec') : (dark ? '#14151a' : '#fafafa');
  let win = null;
  try {
    win = acquireShareCardWin(w, h, dark);
    // 渲染层只允许引用 ddragon 图片; html 由本应用渲染层生成, 再包一层基础 CSP。
    // body 在应用里是 grid 布局（左侧导航占一列），离屏窗口里必须重置成块级，
    // 否则卡片会被挤进第一列、右半边被裁掉。
    const reset = '<style>html,body{margin:0!important;padding:0!important;display:block!important;'
      + 'grid-template-columns:none!important;background:' + pageBg + '!important;overflow:hidden}</style>';
    const wrapped = '<!DOCTYPE html><html><head><meta charset="UTF-8">'
      + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data: https://ddragon.leagueoflegends.com https://raw.communitydragon.org">'
      + '<style>' + shareCardCss() + '</style>' + reset
      + '</head><body class="' + bodyCls + '">' + html + '</body></html>';
    // data URL 长度随样式表变大（当前约 310KB）。超过 1.2MB 时 Chromium 会拒绝加载，
    // 所以先落一个临时文件再 loadFile，两条路都带同样的 CSP。
    const url = 'data:text/html;charset=utf-8,' + encodeURIComponent(wrapped);
    if (url.length > 1200000) {
      const tmp = path.join(app.getPath('temp'), 'poro-share-' + Date.now() + '.html');
      fs.writeFileSync(tmp, wrapped, 'utf8');
      try { await win.loadFile(tmp); } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
    } else {
      await win.loadURL(url);
    }
    // 1.6.81: 等页面真正排完版再截 (原来是固定 260ms, 满量海报常常来不及)。
    await waitShareCardReady(win);
    // 以页面实测高度为准: 渲染层量的是应用窗口里的高度, 离屏窗口的排版可能略有出入,
    // 偏小会把长图截掉一块, 偏大就在底部留一片底色 —— 只有页面自己报的数是对的。
    let targetH = h;
    const realH = await shareCardHeightInPage(win);
    if (realH && Math.abs(realH - targetH) > 2) {
      targetH = Math.max(200, Math.min(SHARE_CARD_MAX_H, realH));
      logErr('[SHARE CARD] height fix ' + h + ' -> ' + targetH);
      try { win.setContentSize(w, targetH); } catch (e) { logErr('[SHARE CARD] resize failed: ' + e.message); }
      // 改完窗口尺寸必须给合成器一拍, 否则会拿到改尺寸之前那一帧 (又是半张图)。
      await new Promise(resolve => setTimeout(resolve, 120));
      try { win.webContents.invalidate(); } catch (e) {}
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    // 系统没给到这个高度 (屏幕限制 / 被夹住) 时, 只截窗口内那一段 —— 宁可少 1~2px 底边,
    // 也不能再让下面整片填底色。
    let winH = targetH;
    try { winH = win.getContentSize()[1] || targetH; } catch (e) {}
    const capH = Math.max(200, Math.min(targetH, winH));
    if (capH + 4 < targetH) logErr('[SHARE CARD] window too short ' + winH + ' < ' + targetH);
    const image = await Promise.race([
      win.webContents.capturePage({ x: 0, y: 0, width: w, height: capH }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('capturePage timeout')), 6000))
    ]);
    return image.toPNG();
  } catch (err) {
    // 窗口已经不可用 (渲染进程崩过 / 被系统回收): 丢掉它, 下次重建。
    // 不丢的话后续每次都会在同一具尸体上失败, 直到用户重启客户端。
    dropShareCardWin();
    throw err;
  }
  // 注意: 这里不再 finally-destroy。窗口留着重用, 原因见 acquireShareCardWin 的注释。
}

const SHARE_CARD_MAX_DATA_URL = 32 * 1024 * 1024;   // 防呆: 正常截图几百 KB
function shareCardBufferOf(dataUrl) {
  const s = String(dataUrl || '');
  if (!s.startsWith('data:image/png;base64,')) return null;
  if (s.length > SHARE_CARD_MAX_DATA_URL) return null;
  try { return Buffer.from(s.slice('data:image/png;base64,'.length), 'base64'); } catch (e) { return null; }
}
function shareCardFileName(opts) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const prefix = ((typeof o.prefix === 'string' && o.prefix.trim()) ? o.prefix.trim() : 'Poro战报')
    .replace(/[\\/:*?"<>|]/g, '').slice(0, 20) || 'Poro';
  return prefix + '-' + new Date().toISOString().slice(0, 10) + '.png';
}

// 所有战报卡导出串行排队。两个理由:
//   1) 连点「卡」会同时开两个离屏窗口, 本机实测第二个稳定 ERR_FAILED —— 这是"有的局
//      生成失败"的第二个来源, 与图片体积无关。
//   2) 每次导出都要注入 300KB 样式并解码十几张图, 并发只会互相拖慢。
let shareCardChain = Promise.resolve();
function enqueueShareCard(fn) {
  const run = shareCardChain.then(fn, fn);   // 前一个失败也必须继续, 否则队列永久卡死
  shareCardChain = run.then(() => {}, () => {});
  return run;
}

ipcMain.handle('share-card:render', async (e, html, width, height, opts) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return { __error: '无效来源' };
  try {
    const png = await enqueueShareCard(() => renderShareCardPng(html, width, height, opts || {}));
    return { ok: true, dataUrl: 'data:image/png;base64,' + png.toString('base64') };
  } catch (error) {
    logErr('[SHARE CARD] render failed: ' + error.message);
    return { __error: error.message };
  }
});

ipcMain.handle('share-card:save', async (e, dataUrl, opts) => {
  if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return { __error: '无效来源' };
  try {
    const buf = shareCardBufferOf(dataUrl);
    if (!buf || !buf.length) return { __error: '图片数据无效' };
    const o = (opts && typeof opts === 'object') ? opts : {};
    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
      title: (typeof o.saveTitle === 'string' && o.saveTitle.trim()) ? o.saveTitle.trim().slice(0, 40) : '保存分享图片',
      defaultPath: path.join(app.getPath('pictures') || app.getPath('desktop'), shareCardFileName(o)),
      filters: [{ name: 'PNG 图片', extensions: ['png'] }]
    });
    if (canceled || !filePath) return { canceled: true };
    fs.writeFileSync(filePath, buf);
    return { ok: true, filePath };
  } catch (error) {
    logErr('[SHARE CARD] save failed: ' + error.message);
    return { __error: error.message };
  }
});

// 注意: 这里曾经有个「分享卡复制」IPC 通道, 用主进程的 writeImage 写图片, 1.6.49 删掉了 ——
// Electron 44 起主进程 clipboard 模块改成 Promise 化的 read()/write() 语义,
// 写图片/读图片/写 Buffer 的旧方法全部移除 (has() 变成 Promise), 而 write() 只接受
// ClipboardItem 数组、主进程又没有全局 ClipboardItem, 这条路在主进程根本走不通。
// 图片复制改到渲染层用 Chromium 的 navigator.clipboard.write 完成, 见 battle-card.js copyImage()。

// 主进程阶段联动: Electron 注册为第一通道，Win32 GetAsyncKeyState 为游戏吞键时的第二通道。
// Only release inactive secondary windows. Never reload the user's active page.
const idleWindows = new WeakMap();
const IDLE_PHASES = new Set(['None', 'Lobby', 'EndOfGame']);
function collectIdleWindows(now = Date.now()) {
  const quiet = IDLE_PHASES.has(lastReportedPhase);
  const windows = [overlayWindow, bpOverlayWindow, augmentOverlayWindow, gameLiveWindow, gameTranslateWindow];
  for (const win of windows) {
    if (!win || win.isDestroyed()) continue;
    if (!quiet || win.isVisible() || win.webContents.isLoading()) {
      idleWindows.delete(win);
      continue;
    }
    if (!idleWindows.has(win)) {
      idleWindows.set(win, now);
      continue;
    }
    if (now - idleWindows.get(win) >= 10 * 60000) {
      idleWindows.delete(win);
      win.destroy();
    }
  }
  if (quiet && shareCardWin && !shareCardWin.isDestroyed() && !shareCardWin.webContents.isLoading() &&
      now - _lastShareCardUse >= 10 * 60000) dropShareCardWin();
}
function trackIdleWindow(win) {
  win.on('show', () => idleWindows.delete(win));
  win.on('hide', () => idleWindows.set(win, Date.now()));
}
function startMemoryGuard() {
  let highSamples = 0;
  const timer = setInterval(() => {
    try {
      collectIdleWindows();
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const rendererPid = mainWindow.webContents.getOSProcessId();
      const metrics = app.getAppMetrics().find(p => p.pid === rendererPid);
      const rssMiB = (metrics?.memory?.workingSetSize || 0) / 1024;
      highSamples = rssMiB >= 512 ? highSamples + 1 : 0;
      if (highSamples === 3) logErr('[MEM GUARD] sustained renderer RSS ' + Math.round(rssMiB) + ' MiB');
    } catch (err) { logErr('[MEM GUARD] ' + err.message); }
  }, 2 * 60000);
  timer.unref?.();
}

function handlePhaseChange(phase) {
  if (typeof phase !== 'string' || !phase || phase === lastReportedPhase) return;
  lastReportedPhase = phase;
  try {
    if (!IDLE_PHASES.has(phase)) collectIdleWindows();
    if (phase !== 'ChampSelect' && overlayWindow && !overlayWindow.isDestroyed()) {
      overlayVisible = false;
      overlayWindow.hide();
    }
    if (phase === 'GameStart' || phase === 'InProgress') {
      ensureAugmentOcrWorker();
      ensureChatOcrWorker();
    } else {
      stopAugmentOcrWorker();
      stopChatOcrWorker();
    }
    // 热键按阶段分组: 对局键只在 InProgress, 分工表只在 ChampSelect (见 HOTKEY_PHASES)
    const hotkeyPhaseNow = (phase === 'InProgress' || phase === 'ChampSelect') ? phase : null;
    const hot = syncHotkeys(hotkeyPhaseNow);
    if (hotkeyPhaseNow) {
      const fmt = (act) => (hotkeyBindings[act] || act) + '=' + (hot.reg[act] ? 'ok' : 'x');
      const missing = Object.keys(hot.reg).filter(a => !hot.reg[a]);
      logErr('[SHORTCUT] register phase=' + hotkeyPhaseNow + ' ' + Object.keys(hotkeyParsed).filter(a => activeHotkeyActions.has(a)).map(fmt).join(' ') + (missing.length ? ' (注册失败项由 Win32轮询接管)' : ''));
      logErr('[HOTKEY POLL] available=' + hotkeyPoller.available + ' running=' + hotkeyPoller.isRunning() + ' started=' + hot.pollStarted);
    } else {
      logErr('[SHORTCUT] unregistered (phase=' + phase + ')');
    }
    if (phase !== 'InProgress') {
      if (augmentOverlayWindow && !augmentOverlayWindow.isDestroyed()) augmentOverlayWindow.hide();
      hideGameTranslateWindow();
      hideGameLiveWindow();
      if (!['ChampSelect','GameStart','Reconnect'].includes(phase)) {
        gameLivePayload = { players: [], ddragonVersion: '' };
        gameLiveBoard = null;
        gameLiveCd = { rows: [] };
        gameBuildRequest++;
        pushGameLiveData(); pushGameLiveBoard(); pushGameLiveCd();
      }
    }
  } catch (e) { logErr('[SHORTCUT] ' + e.message); }
}

function sendToWindow(channel, data) {
  try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data); } catch (e) {}
}

// ---------- Live Client Data (对局内) ----------
ipcMain.handle('live:gameData', async () => {
  try {
    return await lcu.liveRequest('/liveclientdata/allgamedata');
  } catch (err) { return { __error: err.message }; }
});
ipcMain.handle('live:playerlist', async () => {
  try {
    return await lcu.liveRequest('/liveclientdata/playerlist');
  } catch (err) { return { __error: err.message }; }
});
// 对局事件流接口在 1.5.82 随解说模式一起删掉了 (事件播报是它唯一的消费者)。
// 对局提示只需要 allgamedata, 走 live:gameData。

// ---------- 系统 ----------
// 修复客户端窗口: 走 win-rect (koffi 直调 user32), 与贴边读矩形共用同一套类名与 DPI 处理。
// 旧实现用 PowerShell FindWindow("RiotWindowClass") —— 那个类名只在进游戏后存在,
// 客户端平时是 RCLIENT, 所以按钮永远报"未找到客户端窗口"。
ipcMain.handle('system:fixWindow', async () => {
  if (clientReadOnly) return { ok: false, reason: 'error', error: readOnlyMessage };
  const W = 1280, H = 720;
  try {
    const { screen } = require('electron');
    // 按客户端当前所在显示器居中; 窗口被拖出屏幕时 getDisplayMatching 会返回最近的那块
    const cur = winRect.getLeagueClientRect();
    const disp = (cur && screen.getDisplayMatching({ x: cur.x, y: cur.y, width: cur.width, height: cur.height }))
      || screen.getPrimaryDisplay();
    const area = disp.workArea;
    const target = {
      x: Math.round(area.x + Math.max(0, (area.width - W) / 2)),
      y: Math.round(area.y + Math.max(0, (area.height - H) / 2)),
      width: W,
      height: H
    };
    const r = winRect.setClientBounds(target);
    if (!r) return { ok: false, reason: 'bad-rect', error: 'calc' };
    if (r.ok) return { ok: true, className: r.className, before: r.before, after: r.after };
    // 失败时把"为什么"一起带回去 —— 用户只看得到一行红字, 我们看不到他的屏幕,
    // 窗口枚举结果 / koffi 加载错误 / Win32 错误码是唯一能远程定位的线索。
    const probe = r.reason === 'not-found'
      ? { candidates: (r.candidates || []).slice(0, 6), total: (r.candidates || []).length }
      : null;
    return {
      ok: false,
      reason: r.reason || 'denied',
      err: r.err || 0,
      className: r.className || null,
      before: r.before || null,
      probe,
      loadError: winRect.loadError() || null,
      available: winRect.isAvailable()
    };
  } catch (e) {
    console.error('[fix-window]', e && e.message);
    return { ok: false, reason: 'error', error: String((e && e.message) || e) };
  }
});

// ---------- 剪贴板写入 (对局内简报复制) ----------
// 强化图标 (包内 png) -> dataURL: 战报卡离屏渲染用, 不依赖外网
ipcMain.handle('augment:icon-data', async (e, ids) => {
  const out = {};
  try {
    const fsMod = require('fs');
    const pathMod = require('path');
    const dir = pathMod.join(__dirname, '..', 'renderer', 'assets', 'aug');
    for (const raw of (Array.isArray(ids) ? ids : []).slice(0, 24)) {
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) continue;
      const file = pathMod.join(dir, id + '.png');
      try {
        const buf = fsMod.readFileSync(file);
        if (buf.length) out[id] = 'data:image/png;base64,' + buf.toString('base64');
      } catch (err) { /* 缺文件就交给前端回退外链 */ }
    }
  } catch (err) { /* ignore */ }
  return out;
});

ipcMain.handle('clipboard:write', async (e, text) => {
  try {
    const { clipboard } = require('electron');
    // Electron 44 里 writeText 返回 Promise, 不 await 的话写失败会变成未捕获拒绝
    // (以前同步版本吞掉异常, 现在会刷一屏 UnhandledPromiseRejection)。
    await clipboard.writeText(String(text || '').substring(0, 10000));
    return true;
  } catch (err) { return false; }
});

// ---------- 游戏内聊天预填 (Win32 SendInput, 不自动按最终 Enter) ----------
function runGameChatInput(text, activate, submit) {
  if (clientReadOnly) return Promise.resolve({ ok: false, error: readOnlyMessage });
  const message = String(text || '').trim().substring(0, 1000);
  if (!message) return { ok: false, error: '简报内容为空' };
  const helper = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'main', 'native', 'PoroInput.exe')
    : path.join(__dirname, 'native', 'PoroInput.exe');
  if (!fs.existsSync(helper)) return { ok: false, error: '游戏输入组件缺失' };
  return new Promise(resolve => {
    execFile(helper, [Buffer.from(message, 'utf8').toString('base64'), activate ? '1' : '0', submit ? '1' : '0'], {
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 16 * 1024,
      encoding: 'buffer'
    }, (error, stdout, stderr) => {
      const decode = value => {
        if (!Buffer.isBuffer(value)) return String(value || '');
        try { return new TextDecoder('utf-8', { fatal: true }).decode(value); }
        catch (e) { try { return new TextDecoder('gbk').decode(value); } catch (e2) { return value.toString('utf8'); } }
      };
      const output = decode(stdout).trim();
      if (!error && output === 'OK') return resolve({ ok: true, via: submit ? 'native-send' : 'native-input' });
      const raw = (decode(stderr) || error?.message || '输入失败').trim().substring(0, 240);
      // 未提权时 SendInput 会被 UIPI 拦掉, 只丢一个"SendInput错误 5"用户无从下手
      const detail = require('./elevation').explainGameInputError(raw);
      logErr('[GAME INPUT] ' + raw + (detail !== raw ? ' (elevated=' + require('./elevation').describe() + ')' : ''));
      resolve({ ok: false, error: detail });
    });
  });
}

ipcMain.handle('game:prefillChat', async (e, text, activate) => {
  return runGameChatInput(text, activate, false);
});

ipcMain.handle('game:sendChat', async (e, text, activate) => {
  return runGameChatInput(text, activate, true);
});

// ---------- 系统通知 (游戏中主窗口不可见时的反馈) ----------
ipcMain.on('app:notify', (e, payload) => {
  try {
    const { Notification } = require('electron');
    const title = String(payload?.title || 'Poro').substring(0, 80);
    const body = String(payload?.body || '').substring(0, 220);
    if (Notification.isSupported()) new Notification({ title, body }).show();
  } catch (e) {}
});

// 渲染层诊断日志 (写 crash.log)
ipcMain.on('app:debugLog', (e, msg) => logErr('[RENDERER] ' + String(msg || '').substring(0, 1000)));

ipcMain.handle('diag:recentLogs', async () => {
  try {
    if (!fs.existsSync(LOG_FILE)) return [];
    const stat = fs.statSync(LOG_FILE);
    const start = Math.max(0, stat.size - 64 * 1024);
    const fd = fs.openSync(LOG_FILE, 'r');
    const buffer = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    fs.closeSync(fd);
    const home = app.getPath('home').replace(/\\/g, '/');
    return buffer.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-60).map(line => line
      .replace(/\\/g, '/')
      .replaceAll(home, '<USER>')
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/ig, '<UUID>')
      .replace(/\b[A-Za-z0-9_-]{50,100}\b/g, '<ID>'));
  } catch (error) { return ['读取诊断日志失败: ' + error.message]; }
});

// ---------- SGP 服务器网关 (完整战绩) ----------
// 战绩分页缓存: 同一 puuid 的分页结果短时复用 (5 分钟), 避免"点别人→返回→再点"重复走网络;
// 按原始响应字节数限额 (原先只限 240 条, 每条是一整页原始战绩), 见 main/sgp-cache.js
const sgpHistoryCache = createSgpCache({ ttlMs: 5 * 60 * 1000, maxEntries: 240, maxBytes: 32 * 1024 * 1024 });
ipcMain.handle('sgp:matchHistory', async (e, platformId, puuid, startIndex, count, tag) => {
  if (!sgp.SGP_HOSTS[platformId]) return { __error: '不支持的大区: ' + platformId };
  const key = `${platformId}|${puuid}|${startIndex}|${count}|${tag || ''}`;
  const hit = sgpHistoryCache.get(key);
  if (hit !== undefined) return hit;
  try {
    const data = await sgp.matchHistory(platformId, puuid, startIndex, count, tag);
    if (!data.__error) sgpHistoryCache.set(key, data, sgp.responseBytes(data));
    return data;
  } catch (err) { return { __error: err.message }; }
});

// 对局结算后，新战绩通常需要几秒才写入 SGP。渲染层会短间隔重试；每次重试前
// 必须主动清掉该玩家的分页缓存，否则即使服务器已经入库仍会继续看到最多 5 分钟旧数据。
ipcMain.handle('sgp:invalidateMatchHistory', (e, puuid) => ({
  ok: true,
  removed: sgpHistoryCache.invalidatePuuid(puuid)
}));

// 一批 Riot ID 各自属于哪个大区: 8 个合区网关并行批量查, 每条只回 platformId/等级/头像。
// 别名服务是跨大区的, 不查这一下就无法告诉用户"同名 16 个里哪个是本区的"。
// platforms 可选: 只查指定大区 (搜索框选定大区时只发 1 条请求)。
// 不传 / 传空 = 问全部 8 个合区入口 (全部大区模式)。
ipcMain.handle('player:resolveRegions', async (e, puuids, platforms) => {
  if (!Array.isArray(puuids)) return { ok: false, map: {}, queried: [] };
  const list = puuids.filter(p => typeof p === 'string' && p && p.length <= 64).slice(0, 64);
  if (!list.length) return { ok: true, map: {}, queried: [] };
  const pids = Array.isArray(platforms)
    ? platforms.filter(p => typeof p === 'string' && sgp.SGP_HOSTS[p]).slice(0, 8)
    : [];
  try {
    const r = await sgp.resolveRegions(list, pids.length ? { platforms: pids } : undefined);
    return { ok: true, map: r.map, queried: r.queried };
  } catch (err) { return { ok: false, map: {}, queried: [], error: err.message }; }
});

ipcMain.handle('sgp:summonerByPuuid', async (e, platformId, puuid) => {
  if (!sgp.SGP_HOSTS[platformId]) return { __error: '不支持的大区: ' + platformId };
  try {
    return await sgp.summonerByPuuid(platformId, puuid);
  } catch (err) { return { __error: err.message }; }
});

ipcMain.handle('sgp:gameSummary', async (e, platformId, gameId) => {
  if (!sgp.SGP_HOSTS[platformId]) return { __error: '不支持的大区: ' + platformId };
  try {
    return await sgp.gameSummary(platformId, gameId);
  } catch (err) { return { __error: err.message }; }
});

ipcMain.handle('sgp:gameDetails', async (e, platformId, gameId) => {
  if (!sgp.SGP_HOSTS[platformId]) return { __error: '不支持的大区: ' + platformId };
  try {
    return await sgp.gameDetails(platformId, gameId);
  } catch (err) { return { __error: err.message }; }
});

// ---------- 文件读写 (持久化配置, 白名单: 仅 userData 目录) ----------
const { createConfigStore, portableStore, readText, atomicWrite, MAX_BACKUP } = require('./config-store');
const configStore = createConfigStore(USER_DATA);
function fromMainPage(e) {
  return !!mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.id === e.sender.id;
}
ipcMain.handle('config:load', async e => {
  if (!fromMainPage(e)) return {status:'frozen',store:{}};
  try { return await configStore.load(); }
  catch (_) { logErr('[CONFIG] load failed'); return {status:'frozen',store:{}}; }
});
let pendingConfigWrites = 0;
async function persistChanges(e, changes) {
  if (!fromMainPage(e)) return false;
  pendingConfigWrites++;
  try { return await configStore.save(changes); }
  catch (err) { logErr('[CONFIG] write failed ' + (err.code || 'validation')); return false; }
  finally { pendingConfigWrites--; }
}
ipcMain.handle('config:save', persistChanges);
// Only the final dirty page unload waits for the serialized writer. Normal saves are asynchronous.
ipcMain.on('config:flush-before-unload', (e, changes) => {
  persistChanges(e, changes).then(ok => { e.returnValue = ok; }, () => { e.returnValue = false; });
});
const ALLOWED_USER_DATA_FILES = new Set(['jade-calib.json', 'hexdata.json', 'gs_lock.json', 'home-cache-0.json', 'home-cache-1.json']);
function isPathAllowed(p) {
  try {
    const resolved = path.resolve(p);
    const relative = path.relative(USER_DATA, resolved);
    return !path.isAbsolute(relative) && !relative.includes(path.sep) && ALLOWED_USER_DATA_FILES.has(relative);
  } catch (e) { return false; }
}

ipcMain.handle('fs:readFile', async (e, filePath) => {
  if (!isPathAllowed(filePath)) return null;
  try {
    if (fs.statSync(filePath).size > MAX_USER_FILE_BYTES) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) { return null; }
});

ipcMain.handle('fs:writeFile', async (e, filePath, content) => {
  if (!isPathAllowed(filePath)) return false;
  try {
    if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > MAX_USER_FILE_BYTES) return false;
    if (!fs.existsSync(USER_DATA)) fs.mkdirSync(USER_DATA, { recursive: true });
    // 先写临时文件再 rename, 进程被杀时不会留下半截 JSON (gamedata.js 同款做法)。
    const temp = filePath + '.tmp';
    fs.writeFileSync(temp, content, 'utf8');
    fs.renameSync(temp, filePath);
    return true;
  } catch (err) { return false; }
});

ipcMain.handle('diag:export', async (e, rendererReport) => {
  try {
    if (!mainWindow || mainWindow.isDestroyed() || e.sender.id !== mainWindow.webContents.id) return { __error: '无效的诊断导出来源' };
    // 报告由用户主动导出。仅附最近的强化识别裁图，便于定位“漏识别/识错卡面”；
    // 不包含令牌、完整 PUUID、AI Key 或任意用户目录路径。
    const safeReport = rendererReport && typeof rendererReport === 'object'
      ? JSON.parse(JSON.stringify(rendererReport)) : {};
    const attachments = [];
    const candidates = fs.existsSync(USER_DATA) ? fs.readdirSync(USER_DATA)
      .filter(name => /^augment-ocr-.*\.png$/i.test(name))
      .map(name => ({ name, path: path.join(USER_DATA, name), mtime: fs.statSync(path.join(USER_DATA, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime).slice(0, 3) : [];
    let attachmentBytes = 0;
    for (const file of candidates) {
      const size = fs.statSync(file.path).size;
      if (size > 1024 * 1024 || attachmentBytes + size > 3 * 1024 * 1024) continue;
      attachments.push({ name: file.name, mime: 'image/png', dataBase64: fs.readFileSync(file.path).toString('base64') });
      attachmentBytes += size;
    }
    const bundle = {
      kind: 'poro-diagnostics', version: 1, generatedAt: new Date().toISOString(),
      privacy: '已脱敏；可能包含最近三张强化卡区域截图，仅在你主动导出后生成。',
      report: safeReport, attachments
    };
    const content = JSON.stringify(bundle, null, 2);
    if (Buffer.byteLength(content, 'utf8') > MAX_USER_FILE_BYTES) return { __error: '诊断包过大，请清理旧识别截图后重试' };
    const chosen = await dialog.showSaveDialog(mainWindow, {
      title: '导出 Poro 诊断包',
      defaultPath: `Poro-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.poro-diagnostics.json`,
      filters: [{ name: 'Poro 诊断包', extensions: ['json'] }]
    });
    if (chosen.canceled || !chosen.filePath) return { canceled: true };
    fs.writeFileSync(chosen.filePath, content, 'utf8');
    return { ok: true, filePath: chosen.filePath, attachments: attachments.length };
  } catch (error) { return { __error: '导出失败: ' + error.message }; }
});

ipcMain.handle('backup:export', async (e, payload) => {
  try {
    if (!fromMainPage(e) || payload?.kind !== 'poro-backup') return { __error:'备份来源无效' };
    const {store, skipped, count, encounters} = portableStore(payload.store);
    const content = JSON.stringify({kind:'poro-backup', version:2, exportedAt:new Date().toISOString(), store});
    if (Buffer.byteLength(content) > MAX_BACKUP) return { __error:'备份数据过大' };
    const chosen = await dialog.showSaveDialog(mainWindow, {
      title: '导出 Poro 备份', defaultPath: `Poro-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'Poro 备份', extensions: ['json'] }]
    });
    if (chosen.canceled || !chosen.filePath) return { canceled: true };
    const name = path.resolve(chosen.filePath);
    const dataRoot = path.resolve(USER_DATA).toLowerCase() + path.sep;
    if (name.toLowerCase().startsWith(dataRoot)) return { __error:'请选择数据目录以外的备份位置' };
    await atomicWrite(name, content, MAX_BACKUP);
    return { ok:true, count, skipped, encounters, filePath:name };
  } catch (err) { return { __error: err.message }; }
});

ipcMain.handle('backup:import', async e => {
  if (!fromMainPage(e)) return { __error:'备份来源无效' };
  try {
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: '导入 Poro 备份', properties: ['openFile'], filters: [{ name: 'Poro 备份', extensions: ['json'] }]
    });
    if (chosen.canceled || !chosen.filePaths?.[0]) return { canceled: true };
    const filePath = chosen.filePaths[0];
    const payload = JSON.parse(await readText(filePath,MAX_BACKUP));
    if (payload?.kind !== 'poro-backup' || ![1,2].includes(payload.version)) return { __error:'备份格式或版本不受支持' };
    const {store, skipped, count, encounters} = portableStore(payload.store);
    return {ok:true, payload:{store}, count, skipped, encounters};
  } catch (err) { return { __error: '导入失败: ' + err.message }; }
});

ipcMain.handle('app:userData', async () => USER_DATA);

// 应用版本: 优先读包内 package.json (asar 内的才是真正部署的版本),
// 拿不到再退回 app.getVersion()。渲染层绝不要再硬编码版本号。
// ---------- 软件更新 (见 main/updater.js) ----------
// 检查 GitHub Releases → 用户点击下载 → 校验 sha256 → 用户点击安装。渲染层不能传入下载地址。
function checkInstallReady() {
  const win = mainWindow;
  return assertInstallReady({
    request: url => lcu.lcuRequest('GET', url),
    readSettings: async () => {
      if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) return null;
      return win.webContents.executeJavaScript(
        '({dirty:window.poroStoreBusy?.(),restoring:window.poroRestoreBusy?.(),density:window.poroDensityDirty?.()})'
      );
    },
    reportedPhase: () => lastReportedPhase,
    writing: () => pendingConfigWrites > 0 || win !== mainWindow || !win || win.isDestroyed() || win.webContents.isLoadingMainFrame()
  });
}
const appUpdater = createUpdater({
  getJson: httpGet,
  httpsGet: (url, headers) => new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.get({ hostname: u.hostname, port: 443, path: u.pathname + u.search, agent: httpsAgentFor(u.hostname), headers }, resolve);
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('下载超时')));
  }),
  currentVersion: () => { try { return JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')).version; } catch (e) { return app.getVersion(); } },
  // 版本判定: 优先读构建时写入 app.asar 内 package.json 的 buildEdition 标记,
  // 与"运行时是否提权"彻底解耦 —— 完整版 Poro.exe 是 asInvoker, 普通双击不提权,
  // 旧逻辑会把它误判成 limited, 导致点更新下载成受限包、游戏内热键失效。
  // 读不到标记的老包(1.7.30 及更早)维持旧行为, 保证向后兼容。
  edition: () => {
    try {
      const marked = require('./build-edition').readBuildEdition(app.getAppPath());
      if (marked === 'full' || marked === 'limited') return marked;
    } catch (e) {}
    try { return require('./elevation').isElevated() ? 'full' : 'limited'; } catch (e) { return 'full'; }
  },
  tmpDir: () => path.join(app.getPath('temp'), 'poro-update'),
  assertReady: checkInstallReady,
  spawnInstaller: file => new Promise((resolve, reject) => {
    const child = spawn(file, [], { detached: true, stdio: 'ignore' });
    child.once('spawn', () => { child.unref(); resolve(); });
    child.once('error', err => {
      logErr('[UPDATER] install spawn failed: ' + err.message);
      reject(new Error('安装程序未能启动，Poro 将继续运行'));
    });
  }),
  quit: () => { app.isQuitting = true; setTimeout(() => app.quit(), 300); }
});
function fromMainWindow(e) { return mainWindow && !mainWindow.isDestroyed() && e.sender.id === mainWindow.webContents.id; }
ipcMain.handle('update:check', async e => {
  if (!fromMainWindow(e)) return { __error: '调用来源无效' };
  try { return await appUpdater.check(); } catch (err) { return { __error: err.message }; }
});
ipcMain.handle('update:download', async e => {
  if (!fromMainWindow(e)) return { __error: '调用来源无效' };
  try {
    let lastSent = 0;
    await appUpdater.download(p => { const t = Date.now(); if (t - lastSent > 250) { lastSent = t; sendToWindow('update:progress', p); } });
    return { ok: true, info: appUpdater.status() };
  } catch (err) { return { __error: err.message }; }
});
ipcMain.handle('update:preflight', async e => {
  if (!fromMainWindow(e)) return { __error: '调用来源无效' };
  try { await checkInstallReady(); return { ok: true }; } catch (err) { return { __error: err.message }; }
});
ipcMain.handle('update:install', async e => {
  if (!fromMainWindow(e)) return { __error: '调用来源无效' };
  try { await appUpdater.install(); return { ok: true }; }
  catch (err) { return { __error: err.message, redownload: !appUpdater.status()?.downloaded }; }
});
ipcMain.handle('update:openPage', async e => {
  if (!fromMainWindow(e)) return { __error: '调用来源无效' };
  const info = appUpdater.status();
  if (!info || !/^https:\/\/github\.com\/121012445\/poro-assistant\/releases\//.test(info.pageUrl)) return { __error: '没有可打开的发布页' };
  try { await require('electron').shell.openExternal(info.pageUrl); return { ok: true }; } catch (err) { return { __error: err.message }; }
});

// 1.7.8: 通用外链 (仅 https; 精粹商城等网页商城入口用)
ipcMain.handle('app:openExternal', async (e, url) => {
  if (!fromMainWindow(e)) return { __error: '调用来源无效' };
  if (typeof url !== 'string' || !/^https:\/\/[^\s"'<>]+$/.test(url)) return { __error: '仅允许 https 外链' };
  try { await require('electron').shell.openExternal(url); return { ok: true }; }
  catch (err) { return { __error: err.message }; }
});

ipcMain.handle('app:version', async () => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'));
    if (pkg && pkg.version) return String(pkg.version);
  } catch (e) {}
  try { return String(app.getVersion()); } catch (e) { return 'unknown'; }
});

// ---------- 备战席"模拟点击"换人 (可选模式, 默认走 LCU 接口) ----------
// 渲染层给出目标英雄在可换列表中的 index/count 与校准区域; 这里算屏幕坐标并点击。
// 安全约束: ① 必须拿到客户端窗口矩形 ② 坐标必须落在窗口内 ③ 点击前激活客户端窗口。
// 点击后由渲染层用 LCU 只读接口确认是否真换到目标, 本 IPC 不假装成功。
ipcMain.handle('bench:click-slot', async (e, payload) => {
  if (clientReadOnly) return { ok: false, reason: 'error', error: readOnlyMessage };
  try {
    if (!mouseClick.available()) return { ok: false, reason: '当前环境不支持模拟点击' };
    const index = Number(payload?.index), count = Number(payload?.count);
    if (!Number.isInteger(index) || !Number.isInteger(count) || index < 0 || index >= count) {
      return { ok: false, reason: '无效的槽位参数' };
    }
    const rect = winRect.getLeagueClientRect();
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) {
      return { ok: false, reason: '未找到客户端窗口' };
    }
    const rel = benchLocate.slotCenter(index, count, payload?.area, Number(payload?.perRow) || 0);
    if (!rel) return { ok: false, reason: '槽位计算失败' };
    const dip = benchLocate.toScreen(rel, rect);
    if (!dip) return { ok: false, reason: '坐标换算失败' };
    // 二次校验: 屏幕坐标必须落在客户端窗口矩形内 (含 2px 容差)
    if (dip.x < rect.x - 2 || dip.x > rect.x + rect.width + 2 ||
        dip.y < rect.y - 2 || dip.y > rect.y + rect.height + 2) {
      return { ok: false, reason: '坐标越出客户端窗口' };
    }
    // DIP → 物理像素: SetCursorPos 吃物理坐标; 主进程 per-monitor aware。
    let phys = dip;
    try {
      const r = electronScreen.dipToScreenRect(null, { x: dip.x, y: dip.y, width: 1, height: 1 });
      if (r && Number.isFinite(r.x) && Number.isFinite(r.y)) phys = { x: r.x, y: r.y };
    } catch (e2) {}
    // 激活客户端窗口, 让点击落在正确目标上
    try { gtForeground.focusWindowClass('RCLIENT'); } catch (e3) {}
    const result = mouseClick.clickAt(phys.x, phys.y);
    return Object.assign({}, result, { dip, phys, area: rel });
  } catch (err) {
    return { ok: false, reason: String((err && err.message) || err) };
  }
});

// 模拟点击能力自检, 供设置页显示"可用/不可用"
ipcMain.handle('bench:click-status', async () => ({
  available: mouseClick.available(),
  window: (() => { try { return !!winRect.getLeagueClientRect(); } catch (e) { return false; } })()
}));

// 提权状态: 正式版与受限版(asInvoker)共用同一份代码, 界面上要能如实说明
// "游戏内热键/聊天预填为什么用不了", 否则用户只会看到一个 Win32 错误码。
ipcMain.handle('app:elevation', async () => {
  try {
    const elevated = require('./elevation').isElevated();
    return { elevated, inputInjectionAvailable: elevated === true };
  } catch (e) {
    return { elevated: null, inputInjectionAvailable: null };
  }
});

// ---------- 主进程设置 (托盘/自启) ----------
let mainSettings = { autoLaunch: false };
try {
  const s = JSON.parse(fs.readFileSync(path.join(USER_DATA, 'settings.json'), 'utf8'));
  Object.assign(mainSettings, s);
} catch (e) {}
function saveMainSettings() {
  try { fs.writeFileSync(path.join(USER_DATA, 'settings.json'), JSON.stringify(mainSettings, null, 2)); } catch (e) {}
}

ipcMain.handle('settings:get', async () => {
  mainSettings.autoLaunch = app.getLoginItemSettings().openAtLogin;
  return mainSettings;
});

ipcMain.handle('settings:autoLaunch', async (e, on) => {
  app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath });
  mainSettings.autoLaunch = !!on;
  saveMainSettings();
  return true;
});

const AI_CONFIG_FILE = path.join(USER_DATA, 'ai.json');

function resolveAiConfig(rawConfig) {
  const cfg = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  let apiKey = '';
  if (cfg.apiKeyEncrypted) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储当前不可用');
    apiKey = safeStorage.decryptString(Buffer.from(cfg.apiKeyEncrypted, 'base64'));
  } else if (typeof cfg.apiKey === 'string') {
    // 兼容旧版明文配置；读取成功后立即迁移为 Windows 加密存储。
    apiKey = cfg.apiKey;
    if (apiKey && safeStorage.isEncryptionAvailable()) {
      const migrated = {
        baseUrl: String(cfg.baseUrl || ''),
        model: String(cfg.model || 'glm-4-flash'),
        apiKeyEncrypted: safeStorage.encryptString(apiKey).toString('base64')
      };
      fs.writeFileSync(AI_CONFIG_FILE, JSON.stringify(migrated, null, 2), 'utf8');
    }
  }
  return { baseUrl: String(cfg.baseUrl || ''), model: String(cfg.model || 'glm-4-flash'), apiKey };
}

function readAiConfig() {
  const raw = JSON.parse(fs.readFileSync(AI_CONFIG_FILE, 'utf8'));
  return resolveAiConfig(raw);
}

ipcMain.handle('ai:getConfig', async () => {
  try {
    const cfg = readAiConfig();
    return { baseUrl: cfg.baseUrl, model: cfg.model, hasApiKey: !!cfg.apiKey };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { baseUrl: '', model: 'glm-4-flash', hasApiKey: false };
    return { __error: err.message };
  }
});

ipcMain.handle('ai:saveConfig', async (e, input) => {
  try {
    if (!safeStorage.isEncryptionAvailable()) return { __error: '系统安全存储不可用，未保存 API Key' };
    const baseUrl = String(input?.baseUrl || '').trim();
    const model = String(input?.model || 'glm-4-flash').trim() || 'glm-4-flash';
    let apiKey = String(input?.apiKey || '').trim();
    if (!apiKey) {
      try { apiKey = readAiConfig().apiKey; } catch (err) {}
    }
    if (!baseUrl || !apiKey) return { __error: '请填写接口地址和 API Key' };
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:') return { __error: 'AI 接口必须使用 HTTPS' };
    const stored = {
      baseUrl,
      model,
      apiKeyEncrypted: safeStorage.encryptString(apiKey).toString('base64')
    };
    fs.writeFileSync(AI_CONFIG_FILE, JSON.stringify(stored, null, 2), 'utf8');
    return { ok: true, baseUrl, model, hasApiKey: true };
  } catch (err) { return { __error: err.message }; }
});

// OpenAI 兼容地址补全: 域名/带版本前缀均可, 自动补 /chat/completions
function resolveChatUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { throw new Error('接口地址无效: ' + raw); }
  if (u.protocol !== 'https:') throw new Error('AI 接口必须使用 HTTPS');
  let path = u.pathname.replace(/\/+$/, '') || '';
  if (!/chat\/completions$/i.test(path)) {
    if (/\/v\d+[a-z]*$/i.test(path)) path += '/chat/completions';
    else path += '/v1/chat/completions';
  }
  return { hostname: u.hostname, port: u.port || 443, path: path + (u.search || '') };
}

// ---------- AI 复盘 (OpenAI 兼容接口) ----------
ipcMain.handle('ai:chat', async (e, messages) => {
  try {
    const cfg = readAiConfig();
    if (!cfg.apiKey || !cfg.baseUrl) return { __error: '未配置 AI 接口 (工具箱 → AI 复盘设置)' };
    if (!Array.isArray(messages) || messages.length === 0 || messages.length > 20) return { __error: 'AI 消息格式无效' };
    let totalChars = 0;
    const safeMessages = messages.map(message => {
      const role = ['system', 'user', 'assistant'].includes(message?.role) ? message.role : 'user';
      const content = String(message?.content || '').substring(0, 100000);
      totalChars += content.length;
      return { role, content };
    });
    if (totalChars > 200000) return { __error: 'AI 请求内容过大' };
    const target = resolveChatUrl(cfg.baseUrl);
    const body = JSON.stringify({ model: cfg.model || 'glm-4-flash', messages: safeMessages, temperature: 0.5 });
    const resp = await httpsPost(target.hostname, target.port, target.path, {
      'Authorization': 'Bearer ' + cfg.apiKey
    }, body, 90000);
    if (resp.error) {
      const msg = String(resp.error.message || JSON.stringify(resp.error));
      const status = resp.__httpStatus || 0;
      // 模型下线/改名是这类聚合服务最常见的原因: 直接把下一步动作写进报错里
      const modelIssue = /model/i.test(msg) && /(unavailable|not available|not found|not exist|does not exist|deprecated|invalid|no such|unknown|not supported|switch to another)/i.test(msg);
      return { __error: (status ? 'HTTP ' + status + ': ' : '') + msg
        + (modelIssue ? ' | 该模型可能已下线，点“拉取模型”换一个可用的' : '') };
    }
    if (resp.__httpStatus && resp.__httpStatus >= 400) {
      return { __error: 'HTTP ' + resp.__httpStatus + ': ' + JSON.stringify(resp).slice(0, 200) };
    }
    return resp;
  } catch (err) { return { __error: err.message }; }
});

// 拉取该接口的可用模型列表 (/v1/chat/completions -> /v1/models)
function resolveModelsUrl(raw) {
  const target = resolveChatUrl(raw);
  return {
    hostname: target.hostname,
    port: target.port || 443,
    path: target.path.replace(/\/chat\/completions(\?.*)?$/i, '/models')
  };
}

ipcMain.handle('ai:listModels', async () => {
  try {
    const cfg = readAiConfig();
    if (!cfg.apiKey || !cfg.baseUrl) return { __error: '未配置 AI 接口 (工具箱 → AI 复盘设置)' };
    const target = resolveModelsUrl(cfg.baseUrl);
    const resp = await new Promise(resolve => {
      let req;
      try {
        req = https.get({
          hostname: target.hostname, port: target.port, path: target.path, timeout: 20000,
          headers: { 'Authorization': 'Bearer ' + cfg.apiKey, 'Accept': 'application/json' }
        }, res => {
          // 同样先攒 Buffer 再整体解码 (模型列表里有中文厂商名, 逐片解码会乱码)
          const chunks = [];
          let bytes = 0;
          res.on('data', c => {
            bytes += c.length;
            if (bytes > 2 * 1024 * 1024) { req.destroy(); resolve({ status: 0, body: '模型列表响应过大' }); }
            else chunks.push(c);
          });
          res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', e => resolve({ status: 0, body: e.message }));
        req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: '请求超时' }); });
      } catch (e) { resolve({ status: 0, body: e.message }); }
    });
    let parsed = null;
    try { parsed = JSON.parse(resp.body); } catch (e) {}
    if (!parsed) return { __error: 'HTTP ' + resp.status + ': ' + String(resp.body || '').slice(0, 120) };
    if (parsed.error) return { __error: 'HTTP ' + resp.status + ': ' + String(parsed.error.message || JSON.stringify(parsed.error)) };
    const list = Array.isArray(parsed.data) ? parsed.data : (Array.isArray(parsed.models) ? parsed.models : []);
    const ids = list.map(m => String((m && (m.id || m.name)) || '')).filter(Boolean);
    if (!ids.length) return { __error: '该接口未返回模型列表 (HTTP ' + resp.status + ')' };
    return { models: ids };
  } catch (err) { return { __error: err.message }; }
});

// ---------- 托盘常驻 ----------
let tray = null;
function createTray() {
  const { Tray: TrayCls, nativeImage } = require('electron');
  const iconPath = APP_ICON_PNG;
  let img = nativeImage.createFromPath(iconPath);
  if (img.isEmpty()) img = nativeImage.createEmpty();
  tray = new TrayCls(img.resize({ width: 16, height: 16 }));
  tray.setToolTip('Poro');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } } },
    { label: 'KDA简报·发送己方', click: () => { logErr('[TRAY] KDA ally clicked'); sendToWindow('shortcut:kda', true); } },
    { label: 'KDA简报·发送敌方', click: () => { logErr('[TRAY] KDA enemy clicked'); sendToWindow('shortcut:kda', false); } },
    { label: '开机自启', type: 'checkbox', checked: mainSettings.autoLaunch, click: (mi) => { app.setLoginItemSettings({ openAtLogin: mi.checked, path: process.execPath }); mainSettings.autoLaunch = mi.checked; saveMainSettings(); } },
    { type: 'separator' },
    { label: '退出', click: () => { app.isQuitting = true; app.quit(); } }
  ]));
  tray.on('double-click', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });
}

if (hasSingleInstanceLock) {
  app.whenReady().then(() => {
    // GPU 特性状态要在 ready 之后才拿得到。显卡驱动异常是"装完闪退"的一大类原因,
    // 而这类问题在本机往往复现不出来 —— 记下这一行, 才能从对方的日志里看出来。
    try {
      const gpu = app.getGPUFeatureStatus();
      logErr('[GPU] ' + Object.entries(gpu).map(([k, v]) => k + '=' + v).join(' '));
    } catch (e) { logErr('[GPU] status unavailable: ' + e.message); }
    // 多显示器缩放比例不一致时, 游戏/客户端窗口坐标改按所在显示器换算 (见 win-rect.js configureDpi)
    if (process.platform === 'win32' && typeof electronScreen.screenToDipRect === 'function') {
      winRect.configureDpi({
        mixedDpi: () => new Set(electronScreen.getAllDisplays().map(d => d.scaleFactor)).size > 1,
        screenToDip: rect => electronScreen.screenToDipRect(null, rect)
      });
    }
    createWindow();
    try { startMemoryGuard(); } catch (e) { logErr('[MEM GUARD] start failed: ' + e.message); }
    // 托盘不是主窗口启动的必要条件；个别系统若托盘图标初始化失败，不应拖垮整个程序。
    try { createTray(); } catch (error) { logErr('[TRAY INIT FAILED] ' + formatError(error)); }
    lcuWs.attach(mainWindow);
    lcuWs.setPhaseHandler(handlePhaseChange);
    // 冒烟测试钩子: PORO_SMOKE=1 时自动退出
    if (process.env.PORO_SMOKE) setTimeout(() => app.quit(), 5000);
  }).catch(error => reportFatal('初始化失败', error));
}
app.on('window-all-closed', () => { app.quit(); });
app.on('before-quit', () => { app.isQuitting = true; });
app.on('will-quit', () => {
  // 只有页面确实加载成功才清理标记；启动中途退出会在下次自动启用软件渲染。
  if (startupComplete) { try { fs.unlinkSync(STARTUP_MARKER); } catch (e) {} }
  try { globalShortcut.unregisterAll(); } catch (e) {}
  try { hotkeyPoller.stop(); } catch (e) {}
  try { stopAugmentOcrWorker(); } catch (e) {}
  try { stopChatOcrWorker(); } catch (e) {}
  // 常驻的分享卡离屏窗口: 不主动销毁会让 will-quit 挂在这里
  try { dropShareCardWin(); } catch (e) {}
});
app.on('activate', () => { if (mainWindow) mainWindow.show(); });

// ---------- v1.8.0 可审计 / 兼容性哨兵 / opt-in 崩溃采集 ----------
const { WriteAudit, ContractProbe, buildDiagnosticBundle, redactText } = require('./audit');
const { CrashCollector } = require('./crash-report');
const sessionAudit = new WriteAudit(400);
const PRIVACY_PREFS = path.join(USER_DATA, 'privacy-prefs.json');
let lastContractProbe = null;
function readPrivacyPrefs() {
  try { return JSON.parse(fs.readFileSync(PRIVACY_PREFS, 'utf8')) || {}; } catch (e) { return {}; }
}
function writePrivacyPrefs(patch) {
  const next = { crashOptIn: false, ...readPrivacyPrefs(), ...patch };
  try { fs.mkdirSync(USER_DATA, { recursive: true }); fs.writeFileSync(PRIVACY_PREFS, JSON.stringify(next, null, 2), 'utf8'); } catch (e) {}
  return next;
}
function recordLcuAudit(entry) {
  sessionAudit.record({ ...entry, source: entry.source || 'lcu' });
}
const crashCollector = new CrashCollector({
  userData: USER_DATA,
  version: (() => { try { return require('./package.json').version; } catch (e) { return ''; } })(),
  isEnabled: () => !!readPrivacyPrefs().crashOptIn,
  getPhase: () => { try { return lastReportedPhase || ''; } catch (e) { return ''; } }
});
crashCollector.install();

ipcMain.handle('audit:list', async () => sessionAudit.list(100));
ipcMain.handle('audit:export', async () => sessionAudit.export());
ipcMain.handle('contract:probe', async () => {
  try {
    lastContractProbe = await ContractProbe.probe((m, p) => lcu.lcuRequest(m, p));
    return lastContractProbe;
  } catch (e) { return { checkedAt: new Date().toISOString(), passed: 0, total: 0, results: [], __error: e.message }; }
});
ipcMain.handle('contract:status', async () => lastContractProbe);
ipcMain.handle('privacy:prefs', async () => readPrivacyPrefs());
ipcMain.handle('privacy:set', async (e, patch) => writePrivacyPrefs(patch || {}));
ipcMain.handle('diag:bundle', async () => {
  try {
    const logs = fs.existsSync(LOG_FILE) ? fs.readFileSync(LOG_FILE, 'utf8').split('\n').filter(Boolean).slice(-80) : [];
    return buildDiagnosticBundle({
      version: crashCollector.version,
      audit: sessionAudit,
      contract: lastContractProbe,
      crashes: crashCollector.recent(30),
      logs,
      phase: (() => { try { return lastReportedPhase || ''; } catch (er) { return ''; } })()
    });
  } catch (e) { return { __error: e.message }; }
});
