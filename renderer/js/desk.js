'use strict';
(()=>{
 const M=window.PoroDeskModel,S=window.PoroDeskService
 const $=s=>dialog.querySelector(s),value=s=>$(s)?.value||''
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
 const button=(key,text,cls='',disabled=false)=>`<button type="button" class="${cls}" data-act="${esc(key)}" ${disabled?'disabled':''}>${text}</button>`
 const tag=(text,c='')=>`<span class="dk-tag ${c}">${esc(text)}</span>`
 const label=(a,b)=>`<div class="dk-info"><b>${esc(a)}</b><small>${esc(b)}</small></div>`
 const money=n=>Number(n).toLocaleString('zh-CN')
 const date=t=>t?new Date(t).toLocaleDateString('zh-CN'):'未知'
 const age=t=>t?Math.max(0,Math.floor((Date.now()-t)/M.DAY)):null
 const ago=t=>!t?'未知':age(t)===0?'今天':age(t)+' 天前'
 const wait=n=>new Promise(resolve=>setTimeout(resolve,n))
 const blank=t=>`<div class="dk-empty">${esc(t)}</div>`
 const nav={friends:'好友工具',rewards:'领取中心',boxes:'战利品'}
 const face=(f,status=false)=>window.PoroFriends.portrait(f,status?f.state:'')
 const person=(f,sub)=>`<div class="dk-person">${face(f)}${label(f.label,sub)}</div>`
 const paths={
   grant:'M3 9h18v4H3zM5 13v8h14v-8M12 9v12M12 9C1 9 5 0 9 4c2 2 3 5 3 5Zm0 0c11 0 7-9 3-5-2 2-3 5-3 5Z',
   event:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4ZM15 5v3m0 3v2m0 3v3',
   mission:'M8 5H4v16h16V5h-4M8 3h8v4H8zM8 14l3 3 5-6',
   chest:'M3 11V8l3-4h12l3 4v3M3 11h7m4 0h7v9H3v-9M10 10h4v5h-4zM7 5v5m10-5v5',
   capsule:'M4 7l8-5 8 5v10l-8 5-8-5ZM4 7l8 5 8-5M12 12v10M8 5l8 5',
   shard:'M13 2 4 12l4 10 11-9ZM13 2l-3 11-2 9m-4-10 6 1h9'
 }
 const icon=k=>`<i class="dk-icon" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg></i>`
 const dialog=document.createElement('dialog')
 dialog.id='poro-desk';dialog.setAttribute('aria-labelledby','dk-title')
 dialog.innerHTML=`<div class="dk-frame"><div class="dk-head"><strong id="dk-title"></strong><div id="dk-who"></div>${button('refresh','刷新')}${button('close','关闭','quiet')}</div>
 <div id="dk-intro"></div><div id="dk-list"></div><div id="dk-bottom"></div><div class="dk-msg" id="dk-status" role="status"></div></div>`
 const prompt=document.createElement('dialog')
 prompt.id='poro-desk-confirm';prompt.setAttribute('aria-labelledby','dk-question')
 document.body.append(dialog,prompt)
 const msg=(t,alert=false)=>{const n=$('#dk-status');n.textContent=t;n.classList.toggle('warn',alert)}
 const body=()=>$('#dk-list')
 const foot=html=>{$('#dk-bottom').innerHTML=html}
 const chips=(items,val,k)=>Object.entries(items).map(([id,text])=>button(k+':'+id,esc(text),val===id?'on':'quiet')).join('')
 const memKey=(ctx,kind)=>`desk.v1:${ctx.region}:${ctx.me}:${kind}`
 function read(ctx,kind){
   try{
     const rows=JSON.parse(localStorage.getItem(memKey(ctx,kind))||'[]')
     if(!Array.isArray(rows))throw Error()
     return rows
   }catch{throw Error('本机记录无法读取，请检查存储空间后重试。')}
 }
 function save(ctx,kind,data){
   if(!ctx.region||!valid(ctx))return false
   try{localStorage.setItem(memKey(ctx,kind),JSON.stringify(data));return true}
   catch{msg('本机记录未能保存，请检查可用存储空间。',true);return false}
 }
 const snapshot=()=>window.poroSession?.snapshot?.()||{}
 function identity(){
   const s=snapshot(),me=s.accountPuuid||window._myPuuid||''
   const region=s.platformId||''
   return {me,region:String(region).toUpperCase(),generation:s.generation}
 }
 let ctx=null,watch,accept=null
 const waits=new Map()
 function same(c){
   const v=identity()
   if(!c||v.generation!==c.generation)return false
   // 仅允许首次补齐身份，已确认过的账号和区服必须始终一致。
   if(c.awaitingLogin&&!c.me)return true
   return v.me===c.me&&(c.region===v.region||(!c.region&&c.awaitingRegion))&&(!window._myPuuid||window._myPuuid===c.me)
 }
 const valid=c=>ctx===c&&dialog.open&&same(c)
 const allowed=()=>typeof complianceOn!=='undefined'&&!complianceOn
 function closePrompt(){accept=null;if(prompt.open)prompt.close();prompt.innerHTML=''}
 function stop(){
   if(!ctx)return
   if(ctx.writing){ctx.stop=true;msg('当前项目核对完成后停止，不会提交下一项。');return}
   ctx.cancel=true
   msg('已请求停止，保留已完成的查询。')
 }
 function close(force=false){
   if(!force&&ctx?.writing){stop();return}
   if(!force&&ctx?.page==='friends'&&ctx.changed&&same(ctx))window.PoroFriends?.refresh(true)
   closePrompt();ctx=null;clearInterval(watch);if(dialog.open)dialog.close()
 }
 function ask(title,content,action,callback,risky=false){
   const c=ctx
   if(!valid(c)||c.busy)return
   prompt.innerHTML=`<div class="dk-head"><h2 id="dk-question">${esc(title)}</h2>${button('back','返回','quiet')}</div><div class="dk-review"><p>当前账号　${esc(c.account)}　·　${esc(c.region)}</p>${content}</div><div class="dk-actions">${button('back','取消')}${button('yes',action,risky?'danger':'primary')}</div>`
   accept=callback;prompt.showModal()
 }
 function busy(c,on){
   c.busy=on
   for(const b of dialog.querySelectorAll('.dk-head button'))b.disabled=on&&b.dataset.act!=='close'
   $('#dk-intro').inert=on;body().inert=on
   if(on)foot(`<span class="dk-dim">${c.writing?'按确认清单逐项核对':'正在读取客户端数据'}</span>${button('stop','停止')}`)
 }
 function detail(err){
   const s=String(err?.message||'')
   return /^[\u3400-\u9fff]/.test(s)&&s.length<90?s:'暂时无法完成，请检查客户端连接并刷新。'
 }
 function connect(c){
   return S.create({api:window.lolAPI,scope:c,active:()=>valid(c)&&!c.cancel,allowed:()=>!!c.region&&allowed()&&!c.stop&&c.validAction?.(),
     useSgp:typeof isTencentPlatform==='function'&&isTencentPlatform(c.region)})
 }
 function remember(c){return new Map(read(c,'friends').filter(v=>Array.isArray(v)&&v.length===2))}
 function pals(c,data=c.data){
   const games=typeof homeGamesOwner!=='undefined'&&homeGamesOwner===c.me&&typeof homeGamesData!=='undefined'?homeGamesData.filter(g=>g.platformId===c.region):[]
   return M.friends(data.list,data.groups,data.dates,M.shared(games,c.me),remember(c),c.last,window.PoroFriends.profileId)
 }
 function badge(c){
   const head=document.querySelector('.nav-item[data-page="tools"] span')
   const count=c?.rows?.filter(r=>!r.block&&!pending(c,r)).length||0
   const entry=document.querySelector('[data-desk-open="rewards"]')
   if(entry)entry.textContent='查看待领奖励'+(count?' · '+count+' 组':'')
   if(!head)return
   head.querySelector('.dk-dot')?.remove()
   if(!count)return
   const dot=document.createElement('i');dot.className='dk-dot';dot.textContent=count;dot.title='上次查询发现的待领奖励组'
   head.append(dot)
 }
 let badgeOwner=null
 function renderNav(c){
   $('#dk-title').textContent=nav[c.page]
   $('#dk-who').textContent=c.account?`${allowed()?'':'只读 · '}${c.account} · ${c.region||'正在同步大区'}`:''
 }
 // 等待客户端补齐当前账号或大区时只恢复查询。始终用全新的上下文，清空操作和勾选。
 function watchIdentity(){
   const c=ctx
   if(!c)return
   if(!same(c)){close(true);badge(null);waits.clear();window.showToast?.('账号或对局改变，已关闭工具。','negative');return}
   if(c.busy||c.cancel||c.writing||prompt.open||(!c.awaitingLogin&&!c.awaitingRegion))return
   const v=identity()
   if((c.awaitingLogin&&v.me)||(c.awaitingRegion&&v.region))return open(c.requested)
   if(!c.timedOut&&Date.now()>=c.deadline){
     // 超时只显示重试入口。之后首次补齐资料仍在原窗口继续查询。
     c.timedOut=true
     msg(c.me?'大区暂未同步，可重新读取。':'尚未识别登录账号，可重新读取。',true)
     foot(button('refresh','重新读取','primary'))
   }
 }
 async function open(key){
   if(ctx?.writing||prompt.open)return
   const ident=identity(),old=ctx
   const stage=key==='waiting'?'friends':key==='records'?'rewards':key==='shards'?'boxes':key
   if(!Object.hasOwn(nav,stage))return
   const c=ctx={...ident,page:stage,requested:key,account:'',busy:false,writing:false,cancel:false,stop:false,chosen:new Set(),
     awaitingLogin:!ident.me,awaitingRegion:!ident.region,deadline:Date.now()+20000,
     last:same(old)?old.last:new Map(),days:old?.days||90,query:'',group:'',filter:key==='waiting'?'playing':'all',
     manage:false,focusKey:'',drafts:new Map(),savedView:null,
     rewardTab:key==='records'?'records':'all',lootTab:key==='shards'?'shard':'box',keep:true,
     boxPick:new Map(),shardPick:new Map(),history:[],rows:[],visible:[]}
   if(stage==='friends'&&old?.page==='friends'&&same(old)&&key!=='waiting'){
     for(const k of ['focusKey','filter','manage','query','group','savedView','drafts','changed'])c[k]=old[k]
   }
   body().classList.remove('pf-social')
   if(!dialog.open)dialog.showModal()
   clearInterval(watch)
   watch=setInterval(watchIdentity,600)
   renderNav(c);busy(c,true);$('#dk-intro').innerHTML='';body().innerHTML=blank('正在读取'+nav[stage]+'…');msg('')
   try{
     if(!c.me||!M.id(c.me)){
       const st=await window.lolAPI.lcuStatus?.().catch(()=>null)
       if(!valid(c))return
       if(identity().me&&identity().me!==c.me)return open(key)
       if(st?.connected&&M.id(st.summoner?.puuid)&&typeof syncLoginIdentity==='function'){
         syncLoginIdentity(st.summoner)
         if(identity().me)return open(key)
       }
       throw Error(st?.connected?'已连接，正在同步登录资料…':'尚未连接游戏客户端，请登录后重新读取。')
     }
     c.service=connect(c)
     const profile=await c.service.owner()
     c.account=String(profile.gameName||profile.displayName||profile.name||'当前玩家')+(profile.tagLine?'#'+profile.tagLine:'')
     if(!valid(c))return
     renderNav(c)
     if(!c.region){
       if(typeof getPlatformId==='function')getPlatformId(c.me).catch(()=>{})
       if(stage!=='friends')throw Error('已连接，正在同步大区。同步后会继续查询。')
     }
     if(stage==='rewards')c.history=read(c,'records')
     if(stage==='friends'){
       c.data=await c.service.friendData(!c.region)
       if(!valid(c))return
       if(!c.region){
         // 大区未确认时只显示客户端当前好友列表，不读取本机备注、同队战绩或提供操作入口。
         const list=M.friends(c.data.list,[],[],new Map(),new Map(),new Map(),window.PoroFriends.profileId)
         busy(c,false)
         body().innerHTML=list.map(f=>'<div class="dk-row">'+person(f,f.state)+'</div>').join('')||blank('好友列表为空。')
         foot(button('refresh','重新读取','primary'))
         msg('已连接，正在同步大区。同步后可查看备注和同队记录。')
         watchIdentity()
         return
       }
       c.rows=pals(c)
     }
     if(stage==='rewards'){
       const res=await c.service.rewards()
       c.rows=res.rows;c.bad=res.bad
     }
     if(stage==='boxes')c.loot=await c.service.inventory((n,max)=>{if(valid(c))msg(`核对开启材料　${n} / ${max}`)})
     if(!valid(c))return
     if(c.cancel)throw Error('已停止读取。')
     busy(c,false)
     if(stage==='rewards'){badge(c);badgeOwner=c}
     paint(c)
   }catch(e){
     if(!valid(c))return
     busy(c,false)
     if(stage==='rewards'&&c.history.length&&!c.cancel){c.bad=['实时列表'];c.rewardTab='records';paint(c);return}
     $('#dk-intro').innerHTML='';body().innerHTML=blank(c.cancel?'已停止读取。':detail(e));foot(button('refresh','重新读取','primary'));msg('')
   }
 }
 function paint(c){
   if(!valid(c))return
   body().scrollTop=0
   if(c.page==='friends')showFriends(c)
   if(c.page==='rewards')showRewards(c)
   if(c.page==='boxes')showLoot(c)
 }
 function showFriends(c){
   const groups=[...new Set(c.rows.map(f=>f.group))]
   body().classList.toggle('pf-social',!c.manage)
   if(!c.manage){
     if(!groups.includes(c.group))c.group=''
     $('#dk-intro').innerHTML=`<div class="dk-row"><div class="dk-group">
       <input type="search" id="dk-search" placeholder="搜索好友、分组或备注" aria-label="搜索好友" maxlength="80">
       <select id="dk-group" aria-label="分组"><option value="">所有分组</option>${groups.map(g=>`<option value="${esc(g)}">${esc(g)}</option>`).join('')}</select>
       </div>${button('manage','整理名单')}</div><div class="dk-row"><div id="dk-scopes"></div><span class="dk-dim">同队统计仅含本人已载入的战绩</span></div>`
     $('#dk-search').value=c.query;$('#dk-group').value=c.group
     listFriends(c)
     msg('备注仅保存在本机。可在「整理名单」中批量查询最近对局。')
     return
   }
   $('#dk-intro').innerHTML=`<div class="dk-row"><div id="dk-scopes"></div>
   <input type="search" id="dk-search" placeholder="名字、标签或私人备注" aria-label="搜索好友" maxlength="80"></div>
   <div class="dk-row"><div class="dk-group"><select id="dk-group" aria-label="分组"><option value="">所有分组</option>${groups.map(g=>`<option value="${esc(g)}">${esc(g)}</option>`).join('')}</select>
   <select id="dk-days" aria-label="待整理天数">${[30,90,120,180].map(n=>`<option value="${n}">至少 ${n} 天未对局</option>`).join('')}</select></div><div class="dk-group">${button('batch','查最近对局','soft')}${button('pickOld','勾选可整理项')}</div></div>`
   $('#dk-intro .dk-row').insertAdjacentHTML('afterbegin',button('browse','‹ 返回好友','soft'))
   $('#dk-search').value=c.query;$('#dk-group').value=c.group;$('#dk-days').value=c.days
   listFriends(c)
   msg('同队数据仅统计本人首页已载入的战绩。置顶、保护、近期同队或对局未知的好友不列入整理。')
 }
 const canRemove=(c,f)=>M.candidate(f,c.days)
 function friendFoot(c){
   if(!c.manage){
     foot(`<span class="dk-dim">已显示 ${c.visible.length} / ${c.rows.length} 位好友</span><span class="dk-dim">${c.drafts.size?'未保存的草稿 '+c.drafts.size+' 条 · 关闭窗口后清除':'切换好友会保留当前列表位置'}</span>`)
     return
   }
   foot(`<span>${c.visible.length} 人 · 可整理 ${c.visible.filter(i=>canRemove(c,c.rows[i])).length} 人　<span class="dk-dim">仅查询当前筛选结果</span></span>${button('review','核对删除名单 · '+c.chosen.size,'',!c.chosen.size)}`)
 }
 function listFriends(c){
   const matches=c.rows.filter(f=>(!c.group||f.group===c.group)&&[f.label,f.note,f.group].some(t=>t.toLowerCase().includes(c.query.trim().toLowerCase())))
   if(!c.manage)return browse(c,matches)
   const filter={all:()=>true,cleanup:f=>canRemove(c,f),pinned:f=>f.pin||f.protect,unknown:f=>!f.last}
   const counts=Object.fromEntries(Object.entries({all:'全部',cleanup:'待整理',pinned:'保护',unknown:'未知'}).map(([k,t])=>[k,t+' '+matches.filter(filter[k]).length]))
   $('#dk-scopes').innerHTML=chips(counts,c.filter,'filter')
   const ids=new Map(c.rows.map((r,i)=>[r.key,i]))
   c.visible=matches.filter(filter[c.filter]).sort((a,b)=>Number(b.pin)-Number(a.pin)||Number(b.state==='对局中')-Number(a.state==='对局中')||a.label.localeCompare(b.label,'zh-CN')).map(f=>ids.get(f.key))
   body().innerHTML=`<div class="dk-fr dk-cap"><span>好友 / 分组</span><span>最近对局</span><span>上次同队</span><span>成为好友</span><span>操作</span></div>`+c.visible.map(i=>{
     const f=c.rows[i],duo=f.duo,eligible=canRemove(c,f),armed=waits.has(f.key)
     return `<div class="dk-fr"><div class="dk-person">${face(f,true)}<div class="dk-info">${button('person:'+i,esc(f.label),'link')}<small>${esc([f.pin?'置顶':'',f.group,f.state,f.note].filter(Boolean).join(' · '))}</small></div></div>
     <div>${button('scan:'+i,f.last?ago(f.last):c.last.has(f.key)?'未查到':'查询',eligible?'link gold':'link')}<small>${f.last?date(f.last):'最近对局'}</small></div>
     <div>${duo?ago(duo.last):'无记录'}<small>${duo?duo.n+' 场'+(duo.known?' · 胜率 '+Math.round(duo.w/duo.known*100)+'%':''):''}</small></div>
     <div>${date(f.since)}</div><div class="dk-group">${eligible?`<label><input type="checkbox" aria-label="列入 ${esc(f.label)}" data-friend="${i}" ${c.chosen.has(f.key)?'checked':''}>列入</label>`:f.state==='对局中'||armed?button('wait:'+i,armed?'取消提醒':'打完提醒','soft'):f.state==='在线'?button('invite:'+i,'邀请','soft'):button('person:'+i,'详情','quiet')}
     ${button('lock:'+i,f.pin?'置顶保护':f.protect?'保护中':'保护',f.protect||f.pin?'on':'',f.pin)}</div></div>`
   }).join('')+(!c.visible.length?blank('没有匹配的好友'):'')
   friendFoot(c)
 }
 function browse(c,matches){
   const filters={all:['全部',()=>true],playing:['对局中',f=>f.state==='对局中'||waits.has(f.key)],
     online:['在线',f=>f.state==='在线'],pinned:['已保护',f=>f.pin||f.protect]}
   if(!filters[c.filter])c.filter='all'
   const counts=Object.fromEntries(Object.entries(filters).map(([k,[t,fn]])=>[k,t+' '+matches.filter(fn).length]))
   $('#dk-scopes').innerHTML=chips(counts,c.filter,'filter')
   const ids=new Map(c.rows.map((r,i)=>[r.key,i]))
   c.visible=matches.filter(filters[c.filter][1]).sort((a,b)=>Number(b.pin)-Number(a.pin)||
     Number(b.state==='对局中')-Number(a.state==='对局中')||Number(b.state==='在线')-Number(a.state==='在线')||
     a.label.localeCompare(b.label,'zh-CN')).map(f=>ids.get(f.key))
   const oldScroll=$('.pf-friends')?.scrollTop||0
   const sel=c.visible.find(i=>c.rows[i].key===c.focusKey)??c.visible[0]
   const f=c.rows[sel]
   if(!f){body().innerHTML=blank(!c.rows.length?'好友列表为空。':c.filter==='playing'?'没有正在对局的好友，可切回「全部」。':'没有匹配的好友');friendFoot(c);return}
   c.focusKey=f.key
   const cards=c.visible.map(i=>{
     const r=c.rows[i]
     const detail=[r.pin?'置顶':r.protect?'保护':'',r.group,c.drafts.has(r.key)?'有草稿':r.note||''].filter(Boolean)
     return `<button type="button" class="pf-friend" aria-pressed="${sel===i}" data-act="focus:${i}">
       ${face(r,true)}
       <span class="pf-person"><b>${esc(r.label)}</b><small>${esc(detail.join(' · '))}</small></span>
       <span class="pf-state" data-state="${esc(r.state)}">${waits.has(r.key)?'已设提醒':esc(r.state)}</span></button>`
   }).join('')
   const duo=f.duo,waited=waits.has(f.key)
   const when=duo&&duo.last?date(duo.last):'暂无'
   const hasGame=duo?.gid&&duo.server===c.region&&!duo.pending
   const action=waited||f.state==='对局中'?button('wait:'+sel,waited?'取消提醒':'打完提醒',waited?'on':'primary'):
     f.state==='在线'?button('invite:'+sel,'邀请组队','primary',!allowed()):''
   const draft=c.drafts.get(f.key)
   body().innerHTML=`<div class="pf-people"><div class="pf-friends">${cards}</div>
     <section class="pf-person-detail">
       <div class="dk-row"><div class="dk-person fr-heading">${face(f)}<h3>${esc(f.label)}</h3>${tag(f.state)}</div>${action}</div>
       <div class="pf-dates">
         <div>${label(f.last?date(f.last):c.last.has(f.key)?'未查到':'未查询','最近对局')}${button('scan:'+sel,f.last?'重查':'查询','link')}</div>
         ${label(when,'上次同队')}${label(date(f.since),'成为好友')}
       </div>
       <div class="pf-section"><label for="pf-note">私人备注</label>
       <div class="dk-group"><input type="text" id="pf-note" maxlength="70" placeholder="写一句备注，仅自己可见" value="${esc(draft??f.note)}">
       ${button('note:'+sel,'保存备注','soft',draft===undefined)}</div>
       <div class="dk-group">
       ${button('pin:'+sel,f.pin?'✓ 已置顶':'置顶并保护',f.pin?'on':'')}
       ${button('lock:'+sel,f.pin?'置顶保护':f.protect?'✓ 保护中':'保护',f.protect||f.pin?'on':'',f.pin)}
       </div></div>
       <div class="pf-section"><div class="dk-row"><b>最近同队</b>
       ${duo?tag(duo.n+' 场 · '+(duo.known?duo.w+' 胜 '+(duo.known-duo.w)+' 负':'胜负未知')):''}</div>
       ${duo?`<div class="dk-row">${label(duo.mode||'同队战绩',when+(typeof duo.win==='boolean'?(duo.win?' · 胜利':' · 失败'):''))}
       ${hasGame?button('shared:'+sel,'查看这场复盘 ›','soft'):'<span class="dk-dim">暂无完整战绩</span>'}</div>`:'<span class="dk-dim">当前已载入的战绩里没有同队记录</span>'}</div>
     </section></div>`
   const list=$('.pf-friends');list.scrollTop=oldScroll
   const selected=$('.pf-friend[aria-pressed=true]')
   if(selected&&(selected.offsetTop<list.scrollTop||selected.offsetTop+selected.offsetHeight>list.scrollTop+list.clientHeight))selected.scrollIntoView({block:'nearest'})
   friendFoot(c)
 }
 function updateFriend(c,f,delta){
   const map=remember(c);map.set(f.key,{...map.get(f.key),...delta})
   if(!save(c,'friends',[...map]))return
   if(Object.hasOwn(delta,'note'))c.drafts.delete(f.key)
   c.chosen.delete(f.key);c.rows=pals(c);listFriends(c);return true
 }
 function detailFriend(c,f){
   const duo=f.duo
   ask('好友详情',`<div class="dk-review-line">${person(f,f.group+' · '+f.state)}${tag(f.pin?'置顶保护':f.protect?'已保护':'普通好友')}</div>
   <p>最近对局　${date(f.last)}<br>成为好友　${date(f.since)}<br>同队记录　${duo?`${duo.n} 场 · ${duo.w} 胜 · 最近 ${date(duo.last)}`:'当前样本中没有同队记录'}</p>
   <input type="text" id="dk-note" maxlength="70" placeholder="私人备注，仅保存在本机" value="${esc(f.note)}">
   <label><input type="checkbox" id="dk-pin" ${f.pin?'checked':''}>置顶到好友列表并保护</label>
   <label><input type="checkbox" id="dk-lock" ${f.protect?'checked':''}>排除在整理名单之外</label>`,'保存',()=>{
     const delta={note:prompt.querySelector('#dk-note').value.trim(),pin:prompt.querySelector('#dk-pin').checked,protect:prompt.querySelector('#dk-lock').checked}
     closePrompt();updateFriend(c,f,delta)
   })
 }
 async function scan(c,ids){
   if(!ids.length)return
   busy(c,true);c.cancel=false;c.chosen.clear()
   let done=0,unknown=0
   try{
     await c.service.owner()
     for(const i of ids){
       if(!valid(c)||c.cancel)break
       const f=c.rows[i]
       msg(`查询最近对局　${done} / ${ids.length}　${f.label}`)
       let t=0
       try{t=await c.service.latest(f.key)}catch(e){if(/过于频繁/.test(e.message))throw e}
       if(!valid(c)||c.cancel)break
       if(!t)unknown++
       c.last.set(f.key,t);done++
       if(done<ids.length)await wait(650)
     }
     if(valid(c))msg(`${c.cancel?'已停止':'已完成'}　${done} / ${ids.length} 人 · ${unknown} 人未查到最近对局`)
   }catch(e){if(valid(c))msg(c.cancel?'已停止':detail(e),true)}
   finally{if(valid(c)){c.cancel=false;busy(c,false);c.rows=pals(c);listFriends(c)}}
 }
 function rewardGroups(r){
   if(r.type==='grant')return r.group?[r.group]:[]
   if(r.type==='event')return (r.options[0]?.key||'').split('|').filter(Boolean)
   return []
 }
 function pending(c,r){
   const groups=rewardGroups(r)
   return c.history.some(h=>h.state==='待核实'&&(h.key===r.key||M.arr(h.groups).some(g=>groups.includes(g))))
 }
 function showRewards(c){
   const counts=kind=>c.rows.filter(r=>!pending(c,r)&&r.kind===kind).length
   const hold=c.rows.filter(r=>pending(c,r)||r.block).length
   $('#dk-intro').innerHTML=`<div class="dk-row"><div>${chips({all:'全部 '+c.rows.length,ready:'可直领 '+counts('ready'),choice:'待自选 '+counts('choice'),hold:'待核实 '+hold,records:'领取记录'},c.rewardTab,'rewardTab')}</div>
    ${c.rewardTab==='records'?button('verify','复查待核实项','soft',!c.history.some(h=>h.state==='待核实')):button('pickRewards','勾选固定奖励','soft',!counts('ready'))}</div>`
   const list=c.rewardTab==='records'?c.history.map(h=>`<div class="dk-item">${label(h.name,new Date(h.at).toLocaleString('zh-CN')+' · '+h.items)}${tag(h.state,h.state==='已核实'?'green':'gold')}</div>`):
    c.rows.map((r,i)=>{
      const kind=pending(c,r)?'hold':r.kind
      if(c.rewardTab!=='all'&&kind!==c.rewardTab)return ''
      const days=r.end?Math.ceil((r.end-Date.now())/M.DAY):null
      const expiry=days===null?'':days<=0?'日期已过':days<=3?`距截止不足 ${days} 天`:date(r.end)+' 截止'
      const options=r.options.map(o=>o.name).join(' / ')
      const info=r.block||pending(c,r)&&'已提交，请到领取记录复查'
      return `<div class="dk-item"><div class="dk-person">${icon(r.type)}
      ${label(r.name,[r.source,options,info].filter(Boolean).join(' · '))}</div><div class="dk-group">
      ${expiry?tag(expiry,days<=3?'gold':''):''}${kind==='hold'?tag('待核实','gold'):kind==='choice'?button('choose:'+i,'选择奖品','soft'):
      `<label class="dk-check"><input data-prize="${i}" type="checkbox" ${c.chosen.has(r.key)?'checked':''}>${r.type==='event'?'活动整组领取':'可直领'}</label>`}</div></div>`
    }).filter(Boolean)
   body().innerHTML=list.join('')||blank(c.rewardTab==='records'?'本账号还没有领取记录':c.bad?.length?'已读取的来源暂无对应奖励，其他来源未能确认':'当前分类没有待领奖励')
   rewardFoot(c)
   msg(c.bad?.length?`${c.bad.join('、')}暂时未能读取。没有返回数据的来源不计入本次结果。`:'仅列出客户端可核实的项目。自选奖励需逐项确认，通行证按活动整组领取。',!!c.bad?.length)
 }
 function rewardFoot(c){
   foot(c.rewardTab==='records'?'<span>本机保留最近 80 条记录及所有待核实项</span>'+button('rewardTab:all','返回待领'):
    `<span>选中 ${c.chosen.size} 组固定奖励 · 自选不参与批量领取</span>${button('rewardReview','核对领取清单','primary',!c.chosen.size)}`)
 }
 function record(c,r,items,state){
   const h={key:r.key,type:r.type,id:r.id,groups:rewardGroups(r),name:r.name,items,state,at:Date.now()}
   const next=[h,...c.history].filter((entry,i)=>i<80||entry.state==='待核实')
   if(!save(c,'records',next))throw Error('无法保存领取记录，已停止提交。')
   c.history=next
   return h
 }
 function choose(c,r){
   if(!r||r.kind!=='choice'||pending(c,r))return
   const limit=r.min===r.max?String(r.max):r.min+' 至 '+r.max
   ask('选择奖品',`<p><b>${esc(r.name)}</b>　从 ${r.options.length} 组中选 ${limit} 组</p>`+
    r.options.map((o,i)=>`<label class="dk-review-line"><input type="${r.max===1?'radio':'checkbox'}" name="dk-option" value="${i}">${esc(o.name)}</label>`).join('')+'<p id="dk-count">请勾选具体奖品，下一步将核对清单。</p>','下一步',()=>{
     const selected=[...prompt.querySelectorAll('[name="dk-option"]:checked')].map(n=>r.options[+n.value])
     if(selected.length<r.min||selected.length>r.max){prompt.querySelector('#dk-count').textContent=`请选择 ${limit} 组奖品`;return}
     closePrompt();reviewRewards(c,[{r,picked:selected}])
   })
 }
 function reviewRewards(c,order){
   if(!order.length)return
   const summary=order.map(({r,picked})=>`<div class="dk-review-line">${label(r.name,picked.map(o=>o.name).join('、'))}${tag(r.type==='event'?'整组':'领取')}</div>`).join('')
   ask('确认领取 '+order.length+' 组',summary+'<p>确认后会提交给当前账号。自选奖品领取后无法改选。</p>','确认领取',()=>run(c,async progress=>{
     let count=0
     for(const {r,picked} of order){
       if(c.stop||!valid(c))break
       if(pending(c,r))throw Error('该奖励仍待核实')
       const text=picked.map(o=>o.name).join('、')
       progress(`领取 ${count+1} / ${order.length}　${r.name}`)
       let h
       try{
         const ok=await c.service.claim(r,picked.map(o=>o.key),()=>{h=record(c,r,text,'待核实')})
         if(!ok)throw Error('已提交，但无法确认结果，请打开领取记录复查。')
         h.state='已核实';save(c,'records',c.history);count++
         c.rows=c.rows.filter(x=>x.key!==r.key);c.chosen.delete(r.key)
       }catch(e){
         c.chosen.delete(r.key)
         if(!h)record(c,r,text,'未完成')
         else if(e.refused){h.state='未完成';save(c,'records',c.history)}
         else throw Error(`已核实 ${count} 组。其余已提交的奖励待核实，请到领取记录复查。`)
         throw Error(`已核实 ${count} 组。${detail(e)}`)
       }
     }
     return `已核实 ${count} 组奖励。`
   }))
 }
 async function verify(c){
   busy(c,true);let changed=0
   try{
     for(const h of c.history.filter(h=>h.state==='待核实')){
       if(!valid(c)||c.cancel)break
       if(await c.service.verify(h).catch(()=>false)){
         h.state='已核实';changed++
         c.rows=c.rows.filter(r=>r.key!==h.key);save(c,'records',c.history)
       }
     }
   }finally{
     if(valid(c)){
       c.cancel=false;busy(c,false);paint(c);badge(c);msg(`新增核实 ${changed} 组。未返回明确结果的项目继续保留，不重复提交。`)
     }
   }
 }
 const lootRows=c=>c.lootTab==='box'?c.loot.boxes:c.loot.shards
 const picks=c=>c.lootTab==='box'?c.boxPick:c.shardPick
 const maxQty=(c,r)=>r.reason?0:Math.max(0,c.lootTab==='box'?(r.key?Math.min(c.loot.keys,r.count):r.count):r.count-(c.keep?1:0))
 function lootPlan(c){return M.plan(lootRows(c),picks(c),c.lootTab,c.loot.keys,c.keep)}
 function showLoot(c){
   const shard=c.lootTab==='shard'
   const rows=lootRows(c)
   $('#dk-intro').innerHTML=`<div class="dk-row"><div>${chips({box:'宝箱与引擎 '+c.loot.boxes.length,shard:'英雄碎片 '+c.loot.shards.length},c.lootTab,'lootTab')}</div>
   ${shard?`<label><input type="checkbox" id="dk-keep" ${c.keep?'checked':''}>每个英雄保留 1 枚</label>`:tag('普通钥匙　'+c.loot.keys)}</div>
   <div class="dk-row"><span class="dk-dim">${shard?'仅已拥有的英雄 · 排除皮肤碎片':'仅开启已选库存 · 不自动处理新增掉落'}</span>
   <div class="dk-group">${button('allLoot',shard?'选择可分解项':'选择可开启项','soft',!rows.some(r=>maxQty(c,r)))}${button('noneLoot','清空选择')}</div></div>`
   body().innerHTML=rows.map((r,i)=>{
     const n=picks(c).get(r.id)||0,max=maxQty(c,r)
     const detail=r.reason||(shard?`已拥有英雄 · 每枚 ${money(r.value)} 蓝色精萃`:(r.key?'每个消耗 1 把钥匙':'无需钥匙'))
     return `<div class="dk-item"><div class="dk-person">${icon(shard?'shard':r.key?'chest':'capsule')}${label(r.name,`库存 ${r.count} · ${detail}`)}</div><div class="dk-group">
     ${max?`${button('less:'+i,'−','quiet')}<input class="dk-qty" data-qty="${i}" aria-label="${esc(r.name)}数量" type="number" min="0" max="${max}" value="${n}">${button('more:'+i,'＋','quiet')}${button('max:'+i,'最多 '+max)}`:tag(r.reason?'跳过':shard?'保留':'缺钥匙','gold')}</div></div>`
   }).join('')||blank(shard?'没有可显示的英雄碎片':'没有可显示的宝箱或引擎')
   lootFoot(c);msg(shard?'预计精萃按客户端当前分解值计算。确认前请核对清单，分解后不可撤销。':'多种宝箱共用钥匙。需要选择奖励或消耗其他材料的宝箱，请前往客户端开启。')
 }
 function lootFoot(c){
   try{
     const p=lootPlan(c),shard=p.mode==='shard'
     foot(`<span>已选 <b>${p.total}</b> ${shard?'枚 · 预计获得 '+money(p.essence)+' 蓝色精萃':'个 · 消耗 '+p.cost+' 把钥匙 · 剩余 '+(p.keys-p.cost)+' 把'}</span>`+button('lootReview',shard?'核对分解清单':'核对开启清单','primary',!p.total))
   }catch(e){foot(tag(detail(e),'gold')+button('noneLoot','重选'))}
 }
 function reviewLoot(c){
   const plan=lootPlan(c),shard=plan.mode==='shard'
   if(!plan.total)return
   const brief=shard?`预计获得 ${money(plan.essence)} 蓝色精萃。${plan.keep?'每位英雄保留 1 枚。':'已取消保留最后一枚。'}`:`消耗 ${plan.cost} 把钥匙，预计剩余 ${plan.keys-plan.cost} 把。新掉落不会自动开启。`
   ask(shard?'确认分解英雄碎片':'确认开启战利品',plan.items.map(r=>`<div class="dk-review-line">${label(r.name,`库存 ${r.count} → ${r.count-r.n}`)}<b>× ${r.n}</b></div>`).join('')+
    `<p>${brief}</p><p class="warn">操作不可撤销。停止只能取消尚未提交的项目。</p>`,(shard?'分解 ':'开启 ')+plan.total+(shard?' 枚':' 个'),()=>run(c,async progress=>{
     let done=0;const drops=new Map()
     try{
       await c.service.craft(plan,(item,n,added,redeemed)=>{
         done+=n;progress(`已核对 ${done} / ${plan.total} · ${item.name}`)
         for(const r of added.length?added:redeemed){
           const t=M.lootName(r.playerLoot),v=M.positive(r.deltaCount)
           if(v)drops.set(t,(drops.get(t)||0)+v)
         }
       })
     }finally{
       c.boxPick.clear();c.shardPick.clear()
       if(valid(c)){
         c.report={title:`${shard?'分解':'开启'}记录 · 已核实 ${done} / ${plan.total}`,items:[...drops]}
         c.loot=await c.service.inventory().catch(()=>null)
       }
     }
     return `已核实 ${done} 项，库存已重新读取。`
   }),true)
 }
 async function run(c,task){
   closePrompt()
   if(!valid(c)||c.busy)return
   if(!allowed()||!guardWrite('工具箱操作')){msg('合规模式下只能查看，未执行操作。',true);return}
   c.validAction=typeof clientActionGuard==='function'?clientActionGuard():allowed
   c.stop=false;c.writing=true;busy(c,true)
   let note='',error=false
   try{note=await task(t=>{if(valid(c))msg(t)})}catch(e){note=detail(e);error=true}
   finally{
     c.writing=false;c.validAction=null
     if(valid(c)){
       busy(c,false)
       if(c.page==='boxes'&&!c.loot){
         $('#dk-intro').innerHTML='';body().innerHTML=blank('未能重新读取库存，请先到客户端核对。');foot(button('refresh','重新读取'))
         note='本批已结束，库存待核实。';error=true
       }else paint(c)
       if(c.page==='rewards')badge(c)
       msg((c.stop?'已停止后续操作。':'')+note,error);c.stop=false
       if(c.report){
         const report=c.report;c.report=null
         ask(report.title,(report.items.length?report.items.map(([name,n])=>`<div class="dk-review-line"><b>${esc(name)}</b><span>× ${n}</span></div>`).join(''):'<p>客户端未返回物品明细，请核对库存。</p>')+`<p>${esc(note)}</p>`,'知道了',closePrompt)
       }
     }
   }
 }
 function reviewFriends(c){
   const target=c.rows.filter(f=>c.chosen.has(f.key)&&canRemove(c,f))
   if(!target.length)return
   const n=target.length
   ask('核对删除名单 · '+n+' 人',target.map(item=>`<div class="dk-review-line">${person(item,item.group+' · 最近对局 '+date(item.last))}${tag(item.duo?'上次同队 '+date(item.duo.last):'同队无记录')}</div>`).join('')+
    `<p class="warn">将从游戏好友中删除以上 ${n} 人。删除后无法撤销，需重新申请添加。</p><label>输入「删除${n}人」确认<input id="dk-phrase" type="text" maxlength="16" autocomplete="off"></label><small id="dk-error" class="warn"></small>`,'确认删除',()=>{
      if(prompt.querySelector('#dk-phrase').value!==`删除${n}人`){prompt.querySelector('#dk-error').textContent='确认文字不一致，未执行。';return}
      return run(c,async progress=>{
        let done=0;c.chosen.clear()
        try{
          for(const item of target){
            if(c.stop||!valid(c))break
            progress(`正在复核 ${done+1} / ${n} · ${item.label}`)
            await c.service.removeFriend(item,c.days,data=>pals(c,data))
            done++;c.changed=true;c.data.list=c.data.list.filter(f=>f.puuid!==item.key)
            if(done<n)await wait(750)
          }
        }catch(e){throw Error(`已核实移除 ${done} 人。${detail(e)}`)}
        finally{c.rows=pals(c)}
        return `已核实移除 ${done} 人。`
      })
   },true)
 }
 function onAction(key){
   const c=ctx
   const [a,k]=key.split(':'),i=Number(k)
   if(a==='close')return close()
   if(a==='back')return closePrompt()
   if(a==='stop')return stop()
   if(a==='refresh')return open(c.page==='boxes'&&c.lootTab==='shard'?'shards':c.page)
   if(!valid(c)||c.busy)return
   if(a==='yes')return accept?.()
   const f=c.rows[i]
   if(a==='manage'||a==='browse'){
     if(c.page!=='friends')return
     c.manage=a==='manage';c.chosen.clear()
     if(c.manage){
       c.savedView={group:c.group,query:c.query,filter:c.filter}
       c.filter='all';c.query='';c.group=''
     }else Object.assign(c,c.savedView||{filter:'all',query:'',group:''})
     showFriends(c);return
   }
   if(a==='focus'&&f){
     c.focusKey=f.key;listFriends(c)
     $('.pf-friend[aria-pressed=true]')?.focus({preventScroll:true})
     msg('备注仅保存在本机。切换好友可以保留草稿。');return
   }
   if(a==='note'&&f&&c.drafts.has(f.key)){
     if(updateFriend(c,f,{note:c.drafts.get(f.key).trim()}))msg('已保存 '+f.label+' 的备注。')
     return
   }
   if(a==='pin'&&f){updateFriend(c,f,{pin:!f.pin});return}
   if(a==='shared'&&f){
     const d=f.duo
     if(!d?.gid||d.server!==c.region||homeGamesOwner!==c.me||
       !homeGamesData.some(g=>String(g.gid)===d.gid&&String(g.platformId||'').toUpperCase()===c.region&&!g.pendingSettlement)||
       !window.PoroMomentStudio?.(d.gid,c.region,null))msg('该场已不在本人战绩中，刷新列表后重试。',true)
     return
   }
   if(!c.manage&&['pickOld','batch','person','review'].includes(a))return
   if(a==='filter'){c.filter=k;c.chosen.clear();listFriends(c)}
   if(a==='pickOld'){
     const rows=c.visible.map(j=>c.rows[j]).filter(x=>canRemove(c,x))
     const clear=rows.every(x=>c.chosen.has(x.key))
     c.chosen=new Set(clear?[]:rows.map(x=>x.key));listFriends(c)
     if(!rows.length)msg('当前没有可整理项，请先查询最近对局。')
   }
   if(a==='lock')updateFriend(c,f,{protect:!f.protect})
   if(a==='person')return detailFriend(c,f)
   if(a==='review')return reviewFriends(c)
   if(a==='scan'||a==='batch')return scan(c,a==='scan'?[i]:[...c.visible])
   if(a==='wait'){
     if(waits.has(f.key)){waits.delete(f.key);msg('已取消提醒。')}
     else{waits.set(f.key,{me:c.me,region:c.region,label:f.label,until:Date.now()+2*3600000});msg('仅在本次运行中提醒一次，两小时后失效，不会自动邀请。')}
     listFriends(c)
   }
   if(a==='invite')ask('邀请好友',`<div class="dk-review-line">${person(f,'将向该好友发送当前房间的邀请。')}</div>`,'发送邀请',()=>run(c,async()=>{await c.service.invite(f);return '已提交房间邀请。'}))
   if(a==='rewardTab'){c.rewardTab=k;showRewards(c)}
   if(a==='pickRewards'){
     const ready=c.rows.filter(r=>r.kind==='ready'&&!pending(c,r))
     c.chosen=new Set(ready.every(r=>c.chosen.has(r.key))?[]:ready.map(r=>r.key));showRewards(c)
   }
   if(a==='verify')return verify(c)
   if(a==='choose')return choose(c,f)
   if(a==='rewardReview')return reviewRewards(c,c.rows.filter(r=>c.chosen.has(r.key)&&r.kind==='ready'&&!pending(c,r)).map(r=>({r,picked:r.options})))
   if(a==='lootTab'){c.lootTab=k;body().scrollTop=0;showLoot(c)}
   if(a==='allLoot'||a==='noneLoot'){
     const map=picks(c);map.clear()
     let keys=c.loot.keys
     if(a==='allLoot')for(const r of lootRows(c)){
       let n=maxQty(c,r)
       if(r.key){n=Math.min(n,keys);keys-=n}
       if(n)map.set(r.id,n)
     }
     showLoot(c)
   }
   if(['less','more','max'].includes(a)){
     const row=lootRows(c)[i],map=picks(c),max=maxQty(c,row)
     const n=a==='max'?max:(map.get(row.id)||0)+(a==='less'?-1:1)
     map.set(row.id,Math.min(max,Math.max(0,n)));showLoot(c)
   }
   if(a==='lootReview')return reviewLoot(c)
 }
 function handle(e){
   const b=e.target.closest('[data-act]')
   if(!b||b.disabled)return
   e.stopPropagation()
   try{Promise.resolve(onAction(b.dataset.act)).catch(error=>msg(detail(error),true))}catch(error){msg(detail(error),true)}
 }
 dialog.addEventListener('click',handle);prompt.addEventListener('click',handle)
 dialog.addEventListener('input',e=>{
   const c=ctx,n=e.target
   if(!valid(c)||c.busy)return
   if(['dk-days','dk-group','dk-search'].includes(n.id)){
     if(c.manage)c.days=+value('#dk-days')
     c.group=value('#dk-group');c.query=value('#dk-search');c.chosen.clear();listFriends(c)
   }
   if(n.id==='pf-note'){
     const f=c.rows.find(r=>r.key===c.focusKey)
     if(!f)return
     if(n.value===f.note)c.drafts.delete(f.key);else c.drafts.set(f.key,n.value)
     $('.pf-person-detail [data-act^="note:"]').disabled=!c.drafts.has(f.key)
     friendFoot(c)
   }
   if(n.dataset.friend!==undefined){
     const f=c.rows[+n.dataset.friend]
     if(n.checked&&canRemove(c,f))c.chosen.add(f.key);else c.chosen.delete(f.key)
     friendFoot(c)
   }
   if(n.dataset.prize!==undefined){
     const r=c.rows[+n.dataset.prize]
     if(n.checked&&r.kind==='ready'&&!pending(c,r))c.chosen.add(r.key);else c.chosen.delete(r.key)
     rewardFoot(c)
   }
   if(n.id==='dk-keep'){c.keep=n.checked;c.shardPick.clear();showLoot(c)}
   if(n.dataset.qty!==undefined){
     const row=lootRows(c)[+n.dataset.qty],v=Math.min(maxQty(c,row),M.positive(n.value))
     if(n.value!=='')n.value=v
     picks(c).set(row.id,v);lootFoot(c)
   }
 })
 dialog.addEventListener('cancel',e=>{e.preventDefault();close()})
 prompt.addEventListener('cancel',e=>{e.preventDefault();closePrompt()})
 window.addEventListener('keydown',e=>{
   if(!dialog.open||e.key!=='Escape'||document.querySelector('#mt-studio[open]'))return
   e.preventDefault();e.stopImmediatePropagation()
   if(prompt.open)closePrompt();else close()
 },true)
 document.addEventListener('click',e=>{
   const el=e.target.closest('[data-desk-open]')
   if(!el)return
   e.preventDefault();e.stopPropagation();open(el.dataset.deskOpen)
 },true)
 // Use already subscribed events only. No polling of a friend's activity or automatic invite.
 window.lolAPI?.onLcuEvent?.(({uri,data,eventType})=>{
   if(!waits.size||eventType==='Delete'||!/^\/lol-chat\/v1\/friends(?:\/[^/]+)?$/.test(uri))return
   const updates=Array.isArray(data)?data:[data]
   const scope=identity()
   for(const [key,sub] of waits){
     if(sub.me!==scope.me||sub.region!==scope.region||Date.now()>sub.until){waits.delete(key);continue}
     const f=updates.find(r=>r?.puuid===key)
     if(!f||M.state(f)!=='在线')continue
     waits.delete(key)
     window.lolAPI?.notify?.('好友已结束对局',sub.label+' 已在线，可在好友工具中邀请。')
     if(ctx?.page==='friends'&&ctx.data&&!ctx.busy&&!prompt.open&&valid(ctx)){
       const old=ctx.data.list.find(r=>r.puuid===key)
       if(old)Object.assign(old,f)
       ctx.rows=pals(ctx);listFriends(ctx);msg(sub.label+' 已在线，请确认后邀请。')
     }
   }
 })
 // Clear the small count as soon as another account takes over.
 setInterval(()=>{
   if(badgeOwner&&!same(badgeOwner)){badge(null);badgeOwner=null}
   if(!waits.size)return
   const cur=identity();let changed=false
   for(const [k,w] of waits)if(cur.me!==w.me||cur.region!==w.region||Date.now()>=w.until){waits.delete(k);changed=true}
   if(changed&&ctx?.page==='friends'&&valid(ctx)&&!ctx.busy&&ctx.data&&!prompt.open)listFriends(ctx)
 },2000)
 window.PoroDesk={open}
})();
