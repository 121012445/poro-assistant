// 同类工具 借鉴功能集 B: 回放观看 / 好友游戏中状态 / 选择性领奖 / 符文记忆
// 依赖: app.js 全局 (lolAPI, storeGet/storeSet, toolMsg, showToast, complianceOn, champNumMap)
// 注: 红蓝方提示由 chat.js 的 maybeAnnounceChampSelectSide 承担 (更完善: mapId 方向+身份+去重),
//     此处只保留开关; bench.js 的 handleChampSelectEvent 已挂接调用。

// ========== 红蓝方提示开关 ==========
function toggleSideAnnounce(on) {
  storeSet('sideAnnounce', on ? '1' : '');
  toolMsg(on ? '<span style="color:var(--positive)">选人时将发送红蓝方提示</span>' : '已关闭红蓝方提示');
}
function restoreSideAnnounceToggle() {
  const el = document.getElementById('sideAnnounceToggle');
  if (el) el.checked = storeGet('sideAnnounce') === '1';
}

// ========== 回放观看 (Game ID → 下载并播放) ==========
// 原实现调用 POST /lol-replays/v1/rocks —— LCU 里没有这个接口, 且 /lol-replays 不在主进程白名单内,
// 所以这个功能一直不可用。按 LCU 接口定义 (lol-replays) 的流程:
//   1. GET  /lol-replays/v1/configuration            回放是否可用 (对局中/客户端更新中不可用)
//   2. POST /lol-replays/v2/metadata/{id}/create      告诉客户端这局的版本/类型/队列/结束时间
//   3. GET  /lol-replays/v1/metadata/{id}             state: checking/found → 稍候; download → 下载; watch → 播放; incompatible → 版本过旧
//   4. POST /lol-replays/v1/rofls/{id}/download 或 /watch, 请求体 { componentType }
// 下载完成后自动开始播放 (最多等 REPLAY_WAIT_MS)。
const REPLAY_COMPONENT = { componentType: 'replay-button_match-history' };
const REPLAY_POLL_MS = 2000;
const REPLAY_WAIT_MS = 90 * 1000;
let _replayBusy = false;

// 回放需要这局的版本等信息: 先查本地客户端战绩, 拿不到再查国服战绩服务 (SGP)
async function replayGameMeta(gameId, platformId) {
  try {
    const raw = await lolAPI.lcuRequest('GET', `/lol-match-history/v1/games/${gameId}`);
    const g = raw?.games?.games?.[0] || raw;
    if (g && !g.__error && g.gameVersion && (!g.gameId || String(g.gameId) === String(gameId)) && (!g.platformId || String(g.platformId).toUpperCase() === String(platformId).toUpperCase())) {
      return { gameVersion: g.gameVersion, gameType: g.gameType || '', queueId: Number(g.queueId) || 0,
        gameEnd: Number(g.gameEndTimestamp) || ((Number(g.gameCreation) || 0) + (Number(g.gameDuration) || 0) * 1000) };
    }
  } catch (e) {}
  try {
    if (lolAPI.sgpGameSummary && typeof isTencentPlatform === 'function' && isTencentPlatform(platformId)) {
      const resp = await lolAPI.sgpGameSummary(platformId, gameId);
      const j = resp && !resp.__error ? (resp.json || resp) : null;
      if (j && j.gameVersion && (!j.gameId || String(j.gameId)===String(gameId))) {
        return { gameVersion: j.gameVersion, gameType: j.gameType || '', queueId: Number(j.queueId) || 0,
          gameEnd: Number(j.gameEndTimestamp) || ((Number(j.gameCreation) || 0) + (Number(j.gameDuration) || 0) * 1000) };
      }
    }
  } catch (e) {}
  return null;
}

