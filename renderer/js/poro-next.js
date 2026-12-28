'use strict';
// 下一批增量层（参考 Sona / 悠米助手的可学习点）：
//   ① 命名配置存档（多份「设置 + 热键 + 界面偏好」快照，一键恢复/导出/导入）
//   ② 选人头像近期胜率分档角标（贴现有 #page-live .lp-champ，点头像照旧打开玩家抽屉）
// 存档写入通过 persist.js 串行提交，撤销信息与手动存档分开保存。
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
  const PREF_KEYS = [
    'poroUiDensityV1', 'poroHomeRowDensity', 'poroHomeModulesV1', 'poroHomeFiltersV1',
    'poroUiStyleStandard', 'poro.sidebarWidth', 'poro.statusCenterOpen'
  ];
  const UNDO_KEY = 'poroConfigUndoV1';
  const FULL = '已存满 10 份，请先备份并删除一份不再需要的存档。';
  const INVALID = '存档格式或设置值无效，未更改设置。';
  const BLOCKED = '上次恢复未完成，已保留恢复前快照并暂停覆盖。请检查存储空间后点“重试回退”。';
  const record = obj => obj && typeof obj === 'object' && !Array.isArray(obj);
  const isConfigKey = k => CONFIG_KEYS.includes(k) || /^hotkey_(?:f[6-9]|f10|f11|mark|duty)$/.test(k);
  let busy = false, blocked = false, listError = false;
  window.poroRestoreBusy = () => busy || blocked;

  function checkValue(k, v) {
    if (typeof v !== 'string') return false;
    if (k === 'poroUiDensityV1') return window.poroUiDensity?.isValid(v);
    if (k === 'poroHomeRowDensity') return ['compact','detailed'].includes(v);
    if (k === 'autoAcceptDelaySec') return /^(?:[0-9]|10)$/.test(v);
    if (k === 'autoBPHeroes') {
      const heroes = JSON.parse(v);
      return record(heroes) && [heroes.ban, heroes.pick].every(a => Array.isArray(a) &&
        a.every(id => (typeof id === 'string' || typeof id === 'number') && Number.isSafeInteger(+id) && +id > 0));
    }
    if (['autoBPRules','automationModeMatrix','liveTips','opggLoadout','poroHomeModulesV1','poroHomeFiltersV1'].includes(k)) {
      return !!record(JSON.parse(v));
    }
    if (k === 'spellLockIds') {
      // spell-lock.js 也接受从旧备份恢复的 {ids: [D, F]}。
      const raw = JSON.parse(v);
      const ids = record(raw) ? raw.ids : raw;
      return Array.isArray(ids) && ids.length === 2 && ids.every(id =>
        (typeof id === 'string' || typeof id === 'number') && Number.isSafeInteger(+id) && +id > 0
      ) && +ids[0] !== +ids[1];
    }
    if (/^(?:autoAccept|autoBPEnabled|autoRune|gsLockOn|premadeNotify|autoHonor|autoReconnect|autoReturnLobby|autoReturnQueue|benchAlert|benchOverlay|bpOverlay|chatLock|spellLockOn|compliance|includePractice|sideAnnounce|liveBoard|gameTranslate|gtAutoMine|pickGuard|poroUiStyleStandard|poro\.statusCenterOpen)$/.test(k)) return ['', '0', '1'].includes(v);
    return true;
  }
  // Existing v1 slots are patches. Omitted or unsupported keys are never reset.
  // Only our own inverse patch can delete a key that did not previously exist.
  function parseSlot(slot, inverse = false) {
    if (!record(slot) || !record(slot.config) || (slot.prefs !== undefined && !record(slot.prefs))) throw Error(INVALID);
    if (!inverse && (slot.kind !== 'poro-config-slot' || slot.version !== 1)) throw Error(INVALID);
    if (slot.name !== undefined && typeof slot.name !== 'string') throw Error(INVALID);
    const config = {}, prefs = {};
    for (const [src, dest, allowed] of [[slot.config, config, isConfigKey], [slot.prefs || {}, prefs, k => PREF_KEYS.includes(k)]]) {
      for (const [k, v] of Object.entries(src)) {
        if (!allowed(k)) continue;
        if (inverse ? v !== null && typeof v !== 'string' : !checkValue(k, v)) throw Error(INVALID);
        dest[k] = v;
      }
    }
    if (!Object.keys(config).length && !Object.keys(prefs).length) throw Error(INVALID);
    return { name: slot.name?.trim().slice(0, 32) || '未命名存档', at: slot.at, config, prefs };
  }
  function captureCurrent() {
    const config = {}, prefs = {};
    for (const k of storeKeys()) if (isConfigKey(k)) config[k] = storeGet(k);
    for (const k of PREF_KEYS) {
      const value = localStorage.getItem(k);
      if (value !== null) prefs[k] = value;
    }
    return { config, prefs };
  }
  function loadSlots() {
    try {
      const arr = JSON.parse(localStorage.getItem(SLOT_KEY) ?? '[]');
      if (!Array.isArray(arr) || arr.some(s => !record(s) || typeof s.id !== 'string' || !s.id) ||
          new Set(arr.map(s => s.id)).size !== arr.length) throw Error();
      listError = false;
      return arr;
    } catch (_) { listError = true; return []; }
  }
  function saveSlots(list) {
    if (busy || blocked || listError || list.length > MAX_SLOTS) return false;
    try { localStorage.setItem(SLOT_KEY, JSON.stringify(list)); return true; }
    catch (e) { log('save slots failed: ' + e.message); return false; }
  }
  function diffCount(slot, cur) {
    let count = 0;
    for (const section of ['config','prefs']) {
      for (const [k,v] of Object.entries(slot[section] || {})) if (v !== cur[section][k]) count++;
    }
    return count;
  }
  function fmtTime(ts) {
    const d = new Date(ts || Date.now());
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function createSlot(name, note, snapshot) {
    let cur;
    try { cur = snapshot || captureCurrent(); } catch (_) { return null; }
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
    return saveSlots(slots) ? item : null;
  }
  // One localStorage write atomically exchanges the undo pointer. During a
  // transaction the previous pointer and the inverse patch coexist. If Poro
  // closes between writes the pending patch remains available after restart.
  function journal() {
    const entry = JSON.parse(localStorage.getItem(UNDO_KEY) ?? '{}');
    if (!record(entry)) throw Error();
    return {
      undo: entry.undo ? parseSlot(entry.undo, true) : null,
      pending: entry.pending ? parseSlot(entry.pending, true) : null
    };
  }
  function writeLocal(key, value) {
    if (localStorage.getItem(key) === value) return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    if (localStorage.getItem(key) !== value) throw Error();
  }
  function writeJournal(undo, pending = null) {
    writeLocal(UNDO_KEY, undo || pending ? JSON.stringify({undo, pending}) : null);
  }
  function inverseOf(slot) {
    const config = {}, prefs = {};
    for (const k of Object.keys(slot.config)) config[k] = storeGet(k);
    for (const k of Object.keys(slot.prefs)) prefs[k] = localStorage.getItem(k);
    return { name:slot.name, at:Date.now(), config, prefs };
  }
  function syncPrefs() {
    try { window.poroUiDensity?.restore(); } catch (e) { log('density refresh failed: ' + e.message); }
  }
  async function revert(before, undo, configWritten) {
    let ok = true;
    if (configWritten) {
      try { ok = await writeStoreSlot(before.config); } catch (_) { ok = false; }
    }
    for (const [k,v] of Object.entries(before.prefs)) {
      try { writeLocal(k, v); } catch (_) { ok = false; }
    }
    if (ok) {
      try { writeJournal(undo); } catch (_) { ok = false; }
    }
    syncPrefs();
    return ok;
  }
  async function restoreSlot(id, action) {
    if (busy) return;
    if (blocked && action !== 'recover') return BLOCKED;
    if (window.poroDensityDirty?.()) return '界面密度尚未保存，请先重试保存密度。';
    let saved, slot;
    try { saved = journal(); }
    catch (_) { return '无法读取撤销记录，已保留原数据。请检查本机存储后重试。'; }
    if (saved.pending && action !== 'recover') return BLOCKED;
    try {
      if (action === 'recover') slot = saved.pending;
      else if (action === 'undo') slot = saved.undo;
      else slot = parseSlot(loadSlots().find(s => s.id === id));
      if (!slot) return '没有可用的恢复前快照。';
    } catch (_) { return INVALID; }
    const prompt = action === 'recover' ? '重试回退到操作前的配置？' :
      action === 'undo' ? '撤销上次恢复「' + slot.name + '」？将还原该次涉及的设置。' :
      '恢复「' + slot.name + '」？恢复成功后将替换上一次撤销记录。';
    if (!window.confirm(prompt + '\n热键等设置重启 Poro 后生效。')) return;
    busy = true;
    let locked = false;
    try {
      renderSlotList();
      locked = await beginStoreSlot();
      if (!locked) return '当前配置尚未保存，已停止恢复。请检查保存状态后重试。';
      guardStoreSlot(Object.keys(slot.config));
      if (action === 'recover') {
        blocked = !await revert(slot, saved.undo, true);
        return blocked ? BLOCKED : '回退成功，已还原操作前的配置，请重启 Poro。';
      }
      let before;
      try {
        before = inverseOf(slot);
        writeJournal(saved.undo, before);
      } catch (_) { return '无法保存恢复前快照，未更改设置。请检查本机存储后重试。'; }
      let configWritten = false, reason;
      try {
        for (const [k,v] of Object.entries(slot.prefs)) {
          const label = k === 'poroUiDensityV1' ? '界面密度' : k === 'poroHomeRowDensity' ? '战绩行' : '界面偏好（' + k + '）';
          reason = label + '未能写入';
          writeLocal(k, v);
        }
        reason = '配置文件未能写入';
        if (!await writeStoreSlot(slot.config)) throw Error();
        configWritten = true;
        reason = '撤销记录未能更新';
        writeJournal(action === 'undo' ? null : before);
      } catch (_) {
        blocked = !await revert(before, saved.undo, configWritten);
        return reason + '。' + (blocked ? BLOCKED : '已取消本次操作，原设置已保留，请重试。');
      }
      syncPrefs();
      return (action === 'undo' ? '已撤销上次恢复' : '已恢复「' + slot.name + '」，可撤销本次恢复') + '。热键等设置重启后生效。';
    } finally {
      if (locked) endStoreSlot(blocked);
      busy = false;
    }
  }
  try {
    const { pending } = journal();
    if (pending) {
      blocked = true;
      guardStoreSlot(Object.keys(pending.config));
      setTimeout(() => storeNotice('配置存档回退未完成。请打开“配置存档”，点“重试回退”。', true), 800);
    }
  } catch (_) { /* 读取异常时仍可查看手动列表。恢复前必须能完整读取撤销记录。 */ }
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
    let parsed;
    try { parsed = parseSlot(obj); } catch (_) { return null; }
    return createSlot((parsed.name.slice(0, 27) + ' (导入)'), obj.note, parsed);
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
        '<p class="poro-slot-sub">保存设置、热键与界面偏好。不含战绩账本、黑名单与支付数据。</p>' +
        '<div class="poro-slot-create">' +
          '<input type="text" id="poroSlotName" maxlength="32" placeholder="存档名称，如：排位上分配置">' +
          '<button type="button" class="poro-res-btn is-on" id="poroSlotSaveBtn">保存当前</button>' +
          '<button type="button" class="poro-res-btn" id="poroSlotImportBtn">导入存档</button>' +
          '<input type="file" id="poroSlotFile" accept=".json,application/json" hidden>' +
        '</div>' +
        '<div id="poroSlotStatus" class="poro-slot-msg" role="status" hidden></div>' +
        '<div id="poroSlotList" class="poro-slot-list"></div>' +
        '<div class="poro-slot-foot">最多 ' + MAX_SLOTS + ' 份 · 撤销记录独立保存 · 热键等设置重启后生效</div>' +
      '</div>';
    document.body.appendChild(m);
    slotModal = m;
    m.querySelector('.poro-slot-close').addEventListener('click', () => { if (!busy) m.hidden = true; });
    m.addEventListener('click', e => { if (e.target === m && !busy) m.hidden = true; });
    $('#poroSlotSaveBtn', m).addEventListener('click', () => {
      if (busy || blocked) return;
      if (window.poroDensityDirty?.()) return setSlotMsg('界面密度尚未保存，请先重试保存密度。');
      if (loadSlots().length >= MAX_SLOTS) return setSlotMsg(FULL);
      const inp = $('#poroSlotName', m);
      const item = createSlot(inp.value);
      if (!item) return setSlotMsg('保存失败，请检查本机存储后重试。');
      inp.value = '';
      setSlotMsg('已保存「' + item.name + '」');
    });
    $('#poroSlotName', m).addEventListener('keydown', e => {
      if (e.key === 'Enter') $('#poroSlotSaveBtn', m).click();
    });
    $('#poroSlotImportBtn', m).addEventListener('click', () => {
      if (loadSlots().length >= MAX_SLOTS) return setSlotMsg(FULL);
      $('#poroSlotFile', m).click();
    });
    $('#poroSlotFile', m).addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f || busy || blocked) return;
      try {
        if (f.size > 16 * 1024 * 1024) return setSlotMsg('文件过大，无法导入。');
        const obj = JSON.parse(await f.text());
        if (busy || blocked) return;
        if (loadSlots().length >= MAX_SLOTS) return setSlotMsg(FULL);
        const item = importSlotJson(obj);
        if (!item) return setSlotMsg('导入失败，请检查存档格式和本机存储。');
        setSlotMsg('已导入「' + item.name + '」，点击恢复后生效。');
      } catch (err) { setSlotMsg('导入失败：文件格式错误'); }
    });
    $('#poroSlotList', m).addEventListener('click', async e => {
      const btn = e.target.closest('button[data-act]');
      if (!btn || busy) return;
      const row = btn.closest('.poro-slot-row');
      const id = row && row.dataset.id;
      const act = btn.dataset.act;
      if (['restore','undo','recover'].includes(act)) {
        const message = await restoreSlot(id, act);
        if (message) {
          setSlotMsg(message);
          try { if (typeof toolMsg === 'function') toolMsg(esc(message)); } catch (_) {}
        }
        return;
      }
      const slots = loadSlots();
      const slot = slots.find(s => s.id === id);
      if (!slot) return;
      if (act === 'export') exportSlotFile(id);
      else if (act === 'delete' && !blocked) {
        if (!saveSlots(slots.filter(s => s.id !== id))) return setSlotMsg('删除失败，请检查本机存储。');
        setSlotMsg('已删除「' + slot.name + '」');
      }
    });
    return m;
  }
  let slotMsg = '';
  function setSlotMsg(txt) {
    slotMsg = txt;
    renderSlotList();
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
    let cur;
    try { cur = captureCurrent(); } catch (_) { return; }
    $$('.poro-slot-row[data-id]', box).forEach(row => {
      const s = slots.find(x => x.id === row.dataset.id);
      const meta = $('.poro-slot-meta', row);
      if (s && meta) meta.innerHTML = slotMetaHtml(s, cur);
    });
  }
  function renderSlotList() {
    const box = $('#poroSlotList');
    if (!box) return;
    const slots = loadSlots();
    let cur = {config:{},prefs:{}}, undo, error;
    try {
      cur = captureCurrent();
      undo = journal().undo;
    } catch (_) { error = '无法读取偏好或撤销记录，请检查本机存储。'; }
    const status = $('#poroSlotStatus');
    status.textContent = busy ? '正在保存配置，请稍候…' : error || (listError ? '存档列表读取失败，已停止覆盖。' : '') ||
      slotMsg || (blocked ? BLOCKED : '');
    status.hidden = !status.textContent;
    let html = '';
    if (blocked || undo) {
      html += '<div class="poro-slot-row"><div class="poro-slot-main"><b>' +
        (blocked ? '恢复前快照 · 等待回退' : '上次恢复「' + esc(undo.name) + '」') + '</b>' +
        (blocked ? '' : '<span class="poro-slot-meta">' + fmtTime(undo.at) + ' · 不占用手动名额</span>') + '</div>' +
        '<button type="button" class="poro-res-btn" data-act="' + (blocked ? 'recover' : 'undo') + '">' +
        (blocked ? '重试回退' : '撤销上次恢复') + '</button></div>';
    }
    if (!slots.length && !listError) html += '<div class="poro-slot-empty">还没有手动存档。输入名称，点「保存当前」留下一份快照。</div>';
    box.innerHTML = html + slots.map(s => {
      return '<div class="poro-slot-row" data-id="' + esc(s.id) + '">' +
        '<div class="poro-slot-main"><b>' + esc(s.name || '未命名存档') + '</b>' +
          '<span class="poro-slot-meta">' + slotMetaHtml(s, cur) + '</span></div>' +
        '<div class="poro-slot-act">' +
          '<button type="button" class="poro-res-btn" data-act="restore" title="恢复这份存档">恢复</button>' +
          '<button type="button" class="poro-res-btn" data-act="export" title="导出为 JSON 文件">导出</button>' +
          '<button type="button" class="poro-res-btn" data-act="delete" title="删除">删除</button>' +
        '</div></div>';
    }).join('');
    for (const b of $$('button,input', slotModal)) {
      b.disabled = busy || (blocked && !['recover','export'].includes(b.dataset.act) && !b.classList.contains('poro-slot-close'));
    }
    box.scrollTop = 0;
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
    if (e.key === 'Escape' && !busy && slotModal && !slotModal.hidden) { slotModal.hidden = true; e.stopPropagation(); }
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
