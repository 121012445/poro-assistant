'use strict';
// All selections belong to this renderer session. Previews never send game commands.
(function () {
  const M=window.PoroPlayModel;
  if (!M || !document.querySelector('#page-home')) return;
  const $=(q,root=document)=>root.querySelector(q);
  const many=(q,root=document)=>Array.from(root.querySelectorAll(q));
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const btn=(action,text,cls='',extra='')=>'<button type="button" data-pp="'+esc(action)+'" class="prx-btn '+cls+'" '+extra+'>'+text+'</button>';
  const tab=(a,t,on)=>btn(a,t,on?'prx-on':'','aria-pressed="'+!!on+'"');
  const chip=(t,c='')=>'<span class="prx-chip '+c+'">'+t+'</span>';
  const sub=t=>'<span class="prx-sub">'+t+'</span>';
  const row=(html,cls='')=>'<div class="prx-row '+cls+'">'+html+'</div>';
  const box=(html,cls='')=>'<div class="prx-box '+cls+'">'+html+'</div>';
  const bar=(l,r)=>row(l+r,'prx-between');
  const opt=(k,t,x)=>'<option value="'+esc(k)+'"'+(String(k)===String(x)?' selected':'')+'>'+esc(t)+'</option>';
  const select=(a,title,options)=>'<select aria-label="'+esc(title)+'" title="'+esc(title)+'" data-pp-select="'+esc(a)+'">'+options+'</select>';
  const pic=(src,n,alt,cls='')=>'<img alt="'+esc(alt)+'" title="'+esc(alt)+'" width="'+n+'" height="'+n+'" class="prx-img '+cls+'" src="'+esc(src)+'">';
  const champ=i=>allChampions[champNumMap?.[M.cid(i)]?.id];
  const cname=i=>champ(i)?.title || champNumMap?.[M.cid(i)]?.name || (i?'英雄 #'+M.cid(i):'待选择');
  const fullName=i=>cname(i)+(champ(i)?.name && champ(i).name!==cname(i)?' · '+champ(i).name:'');
  const avatar=(i,n=38)=>champ(i)?pic(champImg(champ(i).id),n,cname(i)):'<span class="prx-empty-icon">?</span>';
  const itemName=i=>allItems[i]?.name||'装备 #'+i;
  const itemPic=(i,n=31)=>allItems[i]?pic(CDN+'/'+version+'/img/item/'+M.id(i)+'.png',n,itemName(i)):'';
  const fmt=(v,d=0)=>v==null?'—':Number(v).toLocaleString('zh-CN',{maximumFractionDigits:d,minimumFractionDigits:d});
  const sign=(v,d=0)=>v==null?'—':(v>0?'+':'')+fmt(v,d);
  const acct=()=>[window.poroSession?.snapshot?.().platformId||'',window.poroSession?.snapshot?.().accountPuuid||window._myPuuid||''].join('/');
  const stamp=()=>[acct(),window.poroSession?.snapshot?.().generation||0].join('/');
  let screen='',trigger=null;
  const dialog=document.createElement('dialog');
  dialog.id='prx-window';dialog.className='prx-surface';dialog.setAttribute('aria-labelledby','prx-head');
  document.body.appendChild(dialog);
  dialog.addEventListener('click',e=>{if(e.target===dialog)close()});
  dialog.addEventListener('cancel',e=>{e.preventDefault();close()});
  dialog.addEventListener('error',e=>{if(e.target.tagName==='IMG'){e.target.hidden=true}},true);
  function close() {
    screen='';
    if(dialog.open)dialog.close();
    dialog.replaceChildren();
    if(trigger?.isConnected)trigger.focus({preventScroll:true});
    trigger=null;
  }
  function open(type,from) {
    if(!screen)trigger=from;
    screen=type;paint();
    if(!dialog.open)dialog.showModal();
  }
  function paint() {
    if(!screen)return;
    const focused=document.activeElement;
    const edit=dialog.contains(focused)&&focused.matches('input[type=search]') ?
      [focused.id,focused.selectionStart,focused.selectionEnd] : null;
    const listTop=$('.prx-pool',dialog)?.scrollTop || 0;
    const key=focused?.dataset?.pp || focused?.dataset?.ppSelect;
    const old=$('.prx-body',dialog)?.scrollTop||0;
    const title={compare:'双局对照',draft:'换人试排',hex:'海斗试搭'}[screen];
    const body={compare:compareView,draft:draftView,hex:hexView}[screen]();
    dialog.dataset.view=screen;
    dialog.innerHTML='<div class="prx-frame">'+row('<h2 id="prx-head">'+title+'</h2>'+chip(screen==='compare'?'已加载战绩':'只读预览')+'<span class="prx-space"></span>'+btn('close','×','prx-close','aria-label="关闭" title="关闭 · Esc"'),'prx-title')+'<div class="prx-body">'+body+'</div></div>';
    $('.prx-body',dialog).scrollTop=old;
    const pool=$('.prx-pool',dialog);
    if(pool&&listTop)pool.scrollTop=listTop;
    if(edit&&dialog.open){
      const input=$('#'+edit[0],dialog);
      if(input){input.focus({preventScroll:true});input.setSelectionRange(edit[1],edit[2])}
    }
    if(dialog.open&&key)many('[data-pp],[data-pp-select]',dialog).find(o=>o.dataset.pp===key||o.dataset.ppSelect===key)?.focus({preventScroll:true});
  }

  // Compare by stable game identity, never by row index or parsed UI text.
  let comparing=false, scope='',pair=[],per=true,records=new Map(),watching=null,notice='',relaxable=false;
  const home=$('#page-home');
  const dock=document.createElement('div');
  dock.className='prx-surface';dock.id='prx-dock';dock.hidden=true;home.appendChild(dock);
  const listWatch=new MutationObserver(()=>{if(comparing)syncHome()});
  function mountHome(head) {
    const host=$('.hr-density',head);
    if(host&&!$('[data-pp="compare"]',host))host.insertAdjacentHTML('beforeend',btn('compare','对照','prx-compare','title="勾选两场战绩对照"'));
    const list=$('#homeGamesList');
    if(watching!==list){
      listWatch.disconnect();watching=list;
      if(list)listWatch.observe(list,{childList:true});
    }
    syncHome();
  }
  function syncHome(){
    const button=$('#playerPanel [data-pp="compare"]');
    const owner=typeof homeGamesOwner==='string'?homeGamesOwner:'';
    const current=acct()+'|'+owner;
    if(scope && scope!==current) {
      comparing=false;pair=[];notice='';relaxable=false;
      if(screen==='compare')close();
    }
    scope=current;
    if(button){button.classList.toggle('prx-on',comparing);button.setAttribute('aria-pressed',String(comparing));}
    const list=$('#homeGamesList');
    if(!list){dock.hidden=true;records.clear();return}
    list.classList.toggle('prx-choosing',comparing);
    if(!comparing){
      pair=[];records.clear();dock.hidden=true;relaxable=false;
      many('.prx-check',list).forEach(b=>b.remove());
      many('[data-pp-pick]',list).forEach(c=>delete c.dataset.ppPick);
      return;
    }
    const all=new Map((homeGamesData||[]).map(g=>[M.key(g.platformId,g.gid),g]));
    const cards=many('.ako-card[data-gid]',list);
    const visible=new Map();
    for(const c of cards){
      const k=M.key(c.dataset.platform,c.dataset.gid),g=all.get(k);
      const rec=M.measure(g,owner,per);
      if(rec)visible.set(k,rec);
    }
    const kept=pair.filter(k=>visible.has(k));
    if(pair.length!==kept.length){notice='已移除不在当前列表中的对局';relaxable=false}
    pair=kept;
    records=visible;
    for(const c of cards){
      const k=M.key(c.dataset.platform,c.dataset.gid),rec=visible.get(k);
      let b=$('.prx-check',c);
      if(!b){
        b=document.createElement('button');b.type='button';b.className='prx-check';b.dataset.pp='check';
        b.addEventListener('click',e=>{
          e.stopPropagation();e.preventDefault();
          const value=M.key(c.dataset.platform,c.dataset.gid);
          if(!records.has(value))return;
          pair=M.choose(pair,value);notice='';relaxable=false;syncHome();
          if(pair.length===2)open('compare',b);
        });
        const anchor=$('.ako-champwrap',c)||c;
        anchor.appendChild(b);
      }
      b.disabled=!rec;
      const letter=['A','B'][pair.indexOf(k)]||'';
      if(b.textContent!==(letter||'＋'))b.textContent=letter||'＋';b.setAttribute('aria-pressed',String(!!letter));
      b.title=!rec?'结算未完成或身份不完整':(letter?'移除 '+letter:'加入对照')+' · '+cname(rec.p.championId)+' · '+(rec.g.mode||'');
      b.setAttribute('aria-label',b.title);
      if(letter)c.dataset.ppPick=letter;else delete c.dataset.ppPick;
    }
    if(screen==='compare') {if(pair.length<2)close();else paint()}
    dock.hidden=false;
    dock.innerHTML='<b>对照 '+pair.length+'/2</b>'+sub(esc(notice||(pair.length===0?'点英雄头像旁的 ＋':pair.length===1?'再选一局':'再选将替换 B')))+
      (pair.length===1?(relaxable?relaxOptions():btn('similar','找相似局')):'')+(pair.length===2?btn('show','查看对照','prx-primary'):'')+
      (pair.length?btn('clear','清空'):'')+btn('exit','退出');
  }
  function matchPanel(rec,i) {
    const {g,p,kda}=rec,cls=i?'prx-b':'prx-a',ids=(p.items||[]).filter(id=>M.id(id));
    const time=g.dur>0?Math.floor(g.dur/60)+':'+String(g.dur%60).padStart(2,'0'):'时长未知';
    return box(row(avatar(p.championId,45)+'<div class="prx-grow">'+row(chip(i?'B':'A',cls)+'<strong>'+esc(cname(p.championId))+'</strong>'+chip(p.win?'胜利':'失败',p.win?'prx-win':'prx-loss'))+
      sub(esc(g.mode||'模式未知')+' · '+time+' · '+esc(g.time?new Date(g.time).toLocaleDateString('zh-CN'):''))+'</div><b class="prx-value">'+kda.map(x=>fmt(x)).join(' / ')+'</b>')+
      row(sub('结算装备')+ids.map(n=>itemPic(n,25)).join('')+(ids.length?'':sub('暂无记录')),'prx-wrap'),'prx-match '+cls);
  }
  function compareView(){
    const owner=homeGamesOwner;
    const [a,b]=pair.map(k=>M.measure(records.get(k)?.g,owner,per));
    if(!a||!b)return sub('战绩已更新，请重新选择。');
    const titles=[per?'分均伤害':'总伤害',per?'分均承伤':'总承伤','参团率','阵亡','伤转',per?'分均补刀':'总补刀'];
    const rows=titles.map((t,i)=>{
      const x=a.values[i],y=b.values[i],d=i===2||i===4||i===5&&per?1:0,unit=[2,4].includes(i)?'%':'';
      const max=Math.max(1,x||0,y||0),both=x!=null&&y!=null;
      const size=v=>both?100*v/max:0;
      const val=v=>fmt(v,d)+(v!=null?unit:'');
      const delta=both?Number((x-y).toFixed(d)) || 0:null;
      return '<div class="prx-diff"><b class="prx-a">'+val(x)+'</b><i><u style="width:'+size(x)+'%"></u></i><span>'+t+'</span><i><u style="width:'+size(y)+'%"></u></i><b class="prx-b">'+val(y)+'</b><span>'+ (both?sign(delta,d)+(unit?' 个百分点':''):'—')+'</span></div>';
    }).join('');
    const hint=[];
    if(a.g.queueId!==b.g.queueId||a.g.mode!==b.g.mode||a.p.championId!==b.p.championId)hint.push('英雄或模式不同，只并列展示');
    else if(a.p.position!==b.p.position)hint.push('两局位置不同或位置资料不完整');
    if(a.short||b.short)hint.push('重开、少于 5 分钟或时长异常的对局不计算分均');
    if([...a.values,...b.values].includes(null))hint.push('缺失数据或分母不足用 — 表示');
    hint.push('差值按 A 减 B 计算后取整或保留一位小数，承伤高低不代表表现好坏');
    return '<div class="prx-two">'+matchPanel(a,0)+matchPanel(b,1)+'</div>'+
      bar(row(tab('per','每分钟',per)+tab('total','总量',!per)),btn('swap','交换 A / B'))+
      box(rows,'prx-table')+sub(hint.join('。')+'。')+
      bar(btn('clear','清空选择'),row(btn('close','换一局')+btn('exit','完成对照','prx-primary')));
  }
  function findSimilar(options){
    const a=records.get(pair[0]);
    return [...records].filter(([k,r])=>k!==pair[0]&&M.similar(a,r,options))
      .sort((x,y)=>Math.abs(x[1].g.dur-a.g.dur)-Math.abs(y[1].g.dur-a.g.dur))[0];
  }
  function relaxOptions(){
    const less=(findSimilar({anyLane:true})?btn('similar:lane','不限位置'):'')+
      (findSimilar({anyDuration:true})?btn('similar:time','不限时长'):'');
    return less || btn('similar:both','仅限同英雄同模式');
  }
  function similar(relax){
    if(pair.length!==1)return;
    const hit=findSimilar({anyLane:['lane','both'].includes(relax),anyDuration:['time','both'].includes(relax)});
    if(!hit){
      const ref=records.get(pair[0]);
      relaxable=!!findSimilar({anyLane:true,anyDuration:true});
      notice=ref?.short?'重开或时长不足，无法匹配':relaxable?
        '未找到相近对局，可放宽条件':'列表内没有其他同英雄同模式的有效对局';
      syncHome();return
    }
    pair.push(hit[0]);notice='';relaxable=false;syncHome();open('compare',$('[data-pp="show"]',dock));
  }

  // Draft previews use only the caller's cell and public champion IDs.
  let live=null, draftKey='', candidate=0, selectedSlot=0, draftMsg='', manual=[0,0,0,0,0], query='';
  const phase=()=>window._gameflowPhase||'';
  const playing=()=>['GameStart','InProgress','Reconnect'].includes(phase());
  function updateDraft(session,available,pickable,isAram) {
    const incoming=phase()==='ChampSelect' ? M.draft(session,available,pickable,isAram) : null;
    const token=stamp();
    const signature=JSON.stringify([token,incoming]);
    if(signature===draftKey)return;
    draftKey=signature;
    if(live?.token!==token || !incoming || live?.team[live.index]!==incoming.team[incoming.index]){
      candidate=0;draftMsg='';query='';
    }else if(candidate && !incoming.pool.includes(candidate)){
      candidate=0;draftMsg='刚才的候选已不可用，已恢复当前阵容。';
    }
    live=incoming?{...incoming,token}:null;
    if(screen==='draft')paint();
  }
  const heroes=()=>Object.values(allChampions||{}).filter(c=>M.cid(c.key)).sort((a,b)=>String(a.title||a.name).localeCompare(b.title||b.name,'zh-CN'));
  function draftState(){
    if(phase()==='ChampSelect')return live?.token===stamp()?live:null;
    return {team:manual,index:selectedSlot,pool:heroes().map(v=>M.cid(v.key)).filter(h=>!manual.includes(h)),sandbox:true};
  }
  function candidateList(d) {
    const list=d.pool.filter(h=>!query||[fullName(h),champ(h)?.id,h].join(' ').toLowerCase().includes(query.toLowerCase()));
    if(!list.length)return sub(query?'没有匹配的候选。':d.aram?'当前备战席暂无可试排英雄。':'等待客户端提供可选英雄。');
    return list.map(h=>btn('try:'+h,avatar(h,27)+esc(cname(h)),candidate===h?'prx-on':'','title="'+esc(fullName(h))+'"')).join('');
  }
  function draftView(){
    ensureChampMap();
    const d=draftState();
    if(!d)return sub('正在等待本次选人的我方阵容与自己的位置。收到数据后会自动更新。');
    const {team,index,sandbox}=d;
    if(!sandbox && !d.pool.includes(candidate))candidate=0;
    const result=M.formation(team,index,candidate,h=>champ(h)?.tags);
    const slots=result.preview.map((h,i)=>{
      const chosen=i===index;
      const title=chosen?(candidate?'试排中':sandbox?'当前编辑':'我的位置'):'位置 '+(i+1);
      const content=avatar(h,36)+'<div><b>'+esc(cname(h))+'</b>'+sub(title)+'</div>';
      return sandbox?btn('slot:'+i,content,'prx-slot '+(chosen?'prx-on':'')):'<div class="prx-slot '+(chosen?'prx-on':'')+'">'+content+'</div>';
    }).join('');
    const changes=result.lines.filter(([t,x,y])=>x!==y&&t!=='前排类');
    const change=changes.map(([t,x,y])=>t+' '+sign(y-x)).join(' · ');
    const info=!candidate?'选择下方候选，预览替换后的阵容。':!team[index]?'填入空位后　'+change:
      !champ(team[index])?.tags?.length||!champ(candidate)?.tags?.length?'职业资料不足，暂不判断差异。':change||'替换前后职业构成相同。';
    const summary=result.lines.map(([t,x,y])=>'<div class="prx-role">'+sub(t)+'<b>'+x+' → '+y+'</b>'+chip(x===y?'持平':sign(y-x),y>x?'prx-win':x>y?'prx-gold':'prx-muted')+'</div>').join('');
    const picker=(sandbox?'手动候选':d.aram?'备战席及备选':'可选英雄')+' · '+d.pool.length;
    return bar(sub(sandbox?'局外手动试排 · 点任意位置，再选择要放入的英雄。':'实时选人 · 只预览自己的位置，队友变化时重新计算。'),
      sandbox?row(btn('example','示例阵容')+btn('empty','清空')):chip('跟随我方阵容','prx-win'))+
      '<div class="prx-slots">'+slots+'</div>'+
      box(bar(row(avatar(team[index],30)+esc(cname(team[index]))+(candidate?' → '+avatar(candidate,30)+'<b>'+esc(cname(candidate))+'</b>':'')),
        row(btn('restore','还原预览','',candidate?'':'disabled')+(sandbox?btn('commit','放入手动阵容','prx-primary',candidate?'':'disabled'):'')))+
        '<div class="prx-roles">'+summary+'</div><b class="prx-a">'+esc(draftMsg||info)+'</b>'+
        sub('前排类按坦克和战士去重。职业可重叠，只统计已知英雄，不预测胜率。'+(result.incomplete?'空位或资料缺失未计入。':'')))+
      bar('<strong>'+picker+'</strong>','<input type="search" id="prx-search" aria-label="搜索候选" placeholder="英雄名 / 称号 / 英文" value="'+esc(query)+'">')+
      '<div class="prx-pool">'+candidateList(d)+'</div>'+
      sub('此处不会帮你选人、换人、配置符文或修改心愿列表。');
  }
  function phaseChanged(){
    const legacy=$('.prx-legacy');
    if(legacy)legacy.hidden=playing();
    if(phase()!=='ChampSelect'||live?.token!==stamp()){
      live=null;draftKey='';candidate=0;draftMsg='';query='';
    }
    if(screen==='draft'){
      if(playing()||phase()==='EndOfGame')close();
      else paint();
    }
    if(offer && (phase()!=='InProgress'||offer.token!==stamp()))setOffer(null);
    if(comparing&&scope!==acct()+'|'+homeGamesOwner)syncHome();
  }

  // Compare three candidate slots in their original order. Historical picks are
  // intentionally re-evaluated against the current local catalogue, never replayed.
  let offer=null, lab=null;
  function setOffer(info) {
    const next=info?{...info,champ:M.cid(info.champ),token:stamp()}:null;
    if(JSON.stringify(next)===JSON.stringify(offer))return;
    offer=next;
    if(screen!=='hex')return;
    if(lab.source==='live'){if(!currentOffer()){close();return}loadSlots('live');paint()}
    else paint();
  }
  function currentOffer(){
    return offer?.token===stamp()&&offer.champ===M.cid(hexBrowseChampion())&&phase()==='InProgress'?offer:null;
  }
  const sourceKey=()=>[acct(),M.cid(hexBrowseChampion()),hexDataScope,hexBrowseStage].join('|');
  function published(){
    const d=hexWinStats?.data;
    return d && +hexWinStats.championId===lab.champ && hexWinStats.scope===hexDataScope &&
      (!d.championId||+d.championId===lab.champ) && (!d.scope||d.scope===hexDataScope) ? d : null;
  }
  function newLab(){
    const hero=M.cid(hexBrowseChampion());
    const history=readAugmentJournal().filter(e=>e && M.cid(e.championId)===hero && Array.isArray(e.choices) && e.choices.length===3).slice(0,15);
    lab={champ:hero,key:sourceKey(),history,defend:false,from:0,to:1,source:'manual',rows:[],override:{},gear:[],prior:[],filter:''};
    loadSlots(currentOffer()?'live':'manual');
  }
  function loadSlots(source,reset=false){
    if(lab.source==='manual'&&source!=='manual'&&lab.slots){
      const {slots,override,from,to,defend,touched}=lab;
      lab.savedManual={slots,override,from,to,defend,touched};
    }
    lab.source=source;lab.editor=null;lab.override={};lab.from=0;lab.to=1;lab.filter='';
    const sourceRows=source==='live'?currentOffer():source==='manual'?null:lab.history[Number(source)];
    lab.stage=String(sourceRows?.stage||hexBrowseStage||'all');
    lab.prior=(sourceRows?.selectedBefore||[]).map(M.id).filter(Boolean);
    lab.gear=(sourceRows?.gear||[]).map(M.id).filter(Boolean);
    lab.rows=hexAugList(lab.champ,lab.stage).filter(r=>r.name&&!r.name.startsWith('未知 #'));
    const names=sourceRows?.choices;
    if(names)lab.slots=[0,1,2].map(i=>names.find(q=>q?.slot===i)?.name||'未识别');
    else if(!reset&&lab.savedManual){
      Object.assign(lab,lab.savedManual);
      delete lab.savedManual;
    }
    else {
      const f=($('#hexSearch')?.value||'').trim().toLowerCase();
      const pool=lab.rows.filter(r=>M.sample(r,published(),lab.stage).n>0);
      const sorted=pool.slice().sort((a,b)=>b.publicGames-a.publicGames);
      // Start with two different routes where the current patch supports them.
      const title=r=>M.route({champ:lab.champ,row:r,data:published(),items:allItems,version}).title;
      if(sorted.length>2){
        const first=title(sorted[0]);
        const alt=sorted.slice(1,15).find(r=>title(r)!==first && title(r)!=='英雄常规出装');
        if(alt)sorted.splice(1,0,alt);
      }
      const preferred=lab.rows.filter(r=>f&&r.name.toLowerCase().includes(f));
      lab.slots=M.uniq([...preferred,...sorted,...lab.rows].map(r=>r.name)).slice(0,3);
    }
  }
  function refreshHex(){
    if(screen!=='hex')return;
    if(!hexBrowseChampion()){close();return}
    if(lab.key!==sourceKey())newLab();
    else{
      const next=hexAugList(lab.champ,lab.stage).filter(r=>r.name&&!r.name.startsWith('未知 #'));
      if((lab.pending && !hexWinStats.loading || lab.slots.length<2 && next.length>=2) && lab.source==='manual' && !lab.touched)loadSlots('manual');
      else lab.rows=next;
    }
    paint();
  }
  const findAug=i=>lab.rows.find(r=>r.name===lab.slots[i]);
  function augIcon(r){
    const src=(r?.sourceIds||[]).map(k=>hexAugMeta[k]?.local).find(v=>/^assets\/aug\/\d+\.png$/.test(v||''));
    return src?pic(src,34,r.name,'prx-aug'):'<span class="prx-empty-icon">◇</span>';
  }
  function augCard(name,i){
    const r=findAug(i),data=published(),s=M.sample(r,data,lab.stage);
    const desc=(r?.sourceIds||[]).map(k=>hexAugMeta[k]?.desc).find(Boolean)||'本机暂无效果说明';
    const fixed=i===lab.from,chosen=i===lab.to;
    const comb=r && data && lab.prior.length ? (r.sourceIds||[r.id]).map(k=>bestAugmentCombination(k,lab.prior,data))
      .filter(c=>c&&c.games>0&&Number.isFinite(c.winRate)).sort((a,b)=>b.games-a.games)[0]:null;
    const label= s.n?fmt(s.wr,1)+'% · '+fmt(s.n)+' 场':'本轮暂无统计';
    const change=s.delta==null?(s.n>0&&s.n<500?'低样本':''):sign(s.delta,1)+' 个百分点';
    const cls=fixed?'prx-a':chosen?'prx-b':'';
    return box(row(augIcon(r)+'<div class="prx-grow"><strong>'+esc(name)+'</strong>'+sub((['左','中','右'][i]||'候选')+' · '+esc(r?.rarity||'资料待补'))+'</div>'+(fixed?chip('A · 固定','prx-a'):chosen?chip('B · 试搭','prx-b'):''))+
      '<div class="prx-desc" tabindex="0">'+esc(desc)+'</div>'+
      row('<b>'+label+'</b>'+(change?chip(change,s.delta==null?'prx-gold':'prx-muted'):''),'prx-wrap')+
      (comb?sub('关联组合 '+fmt(100*comb.winRate,1)+'% · '+fmt(comb.games)+' 场'):'')+
      row(tab('pin:'+i,'固定 A',fixed)+tab('test:'+i,'试搭 B',chosen)+btn('edit:'+i,'换卡','',lab.source!=='manual'?'disabled title="请先切到手动试搭"':''),'prx-wrap'),'prx-card '+cls);
  }
  function build(i){
    const r=findAug(i);
    const plan=M.route({champ:lab.champ,row:r,data:published(),items:allItems,owned:lab.gear,defend:lab.defend,version});
    const overridden=lab.override[i];
    const ids=overridden||plan.ids;
    return {plan,ids,overridden};
  }
  function buildPanel(i,other,letter){
    const {ids,plan,overridden}=build(i);
    const title=overridden?'自选装备':plan.title;
    const content=[0,1,2].map(j=>{
      const n=ids[j],same=n&&n===other[j];
      return btn('gear:'+i+':'+j,(n?itemPic(n):'<span class="prx-empty-icon">＋</span>')+
        '<div>'+sub(['下一件','随后','再考虑'][j])+'<b>'+esc(n?itemName(n):'选装备')+'</b></div>','prx-item '+(same?'prx-same':''),'title="点击更换装备"');
    }).join('');
    const msg=overridden?'自选方案仅用于比较，不参与胜率计算。':plan.note+(lab.defend?(plan.alt?' 保命位优先考虑'+itemName(plan.alt)+'。':' 暂无可核对的防御替代。'):'');
    return box(bar(row(chip(letter,letter==='A'?'prx-a':'prx-b')+'<strong>'+esc(lab.slots[i])+' · '+esc(title)+'</strong>'),
      overridden?btn('undo:'+i,'还原'):sub(plan.rule?'编辑建议 '+M.patch:'参考'))+
      '<div class="prx-items">'+content+'</div>'+sub(esc(msg)));
  }
  function itemOptions(){
    const allowed=new Set(Object.values(published()?.items?.filtered||{}).flat().map(x=>+x?.id));
    return Object.entries(allItems).filter(([k,v])=>v?.name && !lab.gear.includes(+k) && v.maps?.[12]!==false &&
      v.gold?.purchasable!==false && (allowed.has(+k) || (v.maps?.[12] && v.gold?.total>=900 && !v.requiredChampion)))
      .map(([k,v])=>[+k,v.name]).sort((a,b)=>a[1].localeCompare(b[1],'zh-CN'));
  }
  function editorList(){
    const [what,i,j]=lab.editor;
    const term=lab.filter.trim().toLowerCase();
    if(what==='edit'){
      return lab.rows.filter(r=>!lab.slots.includes(r.name)&&r.name.toLowerCase().includes(term)).slice(0,60)
        .map(r=>btn('aug:'+r.id,augIcon(r)+esc(r.name))).join('')||sub('没有其他匹配的强化');
    }
    const ids=build(i).ids;
    return btn('item:0','清空此格')+itemOptions().filter(([k,t])=>!ids.includes(k)&&t.toLowerCase().includes(term)).slice(0,90)
      .map(([k,t])=>btn('item:'+k,itemPic(k,24)+esc(t))).join('');
  }
  function hexView(){
    if(!lab?.champ)return sub('先在强化资料页选择一名英雄。');
    if(lab.slots?.length<2)return sub('本机强化资料不足，资料加载后会自动更新。');
    if(lab.editor){
      const [type,i,j]=lab.editor;
      return bar('<strong>'+esc(type==='edit'?'替换候选 · '+lab.slots[i]:lab.slots[i]+' · 第 '+(j+1)+' 格装备')+'</strong>',btn('cancelEdit','返回试搭'))+
        '<input id="prx-find" type="search" aria-label="搜索" placeholder="'+(type==='edit'?'输入强化名称':'输入装备名称')+'" value="'+esc(lab.filter)+'">'+
        '<div class="prx-pool prx-editor">'+editorList()+'</div>'+sub('按名称搜索更多选项，选择后仅更新本次试搭。');
    }
    lab.pending=hexWinStats.loading;
    const d=published(),a=lab.from,b=lab.to;
    const options=opt('manual','手动试搭',lab.source)+(currentOffer()?opt('live','本局三选一',lab.source):'')+
      lab.history.map((h,i)=>opt(i,'历史 · '+new Date(h.at).toLocaleString('zh-CN')+' · 第'+h.stage+'轮',lab.source)).join('');
    const base=d&&Number.isFinite(d.baseline)?' · 英雄基准 '+fmt(d.baseline*100,1)+'%':'';
    const meta=(hexDataScope==='high'?'高分段':'全分段')+' · '+(lab.stage==='all'?'综合':'第 '+lab.stage+' 轮')+
      (d?' · '+(d.version||'未知版本')+(d.stale?' · 旧缓存':'')+base:lab.pending?' · 数据加载中':' · 暂无公开数据');
    const source=lab.source==='manual'?'手动候选，可换卡，非实际抽卡结果':lab.source==='live'?'当前识别，按屏幕顺序显示':'本机历史候选，按当前资料重新查看';
    const subtitle=source+(lab.gear.length?' · 已排除当前持有的装备':'');
    return bar(row(avatar(lab.champ,42)+'<div><strong>'+esc(fullName(lab.champ))+'</strong>'+sub(esc(meta))+'</div>'),
      select('source','候选来源',options))+
      bar(sub(esc(subtitle)),lab.source==='manual'?btn('defaultHex','重置候选'):'')+
      '<div class="prx-three">'+lab.slots.map(augCard).join('')+'</div>'+
      bar('<strong>出装路线对照</strong>',row(tab('attack','常规路线',!lab.defend)+tab('defend','补保命装',lab.defend)+btn('trade','交换 A / B')))+
      '<div class="prx-two">'+buildPanel(a,build(b).ids,'A')+buildPanel(b,build(a).ids,'B')+'</div>'+
      sub('点装备可替换。卡片展示英雄强化胜率，差值相对英雄基准。少于 500 场不显示差值。出装仅作参考，无整套胜率，不会自动选卡或购买。');
  }

  function handle(button){
    const [action,u,v]=button.dataset.pp.split(':'),i=Number(u),j=Number(v);
    if(action==='close')return close();
    if(action==='compare'||action==='exit'){
      if(screen)close();
      comparing=action==='compare'&&!comparing;notice='';per=true;syncHome();return;
    }
    if(action==='show'&&pair.length===2)return open('compare',button);
    if(action==='clear'){close();notice='';pair=[];syncHome();return}
    if(action==='similar')return similar(u);
    if(action==='draft'){
      if(playing())return;
      query='';candidate=0;draftMsg='';
      ensureChampMap();
      if(phase()==='ChampSelect'&&typeof _benchLastSession!=='undefined'&&_benchLastSession){
        const subset=_benchLastSession.allowSubsetChampionPicks&&_benchLastSession.timer?.phase==='BAN_PICK';
        updateDraft(_benchLastSession,_benchOverlayItems,_benchPickableIds,_benchModeKey()==='aram'||!!_benchLastSession.benchChampions?.length||!!subset);
      }
      return open('draft',button);
    }
    if(action==='hex'){
      if(!hexBrowseChampion()){
        $('#hexChampSearch')?.focus();window.showToast?.('请先搜索并选中一名英雄，再打开海斗试搭');return;
      }
      newLab();return open('hex',button);
    }
    if(!screen)return;
    if(screen==='hex'&&lab.key!==sourceKey()){refreshHex();return}
    switch(action){
      case 'swap':pair.reverse();syncHome();return;
      case 'total':case 'per':per=action==='per';break;
      case 'try':if(!draftState()?.pool.includes(i))return;candidate=i;draftMsg='';break;
      case 'restore':candidate=0;draftMsg='';break;
      case 'example':case 'empty':manual=action==='example'?[893,99,222,81,37]:[0,0,0,0,0];selectedSlot=0;query='';draftMsg='';candidate=0;break;
      case 'slot':selectedSlot=i;candidate=0;draftMsg='';query='';break;
      case 'commit':
        if(!draftState()?.sandbox||!candidate)return;
        manual[selectedSlot]=candidate;candidate=0;query='';draftMsg='只修改了手动阵容。';
        if(manual.includes(0))selectedSlot=manual.indexOf(0);break;
      case 'pin':case 'test':{
        const k=action==='pin'?'from':'to',other=k==='from'?'to':'from';
        if(lab[other]===i)lab[other]=lab[k];
        lab[k]=i;lab.touched=true;break;
      }
      case 'trade':[lab.from,lab.to]=[lab.to,lab.from];lab.touched=true;break;
      case 'defend':case 'attack':lab.defend=action==='defend';break;
      case 'defaultHex':loadSlots('manual',true);lab.touched=false;break;
      case 'edit':case 'gear':
        if(action==='edit'&&lab.source!=='manual')return;
        lab.editor=[action,i,j];lab.touched=true;lab.filter='';paint();$('#prx-find')?.focus();return;
      case 'cancelEdit':lab.editor=null;break;
      case 'aug':{
        const index=lab.editor[1],entry=lab.rows.find(r=>r.id===i);
        if(!entry||lab.slots.includes(entry.name))return;
        lab.slots[index]=entry.name;delete lab.override[index];lab.editor=null;break;
      }
      case 'item':{
        const [,index,part]=lab.editor,ids=build(index).ids.slice();
        if(i&&(!allItems[i]||lab.gear.includes(i)||ids.includes(i)))return;
        ids[part]=i;lab.override[index]=ids;lab.editor=null;break;
      }
      case 'undo':delete lab.override[i];break;
      default:return;
    }
    paint();
  }
  function guarded(f){
    return (...args)=>{try{return f(...args)}catch(e){console.warn('Poro preview:',e?.message);if(screen)close()}};
  }
  document.addEventListener('click',guarded(e=>{
    const button=e.target.closest?.('button[data-pp]');
    if(button&&!button.disabled)handle(button);
  }));
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&screen){
      e.preventDefault();e.stopImmediatePropagation();
      if(screen==='hex'&&lab?.editor){lab.editor=null;paint()}else close();
    }else if(e.key==='Escape'&&comparing&&home.classList.contains('active')&&!e.defaultPrevented&&
      !e.target.matches('input,select,textarea')&&!$('.ako-card.expanded,.modal.active,dialog[open]')){
      comparing=false;syncHome();
    }
  },true);
  dialog.addEventListener('input',guarded(e=>{
    if(e.target.id==='prx-search'){
      query=e.target.value;const d=draftState();if(d)$('.prx-pool',dialog).innerHTML=candidateList(d);
    }
    if(e.target.id==='prx-find'){lab.filter=e.target.value;$('.prx-pool',dialog).innerHTML=editorList()}
  }));
  dialog.addEventListener('change',guarded(e=>{
    if(e.target.dataset.ppSelect==='source'){loadSlots(e.target.value);paint()}
  }));
  window.PoroPlay={
    mountHome:guarded(mountHome),phaseChanged:guarded(phaseChanged),updateDraft:guarded(updateDraft),
    setOffer:guarded(setOffer),refreshHex:guarded(refreshHex)
  };
  phaseChanged();
})();

