// 自动 BP
// 由 _debug_archive/split_renderer.py 从 app.js 抽出; 依赖 utils.js 与 app.js 里的全局函数,
// 因此 index.html 中必须排在 app.js 之前加载。

// ========== 自动BP ==========
let autoBPEnabled = false;
let autoBPHeroes = { ban: [], pick: [] };
let autoBPRules = { mode: 'all', position: 'all' };
let _autoBPBusy = false;   // 正在写客户端；选人保底据此让路
function toggleAutoBP(on) {
  if (on && !guardAutomation('自动BP')) { document.getElementById('autoBPToggle').checked = false; return; }
  autoBPEnabled = on;
  if (typeof automationLog === 'function') automationLog('自动 BP', on ? '已开启' : '已关闭');
  const status = document.getElementById('autoBPStatus');
  if (status) {
    status.textContent = on ? '已开启' : '未开启';
    status.style.color = on ? 'var(--positive)' : '';
  }
  saveConfig('autoBPEnabled');
}

let premadeNotifyOn = true;
function togglePremadeNotify(on) {
  premadeNotifyOn = on;
  storeSet('premadeNotify', on ? '1' : '0');
  document.getElementById("premadeNotifyState").textContent = on ? "已开启" : "已关闭";
}
function showAutoBPConfig() {
  // 存档恢复和撤销可能已经替换了整份名单。打开编辑器时以当前存储为准，
  // 避免下次添加英雄时把恢复前的旧选项一起写回。
  if (typeof safeParseStore === 'function') {
    autoBPHeroes = safeParseStore('autoBPHeroes', {ban:[],pick:[]},
      value => value && Array.isArray(value.ban) && Array.isArray(value.pick));
    autoBPRules = {mode:'all',position:'all',...safeParseStore('autoBPRules', {},
      value => value && typeof value === 'object' && !Array.isArray(value))};
  }
  document.getElementById('autoBPModal').classList.add('show');
  const mode = document.getElementById('autoBPMode'), position = document.getElementById('autoBPPosition');
  if (mode) mode.value = autoBPRules.mode || 'all';
  if (position) position.value = autoBPRules.position || 'all';
  renderAutoBPHeroList();
}
function saveAutoBPRules() {
  autoBPRules = {
    mode: document.getElementById('autoBPMode')?.value || 'all',
    position: document.getElementById('autoBPPosition')?.value || 'all'
  };
  storeSet('autoBPRules', JSON.stringify(autoBPRules));
}
function autoBPRuleMatches(rule, queueId, position) {
  const value = rule || {};
  const queue = Number(queueId) || 0;
  const isAram = queue === 450 || queue === 2400;
  if (value.mode === 'aram' && !isAram) return false;
  if (value.mode === 'sr' && isAram) return false;
  if (value.position && value.position !== 'all' && String(position || '').toUpperCase() !== value.position) return false;
  return true;
}
function closeAutoBPModal() {
  document.getElementById('autoBPModal').classList.remove('show');
}
function addAutoBPHero(type) {
  const input = document.getElementById(type === 'ban' ? 'autoBPBanInput' : 'autoBPPickInput');
  const val = input.value.trim();
  if (!val) return;
  let heroId = parseInt(val);
  if (isNaN(heroId)) {
    // 按名字/称号搜索 (zh_CN 的 name 字段是称号)
    const found = Object.values(allChampions).find(c =>
      c.name === val || (c.title || '') === val || c.id?.toLowerCase() === val.toLowerCase() ||
      (c.name || '').includes(val) || (c.title || '').includes(val)
    );
    if (found) heroId = Number(found.key);
  }
  // 旧名单可能同时包含字符串编号和数字编号。保留顺序，按数字比较新项。
  if (Number.isSafeInteger(heroId) && heroId > 0 && !autoBPHeroes[type].some(id => Number(id) === heroId)) {
    autoBPHeroes[type].push(heroId);
    storeSet('autoBPHeroes', JSON.stringify(autoBPHeroes));
    input.value = '';
    renderAutoBPHeroList();
  }
}
function removeAutoBPHero(type, idx) {
  autoBPHeroes[type].splice(idx, 1);
  storeSet('autoBPHeroes', JSON.stringify(autoBPHeroes));
  renderAutoBPHeroList();
}
function renderAutoBPHeroList() {
  // autoBPHeroes 存的是数字 key, 而 allChampions 以英文 id 为索引,
  // 直接 allChampions[id] 恒为 undefined —— 必须经 champNumMap 反查。
  if (typeof ensureChampMap === 'function') ensureChampMap();
  ['ban', 'pick'].forEach(type => {
    const el = document.getElementById(type === 'ban' ? 'autoBPBanList' : 'autoBPPickList');
    if (!el) return;
    el.innerHTML = autoBPHeroes[type].map((id, i) => {
      const name = champNumMap?.[String(id)]?.name
        || Object.values(allChampions).find(c => String(c.key) === String(id))?.name
        || id;
      return `<span style="display:inline-flex;align-items:center;gap:2px;background:#2a2a3a;padding:2px 6px;border-radius:4px;font-size:11px;">
        ${escapeHtml(String(name))} <span onclick="removeAutoBPHero('${type}',${i})" style="cursor:pointer;color:var(--negative);">×</span>
      </span>`;
    }).join('');
  });
}
async function doAutoBP() {
  const validAction = typeof clientActionGuard === 'function' ? clientActionGuard() : () => !complianceOn;
  if (!autoBPEnabled || !lcuConnected || complianceOn) return;
  // 选人保底要知道 BP 是不是正在写客户端，避免两边同时 PATCH 同一动作互相覆盖。
  if (_autoBPBusy) return;
  _autoBPBusy = true;
  try {
    const session = await lolAPI.lcuRequest('GET', '/lol-champ-select/v1/session');
    if (!session || !session.actions) return;
    
    const mySlot = (session.myTeam || []).find(p => p.puuid === window._myPuuid);
    if (!mySlot) return;
    let queueId = 0;
    try {
      const flow = await lolAPI.lcuRequest('GET', '/lol-gameflow/v1/session');
      queueId = flow?.gameData?.queue?.id || flow?.gameData?.queueId || 0;
      window.updateAutomationModeContext?.(queueId, flow?.gameData?.queue?.gameMode || flow?.map?.gameMode || '');
    } catch (e) {}
    if (window.automationModeAllows && !window.automationModeAllows('autoBPToggle', queueId)) return;
    if (!autoBPRuleMatches(autoBPRules, queueId, mySlot.assignedPosition || mySlot.position)) return;
    
    const allActions = session.actions.flat();
    const myActions = allActions.filter(a => a.actorCellId === mySlot.cellId && !a.completed);
    
    for (const action of myActions) {
      if (action.type === 'ban' && autoBPHeroes.ban.length > 0) {
        const order = window.PoroAutoBPSmart
          ? await window.PoroAutoBPSmart.smartOrder('ban', { session, manual: autoBPHeroes.ban })
          : autoBPHeroes.ban;
        for (const heroId of order) {
          if (!validAction() || !autoBPEnabled) return;
          try {
            // LCU 对 4xx/5xx 不抛异常而是返回带 __error 的对象(与 bench.js/home.js
            // 的约定一致), 必须显式检查, 否则第一个被拒的英雄会 break 掉整个备选列表。
            const r = await lolAPI.lcuRequest('PATCH', `/lol-champ-select/v1/session/actions/${action.id}`, { championId: heroId });
            if (r && r.__error) continue;
            // ban 与 pick 一样: PATCH 只是"悬停", 轮到我们时必须 POST complete 才算锁定。
            if (action.isInProgress && validAction() && autoBPEnabled) {
              await lolAPI.lcuRequest('POST', `/lol-champ-select/v1/session/actions/${action.id}/complete`);
            }
            break;
          } catch (e) {}
        }
      } else if (action.type === 'pick' && autoBPHeroes.pick.length > 0) {
        // 预选→锁定: PATCH 设英雄后, 轮到我们(isInProgress)时 POST complete 完成选择
        const order = window.PoroAutoBPSmart
          ? await window.PoroAutoBPSmart.smartOrder('pick', { session, manual: autoBPHeroes.pick })
          : autoBPHeroes.pick;
        for (const heroId of order) {
          if (!validAction() || !autoBPEnabled) return;
          try {
            const r = await lolAPI.lcuRequest('PATCH', `/lol-champ-select/v1/session/actions/${action.id}`, { championId: heroId });
            if (r && r.__error) continue;
            if (action.isInProgress && validAction() && autoBPEnabled) {
              await lolAPI.lcuRequest('POST', `/lol-champ-select/v1/session/actions/${action.id}/complete`);
            }
            break;
          } catch (e) {}
        }
      }
    }
  } catch (e) {} finally { _autoBPBusy = false; }
}
