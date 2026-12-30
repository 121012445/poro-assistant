// LCU WebSocket 事件驱动
// 由 _debug_archive/split_renderer.py 从 app.js 抽出; 依赖 utils.js 与 app.js 里的全局函数,
// 因此 index.html 中必须排在 app.js 之前加载。

// ========== LCU WebSocket 事件驱动 (轮询仅作兜底) ==========
async function reconnectLcu() {
  const el = document.getElementById("lcuStatusText");
  if (el) el.textContent = "重新检测中...";
  try { await lolAPI.lcuReconnect(); }
  catch (e) { if (el) el.textContent = "客户端未连接"; }
}
let _lastAutoBPTs = 0;
let _readyCheckAccepting = false;
let _autoLiveSwitched = false;   // 每次对局仅自动跳一次实时页, 避免反复抢焦点
let _lastGameflowPhase = '';
let _postGameRefreshRun = 0;
let _postGameRefreshActive = false;
let _postGameRefreshLastAt = 0;

function newestHomeGameId() {
  return String(homeGamesData?.[0]?.gid || '');
}

function waitPostGameRefresh(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// 结算写入不是原子的：客户端先进入 WaitingForStats/EndOfGame，SGP/LCU 往往数秒后
// 才能查到新 gameId。不能只刷新一次，也不能继续命中首页 3 分钟和 SGP 5 分钟缓存。
async function refreshAfterGameEnd(reason) {
  if (_postGameRefreshActive || profileOverride) {
    window._homeCacheNeedRefresh = true;
    return;
  }
  // 1.7.37: EOG 事件和 phase 轮询可能反复唤醒补刷链; 60 秒内不重复启动,
  // 避免结算页停留期间不断 force skipCache 全量重绘首页。
  const now = Date.now();
  if (now - _postGameRefreshLastAt < 60000) {
    window._homeCacheNeedRefresh = true;
    return;
  }
  _postGameRefreshLastAt = now;
  _postGameRefreshActive = true;
  const run = ++_postGameRefreshRun;
  const baselineGameId = newestHomeGameId();
  const delays = [800, 3000, 8000];
  try {
    for (const delay of delays) {
      await waitPostGameRefresh(delay);
      if (run !== _postGameRefreshRun) return;
      if (profileOverride) { window._homeCacheNeedRefresh = true; return; }
      // 新一局已经开始时停止后台结算刷新，避免与实时页取数争用。
      if (['ChampSelect', 'GameStart', 'InProgress'].includes(window._gameflowPhase)) return;
      if (homeStatsLoading) continue;
      const puuid = window._myPuuid || cachedSummoner?.puuid || '';
      try {
        if (lolAPI.sgpInvalidateMatchHistory) await lolAPI.sgpInvalidateMatchHistory(puuid);
      } catch (e) {}
      homeStatsLoaded = false;
      await loadHomeStats(true, { skipCache: true });
      const latestGameId = newestHomeGameId();
      if (latestGameId && (!baselineGameId || latestGameId !== baselineGameId)) {
        window._homeCacheNeedRefresh = false;
        try { lolAPI.debugLog(`[HOME] post-game refresh ready reason=${reason} gameId=${latestGameId}`); } catch (e) {}
        return;
      }
    }
    // 1.7.37: 服务器迟迟未入库时不再置 _homeCacheNeedRefresh (否则 pollLoop 每 4 秒全量重绘);
    // 由常规缓存过期逻辑在下次进入/刷新时自然补拉。
    try { lolAPI.debugLog(`[HOME] post-game refresh pending reason=${reason}`); } catch (e) {}
  } finally {
    if (run === _postGameRefreshRun) _postGameRefreshActive = false;
  }
}

function handleGameflowPhase(phase) {
  if (!phase || typeof phase !== 'string') return;
  const previousPhase = _lastGameflowPhase;
  const sessionTransition = window.poroSession?.transition(phase) || {};
  const enteringChampSelect = sessionTransition.entering ?? (phase === 'ChampSelect' && previousPhase !== 'ChampSelect');
  const changed = phase !== previousPhase;
  const wasPlaying = ['ChampSelect','GameStart','InProgress','Reconnect'].includes(previousPhase);
  const leavingGame = wasPlaying && !['ChampSelect','GameStart','InProgress','Reconnect'].includes(phase);
  _lastGameflowPhase = phase;
  window._gameflowPhase = phase;
  if (changed) window.PoroPlay?.phaseChanged();
  if (['Lobby', 'Matchmaking', 'ReadyCheck', 'ChampSelect', 'GameStart', 'InProgress'].includes(phase)) {
    window.refreshAutomationModeContext?.();
  }
  if (changed) {
    lolAPI.reportPhase && lolAPI.reportPhase(phase);
    if (!leavingGame) syncAugmentRecognitionForPhase(phase);
    window.refreshStatusCenter?.();
    window.PoroBPReview?.capture(phase, previousPhase);
  }
  if (phase === 'ChampSelect' && window.PoroBPReview) {
    let ticks = 0;
    const rememberTick = setInterval(async () => {
      if (window._gameflowPhase !== 'ChampSelect' || ++ticks > 180) { clearInterval(rememberTick); return; }
      try {
        const s = await lolAPI.lcuRequest('GET', '/lol-champ-select/v1/session');
        if (s && s.myTeam) window.PoroBPReview.remember(s);
      } catch (e) {}
    }, 2000);
  }
  // 对局结束自动化挂接 (EndOfGame 触发, None 重置); None 时同步重置战力分析标记
  if (typeof autoReturnMaybeTrigger === 'function') autoReturnMaybeTrigger(phase);
  if (typeof autoflowOnPhase === 'function') autoflowOnPhase(phase);
  // 外服聊天翻译: 进入对局重置本局状态, 按阶段启停扫描轮询
  if (typeof gameTranslateOnPhase === 'function') gameTranslateOnPhase(phase);
  // 客户端进入/离开对局时会把在线状态改回去: 阶段变化后稍等一下再检查锁定的状态
  if (typeof chatLockEnforce === 'function' && phase !== previousPhase) setTimeout(() => chatLockEnforce(), 2500);
  if (phase === 'None') {
    _autoReturnSeenEnd = false;
    // 红蓝方提示的重置由 chat.js 的 resetChampSelectSideAnnouncement 负责
  }
  // 阶段到达 ReadyCheck (匹配确认弹窗出现) 即刻接受: 最可靠触发通道, 不依赖 GET ready-check 的具体字段
  if (phase === 'ReadyCheck' && autoAcceptOn && !complianceOn && (!window.automationModeAllows || window.automationModeAllows('autoAcceptToggle'))) {
    logDebug('[auto-accept] phase=ReadyCheck → 立即接受');
    acceptReadyCheckNow();
  }
  const activePage = document.querySelector(".page.active")?.id;
  if (enteringChampSelect) {
    // 新选人房间开始：立即废弃上一局阵容和所有尚未完成的异步回填。
    champSelectParticipants = null;
    livePlayersCache.key = '';
    livePlayersCache.data = null;
    livePremadeSticky.gameKey = '';
    livePremadeSticky.groups = {};
    liveRenderToken++;
    _encounterTrackedFor = '';
    _currentGameKey = '';
    const liveBody = document.getElementById('liveGameArea');
    if (liveBody) {
      // 直接换掉了 #liveGameArea 的内容, 实时页的模板指纹要一起作废, 否则下一次渲染
      // 会以为 DOM 还是自己写的那份而跳过重建, 界面就停在这句提示上。
      if (typeof invalidateLivePageCache === 'function') invalidateLivePageCache();
      liveBody.innerHTML = '<div class="meta-loading">正在读取本局选人阵容...</div>';
    }
    setLiveHeadPanel('');   // 上一局的作战计划条不留到新一局
    // 红蓝方提示由 bench.js handleChampSelectEvent → maybeAnnounceChampSelectSide 负责 (开关在 chat.js 内检查)
  }
  // 进入对局流程 (选人/加载/进行中) 自动跳一次"实时对局"页并刷新:
  // 选人阶段即可看队友近期战绩 (gameflow session 带完整 puuid), 加载页用 session 数据, 对局中由 Live Client Data 提供完整双方 (含海斗)
  if (phase === "ChampSelect" || phase === "GameStart" || phase === "InProgress") {
    if (!_autoLiveSwitched) {
      _autoLiveSwitched = true;
      if (activePage !== "page-live") switchPage("live");
    }
    updateLivePage(phase);
    if (phase !== 'ChampSelect' && phase !== previousPhase) updateHexRecommendationContext(null, true);
  } else if (activePage === "page-live" && changed) {
    updateLivePage(phase);
  }
  // 对局提示: 轮询启停 (所有阶段都要收到, 否则结算时停不掉定时器)
  if (typeof liveTipsOnPhase === 'function') { try { liveTipsOnPhase(phase); } catch (e) {} }
  // 离开对局后重置"已跳转"标记, 下一局重新自动跳
  if (phase !== 'Reconnect' && phase !== 'ChampSelect' && phase !== 'GameStart' && phase !== 'InProgress') _autoLiveSwitched = false;
  // Custom sessions can start and end without a ChampSelect phase. Their Delete
  // event is handled by wireLcuEvents. Never clear an active custom session on a heartbeat.
  const customSelection = typeof _benchLastSession !== 'undefined' && !!_benchLastSession &&
    ['Lobby','Matchmaking','ReadyCheck'].includes(phase) && previousPhase !== 'ChampSelect';
  if (changed && !customSelection && phase !== 'ChampSelect' && (!previousPhase || previousPhase === 'ChampSelect' ||
      ['GameStart','InProgress','None','WaitingForStats','EndOfGame'].includes(phase))) {
    _benchAlertReset();
    try { window.PoroBPAdvisor?.clear(); } catch (_) {}
  }
  if (leavingGame) resetHexRecommendationContext();
  if (["ChampSelect", "GameStart", "InProgress"].includes(phase)) {
    const lockOn = document.getElementById("gsLockToggle")?.checked;
    if (!complianceOn && lockOn && gsAppliedPhase !== phase) applyLockedGameSettings(phase);
  } else if (changed && phase !== 'Reconnect' && !customSelection) {
    champSelectParticipants = null;
    livePlayersCache.key = '';
    livePlayersCache.data = null;
    livePlayersCache.premadeGroups = null;
    liveRenderToken++;
    if (gsAppliedPhase) {
      gsAppliedPhase = null;
      _autoRuneAppliedFor = 0;
      _encounterTrackedFor = '';
      _currentGameKey = '';
    }
    _premadeNotifiedFor = '';
    _gameChatCid = null;
    _champSelectChatCid = null;
    resetChampSelectSideAnnouncement();
    // 离开选人后恢复卡片状态文字
    const psEl = document.getElementById('premadeNotifyState');
    if (psEl && premadeNotifyOn && psEl.textContent !== '已开启') psEl.textContent = '已开启';
  }
  if (phase === "EndOfGame" || phase === "WaitingForStats") {
    // 只在首次进入结算阶段重置一次；否则 LCU 反复推送同一 phase 会让
    // pollLoop 每 4 秒整页重渲染一次，称号按钮/首页卡片持续闪动。
    if (phase !== previousPhase) {
      homeStatsLoaded = false;
      window._homeCacheNeedRefresh = true;
      refreshAfterGameEnd('phase:' + phase);
    }
  }
}
