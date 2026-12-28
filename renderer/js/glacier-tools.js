'use strict';
// Shortcuts always refer to the original controls. Only their order is stored.
(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const enabled = () => document.documentElement.dataset.glacier === 'on';
  const key = 'poroGlacierToolPins1';
  const groups = [
    ['对局前', {autoAcceptToggle:'自动接受',autoBPToggle:'自动 BP',autoRuneToggle:'符文与出装',bpOverlayToggle:'选人助手',benchAlertToggle:'备战提醒',pickGuardToggle:'选人保底',premadeNotifyToggle:'组队提示'}],
    ['对局中', {liveTipsMaster:'语音提示',gameTranslateToggle:'聊天翻译',autoReconnectToggle:'掉线重连'}],
    ['对局后', {autoHonorToggle:'自动点赞',autoReturnLobbyToggle:'自动回房'}]
  ];
  function init() {
    const page = $('#page-tools'), search = $('#toolsSearch');
    if (!page || !search || $('#glToolDesk')) return;
    const desk = document.createElement('section');
    desk.id = 'glToolDesk';
    desk.setAttribute('aria-label','工具快捷开关');
    const entries = new Map();
    const buttons = new Map();
    const row = label => {
      const line = document.createElement('div');
      const heading = document.createElement('b');
      heading.textContent = label;
      line.append(heading);
      desk.append(line);
      return line;
    };
    const pinned = row('已置顶');
    const notice = document.createElement('span');
    notice.className = 'gl-tool-notice';
    notice.setAttribute('role','status');
    const recovery = document.createElement('button');
    recovery.type = 'button';
    recovery.textContent = '查看保存与重试';
    recovery.addEventListener('click',()=>locate($('#configSaveStatus')?.closest('.tool-card')));
    function locate(card) {
      if (!card) return;
      if (card.hidden) {
        search.value = '';
        search.dispatchEvent(new Event('input',{bubbles:true}));
      }
      const target = $(':scope > .tool-row, :scope > .tool-more > summary',card) || card;
      target.scrollIntoView({block:'center',behavior:'instant'});
      target.classList.add('gl-tool-target');
      if (target.tagName !== 'SUMMARY') target.tabIndex = -1;
      target.focus({preventScroll:true});
      setTimeout(()=>target.classList.remove('gl-tool-target'),2100);
    }
    function sync() {
      if (!enabled()) return;
      const retry = $('#configSaveRetry');
      const failed = !!retry && !retry.hidden;
      const waiting = !($('#lcuStatusText')?.textContent || '').includes('已连接');
      const message = failed ? ($('#configSaveStatus')?.textContent || '设置保存失败')
        : waiting ? '等待客户端连接，开关显示已保存的设置' : '';
      if (notice.textContent !== message) notice.textContent = message;
      notice.classList.toggle('is-error',failed);
      recovery.hidden = !failed;
      for (const [button,input] of buttons) {
        const state = String(input.checked);
        if (button.getAttribute('aria-checked') !== state) button.setAttribute('aria-checked',state);
        button.disabled = input.disabled || input.matches(':disabled');
      }
    }
    function shortcut(id) {
      const {input,label,card} = entries.get(id);
      const item = document.createElement('span');
      item.className = 'gl-tool-shortcut';
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.textContent = label;
      jump.title = '定位到' + label;
      jump.addEventListener('click',()=>locate(card));
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.setAttribute('role','switch');
      toggle.setAttribute('aria-label', label);
      toggle.title = '切换' + label;
      toggle.addEventListener('click',()=>{
        if (!enabled() || input.disabled) return;
        input.click();
        sync();
      });
      buttons.set(toggle,input);
      item.append(jump,toggle);
      return item;
    }
    let pins = ['autoAcceptToggle','autoRuneToggle','liveTipsMaster'];
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved)) pins = [...new Set(saved)];
    } catch {}
    function renderPins() {
      pinned.querySelectorAll('[role=switch]').forEach(b=>buttons.delete(b));
      pinned.querySelectorAll('span').forEach(n=>n.remove());
      pins = pins.filter(id=>entries.has(id));
      for (const [id,{star,label}] of entries) {
        const on = pins.includes(id);
        star.setAttribute('aria-pressed',String(on));
        star.title = (on ? '取消置顶' : '置顶') + label;
        star.setAttribute('aria-label',star.title);
        star.textContent = on ? '★' : '☆';
      }
      for (const id of pins) pinned.append(shortcut(id));
      if (!pins.length) {
        const hint = document.createElement('span');
        hint.textContent = '点击设置标题旁的星标即可置顶';
        pinned.append(hint);
      }
      sync();
    }
    for (const [name,items] of groups) {
      const line = row(name);
      for (const [id,label] of Object.entries(items)) {
        const input = document.getElementById(id);
        const card = input?.closest('.tool-card');
        if (!card) continue;
        const star = document.createElement('button');
        star.type = 'button';
        star.className = 'gl-tool-pin';
        star.addEventListener('click',()=>{
          pins = pins.includes(id) ? pins.filter(v=>v!==id) : [...pins,id];
          renderPins();
          try { localStorage.setItem(key,JSON.stringify(pins)); } catch {}
        });
        $('h3',card).after(star);
        entries.set(id,{label,input,card,star});
        line.append(shortcut(id));
      }
    }
    desk.append(notice,recovery);
    $('.page-header',page).after(desk);
    renderPins();
    const audit = document.createElement('button');
    audit.className = 'pu1-action gl-tool-audit';
    audit.type = 'button';
    audit.textContent = '运行体检';
    page.addEventListener('click',event=>{
      if (event.target.closest('[data-pu1-action=audit]')) {
        const panel = $('#diagnosticsOutput')?.closest('details');
        if (panel) panel.open = true;
      }
    },true);
    audit.addEventListener('click',()=>{
      search.value = '';
      search.dispatchEvent(new Event('input',{bubbles:true}));
      $('#poroUiToolsRail [data-pu1-action=audit]')?.click();
    });
    $('.tools-header-actions',page).prepend(audit);
    const status = document.createElement('div');
    status.id = 'glToolResults';
    status.setAttribute('role','status');
    desk.after(status);
    const filter = window.filterTools;
    window.filterTools = function(query) {
      filter.apply(this,arguments);
      const needle = String(query || '').trim().toLowerCase();
      const searching = enabled() && !!needle;
      page.classList.toggle('gl-tool-searching',searching);
      const hits = [...page.querySelectorAll('.tool-card:not([hidden]):not(.legal-card)')];
      for (const card of page.querySelectorAll('.tool-card')) card.classList.remove('gl-tool-match');
      status.textContent = '';
      if (!searching) return;
      const first = hits.find(n=>$('h3',n)?.textContent.toLowerCase().includes(needle)) || hits[0];
      first?.classList.add('gl-tool-match');
      status.textContent = first ? '找到 ' + hits.length + ' 项，按回车定位到「' + $('h3',first).innerText + '」' : '没有匹配的工具，按 Esc 清空搜索';
      if (page.classList.contains('active')) $('.main-content').scrollTop = 0;
    };
    page.addEventListener('keydown', e => {
      if (!enabled() || e.isComposing || !search.value) return;
      if (e.key === 'Escape' && (e.target === search || e.target.matches('.gl-tool-match > .tool-row, .gl-tool-match > .tool-more > summary'))) {
        e.preventDefault();
        search.value = '';
        search.dispatchEvent(new Event('input', {bubbles:true}));
        search.focus();
      } else if (e.key === 'Enter' && e.target === search) {
        e.preventDefault();
        locate($('.gl-tool-match',page));
      }
    });
    page.addEventListener('change',sync);
    window.addEventListener('glacier-layout',()=>{ window.filterTools(search.value); sync(); });
    window.addEventListener('glacier-route',e=>{if (e.detail.page === 'tools') sync();});
    // Programmatic restore, guard rejections and presets can omit change events.
    setInterval(()=>{if (!document.hidden && page.classList.contains('active')) sync();},650);
    if (search.value) window.filterTools(search.value);
  }
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})();

