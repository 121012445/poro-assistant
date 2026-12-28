// A non-modal, fixed panel leaves the history list and its scroll offset untouched.
(() => {
  'use strict';
  const home = document.getElementById('page-home');
  if (!home || window.PoroHomeDrawer) return;
  const panel = document.createElement('aside');
  panel.id = 'homeMatchDrawer';
  panel.hidden = true;
  panel.setAttribute('aria-label', '对局详情');
  panel.innerHTML = `
    <div class="hmd-head">
      <img class="hmd-icon" alt="">
      <div class="hmd-meta" aria-live="polite"><strong></strong><small></small></div>
      <div class="hmd-step">
        <button type="button" data-step="-1" title="上一场" aria-label="上一场">‹</button>
        <span></span>
        <button type="button" data-step="1" title="下一场" aria-label="下一场">›</button>
      </div>
      <button type="button" data-studio title="打开时间线模拟与录像">复盘与录像</button>
      <button type="button" data-wide aria-pressed="false" title="展开全部数据列、属性和能力图">展开全部</button>
      <button type="button" data-dismiss aria-label="关闭对局详情" title="关闭对局详情 (Esc)">×</button>
    </div>
    <div class="gl-honors" hidden></div>
    <div class="hmd-body"></div>`;
  document.body.append(panel);
  const q = sel => panel.querySelector(sel);
  const body = q('.hmd-body');
  const windowBar = document.getElementById('windowBar');
  function alignPanel() {
    panel.style.top = Math.max(0, windowBar?.getBoundingClientRect().bottom || 0) + 'px';
  }
  if (windowBar) new ResizeObserver(alignPanel).observe(windowBar);
  let active = null;
  const scroller = home.closest('.main-content');
  const glacier = () => document.documentElement.dataset.glacier === 'on';
  let savedTop = null;
  let readingList = null;
  const list = () => [...home.querySelectorAll('#homeGamesList .ako-card[data-gid]')].filter(c => c.offsetWidth > 0);

  function updateStep() {
    const cards = list(), i = cards.indexOf(active);
    q('.hmd-step span').textContent = (i + 1) + ' / ' + cards.length;
    q('[data-step="-1"]').disabled = i <= 0;
    q('[data-step="1"]').disabled = i < 0 || i >= cards.length - 1;
  }

  const observer = new MutationObserver(() => {
    if (!active) return;
    if (!active.isConnected || !active.classList.contains('expanded') || !home.classList.contains('active')) {
      // A navigation or explicit profile refresh already owns the next render.
      close(false);
    } else updateStep();
  });

  function clearSelection() {
    observer.disconnect();
    active.classList.remove('expanded');
    const trigger = active.querySelector('.ako-expand');
    trigger?.setAttribute('aria-expanded', 'false');
    trigger?.setAttribute('aria-label', '查看对局详情');
    // Stop a late timeline from claiming the bookmark context after a switch.
    if (typeof _reviewSeq !== 'undefined') ++_reviewSeq;
    if (String(window.__poroReviewCtx?.gameId) === active.dataset.gid) window.__poroReviewCtx = null;
    active = null;
    body.replaceChildren();
  }

  function setWide(wide) {
    panel.classList.toggle('hmd-wide', wide);
    const btn = q('[data-wide]');
    btn.textContent = wide ? '返回侧栏' : '展开全部';
    btn.title = wide ? '返回紧凑侧栏' : '展开全部数据列、属性和能力图';
    btn.setAttribute('aria-pressed', String(wide));
    const canvas = q('.ogd-pane.is-on canvas.rv-canvas');
    if (canvas?.__poroTlPaint) canvas.__poroTlPaint();
  }

  function close(resume = true) {
    if (!active) return;
    const trigger = active.querySelector('.ako-expand');
    const restoreFocus = resume && panel.contains(document.activeElement);
    clearSelection();
    panel.hidden = true;
    readingList?.classList.remove('gl-reading');
    readingList = null;
    setWide(false);
    if (savedTop != null && scroller && home.classList.contains('active')) scroller.scrollTo({top:savedTop,behavior:'instant'});
    savedTop = null;
    if (restoreFocus) trigger?.focus({ preventScroll: true });
    if (resume) resumeDeferredHomeRefresh();
  }

  function toggle(card) {
    if (active === card) { close(); return null; }
    if (!active && scroller && glacier()) savedTop = scroller.scrollTop;
    if (active) clearSelection();
    active = card;
    active.classList.add('expanded');
    const trigger = active.querySelector('.ako-expand');
    trigger?.setAttribute('aria-expanded', 'true');
    trigger?.setAttribute('aria-label', '关闭对局详情');
    trigger?.setAttribute('aria-controls', panel.id);
    const icon = card.querySelector('.ako-champ');
    const text = sel => card.querySelector(sel)?.textContent.trim() || '';
    const img = q('.hmd-icon');
    img.hidden = !icon?.src;
    if (icon?.src) img.src = icon.src;
    panel.classList.toggle('hmd-win', card.classList.contains('ako-win'));
    q('strong').textContent = [text('.ako-result'), text('.ako-stat .ako-big')].filter(Boolean).join('   ·   ') || '对局详情';
    q('small').textContent = text('.ako-info');
    const labels = q('.gl-honors');
    labels.replaceChildren(...Array.from(card.querySelectorAll('.ako-mid .ako-tag'), chip => {
      const span = document.createElement('span');
      span.textContent = chip.textContent;
      span.title = chip.title;
      return span;
    }));
    labels.hidden = !labels.childElementCount;
    q('[data-studio]').hidden = !card.querySelector('.mt-entry');
    const detail = document.createElement('div');
    detail.className = 'og-game-detail';
    body.replaceChildren(detail);
    body.scrollTop = 0;
    alignPanel();
    if (glacier()) {
      readingList = card.closest('.home-games');
      readingList?.classList.add('gl-reading');
    }
    panel.hidden = false;
    if (glacier()) card.scrollIntoView({block: 'nearest', behavior: 'instant'});
    updateStep();
    if (!panel.contains(document.activeElement)) q('[data-dismiss]').focus({ preventScroll: true });
    observer.observe(home, { attributes: true, attributeFilter: ['class'], childList: true });
    observer.observe(card, { attributes: true, attributeFilter: ['class'] });
    // Only watch the ancestors that could replace this card, never the live stats inside it.
    for (let node = card.parentElement; node && node !== home; node = node.parentElement) {
      observer.observe(node, { childList: true });
    }
    return detail;
  }

  q('.hmd-head').addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn || !active) return;
    if (btn.hasAttribute('data-dismiss')) return close();
    if (btn.hasAttribute('data-wide')) return setWide(!panel.classList.contains('hmd-wide'));
    if (btn.hasAttribute('data-studio')) return active.querySelector('.mt-entry')?.click();
    if (btn.dataset.step) {
      const cards = list(), next = cards[cards.indexOf(active) + Number(btn.dataset.step)];
      if (next) expandOpggGame(next, next.dataset.gid);
    }
  });
  body.addEventListener('click', e => {
    if (e.target.closest('.ogd-tab')) body.scrollTop = 0;
  }, true);
  home.addEventListener('keydown', e => {
    if (!e.target.matches('.ako-expand') || !['Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    e.target.click();
  });
  document.addEventListener('keydown', e => {
    if (!active || e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    if (document.querySelector('dialog[open],.modal.active,#shareCardPreview:not([hidden]),#poroPoster:not([hidden]),#poroSearchModal.is-open,.pm-modal.is-open,body.akari-modal-open')) return;
    if (e.target.matches('input,select,textarea,[contenteditable="true"]')) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }, true);
  window.PoroHomeDrawer = { toggle, close, showSource: label => { q('small').textContent += ' · ' + label; } };
  window.addEventListener('glacier-layout', () => close());
})();
