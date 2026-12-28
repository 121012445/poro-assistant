// 好友助手: 上线提醒 + 一键邀请常一起玩的好友进房
// 事件来自 LCU WS 的 /lol-chat/v1/friends (已加入 main/lcu-ws.js 的转发白名单);
// 邀请走官方 /lol-lobby/v2/lobby/invitations 接口。上线判定与通知只在本地做。
let friendNotifyEnabled = false;
let friendNotifyList = [];           // 关注名单 (名字, 留空=全部好友)
let friendAvail = new Map();         // puuid -> 上次 availability (启动时快照, 避免把已在线的报一遍)

function initFriendAssist() {
  friendNotifyEnabled = storeGet('friendNotify') === '1';
  const el = document.getElementById('friendNotifyToggle');
  if (el) el.checked = friendNotifyEnabled;
  const state = document.getElementById('friendNotifyState');
  if (state) { state.textContent = friendNotifyEnabled ? '已开启' : '已关闭'; state.style.color = friendNotifyEnabled ? 'var(--positive)' : ''; }
  const input = document.getElementById('friendNotifyList');
  if (input) input.value = storeGet('friendNotifyList') || '';
  friendNotifyList = parseFriendNotifyList(storeGet('friendNotifyList') || '');
  // 初始快照
  lolAPI.lcuRequest('GET', '/lol-chat/v1/friends').then(fs => {
    if (Array.isArray(fs)) for (const f of fs) if (f?.id) friendAvail.set(f.id, String(f.availability || '').toLowerCase());
    // 好友进本地玩家索引: 搜索时只输名字就能查到
    if (Array.isArray(fs) && typeof playerIndexFromFriends === 'function') {
      try { playerIndexFromFriends(fs); } catch (e) {}
    }
  }).catch(() => {});
  if (lolAPI.onLcuEvent) {
    lolAPI.onLcuEvent(({ uri, data }) => {
      if (uri === '/lol-chat/v1/friends' && Array.isArray(data)) handleFriendEvent(data);
      else if (/^\/lol-chat\/v1\/friends\/[^/]+$/.test(uri) && data?.availability) handleFriendEvent([data]);
    });
  }
  refreshDuoChips();
}

function parseFriendNotifyList(raw) {
  return String(raw || '').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean);
}

function friendWatchMatch(f) {
  if (!friendNotifyList.length) return true;
  const names = [f.name, f.gameName, f.riotIdGameName].map(v => String(v || '').toLowerCase()).filter(Boolean);
  return friendNotifyList.some(n => names.some(nm => nm.includes(n.toLowerCase())));
}

function handleFriendEvent(friends) {
  for (const f of friends) {
    if (!f?.id) continue;
    const avail = String(f.availability || '').toLowerCase();
    const prev = friendAvail.get(f.id) || 'offline';
    friendAvail.set(f.id, avail);
    if (!friendNotifyEnabled) continue;
    // 上线判定: 离线/隐身/手机在线 -> 任意 PC 在线形态; 游戏中(inGame)与手机登录不提醒
    const wasOffline = prev === 'offline' || prev === 'invisible' || prev === 'mobile';
    const nowOnline = avail && String(f.lol?.gameStatus||f.gameStatus||'').toLowerCase()!=='ingame' && !['offline', 'invisible', 'ingame', 'mobile'].includes(avail);
    if (wasOffline && nowOnline && friendWatchMatch(f)) {
      const name = f.name || f.gameName || f.riotIdGameName || '好友';
      const status = f.gameStatus && f.gameStatus !== 'none' ? ' (' + f.gameStatus + ')' : '';
      lolAPI.notify && lolAPI.notify('好友上线', name + ' 上线了' + status);
      if (typeof showToast === 'function') showToast('👥 ' + name + ' 上线了' + status, 'positive');
    }
  }
}

function toggleFriendNotify(on) {
  friendNotifyEnabled = !!on;
  storeSet('friendNotify', on ? '1' : '');
  const state = document.getElementById('friendNotifyState');
  if (state) { state.textContent = on ? '已开启' : '已关闭'; state.style.color = on ? 'var(--positive)' : ''; }
}

