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

// 旧版玩家标记、相遇与书签沿用原键，保留玩家手动编辑的内容。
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
// 成长和复盘使用会话已确认的大区及完整账号 ID。旧版键可能包含他人数据，
// 保留原件，不直接认领；可证实归属的对局由首页重新计算。
function growthIdentity() {
  const s = window.poroSession?.snapshot?.();
  const puuid = String(s?.accountPuuid || '').trim();
  const platformId = String(s?.platformId || '').trim().toUpperCase();
  if (!puuid || !platformId || (window._myPuuid && window._myPuuid !== puuid)) return null;
  return { puuid, platformId, scope: '@v2-' + platformId + ':' + puuid };
}
function growthOwnGame(game, puuid) {
  const id = growthIdentity();
  return !!(id && id.puuid === puuid && game && (game.gid || game.gameId)
    && String(game.platformId || '').toUpperCase() === id.platformId
    && Array.isArray(game.participants) && game.participants.some(p => p?.puuid === puuid));
}
function growthValidGame(game, puuid) {
  return growthOwnGame(game, puuid) && PoroGrowth.validGame(game, puuid)
    && !(typeof isExcludedGame === 'function' && isExcludedGame(game));
}
const GROWTH_KEYS = new Set(['gameLedger', 'repeatMistakes', 'lpHistory', 'poro.reviewBpHint']);
function accountStoreKey(base) {
  if (!GROWTH_KEYS.has(base)) return base + currentAccountScope();
  const id = growthIdentity();
  return id ? base + id.scope : null;
}
function accountKeyPrefix(base) {
  if (base === 'aiReview:') {
    const id = growthIdentity();
    return id ? base + id.scope + ':' : null;
  }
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
  if (lolAPI.loadConfig) {
    let result;
    try { result = await lolAPI.loadConfig(); } catch (_) {}
    if (!result || !['new','ok','recovered','frozen'].includes(result.status)) result = {status:'frozen'};
    _store = result.store || {};
    _storeWriteFrozen = result.status === 'frozen';
    if (_storeWriteFrozen) {
      storeNotice('配置读取异常。已停止自动保存并保留原文件，请先核对备份。',true);
      return;
    }
    if (result.status === 'recovered') storeNotice('已从上一个有效版本恢复。原配置异常，请另存备份。',true);
    if (result.status !== 'new') {
      if (result.migrate) { _storeNeedsMigration = true; scheduleStoreSave(); }
      return;
    }
    migrateLocalSettings();
    return;
  }
  // Compatibility for local previews without the versioned storage bridge.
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

  migrateLocalSettings();
}
function migrateLocalSettings() {
  try {
    const keys = ['autoAccept', 'autoBPEnabled', 'autoBPHeroes', 'autoBPRules', 'autoRune', 'blacklist', 'encounters', 'playerMarks', 'gsLockOn', 'premadeNotify', 'theme', 'spellLockOn', 'spellLockIds'];
    for (const k of keys) {
      const v = localStorage.getItem(k);
      if (v !== null && v !== '') storeSet(k, v);
    }
    scheduleStoreSave();
  } catch (e) {}
}
function storeGet(k) { return k && _store[k] !== undefined ? _store[k] : null; }
// 键名枚举：成长页要扫 aiReview:* 前缀的缓存，不能再靠固定 key 列表
function storeKeys() { return Object.keys(_store); }
let _storeNeedsMigration = false;
let _storePending = new Map();
let _storeSaving = null;
let _storeRetries = 0;
let _storeImporting = false;
let _backupDialogOpen = false;
let _slotGuard = null;
// Installation must check the current state again after the user confirms.
window.poroStoreBusy = () => !!(_storeWriteFrozen || _storeImporting || _backupDialogOpen ||
  _storeSaving || _storeNeedsMigration || _storePending.size || _slotGuard || window.poroRestoreBusy?.());

