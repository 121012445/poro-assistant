'use strict';
// v1.8.0 渐进首屏与阶段自适应轮询
(function () {
  // 通用限并发执行（默认 3 并发，避免本机 LCU 被 10 路并发打满）
  async function mapLimit(items, limit, fn) {
    const list = Array.isArray(items) ? items : [];
    const out = new Array(list.length);
    const n = Math.max(1, Math.min(Number(limit) || 3, list.length || 1));
    let at = 0;
    async function worker() {
      while (at < list.length) {
        const i = at++;
        try { out[i] = await fn(list[i], i); } catch (e) { out[i] = null; }
      }
    }
    await Promise.all(Array.from({ length: n }, worker));
    return out;
  }
  // 按 LCU 阶段自适应间隔：选人期密一些、大厅期稀一些
  function pollInterval({ phase = '', ws = false, connected = true } = {}) {
    if (!connected) return 1500;
    if (!ws) return 4000;
    if (phase === 'ChampSelect') return 3000;
    if (phase === 'InProgress') return 10000;
    if (phase === 'EndOfGame') return 8000;
    if (phase === 'Lobby' || phase === 'Matchmaking') return 30000;
    return 12000;
  }
  function firstBatch(games, count = 30) {
    return Array.isArray(games) ? games.slice(0, Math.max(1, count)) : [];
  }
  function signatureOf(value) {
    try { return JSON.stringify(value); } catch (e) { return String(value); }
  }
  // 缓存优先：先给缓存，再后台刷新（失败时静默保留缓存）
  async function cacheFirst(opts) {
    const o = opts || {};
    const key = o.key;
    const ttl = o.ttl || 60000;
    const loader = o.loader;
    const onCache = o.onCache;
    const onFresh = o.onFresh;
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) {}
    if (cached && cached.at && Date.now() - cached.at < ttl && onCache) {
      try { onCache(cached.data); } catch (e) {} // undef-ok: onCache 为可选回调参数
    }
    if (!loader) return cached ? cached.data : null;
    try {
      const data = await loader();
      try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch (e) {}
      if (onFresh) onFresh(data); // undef-ok: onFresh 为可选回调参数
      return data;
    } catch (e) { return cached ? cached.data : null; }
  }
  window.PoroProgressive = { mapLimit, pollInterval, firstBatch, signatureOf, cacheFirst };
})();
