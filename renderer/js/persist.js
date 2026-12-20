// 持久化存储 + 配置同步 + 对局看板增强
// 由 _debug_archive/split_renderer.py 从 app.js 抽出; 依赖 utils.js 与 app.js 里的全局函数,
// 因此 index.html 中必须排在 app.js 之前加载。

// ========== 持久化存储 (userData/poro-config.json, 首次运行自动从 localStorage 迁移) ==========
let _store = {};
let _storeTimer = null;
let _storeWriteFailedNotified = false;
// 1.6.82: 配置损坏且无有效备份时冻结自动写入 —— 宁可这次会话的设置不落盘,
// 也不能用一份只剩 localStorage 老键的空配置覆盖掉磁盘上的原始现场。
let _storeWriteFrozen = false;
function storePath() { return (window._userDataPath || '') + '/poro-config.json'; }
// 从字符串解析出合法配置对象; 失败返回 null。供主文件与 .bak 共用同一判据。
function parseStoreContent(content) {
  if (!content || typeof content !== 'string') return null;
  try {
    const parsed = JSON.parse(content);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
  } catch (e) { return null; }
}

// ---- 按账号隔离成长类数据的存储键 ----
// 背景: gameLedger / aiReview / 玩家记忆等原本是全局单键, 切到日服账号后仍读到国服积累的
// 历史数据。这里给"外服账号"的数据键加一个作用域后缀, 各账号互不干扰。
// 国服(HN1)和"账号信息未知"时返回空后缀 —— 沿用原键, 让已有的国服历史(台账/标记/遭遇)
// 原封不动保留在原键下, 无需迁移、零丢失风险。外服账号用 '@<平台>:<puuid前缀>' 隔离。
function currentAccountScope() {
  let puuid = '';
  try { const s = (window.poroSession && window.poroSession.snapshot) ? window.poroSession.snapshot() : null; puuid = s && s.accountPuuid ? s.accountPuuid : ''; } catch (e) {}
  puuid = puuid || window._myPuuid || '';
  if (!puuid) return '';
  // 平台判定: 优先用已识别的 cachedPlatformId(渲染时通常已就绪), 其次 poroSession,
  // 再退到按 puuid 记忆的平台。任一来源判定为国服(HN1)即走原键。
  let platform = '';
  try { if (typeof cachedPlatformId === 'string') platform = cachedPlatformId; } catch (e) {}
  if (!platform) { try { const s = window.poroSession && window.poroSession.snapshot ? window.poroSession.snapshot() : null; platform = s && s.platformId ? s.platformId : ''; } catch (e) {} }
  if (!platform) { try { const m = JSON.parse(localStorage.getItem('poro.playerPlatform.' + puuid) || 'null'); platform = m && m.platformId ? m.platformId : ''; } catch (e) {} }
  platform = String(platform).toUpperCase();
  if (!platform || platform === 'HN1') return '';
  return '@' + platform + ':' + String(puuid).slice(0, 16);
}
function accountStoreKey(base) { return base + currentAccountScope(); }
// 供成长页扫描 aiReview 前缀: 返回当前账号应扫描的键前缀。
// base 自带结尾冒号(如 'aiReview:'); 国服无作用域时原样返回, 外服在作用域后补 ':' 分隔 gameId。
function accountKeyPrefix(base) {
  const scope = currentAccountScope();
  return scope ? base + scope + ':' : base;
}
// 作用域变化时返回 true(首次调用也返回 true), 供页面在进入时判断是否要重载账号相关数据。
let _lastAccountScope = null;
function accountScopeChanged() {
  const cur = currentAccountScope();
  if (cur === _lastAccountScope) return false;
  _lastAccountScope = cur;
  return true;
}
async function loadStore() {
  let content = null;
  try { content = await lolAPI.readFile(storePath()); } catch (e) {}
  const parsed = parseStoreContent(content);
  if (parsed) { _store = parsed; return; }

  // 1.6.82: 主文件损坏/为空 —— 先看 .bak。旧实现把损坏原文写进 .bak,
  // 等于把唯一的恢复副本也毁掉, 然后走迁移写回空配置, 用户设置被整体清空。
  let bak = null;
  try { bak = await lolAPI.readFile(storePath() + '.bak'); } catch (e) {}
  const fromBak = parseStoreContent(bak);
  if (fromBak) {
    _store = fromBak;
    // 不立刻写回: 损坏的主文件留在原地当现场, 下次正常保存时自然覆盖。
    if (typeof toolMsg === 'function') {
      toolMsg('<span style="color:var(--warning)">配置读取失败，已从 poro-config.json.bak 恢复。</span>');
    }
    return;
  }

  // 主文件与备份都不可用: 只有"确实读到内容但解析失败"才算损坏。
  // content 为空是首次安装, 必须照常走迁移并落盘, 不能误冻结。
  if (content) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    try { await lolAPI.writeFile(storePath() + '.corrupt-' + stamp, content); } catch (e) {}
    _storeWriteFrozen = true;
    if (typeof toolMsg === 'function') {
      toolMsg('<span style="color:var(--negative)">配置损坏且备份不可用，已保留原始现场（poro-config.json.corrupt-*）；本次会话的设置不会保存，请勿关闭后指望恢复。</span>');
    }
  }

  // 迁移: 读取 localStorage 旧数据 (损坏时仅用于让本次会话能跑起来, 不写回磁盘)
  try {
    const keys = ['autoAccept', 'autoBPEnabled', 'autoBPHeroes', 'autoBPRules', 'autoRune', 'blacklist', 'encounters', 'playerMarks', 'gsLockOn', 'premadeNotify', 'theme', 'spellLockOn', 'spellLockIds'];
    for (const k of keys) {
      const v = localStorage.getItem(k);
      if (v !== null && v !== '') _store[k] = v;
    }
    scheduleStoreSave();
  } catch (e) {}
}
function storeGet(k) { return _store[k] !== undefined ? _store[k] : null; }
// 键名枚举：成长页要扫 aiReview:* 前缀的缓存，不能再靠固定 key 列表
function storeKeys() { return Object.keys(_store); }
function storeSet(k, v) { _store[k] = String(v); scheduleStoreSave(); }
function showStoreWriteError() {
  if (_storeWriteFailedNotified || typeof toolMsg !== 'function') return;
  _storeWriteFailedNotified = true;
  toolMsg('<span style="color:var(--negative)">配置写入失败，本次设置在重启后可能丢失。</span>');
}
function scheduleStoreSave() {
  clearTimeout(_storeTimer);
  if (_storeWriteFrozen) return;
  _storeTimer = setTimeout(async () => {
    try { await lolAPI.writeFile(storePath(), JSON.stringify(_store)); }
    catch (e) { showStoreWriteError(); }
  }, 400);
}