// Slot changes never enter the automatic retry queue. A failed write can
// therefore never reappear later on a timer or during beforeunload.
function guardStoreSlot(keys) {
  _slotGuard = keys ? new Set(keys) : null;
}
async function beginStoreSlot() {
  if (_backupDialogOpen || _storeImporting || !await flushStoreSave()) return false;
  if (_backupDialogOpen || _storeImporting || _storeSaving || _storePending.size || _storeNeedsMigration || _storeWriteFrozen) return false;
  _storeImporting = true;
  return true;
}
async function writeStoreSlot(patch) {
  if (!_storeImporting || !_slotGuard || Object.keys(patch).some(k => !_slotGuard.has(k))) return false;
  if (!Object.keys(patch).length) return true;
  if (await lolAPI.saveConfigPatch(patch) !== true) return false;
  for (const [key,value] of Object.entries(patch)) {
    if (value === null) delete _store[key];
    else _store[key] = value;
  }
  return true;
}
function endStoreSlot(blocked) {
  if (!blocked) guardStoreSlot(null);
  _storeImporting = false;
  // Preserve unrelated edits that arrived while the IPC write was in flight.
  if (_storePending.size) scheduleStoreSave();
}
function storeSet(k, v) {
  if (!k || _slotGuard?.has(k) || ['__proto__','prototype','constructor','__poroEncountersV1'].includes(k)) return;
  const value = String(v);
  if (_store[k] === value) return;
  _store[k] = value;
  _storePending.set(k, value);
  scheduleStoreSave();
}
function storeNotice(message, failed = false) {
  try { if (typeof showToast === 'function') showToast(message, failed ? 'negative' : 'positive'); } catch (_) {}
  try { if (typeof toolMsg === 'function') toolMsg(message); } catch (_) {}
  if (typeof document !== 'undefined') {
    const el = document.getElementById('configSaveStatus');
    if (el) { el.textContent = message; el.style.color = failed ? 'var(--negative)' : 'var(--text-muted)'; }
  }
}
function showStoreWriteError() {
  if (_storeWriteFailedNotified) return;
  setRetryVisible(true);
  _storeWriteFailedNotified = true;
  storeNotice('保存失败，更改仍在内存中。请检查磁盘空间并重试，或先导出备份。',true);
}
function setRetryVisible(visible) {
  const btn = typeof document !== 'undefined' && document.getElementById('configSaveRetry');
  if (btn) btn.hidden = !visible;
}
async function retryStoreSave() {
  if (_storeWriteFrozen || _storeImporting) return;
  _storeWriteFailedNotified = false;
  if (await flushStoreSave()) storeNotice('已保存待写入的更改。');
}
function scheduleStoreSave(delay = 400) {
  clearTimeout(_storeTimer);
  _storeTimer = null;
  if (_storeWriteFrozen || _storeImporting || (!_storePending.size && !_storeNeedsMigration)) return;
  _storeTimer = setTimeout(() => { _storeTimer = null; return flushStoreSave(); }, delay);
}
async function drainChanges() {
  while (_storePending.size || _storeNeedsMigration) {
    const changes = Object.fromEntries(_storePending);
    let ok = false;
    try {
      ok = lolAPI.saveConfigPatch
        ? await lolAPI.saveConfigPatch(changes)
        : await lolAPI.writeFile(storePath(), JSON.stringify(_store));
    } catch (_) {}
    if (ok !== true) {
      showStoreWriteError();
      if (_storeRetries < 3) scheduleStoreSave(2000 * (2 ** _storeRetries++));
      return false;
    }
    for (const [key,value] of Object.entries(changes)) {
      if (_storePending.get(key) === value) _storePending.delete(key);
    }
    _storeNeedsMigration = false;
    if (_storeWriteFailedNotified) storeNotice('已重新保存待写入的更改。');
    _storeWriteFailedNotified = false;
    setRetryVisible(false);
    _storeRetries = 0;
  }
  return true;
}
function flushStoreSave() {
  clearTimeout(_storeTimer);
  _storeTimer = null;
  if (_storeWriteFrozen || _storeImporting) return Promise.resolve(false);
  if (!_storeSaving) _storeSaving = drainChanges().finally(() => { _storeSaving = null; });
  return _storeSaving;
}
window.addEventListener('beforeunload', event => {
  if (_storeImporting) { event.preventDefault(); event.returnValue = false; return; }
  if (_storeWriteFrozen || !_storePending.size) return;
  clearTimeout(_storeTimer);
  _storeTimer = null;
  try {
    if (lolAPI.flushOnUnload && lolAPI.flushOnUnload(Object.fromEntries(_storePending)) === true) return;
    if (!lolAPI.flushOnUnload) { void flushStoreSave(); return; }
  } catch (_) {}
  showStoreWriteError();
  if (typeof window.confirm === 'function' && !window.confirm('仍有配置未保存。确定放弃本次更改并退出或刷新吗？')) {
    event.preventDefault();
    event.returnValue = false;
  }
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

function backupSummary(result) {
  const skipped = result.skipped ? '，跳过 ' + result.skipped + ' 项本机专用或不支持的设置' : '';
  return result.count + ' 项（含 ' + (result.encounters || 0) + ' 条遭遇记录）' + skipped;
}
async function exportPoroBackup() {
  if (_backupDialogOpen || _storeImporting || window.poroRestoreBusy?.()) return;
  _backupDialogOpen = true;
  try {
    const result = await lolAPI.exportBackup({kind:'poro-backup', version:2, store:{..._store}});
    if (result?.ok) storeNotice('已导出 ' + backupSummary(result) + '。');
    else if (!result?.canceled) storeNotice('导出失败，请检查可迁移数据和保存位置。',true);
  } catch (_) { storeNotice('导出失败，请重试。',true); }
  finally { _backupDialogOpen = false; }
}
async function importPoroBackup() {
  if (_backupDialogOpen || _storeImporting || window.poroRestoreBusy?.()) return;
  if (_storeWriteFrozen) return storeNotice('配置读取异常，已停止写入。请先核对原文件与自动备份。',true);
  _backupDialogOpen = true;
  try {
    const result = await lolAPI.importBackup();
    if (result?.canceled) return;
    const incoming = result?.payload?.store;
    if (!result?.ok || !incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      return storeNotice('导入失败，请检查备份格式、版本及文件大小。',true);
    }
    if (!window.confirm('将合并 ' + backupSummary(result) + '。同名项以备份为准。确认导入并重新加载？')) return;
    if (!await flushStoreSave()) return;
    // Do not enqueue an uncommitted import as normal preferences. A failed
    // import must not silently retry later or mutate the active session.
    _storeImporting = true;
    if (await lolAPI.saveConfigPatch(incoming) !== true) {
      return storeNotice('备份未写入，原设置已保留。请检查磁盘空间与配置容量后重新导入。',true);
    }
    _store = {..._store, ...incoming, ...Object.fromEntries(_storePending)};
    _storeImporting = false;
    storeNotice('已恢复 ' + backupSummary(result) + '。正在重新加载。');
    location.reload();
  } catch (_) { storeNotice('导入未完成，请核对保存状态后再试。',true); }
  finally {
    _storeImporting = false;
    _backupDialogOpen = false;
    if (_storePending.size && !_storeSaving && !_storeTimer) scheduleStoreSave();
  }
}

// ========== 配置同步 - 扩展持久化 ==========
function saveConfig(key) {
  try {
    // 恢复或撤销后，部分运行中设置仍是重启前的值。单项操作只提交对应字段，
    // 防止调一次延迟就把刚恢复的 BP 名单、符文和其他开关写回旧值。
    if (key == null || key === 'autoAccept') storeSet('autoAccept', autoAcceptOn ? '1' : '');
    if (key == null || key === 'autoAcceptDelaySec') storeSet('autoAcceptDelaySec', String(autoAcceptDelaySec));
    if (key == null || key === 'autoBPEnabled') storeSet('autoBPEnabled', autoBPEnabled ? '1' : '');
    if (key != null) return;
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
