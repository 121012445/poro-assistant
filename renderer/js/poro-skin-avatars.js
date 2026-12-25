// 常用英雄「经典原画」头像增量层（P5）
// 官方经典 champion-icons 沿用老英雄十余年前的小图裁切；本层取英雄默认皮肤（skin 0）
// 的 DDragon 官方居中载入图（centered/{alias}_0.jpg）作方形裁切，保持是英雄本人且更清晰，
// 不会变成限定皮肤；失败逐级回退经典官方图标/占位图，并支持一键切回经典官方头像。
// 严格只读：不触碰 LCU 写入、热键、支付与下单。
(function () {
  'use strict';

  const KEY_ON = 'poroSkinAvatars';
  const KEY_CACHE = 'poroSkinAvatarCache_v3';
  const KEY_VER = 'poroSkinAvatarDdVer';
  const DD = 'https://ddragon.leagueoflegends.com/cdn';
  const VERSIONS_URL = 'https://ddragon.leagueoflegends.com/api/versions.json';
  const SPLASH_BASE = DD + '/img/champion/centered/';
  const MAX_CACHE = 240;
  const VER_TTL = 24 * 3600 * 1000;
  const FETCH_TIMEOUT = 10000;

  let ddVer = '', ddVerAt = 0;
  let skinCache = null;
  const inflight = new Map();     // alias -> Promise<skinCandidates|null>
  const managed = new Set();      // 存活 img 元素
  const entryOf = new WeakMap();  // img -> { entry, name }

  function log(msg) {
    try { if (window.lolAPI && lolAPI.debugLog) lolAPI.debugLog('[PORO-SKIN] ' + msg); } catch (e) {}
  }
  function getPref(key, dflt) {
    try { const v = typeof storeGet === 'function' ? storeGet(key) : localStorage.getItem(key); return v == null || v === '' ? dflt : v; }
    catch (e) { return dflt; }
  }
  function setPref(key, val) {
    try { if (typeof storeSet === 'function') storeSet(key, String(val)); else localStorage.setItem(key, String(val)); } catch (e) {}
  }
  function enabled() { return getPref(KEY_ON, '1') !== '0'; }
  function setEnabled(on) { setPref(KEY_ON, on ? '1' : '0'); refresh(); }

  function loadCache() {
    if (skinCache) return skinCache;
    try {
      const d = JSON.parse(localStorage.getItem(KEY_CACHE) || '{}');
      skinCache = (d && typeof d === 'object' && d.items && typeof d.items === 'object') ? d.items : {};
    } catch (e) { skinCache = {}; }
    return skinCache;
  }
  function saveCache() {
    try {
      const items = loadCache();
      const keys = Object.keys(items);
      if (keys.length > MAX_CACHE) keys.slice(0, keys.length - MAX_CACHE).forEach(k => { delete items[k]; });
      localStorage.setItem(KEY_CACHE, JSON.stringify({ items }));
    } catch (e) {}
  }
  function getCached(alias) {
    const c = loadCache()[alias];
    return (c && Array.isArray(c.nums) && c.nums.length) ? c : null;
  }
  function setCached(alias, nums) {
    if (!alias || !Array.isArray(nums) || !nums.length) return;
    loadCache()[alias] = { nums: nums.slice(0, 6), at: Date.now() };
    saveCache();
  }
  function promoteCached(alias, num) {
    const c = getCached(alias);
    if (!c || !num || c.nums[0].num === num) return;
    const hit = c.nums.find(x => x.num === num);
    if (!hit) return;
    c.nums = [hit].concat(c.nums.filter(x => x.num !== num));
    saveCache();
  }
  function classicUrl(entry) {
    if (!entry) return '';
    if (entry.icon) return entry.icon;
    try {
      const cdn = typeof CDN !== 'undefined' && CDN ? CDN : DD;
      const v = typeof version !== 'undefined' && version ? version : '';
      if (entry.alias) return cdn + '/' + v + '/img/champion/' + entry.alias + '.png';
    } catch (e) {}
    return '';
  }
  function splashUrl(alias, num) { return SPLASH_BASE + alias + '_' + num + '.jpg'; }
  function placeholderFor(name) {
    try { if (typeof placeholder === 'function') return placeholder(name); } catch (e) {}
    return '';
  }

  function fallbackClassic(img, entry, name) {
    img.onerror = null;
    img.classList.remove('poro-skin-avatar');
    img.title = name || (entry && entry.cn) || (entry && entry.alias) || '';
    const dd = classicUrl(entry);
    if (dd && img.dataset.psaClassic !== '1' && img.src !== dd) {
      img.dataset.psaClassic = '1';
      img.onerror = () => {
        img.onerror = null;
        const ph = placeholderFor(name || (entry && entry.alias) || '');
        if (ph) img.src = ph;
      };
      img.src = dd;
      return;
    }
    const ph = placeholderFor(name || (entry && entry.alias) || '');
    if (ph) img.src = ph;
  }

  function fetchJson(url, ms) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, ms || FETCH_TIMEOUT);
    return fetch(url, ctrl ? { signal: ctrl.signal, credentials: 'omit' } : { credentials: 'omit' })
      .then(r => { if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status)); return r.json(); })
      .finally(() => clearTimeout(timer));
  }

  function ensureVersion() {
    if (ddVer && Date.now() - ddVerAt < VER_TTL) return Promise.resolve(ddVer);
    try {
      const d = JSON.parse(localStorage.getItem(KEY_VER) || 'null');
      if (d && d.v && Date.now() - d.at < VER_TTL) { ddVer = d.v; ddVerAt = d.at; return Promise.resolve(ddVer); }
    } catch (e) {}
    return fetchJson(VERSIONS_URL, 8000).then(list => {
      const v = Array.isArray(list) && list[0] ? String(list[0]) : '';
      if (!v) throw new Error('no version');
      ddVer = v; ddVerAt = Date.now();
      try { localStorage.setItem(KEY_VER, JSON.stringify({ v, at: ddVerAt })); } catch (e) {}
      return v;
    }).catch(() => {
      try { return (typeof version !== 'undefined' && version) ? String(version) : ''; } catch (e) { return ''; }
    });
  }

  function ensureSkin(alias) {
    const cached = getCached(alias);
    if (cached) return Promise.resolve(cached);
    if (inflight.has(alias)) return inflight.get(alias);
    const p = ensureVersion().then(v => {
      if (!v) throw new Error('no ddragon version');
      return fetchJson(DD + '/' + v + '/data/zh_CN/champion/' + encodeURIComponent(alias) + '.json', FETCH_TIMEOUT);
    }).then(d => {
      const ch = d && d.data && d.data[alias];
      const skins = ch && Array.isArray(ch.skins) ? ch.skins : [];
      // 只用默认皮肤（num=0，英雄经典原画）；低序号独立皮肤仅作 0 号图失效时的兜底
      const base = skins.filter(s => s && !s.parentSkin && Number.isFinite(Number(s.num)) && Number(s.num) >= 0)
        .map(s => ({ num: Number(s.num), name: String(s.name || ('皮肤 #' + s.num)) }));
      const nums = base.filter(s => s.num === 0)
        .concat(base.filter(s => s.num > 0).sort((a, b) => a.num - b.num).slice(0, 3));
      if (!nums.length) throw new Error('no skins');
      const obj = { nums };
      setCached(alias, nums);
      return obj;
    }).catch(e => {
      log('skin resolve failed ' + alias + ': ' + (e && e.message));
      return null;
    }).finally(() => { inflight.delete(alias); });
    inflight.set(alias, p);
    return p;
  }

  function setSplash(img, alias, skin, entry, name) {
    const first = skin.nums[0];
    const key = alias + ':' + first.num;
    if (img.dataset.psaKey === key && img.classList.contains('poro-skin-avatar')) return;
    img.dataset.psaKey = key;
    img.dataset.psaAlias = alias;
    img.dataset.psaTry = '0';
    img.dataset.psaClassic = '';
    img.classList.add('poro-skin-avatar');
    const tryNext = () => {
      const idx = Number(img.dataset.psaTry || 0);
      const cand = skin.nums[idx];
      if (cand) {
        img.dataset.psaTry = String(idx + 1);
        img.onerror = tryNext;
        img.src = splashUrl(alias, cand.num);
        img.alt = name || (entry && entry.cn) || alias;
        img.title = (name || (entry && entry.cn) || alias)
          + (cand.num === 0 ? ' · 经典原画（默认皮肤）' : ' · ' + cand.name + '（经典原画回退）');
      } else {
        fallbackClassic(img, entry, name);
      }
    };
    img.onload = () => {
      if (img.classList.contains('poro-skin-avatar') && img.dataset.psaTry) {
        const idx = Math.max(0, Number(img.dataset.psaTry) - 1);
        const cand = skin.nums[idx];
        if (cand) promoteCached(alias, cand.num);
      }
    };
    tryNext();
  }

  function apply(img, entry, name) {
    if (!enabled() || !img || !entry) return false;
    const alias = String(entry.alias || '').replace(/_.*$/, '').trim();
    if (!alias) return false;
    managed.add(img);
    entryOf.set(img, { entry, name });
    const cached = getCached(alias);
    if (cached) {
      setSplash(img, alias, cached, entry, name);
      return true;
    }
    // 先显示经典官方图标避免空白，再异步升级为英雄经典原画
    const key = 'classic:' + alias;
    if (img.dataset.psaKey !== key) {
      img.dataset.psaKey = key;
      img.dataset.psaTry = '';
      img.dataset.psaClassic = '';
      img.classList.remove('poro-skin-avatar');
      img.onerror = () => fallbackClassic(img, entry, name);
      const dd = classicUrl(entry);
      if (dd) img.src = dd;
    }
    ensureSkin(alias).then(skin => {
      if (skin && img.isConnected && enabled()) setSplash(img, alias, skin, entry, name);
    });
    return true;
  }

  function refresh() {
    const on = enabled();
    const imgs = Array.from(document.querySelectorAll('#playerPanel .home-champ-row img, #playerPanel .hr-acc-preview .hr-chip img'));
    imgs.forEach(img => {
      const info = entryOf.get(img);
      if (!on) {
        if (img.dataset.psaKey || img.classList.contains('poro-skin-avatar')) {
          img.classList.remove('poro-skin-avatar');
          img.dataset.psaKey = 'off';
          img.onerror = null;
          if (info && info.entry) {
            const dd = classicUrl(info.entry);
            if (dd) img.src = dd;
            img.title = info.name || info.entry.cn || info.entry.alias || '';
          }
        }
        return;
      }
      let entry = info && info.entry;
      if (!entry) {
        const id = Number(img.dataset.b3Icon || 0);
        try { if (window.PoroAssets && window.PoroAssets.lookup) entry = window.PoroAssets.lookup(String(id)) || null; } catch (e) {}
      }
      if (entry) apply(img, entry, (info && info.name) || img.alt || entry.cn || '');
    });
  }

  function toggle(on) { setEnabled(on == null ? !enabled() : !!on); }

  function init() {
    refresh();
    try {
      const panel = document.getElementById('playerPanel');
      if (panel) {
        const mo = new MutationObserver(() => { if (enabled()) refresh(); });
        mo.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'data-b3-icon'] });
      }
    } catch (e) {}
  }

  window.PoroSkinAvatars = { enabled, toggle, refresh, apply, ensureSkin, getCached,
    cacheSize: () => Object.keys(loadCache()).length };
  setTimeout(() => { try { init(); } catch (e) { log('init failed: ' + (e && e.message)); } }, 500);
  setInterval(() => { try { if (enabled()) refresh(); } catch (e) {} }, 4000);
})();