async function flushStoreSave() {
  clearTimeout(_storeTimer);
  if (_storeWriteFrozen) return false;
  try { return await lolAPI.writeFile(storePath(), JSON.stringify(_store)); }
  catch (e) { showStoreWriteError(); return false; }
}

// 关窗前若还有未落盘的防抖保存, 立即补发一次 (fire-and-forget, 不阻塞卸载)。
window.addEventListener('beforeunload', () => {
  if (!_storeTimer || _storeWriteFrozen) return;
  clearTimeout(_storeTimer);
  try { lolAPI.writeFile(storePath(), JSON.stringify(_store)); } catch (e) {}
});

// 单键安全解析: 一个键损坏只回退到默认值, 不再中断其后所有设置的恢复。
function safeParseStore(key, fallback, validate) {
  const raw = storeGet(key);
  if (raw == null) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (validate && !validate(parsed)) return fallback;
    return parsed;
  } catch (e) { return fallback; }
}

async function exportPoroBackup() {
  const result = await lolAPI.exportBackup({ kind: 'poro-backup', version: 1, exportedAt: new Date().toISOString(), store: { ..._store } });
  if (result?.ok) toolMsg('<span style="color:var(--positive)">备份已导出</span>');
  else if (!result?.canceled) toolMsg('<span style="color:var(--negative)">导出失败: ' + escapeHtml(result?.__error || '未知错误') + '</span>');
}

