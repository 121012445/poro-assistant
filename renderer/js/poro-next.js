'use strict';
// 下一批增量层（参考 Sona / 悠米助手的可学习点）：
//   ① 命名配置存档（多份「设置 + 热键 + 界面偏好」快照，一键恢复/导出/导入）
//   ② 选人头像近期胜率分档角标（贴现有 #page-live .lp-champ，点头像照旧打开玩家抽屉）
// 纯增量：不改 live.js / persist.js / 主进程，不碰热键注册、支付、下单与战绩账本。
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function log(msg) { try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[PORO-NEXT] ' + msg); } catch (e) {} }

  // ==========================================================================
  // ① 命名配置存档
  // ==========================================================================
  const SLOT_KEY = 'poroConfigSlotsV1';
  const MAX_SLOTS = 10;
  const WR_KEY = 'poroWrBadgeV1';

  // 只保存"设置 + 热键 + 界面偏好"，与 persist.js 导入白名单中的设置类保持一致。
  // 刻意排除 gameLedger / encounters / playerMarks / blacklist 等数据与任何支付、下单字段。
  const CONFIG_KEYS = [
    'autoAccept', 'autoAcceptDelaySec', 'autoBPEnabled', 'autoBPHeroes', 'autoBPRules', 'autoRune',
    'gsLockOn', 'gsCameraMode', 'premadeNotify', 'theme', 'uiTheme', 'navCollapsed',
    'dutyLabels', 'augmentJournal', 'autoHonor', 'autoReconnect', 'autoReturnLobby', 'autoReturnQueue',
    'benchAlert', 'benchOverlay', 'bpOverlay', 'chatLock', 'chatLockValue', 'chatStatusMessage',
    'benchSwapMode', 'benchClickArea', 'benchClickPerRow',
    'spellLockOn', 'spellLockIds', 'compliance', 'hexDataScope', 'includePractice', 'opggLoadout',
    'sideAnnounce', 'automationModeMatrix', 'aiReviewStyle', 'commentaryRate', 'commentaryVolume',
    'commentaryEngine', 'commentaryVoice', 'commentaryStyle', 'liveTips', 'liveBoard',
    'gameTranslate', 'translateTarget', 'gtAutoMine', 'pickGuard', 'pickGuardLockSec'
  ];
  const CONFIG_PREFIXES = ['hotkey_'];
  const PREF_KEYS = [
    'poroUiDensityV1', 'poroHomeRowDensity', 'poroHomeModulesV1', 'poroHomeFiltersV1',
    'poroUiStyleStandard', 'poro.sidebarWidth', 'poro.statusCenterOpen'
  ];
  const HOTKEY_KEYS = CONFIG_PREFIXES;

  function isConfigKey(k) {
    return CONFIG_KEYS.includes(k) || CONFIG_PREFIXES.some(p => k.indexOf(p) === 0);
  }
  function captureCurrent() {
    const config = {};
    try {
      const keys = typeof storeKeys === 'function' ? storeKeys() : [];
      for (const k of keys) {
        if (!isConfigKey(k)) continue;
        const v = typeof storeGet === 'function' ? storeGet(k) : null;
        if (v !== null && v !== undefined) config[k] = String(v);
      }
    } catch (e) { log('capture config failed: ' + e.message); }
    const prefs = {};
    for (const k of PREF_KEYS) {
      try { const v = localStorage.getItem(k); if (v !== null) prefs[k] = v; } catch (e) {}
    }
    return { config, prefs };
  }
  function loadSlots() {
    try {
      const arr = JSON.parse(localStorage.getItem(SLOT_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter(s => s && typeof s === 'object' && s.id && s.config) : [];
    } catch (e) { return []; }
  }
  function saveSlots(list) {
    try { localStorage.setItem(SLOT_KEY, JSON.stringify(list.slice(0, MAX_SLOTS))); return true; }
    catch (e) { log('save slots failed: ' + e.message); return false; }
  }
  function diffCount(slot, cur) {
    const a = slot.config || {}, b = cur.config || {}, p = slot.prefs || {}, q = cur.prefs || {};
    let n = 0;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) n++;
    for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) if (p[k] !== q[k]) n++;
    return n;
  }
  function fmtTime(ts) {
    const d = new Date(ts || Date.now());
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function createSlot(name, note, snapshot) {
    const cur = snapshot || captureCurrent();
    const slots = loadSlots();
    const clean = String(name || '').trim().slice(0, 32) || ('存档 ' + fmtTime(Date.now()));
    const item = {
      id: 's' + Date.now() + Math.random().toString(36).slice(2, 7),
      kind: 'poro-config-slot', version: 1,
      name: clean, note: String(note || '').slice(0, 80),
      at: Date.now(),
      config: cur.config, prefs: cur.prefs
    };
    slots.unshift(item);
    if (slots.length > MAX_SLOTS) slots.length = MAX_SLOTS;
    return saveSlots(slots) ? item : null;
  }
  async function restoreSlot(id) {
    const slots = loadSlots();
    const idx = slots.findIndex(s => s.id === id);
    if (idx < 0) return { ok: false, msg: '存档不存在' };
    const slot = slots[idx];
    // 恢复前自动留一份现场快照，避免误恢复无法回退
    const backup = createSlot('恢复前快照 · ' + fmtTime(Date.now()), '自动创建于恢复「' + slot.name + '」之前');
    let changed = 0;
    for (const [k, v] of Object.entries(slot.config || {})) {
      if (!isConfigKey(k)) continue;
      if (typeof storeSet === 'function') { storeSet(k, v); changed++; }
    }
    for (const [k, v] of Object.entries(slot.prefs || {})) {
      if (!PREF_KEYS.includes(k)) continue;
      try { localStorage.setItem(k, v); changed++; } catch (e) {}
    }
    let flushed = false;
    try { if (typeof flushStoreSave === 'function') flushed = await flushStoreSave(); } catch (e) {}
    log('restored ' + slot.name + ' keys=' + changed + ' flushed=' + flushed);
    if (!flushed) return {ok:false, msg:'暂未写入磁盘，请核对保存状态并重试。'};
    return { ok: true, name: slot.name, changed, backup: !!backup, flushed };
  }
  function exportSlotFile(id) {
    const slot = loadSlots().find(s => s.id === id);
    if (!slot) return;
    try {
      const blob = new Blob([JSON.stringify(slot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'poro-slot-' + slot.name.replace(/[\\/:*?"<>|]/g, '_') + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (e) { log('export slot failed: ' + e.message); }
  }
  function importSlotJson(obj) {
    if (!obj || obj.kind !== 'poro-config-slot' || !obj.config || typeof obj.config !== 'object') return null;
    const slots = loadSlots();
    const cleanCfg = {};
    for (const [k, v] of Object.entries(obj.config)) if (isConfigKey(k)) cleanCfg[k] = String(v);
    const cleanPrefs = {};
    for (const [k, v] of Object.entries(obj.prefs || {})) if (PREF_KEYS.includes(k)) cleanPrefs[k] = String(v);
    const item = {
      id: 's' + Date.now() + Math.random().toString(36).slice(2, 7),
      kind: 'poro-config-slot', version: 1,
      name: (String(obj.name || '导入存档').trim().slice(0, 32) + ' (导入)').slice(0, 32),
      note: String(obj.note || '').slice(0, 80),
      at: Date.now(),
      config: cleanCfg, prefs: cleanPrefs
    };
    slots.unshift(item);
    if (slots.length > MAX_SLOTS) slots.length = MAX_SLOTS;
    return saveSlots(slots) ? item : null;
  }

  let slotModal = null;
  function ensureSlotModal() {
    if (slotModal) return slotModal;
    const m = document.createElement('div');
    m.id = 'poroSlotModal';
    m.className = 'poro-slot-modal';
    m.hidden = true;
    m.innerHTML =
      '<div class="poro-slot-panel" role="dialog" aria-modal="true" aria-label="配置存档">' +
        '<div class="poro-slot-head"><b>配置存档</b><button type="button" class="poro-slot-close" aria-label="关闭">×</button></div>' +
        '<p class="poro-slot-sub">保存多份命名「设置 + 热键 + 界面偏好」快照，一键恢复或导出。不含战绩账本、黑名单与支付数据。</p>' +
        '<div class="poro-slot-create">' +
          '<input type="text" id="poroSlotName" maxlength="32" placeholder="存档名称，如：排位上分配置">' +
          '<button type="button" class="poro-res-btn is-on" id="poroSlotSaveBtn">保存当前</button>' +
          '<button type="button" class="poro-res-btn" id="poroSlotImportBtn">导入存档</button>' +
          '<input type="file" id="poroSlotFile" accept=".json,application/json" hidden>' +
        '</div>' +
        '<div id="poroSlotList" class="poro-slot-list"></div>' +
        '<div class="poro-slot-foot">最多 ' + MAX_SLOTS + ' 份 · 恢复前自动留现场快照 · 热键类改动需重启 Poro 生效</div>' +
      '</div>';
    document.body.appendChild(m);
    slotModal = m;
    m.querySelector('.poro-slot-close').addEventListener('click', () => { m.hidden = true; });
    m.addEventListener('click', e => { if (e.target === m) m.hidden = true; });
    $('#poroSlotSaveBtn', m).addEventListener('click', () => {
      const inp = $('#poroSlotName', m);
      const item = createSlot(inp.value);
      if (!item) return setSlotMsg('保存失败：本机存储空间不足');
      inp.value = '';
      renderSlotList();
      setSlotMsg('已保存「' + item.name + '」');
    });
    $('#poroSlotName', m).addEventListener('keydown', e => {
      if (e.key === 'Enter') $('#poroSlotSaveBtn', m).click();
    });
    $('#poroSlotImportBtn', m).addEventListener('click', () => $('#poroSlotFile', m).click());
    $('#poroSlotFile', m).addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const obj = JSON.parse(await f.text());
        const item = importSlotJson(obj);
        if (!item) return setSlotMsg('不是有效的 Poro 配置存档');
        renderSlotList();
        setSlotMsg('已导入「' + item.name + '」');
      } catch (err) { setSlotMsg('导入失败：文件格式错误'); }
    });
    $('#poroSlotList', m).addEventListener('click', async e => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const row = btn.closest('.poro-slot-row');
      const id = row && row.dataset.id;
      const act = btn.dataset.act;
      if (!id) return;
      const slot = loadSlots().find(s => s.id === id);
      if (!slot) return;
      if (act === 'restore') {
        if (!window.confirm('恢复「' + slot.name + '」？\n当前设置会先自动存一份「恢复前快照」，热键改动需重启生效。')) return;
        const r = await restoreSlot(id);
        renderSlotList();
        setSlotMsg(r.ok ? ('已恢复「' + r.name + '」共 ' + r.changed + ' 项' + (r.backup ? '（已留恢复前快照）' : '')) : r.msg);
        try { if (typeof toolMsg === 'function') toolMsg('已恢复配置存档「' + r.name + '」，热键改动请重启 Poro 生效'); } catch (e2) {}
      } else if (act === 'export') {
        exportSlotFile(id);
      } else if (act === 'delete') {
        const slots = loadSlots().filter(s => s.id !== id);
        saveSlots(slots);
        renderSlotList();
        setSlotMsg('已删除「' + slot.name + '」');
      }
    });
    return m;
  }
  let slotMsg = '';
  function setSlotMsg(txt) {
    slotMsg = txt;
    const el = $('#poroSlotList');
    if (el) renderSlotList();
  }
  function slotMetaHtml(s, cur) {
    const n = Object.keys(s.config || {}).length + Object.keys(s.prefs || {}).length;
    const d = diffCount(s, cur);
    return fmtTime(s.at) + ' · ' + n + ' 项设置' +
      (d ? ' · <em class="poro-slot-diff">与当前不同 ' + d + ' 项</em>' : ' · 与当前一致');
  }
  function refreshSlotDiffs() {
    const box = $('#poroSlotList');
    if (!box || !slotModal || slotModal.hidden) return;
    const slots = loadSlots();
    const cur = captureCurrent();
    $$('.poro-slot-row', box).forEach(row => {
      const s = slots.find(x => x.id === row.dataset.id);
      const meta = $('.poro-slot-meta', row);
      if (s && meta) meta.innerHTML = slotMetaHtml(s, cur);
    });
  }
  function renderSlotList() {
    const box = $('#poroSlotList');
    if (!box) return;
    const slots = loadSlots();
    const cur = captureCurrent();
    if (!slots.length) {
      box.innerHTML = '<div class="poro-slot-empty">还没有存档。输入名称点「保存当前」，就能留一份可随时回退的配置快照。</div>' +
        (slotMsg ? '<div class="poro-slot-msg">' + esc(slotMsg) + '</div>' : '');
      return;
    }
    box.innerHTML = slots.map(s => {
      return '<div class="poro-slot-row" data-id="' + esc(s.id) + '">' +
        '<div class="poro-slot-main"><b>' + esc(s.name) + '</b>' +
          '<span class="poro-slot-meta">' + slotMetaHtml(s, cur) + '</span></div>' +
        '<div class="poro-slot-act">' +
          '<button type="button" class="poro-res-btn" data-act="restore" title="恢复这份存档">恢复</button>' +
          '<button type="button" class="poro-res-btn" data-act="export" title="导出为 JSON 文件">导出</button>' +
          '<button type="button" class="poro-res-btn" data-act="delete" title="删除">删除</button>' +
        '</div></div>';
    }).join('') + (slotMsg ? '<div class="poro-slot-msg">' + esc(slotMsg) + '</div>' : '');
  }
  function openSlotModal() {
    const m = ensureSlotModal();
    slotMsg = '';
    m.hidden = false;
    renderSlotList();
    setTimeout(() => { const inp = $('#poroSlotName', m); if (inp) inp.focus(); }, 60);
  }
  function injectSlotEntry() {
    const card = $$('.tool-card').find(c => { const h = $('h3', c); return h && /数据备份与恢复/.test(h.textContent); });
    if (!card) return;
    const row = $('.tool-row', card);
    if (!row || $('#poroSlotEntry')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'poroSlotEntry';
    btn.className = 'btn-secondary';
    btn.textContent = '配置存档';
    btn.title = '多份命名「设置 + 热键 + 界面偏好」快照';
    btn.addEventListener('click', openSlotModal);
    row.appendChild(btn);
  }

  // ==========================================================================
  // ② 选人头像近期胜率分档角标
  // ==========================================================================
  function wrEnabled() {
    try { return localStorage.getItem(WR_KEY) !== '0'; } catch (e) { return true; }
  }
  function toggleWrBadge() {
    const next = !wrEnabled();
    try { localStorage.setItem(WR_KEY, next ? '1' : '0'); } catch (e) {}
    if (!next) clearWrBadges();
    else syncWrBadges();
    return next;
  }
  function wrTierOf(wins, games) {
    if (games < 5) return null;
    const wr = Math.round(wins / games * 100);
    if (wr >= 60) return { cls: 'is-high', text: wr + '%', hint: '高胜率' };
    if (wr >= 55) return { cls: 'is-good', text: wr + '%', hint: '偏高' };
    if (wr <= 35) return { cls: 'is-weak', text: wr + '%', hint: '低胜率' };
    if (wr <= 45) return { cls: 'is-low', text: wr + '%', hint: '偏低' };
    return null; // 46~54% 不作分档，避免噪音
  }
  function computeWr(p) {
    const recent = (p && Array.isArray(p.recent)) ? p.recent : [];
    let wins = 0;
    for (const r of recent) if (r && (r.win === true || r.win === 'Win')) wins++;
    return { wins, games: recent.length, tier: wrTierOf(wins, recent.length) };
  }
  function clearWrBadges() {
    $$('.poro-wr-badge-wrap').forEach(wrap => {
      const img = $('img.lp-champ', wrap);
      if (img && wrap.parentNode) wrap.parentNode.insertBefore(img, wrap);
      wrap.remove();
    });
    $$('.poro-wr-badge').forEach(b => b.remove());
  }
  function syncWrBadges() {
    const page = $('#page-live');
    if (!page || !page.classList.contains('active') || !wrEnabled()) return;
    const map = (window._poroLivePlayerMap instanceof Map) ? window._poroLivePlayerMap : null;
    const rows = $$('.lp-row[data-player-key]', page).filter(r => $('img.lp-champ', r));
    for (const row of rows) {
      let img = $('img.lp-champ', row);
      let wrap = img.parentElement && img.parentElement.classList.contains('poro-wr-badge-wrap') ? img.parentElement : null;
      if (!wrap) {
        const parent = img.parentNode;
        if (!parent) continue;
        wrap = document.createElement('div');
        wrap.className = 'poro-wr-badge-wrap';
        parent.insertBefore(wrap, img);
        wrap.appendChild(img);
      }
      const key = row.getAttribute('data-player-key');
      const p = map ? map.get(key) : null;
      const info = computeWr(p);
      let badge = $('.poro-wr-badge', wrap);
      if (!info.tier) {
        if (badge) badge.remove();
        continue;
      }
      const title = '近 ' + info.games + ' 场胜率 ' + info.tier.text + '（' + info.wins + ' 胜）· ' + info.tier.hint + ' · 点击查看详细战绩';
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'poro-wr-badge';
        badge.style.pointerEvents = 'none';
        wrap.appendChild(badge);
      }
      badge.className = 'poro-wr-badge ' + info.tier.cls;
      badge.textContent = info.tier.text;
      badge.title = title;
    }
  }

  // ==========================================================================
  // 初始化：幂等监听 + Esc 关闭
  // ==========================================================================
  let raf = 0;
  function schedule() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      try { injectSlotEntry(); syncWrBadges(); } catch (e) { log('sync failed: ' + e.message); }
    });
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && slotModal && !slotModal.hidden) { slotModal.hidden = true; e.stopPropagation(); }
  });
  window.poroOpenConfigSlots = openSlotModal;
  window.poroToggleWrBadge = toggleWrBadge;
  window.poroWrBadgeEnabled = wrEnabled;
  window.poroSyncWrBadges = syncWrBadges;
  window.poroSyncSlotEntry = injectSlotEntry;

  setTimeout(() => {
    try {
      injectSlotEntry();
      syncWrBadges();
      const obs = new MutationObserver(schedule);
      obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-player-key'] });
      setInterval(syncWrBadges, 1500);
      setInterval(refreshSlotDiffs, 800);
    } catch (e) { log('init failed: ' + e.message); }
  }, 450);
})();
