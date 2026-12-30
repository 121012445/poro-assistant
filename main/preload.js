const { ipcRenderer, contextBridge } = require('electron');
contextBridge.exposeInMainWorld('lolAPI', {
  // 窗口控制
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  // Data Dragon
  getVersion: () => ipcRenderer.invoke('ddragon:getVersion'),
  getChampions: (v) => ipcRenderer.invoke('ddragon:getChampions', v),
  getChampionDetail: (v, id) => ipcRenderer.invoke('ddragon:getChampionDetail', v, id),
  getItems: (v) => ipcRenderer.invoke('ddragon:getItems', v),
  getSummonerSpells: (v) => ipcRenderer.invoke('ddragon:getSummonerSpells', v),
  getOpgg: () => ipcRenderer.invoke('opgg:champions'),
  getOpggBench: (tier, region) => ipcRenderer.invoke('opgg:bench', tier, region),
  // 1.6.72: opts = { region, tier }，不传则维持 KR/all 老口径
  getOpggCounters: (championId, position, opts) => ipcRenderer.invoke('opgg:counters', championId, position, opts),
  getAramBalance: () => ipcRenderer.invoke('opgg:aramBalance'),
  getModeTiers: (mode) => ipcRenderer.invoke('opgg:tiers', mode),
  getOpggBuild: (mode, championId, position) => ipcRenderer.invoke('opgg:build', mode, championId, position),
  getHexChampionAugments: (championId, scope) => ipcRenderer.invoke('hex:championAugments', championId, scope),
  // 反向: 某个强化在已缓存英雄里的收益排行 (只读本机缓存)
  getHexAugmentFit: (augmentId, scope) => ipcRenderer.invoke('hex:augmentFit', augmentId, scope),
  // LCU (本地客户端)
  setClientReadOnly: on => ipcRenderer.send('client:read-only', !!on),
  lcuStatus: () => ipcRenderer.invoke('lcu:status'),
  lcuReconnect: () => ipcRenderer.invoke('lcu:reset'),
  lcuRequest: (method, path, body) => ipcRenderer.invoke('lcu:request', method, path, body),
  // 备战席模拟点击 (可选模式)
  benchClickSlot: (payload) => ipcRenderer.invoke('bench:click-slot', payload),
  benchClickStatus: () => ipcRenderer.invoke('bench:click-status'),
  // 按精确名字查全部 Riot ID (Riot Client 别名服务; 国服客户端也有)
  playerAliasLookup: (gameName) => ipcRenderer.invoke('player:aliasLookup', gameName),
  // 一批 PUUID 分别属于哪个大区。第二个参数限定只查哪几个区 (省请求)
  playerResolveRegions: (puuids, platforms) => ipcRenderer.invoke('player:resolveRegions', puuids, platforms),
  // 一批 PUUID → 名字#Tag (Riot Client nameset 接口, 跨区有效; 同类参考实现 同款)
  playerNamesets: (puuids) => ipcRenderer.invoke('player:namesets', puuids),
  captureFullGameSettings: () => ipcRenderer.invoke('game-settings:capture-full'),
  applyFullGameSettings: () => ipcRenderer.invoke('game-settings:apply-full'),
  fullGameSettingsStatus: () => ipcRenderer.invoke('game-settings:full-status'),
  verifyFullGameSettings: () => ipcRenderer.invoke('game-settings:verify-full'),
  clearFullGameSettings: () => ipcRenderer.invoke('game-settings:clear-full'),
  // LCU WebSocket 事件流
  onLcuEvent: (cb) => { ipcRenderer.on('lcu:event', (e, d) => cb(d)); },
  onWsState: (cb) => { ipcRenderer.on('lcu:wsState', (e, d) => cb(d)); },
  reportPhase: (phase) => ipcRenderer.send('phase:report', phase),
  // SGP (国服官方网关, 完整战绩)
  sgpMatchHistory: (platformId, puuid, startIndex, count, tag) => ipcRenderer.invoke('sgp:matchHistory', platformId, puuid, startIndex, count, tag),
  sgpInvalidateMatchHistory: (puuid) => ipcRenderer.invoke('sgp:invalidateMatchHistory', puuid),
  sgpSummonerByPuuid: (platformId, puuid) => ipcRenderer.invoke('sgp:summonerByPuuid', platformId, puuid),
  sgpGameSummary: (platformId, gameId) => ipcRenderer.invoke('sgp:gameSummary', platformId, gameId),
  sgpGameDetails: (platformId, gameId) => ipcRenderer.invoke('sgp:gameDetails', platformId, gameId),
  // Live Client Data (对局内 2999 端口)
  liveGameData: () => ipcRenderer.invoke('live:gameData'),
  livePlayerlist: () => ipcRenderer.invoke('live:playerlist'),
  // 文件读写 (持久化配置, 仅限 userData 白名单目录)
  readFile: (path) => ipcRenderer.invoke('fs:readFile', path),
  writeFile: (path, content) => ipcRenderer.invoke('fs:writeFile', path, content),
  loadConfig: () => ipcRenderer.invoke('config:load'),
  saveConfigPatch: changes => ipcRenderer.invoke('config:save', changes),
  flushOnUnload: changes => ipcRenderer.sendSync('config:flush-before-unload', changes),
  exportBackup: (payload) => ipcRenderer.invoke('backup:export', payload),
  importBackup: () => ipcRenderer.invoke('backup:import'),
  getUserData: () => ipcRenderer.invoke('app:userData'),
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  // 1.7.8: 打开系统浏览器访问 https 外链 (官方精粹商城入口)
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  checkInstallReady: () => ipcRenderer.invoke('update:preflight'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openUpdatePage: () => ipcRenderer.invoke('update:openPage'),
  onUpdateProgress: (cb) => { ipcRenderer.on('update:progress', (e, p) => cb(p)); },
  getElevation: () => ipcRenderer.invoke('app:elevation'),
  // 全局快捷键 (游戏内 F7/F8 发送 KDA 简报)
  onShortcut: (cb) => { ipcRenderer.on('shortcut:kda', (e, ally) => cb(ally)); },
  onAugmentShortcut: (cb) => { ipcRenderer.on('shortcut:augment', () => cb()); },
  onDutyShortcut: (cb) => { ipcRenderer.on('shortcut:duty', () => cb()); },
  recognizeAugments: (candidates) => ipcRenderer.invoke('game:recognizeAugments', candidates),
  augmentOverlayUpdate: (payload) => ipcRenderer.invoke('augment-overlay:update', payload),
  augmentOverlayStatus: () => ipcRenderer.invoke('augment-overlay:status'),
  getAugmentOverlayLayout: () => ipcRenderer.invoke('augment-overlay:layout:get'),
  setAugmentOverlayLayout: (layout) => ipcRenderer.invoke('augment-overlay:layout:set', layout),
  onAugmentOverlayData: (cb) => { ipcRenderer.on('augment-overlay:data', (e, d) => cb(d)); },
  // 对局内简报: 可预填，也可在用户明确启用的快捷键流程中直接发送
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  // 包内强化图标 -> dataURL (战报卡离屏渲染用)
  augmentIconData: (ids) => ipcRenderer.invoke('augment:icon-data', ids),
  prefillGameChat: (text, activate) => ipcRenderer.invoke('game:prefillChat', text, !!activate),
  sendGameChatNow: (text, activate) => ipcRenderer.invoke('game:sendChat', text, !!activate),
  // 系统通知 (游戏中主窗口不可见时的反馈通道)
  notify: (title, body) => ipcRenderer.send('app:notify', { title, body }),
  // 诊断日志 (渲染层关键链路写入 crash.log 便于排查)
  debugLog: (msg) => ipcRenderer.send('app:debugLog', String(msg)),
  getRecentLogs: () => ipcRenderer.invoke('diag:recentLogs'),
  exportDiagnostics: (report) => ipcRenderer.invoke('diag:export', report),
  // AI 复盘 (OpenAI 兼容接口, API Key 由主进程安全存储)
  getAiConfig: () => ipcRenderer.invoke('ai:getConfig'),
  saveAiConfig: (config) => ipcRenderer.invoke('ai:saveConfig', config),
  aiChat: (messages) => ipcRenderer.invoke('ai:chat', messages),
  listAiModels: () => ipcRenderer.invoke('ai:listModels'),
  // 外服聊天翻译: 文本翻译 + 游戏内浮窗数据通道
  // opts.fast = 实时通道 (游戏内聊天): 主进程会跳过慢速的 AI 源, 直接走机翻
  translateText: (texts, target, opts) => ipcRenderer.invoke('translate:text', texts, target, opts),
  gameTranslatePush: (payload) => ipcRenderer.invoke('game-translate:push', payload),
  onGameTranslateData: (cb) => { ipcRenderer.on('game-translate:data', (e, d) => cb(d)); },
  // 悬浮窗输入模式 (Ctrl+F10 呼出): 发送 / 取消 / 接收状态
  gameTranslateSend: (text, target) => ipcRenderer.invoke('game-translate:send', { text, target }),
  gameTranslateExitInput: () => ipcRenderer.invoke('game-translate:exit-input'),
  gameTranslateResetPos: () => ipcRenderer.invoke('game-translate:reset-pos'),
  gameTranslateSetTarget: (target) => ipcRenderer.invoke('game-translate:target', target),
  // GT 聊天框 OCR (国服对局聊天不进 LCU 的兜底数据源): 返回 OCR 文本或 null
  gameTranslateOcrChat: () => ipcRenderer.invoke('game-translate:ocr-chat'),
  onGameTranslateInput: (cb) => { ipcRenderer.on('game-translate:input', (e, d) => cb(d)); },
  // 自定义热键: 设置 (main 校验并即时生效) / 读取当前绑定
  hotkeySet: (action, combo) => ipcRenderer.invoke('hotkey:set', { action, combo }),
  hotkeyGetAll: () => ipcRenderer.invoke('hotkey:getAll'),
  // 对局战报浮窗 (F9 呼出): 主窗口推数据 / 浮窗收数据
  hudLayout: action => ipcRenderer.invoke('game-live:layout',action),
  battlePreferences: (next,base) => ipcRenderer.invoke('game-live:preferences',next,base),
  hudFollow: (slot,scope) => ipcRenderer.invoke('game-live:follow',slot,scope),
  onHudFollow: cb => ipcRenderer.on('game-live:follow',(_e,d)=>cb(d)),
  hudMoment: () => ipcRenderer.invoke('game-live:moment'),
  hudFeedback: cb => ipcRenderer.on('game-live:feedback',(_e,s)=>cb(s)),
  onMomentKey: cb => ipcRenderer.on('shortcut:moment',()=>cb()),
  momentFeedback: msg => ipcRenderer.invoke('game-live:moment-result',msg),
  studioPlayback: (cmd,time,length) => ipcRenderer.invoke('studio:playback',cmd,time,length),
  gameLivePush: (payload) => ipcRenderer.invoke('game-live:push', payload),
  requestLiveBuild: () => ipcRenderer.invoke('game-live:build-request'),
  onLiveBuildRequest: cb => ipcRenderer.on('game-live:build-request', (_e, id) => cb(id)),
  sendLiveBuild: (id, data) => ipcRenderer.invoke('game-live:build-result', id, data),
  onLiveBuild: cb => ipcRenderer.on('game-live:build-result', (_e, data) => cb(data)),
  onGameLiveData: (cb) => { ipcRenderer.on('game-live:data', (e, d) => cb(d)); },
  liveBoardPush: (payload) => ipcRenderer.invoke('game-live:board', payload),
  onGameLiveBoard: (cb) => { ipcRenderer.on('game-live:board', (e, d) => cb(d)); },
  // 技能计时: 主窗口推"敌方技能+基础CD", 浮窗自己持有倒计时; F11 切可点
  gameLivePushCd: (payload) => ipcRenderer.invoke('game-live:push-cd', payload),
  onGameLiveCd: (cb) => { ipcRenderer.on('game-live:cd', (e, d) => cb(d)); },
  gameLiveCdInteractive: (on) => ipcRenderer.invoke('game-live:cd-interactive', on),
  onGameLiveCdInteractive: (cb) => { ipcRenderer.on('game-live:cd-interactive', (e, d) => cb(d)); },
  // 对局提示语音: 在线合成 (本地 speechSynthesis 音色太机械时用这条)
  // opts = { voice, rate, pitch, reset } —— reset 用于换音色后清掉失败冷却
  ttsSynthesize: (text, opts) => ipcRenderer.invoke('tts:synthesize', text, opts),
  ttsVoices: () => ipcRenderer.invoke('tts:voices'),
  // 分享卡 (周报/战报): 主进程离屏渲染并保存 PNG; opts={title,prefix,theme}
  // 战报/周报卡: 先 render 拿 dataUrl 在应用内预览, 用户确认后再 save
  // (复制图片走渲染层 navigator.clipboard, 不经主进程 —— Electron 44 主进程已无 writeImage)
    renderShareCard: (html, width, height, opts) => ipcRenderer.invoke('share-card:render', html, width, height, opts),
    saveShareCardImage: (dataUrl, opts) => ipcRenderer.invoke('share-card:save', dataUrl, opts),
  // 设置 (托盘/自启)
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setAutoLaunch: (on) => ipcRenderer.invoke('settings:autoLaunch', on),
  // 系统
  fixWindow: () => ipcRenderer.invoke('system:fixWindow'),
  // 选人浮窗 (备战区助手): 主窗口推数据 / 收点击, 浮窗收数据 / 发点击
  overlayUpdate: (payload) => ipcRenderer.invoke('overlay:update', payload),
  overlayStatus: () => ipcRenderer.invoke('overlay:status'),
  onOverlaySwap: (cb) => { ipcRenderer.on('overlay:swap', (e, id) => cb(id)); },
  onOverlayHidden: (cb) => { ipcRenderer.on('overlay:hidden', () => cb()); },
  onOverlayData: (cb) => { ipcRenderer.on('overlay:data', (e, d) => cb(d)); },
  overlaySwap: (championId) => ipcRenderer.invoke('overlay:swap', championId),
  overlayHide: () => ipcRenderer.invoke('overlay:hide'),
  // 选人助手浮窗 (英雄数据 + 阵容 BP): 主窗口推算好的 HTML 块, 浮窗只负责贴
  bpOverlayUpdate: (payload) => ipcRenderer.invoke('bp-overlay:update', payload),
  bpOverlayStatus: () => ipcRenderer.invoke('bp-overlay:status'),
  bpOverlayHide: () => ipcRenderer.invoke('bp-overlay:hide'),
  bpOverlayReopen: () => ipcRenderer.invoke('bp-overlay:reopen'),
  bpOverlayPin: (pinned) => ipcRenderer.invoke('bp-overlay:pin', !!pinned),
  onBpOverlayData: (cb) => { ipcRenderer.on('bp-overlay:data', (e, d) => cb(d)); },
  // 1.6.72 筛选条：浮窗提交 → 主进程落盘；主窗口收到变更 → 重算并推回
  bpOverlayFilter: (filters) => ipcRenderer.invoke('bp-overlay:filter', filters),
  onBpFilterChanged: (cb) => { ipcRenderer.on('bp-overlay:filter-changed', (e, d) => cb(d)); },
  // v1.8.0 可审计 / 兼容性哨兵 / 隐私偏好
  auditList: () => ipcRenderer.invoke('audit:list'),
  auditExport: () => ipcRenderer.invoke('audit:export'),
  contractProbe: () => ipcRenderer.invoke('contract:probe'),
  contractStatus: () => ipcRenderer.invoke('contract:status'),
  privacyPrefs: () => ipcRenderer.invoke('privacy:prefs'),
  privacySet: (patch) => ipcRenderer.invoke('privacy:set', patch),
  diagnosticBundle: () => ipcRenderer.invoke('diag:bundle')
});
