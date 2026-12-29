// Match studio is entered directly from a result card, independent of the expanded detail.
(function () {
  'use strict';
  const T=window.PoroTimeline, replay=window.PoroReplayService;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=n=>n==null?'—':Math.round(n).toLocaleString('zh-CN');
  const time=t=>[Math.floor(t/60000),Math.floor(t/1000)%60].map(x=>(''+x).padStart(2,'0')).join(':');
  const team=s=>s===100?'蓝方':s===200?'红方':'中立';
  const color=s=>s===100?'blue':s===200?'red':'muted';
  const stamp=()=>{
    const s=window.poroSession?.snapshot?.();
    return [s?.accountPuuid||window._myPuuid||'',s?.platformId||'',s?.accountVersion||0].join('/');
  };
  const btn=(action,text,cls='',extra='')=>'<button type="button" data-mt="'+esc(action)+'" class="'+cls+'" '+extra+'>'+text+'</button>';
  const tabs=(k,all,key)=>Object.entries(all).map(([id,label])=>btn(k+':'+id,esc(label),key===id?'on':'','aria-pressed="'+(key===id)+'"')).join('');
  const dialog=document.createElement('dialog');
  dialog.id='mt-studio';
  dialog.setAttribute('aria-label','对局复盘');
  document.body.appendChild(dialog);
  const q=s=>dialog.querySelector(s);
  const set=(s,txt)=>{const el=q(s);if(el && el.textContent!==txt)el.textContent=txt;};
  const put=(s,html)=>{const el=q(s);if(el)el.innerHTML=html;};
  let ctx=null,timer=0,watch=0;
  function forget(){
    dismiss();
    clearInterval(timer);clearInterval(watch);timer=watch=0;
    ctx=null;
    if(dialog.open)dialog.close();
    dialog.replaceChildren();
  }
  const valid=c=>ctx===c && dialog.open && c.account===stamp();
  dialog.addEventListener('cancel',e=>{e.preventDefault();forget();});
  dialog.addEventListener('error',e=>{if(e.target.tagName==='IMG')e.target.hidden=true;},true);
  function showReplay(c,state,message){
    if(!valid(c))return;
    c.rec=state;
    const text={watch:'播放录像',download:'下载录像',waiting:'处理中…',retry:'重试',blocked:'重新检查'};
    put('#mt-record','<span role="status">'+esc(message)+'</span>'+btn('record',text[state]||'检查中…',state==='download'||state==='watch'?'primary':'',state==='waiting'?'disabled':''));
  }
  function inspect(c){
    showReplay(c,'waiting','检查录像状态');
    replay.inspect(c.gid,c.region,(s,msg)=>showReplay(c,s,msg),()=>valid(c));
  }
  async function details(c){
    const target=c.region || await getPlatformId();
    if(!valid(c))return null;
    let raw=null;
    if(isTencentPlatform(target)){
      try{raw=await window.poroSgpDetails(target,c.gid);}catch{}
    }
    if(!valid(c))return null;
    if(!T.unwrap(raw).frames.length && target===await getPlatformId()){
      const local=await lolAPI.lcuRequest('GET','/lol-match-history/v1/game-timelines/'+c.gid);
      if(local && !local.__error)raw=local;
    }
    if(!valid(c))return null;
    if(raw?.gameId!=null && String(raw.gameId)!==c.gid)return null;
    let norm=c.game;
    if(norm.participants.length<2 || norm.participants.length<T.unwrap(raw).participants.length){
      try{
        const sgp=isTencentPlatform(target);
        const resp=sgp?await lolAPI.sgpGameSummary(target,c.gid):await lolAPI.lcuRequest('GET','/lol-match-history/v1/games/'+c.gid);
        const g=resp?.json || resp?.games?.games?.[0] || resp;
        if(g && !g.__error && String(g.gameId)===c.gid && g.participants?.length>norm.participants.length)norm=normalizeGame(g,sgp);
      }catch{}
    }
    if (c.practice) {
      // 老对局可能已经离开首页列表，必须有可信的本人参赛编号才能关联事件。
      const me=norm.participants.find(p=>p.puuid===c.owner);
      if (!me || (!me.participantId && !T.unwrap(raw).participants.some(p=>(p?.puuid||p)===c.owner)
          && norm.participants.length<10)) return null;
    }
    return T.parse(norm,raw);
  }
  const hero=p=>{
    const id=p?.player?.championId;
    return champNumMap?.[id] || (id>=60000 && typeof normalizeChampId==='function' ? champNumMap?.[normalizeChampId(id)] : undefined);
  };
  const name=p=>hero(p)?.name || p?.player?.championName || p?.player?.name || '未知';
  const avatar=p=>hero(p)?.id?'<img alt="" draggable="false" src="'+esc(champImg(hero(p).id))+'">':'';
  const badge=p=>'<i class="mt-badge '+color(p.side)+'"><span>'+esc(name(p).slice(0,1))+'</span>'+avatar(p)+'</i>';
  const signed=n=>n==null?'—':(n>0?'+':'')+fmt(n);
  const chip=(s,text)=>'<b class="'+color(s)+'">'+esc(text)+'</b>';
  function label(c,e){
    const a=c.data.byId[e.killer],b=c.data.byId[e.victim];
    if(e.kind==='kill')return (a?chip(a.side,name(a))+' 击杀 ':'')+chip(b?.side,name(b))+(a?'':' 阵亡');
    return chip(e.side,team(e.side))+(e.label.endsWith('塔')||e.label.endsWith('水晶')?' 摧毁 ':' 拿下 ')+esc(e.label);
  }
  function detailText(c,e){
    if(!e || e.kind!=='kill')return '';
    const damage={};
    for(const d of e.damage)damage[d.id]=(damage[d.id]||0)+d.value;
    const top=Object.entries(damage).sort((a,b)=>b[1]-a[1]).map(([k,v])=>name(c.data.byId[k])+' '+fmt(v));
    if(top.length)return '伤害记录 · '+top.join(' / ');
    return e.assists.length?'助攻 · '+e.assists.map(i=>name(c.data.byId[i])).join('、'):'';
  }
  function bookmarks(c){
    const exact=window.PoroMoments.rows(c.gid,c.region).map(m=>({t:m.sec*1000,
      label:m.source==='live'?'局内标记':'复盘标记',note:m.note||'点击定位到这一秒'}));
    const legacy=(window.PoroReplayMarks?.read?.()||[]).filter(m=>m&&String(m.gameId)===c.gid&&
      (!m.platformId||String(m.platformId).toUpperCase()===c.region)).map(m=>({t:Number(m.minute)*60000,label:'分钟书签',note:m.note||''}));
    return exact.concat(legacy).filter(m=>Number.isFinite(m.t)&&m.t>=0).sort((a,b)=>a.t-b.t);
  }
  const remote=document.createElement('dialog');
  remote.id='mt-remote';remote.setAttribute('aria-label','控制当前录像');
  document.body.appendChild(remote);
  let remoteId=0;
  function dismiss(){
    remoteId++;
    if(remote.open)remote.close();
    remote.replaceChildren();
  }
  remote.addEventListener('cancel',e=>{e.preventDefault();dismiss();});
  function openRemote(c,target){
    pause();
    if(!valid(c))return;
    const token=++remoteId,seconds=Math.floor(target/1000);
    const current=()=>remoteId===token&&remote.open&&valid(c);
    remote.innerHTML='<div class="remote-title"><strong>控制当前录像</strong>'+btn('dismiss','关闭')+'</div>'+
      '<p>目标对局 #'+esc(c.gid)+'　 · 　定位到 <b>'+time(target)+'</b></p>'+
      '<div id="remote-state" role="status"></div><div id="remote-actions"></div>'+
      '<details><summary>如何连接录像？</summary><p>在游戏安装目录的 Config/game.cfg 中，确认 [General] 下有 EnableReplayApi=1。保存后重新打开录像。在复盘页面点击「播放录像」，等客户端载入后再连接。</p><p>仅控制此电脑上正在播放的录像。Poro 不会自动修改游戏设置。</p></details>';
    remote.showModal();
    const status=remote.querySelector('#remote-state'),actions=remote.querySelector('#remote-actions');
    let length=null,busy=false;
    async function request(cmd){
      if(!current()||busy)return;
      if(typeof complianceOn==='undefined'||complianceOn){status.textContent='合规模式下请使用时间线模拟。';actions.replaceChildren();return;}
      busy=true;
      status.textContent=cmd==='read'?'正在检查当前录像…':'正在核对播放状态…';
      actions.replaceChildren();
      let r;
      try{r=await window.lolAPI.studioPlayback(cmd,seconds,length);}catch{}
      busy=false;
      if(!current())return;
      const tips={changed:'录像已切换，请重新核对。',outside:'目标时间超过当前录像时长。',busy:'播放器正在处理上一项操作。',unverified:'未能确认播放位置，请在客户端查看。'};
      if(!r||r.error){
        status.textContent=tips[r?.error]||'未连接录像。请先在客户端播放这场录像并启用 Replay API。';
        actions.innerHTML=btn('read','重新连接');return;
      }
      length=r.length;
      const sys='播放器 '+time(r.time*1000)+' / '+time(length*1000)+(r.paused?' · 已暂停':' · 播放中');
      if(c.data&&Math.abs(c.data.duration/1000-length)>90){
        status.textContent=sys+'。录像时长与本局不符，已停止操作。';actions.innerHTML=btn('read','重新连接');return;
      }
      status.textContent=sys+(cmd==='read'?'。播放器未提供对局编号，请确认打开的是这一局。':cmd==='seek'?' · 已核实定位':'');
      actions.innerHTML=btn('seek',cmd==='read'?'确认本局并定位':'定位到 '+time(target),'primary')+
        btn(r.paused?'resume':'pause',r.paused?'继续录像':'暂停录像')+btn('read','刷新');
    }
    remote.onclick=e=>{
      const a=e.target.closest('button')?.dataset.mt;
      if(a==='dismiss')return dismiss();
      if(['pause','resume','read','seek'].includes(a))request(a);
    };
    request('read');
  }


  // Spell filenames follow the champion's metadata, not the champion alias + key.
  async function fillSkills(c,grid){
    const id=hero(c.data.byId[c.pid])?.id;
    if(!id||!window.lolAPI?.getChampionDetail||typeof version==='undefined')return;
    const cache=c.spellDetails??=new Map();
    const key=version+'/'+id;
    try{
      if(!cache.has(key))cache.set(key,Promise.resolve(window.lolAPI.getChampionDetail(version,id)));
      const detail=await cache.get(key);
      if(!detail?.spells?.length){cache.delete(key);return;}
      if(!valid(c)||!grid.isConnected||key!==version+'/'+hero(c.data.byId[c.pid])?.id)return;
      for(const el of grid.querySelectorAll('[data-slot]')){
        const spell=detail.spells[+el.dataset.slot-1],file=spell?.image?.full;
        if(spell?.name){
          el.title+=' · '+spell.name;
          el.setAttribute('aria-label',el.title);
          if(el.matches(':hover,:focus'))set('#mt-hint',el.title);
        }
        if(!file||!/^[a-z0-9_.-]+\.png$/i.test(file))continue;
        const img=document.createElement('img');
        img.alt='';img.draggable=false;img.src=spellImg(file);
        el.querySelector('.mt-tile').prepend(img);
      }
    }catch{cache.delete(key);}
  }
  const buildTime=e=>(e.approximate?'≈':'')+time(e.t);
  function buildPanel(c,events){
    const skills=[],shops=[];
    events.forEach((e,order)=>{
      const token={e,order};
      if(e.slot){skills.push(token);return;}
      // Group only short shopping bursts. Every item keeps its own timestamp.
      const last=shops.at(-1);
      if(last&&e.t-last[0].e.t<=12000)last.push(token);
      else shops.push([token]);
    });
    function tile({e,order},inside,kind,title){
      const text=esc(buildTime(e)+' · '+title);
      return btn('jump:'+e.t,inside,'mt-event mt-pick '+kind,
        'data-start="'+e.t+'" data-order="'+order+'" title="'+text+'" aria-label="'+text+'"'+
        (e.slot?' data-slot="'+e.slot+'"':''));
    }
    const skillHtml=skills.map((token,i)=>{
      const key=' QWER'[token.e.slot];
      return tile(token,'<span class="mt-step">'+(i+1)+'</span><span class="mt-tile"><b>'+key+'</b></span>',
        'mt-ability','第 '+(i+1)+' 次加点 · '+key);
    }).join('');
    const shopHtml=shops.map(group=>{
      const items=group.map(token=>{
        const e=token.e,id=e.item;
        const item=id&&typeof allItems!=='undefined'&&allItems?.[id];
        const title=item?.name||(id?'装备 #'+id:'未知装备');
        const file=item?.image?.full||id+'.png';
        const src=id&&typeof version!=='undefined'&&/^[a-z0-9_.-]+\.png$/i.test(file)?
          '<img src="'+esc(CDN+'/'+version+'/img/item/'+file)+'" alt="" draggable="false">':'';
        const flag=e.label==='出售'?'<b class="mt-sale">售</b>':e.label==='撤销'?'<b class="mt-undo">撤</b>':'';
        const symbol='<span class="mt-tile"><span class="mt-short">'+esc(item?.name?.slice(0,2)||'?')+'</span>'+src+flag+'</span>';
        const caption=group.length===1?'<span class="mt-item-name">'+esc((flag?e.label+' · ':'')+title)+'</span>':'';
        return tile(token,symbol+caption,'mt-purchase',e.label+' · '+title);
      }).join('');
      return '<div class="mt-shop-row'+(group.length>3?' mt-long':'')+'"><time>'+buildTime(group[0].e)+'</time><div>'+items+'</div></div>';
    }).join('');
    const section=(title,total,cls,body)=>'<section class="mt-build-part"><div class="mt-part-title"><strong>'+title+
      '</strong><span>'+total+' 次</span></div><div class="mt-sequence '+cls+'">'+body+'</div></section>';
    const html=(skills.length?section('技能加点',skills.length,'mt-skills',skillHtml):'')+
      (shops.length?section('出装顺序',events.length-skills.length,'mt-purchases',shopHtml):'');
    put('#mt-events',html||'<div class="mt-empty">该英雄没有出装或加点记录</div>');
    if(skills.length)fillSkills(c,q('.mt-skills'));
    c.rows=Array.from(q('#mt-events').querySelectorAll('[data-order]')).sort((a,b)=>+a.dataset.order- +b.dataset.order);
    c.hot=null;
    c.buildHint=name(c.data.byId[c.pid])+' · 悬停查看详情，点击定位';
    set('#mt-hint',c.buildHint);
    syncLog(c,true);
  }
  function inspectPick(e){
    if(ctx?.filter!=='build')return;
    const pick=e.target.closest('.mt-pick');
    if(!pick)return;
    const leave=e.type==='pointerout'||e.type==='focusout';
    if(leave&&pick.contains(e.relatedTarget))return;
    set('#mt-hint',leave?ctx.buildHint:pick.title);
  }
  for(const type of ['pointerover','pointerout','focusin','focusout'])dialog.addEventListener(type,inspectPick);

  function renderLog(c){
    const d=c.data;
    const saved=bookmarks(c),deaths=d.events.filter(e=>e.kind==='kill'&&e.victim===c.pid);
    put('#mt-filters',tabs('filter',{all:'全部',fight:'团战',objective:'资源',focus:'参战',build:'出装加点',
      death:'阵亡 '+deaths.length,marks:'标记 '+saved.length,...(c.practice?{practice:'练习回看'}:{})},c.filter));
    q('#mt-events').classList.toggle('mt-build-list',c.filter==='build');
    q('.mt-stream').classList.toggle('mt-show-build',c.filter==='build');
    if(c.filter==='build'){
      set('[data-mt="prevEvent"]','上一步');
      set('[data-mt="nextEvent"]','下一步');
      return buildPanel(c,d.builds.filter(e=>e.pid===c.pid));
    }
    const press=(t,html,side,more='',end=t,approx=false)=>btn('jump:'+t,
      '<time>'+(approx?'≈':'')+time(t)+'</time><span>'+html+(more?'<small>'+esc(more)+'</small>':'')+'</span>',
      'mt-event '+color(side),'data-start="'+t+'" data-end="'+end+'"');
    let rows=[];
    if(c.filter==='practice'){
      rows=c.evidence.map(e=>{
        if (c.practice==='cs') return press(e.t,'补刀增长最慢的时段',0,
          time(e.t)+' – '+time(e.end)+' · 新增 '+e.delta+' 刀',e.end);
        const desc=e.after!=null ? e.after+' 秒后对方拿下'+e.objective : '查看附近事件';
        if (e.approximate) return btn('jump:'+e.t,'<time>约 '+Math.floor(e.t/60000)+' 分</time><span>本人阵亡<small>时间按采样帧估计</small></span>',
          'mt-event muted','data-start="'+e.t+'" data-end="'+e.t+'"');
        return press(e.t,'本人阵亡',0,desc);
      });
    }else if(c.filter==='marks'){
      rows=saved.map(m=>press(m.t,esc(m.label),0,m.note));
    }else if(c.filter==='death'){
      rows=deaths.map((e,i)=>press(e.t,'第 '+(i+1)+' 次 · '+label(c,e),e.side,
        [time(Math.max(0,e.t-10000))+' – '+time(Math.min(d.duration,e.t+5000)),detailText(c,e)].filter(Boolean).join(' · ')));
    }else if(c.filter==='fight'){
      rows=d.fights.map(g=>press(g.start,'团战 &nbsp;'+chip(100,g.blue)+' ∶ '+chip(200,g.red),
        g.blue>g.red?100:g.red>g.blue?200:0,time(g.start)+' – '+time(g.end)+' · '+g.actors.size+' 人参与'+(g.actors.has(c.pid)?' · 已选英雄在场':''),g.end));
    }else{
      const stream=d.events.filter(e=>c.filter==='all' ||
        c.filter==='objective' && e.kind==='objective' ||
        c.filter==='focus' && (e.killer===c.pid || e.victim===c.pid || e.assists.includes(c.pid)));
      rows=stream.map(e=>press(e.t,label(c,e),e.side,detailText(c,e),e.t,e.approximate));
    }
    const hint=c.filter==='practice'?(c.practice==='cs'?'按约 5 分钟的采样区间比较，点击定位':'点击回看阵亡前 10 秒 · 仅显示事件先后') : c.filter==='death'?name(d.byId[c.pid])+' · 回看阵亡前 10 秒至后 5 秒':c.filter==='marks'?'点击定位 · 在成长页管理备注':c.filter==='fight'?'按附近连续击杀估算，点击跳到开团前':c.filter==='focus'?'当前英雄 · '+name(d.byId[c.pid]):'点击事件定位时间和地点';
    const clips=c.filter==='marks'&&saved.length>0;
    set('[data-mt="prevEvent"]',clips?'再看一次':'上一事件');
    set('[data-mt="nextEvent"]',clips?'下一标记':'下一事件');
    set('#mt-hint',hint+'  ·  '+rows.length+' 条');
    const empty=c.filter==='practice'?(c.practice==='cs'?'本局没有足够的补刀采样':'本局没有可定位的本人阵亡记录'):c.filter==='marks'?'局内按 '+esc(typeof hkCurrentCombo==='function'?hkCurrentCombo('mark'):'Ctrl+Shift+M')+' 或点下方「标记此刻」':c.filter==='death'?'所选英雄没有阵亡记录':'没有对应记录';
    put('#mt-events',rows.join('')||'<div class="mt-empty">'+empty+'</div>');
    c.rows=Array.from(dialog.querySelectorAll('[data-start]'));
    c.hot=null;
    syncLog(c,true);
  }
  function syncLog(c,force=false){
    if(c.filter==='build'){
      const picks=c.rows;
      const next=c.hot&&+c.hot.dataset.start===c.t?c.hot:picks.findLast(el=>+el.dataset.start<=c.t);
      if(c.hot===next&&!force)return;
      c.hot=next;
      for(const el of picks){
        el.classList.toggle('current',el===next);
        el.classList.toggle('mt-later',+el.dataset.start>c.t);
      }
      for(const box of dialog.querySelectorAll('.mt-sequence')){
        if(!force&&(box.matches(':hover')||box.contains(document.activeElement)))continue;
        const recent=box.contains(next)?next:picks.findLast(el=>box.contains(el)&&+el.dataset.start<=c.t);
        if(!recent)box.scrollTop=0;
        else if(recent.offsetTop<box.scrollTop+2||recent.offsetTop+recent.offsetHeight>box.scrollTop+box.clientHeight-2){
          const row=recent.closest('.mt-shop-row')||recent;
          const target=row.offsetHeight<=box.clientHeight?row:recent;
          box.scrollTop=Math.max(0,target.offsetTop-(target===recent?2:0));
        }
      }
      return;
    }
    const next=c.filter==='marks'&&c.clipEnd!=null?c.rows.find(el=>+el.dataset.start===c.clipAt):c.rows.findLast(el=>+el.dataset.start<=c.t);
    if(c.hot===next && !force)return;
    c.hot?.classList.remove('current');
    if(next)next.classList.add('current');
    c.hot=next;
    const host=q('#mt-events');
    if(!next){host.scrollTop=0;return;}
    if(!force && (host.matches(':hover') || host.contains(document.activeElement)))return;
    host.scrollTop=Math.max(0,next.offsetTop-host.clientHeight*.33);
  }
  // Purpose-drawn schematic. Each emblem sits on the last reported position.
  function terrain(aram){
    const path=aram?'M 5 95 L 95 5':'M 6 94 L 6 17 Q 6 6 17 6 L 94 6 M6 94 L83 94 Q94 94 94 83 L94 6 M6 94 L94 6';
    const woods='<path fill="#1b4140" d="M10 65V30L27 47Z M16 11H63L47 28Z M90 36V71L73 54Z M84 89H37L53 72Z M12 72L32 52L43 57L31 74Z M89 28L68 48L57 43L69 26Z"/>'+
      '<path d="M 6 13 Q 27 26 36 37 L64 63 Q75 74 94 87" fill="none" stroke="#215163" stroke-width="6"/>'+
      '<g fill="#112e37" stroke="#51858a" stroke-width=".6"><circle cx="29" cy="36" r="5.5"/><circle cx="71" cy="64" r="5.5"/></g>';
    const bases=[['#58b3ff',6,94],['#ff808e',94,6]].map(([s,x,y])=>'<rect x="'+(x-3)+'" y="'+(y-3)+'" width="6" height="6" rx="1" stroke="'+s+'" fill="'+s+'" fill-opacity=".38"/>').join('');
    return '<svg viewBox="0 0 100 100" aria-hidden="true">'+(aram?'':woods)+
      '<path d="'+path+'" stroke="'+(aram?'#476377':'#345457')+'" stroke-width="'+(aram?21:5)+'" fill="none"/>'+
      '<path d="'+path+'" stroke="'+(aram?'#233d51':'#273f46')+'" stroke-width="'+(aram?18:3)+'" fill="none"/>'+
      '<path d="'+path+'" stroke="#779995" stroke-dasharray="1 2" stroke-width=".4" fill="none"/>'+bases+'</svg>';
  }
  function mapLayer(c,s){
    const pos=v=>{
      const len=c.aram?13000:15000;
      const axis=n=>Math.min(96,Math.max(4,100*n/len));
      return 'left:'+axis(v.x)+'%;top:'+(100-axis(v.y))+'%';
    };
    const e=s.last && c.t-s.last.t<10000 ? s.last : null;
    const key=[s.frame?.t,c.pid,e?.t,c.trail].join('/');
    if(c.mapKey===key)return;
    c.mapKey=key;
    const past=c.trail?c.data.samples.filter(f=>f.t<s.frame?.t && f.t>=s.frame.t-240000 && f.stats[c.pid]?.pos).slice(-4):[];
    const route=past.map(f=>'<i class="mt-point" title="采样 '+time(f.t)+'" style="'+pos(f.stats[c.pid].pos)+'"></i>').join('');
    const dots=c.data.people.filter(p=>s.frame?.stats[p.id]?.pos).map(p=>
      btn('player:'+p.id,badge(p),'mt-marker'+(c.pid===p.id?' chosen':''),'style="'+pos(s.frame.stats[p.id].pos)+'" title="'+esc(name(p))+' · '+time(s.frame.t)+'"')).join('');
    const pin=e?.pos?'<i class="mt-pin" style="'+pos(e.pos)+'" title="事件地点">×</i>':'';
    put('#mt-dots',route+dots+pin+(!dots && !pin?'<span class="mt-no-pos">此时没有位置记录</span>':''));
    set('#mt-sample',dots?'位置采样 '+time(s.frame.t):'位置未上报');
  }
  function renderChart(c){
    const d=c.data;
    put('#mt-metrics',tabs('metric',T.metrics,c.metric));
    const points=d.samples.map(f=>[f.t,f.sums[c.metric].diff]);
    const max=Math.max(1,...points.map(pt=>Math.abs(pt[1]||0)));
    const x=t=>1000*t/d.duration;
    let prev=null,html='';
    for(const [t,v] of points){
      if(v==null){prev=null;continue;}
      const y=34-30*v/max;
      if(prev){
        html+='<path d="M'+prev.x+' '+prev.y+' L'+x(t)+' '+y+'" fill="none" stroke="'+(v<0?'var(--red)':'var(--blue)')+'" stroke-width="2.1" vector-effect="non-scaling-stroke"/>';
      }
      prev={x:x(t),y};
    }
    const pins=d.events.filter(e=>e.kind==='objective').map(e=>'<circle cx="'+x(e.t)+'" cy="34" r="2.7" fill="var(--mt-gold)"><title>'+time(e.t)+' '+esc(e.label)+'</title></circle>').join('');
    const savedPins=bookmarks(c).filter(m=>m.t<=d.duration).map(m=>'<path fill="var(--prx-a)" d="M'+x(m.t)+' 10 l-5 -9 h10 Z"><title>'+time(m.t)+' '+esc(m.label)+'</title></path>').join('');
    put('#mt-plot','<svg viewBox="0 0 1000 68" preserveAspectRatio="none"><path d="M0 34H1000" stroke="var(--prx-line)"/>'+html+pins+savedPins+'</svg><i></i>'+(!html?'<span>缺少完整的双方'+T.metrics[c.metric]+'数据</span>':''));
    set('#mt-scale','蓝 − 红 · '+T.metrics[c.metric]+'差');
  }
  function renderPeople(c){
    const side=tid=>'<section><div class="mt-team"><strong class="'+color(tid)+'">'+team(tid)+'</strong><span>K / D / A</span><span>'+T.metrics[c.metric]+'</span></div>'+
      c.data.people.filter(p=>p.side===tid).map(p=>btn('player:'+p.id,badge(p)+'<span class="mt-hero">'+esc(name(p))+'</span><span id="mt-k'+p.id+'"></span><b id="mt-v'+p.id+'"></b>',
        'mt-person '+(c.pid===p.id?'selected':''),'aria-pressed="'+(c.pid===p.id)+'" title="'+esc(p.player.name)+'"')).join('')+'</section>';
    put('#mt-roster',side(100)+side(200));
  }
  function paint(c){
    const s=T.at(c.data,c.t), f=s.frame, value=f?.sums[c.metric];
    const focus=c.data.byId[c.pid], p=f?.stats[c.pid];
    set('#mt-clock',time(c.t));
    q('#mt-range').value=String(c.t);
    q('#mt-range').setAttribute('aria-valuetext',time(c.t));
    q('#mt-plot i').style.left=(100*c.t/c.data.duration)+'%';
    set('#mt-score',c.data.hasKills?'击杀 '+s.kills[100]+' ∶ '+s.kills[200]:'无击杀记录');
    set('#mt-blue',fmt(value?.blue));
    set('#mt-red',fmt(value?.red));
    set('#mt-diff',value?.diff==null?'—':!value.diff?'持平':team(value.diff>0?100:200)+'领先 '+fmt(Math.abs(value.diff)));
    q('#mt-diff').className=value?.diff?color(value.diff>0?100:200):'muted';
    set('#mt-selected',name(focus)+'  ·  '+(p?.level?'Lv.'+p.level:'—')+'  ·  '+fmt(p?.gold)+' 金币  ·  '+fmt(p?.cs)+' CS');
    const last=s.last;
    const lastTag=last?time(last.t)+'  '+label(c,last):'尚无关键事件';
    if(c.lastLabel!==lastTag){put('#mt-latest',lastTag);c.lastLabel=lastTag;}
    for(const u of c.data.people){
      set('#mt-k'+u.id,c.data.hasKills?s.kda[u.id].join(' / '):'—');
      set('#mt-v'+u.id,fmt(f?.stats[u.id]?.[c.metric]));
    }
    mapLayer(c,s);syncLog(c);
  }
  function pause(){
    clearInterval(timer);timer=0;
    set('[data-mt="play"]','播放');
  }
  function seek(c,t,stop=true){
    if(stop){pause();c.clipEnd=null;c.clipAt=null;}
    c.t=Math.min(c.data.duration,Math.max(0,Math.round(t)));
    paint(c);
  }
  function playMoment(c,at){
    if(!valid(c)||!Number.isFinite(at)||at<0||at>c.data.duration){
      set('#mt-hint','标记超出了本局时间线，仍可核对录像。');return;
    }
    const from=Math.max(0,at-10000),until=Math.min(c.data.duration,at+5000);
    if(until<=from)return;
    seek(c,from);c.clipEnd=until;c.clipAt=at;c.lastMark=at;
    set('#mt-hint','回看 '+time(at)+'  ·  '+time(from)+' – '+time(until));
    q('#mt-speed').value='1';syncLog(c,true);play(c);
  }
  function play(c){
    if(timer)return pause();
    if(c.t>=c.data.duration)seek(c,0);
    set('[data-mt="play"]','暂停');
    let last=performance.now();
    timer=setInterval(()=>{
      if(!valid(c))return forget();
      const now=performance.now();
      const until=c.clipEnd??c.data.duration;
      seek(c,Math.min(until,c.t+(now-last)*Number(q('#mt-speed').value)),false);
      last=now;
      if(c.t>=until){pause();c.clipEnd=null;}
    },125);
  }
  function mount(c){
    const d=c.data, swing=d.swings[0];
    c.pid=(d.people.find(p=>p.player.puuid===c.owner)||d.people[0])?.id;
    c.aram=isAramReviewMode(c.game);
    c.t=swing?.end || d.events[0]?.t || d.builds[0]?.t || 0;
    if(!d.events.length && d.builds.length)c.filter='build';
    if(c.start!=null){c.filter='marks';c.t=Math.min(c.start,d.duration);}
    else if(bookmarks(c).some(m=>m.label==='局内标记'))c.filter='marks';
    if (c.practice) {
      c.filter='practice';
      c.evidence=window.PoroPracticeModel.evidence(d,c.owner,c.practice);
      const first=c.evidence[0];
      if (first) c.t=Math.max(0,first.t-(c.practice==='d'?10000:0));
    }
    const highlights=swing?btn('swing','<strong>最大经济转折</strong> '+time(swing.start)+' – '+time(swing.end)+
      ' &nbsp; '+chip(swing.delta>0?100:200,team(swing.delta>0?100:200)+'多赚 '+fmt(Math.abs(swing.delta)))+
      ' &nbsp; · &nbsp; '+swing.events.filter(e=>e.kind==='kill').length+' 次击杀事件 &nbsp; · &nbsp; '+swing.events.filter(e=>e.kind==='objective').length+' 个资源或建筑 &nbsp; ›','mt-turn'):'';
    put('#mt-body','<div class="mt-bar"><div class="mt-flex" id="mt-metrics"></div>'+
      '<div class="mt-score"><b class="blue" id="mt-blue"></b><b id="mt-diff"></b><b class="red" id="mt-red"></b></div><span id="mt-score"></span></div>'+
      '<div class="mt-grid"><div id="mt-view"><div id="mt-map">'+terrain(c.aram)+'<div id="mt-dots"></div></div>'+
        '<div class="mt-flex mt-space"><small id="mt-sample"></small>'+btn('trail','近 4 分钟采样点','on','aria-pressed="true"')+'</div>'+
        '<div id="mt-selected"></div><div id="mt-latest"></div></div>'+
        '<div id="mt-roster"></div><div class="mt-stream"><div id="mt-filters" class="mt-flex"></div><small id="mt-hint"></small><div id="mt-events"></div></div></div>'+
      '<div class="mt-summary">'+highlights+'<small>示意图仅显示采样位置，× 表示近期事件地点</small></div>'+
      '<div class="mt-chart-title"><strong id="mt-scale"></strong><small>金点为资源或建筑事件 · 点击曲线定位</small></div>'+
      '<div id="mt-plot"></div><input id="mt-range" aria-label="对局时间" min="0" max="'+d.duration+'" step="any" type="range">'+
      '<div class="mt-controls">'+btn('play','播放','primary')+btn('back','−10 秒')+btn('next','+10 秒')+
      '<strong id="mt-clock"></strong><span>/ '+time(d.duration)+'</span>'+
      '<select id="mt-speed" aria-label="播放速度">'+[1,4,8,16,32].map(n=>'<option value="'+n+'" '+(n===8?'selected':'')+'>'+n+'×</option>').join('')+'</select>'+
      '<span class="mt-spacer"></span>'+btn('prevEvent','上一事件')+btn('nextEvent','下一事件')+btn('mark','标记此刻')+btn('remote','定位录像','on')+'</div>');
    renderPeople(c);renderChart(c);renderLog(c);paint(c);
    if(c.autoplay&&c.start!=null){c.autoplay=false;playMoment(c,c.start);}
    q('#mt-range').addEventListener('input',e=>seek(c,+e.target.value));
    q('#mt-plot').addEventListener('click',e=>{
      const rect=e.currentTarget.getBoundingClientRect();
      seek(c,(e.clientX-rect.left)*d.duration/rect.width);
    });
  }
  async function load(c){
    put('#mt-body','<div class="mt-empty">正在读取时间线…</div>');
    try{
      const model=await details(c);
      if(!valid(c))return;
      if(model?.usable && model.people.length){
        c.data=model;mount(c);return;
      }
    }catch(e){console.warn('Match timeline unavailable',e?.message);}
    if(valid(c)){
      const marks=bookmarks(c).map(m=>btn('locate:'+m.t,time(m.t)+' · '+esc(m.note||m.label))).join('');
      put('#mt-body','<div class="mt-empty"><strong>这局暂时没有可用的时间线</strong><p>可在上方检查录像，或稍后重新读取对局数据。</p>'+btn('reload','重新读取')+
        (marks?'<p>用当前录像定位已保存的标记</p><div class="mt-flex mt-fallback">'+marks+'</div>':'')+'</div>');
    }
  }
  function open(card,start=null,autoplay=false,practice=null){
    const gid=String(card.dataset.gid),region=String(card.dataset.platform||'').toUpperCase();
    const game=homeGamesData.find(g=>String(g.gid)===gid && String(g.platformId||'').toUpperCase()===region) || practice?.fallback;
    if(!game || !/^[1-9]\d{0,18}$/.test(gid) || game.pendingSettlement)return showToast('这局仍在同步，请稍后重试');
    ensureChampMap();
    if(ctx)forget();
    const c=ctx={gid,region,game,start,autoplay,account:stamp(),owner:practice?.owner || homeGamesOwner || reviewOwnerPuuid(),
      practice:practice?.key,metric:practice?.key==='cs'?'cs':'gold',filter:'all',trail:true};
    dialog.innerHTML='<div class="mt-head"><div><h2>对局复盘</h2><span>时间线模拟 · '+esc(game.mode)+' · '+esc(SERVER_NAMES[region] || region)+' · #'+esc(gid)+'</span></div>'+
      '<div id="mt-record"></div>'+btn('close','×','mt-close','aria-label="关闭复盘"')+'</div><div id="mt-body"></div>';
    dialog.showModal();
    watch=setInterval(()=>{if(!valid(c))forget();},550);
    inspect(c);load(c);
  }
  window.PoroPracticeStudio=(row,key,id)=>{
    if (!id || id.scope!==growthIdentity()?.scope || !window.PoroPracticeModel.isId(row.gid) ||
        !['cs','d'].includes(key) || !homeGamesOwnerIsSelf || homeGamesOwner!==id.puuid) return;
    const fallback={gid:row.gid,platformId:id.platformId,queueId:row.q,dur:row.dur,
      mode:window.PoroPracticeModel.queues[row.q],participants:[{puuid:id.puuid,participantId:row.pid,
        teamId:row.team,championId:row.cid,cs:row.cs,d:row.d,position:row.lane}]};
    open({dataset:{gid:row.gid,platform:id.platformId}},null,false,{key,owner:id.puuid,fallback});
  };
  window.PoroMomentStudio=(gid,region,sec,autoplay=false)=>{
    const game=homeGamesData.find(g=>String(g.gid)===gid&&String(g.platformId||'').toUpperCase()===region);
    if(!game||game.pendingSettlement)return false;
    open({dataset:{gid,platform:region}},sec==null?null:sec*1000,autoplay);return true;
  };
  document.addEventListener('click',e=>{
    const entry=e.target.closest?.('#homeGamesList .mt-entry');
    if(!entry)return;
    e.preventDefault();e.stopPropagation();
    open(entry.closest('.ako-card'));
  },true);
  dialog.addEventListener('click',e=>{
    const c=ctx;
    if(!c || !valid(c))return forget();
    const el=e.target.closest('button[data-mt]');
    if(!el || el.disabled)return;
    const [a,k]=el.dataset.mt.split(':');
    if(a==='close')return forget();
    if(a==='reload')return load(c);
    if(a==='record'){
      if(c.rec==='blocked')return inspect(c);
      if(c.rec==='waiting')return;
      return replay.run(c.gid,c.region,c.rec==='watch'?'watch':'download',(s,msg)=>showReplay(c,s,msg),()=>valid(c));
    }
    if(a==='locate')return openRemote(c,+k);
    if(a==='remote')return openRemote(c,c.t??c.start??0);
    if(!c.data)return;
    if(a==='metric'){c.metric=k;renderPeople(c);renderChart(c);paint(c);}
    if(a==='filter'){if(k!==c.filter&&c.clipEnd!=null)seek(c,c.t);c.filter=k;renderLog(c);}
    if(a==='player'){
      if(c.clipEnd!=null)seek(c,c.t);
      c.pid=+k;
      if(!['focus','build','death'].includes(c.filter))c.filter='focus';
      renderPeople(c);renderLog(c);paint(c);
    }
    if(a==='trail'){c.trail=!c.trail;el.classList.toggle('on',c.trail);el.setAttribute('aria-pressed',String(c.trail));paint(c);}
    if(a==='jump'){
      if(c.filter==='build'){c.hot=el;seek(c,+k);syncLog(c,true);return;}
      if(c.filter==='marks'){c.lastMark=+k;set('#mt-hint','已定位至 '+time(+k)+' · 点「再看一次」回看前后片段');}
      if(c.filter==='practice'){
        c.pid=c.data.people.find(p=>p.player.puuid===c.owner)?.id || c.pid;
        renderPeople(c);
        if (c.practice==='d') return playMoment(c,+k);
        seek(c,+k);
        return;
      }
      if(c.filter==='death'){
        seek(c,+k-10000);
        c.clipEnd=Math.min(c.data.duration,+k+5000);
        q('#mt-speed').value='1';
        play(c);return;
      }
      seek(c,+k-(c.filter==='fight'?5000:0));
      if(c.filter==='fight')play(c);
    }
    if(a==='swing'){c.filter='all';renderLog(c);seek(c,c.data.swings[0].start);play(c);}
    if(a==='play')play(c);
    if(a==='back'||a==='next')seek(c,c.t+(a==='back'?-10000:10000));
    if((a==='prevEvent'||a==='nextEvent')&&c.filter==='build'){
      const forward=a==='nextEvent',i=c.rows.indexOf(c.hot);
      const step=forward?i+1:i>=0&&+c.hot.dataset.start<c.t?i:i-1;
      const target=c.rows[step];
      if(target){c.hot=target;seek(c,+target.dataset.start);syncLog(c,true);}
      return;
    }
    if((a==='prevEvent'||a==='nextEvent')&&c.filter==='marks'){
      const marks=bookmarks(c).filter(m=>m.t<=c.data.duration);
      if(marks.length){
        const at=c.lastMark??c.t;
        const m=a==='prevEvent'?marks.findLast(m=>m.t<=at):marks.find(m=>m.t>at);
        return playMoment(c,(m||marks[0]).t);
      }
    }
    if(a==='prevEvent')seek(c,c.data.events.findLast(x=>x.t<c.t)?.t??0);
    if(a==='nextEvent')seek(c,c.data.events.find(x=>x.t>c.t)?.t??c.data.duration);
    if(a==='mark'){
      pause();
      const result=window.PoroMoments.add(c.gid,c.region,Math.floor(c.t/1000),'review');
      if(result.startsWith('已')){
        c.filter='marks';renderLog(c);renderChart(c);paint(c);
      }
      set('#mt-hint',result);
    }
  });
  dialog.addEventListener('keydown',e=>{
    const c=ctx;
    if(!c?.data || e.target.matches('input,select'))return;
    if(e.key==='ArrowRight' || e.key==='ArrowLeft'){e.preventDefault();seek(c,c.t+(e.key==='ArrowLeft'?-10000:10000));}
  });
})();

