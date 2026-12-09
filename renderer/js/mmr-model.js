// 隐藏分估算 (可校准 / 可验证版)
//
// 背景: Riot 的真实 MMR 是服务端私有数据, LCU 从不暴露。市面上绝大多数"隐藏分"
// 工具只是在段位基准表上加个胜率修正 —— 那是编数, 不是估算。本模块改用两个
// **能被真实数据检验**的信号:
//
//   信号① LP 反演: Riot 的 LP 增减由 MMR 与显示段位的差驱动。MMR 高于显示段位时
//           赢一局加得多、输一局扣得少。用本机逐日 LP 采样 + 胜负场数做最小二乘,
//           解出「每胜 LP 增益 a」「每负 LP 损失 b」(b 为负)。a+b>0 即 MMR 高于显示段位。
//   信号② 同局玩家段位: 匹配系统按 MMR 平衡队伍。若最近对局里其他 9 人的段位
//           中位数明显高于自己, 说明系统把自己放进了更高段位的池子 -> MMR 高于显示。
//
// 两个信号独立算, 各自给置信度; 都有则合成。样本不足时**明确不显示数字**,
// 宁可留空也不编。所有系数集中在本文件顶部, 便于按实测回调。
//
// 本模块纯计算, 不碰 window / document / lolAPI, Node 下可直接 require 做回归测试。
(function (root, factory) {
  const api = factory();
  try { if (typeof module !== 'undefined' && module.exports) module.exports = api; } catch (e) {}
  if (typeof window !== 'undefined') window.PoroMmr = api;
  else if (root) root.PoroMmr = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
  const DIVS = ['IV', 'III', 'II', 'I'];
  const TIER_CN = { IRON: '黑铁', BRONZE: '青铜', SILVER: '白银', GOLD: '黄金', PLATINUM: '铂金', EMERALD: '翡翠', DIAMOND: '钻石', MASTER: '大师', GRANDMASTER: '宗师', CHALLENGER: '王者' };
  const APEX = TIERS.indexOf('MASTER');

  // ---- 经验系数 (集中放这里, 便于按实测回调) ----
  // 显示段位绝对 LP -> MMR 的尺度: 与旧的 MMR_BASE 对齐 (每大段 400 LP = 200 MMR)。
  const MMR_PER_ABS_LP = 0.5;
  const MMR_FLOOR = 1500;
  // 净 LP 增益 -> MMR 偏移: 赢/输增益区间约 +12~25 / -9~25, 对应约 3~4 小段
  // (每小段 33 MMR), 取 10 MMR 每 1 个净 LP 点为保守标定。
  const MMR_PER_NET_LP = 10;
  const MAX_OFFSET = 400;
  // 单局 LP 增量的合理范围, 超出视为晋级赛/赛季重置/采样错位, 丢弃该区间。
  const MIN_GAIN = 5, MAX_GAIN = 45, MAX_LOSS_MAG = 45;
  // 置信阈值: LP 反演至少需要 3 个有效区间 (4 个采样点), 同局段位至少 6 个对手。
  const MIN_LP_INTERVALS = 3;
  const MIN_PEERS = 6;

  function tierIndex(t) { return TIERS.indexOf(String(t || '').toUpperCase()); }
  function divIndex(d) { const i = DIVS.indexOf(String(d || '').toUpperCase()); return i < 0 ? 0 : i; }

  /** 绝对 LP: 每段 100, 每大段 4 小段; 大师以上 LP 不封顶 */
  function absLpOf(entry) {
    if (!entry) return null;
    const t = tierIndex(entry.tier);
    if (t < 0) return null;
    const lp = Math.max(0, Math.min(9999, Number(entry.leaguePoints) || 0));
    if (t >= APEX) return t * 400 + lp;
    return t * 400 + divIndex(entry.division) * 100 + lp;
  }

  /** 绝对 LP -> MMR 尺度的基准值 (未加任何偏移) */
  function mmrFromAbs(abs) {
    if (abs == null || !Number.isFinite(+abs)) return null;
    return Math.round(MMR_FLOOR + (+abs) * MMR_PER_ABS_LP);
  }

  function labelOf(entry) {
    if (!entry) return '无段位';
    const t = tierIndex(entry.tier);
    if (t < 0) return '无段位';
    const cn = TIER_CN[TIERS[t]] || entry.tier;
    const d = t >= APEX ? '' : String(entry.division || '').toUpperCase();
    return cn + d + ' ' + (Number(entry.leaguePoints) || 0) + 'LP';
  }

  function median(arr) {
    const a = (Array.isArray(arr) ? arr : []).filter(x => Number.isFinite(+x)).map(Number).sort((x, y) => x - y);
    if (!a.length) return null;
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  /**
   * 信号①: 从逐日 LP 采样反演每胜/每负的 LP 增量。
   * samples: [{t, queue, tier, division, leaguePoints, abs, wins, losses}, ...]
   * 老采样没有 wins/losses, 这些区间会被跳过 —— 不会拿残缺数据硬算。
   */
  function fitLpGain(samples, queue) {
    const key = queue || 'RANKED_SOLO_5x5';
    const pts = (Array.isArray(samples) ? samples : [])
      .filter(x => x && (x.queue || 'RANKED_SOLO_5x5') === key && Number.isFinite(Number(x.abs)))
      .sort((a, b) => Number(a.t) - Number(b.t));
    let sw2 = 0, sl2 = 0, swl = 0, swy = 0, sly = 0, used = 0, skipped = 0;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      if (!Number.isFinite(Number(p.wins)) || !Number.isFinite(Number(p.losses)) ||
          !Number.isFinite(Number(q.wins)) || !Number.isFinite(Number(q.losses))) { skipped++; continue; }
      const dw = Number(q.wins) - Number(p.wins);
      const dl = Number(q.losses) - Number(p.losses);
      const games = dw + dl;
      const dy = Number(q.abs) - Number(p.abs);
      if (games < 2 || dw < 0 || dl < 0) { skipped++; continue; }
      // 晋级赛/赛季重置/跨大段回退会让 LP 跳变, 这类区间不进拟合。
      if (Math.abs(dy) > games * 40) { skipped++; continue; }
      sw2 += dw * dw; sl2 += dl * dl; swl += dw * dl;
      swy += dw * dy; sly += dl * dy;
      used++;
    }
    if (used < MIN_LP_INTERVALS) return { ready: false, intervals: used, skipped, reason: `LP 采样区间不足（有效 ${used}，需要 ${MIN_LP_INTERVALS}）` };
    const det = sw2 * sl2 - swl * swl;
    if (Math.abs(det) < 1e-9) return { ready: false, intervals: used, skipped, reason: '胜负场次没有变化，无法区分赢/输增益' };
    const a = (swy * sl2 - sly * swl) / det;
    const b = (sly * sw2 - swy * swl) / det;
    if (!Number.isFinite(a) || !Number.isFinite(b) ||
        a < MIN_GAIN || a > MAX_GAIN || b > -MIN_GAIN || b < -MAX_LOSS_MAG) {
      return { ready: false, intervals: used, skipped, reason: '拟合出的 LP 增量超出合理范围，已丢弃' };
    }
    return {
      ready: true, intervals: used, skipped,
      gainWin: Math.round(a * 10) / 10,
      gainLoss: Math.round(b * 10) / 10,
      net: Math.round((a + b) * 10) / 10
    };
  }

  /** 信号① -> MMR 偏移与估算值 */
  function inferFromLp(samples, displayEntry, queue) {
    const fit = fitLpGain(samples, queue);
    if (!fit.ready) return { ready: false, reason: fit.reason, intervals: fit.intervals };
    const baseAbs = absLpOf(displayEntry);
    const base = mmrFromAbs(baseAbs);
    if (base == null) return { ready: false, reason: '没有可用的显示段位' };
    // 赢多扣少 = MMR 高于显示段位。net 为正即向上偏移。
    let offset = Math.round(fit.net * MMR_PER_NET_LP);
    offset = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, offset));
    return {
      ready: true,
      basis: 'LP 反演',
      mmr: Math.max(600, base + offset),
      base,
      offset,
      gainWin: fit.gainWin,
      gainLoss: fit.gainLoss,
      net: fit.net,
      intervals: fit.intervals,
      confidence: fit.intervals >= 8 ? 'high' : fit.intervals >= 5 ? 'medium' : 'low'
    };
  }

  /**
   * 信号②: 同局其他玩家的段位中位数。
   * peerEntries: [{tier, division, leaguePoints}, ...] —— 已由调用方查好段位, 不含自己。
   */
  function inferFromPeers(peerEntries, displayEntry) {
    const peers = (Array.isArray(peerEntries) ? peerEntries : [])
      .map(absLpOf).filter(x => x != null);
    const myAbs = absLpOf(displayEntry);
    const base = mmrFromAbs(myAbs);
    const med = median(peers);
    if (base == null || med == null || peers.length < MIN_PEERS) {
      return { ready: false, reason: `同局段位样本不足（${peers.length}，需要 ${MIN_PEERS}）`, peers: peers.length };
    }
    const offset = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, Math.round((med - myAbs) * MMR_PER_ABS_LP)));
    return {
      ready: true,
      basis: '同局段位',
      mmr: Math.max(600, base + offset),
      base,
      offset,
      peers: peers.length,
      peerMedianAbs: Math.round(med),
      confidence: peers.length >= 30 ? 'high' : peers.length >= 15 ? 'medium' : 'low'
    };
  }

  const CONF_CN = { high: '较高', medium: '中等', low: '较低' };

  /** 合成两个独立信号。任一信号都可缺席; 都没有则返回 notReady。 */
  function combine(lpSignal, peerSignal, displayEntry) {
    const sig = [lpSignal, peerSignal].filter(s => s && s.ready);
    const base = mmrFromAbs(absLpOf(displayEntry));
    if (!sig.length) {
      return {
        ready: false,
        mmr: base,
        label: displayEntry ? labelOf(displayEntry) : '',
        reason: (lpSignal && lpSignal.reason) || (peerSignal && peerSignal.reason) || '没有可用信号'
      };
    }
    // 置信度加权: high=3 medium=2 low=1。同信号内部不再重复计权。
    const wOf = c => c === 'high' ? 3 : c === 'medium' ? 2 : 1;
    let sum = 0, wsum = 0;
    for (const s of sig) { const w = wOf(s.confidence); sum += s.mmr * w; wsum += w; }
    const mmr = Math.round(sum / wsum);
    const offset = base == null ? null : mmr - base;
    const best = sig.slice().sort((a, b) => wOf(b.confidence) - wOf(a.confidence))[0];
    // 两信号差 >200 说明口径分歧大, 主动降一档置信度, 不装作很准。
    const spread = sig.length === 2 ? Math.abs(sig[0].mmr - sig[1].mmr) : 0;
    let conf = best.confidence;
    if (spread > 200 && conf === 'high') conf = 'medium';
    return {
      ready: true,
      mmr,
      base,
      offset,
      label: displayEntry ? labelOf(displayEntry) : '',
      signals: sig.map(s => ({ basis: s.basis, mmr: s.mmr, offset: s.offset, confidence: s.confidence })),
      basis: sig.length === 2 ? 'LP 反演 + 同局段位' : best.basis,
      confidence: conf,
      confidenceCn: CONF_CN[conf] || conf,
      spread,
      // 对外口径: 永远声明是估算, 不冒充官方数据。
      disclaimer: 'Riot 真实 MMR 为服务端私有数据；本值为可验证估算，仅供参考。'
    };
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  /** 成长页用的详情面板。result 来自 combine() */
  function panelHtml(result) {
    if (!result || !result.ready) {
      return `<div class="mmr-empty">${esc((result && result.reason) || '数据不足，暂不估算隐藏分')}</div>
        <div class="mmr-note">隐藏分需要足够的 LP 采样或同局段位样本；样本不足时不会给数字。</div>`;
    }
    const sigRows = (result.signals || []).map(s =>
      `<div class="mmr-sig"><b>${esc(s.basis)}</b><span>估算 <strong>${s.mmr}</strong>${s.offset == null ? '' : ` <i class="${s.offset >= 0 ? 'up' : 'down'}">${s.offset >= 0 ? '+' : ''}${s.offset}</i>`}</span><em>${esc(CONF_CN[s.confidence] || s.confidence)}</em></div>`
    ).join('');
    const lpSig = (result.signals || []).find(s => s.basis === 'LP 反演');
    const evidence = lpSig ? `<div class="mmr-evidence">LP 反演依据：每胜约 <b>+${Math.abs(lpSig.gainWin == null ? 0 : lpSig.gainWin)}</b>，每负约 <b>${lpSig.gainLoss}</b>${lpSig.net > 0 ? '（赢多扣少，系统定位高于显示段位）' : lpSig.net < 0 ? '（赢少扣多，系统定位低于显示段位）' : '（增减均衡）'}</div>` : '';
    return `<div class="mmr-main">
        <div class="mmr-value">${result.mmr}</div>
        <div class="mmr-meta"><span>显示段位 ${esc(result.label)}</span><span>偏离 ${result.offset == null ? '—' : (result.offset >= 0 ? '+' : '') + result.offset}</span><span>置信度 ${esc(result.confidenceCn)}</span></div>
      </div>
      ${evidence}
      <div class="mmr-sigs">${sigRows}</div>
      <div class="mmr-note">${esc(result.disclaimer || 'Riot 真实 MMR 为私有数据；本值为估算，仅供参考。')}</div>`;
  }

  return {
    TIERS, DIVS, TIER_CN, MMR_PER_ABS_LP, MMR_PER_NET_LP,
    absLpOf, mmrFromAbs, labelOf, median,
    fitLpGain, inferFromLp, inferFromPeers, combine, panelHtml
  };
});
