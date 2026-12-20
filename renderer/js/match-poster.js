// 战绩长图: 把一局 10 人的完整数据排成一张深色科技风的分享长图。
// 视觉参照第三方战绩详情图 (蓝红分队 / 横向密铺 / 强化词条 / 数据条 / 符文),
// 但数据全部来自本机真实对局字段, 不新增任何请求, 不写口径不清的指标 (如"评分")。
//
// 数据字段 (normalizeGame 产物 norm.participants):
//   k/d/a, cs, visionScore, gold, dmg/dmgTaken/healing, position,
//   items[], spells[], perkIds[], augmentIds[], championId, level, name, rank
// 强化名称来自 hex.js 的 hexAugMeta (CommunityDragon cherry-augments, 中文)。
//
// .flow:
//   build(norm, opts) -> HTML 字符串 (纯函数, 可 node 单测)
//   save(norm, opts)  -> 内联图标 + 离屏截图 + PoroBattleCard.preview/save
// 与 battle-card / profile-poster 共用同一条导出通道 (share-card:render)。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroMatchPoster = api;
  else if (root) root.PoroMatchPoster = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const CARD_W = 720;
  const POS_ORDER = { TOP: 0, JUNGLE: 1, MIDDLE: 2, BOTTOM: 3, UTILITY: 4 };
  const POS_CN = { TOP: '上单', JUNGLE: '打野', MIDDLE: '中单', BOTTOM: '下路', UTILITY: '辅助' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function num(n) { const v = Number(n) || 0; return v >= 10000 ? (v / 10000).toFixed(1) + '万' : v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(v); }
  function pct(a, b) { return b > 0 ? Math.round(a / b * 100) : 0; }

  // 取 PoroBattleCard (浏览器挂 window, node 单测里没有) —— factory 内拿不到外层 root, 统一走这里
  function BC() {
    if (typeof window !== 'undefined' && window.PoroBattleCard) return window.PoroBattleCard;
    return null;
  }

  // 图片 URL 生成; srcOf 走 PoroBattleCard 的内联缓存 (离屏截图前会预热)
  function img(url) {
    if (!url) return '';
    const bc = BC();
    const u = (bc && typeof bc.srcOf === 'function') ? bc.srcOf(url) : url;
    return `<img src="${esc(u)}" alt="" onerror="this.style.visibility='hidden'">`;
  }
  // 数字 id -> 英雄 key。allChampions 按 key 索引, 直接 champImg(数字id) 恒为 undefined,
  // 会退回拼 "103.png" 变成 404 —— 必须经 champNumMap 反查 (autobp.js 有同样的注释)。
  function champKeyOf(id) {
    const m = (typeof champNumMap === 'object' && champNumMap) || null;
    if (!m) return '';
    const hit = m[String(id)] || m[id];
    return (hit && hit.id) || '';
  }
  function cdnBase() { return (typeof CDN !== 'undefined' && CDN) || 'https://ddragon.leagueoflegends.com/cdn'; }
  function cdnVer() { return (typeof version !== 'undefined' && version) || ''; }
  // 只算 URL, 预热与渲染共用同一份, 保证命中 IMG_CACHE (内联缓存按完整 URL 存)。
  function champUrl(id) {
    const key = champKeyOf(id);
    if (!key) return '';                                   // 拿不到 key 宁可留空, 不猜错英雄
    if (typeof window !== 'undefined' && typeof window.champImg === 'function') {
      try { const u = window.champImg(key); if (u) return u; } catch (e) {}
    }
    return `${cdnBase()}/${cdnVer()}/img/champion/${key}.png`;
  }
  function itemUrl(id) { return `${cdnBase()}/${cdnVer()}/img/item/${id}.png`; }
  function spellUrl(id) {
    const key = (typeof spellMap !== 'undefined' && spellMap[String(id)]) || id;
    return `${cdnBase()}/${cdnVer()}/img/spell/${String(key).replace(/\.png$/, '')}.png`;
  }
  function runeUrl(id) {
    if (typeof perkIconMap === 'undefined' || !perkIconMap[id]) return '';
    return `${cdnBase()}/img/${perkIconMap[id]}`;
  }
  // 注意不能把本函数命名为 champImg —— 那样 typeof champImg 永远指向自身, 会无限递归。
  function champIcon(id) { return img(champUrl(id)); }
  function itemImg(id) { return img(itemUrl(id)); }
  function spellImg(id) { return img(spellUrl(id)); }
  function runeImg(id) { return img(runeUrl(id)); }
  function champName(id) {
    if (typeof champNameOf === 'function') { try { return champNameOf(id) || ('#' + id); } catch (e) {} }
    const c = (typeof champNumMap === 'object' && champNumMap) && (champNumMap[String(id)] || champNumMap[id]);
    return (c && c.name) || ('#' + id);
  }
  function augMeta(id) {
    const m = (typeof hexAugMeta !== 'undefined' && hexAugMeta) || {};
    return m[id] || null;
  }

  // 强化词条行: 名称 + 稀有度色 + 图标; 只显示数据里真实存在的 augmentIds
  function augRows(p) {
    const ids = Array.isArray(p.augmentIds) ? p.augmentIds.filter(Number) : [];
    if (!ids.length) return '<div class="mp-aug-empty">该模式无强化</div>';
    return ids.slice(0, 6).map(id => {
      const meta = augMeta(id);
      const name = meta && meta.name ? meta.name : ('强化 ' + id);
      const rarity = meta && meta.rarity ? esc(meta.rarity) : '';
      const icon = meta && meta.icon ? img(meta.icon) : '';
      return `<div class="mp-aug"${rarity ? ` data-r="${rarity}"` : ''}>${icon}<span>${esc(name)}</span></div>`;
    }).join('');
  }

  // 三条数据条: 伤害 / 承伤 / 治疗, 按全场最大值归一 (同类参考实现 同口径)
  function bars(p, baseline) {
    const rows = [
      ['伤害', p.dmg, baseline.dmg, 'mp-dmg'],
      ['承伤', p.dmgTaken, baseline.dmgTaken, 'mp-taken'],
      ['治疗', p.healing, baseline.heal, 'mp-heal']
    ];
    return rows.map(([label, v, base, cls]) => {
      const w = Math.max(0, Math.min(100, pct(v, base || 1)));
      return `<div class="mp-bar ${cls}"><span class="mp-bar-v">${num(v)}</span><i class="mp-bar-t"><em style="width:${w}%"></em></i></div>`;
    }).join('');
  }

  function playerRow(p, tid, baseline, myPuuid) {
    const kda = ((p.k + p.a) / Math.max(1, p.d)).toFixed(2);
    const teamK = baseline.teamKills[tid] || 0;
    const kp = teamK ? Math.round((p.k + p.a) / teamK * 100) : 0;
    const pos = POS_CN[p.position] || '';
    const perkIds = Array.isArray(p.perkIds) ? p.perkIds.filter(id => Number(id) > 0) : [];
    const runes = perkIds.slice(0, 6).map(runeImg).filter(Boolean).join('');
    const spells = (p.spells || []).slice(0, 2).map(spellImg).join('');
    const items = (p.items || []).slice(0, 7).map(itemImg).join('');
    const isMe = p.puuid && p.puuid === myPuuid;
    return `<div class="mp-row${isMe ? ' mp-me' : ''}">
      <div class="mp-l">
        <div class="mp-champ">${champIcon(p.championId)}<span class="mp-lv">${p.level || 1}</span></div>
        <div class="mp-id">
          <div class="mp-name" title="${esc(p.name || '')}">${esc(p.name || '未知')}</div>
          <div class="mp-kda"><b>${p.k}</b> / <b>${p.d}</b> / <b>${p.a}</b></div>
          <div class="mp-sub"><span>${kda} KDA${pos ? ' · ' + pos : ''}</span>${kp ? '<span>参团 ' + kp + '%</span>' : ''}</div>
        </div>
      </div>
      <div class="mp-augs">${augRows(p)}</div>
      <div class="mp-mid">
        <div class="mp-spells">${spells}</div>
        <div class="mp-items">${items}</div>
      </div>
      <div class="mp-bars">${bars(p, baseline)}</div>
      <div class="mp-stats">
        <span title="视野">眼 <b>${p.visionScore || 0}</b></span>
        <span title="补刀">刀 <b>${p.cs || 0}</b></span>
        <span title="经济">钱 <b>${num(p.gold)}</b></span>
      </div>
      <div class="mp-runes">${runes || '<span class="mp-rune-ph">—</span>'}</div>
    </div>`;
  }

  function teamBlock(list, tid, norm, myPuuid) {
    const sorted = list.slice().sort((a, b) => (POS_ORDER[a.position] ?? 9) - (POS_ORDER[b.position] ?? 9));
    const tk = sorted.reduce((s, p) => s + p.k, 0);
    const td = sorted.reduce((s, p) => s + p.d, 0);
    const ta = sorted.reduce((s, p) => s + p.a, 0);
    const tg = sorted.reduce((s, p) => s + (p.gold || 0), 0);
    const won = sorted.some(p => p.win);
    const obj = (norm.teamsObj || {})[tid] || {};
    const base = {
      dmg: Math.max(...norm.participants.map(p => p.dmg || 0), 1),
      dmgTaken: Math.max(...norm.participants.map(p => p.dmgTaken || 0), 1),
      heal: Math.max(...norm.participants.map(p => p.healing || 0), 1),
      teamKills: {}
    };
    for (const p of norm.participants) base.teamKills[p.teamId] = (base.teamKills[p.teamId] || 0) + (p.k || 0);
    const objBits = [['塔', obj.tower], ['龙', obj.dragon], ['男爵', obj.baron], ['先锋', obj.herald], ['水晶', obj.inhibitor]]
      .filter(([, v]) => v != null).map(([k, v]) => `${k} ${v}`).join(' · ');
    return `<div class="mp-team ${won ? 'mp-win' : 'mp-loss'}">
      <div class="mp-thead">
        <span class="mp-side">${tid == '100' ? '蓝方' : '红方'}</span>
        <span class="mp-res">${won ? '胜利' : '失败'}</span>
        <span class="mp-kd">${tk} / ${td} / ${ta}</span>
        <span class="mp-gold">${num(tg)}</span>
        <span class="mp-obj">${objBits || '—'}</span>
      </div>
      ${sorted.map(p => playerRow(p, tid, base, myPuuid)).join('')}
    </div>`;
  }

  function build(norm, opts) {
    const o = opts || {};
    if (!norm || !Array.isArray(norm.participants) || !norm.participants.length) return '';
    const teams = {};
    for (const p of norm.participants) (teams[p.teamId] = teams[p.teamId] || []).push(p);
    const tids = Object.keys(teams);
    const blue = teams['100'] || teams[tids[0]] || [];
    const red = teams['200'] || teams[tids.find(t => t !== '100')] || [];
    const bK = blue.reduce((s, p) => s + p.k, 0), rK = red.reduce((s, p) => s + p.k, 0);
    const winner = bK > rK ? 'blue' : rK > bK ? 'red' : '';
    const mode = String(o.mode || norm.mode || '对局');
    const date = norm.time ? new Date(norm.time).toLocaleString('zh-CN', { hour12: false }) : '';
    const mins = norm.dur ? Math.floor(norm.dur / 60) + ':' + String(norm.dur % 60).padStart(2, '0') : '';
    const myPuuid = o.myPuuid || '';
    return `<div class="mp-wrap">
      <div class="mp-top">
        <div class="mp-tl"><b>${esc(mode)}</b><span>${esc(date)}${mins ? ' · ' + mins : ''}</span></div>
        <div class="mp-score"><b class="${winner === 'blue' ? 'w' : ''}">${bK}</b><i>:</i><b class="${winner === 'red' ? 'w' : ''}">${rK}</b></div>
      </div>
      ${teamBlock(blue, '100', norm, myPuuid)}
      ${red.length ? teamBlock(red, '200', norm, myPuuid) : ''}
      <div class="mp-foot">Poro · 战绩长图 · 数据来源本机对局记录</div>
    </div>`;
  }

  function measure(html) {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-9999px;top:0;width:' + CARD_W + 'px;visibility:hidden;';
    host.innerHTML = html;
    document.body.appendChild(host);
    const el = host.querySelector('.mp-wrap');
    const r = el ? el.getBoundingClientRect() : null;
    const size = { width: Math.ceil((r && r.width) || CARD_W), height: Math.ceil((r && r.height) || 1400) };
    document.body.removeChild(host);
    return size;
  }

  // 生成并预览长图。强化/图片内联复用 battle-card 的缓存与通道。
  async function save(norm, opts) {
    const o = opts || {};
    const bc = BC();
    // 补拉强化元数据 (中文名/图标), 有强化才拉
    try {
      const hasAug = Array.isArray(norm && norm.participants) && norm.participants.some(p => p && Array.isArray(p.augmentIds) && p.augmentIds.length);
      if (hasAug && typeof loadHexAugments === 'function') {
        const meta = (typeof hexAugMeta !== 'undefined' && hexAugMeta) || {};
        const unknown = norm.participants.some(p => (p && Array.isArray(p.augmentIds) ? p.augmentIds : []).some(id => !meta[id]));
        if (!Object.keys(meta).length || unknown) await loadHexAugments(true);
      }
    } catch (e) {}
    // 预热所有图片到内联缓存: 离屏窗口等待预算有限, 外链来不及下载
    try {
      if (bc && typeof bc.warmSrc === 'function') {
        const jobs = [];
        // 按长图上的实际显示尺寸 2 倍重编码 (头像 44px / 装备技能 20px / 符文 22px / 强化 13px)
        const push = (u, opt) => { if (u) jobs.push(bc.warmSrc(u, opt)); };
        for (const p of (norm.participants || [])) {
          push(champUrl(p.championId), { maxW: 88, mime: 'image/png' });
          for (const id of (p.items || [])) push(itemUrl(id), { maxW: 44, mime: 'image/png' });
          for (const id of (p.spells || [])) push(spellUrl(id), { maxW: 44, mime: 'image/png' });
          for (const id of (Array.isArray(p.perkIds) ? p.perkIds : [])) push(runeUrl(id), { maxW: 48, mime: 'image/png' });
          for (const id of (Array.isArray(p.augmentIds) ? p.augmentIds : [])) { const m = augMeta(id); if (m && m.icon) push(m.icon, { maxW: 32, mime: 'image/png' }); }
        }
        await Promise.all(jobs);
      }
    } catch (e) {}
    const html = build(norm, o);
    if (!html) { if (typeof showToast === 'function') showToast('这局没有可用的玩家数据', 'negative'); return; }
    const size = measure(html);
    const renderOpts = { title: '战绩长图预览', saveTitle: '保存战绩长图', prefix: 'Poro战绩长图', theme: 'dark',
      style: document.body.classList.contains('akari-mode') ? 'akari' : 'standard' };
    if (typeof showToast === 'function') showToast('正在生成战绩长图…', 'info');
    const r = await lolAPI.renderShareCard(html, size.width, size.height, renderOpts)
      .catch(e => ({ __error: (e && e.message) || String(e) }));
    if (r && r.ok && r.dataUrl) { if (bc && typeof bc.preview === 'function') bc.preview(r.dataUrl, renderOpts); return; }
    if (typeof showToast === 'function') showToast('生成长图失败: ' + ((r && r.__error) || '未知错误'), 'negative');
  }

  return { build, measure, save, CARD_W };
});
