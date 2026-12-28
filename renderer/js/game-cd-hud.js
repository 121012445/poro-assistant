// 对局浮窗里的"技能计时"条 (渲染 + 点击开始倒计时)
// 状态 (marks) 只活在这个窗口里: 主窗口只负责把 5 名敌人的技能与基础 CD 推过来。
// 主进程通过 game-live:cd-interactive 控制是否可点 (默认点击穿透, 按 F11 才可点)。
(function () {
  'use strict';
  const Cd = window.PoroCd;
  if (!Cd) return;
  const cdBoxEl = document.getElementById('cd');
  const listEl = document.getElementById('cdList');
  const tipEl = document.getElementById('cdTip');
  const clearEl = document.getElementById('cdClear');
  const toastEl = document.getElementById('cdToast');
  if (!listEl) return;

  let rows = [];
  let marks = {};        // key -> { D: ts, F: ts, R: ts }
  let interactive = false;
  let idleTimer = null;
  let toastTimer = null;
  let tick = null;
  let dirty = true;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function showCdToast(text) {
    if (!toastEl || !text) return;
    clearTimeout(toastTimer);
    toastEl.textContent = text;
    toastEl.hidden = false;
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2400);
  }

  function cdOfSlot(row, slot) {
    if (!row) return null;
    if (slot === 'R') return row.ult && row.ult.cd;
    return ((row.spells || []).find(s => s.slot === slot) || {}).cd;
  }

  function slotCell(row, slot, label, cd) {
    const m = marks[row.key] || {};
    const st = Cd.stateOf(m[slot], cd, Date.now());
    const cls = !cd ? 'na' : st.ready ? 'ready' : 'cooling';
    const txt = !cd ? '—' : st.ready ? '就绪' : st.text;
    const tip = label + (cd ? ' · 基础 ' + Cd.fmt(cd) : '') + ' · Shift+点复制报点';
    return '<button type="button" class="cd-slot ' + cls + '" data-key="' + esc(row.key) + '" data-slot="' + slot + '"'
      + ' title="' + esc(tip) + '">'
      + '<i>' + esc(label) + '</i><b>' + esc(txt) + '</b></button>';
  }

  function updateBrief(){
    const out=document.getElementById('brief-cd');if(!out)return;
    const active=[];
    for(const row of rows)for(const k of ['D','F','R']){
      const mark=marks[row.key]?.[k];if(!mark)continue;
      const st=Cd.stateOf(mark,cdOfSlot(row,k),Date.now());
      if(!st.ready)active.push({name:row.champName||row.name,skill:k==='R'?'R':row.spells?.find(s=>s.slot===k)?.name||k,...st});
    }
    const first=active.sort((a,b)=>a.remaining-b.remaining)[0];
    const value=first?first.name+' · '+first.skill+'  '+first.text+(active.length>1?'　+'+(active.length-1):''):'暂无计时';
    if(out.textContent!==value)out.textContent=value;
  }
  function render(force) {
    updateBrief();
    if (!listEl) return;
    if (!force && !dirty) return;
    dirty = false;
    if (!rows.length) {
      listEl.innerHTML = '<div class="cd-empty">进入对局后自动列出敌方技能</div>';
      return;
    }
    listEl.innerHTML = rows.map(r => {
      const spells = r.spells || [];
      return '<div class="cd-row">'
        + '<span class="cd-champ" title="' + esc(r.name) + '">' + esc(r.champName || r.name) + '</span>'
        + slotCell(r, 'D', spells[0] ? spells[0].name : 'D', spells[0] ? spells[0].cd : null)
        + slotCell(r, 'F', spells[1] ? spells[1].name : 'F', spells[1] ? spells[1].cd : null)
        + slotCell(r, 'R', 'R', r.ult ? r.ult.cd : null)
        + '</div>';
    }).join('');
  }

  // 每 500ms 只更新"正在冷却"的那些格子的文字, 不重建 DOM (点了不会闪)
  function tickOnce() {
    if (!rows.length) return;
    updateBrief();
    const now = Date.now();
    listEl.querySelectorAll('button.cd-slot').forEach(btn => {
      const key = btn.dataset.key, slot = btn.dataset.slot;
      const row = rows.find(r => r.key === key);
      if (!row) return;
      const cd = cdOfSlot(row, slot);
      const st = Cd.stateOf((marks[key] || {})[slot], cd, now);
      const b = btn.querySelector('b');
      const next = !cd ? '—' : st.ready ? '就绪' : st.text;
      if (b && b.textContent !== next) b.textContent = next;
      const cls = !cd ? 'na' : st.ready ? 'ready' : 'cooling';
      if (btn.className.indexOf(cls) < 0) btn.className = 'cd-slot ' + cls;
    });
  }

  function setIdle() {
    if (!interactive) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => goInteractive(false, true), 12000);
  }

  function goInteractive(on, notifyMain) {
    interactive = !!on;
    window.PoroGameHub?.setInteractive(interactive);
    clearTimeout(idleTimer);
    if (cdBoxEl) cdBoxEl.classList.toggle('armed', interactive);
    if (listEl) listEl.classList.toggle('armed', interactive);
    if (tipEl) tipEl.textContent = interactive ? '左键计时 · Shift+点复制 · 右键清除' : 'F11 可点';
    if (interactive) setIdle();
    if (notifyMain) {
      try { if (window.lolAPI && window.lolAPI.gameLiveCdInteractive) window.lolAPI.gameLiveCdInteractive(interactive); } catch (e) {}
    }
  }

  async function copyCallout(key, slot) {
    const row = rows.find(r => r.key === key);
    if (!row || typeof Cd.formatCallout !== 'function') return;
    const cd = cdOfSlot(row, slot);
    const st = Cd.stateOf((marks[key] || {})[slot], cd, Date.now());
    const text = Cd.formatCallout(row, slot, st.remaining);
    try {
      if (window.lolAPI && window.lolAPI.copyText) await window.lolAPI.copyText(text);
      else if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text);
      showCdToast('已复制：' + text);
    } catch (e) {}
    setIdle();
  }

  function onPick(key, slot) {
    const row = rows.find(r => r.key === key);
    if (!row) return;
    const cd = cdOfSlot(row, slot);
    if (!cd) return;
    marks[key] = marks[key] || {};
    const now = Date.now();
    // 再点一次 = 提前结束 (技能已好/记错了)
    if (marks[key][slot] && !Cd.stateOf(marks[key][slot], cd, now).ready) delete marks[key][slot];
    else marks[key][slot] = now;
    dirty = true;
    render(true);
    setIdle();
  }

  if (listEl) {
    listEl.addEventListener('click', e => {
      if (!interactive) return;
      const btn = e.target.closest('button.cd-slot');
      if (!btn) return;
      e.preventDefault();
      if (e.shiftKey) { copyCallout(btn.dataset.key, btn.dataset.slot); return; }
      onPick(btn.dataset.key, btn.dataset.slot);
    });
    listEl.addEventListener('auxclick', e => {
      if (!interactive || e.button !== 1) return;
      const btn = e.target.closest('button.cd-slot');
      if (!btn) return;
      e.preventDefault();
      copyCallout(btn.dataset.key, btn.dataset.slot);
    });
    listEl.addEventListener('contextmenu', e => {
      if (!interactive) return;
      const btn = e.target.closest('button.cd-slot');
      if (!btn) return;
      e.preventDefault();
      marks[btn.dataset.key] = marks[btn.dataset.key] || {};
      delete marks[btn.dataset.key][btn.dataset.slot];
      dirty = true;
      render(true);
      setIdle();
    });
  }

  if (clearEl) {
    clearEl.addEventListener('click', () => {
      if (!interactive) return;
      marks = {};
      dirty = true;
      render(true);
      showCdToast('已清空全部技能计时');
      setIdle();
    });
  }

  document.getElementById('hub-pass')?.addEventListener('click', () => goInteractive(false, true));
  for (const event of ['pointerdown','wheel']) document.addEventListener(event, setIdle, {capture:true,passive:true});
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && interactive) goInteractive(false, true);
  });

  if (window.lolAPI) {
    if (window.lolAPI.onGameLiveCd) {
      window.lolAPI.onGameLiveCd(d => {
        rows = (d && Array.isArray(d.rows)) ? d.rows : [];
        const keys = new Set(rows.map(r=>r.key));
        for (const key of Object.keys(marks)) if (!keys.has(key)) delete marks[key];
        dirty = true;
        render(true);
      });
    }
    if (window.lolAPI.onGameLiveCdInteractive) {
      window.lolAPI.onGameLiveCdInteractive(on => goInteractive(on, false));
    }
  }

  render(true);
  tick = setInterval(tickOnce, 500);
  window.addEventListener('beforeunload', () => { clearInterval(tick); clearTimeout(idleTimer); clearTimeout(toastTimer); });
})();