async function importPoroBackup() {
  const result = await lolAPI.importBackup();
  if (result?.canceled) return;
  if (!result?.ok) return toolMsg('<span style="color:var(--negative)">' + escapeHtml(result?.__error || '导入失败') + '</span>');
  const incoming = result.payload?.store;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return toolMsg('<span style="color:var(--negative)">备份内容无效</span>');
  // 导出侧是整个 _store, 导入白名单必须与实际写入的键保持一致,
  // 否则换机导入后这些设置会静默回默认。
  const allowed = new Set([
    'autoAccept', 'autoAcceptDelaySec', 'autoBPEnabled', 'autoBPHeroes', 'autoBPRules', 'autoRune',
    'blacklist', 'encounters', 'playerMarks', 'gsLockOn', 'premadeNotify', 'theme',
    'dutyLabels',
    'augmentJournal', 'autoHonor', 'autoReconnect', 'autoReturnLobby', 'autoReturnQueue',
    'benchAlert', 'benchOverlay', 'bpOverlay', 'chatLock', 'chatLockValue', 'chatStatusMessage',
    'benchSwapMode', 'benchClickArea', 'benchClickPerRow',
    'spellLockOn', 'spellLockIds',
    'compliance', 'gsCameraMode', 'hexDataScope', 'includePractice', 'opggLoadout',
    'sideAnnounce', 'uiTheme', 'navCollapsed',
    'pickGuard', 'pickGuardLockSec', 'automationModeMatrix',
    // 语音设置 (commentary* 是历史 key, 1.5.82 删掉解说模式后仍沿用, 免得重置用户设置)
    'aiReviewStyle', 'commentaryRate', 'commentaryVolume',
    'commentaryEngine', 'commentaryVoice', 'commentaryStyle', 'liveTips', 'liveBoard',
    'gameTranslate', 'translateTarget', 'gtAutoMine'
  ]);
  // 账号作用域键(如 gameLedger@JP1:87d257af... / aiReview:@JP1:xxx:...)也要能备份恢复,
  // 否则外服账号的成长数据与玩家记忆在换机导入后会静默丢失。
  const scopedDataPrefixes = ['gameLedger@', 'repeatMistakes@', 'poro.reviewBpHint@', 'augmentJournal@', 'playerMarks@', 'encounters@', 'aiReview:@'];
  const sanitized = {};
  for (const [key, value] of Object.entries(incoming)) {
    const isScoped = scopedDataPrefixes.some(p => key.indexOf(p) === 0) && /^[\w.:@-]{1,160}$/.test(key);
    if (!(allowed.has(key) || /^aiReview:[\w.-]{1,80}$/.test(key) || isScoped)) continue;
    if (typeof value !== 'string' || value.length > 500000) continue;
    sanitized[key] = value;
  }
  _store = { ..._store, ...sanitized };
  const saved = await flushStoreSave();
  if (!saved) return toolMsg('<span style="color:var(--negative)">无法写入本地配置</span>');
  toolMsg('<span style="color:var(--positive)">备份已恢复，正在重新载入界面…</span>');
  setTimeout(() => location.reload(), 500);
}

