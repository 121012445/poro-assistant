// 召唤师技能锁定 —— 进选人自动把两个技能设成指定组合, 中途被改回来时纠正。
//
// LCU 没有"锁定"接口: 只有 GET/PATCH /lol-champ-select/v1/session/my-selection。
// 所以做法是轮询/事件驱动地比对当前 spell1Id/spell2Id, 不一致就 PATCH 回去。
// 与 OP.GG 写技能的关系: 锁定开启时, opgg-loadout 的 spells 步跳过, 避免两边抢写。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroSpellLock = api;
  else if (root) root.PoroSpellLock = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const KEY_ON = 'spellLockOn';
  const KEY_IDS = 'spellLockIds';
  // 常规模式可用的召唤师技能模式; 魄罗大乱斗(KINGPORO)/翡翠(JADE)等专属技能在峡谷与大乱斗会被客户端拒绝
  const COMMON_MODES = new Set(['CLASSIC', 'ARAM', 'KIWI', 'URF']);
  const COMMON_PAIR = [4, 14]; // 闪现 + 引燃
  // ddragon 官方字典里大乱斗/海斗的雪球叫「标记」(32), 名字不直观; 仅改显示名, 不改技能 ID
  const DISPLAY_ALIAS = { 32: '标记（雪球）' };

  function sget(k) {
    if (typeof storeGet === 'function') return storeGet(k);
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  function sset(k, v) {
    if (typeof storeSet === 'function') { storeSet(k, v); return; }
    try { localStorage.setItem(k, v); } catch (e) {}
  }

  // 目标组合: [id1, id2], 两个都是正整数且不相同才有效
  function target() {
    let raw = sget(KEY_IDS);
    // store 存的是字符串; 也兼容直接塞进来的数组/对象 (测试与备份导入会这样用)
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw || '[]'); } catch (e) { raw = []; }
    }
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) raw = raw.ids;
    const ids = Array.isArray(raw) ? raw : [];
    const [a, b] = ids.map(Number);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a <= 0 || b <= 0 || a === b) return null;
    return [a, b];
  }

  function readOnly() { return typeof complianceOn !== 'undefined' && complianceOn; }
  function preferred() { return sget(KEY_ON) === '1' && !!target(); }
  function enabled() { return preferred() && !readOnly(); }
  function guard(ids) {
    const current = typeof clientActionGuard === 'function' ? clientActionGuard() : () => !readOnly();
    const generation = window.poroSession?.snapshot?.().generation;
    return () => current() && enabled() && String(target()) === String(ids)
      && generation === window.poroSession?.snapshot?.().generation
      && window.automationModeAllows?.('spellLockToggle') !== false;
  }

  // 当前选择是否与目标一致 (顺序敏感: spell1 是 D, spell2 是 F)
  function matches(current, ids) {
    if (!current || current.__error || !ids) return false;
    return (Number(current.spell1Id) || 0) === ids[0] && (Number(current.spell2Id) || 0) === ids[1];
  }

  // 判定 + 写入分离, 便于单测; 真正发请求只在这里
  async function enforceOnce(getter, patcher) {
    const ids = target();
    if (!ids) return { skipped: true, reason: 'no-target' };
    const current = guard(ids);
    if (!current()) return { skipped: true, reason: 'disabled' };
    const cur = await getter();
    if (!current()) return { skipped: true, reason: 'cancelled' };
    if (matches(cur, ids)) return { ok: true, unchanged: true };
    // 404 "No active delegate" = 已不在选人阶段 (或还没开始)。此时 PATCH 只会拿到同样的 404,
    // 别把它当"被改了"去写, 免得事件竞态下刷请求。
    if (cur && (cur.httpStatus === 404 || /No active delegate/i.test(String(cur.message || '')))) {
      return { skipped: true, reason: 'no-champ-select' };
    }
    if (!cur || cur.__error) return { skipped: true, reason: 'unavailable' };
    const r = await patcher({ spell1Id: ids[0], spell2Id: ids[1] });
    if (r && r.__error) return { ok: false, error: r.__error };
    return { ok: true, changed: true, ids };
  }

  // 选人事件很密: 同一组值不重复写; 写失败保留冷却避免刷屏
  let _lastKey = '';
  let _lastAt = 0;
  let _lastWarnAt = 0;
  async function run() {
    if (!enabled()) return { skipped: true, reason: 'off' };

    if (window.automationModeAllows && !window.automationModeAllows('spellLockToggle')) {
      return { skipped: true, reason: 'mode' };
    }
    const ids = target();
    const chk = usableInCommonModes(ids);
    if (!chk.ok) {
      if (Date.now() - (_lastWarnAt || 0) > 60000) {
        _lastWarnAt = Date.now();
        if (typeof automationLog === 'function') {
          automationLog('召唤师技能锁定', '未生效', '组合仅限 ' + chk.bad.join('、') + '，常规模式不可用');
        }
      }
      return { skipped: true, reason: 'mode-specific-spells', bad: chk.bad };
    }
    const current = guard(ids);
    const key = ids.join(':');
    const now = Date.now();
    // 已经写过且没证据表明变了, 1.5s 内不再 GET, 减轻事件风暴压力
    if (key === _lastKey && now - _lastAt < 1500) return { skipped: true, reason: 'cooldown' };
    try {
      const r = await enforceOnce(
        () => lolAPI.lcuRequest('GET', '/lol-champ-select/v1/session/my-selection'),
        body => lolAPI.lcuRequest('PATCH', '/lol-champ-select/v1/session/my-selection', body)
      );
      if (!current()) return { skipped: true, reason: 'cancelled' };
      _lastKey = key;
      _lastAt = now;
      // 1.7.19: 写入后复核 —— PATCH 200 不等于生效, 重读一次, 不一致补一枪再复核;
      // 复核仍失败就记入自动化记录 (此前静默, 用户只看到"不生效"没线索)
      if (r.ok && r.changed) {
        const get = () => lolAPI.lcuRequest('GET', '/lol-champ-select/v1/session/my-selection');
        const patch = body => lolAPI.lcuRequest('PATCH', '/lol-champ-select/v1/session/my-selection', body);
        const dead = c => c && (c.httpStatus === 404 || /No active delegate/i.test(String(c.message || '')));
        let cur2 = null;
        try { cur2 = await get(); } catch (e) { cur2 = null; }
        if (!current()) return { skipped: true, reason: 'cancelled' };
        if (cur2 && !cur2.__error && !dead(cur2) && !matches(cur2, ids)) {
          try { await patch({ spell1Id: ids[0], spell2Id: ids[1] }); } catch (e) {}
          let cur3 = null;
          try { cur3 = await get(); } catch (e) { cur3 = null; }
          if (!dead(cur3) && !matches(cur3, ids)) {
            if (typeof automationLog === 'function') {
              automationLog('召唤师技能锁定', '失败', 'PATCH 后复核仍未生效: ' + (cur3 ? (cur3.spell1Id + '/' + cur3.spell2Id) : (cur3 && cur3.message) || '无会话'));
            }
            return { ok: false, error: '服务器未应用技能修改（已重试一次）' };
          }
        }
        if (typeof automationLog === 'function') {
          const nm = id => {
            const s = (typeof allSpells === 'object' && allSpells)
              ? Object.values(allSpells).find(x => Number(x && x.key) === Number(id)) : null;
            return (s && s.name) || ('技能' + id);
          };
          automationLog('召唤师技能锁定', '已写入', nm(ids[0]) + ' / ' + nm(ids[1]));
        }
      }
      if (r && r.error && typeof automationLog === 'function') {
        automationLog('召唤师技能锁定', '失败', r.error);
      }
      if (r.changed && typeof showToast === 'function') {
        const n = id => {
          const s = (typeof allSpells === 'object' && allSpells)
            ? Object.values(allSpells).find(x => Number(x && x.key) === Number(id)) : null;
          return (s && s.name) || ('技能' + id);
        };
        showToast('召唤师技能已锁定为 ' + n(ids[0]) + ' / ' + n(ids[1]), 'info');
      }
      return r;
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) };
    }
  }

  function set(on, id1, id2) {
    if (readOnly()) return { ok: false, error: '纯净只读已开启，保留原技能组合' };
    if (on) {
      const a = Number(id1), b = Number(id2);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a <= 0 || b <= 0 || a === b) {
        return { ok: false, error: '请选择两个不同的召唤师技能' };
      }
      sset(KEY_IDS, JSON.stringify([a, b]));
    }
    sset(KEY_ON, on ? '1' : '');
    _lastKey = '';
    _lastAt = 0;
    return { ok: true, enabled: !!enabled(), ids: target() };
  }

  function modesOf(entry) {
    const m = entry && entry.modes;
    return Array.isArray(m) ? m.map(x => String(x || '').toUpperCase()).filter(Boolean) : null;
  }
  function entryOf(id) {
    const spells = (typeof allSpells === 'object' && allSpells) ? allSpells : {};
    return Object.values(spells).find(x => Number(x && x.key) === Number(id)) || null;
  }
  function spellName(id) {
    const n = Number(id);
    if (DISPLAY_ALIAS[n]) return DISPLAY_ALIAS[n];
    const e = entryOf(id);
    return (e && e.name) || ('技能' + id);
  }
  // 没有 modes 字段时保守放行 (兼容精简字典与单测); 有 modes 时要求至少覆盖一个常规模式
  function isCommonSpell(entry) {
    const modes = modesOf(entry);
    return !modes || !modes.length || modes.some(m => COMMON_MODES.has(m));
  }
  function usableInCommonModes(ids) {
    const bad = (ids || []).map(entryOf).filter(e => e && !isCommonSpell(e));
    return {
      ok: !bad.length,
      bad: bad.map(e => e.name + '（仅 ' + (modesOf(e) || []).join('/') + '）')
    };
  }
  function useCommon() {
    const r = set(true, COMMON_PAIR[0], COMMON_PAIR[1]);
    restoreUi();
    if (r.ok && window._gameflowPhase === 'ChampSelect') run();
    return r;
  }

  // 工具箱下拉: 只列常规模式真正能选的召唤师技能 (ddragon summoner.json,
  // 按 key 数值排; 排除 key 非数字的占位项与 KINGPORO/JADE 等模式专属技能)
  function spellOptions() {
    const out = [];
    const spells = (typeof allSpells === 'object' && allSpells) ? allSpells : {};
    for (const s of Object.values(spells)) {
      const id = Number(s && s.key);
      if (!Number.isInteger(id) || id <= 0 || !s.name) continue;
      if (!isCommonSpell(s)) continue;
      out.push({ id, name: DISPLAY_ALIAS[id] || String(s.name) });
    }
    return out.sort((x, y) => x.id - y.id);
  }

  function html() {
    const opts = spellOptions();
    const ids = target() || [4, 14];
    const on = enabled();
    const sel = (which, val) => {
      const extra = opts.some(s => s.id === val) ? '' :
        '<option value="' + val + '" selected>' + esc(spellName(val)) + '（仅特殊模式）</option>';
      return '<select class="tool-select" id="spellLock' + which + '">' + extra
        + opts.map(s => '<option value="' + s.id + '"' + (s.id === val ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('')
        + '</select>';
    };
    return '<div class="tool-row">'
      + '<span class="tool-state" id="spellLockState">' + (on ? '已锁定' : '未锁定') + '</span>'
      + '<label class="switch"><input type="checkbox" id="spellLockToggle" onchange="toggleSpellLock(this.checked)"><span class="slider"></span></label>'
      + '</div>'
      + '<div class="tool-row spell-lock-row">'
      + '<label>D 格 ' + sel('1', ids[0]) + '</label>'
      + '<label>F 格 ' + sel('2', ids[1]) + '</label>'
      + '<button class="btn-secondary" id="spellLockSave" onclick="saveSpellLock()" style="font-size:11px;">保存组合</button>'
      + '</div>';
  }

  function syncWarn() {
    const box = document.getElementById('spellLockBox');
    if (!box) return;
    const on = enabled(), ids = target();
    const chk = (on && ids) ? usableInCommonModes(ids) : { ok: true, bad: [] };
    const warn = document.getElementById('spellLockWarn');
    if (chk.ok) { if (warn) warn.remove(); return; }
    const html = '<div class="spell-lock-warn" id="spellLockWarn">当前组合仅限 ' + esc(chk.bad.join('、')) +
      '，峡谷/大乱斗不会生效。<button type="button" class="btn-secondary" onclick="PoroSpellLock.useCommon()" style="font-size:11px;">改用闪现 + 引燃</button></div>';
    if (warn) warn.outerHTML = html;
    else box.insertAdjacentHTML('beforeend', html);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function restoreUi() {
    const t = document.getElementById('spellLockToggle');
    const s1 = document.getElementById('spellLock1');
    const s2 = document.getElementById('spellLock2');
    const st = document.getElementById('spellLockState');
    const on = enabled();
    const ids = target() || [4, 14];
    for (const el of [t, s1, s2, document.getElementById('spellLockSave')]) if (el) el.disabled = readOnly();
    if (t) t.checked = on;
    if (s1) s1.value = String(ids[0]);
    if (s2) s2.value = String(ids[1]);
    if (st) st.textContent = readOnly() ? '只读停用' : on ? '已锁定 · 等待触发' : '未锁定';
    window.refreshToolsOverview?.();
    window.refreshStatusCenter?.();
    window.refreshAutomationMatrix?.();
    syncWarn();
  }

  function toggle(on) {
    const cur = target();
    const id1 = document.getElementById('spellLock1')?.value || (cur && cur[0]);
    const id2 = document.getElementById('spellLock2')?.value || (cur && cur[1]);
    const r = set(on, id1, id2);
    if (!r.ok) { if (typeof toolMsg === 'function') toolMsg(r.error); restoreUi(); return r; }
    if (typeof toolMsg === 'function') toolMsg(on ? '召唤师技能锁定已开启' : '召唤师技能锁定已关闭');
    if (on && window._gameflowPhase === 'ChampSelect') run();
    restoreUi();
    return r;
  }

  function save() {
    const cur = target();
    const id1 = document.getElementById('spellLock1')?.value || (cur && cur[0]);
    const id2 = document.getElementById('spellLock2')?.value || (cur && cur[1]);
    const r = set(true, id1, id2);
    if (!r.ok) { if (typeof toolMsg === 'function') toolMsg(r.error); return r; }
    if (typeof toolMsg === 'function') toolMsg('技能组合已保存：' + (target() || []).join(' / '));
    if (window._gameflowPhase === 'ChampSelect') run();
    restoreUi();
    return r;
  }

  return { enabled, preferred, target, matches, enforceOnce, run, set, spellOptions, usableInCommonModes, useCommon,
    spellName, html, restoreUi, toggle, save, KEY_ON, KEY_IDS };
});
