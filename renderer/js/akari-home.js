'use strict';
// 首页增强: 只保留「回到顶部」按钮。
// 说明: 曾尝试双栏布局(把 Poro 的宽卡片塞进 280px 左栏), 结果组件被压缩/拉伸/遮挡,
// 反复翻车。Poro 的统计卡/模式表/常用英雄/对局列表都是为单列全宽设计的, 因此放弃双栏,
// 回到原生单列渲染。这里不再改动任何首页布局, 只加一个回顶按钮(纯增量, 无副作用)。
(function () {
  function initScrollTop() {
    if (document.getElementById('akariScrollTop')) return;
    const btn = document.createElement('button');
    btn.id = 'akariScrollTop';
    btn.type = 'button';
    btn.className = 'akari-scroll-top';
    btn.title = '回到顶部';
    btn.setAttribute('aria-label', '回到顶部');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>';
    document.body.appendChild(btn);
    // 首页滚动容器是 .home-layout (见 homeScrollContainer)
    const container = () => document.querySelector('#playerPanel .home-layout');
    btn.addEventListener('click', () => {
      const c = container();
      if (c) c.scrollTo({ top: 0, behavior: 'smooth' });
    });
    setInterval(() => {
      const onHome = !!document.querySelector('#page-home.active');
      const c = container();
      const show = onHome && c && c.scrollTop > 400;
      btn.classList.toggle('is-visible', !!show);
    }, 200);
  }

  function init() {
    let tries = 0;
    const timer = setInterval(() => {
      if (document.getElementById('playerPanel')) {
        clearInterval(timer);
        initScrollTop();
      }
      if (++tries > 60) clearInterval(timer);
    }, 100);
  }
  init();
})();
