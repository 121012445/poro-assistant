(function(){
  'use strict';
  const $=s=>document.querySelector(s);
  const teamBox=$('#teams'),detail=$('#hub-detail'),panel=$('.panel'),api=window.lolAPI;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const button=(key,label,cls='',title='')=>'<button type="button" class="'+cls+'" data-hub="'+esc(key)+'" title="'+esc(title)+'">'+label+'</button>';
  const neutral=text=>'<div class="hub-empty">'+esc(text)+'</div>';
  let players=[],keys={show:'F9',use:'F11'},version='',active=false,view='teams';
  let selected='',pinned='',same=false,build=null,loading=false,route=0,item=0,timeout;
  let compact=false,scope=0,follow=0,owned=[],nextItem='',routeKey='';
  const nextIndex=r=>r?.items?.findIndex(it=>!owned.includes(+it.id))??-1;
  function brief(){
    const small=compact&&!active;
    panel.classList.toggle('pf-brief',small);
    $('#hub-brief').hidden=!small;
    const p=player(pinned);
    $('#brief-player').textContent=p?[p.name,p.champName].filter(Boolean).join(' · '):'未关注';
    const r=build?.routes?.[route],next=r?.items?.[nextIndex(r)];
    $('#brief-item').textContent=r?(next?next.name+' · '+r.label:'本路线已集齐'):nextItem||'在出装页查看';
  }
  // Anonymous players can share a label. Use the side and row as an additional
  // disambiguator when two slots in one team have the same hero and name.
  const player=k=>players.find(p=>p.id===k);
  const self=()=>players.find(p=>p.isSelf);
  const pct=(w,n)=>n?Math.round(w*100/n)+'%':'—';
  const avatar=(key,label,kind='champion')=>'<span class="hub-avatar"><i>'+esc(String(label||'?').slice(0,1))+'</i>'+
    (key && version?'<img alt="" draggable="false" src="https://ddragon.leagueoflegends.com/cdn/'+encodeURIComponent(version)+'/img/'+kind+'/'+encodeURIComponent(key)+'.png">':'')+'</span>';
  panel.addEventListener('error',e=>{if(e.target.tagName==='IMG')e.target.hidden=true;},true);
  const layout=$('.hub-settings'),notice=$('.hub-feedback');
  let feedbackTimer,adjusting=false;
  function layoutPanel(open){
    layout.hidden=!open;
    $('#hub-layout').setAttribute('aria-expanded',String(open));
  }
  function feedback(text){
    clearTimeout(feedbackTimer);
    notice.textContent=text;notice.hidden=false;
    feedbackTimer=setTimeout(()=>notice.hidden=true,2400);
  }
  api?.hudFeedback?.(feedback);
  function apply(cfg){
    panel.style.setProperty('--pf-alpha',String((cfg.opacity||100)/100));
    compact=cfg.compact===true;
    for(const name of ['compact','full']){
      const el=layout.querySelector('[data-layout="'+name+'"]');
      el.setAttribute('aria-pressed',String((name==='compact')===compact));
      el.classList.toggle('on',(name==='compact')===compact);
    }
    brief();
    $('#hub-opacity').textContent=cfg.opacity+'%';
    $('#hub-zoom').textContent=cfg.zoom+'%';
    for(const [id,limit] of Object.entries({smaller:cfg.zoom<=75,larger:cfg.zoom>=150,dim:cfg.opacity<=45,bright:cfg.opacity>=100})){
      layout.querySelector('[data-layout="'+id+'"]').disabled=limit;
    }
  }
  apply({opacity:100,zoom:100});
  async function change(action){
    if(adjusting)return;
    adjusting=true;
    try{
      const cfg=await api.hudLayout(action);
      if(cfg)apply(cfg);else feedback('无法保存布局');
    }catch{feedback('无法调整浮窗');}finally{adjusting=false;}
  }
  function head(){
    brief();
    panel.classList.toggle('armed',active);
    $('#hub-pass').hidden=$('#hub-mark').hidden=$('#hub-layout').hidden=!active;
    if(!active)layoutPanel(false);
    $('#hub-hint').textContent=active?'拖动标题 · 12 秒后穿透':keys.show+' 显示 / 隐藏 · '+keys.use+' 交互';
    for(const b of document.querySelectorAll('#hub-tabs button')){
      b.classList.toggle('on',b.dataset.view===view);
      b.setAttribute('aria-pressed',String(b.dataset.view===view));
    }
  }
  function row(p){
    const rate=p.games?p.wins/p.games:null;
    const main=avatar(p.champKey,p.champName)+
      '<span class="hub-who"><strong>'+esc(p.name)+'</strong><small>'+esc([p.champName,p.flash].filter(Boolean).join(' · '))+'</small></span>'+
      '<span class="hub-pct '+(rate==null?'':rate>=.5?'good':'bad')+'"><b>'+pct(p.wins,p.games)+'</b><small>'+esc(p.premade || (p.games?p.games+' 场':p.isBot?'电脑':'暂无'))+'</small></span>';
    return button('p:'+players.indexOf(p),main,'hub-row '+(p.isSelf?'self ':'')+(p.id===pinned?'pinned':''),[p.name,p.champName,p.rank,p.flash,'点击查看近期战绩'].filter(Boolean).join(' · '));
  }
  function roster(){
    const team=(tid,title)=>'<div class="hub-col t'+tid+'"><strong class="team-head">'+title+'</strong>'+
      players.filter(p=>p.team===tid).map(row).join('')+'</div>';
    teamBox.innerHTML=players.length?team(100,'蓝方')+team(200,'红方'):neutral('正在等待读取本局阵容');
  }
  function playerView(){
    if(!players.length)return neutral('尚未获取阵容，进入对局后可查看玩家战绩');
    const p=player(selected)||player(pinned)||self()||players[0];
    selected=p.id;
    const strip=players.map((u,i)=>button('p:'+i,avatar(u.champKey,u.champName),'hub-icon t'+u.team+(u.id===selected?' on':''),u.name+' · '+u.champName)).join('');
    const games=(p.recent||[]).filter(r=>!same || r.same);
    const wins=games.filter(r=>r.win).length;
    const total=key=>games.reduce((v,r)=>v+r[key],0);
    const kda=games.length?((total('k')+total('a'))/Math.max(1,total('d'))).toFixed(2):'—';
    const records=games.map(r=>'<div class="hub-match">'+avatar(r.key,r.champion)+'<span>'+esc(r.champion||'英雄未知')+'<small>'+esc(r.mode)+'</small></span>'+
      '<b class="'+(r.win?'good':'bad')+'">'+(r.win?'胜':'负')+'</b><span>'+[r.k,r.d,r.a].join(' / ')+'</span><small>'+
      (r.dur?Math.floor(r.dur/60)+':'+String(r.dur%60).padStart(2,'0'):'—')+'</small><small>'+r.cs+' CS</small></div>').join('');
    return '<div class="hub-strip">'+strip+'</div><div class="hub-profile">'+avatar(p.champKey,p.champName)+'<span><b>'+esc(p.name)+'</b><small>'+
      esc([p.champName,p.rank,p.flash,p.premade].filter(Boolean).join(' · '))+'</small></span>'+
      button('pin',p.id===pinned?'取消关注':'关注本局',p.id===pinned?'on':'')+'</div>'+
      '<div class="hub-tools">'+button('all','近 10 场',same?'':'on')+button('same','本英雄',same?'on':'')+
      '<b>'+games.length+' 场 · '+pct(wins,games.length)+' 胜率 · '+kda+' KDA</b></div>'+
      '<div class="hub-records">'+(records||neutral(same?'近十场没有该英雄的记录':'暂无战绩数据'))+'</div>';
  }
  function builds(){
    if(loading)return neutral('正在读取本局出装方案…');
    if(!build?.routes?.length)return neutral('暂时没有可用的出装，请确认本局英雄已锁定')+'<div class="hub-center">'+button('refresh','重新读取')+'</div>';
    const chosen=build.routes[route]||build.routes[0];
    const current=chosen.items[item]||chosen.items[0];
    const tabs=build.routes.map((r,i)=>button('route:'+i,esc(r.label),i===route?'on':'')).join('');
    const total=chosen.items.every(it=>it.gold)?chosen.items.reduce((s,it)=>s+it.gold,0):0;
    const next=nextIndex(chosen);
    const icons=chosen.items.map((it,i)=>{
      const bought=owned.includes(+it.id);
      const hint=bought?'已购':i===next?'下一件':it.gold?it.gold+'g':'—';
      return button('item:'+i,avatar(it.id,it.name,'item')+'<small>'+hint+'</small>',
        [i===item?'on':'',bought?'is-owned':i===next?'is-next':''].filter(Boolean).join(' '),it.name+' · '+hint);
    }).join('');
    return '<div class="hub-profile">'+avatar(build.championKey,build.champion)+'<span><b>'+esc(build.champion)+' · 推荐出装</b>'+
      '<small>'+(build.real?'OP.GG 对局统计':'本地阵容推算')+'</small></span>'+button('refresh','刷新')+'</div>'+
      '<div class="hub-tools">'+tabs+'</div>'+
      '<div class="hub-route"><b>'+(next<0?'本路线已集齐':'下一件 · '+esc(chosen.items[next].name))+'</b><small>'+(total?'合计 '+total.toLocaleString()+' 金币':'点击装备查看详情')+'</small></div>'+
      '<div class="hub-items">'+icons+'</div><div class="hub-desc"><b>'+esc(current.name)+'</b><span>'+(current.gold?current.gold+' 金币':'')+'</span>'+
      '<p>'+esc(current.summary || '暂无装备说明')+'</p></div>'+
      '<p class="hub-names">'+esc(chosen.items.map(it=>it.name).join('  →  '))+'</p>';
  }
  function show(){
    head();
    panel.dataset.view=view;
    teamBox.hidden=view!=='teams';
    $('#cd').hidden=view!=='clock' && view!=='teams';
    detail.hidden=view!=='player' && view!=='build';
    if(view==='teams')roster();
    if(!detail.hidden)detail.innerHTML=view==='player'?playerView():builds();
  }
  function receive(data){
    loading=false;clearTimeout(timeout);
    if(data?.championKey && self()?.champKey && data.championKey!==self().champKey)data=null;
    build=data;item=0;
    route=Math.max(0,data?.routes?.findIndex(r=>r.active)??0);
    item=Math.max(0,nextIndex(build?.routes?.[route]));
    if(view==='build')show();else brief();
  }
  async function request(){
    if(!active || loading)return;
    loading=true;show();
    timeout=setTimeout(()=>receive(null),22000);
    try{if(!await api.requestLiveBuild())receive(null);}catch{receive(null);}
  }
  panel.addEventListener('click',e=>{
    if(!active)return;
    const b=e.target.closest('button');if(!b)return;
    if(b.id==='hub-layout')return layoutPanel(layout.hidden);
    if(b.dataset.layout)return b.dataset.layout==='done'?layoutPanel(false):change(b.dataset.layout);
    layoutPanel(false);
    if(b.id==='hub-mark'){
      feedback('正在读取对局时间…');
      api.hudMoment().then(ok=>{if(!ok)feedback('进入对局后可以标记');}).catch(()=>feedback('无法标记'));
      return;
    }
    if(b.dataset.view){
      view=b.dataset.view;
      if(view==='player' && player(pinned))selected=pinned;
      if(view==='build' && !build && !loading)return request();
      show();return;
    }
    if(!b.dataset.hub)return;
    const [a,n]=b.dataset.hub.split(':');
    if(a==='p' && players[n]){selected=players[n].id;view='player';same=false;}
    if(a==='all'||a==='same')same=a==='same';
    if(a==='pin'){
      pinned=selected===pinned?'':selected;
      if(scope&&api?.hudFollow){
        const slot=pinned?players.findIndex(p=>p.id===pinned)+1:0;
        api.hudFollow(slot,scope).then(ok=>{if(!ok)feedback('阵容已变化，暂未同步至主窗口')}).catch(()=>feedback('仅在本浮窗关注'));
      }
    }
    if(a==='refresh')return request();
    if(a==='route'){route=+n;item=Math.max(0,nextIndex(build?.routes?.[route]));}
    if(a==='item')item=+n;
    show();
  });
  api?.onGameLiveData?.(d=>{
    const old=self()?.champKey;
    const incoming=String(d?.routeKey||'');
    if(routeKey!==incoming){
      build=null;loading=false;clearTimeout(timeout);item=route=0;
    }
    routeKey=incoming;
    owned=Array.isArray(d?.owned)?d.owned:[];
    nextItem=String(d?.nextItem||'');
    version=String(d?.ddragonVersion||'').replace(/[^a-z0-9._-]/ig,'');
    if(d?.keys)keys=d.keys;
    if(d?.layout)apply(d.layout);
    $('#hub-markkey').textContent='局内标记  '+(keys.mark||'Ctrl+Shift+M');
    $('#hub-mark').title='标记当前时刻 · '+(keys.mark||'Ctrl+Shift+M');
    const counts=new Map();
    players=(d?.players||[]).map(p=>{
      const tag=JSON.stringify([p.team,p.champKey,p.name]);
      const num=(counts.get(tag)||0)+1;counts.set(tag,num);
      return {...p,id:tag+'#'+num};
    });
    if(!players.length || old!==self()?.champKey){
      build=null;loading=false;clearTimeout(timeout);view='teams';pinned=selected='';same=false;
    }
    if(!player(pinned))pinned='';
    if(d?.scope&&(scope!==d.scope||follow!==d.follow)){
      const focused=players[d.follow-1];
      pinned=focused?.id||'';
      if(focused&&view==='player')selected=pinned;
    }
    scope=d?.scope||0;follow=d?.follow||0;
    if(!player(selected))selected='';
    show();
  });
  api?.onLiveBuild?.(receive);
  window.PoroGameHub={setInteractive(on){active=!!on;head();}};
  show();
})();

