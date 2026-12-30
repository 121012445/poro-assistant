'use strict';
// P0 预览：写入能力风险分级 + 新装默认只读 + 首次引导
// 只读优先：所有高风险写入能力默认不展示在工具箱，需用户显式解锁；
// 纯净只读开启时无论是否解锁都强制隐藏。不改动任何原有业务开关的语义。
(function () {
  const KEY_ONBOARDED = 'poroOnboardedV2';
  const KEY_UNLOCK = 'poroHighRiskUnlocked';

  // 按卡片标题关键字分级，新增卡片不标注时默认 L0（只读）。
  const L2_TITLES = [
    '自动 BP', '自动符文与出装', '对局结束自动点赞', '掉线自动重连', '对局结束自动化',
    '选人保底', '生涯背景设置', '头像框与勋章', '伪造排位段位', '锁定游戏设置',
    '在线状态与个性签名', '领取中心', '战利品'
  ];
  const L1_TITLES = [
    '自动接受对局', '备战区助手', '组队提示', '自定义热键', '修复 LCU 窗口', 'AI 复盘设置'
  ];
  const L2_LABEL = 'L2 高风险';
  const L1_LABEL = 'L1 客户端便利';
  const L0_LABEL = 'L0 只读';

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* 隐私模式忽略 */ }
  }
  function isComplianceOn() {
    return typeof complianceOn !== 'undefined' && !!complianceOn;
  }
  function isUnlocked() {
    return safeGet(KEY_UNLOCK) === '1';
  }
  function levelOf(title) {
    if (L2_TITLES.some(k => title.includes(k))) return 'L2';
    if (L1_TITLES.some(k => title.includes(k))) return 'L1';
    return 'L0';
  }
  function badgeHtml(level) {
    const label = level === 'L2' ? L2_LABEL : level === 'L1' ? L1_LABEL : L0_LABEL;
    return '<span class="risk-badge risk-' + level.toLowerCase() + '">' + label + '</span>';
  }

  let classified = false;
  const counts = { L0: 0, L1: 0, L2: 0 };
  function classifyCards() {
    if (classified) return;
    const page = document.getElementById('page-tools');
    if (!page) return;
    page.querySelectorAll('.tool-card').forEach(card => {
      if (card.classList.contains('legal-card')) return;
      const h = card.querySelector('h3');
      if (!h) return;
      const title = h.textContent.trim();
      const level = levelOf(title);
      counts[level]++;
      card.dataset.risk = level;
      if (!h.querySelector('.risk-badge')) h.insertAdjacentHTML('beforeend', ' ' + badgeHtml(level));
    });
    classified = true;
  }

  function applyRiskLock() {
    const page = document.getElementById('page-tools');
    if (!page) return;
    const showL2 = isUnlocked() && !isComplianceOn();
    page.querySelectorAll('.tool-card[data-risk="L2"]').forEach(card => {
      card.classList.toggle('risk-locked', !showL2);
    });
    renderGuard();
  }

  function renderGuard() {
    const box = document.getElementById('safetyGuard');
    if (!box) return;
    classifyCards();
    const ro = isComplianceOn();
    const unlocked = isUnlocked();
    const status = ro ? '纯净只读 · 已开启' : '写入已解锁 · 客户端操作可用';
    const desc = ro
      ? '主进程拦截所有非 GET 的 LCU 请求，已进入异步流程的旧任务已作废。高风险功能已隐藏。'
      : (unlocked
        ? '当前允许客户端写入。高风险功能已展开，请确认所在服务器规则与账号风险。'
        : '只读已退出，但 L2 高风险能力仍处于隐藏状态，需要单独展开确认。');
    const l2Btn = ro ? ('L2 已锁定 (' + counts.L2 + ')')
      : (unlocked ? ('收起 L2 (' + counts.L2 + ')') : ('展开 L2 (' + counts.L2 + ')'));
    box.innerHTML =
      '<div class="sg-head">' +
        '<span class="sg-dot ' + (ro ? 'is-safe' : 'is-open') + '"></span>' +
        '<div class="sg-copy"><b>' + status + '</b><small>' + desc + '</small></div>' +
        '<div class="sg-actions">' +
          '<button type="button" class="sg-btn sg-btn-primary" id="sgToggleRo">' + (ro ? '查看写入能力' : '开启纯净只读') + '</button>' +
          '<button type="button" class="sg-btn" id="sgToggleL2">' + l2Btn + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="sg-legend">' +
        '<span><i class="sg-swatch l0"></i>' + L0_LABEL + ' ' + counts.L0 + ' 项</span>' +
        '<span><i class="sg-swatch l1"></i>' + L1_LABEL + ' ' + counts.L1 + ' 项</span>' +
        '<span><i class="sg-swatch l2"></i>' + L2_LABEL + ' ' + counts.L2 + ' 项</span>' +
        '<span class="sg-note">L2 含自动操作、客户端外观与争议功能，默认隐藏</span>' +
      '</div>';
    box.querySelector('#sgToggleRo').addEventListener('click', () => {
      if (typeof toggleCompliance === 'function') toggleCompliance(!isComplianceOn());
    });
    box.querySelector('#sgToggleL2').addEventListener('click', () => {
      if (isComplianceOn()) {
        if (typeof showToast === 'function') showToast('请先退出纯净只读，再展开高风险功能', 'negative');
        return;
      }
      if (isUnlocked()) {
        safeSet(KEY_UNLOCK, '0');
        applyRiskLock();
      } else {
        const ok = window.confirm('展开 ' + counts.L2 + ' 项高风险能力？\n\n包含自动 BP/符文、自动点赞、自动重连、自动锁人、外观与段位修改等写入操作。\n可能违反游戏条款或带来账号风险，请自行确认。');
        if (!ok) return;
        safeSet(KEY_UNLOCK, '1');
        applyRiskLock();
        if (typeof toolMsg === 'function') toolMsg('已展开 L2 高风险功能；随时可在此收起或开启纯净只读。');
      }
    });
  }

  // ---------------- 首次引导 ----------------
  const STEPS = [
    {
      title: '欢迎使用 Poro',
      body: '这是一款只读优先的 LOL 对局助手：战绩、BP 建议、个人练习与复盘默认可用，不会改动游戏客户端。',
      cta: '下一步'
    },
    {
      title: '纯净只读默认开启',
      body: '所有对客户端的写入都由主进程统一拦截；高风险功能（自动 BP、自动点赞、外观/段位修改等）默认隐藏，需要时再手动展开确认。',
      cta: '选择起点'
    },
    {
      title: '选一个起点',
      body: '可以随时在「工具箱 → 场景预设」里切换，随时一键回到纯净只读。',
      cta: '开始使用'
    }
  ];
  let step = 0;
  let preset = 'readonly';
  let overlay = null;

  function closeOnboarding() {
    if (overlay) { overlay.remove(); overlay = null; }
    safeSet(KEY_ONBOARDED, '1');
  }
  function renderOnboarding() {
    if (!overlay) return;
    const s = STEPS[step];
    const choices = step === 2
      ? '<div class="ob-choices">' +
          '<button type="button" class="ob-choice' + (preset === 'readonly' ? ' active' : '') + '" data-preset="readonly"><b>纯净只读（推荐）</b><small>只看数据，不碰客户端</small></button>' +
          '<button type="button" class="ob-choice' + (preset === 'ranked' ? ' active' : '') + '" data-preset="ranked"><b>排位上分</b><small>接受对局 + BP 建议</small></button>' +
          '<button type="button" class="ob-choice' + (preset === 'aram' ? ' active' : '') + '" data-preset="aram"><b>大乱斗 / 海斗</b><small>备战区与强化资料</small></button>' +
          '<button type="button" class="ob-choice' + (preset === 'abroad' ? ' active' : '') + '" data-preset="abroad"><b>外服开黑</b><small>聊天翻译与队友观察</small></button>' +
        '</div>'
      : '';
    overlay.innerHTML =
      '<div class="ob-card" role="dialog" aria-modal="true" aria-label="首次使用引导">' +
        '<div class="ob-head"><span class="ob-step">第 ' + (step + 1) + ' / 3 步</span>' +
          '<button type="button" class="ob-skip" id="obSkip">跳过</button></div>' +
        '<h3>' + s.title + '</h3><p>' + s.body + '</p>' + choices +
        '<div class="ob-foot"><div class="ob-dots">' + STEPS.map((_, i) => '<i class="' + (i === step ? 'active' : '') + '"></i>').join('') + '</div>' +
          '<button type="button" class="sg-btn sg-btn-primary" id="obNext">' + s.cta + '</button></div>' +
      '</div>';
    overlay.querySelector('#obSkip').addEventListener('click', closeOnboarding);
    overlay.querySelector('#obNext').addEventListener('click', () => {
      if (step < STEPS.length - 1) { step++; renderOnboarding(); return; }
      if (preset === 'readonly') {
        if (typeof toggleCompliance === 'function') toggleCompliance(true);
      } else if (typeof window.PoroToolPresets?.applyPreset === 'function') {
        window.PoroToolPresets.applyPreset(preset);
      }
      closeOnboarding();
    });
    overlay.querySelectorAll('.ob-choice').forEach(btn => {
      btn.addEventListener('click', () => {
        preset = btn.dataset.preset;
        overlay.querySelectorAll('.ob-choice').forEach(b => b.classList.toggle('active', b === btn));
      });
    });
  }
  function showOnboardingIfFirstRun() {
    if (safeGet(KEY_ONBOARDED) === '1' || document.getElementById('poroOnboarding')) return;
    overlay = document.createElement('div');
    overlay.id = 'poroOnboarding';
    overlay.className = 'ob-overlay';
    document.body.appendChild(overlay);
    renderOnboarding();
  }

  window.refreshSafetyGuard = applyRiskLock;
  window.addEventListener('DOMContentLoaded', () => {
    classifyCards();
    applyRiskLock();
    document.addEventListener('change', e => {
      if (e.target.id === 'complianceToggle') applyRiskLock();
    });
    setTimeout(() => { classifyCards(); applyRiskLock(); showOnboardingIfFirstRun(); }, 350);
  });
})();