// ========== 配置同步 - 扩展持久化 ==========
function saveConfig() {
  try {
    storeSet('autoAccept', autoAcceptOn ? '1' : '');
    storeSet('autoAcceptDelaySec', String(autoAcceptDelaySec));
    storeSet('autoBPEnabled', autoBPEnabled ? '1' : '');
    storeSet('autoBPHeroes', JSON.stringify(autoBPHeroes));
    storeSet('autoBPRules', JSON.stringify(autoBPRules));
    storeSet('autoRune', autoRuneEnabled ? '1' : '');
    storeSet('blacklist', JSON.stringify(blacklist));
    saveEncounters();
    storeSet(accountStoreKey('playerMarks'), JSON.stringify(playerMarks));
  } catch (e) {}
}
function loadConfig() {
  try {
    if (storeGet('autoAccept') === '1') { autoAcceptOn = true; document.getElementById('autoAcceptToggle').checked = true; }
    // 接受延迟: 兼容旧配置(无此键时为 0=立即), 非法值钳到 0–10
    autoAcceptDelaySec = Math.max(0, Math.min(10, Math.round(Number(storeGet('autoAcceptDelaySec')) || 0)));
    const aad = document.getElementById('autoAcceptDelay');
    if (aad) aad.value = String(autoAcceptDelaySec);
    const aadv = document.getElementById('autoAcceptDelayValue');
    if (aadv) aadv.textContent = autoAcceptDelaySec === 0 ? '立即' : (autoAcceptDelaySec + ' 秒');
    if (storeGet('autoBPEnabled') === '1') { autoBPEnabled = true; document.getElementById('autoBPToggle').checked = true; document.getElementById('autoBPStatus').textContent = '已开启'; document.getElementById('autoBPStatus').style.color = 'var(--positive)'; }
    autoBPHeroes = safeParseStore('autoBPHeroes', autoBPHeroes, v => v && typeof v === 'object' && Array.isArray(v.ban) && Array.isArray(v.pick));
    autoBPRules = { ...autoBPRules, ...safeParseStore('autoBPRules', {}, v => v && typeof v === 'object' && !Array.isArray(v)) };
    if (storeGet('autoRune') === '1') { autoRuneEnabled = true; document.getElementById('autoRuneToggle').checked = true; document.getElementById('autoRuneStatus').textContent = '已开启'; document.getElementById('autoRuneStatus').style.color = 'var(--positive)'; }
    // 召唤师技能锁定的卡片是工具箱页打开时才渲染的, 这里只刷新状态 (restoreUi 会自己读 store)
    if (typeof PoroSpellLock !== 'undefined') PoroSpellLock.restoreUi();
    // 1.6.62: 分工表档位名 (工具箱里可自定义) 要跟着配置一起恢复, 否则重启后静默变回默认
    if (typeof initDutyLabels === 'function') initDutyLabels();
    if (typeof restoreOpggLoadoutOptions === 'function') restoreOpggLoadoutOptions();
    if (storeGet('premadeNotify') === '0') { premadeNotifyOn = false; document.getElementById('premadeNotifyToggle').checked = false; document.getElementById('premadeNotifyState').textContent = '已关闭'; }
    if (storeGet('benchAlert') === '1') {
      benchAlertOn = true;
      const bt = document.getElementById('benchAlertToggle');
      if (bt) bt.checked = true;
      const bs = document.getElementById('benchAlertState');
      if (bs) { bs.textContent = '已开启'; bs.style.color = 'var(--positive)'; }
    }
    if (storeGet('benchOverlay') === '1') {
      benchOverlayOn = true;
      const bo = document.getElementById('benchOverlayToggle');
      if (bo) bo.checked = true;
    }
    // 一键秒换 / 自动抢: 开关与心愿列表 (默认关, 恢复时只回显 UI)
    if (typeof _benchRestoreAutoGrab === 'function') _benchRestoreAutoGrab();
    // 选人助手浮窗默认开（它替代了已下线的克制关系页），只有用户明确关过才关。
    bpOverlayOn = storeGet('bpOverlay') !== '0';
    {
      const bp = document.getElementById('bpOverlayToggle');
      if (bp) bp.checked = bpOverlayOn;
      if (typeof _bpOverlayStateText === 'function') _bpOverlayStateText();
    }
    blacklist = safeParseStore('blacklist', blacklist, Array.isArray);
    // 遭遇记录由 loadEncounters 统一迁移和校验，避免这里先按旧格式重复载入。
    const parsedMarks = safeParseStore(accountStoreKey('playerMarks'), null, v => v && typeof v === 'object' && !Array.isArray(v));
    if (parsedMarks) {
      playerMarks = Object.fromEntries(Object.entries(parsedMarks).map(([puuid, value]) => [puuid, normalizePlayerMemory(value)]));
    }
    // 新安装默认关闭；保留用户此前明确开启或关闭的选择。
    const complianceStored = storeGet('compliance');
    complianceOn = complianceStored === '1';
    if (complianceStored == null) storeSet('compliance', '0');
    const complianceToggle = document.getElementById('complianceToggle');
    if (complianceToggle) complianceToggle.checked = complianceOn;
    applyComplianceState();
    if (typeof hexDataScope !== 'undefined') {
      hexDataScope = storeGet('hexDataScope') === 'high' ? 'high' : 'all';
      const scopeSelect = document.getElementById('hexScope');
      if (scopeSelect) scopeSelect.value = hexDataScope;
    }
    if (typeof liveTipsLoadConfig === 'function') liveTipsLoadConfig();
    if (typeof pickGuardLoadConfig === 'function') pickGuardLoadConfig();
  } catch (e) {}
}

// ========== 对局看板增强 - 连胜连败 + 宿敌 ==========
