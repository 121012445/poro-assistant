'use strict';
(function(root,create){
 if(typeof module==='object'&&module.exports)module.exports=create(require('./desk-model'))
 else root.PoroDeskRewards=create(root.PoroDeskModel)
})(globalThis,({arr,id,str,time,positive})=>{
 function options(list,type){
   const grouped=new Map()
   for(const x of arr(list)){
     if(!x||x.rewardFulfilled||x.rewardGroupSelected)continue
     const key=id(type==='mission'?x.rewardGroup:x.id)
     const name=str(x.localizations?.title||x.description||x.rewardName||x.name||x.itemType||x.rewardType)
     if(!key||!name)return []
     const text=name+(positive(x.quantity)>1?' × '+x.quantity:'')
     grouped.set(key,[...(grouped.get(key)||[]),text])
   }
   return [...grouped].map(([key,names])=>({key,name:names.join('、')}))
 }
 function rows({grants,missions,events,grantsUnavailable=false}){
   const result=[],groups=new Map()
   function push(r,cfg){
     const len=r.options.length
     const min=positive(cfg?.minSelectionsAllowed??cfg?.selectMinGroupCount)||1
     const max=positive(cfg?.maxSelectionsAllowed??cfg?.selectMaxGroupCount)||1
     if(!r.id||!len||min>len||max<min||max>len||r.end&&r.end<=Date.now())r.block=r.block||'请在客户端核对'
     r.min=min;r.max=max;r.key=r.type+':'+r.id
     r.kind=r.block?'hold':len>1?'choice':'ready'
     r.signature=JSON.stringify([r.key,r.group,r.options,r.min,r.max,r.count,r.end,r.block,r.name])
     result.push(r)
   }
   for(const x of arr(grants)){
     if(x?.info?.status!=='PENDING_SELECTION')continue
     const g=x.rewardGroup||{},group=id(g.id),key=id(x.info.id),opts=options(g.rewards,'grant')
     const r={type:'grant',id:key,group,source:'奖励组',name:str(g.localizations?.title)||'待领取奖励',end:time(x.info.expirationDate),
       options:opts,block:!group||g.active===false||x.info.rewardGroupId&&String(x.info.rewardGroupId)!==group||opts.length!==arr(g.rewards).length?'请在客户端确认奖励组':''}
     push(r,g.selectionStrategyConfig)
     if(group)groups.set(group,r)
   }
   for(const m of arr(missions)){
     if(!m||(m.status!=='SELECT_REWARDS'&&!(m.status==='COMPLETED'&&m.claimable===true)))continue
     const opts=options(m.rewards,'mission')
     push({type:'mission',id:id(m.id),source:'任务',name:str(m.title||m.name||m.description)||'任务奖励',
       end:time(m.claimEndTime||m.endTime),options:opts,block:opts.length?'':'请在客户端查看奖品'},m.rewardStrategy)
   }
   for(const ev of arr(events)){
     const count=positive(ev.count)
     if(!count)continue
     const lines=arr(ev.tracks).map(t=>arr(t.rewardOptions).filter(o=>o.state==='Unselected'&&!o.selected)).filter(v=>v.length)
     const opts=lines.flat(),overlaps=opts.filter(o=>groups.has(id(o.rewardGroupId)))
     for(const o of overlaps)groups.get(id(o.rewardGroupId)).source='奖励组 · 活动中心'
     if(overlaps.length===count&&opts.length===count)continue
     const safe=!grantsUnavailable&&ev.complete&&opts.length===count&&lines.length===count&&opts.every(o=>id(o.rewardGroupId)&&str(o.rewardName))&&!overlaps.length
     const text=opts.filter(o=>!groups.has(id(o.rewardGroupId))).map(o=>str(o.rewardName)).filter(Boolean).join('、')
     push({type:'event',id:id(ev.id),source:'活动中心',name:ev.name||'活动通行证',end:time(ev.end),count,
       options:[{key:opts.map(o=>id(o.rewardGroupId)).sort().join('|'),name:text||`待核对 ${count} 项`}],
       block:safe?'':grantsUnavailable?'奖励组暂不可用，无法核对自选项':overlaps.length?'与奖励组部分重叠，领取后刷新':'明细不全或需自选，请到客户端领取'})
   }
   const seen=new Set()
   for(const r of result){
     if(seen.has(r.key))for(const other of result.filter(x=>x.key===r.key)){other.block='记录编号重复，请在客户端确认';other.kind='hold'}
     seen.add(r.key)
   }
   return result.sort((a,b)=>(a.end||Infinity)-(b.end||Infinity))
 }
 function request(r,picked){
   const choices=[...new Set(picked)]
   if(!id(r.id)||r.block||!['choice','ready'].includes(r.kind)||choices.length<r.min||choices.length>r.max||!choices.every(k=>r.options.some(o=>o.key===k)))throw Error('请重新选择奖励')
   if(r.type==='grant'&&id(r.group))return ['POST',`/lol-rewards/v1/grants/${r.id}/select`,{grantId:r.id,rewardGroupId:r.group,selections:choices}]
   if(r.type==='mission')return ['PUT',`/lol-missions/v1/player/${r.id}`,{rewardGroups:choices}]
   if(r.type==='event'&&r.kind==='ready')return ['POST',`/lol-event-hub/v1/events/${r.id}/reward-track/claim-all`]
   throw Error('无法确认领取方式')
 }
 return {rows,request}
})