// The client owns the replay file, compatibility check and player.
// Never start the player in response to a download action in the match panel.
(function (root) {
  'use strict';
  const idOK = id => /^[1-9]\d{0,18}$/.test(String(id));
  const platform = code => String(code || '').toUpperCase().trim();
  const currentRegion = async () => platform(typeof getPlatformId==='function' ? await getPlatformId() : cachedPlatformId);
  const active = () => ['ChampSelect','GameStart','InProgress','Reconnect','ReadyCheck','WaitingForStats'].includes(root._gameflowPhase);
  const request = (method,path,body) => lolAPI.lcuRequest(method,'/lol-replays/'+path,body);
  const check = (v,reason) => { if (v?.__error || v?.errorCode) throw Error(reason + (v.httpStatus ? ' ('+v.httpStatus+')' : '')); return v; };
  const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const readState = async id => {
    const info=await request('GET','v1/metadata/'+id);
    if(info?.gameId && String(info.gameId)!==String(id))throw Error('客户端返回的对局编号不一致');
    return info;
  };
  const stateOf = data => String(data?.state || '').trim().toLowerCase();
  const account = () => root.poroSession?.snapshot?.().accountPuuid || root._myPuuid || '';
  async function availability(id,region) {
    if(!idOK(id))return '对局编号不可用';
    if(active()) return '对局结束后可操作录像';
    const current=await currentRegion();
    if(!current || (region && current!==platform(region)))return '请登录该局所在大区';
    const conf=check(await request('GET','v1/configuration'),'回放请求失败，请检查客户端连接');
    if(conf?.isPlayingGame)return '对局进行中无法观看回放';
    if(!conf || conf.isReplaysEnabled===false || conf.isPatching)
      return '客户端当前不允许回放';
    return '';
  }
  function status(m) {
    const s=stateOf(m);
    if(s==='watch')return ['watch','已下载，可用客户端播放'];
    if(['incompatible','expired'].includes(s))return ['blocked','录像已过期或与当前游戏版本不兼容'];
    if(['notavailable','unsupported','unavailable','notfound','missing'].includes(s))return ['retry','客户端暂未提供这局录像'];
    if(['error','failed','downloadfailed','downloaderror'].includes(s))return ['retry','下载失败，请重试'];
    if(s==='downloading'){
      const n=Number(m.downloadProgress);
      return ['waiting','回放下载中'+(n>0 && n<=100 ? ' '+Math.round(n)+'%' : '')];
    }
    return [s==='download'?'download':'check','客户端录像'];
  }
  async function inspect(id,region,update,current){
    try {
      const reason=await availability(id,region);
      if(!current())return;
      if(reason)return update('blocked',reason);
      if(typeof complianceOn!=='undefined' && complianceOn)return update('blocked','合规模式只读，可使用时间线');
      for(let i=0;i<50 && current();i++){
        const m=await readState(id);
        if(!current())return;
        const [s,message]=status(m);
        if(s==='waiting'){
          update('waiting',message);
          await delay(1800);
        }else return update(s==='check'?'download':s,message);
      }
      if(current())update('retry','请刷新下载状态');
    }catch(e){if(current())update('retry','请检查客户端连接');}
  }
  async function run(id,region,mode,update,current=()=>true){
    if(!idOK(id))return update('blocked','对局编号不可用');
    if(_replayBusy)return update('retry','另一局回放正在处理');
    const owner=account();
    const alive=()=>current() && owner===account();
    const ensure=()=>{
      if(!alive())throw Error('账号或对局已切换');
      if(active())throw Error('对局结束后可操作录像');
    };
    const write=async(path,body,fail)=>{
      ensure();
      const live=await currentRegion();
      ensure();
      if(!live || (region && live!==platform(region)))throw Error('请登录该局所在大区');
      if(!guardWrite('回放操作'))throw Error('合规模式下不可操作录像');
      return check(await request('POST',path,body),fail);
    };
    _replayBusy=true;
    try{
      update('waiting','正在检查回放');
      const reason=await availability(id,region);
      if(reason)throw Error(reason);
      ensure();
      const platformId=platform(region || await currentRegion());
      let m=mode==='auto'?null:await readState(id);
      const initial=stateOf(m);
      if(!['watch','download','downloading','expired','incompatible'].includes(initial)){
        const meta=await replayGameMeta(id,platformId);
        if(!meta?.gameVersion)throw Error('查不到这局对局的信息，请确认登录大区');
        await write('v2/metadata/'+id+'/create',meta,'客户端无法准备该局录像');
        m=null;
      }
      const deadline=Date.now()+REPLAY_WAIT_MS;
      let started=false;
      for(;;){
        ensure();
        if(!m)m=check(await readState(id),'暂时无法读取回放状态');
        ensure();
        const [state,msg]=status(m);
        if(state==='watch'){
          if(mode==='watch' || mode==='auto'){
            await write('v1/rofls/'+id+'/watch',REPLAY_COMPONENT,'启动失败，请检查客户端版本');
            return update('watch','正在启动回放');
          }
          return update('watch',msg);
        }
        if(state==='blocked' || state==='retry')return update(state,msg);
        if(mode==='watch' && state==='download')return update('download','本地录像不存在，请重新下载');
        if(state==='download' && !started){
          await write('v1/rofls/'+id+'/download',REPLAY_COMPONENT,'客户端未接受下载，请稍后重试');
          started=true;
        }
        if(state==='waiting')started=true;
        if(Date.now()>=deadline)return update('retry',started?'请在客户端确认进度或刷新状态':'客户端迟迟没有返回回放状态，请稍后重试');
        update('waiting',state==='waiting'?msg:started?'已提交下载，等待客户端':'正在准备录像');
        await delay(REPLAY_POLL_MS);
        m=null;
      }
    }catch(e){if(current())update('retry',String(e.message || '请求失败').slice(0,65));}
    finally{_replayBusy=false;}
  }
  root.PoroReplayService={inspect,run};
})(globalThis);


