'use strict';
// 首页横卡保留身份、段位与近期表现。原始统计与数据口径收进「详细统计」。
(function () {
  const PANEL_ID = 'playerPanel';
  const ACC_KEY = 'poroHomeAccOpen';
  const ACC_LABEL = '详细统计';

  // 首页会随查询重建，事件只注册一次。
  function dismissShare(event) {
    const menu = document.querySelector('#playerPanel .hr-share[open]');
    if (!menu) return;
    if (event.type === 'keydown') {
      if (event.key !== 'Escape' || event.isComposing) return;
      menu.querySelector('summary').focus({preventScroll:true});
    } else if (menu.contains(event.target) && !event.target.closest('.hr-share-menu button')) return;
    menu.open = false;
  }
  document.addEventListener('click', dismissShare, true);
  document.addEventListener('keydown', dismissShare, true);
  document.addEventListener('focusin', event => {
    const menu = document.querySelector('#playerPanel .hr-share[open]');
    if (menu && !menu.contains(event.target)) menu.open = false;
  });

  function accOpen() {
    try { return localStorage.getItem(ACC_KEY) === '1'; } catch (e) { return false; }
  }
  function setAccOpen(on) {
    try { localStorage.setItem(ACC_KEY, on ? '1' : '0'); } catch (e) {}
  }
  function readGames() {
    try {
      if (typeof homeGamesData !== 'undefined' && Array.isArray(homeGamesData)) return homeGamesData;
    } catch (e) {}
    return [];
  }
  function readOwner() {
    try {
      if (typeof homeGamesOwner !== 'undefined') return homeGamesOwner;
    } catch (e) {}
    return '';
  }
  // 近 N 场（新 → 旧）。只读已加载数据，不发任何请求。
  function myRows(limit) {
    const games = readGames(), owner = readOwner();
    const out = [];
    if (!owner) return out;
    for (let i = 0; i < games.length && out.length < limit; i++) {
      const g = games[i] || {};
      const me = (g.participants || []).find(p => p && p.puuid === owner);
      if (!me) continue;
      out.push({ win: !!me.win, k: Number(me.k) || 0, d: Number(me.d) || 0, a: Number(me.a) || 0 });
    }
    return out;
  }

  function makeSvg(paths, cls) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    svg.innerHTML = paths;
    return svg;
  }

  // 身份 Hero 右侧的近 10 场走势条
  function buildSpark() {
    const rows = myRows(10).reverse();
    if (rows.length < 3) return null;
    const wrap = document.createElement('div');
    wrap.className = 'hr-spark';
    wrap.title = '最近 ' + rows.length + ' 场（柱高按 KDA，绿胜红负）';
    const bars = document.createElement('div');
    bars.className = 'hr-spark-bars';
    rows.forEach(r => {
      const s = document.createElement('span');
      const kda = (r.k + r.a) / Math.max(1, r.d);
      s.style.height = Math.max(6, Math.min(20, Math.round(6 + kda * 3))) + 'px';
      if (!r.win) s.className = 'is-loss';
      s.title = (r.win ? '胜' : '负') + ' · ' + r.k + '/' + r.d + '/' + r.a;
      bars.appendChild(s);
    });
    const cap = document.createElement('div');
    cap.className = 'hr-spark-cap';
    const w = rows.filter(r => r.win).length;
    cap.textContent = '最近 ' + rows.length + ' 场 ' + w + '胜' + (rows.length - w) + '负';
    wrap.appendChild(bars);
    wrap.appendChild(cap);
    return wrap;
  }

  function applyHero(layout) {
    const header = layout.querySelector(':scope > .home-header');
    if (!header) return null;
    header.classList.add('hr-hero');
    // 数据来源 / 统计口径 → Hero 内 chips（原 .home-data-meta 在 header 下方）
    const meta = layout.querySelector(':scope > .home-data-meta');
    if (meta) {
      meta.classList.add('hr-hero-chips');
      const info = header.querySelector('.home-info') || header;
      info.appendChild(meta);
    }
    // 走势条插在胜率块之前
    if (!header.querySelector('.hr-spark')) {
      const spark = buildSpark();
      const wr = header.querySelector('.home-winrate');
      if (spark && wr) header.insertBefore(spark, wr);
    }
    return header;
  }

  function applyStrip(layout) {
    const ranks = layout.querySelector(':scope > .home-ranks');
    const stats = layout.querySelector(':scope > .home-stats');
    if (!ranks && !stats) return null;
    const strip = document.createElement('section');
    strip.className = 'hr-strip';
    const anchor = ranks || stats;
    layout.insertBefore(strip, anchor);
    if (ranks) {
      ranks.classList.add('hr-ranks');
      strip.appendChild(ranks);
    }
    if (stats) {
      stats.classList.add('hr-stats');
      strip.appendChild(stats);
    }
    return strip;
  }

  function compactHeader(hero, strip, acc) {
    if (!hero || !strip || !acc) return;
    const body = acc.querySelector('.hr-acc-body');
    const details = document.createElement('div');
    details.className = 'hr-context';
    for (const el of hero.querySelectorAll('.home-mmr, .home-data-meta')) details.append(el);
    body.prepend(strip, details);
    hero.classList.add('hr-priority');
    const name = hero.querySelector('.home-name');
    if (name) name.title = name.textContent;
    const server = hero.querySelector('.home-server');
    if (server) {
      server.title = server.textContent;
      server.textContent = server.textContent.replace(/^大区:\s*/, '')
        .replace(/拉取 \d+ 场 · 统计 (\d+) 场 \(训练\/自定义未计入\)/, '统计 $1 场');
    }

    // 排位接口可能迟于战绩返回。复用原卡片的排位状态，跨区和未定级均不推测胜点。
    const ranks = strip.querySelector('.home-ranks');
    if (!ranks) return;
    const summary = document.createElement('div');
    summary.className = 'hr-rank-summary';
    summary.setAttribute('aria-label', '当前段位与胜点');
    const update = () => {
      const rows = [];
      for (const card of ranks.querySelectorAll('.rank-card')) {
        const tier = card.querySelector('.rank-card-tier');
        if (!tier) continue;
        const row = document.createElement('div');
        const label = document.createElement('span');
        label.textContent = (card.querySelector('.rank-card-label')?.textContent || '').replace(/^排位\s+/, '');
        const value = document.createElement('strong');
        value.textContent = tier.textContent.trim();
        const lp = card.querySelector('.rank-card-record')?.textContent.match(/(\d+)\s*LP\b/i);
        row.append(label, value);
        if (lp && !tier.classList.contains('is-unranked')) {
          const pts = document.createElement('em');
          pts.textContent = lp[1] + ' LP';
          row.append(pts);
        }
        row.title = card.textContent.replace(/\s+/g, ' ').trim();
        rows.push(row);
      }
      summary.replaceChildren(...rows);
    };
    update();
    hero.querySelector('.home-info').after(summary);
    new MutationObserver(update).observe(ranks, { childList: true });
  }

  function buildPreviewChips(bottom) {
    const frag = document.createDocumentFragment();
    if (!bottom) return frag;
    const rows = Array.from(bottom.querySelectorAll('.home-champ-row')).slice(0, 3);
    rows.forEach(row => {
      const name = row.querySelector('.home-champ-row-name');
      const count = row.querySelector('.home-champ-row-count');
      const img = row.querySelector('img');
      if (!name) return;
      const chip = document.createElement('span');
      chip.className = 'hr-chip';
      if (img && img.src) {
        const i = document.createElement('img');
        i.src = img.src;
        i.alt = '';
        chip.appendChild(i);
      }
      const b = document.createElement('b');
      b.textContent = name.textContent.trim();
      chip.appendChild(b);
      if (count) {
        const em = document.createElement('em');
        em.textContent = count.textContent.trim();
        chip.appendChild(em);
      }
      frag.appendChild(chip);
    });
    return frag;
  }

  function buildDots() {
    const wrap = document.createElement('span');
    wrap.className = 'hr-acc-dots';
    wrap.setAttribute('aria-hidden', 'true');
    myRows(10).reverse().forEach(r => {
      const s = document.createElement('span');
      if (!r.win) s.className = 'is-loss';
      wrap.appendChild(s);
    });
    return wrap.childNodes.length ? wrap : null;
  }

  function applyAccordion(layout, gamesEl) {
    const bottom = layout.querySelector(':scope > .home-bottom');
    const modeStats = layout.querySelector(':scope > .home-mode-stats');
    const coach = layout.querySelector(':scope > .postgame-coach');
    const profileEntry = layout.querySelector(':scope > .home-profile-entry');
    if (!bottom && !modeStats && !coach) {
      if (profileEntry) layout.insertBefore(profileEntry, gamesEl); // 没有摘要可收时保留原入口
      return null;
    }

    const acc = document.createElement('section');
    acc.className = 'hr-acc';

    const head = document.createElement('div');
    head.className = 'hr-acc-head';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'hr-acc-toggle';
    toggle.appendChild(makeSvg('<path d="M12 2L3 7v6c0 5 3.8 8.3 9 9 5.2-.7 9-4 9-9V7z"/><path d="M9 12l2 2 4-4"/>', 'hr-acc-ico'));

    const title = document.createElement('span');
    title.className = 'hr-acc-title';
    title.textContent = ACC_LABEL;
    const practice = document.createElement('span');
    practice.className = 'pg-summary';
    practice.textContent = ' · 个人练习';
    title.appendChild(practice);
    toggle.title = '查看累计数据、常用英雄、常玩好友和模式统计';
    toggle.appendChild(title);

    const preview = document.createElement('span');
    preview.className = 'hr-acc-preview';
    preview.appendChild(buildPreviewChips(bottom));
    const rows = myRows(10);
    if (rows.length >= 3) {
      const note = document.createElement('span');
      note.className = 'hr-acc-note';
      const w = rows.filter(r => r.win).length;
      note.textContent = '近 ' + rows.length + ' 场 ' + w + '胜' + (rows.length - w) + '负';
      preview.appendChild(note);
    }
    toggle.appendChild(preview);

    const dots = buildDots();
    if (dots) toggle.appendChild(dots);

    const more = document.createElement('span');
    more.className = 'hr-acc-more';
    const moreTxt = document.createElement('span');
    moreTxt.textContent = '展开';
    more.appendChild(moreTxt);
    more.appendChild(makeSvg('<polyline points="6 9 12 15 18 9"/>'));
    toggle.appendChild(more);

    head.appendChild(toggle);
    if (profileEntry) head.appendChild(profileEntry);

    const body = document.createElement('div');
    body.className = 'hr-acc-body';
    [coach, bottom, modeStats].forEach(node => { if (node) body.appendChild(node); });

    acc.appendChild(head);
    acc.appendChild(body);
    layout.insertBefore(acc, gamesEl);

    function sync() {
      const on = accOpen();
      body.hidden = !on;
      toggle.classList.toggle('is-open', on);
      toggle.setAttribute('aria-expanded', on ? 'true' : 'false');
      moreTxt.textContent = on ? '收起' : '展开';
    }
    toggle.addEventListener('click', () => {
      setAccOpen(!accOpen());
      sync();
    });
    sync();
    return acc;
  }

  function applyGamesHead(gamesEl) {
    if (!gamesEl || gamesEl.querySelector(':scope > .hr-games-head')) return;
    gamesEl.classList.add('hr-matches');
    const summary = gamesEl.querySelector(':scope > .rk-summary-bar');
    const filter = gamesEl.querySelector(':scope > #homeModeFilter');
    const head = document.createElement('div');
    head.className = 'hr-games-head';
    const h2 = document.createElement('h2');
    h2.textContent = '对局记录';
    head.appendChild(h2);
    const count = document.createElement('span');
    count.className = 'hr-games-count';
    const firstSpan = summary && summary.querySelector(':scope > span');
    const countText = firstSpan ? firstSpan.textContent.replace(/\s+/g, ' ').trim() : '';
    if (/^近\s*\d+\s*场$/.test(countText)) {
      count.textContent = countText;
      if (firstSpan) firstSpan.hidden = true; // 避免与标题旁的计数重复
    }
    head.appendChild(count);
    if (filter) head.appendChild(filter);
    if (summary) head.appendChild(summary);
    gamesEl.insertBefore(head, gamesEl.firstChild);
  }

  function apply() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    const layout = panel.querySelector('.home-layout');
    if (!layout || layout.dataset.hrDone === '1') return;
    layout.dataset.hrDone = '1';
    try {
      layout.classList.add('hr-home');
      const hero = applyHero(layout);
      const strip = applyStrip(layout);
      const gamesEl = layout.querySelector(':scope > .home-games');
      if (gamesEl) {
        const acc = applyAccordion(layout, gamesEl);
        compactHeader(hero, strip, acc);
        applyGamesHead(gamesEl);
      }
    } catch (e) {
      // 失败不阻塞页面：去掉标记让下次渲染可重试，原 DOM 内容仍完整可用
      delete layout.dataset.hrDone;
      try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[HOME-REDESIGN] apply failed: ' + (e && e.message)); } catch (_) {}
    }
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      apply();
    });
  }

  function init() {
    let tries = 0;
    const timer = setInterval(() => {
      const panel = document.getElementById(PANEL_ID);
      if (panel) {
        clearInterval(timer);
        const mo = new MutationObserver(schedule);
        mo.observe(panel, { childList: true });
        schedule();
        // 低频兜底：某些路径可能替换 .home-layout 内部节点而非 panel 直接子节点
        setInterval(() => {
          const l = panel.querySelector('.home-layout');
          if (l && l.dataset.hrDone !== '1') schedule();
        }, 1500);
      }
      if (++tries > 80) clearInterval(timer);
    }, 100);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
