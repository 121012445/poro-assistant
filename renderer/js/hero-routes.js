'use strict';
(()=>{
  const modes={ranked:'召唤师峡谷',aram:'极地大乱斗',aram_mayhem:'海克斯大乱斗',urf:'无限火力'};
  const styles={auto:'跟随推荐',aggressive:'进攻',balanced:'均衡',defensive:'防守'};
  const hints={aggressive:'侧重持续输出',balanced:'平衡输出和生存',defensive:'优先生存能力'};
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const snap=()=>window.poroSession?.snapshot?.()||{};
  function account(){
    const s=snap(),me=s.accountPuuid||window._myPuuid,region=String(s.platformId||(typeof cachedPlatformId==='string'?cachedPlatformId:'')||'').toUpperCase();
    return me&&region&&(!window._myPuuid||me===window._myPuuid)?region+':'+me:'';
  }
  function mode(){
    const mc=window._poroLiveModeContext||{};
    const code=typeof opggModeForQueue==='function'?opggModeForQueue(mc.queueId,mc.gameMode):null;
    return modes[code]?code:mc.mapId===11&&String(mc.gameMode).toUpperCase()==='CLASSIC'?'ranked':'';
  }
  const storage=(owner,id,m)=>owner&&+id&&modes[m]?'poro.routes.v1:'+owner+':'+m+':'+Number(id):'';
  function preference(id,m=mode()){
    const k=storage(account(),id,m);
    if(!k)return 'auto';
    try{const v=localStorage.getItem(k);return Object.hasOwn(styles,v)?v:'auto'}catch{return 'auto'}
  }
  // Local slots encode play style. The remote slots are popularity ranks,
  // so a saved defensive choice must never mean "third most popular".
  function local(self,allies,enemies,m){
    if(!self||typeof liveBuildPlans!=='function')return null;
    const result=liveBuildPlans(self,allies,enemies);
    if(!result)return null;
    const map=m==='aram'||m==='aram_mayhem'?12:m==='ranked'?11:0;
    const builds={};
    for(const [label,source] of Object.entries(result.builds)){
      const items=source.items.filter(it=>{
        const meta=typeof allItems!=='undefined'&&allItems?.[it.id];
        return !!meta?.name&&meta.inStore!==false&&meta.gold?.purchasable!==false&&(!map||meta.maps?.[map]!==false);
      });
      if(items.length)builds[label]={...source,items,totalCost:items.reduce((v,t)=>v+(+t.cost||0),0)};
    }
    if(!Object.keys(builds).length)return null;
    return {...result,builds};
  }
  function preferred(self,allies,enemies){
    const m=mode(),strategy=preference(self?.championId,m);
    if(strategy==='auto')return null;
    const result=local(self,allies,enemies,m);
    if(!result?.builds[strategy]?.items.length)return null;
    return {...result,activeKey:strategy,labels:{...styles,[strategy]:styles[strategy]+' · 我的玩法'},custom:true};
  }
  const pane=document.createElement('dialog');
  pane.className='pf-dialog';pane.id='pf-routes';pane.setAttribute('aria-labelledby','pf-hero-title');
  document.body.append(pane);
  const $=s=>pane.querySelector(s);
  let owner='',id=0,m='',choice='',all=[],previousId=0;
  function fillHeroes(needle=''){
    const q=needle.trim().toLowerCase();
    const list=all.filter(c=>[c.name,c.title,c.id].join(' ').toLowerCase().includes(q));
    if(!list.some(c=>+c.key===id))id=+list[0]?.key||0;
    $('#pf-hero').innerHTML=list.map(c=>`<option value="${Number(c.key)}">${esc(c.name)} · ${esc(c.title)}</option>`).join('');
    $('#pf-hero').value=String(id);
    if(!list.length)$('#pf-hero').innerHTML='<option value="">无匹配英雄</option>';
    reset();
  }
  function reset(){
    choice=preference(id,m);paint();
  }
  function paint(){
    const champ=all.find(c=>+c.key===id),live=window._poroLiveCtx;
    const self=live?.data?.find(p=>p.puuid&&p.puuid===live.selfPuuid);
    const known=window._gameflowPhase==='InProgress'&&mode()===m&&Number(self?.championId)===id;
    const plans=id?local({championId:id},known?live.data.filter(p=>p.team===self.team):[],known?live.data.filter(p=>p.team!==self.team):[],m):null;
    const bullets=['aggressive','balanced','defensive'];
    const labels=['support','tank'].includes(plans?.role)?{aggressive:'偏护甲',balanced:'混合抗性',defensive:'偏魔抗'}:hints;
    $('#pf-choice').innerHTML=['auto',...bullets].map(k=>{
      const items=plans?.builds[k]?.items||[],on=choice===k;
      const images=items.map(it=>`<img alt="${esc(it.name)}" title="${esc(it.name)}" src="https://ddragon.leagueoflegends.com/cdn/${encodeURIComponent(typeof version==='string'?version:'')}/img/item/${Number(it.id)}.png">`).join('');
      return `<button type="button" data-strategy="${k}" aria-pressed="${on}" ${(!id||k!=='auto'&&!items.length)?'disabled':''}>
       <strong>${on?'✓ ':''}${styles[k]}</strong><small>${k==='auto'?'沿用现有推荐逻辑，优先参考可用的对局统计':labels[k]}</small>
       ${k==='auto'?'':`<div class="pf-gear">${images}</div><small>${items.length?items.map(it=>esc(it.name)).join(' → '):'当前没有可用的装备数据'}</small>`}
      </button>`;
    }).join('');
    const allowed=owner&&account()===owner&&id&&(choice==='auto'||plans?.builds[choice]);
    $('#pf-route-save').disabled=!allowed;
    $('.pf-status').textContent=!owner?'请先登录，识别账号和大区后可保存。':!champ?'请选择英雄。':
      champ.name+' · '+modes[m]+' · '+(known?'按本局阵容推算':'本地试搭')+' · '+(choice===preference(id,m)?'当前设置':'尚未保存');
  }
  function open(requested){
    if(pane.open)return;
    all=typeof allChampions!=='undefined'?Object.values(allChampions||{}).filter(c=>Number(c.key)>0).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN')):[];
    if(!all.length)return window.showToast?.('英雄资料尚未就绪，请稍后再试。','negative');
    owner=account();id=Number(requested)||snap().championId||previousId||Number(all[0].key);
    m=mode()||'aram_mayhem';
    pane.innerHTML=`<header><div><h2 id="pf-hero-title">我的玩法</h2><small>只影响本机的出装建议，不购买装备，不改动游戏设置。</small></div><button data-pf-close>关闭</button></header>
     <div class="pf-choose"><div class="pf-selects">
       <input type="search" aria-label="筛选英雄" id="pf-hero-search" placeholder="搜索名字或称号">
       <select id="pf-hero" aria-label="选择英雄"></select>
       <select id="pf-mode" aria-label="选择游戏模式">${Object.entries(modes).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select>
     </div><div id="pf-choice"></div>
     <small>选定玩法后，主窗口和战报浮窗会优先显示对应的本地路线。实际顺序会根据本局阵容和已购装备调整。选择「跟随推荐」可清除当前偏好。</small></div>
     <footer><span role="status" class="pf-status"></span><button class="pf-primary" id="pf-route-save">保存玩法</button></footer>`;
    $('#pf-mode').value=m;fillHeroes();pane.showModal();
  }
  pane.addEventListener('error',e=>{if(e.target.tagName==='IMG')e.target.hidden=true},true);
  pane.oninput=e=>{if(e.target.id==='pf-hero-search')fillHeroes(e.target.value)};
  pane.onchange=e=>{
    if(e.target.id==='pf-hero'){id=+e.target.value;reset()}
    if(e.target.id==='pf-mode'){m=e.target.value;reset()}
  };
  pane.onclick=e=>{
    const b=e.target.closest('button');if(!b||b.disabled)return;
    if(b.hasAttribute('data-pf-close'))return pane.close();
    if(b.dataset.strategy){
      choice=b.dataset.strategy;paint();$('#pf-choice [aria-pressed=true]')?.focus({preventScroll:true});return;
    }
    if(b.id!=='pf-route-save')return;
    const k=storage(owner,id,m);
    if(!k||owner!==account()||!Object.hasOwn(styles,choice)){pane.close();window.showToast?.('当前账号已变化，请重新打开。','negative');return}
    try{
      if(choice==='auto')localStorage.removeItem(k);else localStorage.setItem(k,choice);
    }catch{$('.pf-status').textContent='保存失败，请检查本机存储空间。';return}
    previousId=id;$('.pf-status').textContent='已保存 · '+modes[m]+' · '+styles[choice];
    if(mode()===m)refresh();
  };
  window.addEventListener('keydown',e=>{if(pane.open&&e.key==='Escape'){e.stopImmediatePropagation();e.preventDefault();pane.close()}},true);
  document.addEventListener('click',e=>{const b=e.target.closest('[data-pf-routes]');if(b)open(b.dataset.pfRoutes)});

  // A transient, numeric roster revision is the only identity sent to the HUD.
  // The main window resolves it back to the current players before accepting a change.
  let roster='',generation='',scope=0,pinned='',lastData=[],groups={},lastToken=null;
  const uid=p=>p?.puuid?String(p.puuid):'';
  const stamp=()=>[account(),snap().generation].join('/');
  function refresh(){
    const ctx=window._poroLiveCtx;
    if(ctx?.data?.length&&(!lastToken||window.poroSession?.isCurrent?.(lastToken)))
      pushGameLiveBoard(ctx.data,ctx.premadeGroups||groups);
  }
  function snapshot(data,premade){
    const next=stamp();
    if(next!==generation){generation=next;pinned='';roster=''}
    const lineup=JSON.stringify(data.map(p=>[uid(p),p.team,p.championId,p.name]));
    if(roster!==lineup){roster=lineup;scope=scope%2147483646+1}
    lastData=data;groups=premade;lastToken=window.poroSession?.token?.();
    const follow=pinned?data.findIndex(p=>uid(p)===pinned)+1:0;
    const self=data.find(p=>uid(p)&&uid(p)===(window._myPuuid||snap().accountPuuid));
    const owned=Array.isArray(self?.items)?self.items.map(Number).filter(n=>n>0):[];
    let nextItem='',routeKey='';
    if(self?.championId&&window._gameflowPhase==='InProgress'){
      const m=mode(),strategy=preference(self.championId,m);
      routeKey=self.championId+'/'+m+'/'+strategy;
      const a=data.filter(p=>p.team===self.team),b=data.filter(p=>p.team!==self.team);
      const plans=local(self,a,b,m);
      const items=plans?.builds[strategy==='auto'?'balanced':strategy]?.items||[];
      const next=items.find(it=>!owned.includes(+it.id));
      if(items.length)nextItem=next?next.name+(strategy==='auto'?' · 本地估算':' · '+styles[strategy]):'本路线已集齐';
    }
    return {scope,follow,nextItem,routeKey,owned};
  }
  const available=player=>['ChampSelect','GameStart','InProgress'].includes(window._gameflowPhase)&&!!uid(player)&&
     !player.isBot&&stamp()===generation&&lastData.filter(p=>uid(p)===uid(player)).length===1;
  function drawer(player){
    const b=document.getElementById('pf-pin');if(!b)return;
    b.hidden=!available(player);
    const on=pinned===uid(player)&&available(player);
    b.textContent=on?'✓ 取消本局关注':'关注到浮窗';
    b.setAttribute('aria-pressed',String(on));
    b.onclick=()=>{
      if(!available(player)||lastToken&&!window.poroSession?.isCurrent?.(lastToken))return;
      pinned=pinned===uid(player)?'':uid(player);drawer(player);refresh();
      window.showToast?.(pinned?'本局战报会优先显示这位玩家。':'已取消关注。','positive');
    };
  }
  window.lolAPI?.onHudFollow?.(d=>{
    if(!d||d.scope!==scope||!Number.isInteger(d.slot)||d.slot<0||d.slot>lastData.length||
       window._gameflowPhase!=='InProgress'||stamp()!==generation||lastToken&&!window.poroSession?.isCurrent?.(lastToken))return;
    const p=lastData[d.slot-1];if(d.slot&&!available(p))return;
    pinned=uid(p);drawer(window._poroLiveDrawerPlayer);refresh();
  });
  window.addEventListener('poro:scope-changed',()=>{pinned='';generation='';lastData=[];if(pane.open)pane.close()});
  window.PoroRoutes={open,preferred,snapshot,drawer};
})();
