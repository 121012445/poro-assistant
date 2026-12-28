'use strict';
(() => {
  const root = document.documentElement;
  const body = document.body;
  const bar = document.getElementById('windowBar');
  const main = document.querySelector('.main-content');
  if (!bar || !main) return;

  const enabled = () => root.dataset.glacier === 'on';
  const narrow = matchMedia('(max-width:1050px)');
  const fitRail = () => body.classList.toggle('gl-narrow', narrow.matches && enabled());
  narrow.addEventListener('change', fitRail);
  fitRail();
  const icon = path => '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+path+'</svg>';
  const moon = icon('<path d="M20.7 13A9 9 0 0 1 11 3.3 9 9 0 1 0 20.7 13Z"/>');
  const sun = icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>');
  const tools = document.createElement('div');
  tools.id = 'glActions';
  tools.innerHTML =
    '<button id="glBack" type="button" title="返回上一页" aria-label="返回上一页" data-pu3-action="back" hidden>'+icon('<path d="M19 12H5m6-6-6 6 6 6"/>')+'</button>'+
    '<strong id="glPageName">对局战绩</strong>'+
    '<button id="glFind" type="button" aria-label="搜索玩家、英雄或功能" aria-keyshortcuts="Control+K">'+
    icon('<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>')+
    '<span>搜索玩家、英雄或功能</span><kbd>Ctrl K</kbd></button>'+
    '<button id="glDensity" type="button">'+icon('<path/>')+'<span></span></button>'+
    '<button id="glTheme" type="button"></button>';
  document.getElementById('navToggle').after(tools);
  const find = id => document.getElementById(id);
  const back = find('glBack'), theme = find('glTheme'), density = find('glDensity');
  find('glFind').addEventListener('click', () => window.poroOpenSearch?.());
  theme.addEventListener('click', () => window.pickThemeMode?.(body.classList.contains('dark') ? 'light' : 'dark'));
  const densityLines = {
    compact: 'M3 4.5h18M3 9.5h18M3 14.5h18M3 19.5h18',
    normal: 'M3 5h18M3 12h18M3 19h18',
    relaxed: 'M3 6h18M3 18h18'
  };
  window.poroUiDensity.bindCycle(density, (value, label) => {
    density.querySelector('path').setAttribute('d', densityLines[value]);
    density.querySelector('span').textContent = label;
  });
  function appearance() {
    const dark = body.classList.contains('dark');
    if (theme.dataset.dark !== String(dark)) {
      theme.dataset.dark = String(dark);
      theme.innerHTML = dark ? sun : moon;
      theme.title = dark ? '切换到浅色' : '切换到深色';
      theme.setAttribute('aria-label', theme.title);
    }
  }
  new MutationObserver(appearance).observe(body, {attributes:true,attributeFilter:['class']});
  appearance();

  // Remember only local page coordinates, and discard them on account or region change.
  const history = [], scroll = new Map();
  let current = '', returning = false;
  main.addEventListener('scroll', () => {
    if (current && enabled()) scroll.set(current, main.scrollTop);
  }, {passive:true});
  function reset() { history.length = 0; scroll.clear(); back.hidden = true; returning = false; }
  window.addEventListener('poro:scope-changed', reset);
  window.addEventListener('glacier-route', ({detail:{page, title}}) => {
    find('glPageName').textContent = title || 'Poro';
    if (page === current) return;
    if (enabled()) {
      if (current && !returning) {
        if (history.at(-1) === page) history.pop();
        else history.push(current);
        if (history.length > 24) history.shift();
      }
      back.hidden = !history.length;
      main.scrollTop = scroll.get(page) || 0;
    }
    current = page;
  });
  back.addEventListener('click', () => {
    const page = history.pop();
    if (!page) return;
    returning = true;
    try {
      if (page === 'friends' || page === 'blacklist') window._pmTab = page === 'friends' ? 'friends' : 'memory';
      window.switchPage(page === 'friends' ? 'blacklist' : page);
    } finally { returning = false; back.hidden = !history.length; }
  });
  window.addEventListener('poro:layout-change', e => {
    root.dataset.glacier = e.detail.enabled ? 'on' : 'off';
    fitRail();
    if (enabled() && window.akariToolsModal?.isOpen()) window.akariToolsModal.close();
    reset();
    appearance();
    window.dispatchEvent(new Event('glacier-layout'));
  });
})();
