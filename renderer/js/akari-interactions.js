'use strict';
// 交互增量层: 全局搜索 / 深层导航跳转高亮 / 侧栏状态感知 / 侧栏宽度拖拽。
// 设计原则: 只监听已有状态与 DOM, 不修改任何现有函数在途逻辑; 全部走增量包装。
// 依赖: switchPage(), storeGet/storeSet(), window._gameflowPhase, #lcuStatusText。
(function () {
  const $ = (s, root) => (root || document).querySelector(s);
  const $$ = (s, root) => Array.from((root || document).querySelectorAll(s));

  // ---------- 2. 深层导航跳转 + 高亮 ----------
  // navigateTo(page, targetId): 切页 -> 滚动到目标 -> 高亮 2 秒。
  // targetId 可以是工具的 tools-sec-* 分区 id, 或任意元素 id。
  let highlightTimer = null;
  window.poroNavigateTo = function poroNavigateTo(page, targetId) {
    if (page && typeof window.switchPage === 'function') {
      const before = $('.page.active')?.id;
      window.switchPage(page);
      // 切页是同步的; 若目标就在当前页, 无需等待。
      void before;
    }
    const target = targetId ? document.getElementById(targetId) : null;
    if (!target) return false;
    if (page === 'tools') {
      const input = $(window.akariToolsModal?.isOpen() ? '#akariToolsSearch' : '#toolsSearch');
      if (input?.value) {
        input.value = '';
        input.dispatchEvent(new Event('input', {bubbles:true}));
      }
      const card = target.closest('.tool-card');
      if (card) card.hidden = false;
    }
    if (page === 'tools' || page === 'hex') {
      for (let n = target.parentElement; n && n !== document.body; n = n.parentElement) {
        if (n.tagName === 'DETAILS') n.open = true;
      }
    }
    // 高亮目标: 若目标是隐藏在 switch 里的 input, 改高亮其 .tool-row 祖先才看得见
    const highlightEl = target.closest('.tool-row, .tool-card') || target;
    // 等一帧让 display 切换生效, 再滚动 + 高亮
    requestAnimationFrame(() => {
      const anchor = target.getClientRects().length ? target : highlightEl;
      anchor.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block:'center'});
      $$('.poro-nav-highlight').forEach(el => el.classList.remove('poro-nav-highlight'));
      highlightEl.classList.add('poro-nav-highlight');
      clearTimeout(highlightTimer);
      highlightTimer = setTimeout(() => highlightEl.classList.remove('poro-nav-highlight'), 2200);
    });
    return true;
  };

  // 把带 data-nav-page/data-nav-target 的元素(提示语里的链接)接成可点击跳转
  document.addEventListener('click', (e) => {
    const link = e.target && e.target.closest ? e.target.closest('[data-nav-page]') : null;
    if (!link) return;
    e.preventDefault();
    window.poroNavigateTo(link.getAttribute('data-nav-page'), link.getAttribute('data-nav-target'));
  });

  // ---------- 1. 命令面板 (Ctrl+K) ----------
  // 分组索引: 页面导航 / 快捷操作 / 功能设置 / 英雄 / 强化 / 最近玩家。
  // 不改动 HTML 结构, 运行时动态建索引; 上下键选择、回车执行、Esc 关闭。
  let toolAnchor = 0;
  function buildSettingIndex() {
    const index = [];
    $$('.tools-section').forEach(sec => {
      const cat = sec.getAttribute('data-cat') || '';
      const secTitle = sec.textContent.trim().slice(0, 20) || cat;
      index.push({ id: sec.id, title: secTitle, cat, group: '功能设置', action: 'nav:' + (sec.id || '') });
      let node = sec.nextElementSibling;
      while (node && !node.classList.contains('tools-section')) {
        if (node.classList && node.classList.contains('tool-card')) {
          const h3 = $('h3', node);
          if (h3) {
            // 未配置独立开关的工具也需要可定位的目标，不能退回到整个分区。
            const modern = document.documentElement.dataset.glacier === 'on';
            const toggleId = modern && $('input[type="checkbox"][id]', node)?.id;
            if (modern && !toggleId && !node.id) {
              let anchor;
              do { anchor = 'poro-tool-card-' + (++toolAnchor); } while (document.getElementById(anchor));
              node.id = anchor;
            }
            const to = toggleId || node.id || sec.id;
            index.push({ id: to, title: h3.textContent.trim(), cat, group: '功能设置', action: 'nav:' + (to || '') });
          }
        }
        node = node.nextElementSibling;
      }
    });
    return index;
  }

  function buildCommandIndex(homeOnly = false) {
    const index = [];
    // 页面导航
    $$('.nav-item[data-page]').forEach(a => {
      const page = a.getAttribute('data-page');
      const label = ($('span', a)?.textContent || a.textContent || '').trim();
      if (label) index.push({ title: label, cat: '页面', group: '页面导航', action: 'page:' + page });
    });
    // 快捷操作
    if (document.documentElement.dataset.glacier === 'on') {
      for (const [title, page] of [['我的画像','profile'],['成长','growth'],['玩家记忆','blacklist'],['好友','friends'],['实时对局','live'],['强化资料','hex'],['精粹炫彩','bechroma']]) {
        index.push({title,cat:'页面',group:'页面导航',action:'page:'+page});
      }
    }
    const cmds = [
      ['切换深色模式', '外观', 'cmd:dark'],
      ['切换浅色模式', '外观', 'cmd:light'],
      ['氛围 · 极光', '外观', 'mood:aurora'],
      ['氛围 · 赛博', '外观', 'mood:cyber'],
      ['氛围 · 薄荷', '外观', 'mood:mint'],
      ['氛围 · 奶油', '外观', 'mood:butter'],
      ['默认配色', '外观', 'mood:default'],
      ['战绩行 · 精简视图', '首页', 'cmd:density:compact'],
      ['战绩行 · 详细视图', '首页', 'cmd:density:detailed'],
      ['界面密度 · 紧凑', '外观', 'cmd:uidensity:compact'],
      ['界面密度 · 标准', '外观', 'cmd:uidensity:normal'],
      ['界面密度 · 宽松', '外观', 'cmd:uidensity:relaxed'],
      ['挑战称号墙', '首页', 'cmd:titles'],
      ['浮窗指挥台', '工具', 'cmd:overlayhub'],
      ['配置存档管理', '工具', 'cmd:configslots'],
      ['选人胜率角标 · 开/关', '对局', 'cmd:wrtoggle'],
      ['英雄经典原画头像 · 开/关', '外观', 'cmd:skinavatars'],
      ['配装推荐 · 只读预览', '对局', 'cmd:loadoutview'],
      ['数据口径与可信度', '诊断', 'cmd:provenance'],
      ['运行界面体检', '诊断', 'cmd:uiaudit'],
      ['DOM 自愈检查', '诊断', 'cmd:domheal'],
      ['打开工具箱', '工具', 'page:tools']
    ];
    cmds.forEach(([title, cat, action]) => index.push({ title, cat, group: '快捷操作', action }));
    // 功能设置
    buildSettingIndex().forEach(x => {
      if (!['领取中心','战利品'].includes(x.title)) index.push(x);
    });
    const destinations = [
      ['好友工具','玩家 · 玩家记忆','social','好友助手 好友列表 好友动态'],
      ['管理好友','好友工具 · 备注与同队','friends','好友管理 私人备注 好友保护 最近同队'],
      ['打完提醒','好友工具 · 对局中','waiting','打完叫我 结束提醒'],
      ['上线提醒','好友工具 · 通知','notify','好友上线 好友通知'],
      ['常玩邀请','好友工具 · 一起玩','duo','双排 组队邀请'],
      ['战利品','宝箱与引擎 · 查看库存','boxes','开箱 宝箱 开宝箱 钥匙 法球 引擎'],
      ['英雄碎片','战利品 · 查看库存','shards','分解 精萃'],
      ['领取中心','任务与通行证','rewards','领奖 领取奖励 任务奖励'],
      ['领取记录','领取中心 · 已提交','records','领取历史'],
      ['浮窗试摆','工具 · 对局战报','preview','战报布局 速览 透明度 缩放 F9 F11'],
      ['精确标记','玩家 · 成长','library','标记 书签 精彩时刻'],
      ['战绩复盘','战绩 · 已载入的对局','history','回看 回放 录像下载 时间线 阵亡回顾'],
      ['我的玩法','英雄 · 出装偏好','routes','推荐装备 出装路线 英雄玩法'],
      ['自定义热键','工具 · 按键设置','keys','快捷键 改键 按键']
    ];
    for (const [title,cat,dest,alias] of destinations) {
      index.push({title,cat,alias,group:'快捷操作',action:'go:'+dest});
    }
    if (!homeOnly) for (const item of window.PoroMoments?.search?.() || []) index.push(item);
    // 英雄（按中文名去重；allChampions 与 champNumMap 常有重叠）
    try {
      const seenName = new Set();
      Object.entries(allChampions || {}).forEach(([key, c]) => {
        const cn = (c.title || c.name || '').trim();
        const alias = c.name && c.name !== cn ? c.name : '';
        if (!cn || seenName.has(cn)) return;
        seenName.add(cn);
        index.push({ title: cn, cat: alias || '英雄', group: '英雄', action: 'champ:' + key });
      });
      Object.entries(champNumMap || {}).forEach(([id, c]) => {
        const cn = (c.title || c.name || '').trim();
        if (!cn || seenName.has(cn)) return;
        seenName.add(cn);
        index.push({ title: cn, cat: '英雄', group: '英雄', action: 'champ:' + (c.id || id) });
      });
    } catch (e) {}
    // 首页已有完整的玩家索引。输入时不再读取对局标记或构建最近玩家、强化列表。
    if (homeOnly) return index;
    // 强化
    try {
      Object.values(window.PORO_AUG_META || {}).forEach(a => {
        if (a && a.name) index.push({ title: a.name, cat: a.rarity || '强化', group: '强化', action: 'aug:' + a.name });
      });
    } catch (e) {}
    // 最近玩家（近 20 场对局里的队友/对手，去重）
    try {
      const owner = typeof homeGamesOwner !== 'undefined' ? homeGamesOwner : null;
      const seen = new Set();
      (Array.isArray(homeGamesData) ? homeGamesData : []).slice(0, 20).forEach(g => {
        (g.participants || []).forEach(p => {
          if (!p || !p.puuid || p.puuid === owner || seen.has(p.puuid)) return;
          const name = p.riotIdGameName || p.gameName || p.summonerName || p.name || '';
          if (!name) return;
          seen.add(p.puuid);
          index.push({ title: name, alias:'@'+name, cat: p.riotIdTagLine || p.tagLine || '玩家', group: '最近玩家', action: 'player:' + p.puuid });
        });
      });
    } catch (e) {}
    return index;
  }

  let searchIndex = [];
  let activeHit = 0;
  let visibleHits = [];
  function refreshIndex() { searchIndex = buildCommandIndex(); }

  function ensureSearchUI() {
    if ($('#poroSearchModal')) return;
    const modal = document.createElement('div');
    modal.id = 'poroSearchModal';
    modal.className = 'poro-search-modal';
    modal.innerHTML =
      '<div class="poro-search-box" role="dialog" aria-modal="true" aria-label="命令面板">' +
        '<div class="poro-search-input-wrap">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>' +
          '<input id="poroSearchInput" type="text" placeholder="搜索页面、英雄、强化、设置或玩家…" autocomplete="off" aria-label="命令面板">' +
          '<kbd>Esc</kbd>' +
        '</div>' +
        '<div class="poro-search-results" id="poroSearchResults"></div>' +
        '<div class="poro-search-foot"><span>↑↓ 选择 · Enter 执行</span><span>Ctrl+K 打开</span></div>' +
      '</div>';
    document.body.appendChild(modal);
    const input = $('#poroSearchInput');
    input.addEventListener('input', () => { activeHit = 0; renderSearchResults(); });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { closeSearch(); e.stopPropagation(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); moveActive(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); const hit = visibleHits[activeHit]; if (hit) runCommand(hit); }
    });
    modal.addEventListener('click', (e) => { if (e.target === modal) closeSearch(); });
  }

  function moveActive(delta) {
    if (!visibleHits.length) return;
    activeHit = (activeHit + delta + visibleHits.length) % visibleHits.length;
    $$('.poro-search-item', $('#poroSearchResults')).forEach((btn, i) => {
      const on = i === activeHit;
      btn.classList.toggle('is-active', on);
      btn.classList.toggle('is-first', on);
      if (on) btn.scrollIntoView({ block: 'nearest' });
    });
  }

  function navigate(dest) {
    if (['friends','waiting','boxes','shards','rewards','records'].includes(dest)) return window.PoroDesk.open(dest);
    if (['social','notify','duo'].includes(dest)) {
      window._pmTab='friends';
      window.switchPage('blacklist');
      const hub=$('#friendHub');
      const node=dest==='social'?hub:$(dest==='notify'?'#friendNotifyList':'#duoInviteChips')?.closest('details');
      if (node?.tagName==='DETAILS') node.open=true;
      node?.scrollIntoView({block:'center'});
      return;
    }
    if (dest==='preview') return window.PoroBattle.open();
    if (dest==='routes') return window.PoroRoutes.open();
    if (dest==='keys') return window.poroNavigateTo('tools','hkLabel_f9');
    if (dest==='library') {
      window.switchPage('growth');
      window.PoroMoments.render();
      const lib=$('#momentLibrary');
      if (lib && !lib.hidden) {lib.open=true;lib.scrollIntoView({block:'center'});}
      else window.showToast?.('还没有精确标记。可在复盘中点「标记此刻」。');
    }
    if (dest==='history') {
      window.switchPage('home');
      const first=$('#homeGamesList .mt-entry');
      if (first) {first.scrollIntoView({block:'center'});first.focus({preventScroll:true});}
      else window.showToast?.('暂无可复盘的战绩，请先载入对局。');
    }
  }
  function runCommand(hit, owner = searchOwner) {
    if (!hit) return;
    if (owner !== currentOwner()) {closeSearch();openSearch();return;}
    closeSearch();
    const a = hit.action || '';
    try {
      if (a==='moment') window.PoroMoments.play(hit.gid,hit.server,hit.sec);
      else if (a.startsWith('go:')) navigate(a.slice(3));
      else if (a.startsWith('page:')) {
        let page = a.slice(5);
        if (page === 'friends' || page === 'blacklist') {
          window._pmTab = page === 'friends' ? 'friends' : 'memory';
          page = 'blacklist';
        }
        // 首页和全局搜索的点击及回车都是用户明确选择的页面。
        window.switchPage(page, 'manual');
      }
      else if (a.startsWith('nav:')) window.poroNavigateTo('tools', a.slice(4));
      else if (a.startsWith('champ:')) {
        const key = a.slice(6);
        if (key && document.documentElement.dataset.glacier === 'on' && window.PoroGlacierHeroes?.open) {
          window.PoroGlacierHeroes.open(key);
        } else if (key && typeof window.showChampionDetail === 'function') {
          window.switchPage('champions');
          window.showChampionDetail(key);
        }
      } else if (a.startsWith('aug:')) {
        window.switchPage('hex');
        const name = a.slice(4);
        setTimeout(() => {
          const el = Array.from(document.querySelectorAll('#page-hex *, #page-hex')).find(x => x.children.length === 0 && (x.textContent || '').includes(name));
          if (el) el.scrollIntoView({ block: 'center' });
        }, 120);
      } else if (a.startsWith('player:')) {
        if (typeof window.searchPlayerByPuuid === 'function') window.searchPlayerByPuuid(a.slice(7));
      } else if (a === 'cmd:dark' || a === 'cmd:light') {
        if (typeof window.pickThemeMode === 'function') window.pickThemeMode(a === 'cmd:dark' ? 'dark' : 'light');
      } else if (a.startsWith('mood:')) {
        if (typeof window.pickThemeMood === 'function') window.pickThemeMood(a.slice(5));
      } else if (a.startsWith('cmd:density:')) {
        const v = a.slice(12);
        window.switchPage('home');
        window.poroHomeRows.set(v);
      } else if (a.startsWith('cmd:uidensity:')) {
        const v = a.slice(14);
        if (typeof window.poroSetUiDensity === 'function') window.poroSetUiDensity(v);
      } else if (a === 'cmd:titles') {
        if (typeof window.poroOpenTitles === 'function') window.poroOpenTitles();
      } else if (a === 'cmd:overlayhub') {
        if (typeof window.poroOpenOverlayHub === 'function') window.poroOpenOverlayHub();
      } else if (a === 'cmd:configslots') {
        if (typeof window.poroOpenConfigSlots === 'function') window.poroOpenConfigSlots();
      } else if (a === 'cmd:wrtoggle') {
        if (typeof window.poroToggleWrBadge === 'function') {
          const on = window.poroToggleWrBadge();
          if (typeof showToast === 'function') showToast('选人头像胜率角标已' + (on ? '开启' : '关闭'), on ? 'positive' : 'neutral');
        }
      } else if (a === 'cmd:uiaudit') {
        if (typeof window.poroNavigateTo === 'function') window.poroNavigateTo('tools', 'diagnosticsOutput');
        setTimeout(() => { if (typeof window.poroRunUiAudit === 'function') window.poroRunUiAudit(); }, 160);
      } else if (a === 'cmd:domheal') {
        if (typeof window.poroRunDomHeal === 'function') window.poroRunDomHeal();
      } else if (a === 'cmd:skinavatars') {
        if (window.PoroSkinAvatars) {
          window.PoroSkinAvatars.toggle();
          const on = window.PoroSkinAvatars.enabled();
          if (typeof showToast === 'function') showToast('常用英雄经典原画头像已' + (on ? '开启' : '关闭（恢复经典官方图标）'), on ? 'positive' : 'neutral');
        }
      } else if (a === 'cmd:loadoutview') {
        if (typeof window.poroOpenLoadoutView === 'function') window.poroOpenLoadoutView();
      } else if (a === 'cmd:provenance') {
        if (typeof window.poroOpenProvenance === 'function') window.poroOpenProvenance();
      }
    } catch (e) { window.showToast?.('暂时无法打开该功能，请稍后重试。','negative'); }
  }

  function renderSearchResults() {
    const q = ($('#poroSearchInput')?.value || '').trim().toLowerCase();
    const box = $('#poroSearchResults');
    if (!box) return;
    if (!searchIndex.length) refreshIndex();
    const groups = ['对局标记','页面导航', '快捷操作', '功能设置', '英雄', '强化', '最近玩家'];
    let hits;
    if (!q) {
      // 空查询展示常用入口（页面 + 快捷操作 + 前 4 个设置），像命令面板而不是空白提示
      hits = searchIndex.filter(x=>x.group==='页面导航').concat(
        searchIndex.filter(x=>['go:friends','go:waiting','go:boxes','go:rewards','go:preview','go:routes','go:library','go:history'].includes(x.action)),
        searchIndex.filter(x=>x.group==='功能设置').slice(0,4));
    } else {
      hits = searchIndex.filter(x => [x.title,x.alias,x.cat,x.group].join(' ').toLowerCase().includes(q));
      // 精确标题优先
      const score=x=>x.title.toLowerCase()===q?4:x.title.toLowerCase().startsWith(q)?3:
        (x.alias||'').toLowerCase().split(' ').includes(q)?2:x.title.toLowerCase().includes(q)?1:0;
      hits.sort((a,b)=>score(b)-score(a));
      // Respect an exact result even when a less relevant group also matches.
      if (hits.length && !['复盘','标记','精确标记'].includes(q) && score(hits[0])>=2) {
        const first=groups.indexOf(hits[0].group);
        if (first>0) groups.unshift(...groups.splice(first,1));
      }
      let count=0;
      hits=hits.filter(x=>x.group!=='对局标记'||++count<=12).slice(0,30);
    }
    const sections=groups.map(g=>[g,hits.filter(x=>x.group===g)]).filter(([,items])=>items.length);
    visibleHits = sections.flatMap(([,items])=>items);
    if (activeHit >= visibleHits.length) activeHit = 0;
    if (!visibleHits.length) { box.innerHTML = '<div class="poro-search-hint">没有匹配结果，可搜索好友、标记、开箱或浮窗</div>'; return; }
    // 当前设置与上下键高亮彼此独立。运行命令前不改变当前标记。
    const uiChoice = 'cmd:uidensity:' + window.poroGetUiDensity?.();
    const rowChoice = 'cmd:density:' + window.poroHomeRows?.read();
    let html = '';
    let idx = 0;
    sections.forEach(([g,items]) => {
      html += '<div class="poro-search-group">' + escapeHtml(g) + '</div>';
      items.forEach(x => {
        const on = idx === activeHit;
        const current = x.action === uiChoice || x.action === rowChoice;
        html += '<button type="button" class="poro-search-item' + (on ? ' is-active is-first' : '') + '" data-idx="' + idx + '"' + (current ? ' aria-current="true"' : '') + '>'
          + '<span class="poro-search-item-title">' + escapeHtml(x.title) + '</span>'
          + (x.cat ? '<span class="poro-search-item-cat">' + (current ? '<strong>✓ 当前</strong> · ' : '') + escapeHtml(x.cat) + '</span>' : '')
          + '</button>';
        idx++;
      });
    });
    box.innerHTML = html;
    $$('.poro-search-item', box).forEach(btn => {
      btn.addEventListener('click', () => runCommand(visibleHits[Number(btn.dataset.idx)]));
    });
  }

  const currentOwner=()=>{const s=window.poroSession?.snapshot?.()||{};return [s.accountPuuid||window._myPuuid,s.platformId,s.generation].join('/')};
  let searchOwner='', previous=null;
  function openSearch() {
    if (document.querySelector('dialog[open]')) return;
    ensureSearchUI();
    const again=searchOwner===currentOwner()?previous:null;
    searchOwner=currentOwner();
    refreshIndex();
    activeHit = again?.idx||0;
    const modal = $('#poroSearchModal');
    modal.classList.add('is-open');
    const input = $('#poroSearchInput');
    input.value = again?.query||'';
    renderSearchResults();
    if(again&&identityOf(visibleHits[activeHit])!==again.identity){
      activeHit=Math.max(0,visibleHits.findIndex(x=>identityOf(x)===again.identity));renderSearchResults();
    }
    $('#poroSearchResults').scrollTop=again?.scroll||0;
    input.focus();input.select();
  }
  const identityOf=x=>x?JSON.stringify([x.action,x.title,x.cat,x.gid,x.sec,x.server]):'';
  function closeSearch() {
    const modal=$('#poroSearchModal');
    if(!modal?.classList.contains('is-open'))return;
    previous={query:$('#poroSearchInput').value,idx:activeHit,scroll:$('#poroSearchResults').scrollTop,identity:identityOf(visibleHits[activeHit])};
    modal.classList.remove('is-open');
    searchIndex=[];visibleHits=[];$('#poroSearchResults').replaceChildren();
  }
  window.addEventListener('poro:scope-changed',()=>{closeSearch();previous=null;});
  window.poroOpenSearch = openSearch;

  // 只向首页暴露本次匹配的展示文本与执行闭包，动作不经过 HTML 属性或输入值。
  window.poroFindHomeCommands = function (raw) {
    const q = String(raw || '').trim().toLowerCase();
    if (!q || q.length > 64 || /[#＃﹟]/.test(q)) return [];
    const owner = currentOwner();
    const hits = [];
    for (const hit of buildCommandIndex(true)) {
      const hero = hit.group === '英雄';
      const words = [hit.title, ...(hit.alias || '').split(' ')];
      if (hero) words.push(hit.cat, hit.action.slice(6));
      const names = words.filter(Boolean).map(v => v.toLowerCase());
      const rank = names[0] === q ? 4 : names.includes(q) ? 3 :
        names.some(v => v.startsWith(q)) ? 2 : names.some(v => v.includes(q)) ? 1 : 0;
      if (!rank) continue;
      // 更改设置的命令必须手动选择，避免输入同名玩家时误触。
      const direct = rank >= 3 && /^(champ|page|go|nav):/.test(hit.action);
      const label = hero && hit.cat !== '英雄' ? hit.title + ' · ' + hit.cat : hit.title;
      hits.push({rank, direct, label, group: hit.group, run: () => runCommand(hit, owner)});
    }
    return hits.sort((a,b) => b.rank - a.rank).slice(0,5);
  };

  document.addEventListener('keydown', (e) => {
    // Ctrl+K / Cmd+K 唤出; 避开正在输入的元素之外的冲突
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if ($('#poroSearchModal')?.classList.contains('is-open')) closeSearch(); else openSearch();
    }
    if (e.key === 'Escape' && $('#poroSearchModal')?.classList.contains('is-open')) closeSearch();
  });

  // ---------- 3. 侧栏状态感知 ----------
  // 给"实时对局"加角标; 客户端断开时置灰。复用 home-status.js 已在监听的状态源。
  function ensureSidebarBadges() {
    const live = $('.nav-item[data-page="live"]');
    if (live && !$('.poro-nav-badge', live)) {
      const badge = document.createElement('span');
      badge.className = 'poro-nav-badge';
      badge.setAttribute('aria-hidden', 'true');
      live.appendChild(badge);
    }
  }
  const LIVE_PHASES = ['ChampSelect', 'GameStart', 'InProgress', 'Reconnect', 'PRACTICETOOL'];
  function syncSidebarState() {
    ensureSidebarBadges();
    const live = $('.nav-item[data-page="live"]');
    if (!live) return;
    const phase = window._gameflowPhase || '';
    const statusText = $('#lcuStatusText')?.textContent || '';
    const connected = statusText.includes('已连接');
    const inGame = LIVE_PHASES.includes(phase);
    live.classList.toggle('poro-nav-live', inGame);
    live.classList.toggle('poro-nav-disabled', !connected);
    live.title = !connected ? '客户端未连接' : (inGame ? '对局进行中' : '实时对局');
  }
  // 包装 refreshStatusCenter: 状态面板每次刷新时同步侧栏
  const origRefresh = window.refreshStatusCenter;
  window.refreshStatusCenter = function () {
    if (typeof origRefresh === 'function') origRefresh.apply(this, arguments);
    syncSidebarState();
  };
  // 独立的低频保底轮询(状态源本身是事件驱动, 这里只兜底角标)
  setInterval(syncSidebarState, 1500);
  setTimeout(syncSidebarState, 400);

  // ---------- 7. 侧栏宽度拖拽 + 记忆 ----------
  function initSidebarResize() {
    const sidebar = $('.sidebar');
    if (!sidebar || $('#poroResizeHandle')) return;
    const handle = document.createElement('div');
    handle.id = 'poroResizeHandle';
    handle.className = 'poro-resize-handle';
    handle.title = '拖拽调整侧栏宽度';
    sidebar.appendChild(handle);
    try {
      const saved = Number(localStorage.getItem('poro.sidebarWidth'));
      if (saved >= 120 && saved <= 320) document.documentElement.style.setProperty('--poro-sidebar-width', saved + 'px');
    } catch (e) {}
    let dragging = false, startX = 0, startW = 0;
    const onMove = (e) => {
      if (!dragging) return;
      const modern = document.documentElement.dataset.glacier === 'on';
      const w = Math.max(modern ? 120 : 160, Math.min(modern ? 240 : 320, startW + e.clientX - startX));
      document.documentElement.style.setProperty('--poro-sidebar-width', w + 'px');
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('poro-resizing');
      const w = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--poro-sidebar-width')) || 188;
      try { localStorage.setItem('poro.sidebarWidth', String(Math.round(w))); } catch (e) {}
    };
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startW = sidebar.getBoundingClientRect().width;
      document.body.classList.add('poro-resizing');
    });
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }
  setTimeout(initSidebarResize, 300);

  // ---------- 4. 玩家名上下文跳转增强 ----------
  // Poro 已有 searchPlayerByPuuid(切到首页档案), 不重复造轮子 —— 只在高亮上补一步:
  // 查完玩家后把首页档案区高亮 2 秒, 让用户一眼看到"跳到哪了"。
  (function wrapPlayerJump() {
    let tries = 0;
    const timer = setInterval(() => {
      const orig = window.searchPlayerByPuuid;
      if (typeof orig !== 'function') { if (++tries > 40) clearInterval(timer); return; }
      clearInterval(timer);
      window.searchPlayerByPuuid = function () {
        const result = orig.apply(this, arguments);
        setTimeout(() => {
          const panel = document.getElementById('playerPanel');
          if (panel) {
            $$('.poro-nav-highlight').forEach(el => el.classList.remove('poro-nav-highlight'));
            panel.classList.add('poro-nav-highlight');
            clearTimeout(highlightTimer);
            highlightTimer = setTimeout(() => panel.classList.remove('poro-nav-highlight'), 2200);
          }
        }, 120);
        return result;
      };
    }, 100);
  })();

  // ---------- 6. 浮窗管理一览 (只读状态 + 深层跳转, 不重复做开关) ----------
  // 工具箱已有各浮窗开关, 分散在不同分区。这里动态注入一个"浮窗一览"卡片,
  // 只显示状态并用 poroNavigateTo 跳到对应开关位置, 避免两处开关状态不同步。
  function injectOverlayOverview() {
    const sec = $('#tools-sec-data') || $('.tools-section');
    if (!sec || $('#poroOverlayOverview')) return;
    const card = document.createElement('div');
    card.id = 'poroOverlayOverview';
    card.className = 'tool-card span-all';
    card.innerHTML =
      '<h3>浮窗一览</h3>' +
      '<p>管理浮窗位置，或前往备战区、BP 建议和聊天翻译的开关。</p>' +
      '<details class="tool-more tool-extra"><summary>浮窗开关</summary>' +
      '<div class="tool-row"><span>备战区换人浮窗</span>' +
        '<button type="button" class="btn-secondary" data-nav-target="benchOverlayToggle">前往设置</button></div>' +
      '<div class="tool-row"><span>BP 建议浮窗</span>' +
        '<button type="button" class="btn-secondary" data-nav-target="bpOverlayToggle">前往设置</button></div>' +
      '<div class="tool-row"><span>游戏内聊天翻译</span>' +
        '<button type="button" class="btn-secondary" data-nav-target="gameTranslateToggle">前往设置</button></div></details>';
    sec.parentNode.insertBefore(card, sec.nextSibling);
    $$('button[data-nav-target]', card).forEach(btn => {
      btn.addEventListener('click', () => window.poroNavigateTo('tools', btn.getAttribute('data-nav-target')));
    });
  }
  setTimeout(injectOverlayOverview, 600);

  // ---------- 工具: HTML 转义 ----------
  function escapeHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
})();