function saveFriendNotifyList() {
  const input = document.getElementById('friendNotifyList');
  const v = (input?.value || '').trim();
  storeSet('friendNotifyList', v);
  friendNotifyList = parseFriendNotifyList(v);
  showToast(friendNotifyList.length ? '关注名单已保存 (' + friendNotifyList.length + ' 人)' : '已设为提醒所有好友', 'positive');
}

// ========== 一键邀请常一起玩的好友 (数据由 home.js 挂到 window._poroDuoList) ==========
function refreshDuoChips() {
  // 首页模板生成后才会更新战绩和所属账号，等本次渲染完成再取数。
  queueMicrotask(renderDuoChips);
}

function renderDuoChips() {
  const box = document.getElementById('duoInviteChips');
  if (!box) return;
  const list = friendDuoList();
  if (!list.length) {
    box.innerHTML = '<span class="tool-state">首页战绩加载后, 这里显示常一起玩的好友</span>';
    return;
  }
  box.innerHTML = list.map(([puuid, f]) => {
    const tag = f.tagLine || '';
    const name = f.name + (tag ? '#' + tag : '');
    let profileIconId = window.PoroFriends?.knownIcon(puuid);
    if (profileIconId == null && puuid && typeof homeGamesData !== 'undefined' && Array.isArray(homeGamesData)) {
      for (const g of homeGamesData) {
        if (!Array.isArray(g?.participants)) continue;
        const player = g.participants.find(p => p?.puuid === puuid);
        // 战绩会把缺失的头像记为 0，继续找同一名玩家的有效记录。
        const id = window.PoroFriends?.profileId(player);
        if (id > 0) { profileIconId = id; break; }
      }
    }
    const face = window.PoroFriends?.portrait({name:f.name, profileIconId}) || '';
    return `<button class="duo-chip" onclick="inviteDuo(${inlineArg(puuid)}, ${inlineArg(name)})" title="邀请 ${escapeHtml(name)} 进入当前房间">${face}${escapeHtml(f.name)}<i>${f.count}场</i></button>`;
  }).join('');
}

function friendDuoList() {
  const me=window.poroSession?.snapshot?.().accountPuuid||window._myPuuid;
  if(!me || typeof homeGamesOwner==='undefined'||homeGamesOwner!==me)return [];
  return window._poroDuoList||[];
}
async function inviteDuo(puuid) {return inviteKnownDuos(String(puuid));}
async function inviteAllDuos() {return inviteKnownDuos(null);}
let friendInvitationBusy=false;
async function inviteKnownDuos(one){
  if(friendInvitationBusy)return;
  if(typeof guardWrite!=='function'||!guardWrite('邀请好友'))return;
  const scope=window.poroSession?.snapshot?.();
  if(!scope?.accountPuuid||!scope.platformId)return showToast('请先登录并载入自己的战绩','negative');
  const active=()=>{
    const now=window.poroSession.snapshot();
    return now.accountPuuid===scope.accountPuuid&&now.platformId===scope.platformId&&now.generation===scope.generation;
  };
  const svc=window.PoroDeskService.create({api:lolAPI,scope:{me:scope.accountPuuid},active,allowed:()=>!complianceOn});
  friendInvitationBusy=true;
  let sent=0;
  try{
    const ids=new Set(friendDuoList().map(([id])=>String(id)).filter(id=>!one||id===one));
    if(!ids.size)return showToast('请先加载本人的首页战绩','negative');
    const data=await svc.friendData();
    const friends=window.PoroDeskModel.friends(data.list,[],[],new Map(),new Map(),new Map())
      .filter(f=>ids.has(f.key)&&f.fid&&f.state==='在线'&&f.canIdentify);
    if(!friends.length)return showToast('当前没有可邀请的在线好友','negative');
    if(!window.confirm('邀请以下 '+friends.length+' 位好友加入当前房间？\n'+friends.map(f=>f.label).join('、')))return;
    for(const f of friends){
      if(sent)await new Promise(r=>setTimeout(r,350));
      await svc.invite(f);sent++;
    }
    showToast('已提交 '+sent+' 个邀请','positive');
  }catch(e){showToast('已提交 '+sent+' 个邀请。'+(/^[一-龥]/.test(e?.message)?e.message:'请检查房间与好友状态。'),'negative');}
  finally{friendInvitationBusy=false;}
}