async function watchReplay(savedId, savedPlatform) {
  const raw = String(savedId ?? document.getElementById('replayGameId')?.value ?? '').trim();
  if (!/^[1-9]\d{0,18}$/.test(raw)) return toolMsg('请输入纯数字对局编号');
  if (!guardWrite('观看回放')) return;
  return globalThis.PoroReplayService.run(raw, savedPlatform, 'auto', (state,message) => {
    toolMsg(escapeHtml(message));
    if (savedId && state !== 'waiting' && typeof showToast === 'function') showToast(message, state === 'watch' ? 'positive' : 'negative');
  });
}

function toggleRewardPicker(){ return window.PoroDesk?.open('rewards'); }
function claimSelectedRewards(){ return window.PoroDesk?.open('rewards'); }
function loadSelectableRewards(){ return window.PoroDesk?.open('rewards'); }

// ========== 符文页记忆恢复 (个人习惯优先, OP.GG 兜底) ==========
// 记录玩家手动保存过的符文页 (英雄+模式 → 页快照), 自动符文时优先恢复记忆
let runeMemory = {};
function runeMemPath() { return (window._userDataPath || '') + '/rune-memory.json'; }
async function loadRuneMemory() {
  try {
    const c = await lolAPI.readFile(runeMemPath());
    if (c) { const d = JSON.parse(c); if (d && typeof d === 'object') runeMemory = d; }
  } catch (e) {}
}

// 恢复: 自动符文时优先用记忆, 失败/无记忆返回 false 由原 OP.GG 逻辑兜底
async function applyRememberedRune(championId, gameMode) {
  const validAction = typeof clientActionGuard === 'function' ? clientActionGuard() : () => !complianceOn;
  const key = championId + '|' + (gameMode || 'any');
  const mem = runeMemory[key];
  if (!mem) return false;
  try {
    const pages = await lolAPI.lcuRequest('GET', '/lol-perks/v1/pages');
    if (!pages || pages.__error || !Array.isArray(pages)) return false;
    let autoPage = pages.find(p => p.name === 'Auto' && p.isEditable) || pages.find(p => p.isEditable);
    if (!autoPage) return false;
    if (!validAction()) return false;
    const putRes = await lolAPI.lcuRequest('PUT', `/lol-perks/v1/pages/${autoPage.id}`, {
      name: 'Auto',
      primaryStyleId: mem.p,
      subStyleId: mem.s,
      selectedPerkIds: mem.ids,
      current: true
    });
    if (putRes && putRes.__error) return false;
    return true;
  } catch (e) { return false; }
}
