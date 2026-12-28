
// Precise bookmarks live separately from legacy minute bookmarks. They never
// overwrite entries for another second, server or signed-in account.
(function(){
  'use strict';
  const api=window.lolAPI;
  const snap=()=>window.poroSession?.snapshot?.()||{};
  const id=s=>String(s.accountPuuid||window._myPuuid||'');
  const region=s=>String(s.platformId||(typeof cachedPlatformId==='string'?cachedPlatformId:'')||'').toUpperCase();
  const key=s=>id(s)&&region(s)?'poro.moments.v1:'+region(s)+':'+id(s):'';
  const timestamp=sec=>[Math.floor(sec/60),sec%60].map(x=>String(x).padStart(2,'0')).join(':');
  const ok=m=>m&&/^[1-9]\d{0,18}$/.test(m.gid)&&Number.isSafeInteger(m.sec)&&m.sec>=0&&m.sec<=86400;
  function read(s=snap()) {
    if(!key(s))return [];
    const list=JSON.parse(localStorage.getItem(key(s))||'[]');
    if(!Array.isArray(list))throw Error('format');
    return list.filter(ok);
  }
  function rows(gid,server){
    try{
      const s=snap();
      if(server&&region(s)!==server)return [];
      return read(s).filter(m=>m.gid===String(gid)).sort((a,b)=>a.sec-b.sec);
    }catch{return [];}
  }
  function save(s,list){
    if(!key(s)||key(snap())!==key(s))throw Error('identity');
    localStorage.setItem(key(s),JSON.stringify(list.slice(0,500)));
    queueMicrotask(updateCards);
  }
  function add(gid,server,sec,source){
    const s=snap(),m={gid:String(gid),sec,source:source==='live'?'live':'review',at:Date.now()};
    if(!ok(m)||!key(s)||server&&server!==region(s))return '请确认当前账号和大区';
    try{
      const list=read(s);
      if(list.some(v=>v.gid===m.gid&&v.sec===sec))return '已标记过 '+timestamp(sec);
      save(s,[m,...list]);
    }catch{return '本机保存失败，请检查存储空间';}
    render();return '已标记 '+timestamp(sec);
  }
  function render(){
    const host=document.getElementById('momentLibrary');
    if(!host)return;
    const s=snap();let list;
    host.replaceChildren();host.hidden=true;
    try{list=read(s);}catch{return;}
    if(!list.length)return;
    host.hidden=false;
    const h=document.createElement('summary');h.textContent='精确标记 · '+list.length+' 条';host.append(h);
    const items=document.createElement('div');items.className='moment-items';host.append(items);
    for(const m of list){
      const el=document.createElement('div'),title=document.createElement('span'),note=document.createElement('input');
      title.textContent=timestamp(m.sec)+'　'+(m.source==='live'?'局内':'复盘')+'　#'+m.gid;
      note.placeholder='补充备注';note.setAttribute('aria-label','标记备注');note.value=String(m.note||'');note.maxLength=100;
      const jump=document.createElement('button'),del=document.createElement('button');
      jump.type=del.type='button';jump.className=del.className='btn-secondary';
      jump.textContent='定位';del.textContent='删除';
      const match=v=>v.gid===m.gid&&v.sec===m.sec;
      const valid=()=>key(s)===key(snap());
      const failure=()=>window.showToast?.('账号已更改或标记未能保存，请刷新。','negative');
      note.onchange=()=>{
        try{save(s,read(s).map(v=>match(v)?{...v,note:note.value.trim()}:v));}catch{failure();}
      };
      del.onclick=()=>{
        if(!valid())return render();
        if(!window.confirm('删除 '+timestamp(m.sec)+' 的标记和备注？'))return;
        try{save(s,read(s).filter(v=>!match(v)));render();}catch{failure();}
      };
      jump.onclick=()=>{
        if(!valid())return render();
        if(!window.PoroMomentStudio?.(m.gid,region(s),m.sec))
          window.showToast?.('请在首页加载这场对局，再点「复盘 → 标记」。','negative');
      };
      el.append(title,note,jump,del);items.append(el);
    }
  }
  let recording=false;
  async function live(){
    if(recording)return;
    const s=snap();
    const current=()=>{
      const now=snap();
      return key(s)===key(now)&&now.phase==='InProgress'&&s.generation===now.generation&&
        (!s.gameId||now.gameId===s.gameId)&&(!window._myPuuid||window._myPuuid===id(s));
    };
    const tell=msg=>{
      window.showToast?.(msg,msg.startsWith('已')?'positive':'negative');
      api?.momentFeedback?.(msg)?.catch?.(()=>{});
    };
    if(!key(s)||!current())return tell('进入对局并识别账号后才能标记');
    recording=true;
    try{
      const [data,session]=await Promise.all([api.liveGameData(),api.lcuRequest('GET','/lol-gameflow/v1/session')]);
      const raw=session?.gameData?.gameId,gid=String(raw||''),now=snap(),t=data?.gameData?.gameTime;
      if(!current()||!Number.isFinite(t)||t<0||t>86400||!/^[1-9]\d{0,18}$/.test(gid)||
          (typeof raw==='number'&&!Number.isSafeInteger(raw))||(now.gameId&&now.gameId!==gid)||
          (session?.phase&&session.phase!=='InProgress')||session?.gameData?.isSpectator===true)
        return tell('未确认本局编号或时间，请稍后再试');
      tell(add(gid,region(s),Math.floor(t),'live'));
    }catch{tell('暂时无法读取本局时间');}
    finally{recording=false;}
  }
  // Only expose bookmarks from the signed-in player's own loaded games.
  let filtered=false,expanded='',listScope='';
  function index(){
    const s=snap(), byGame=new Map(), loaded=new Map();
    if(!key(s)||typeof homeGamesOwner==='undefined'||homeGamesOwner!==id(s)||
      (window._myPuuid&&window._myPuuid!==id(s))||typeof homeGamesData==='undefined'||!Array.isArray(homeGamesData))return byGame;
    for(const g of homeGamesData)if(!g.pendingSettlement&&String(g.platformId||'').toUpperCase()===region(s))loaded.set(String(g.gid),g);
    let marks;try{marks=read(s)}catch{return byGame}
    for(const m of marks){
      if(!loaded.has(m.gid))continue;
      if(!byGame.has(m.gid))byGame.set(m.gid,{game:loaded.get(m.gid),server:region(s),marks:[]});
      byGame.get(m.gid).marks.push(m);
    }
    return byGame;
  }
  const el=(tag,cls,label)=>{
    const n=document.createElement(tag);n.className=cls;n.textContent=label;
    if(tag==='button')n.type='button';
    return n;
  };
  function filterList(host,games){
    const map=index(),scope=key(snap())+'/'+(typeof homeGamesOwner==='string'?homeGamesOwner:'');
    if(scope!==listScope||!map.size){expanded='';filtered=false;listScope=scope}
    let bar=document.getElementById('pf-mark-filter');
    if(!map.size){bar?.remove();return null}
    const picked=games.filter(g=>map.has(String(g.gid))&&String(g.platformId||'').toUpperCase()===map.get(String(g.gid)).server);
    if(!bar){
      bar=el('button','pf-mark-filter','');bar.id='pf-mark-filter';
      bar.onclick=()=>{filtered=!filtered;renderHomeGameList();bar.focus({preventScroll:true})};
      const reset=document.getElementById('haFilterReset');
      if(reset)reset.before(bar);else host.before(bar);
    }
    bar.setAttribute('aria-pressed',String(filtered));
    bar.textContent=(filtered?'✓ ':'')+'标记 '+picked.length;
    bar.title=(filtered?'取消标记筛选':'仅看有标记的对局')+' · 当前筛选中已载入的本人战绩';
    return filtered?picked:null;
  }
  function play(gid,server,sec){
    const rec=index().get(String(gid));
    if(!rec||rec.server!==server||!rec.marks.some(m=>m.sec===sec)||!window.PoroMomentStudio?.(gid,server,sec,true)){
      window.showToast?.('标记已变化，请重新载入这场战绩。','negative');
    }
  }
  function decorate(){
    const host=document.getElementById('homeGamesList');if(!host)return;
    host.querySelectorAll('.pf-marks,.pf-book').forEach(n=>n.remove());
    const map=index();
    for(const card of host.querySelectorAll('.ako-card[data-gid]')){
      const gid=card.dataset.gid,rec=map.get(gid);
      if(!rec||card.dataset.platform?.toUpperCase()!==rec.server||!card.querySelector('.mt-entry'))continue;
      const button=el('button','pf-book','标记 '+rec.marks.length);
      button.setAttribute('aria-expanded',String(gid===expanded));
      button.title='查看本局标记，回看前 10 秒至后 5 秒';
      const parent=card.querySelector('.ako-info')||card.querySelector('.ako-mid');
      if(!parent)continue;
      parent.prepend(button);
      button.onclick=e=>{
        e.stopPropagation();expanded=expanded===gid?'':gid;
        decorate();card.querySelector('.pf-book')?.focus({preventScroll:true});
      };
      if(expanded!==gid)continue;
      const tray=el('div','pf-marks','');
      tray.append(el('strong','','时间线回看'),el('small','','标记前 10 秒至后 5 秒'));
      const list=el('div','pf-times','');
      for(const m of rec.marks.sort((a,b)=>a.sec-b.sec)){
        const b=el('button','pf-time','');
        b.append(el('b','',timestamp(m.sec)),el('span','',m.note||(m.source==='live'?'局内标记':'复盘标记')));
        b.title='回看 '+b.textContent;
        b.onclick=()=>play(gid,rec.server,m.sec);list.append(b);
      }
      tray.append(list);card.after(tray);
    }
  }
  function updateCards(){
    const host=document.getElementById('homeGamesList');
    if(!host||typeof homeGamesData==='undefined'||!Array.isArray(homeGamesData))return;
    if(filtered&&typeof renderHomeGameList==='function'){renderHomeGameList();return;}
    const mode=typeof homeModeFilter==='undefined'?'all':homeModeFilter;
    const games=window.PoroHomeFilters?.select(homeGamesData)||homeGamesData.filter(g=>mode==='all'||g.mode===mode);
    filterList(host,games);decorate();
  }
  function search(){
    const hits=[];
    for(const [gid,{game,marks,server}] of index())for(const m of marks){
      const p=game.participants?.find(u=>u.puuid===homeGamesOwner);
      const name=typeof champNumMap!=='undefined'&&champNumMap?.[p?.championId]?.name||'';
      hits.push({title:timestamp(m.sec)+' · '+(m.note||(m.source==='live'?'局内标记':'复盘标记')),
        cat:[name,game.mode,'#'+gid].filter(Boolean).join(' · '),alias:'标记 精确标记 复盘 回看 书签',
        group:'对局标记',action:'moment',gid,server,sec:m.sec});
    }
    return hits;
  }
  window.PoroMoments={rows,add,render,filterList,decorate,search,play};
  api?.onMomentKey?.(live);
  let owner='';
  setInterval(()=>{const k=key(snap());if(owner!==k){
    if(owner)window.dispatchEvent(new Event('poro:scope-changed'));
    owner=k;render();updateCards();
  }},1200);
})();

