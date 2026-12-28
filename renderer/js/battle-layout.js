'use strict';
(()=>{
  const box=document.createElement('dialog');
  box.id='pf-layout';box.className='pf-dialog';box.setAttribute('aria-labelledby','pf-layout-title');
  const range=(id,name,min,max)=>`<label class="pf-range">${name}<output id="pf-${id}-value"></output>
    <input aria-label="${name}" id="pf-${id}" type="range" min="${min}" max="${max}" step="5"></label>`;
  box.innerHTML=`<header><div><h2 id="pf-layout-title">浮窗试摆</h2><small>对局战报 · 应用后在对局中生效</small></div><button data-opt="close">关闭</button></header>
  <div class="pf-adjust">
   <div class="pf-options">
     <strong>穿透时的样式</strong>
     <div class="pf-seg"><button data-opt="compact">速览</button><button data-opt="full">完整</button></div>
     <strong>浮窗位置</strong>
     <div class="pf-seg"><button data-opt="left">靠左</button><button data-opt="right">靠右</button></div>
     ${range('zoom','缩放',75,150)}
     ${range('opacity','背景不透明度',45,100)}
     <small>拖动右侧浮窗可定位。开启交互时临时展开完整战报。</small>
   </div>
   <div class="pf-scene">
     <div class="pf-field" aria-hidden="true">
       <div class="pf-zone"></div><div class="pf-mini-map"></div><div class="pf-skillbar"></div><div class="pf-clock">14:32</div>
     </div>
     <div class="pf-model">
       <div class="pf-window-head"><b>P　对局战报</b><span id="pf-layout-hint"></span></div>
       <div class="pf-sample-brief"><div>本局关注<b>冬夜 · 下路</b></div><div>手动计时<b>闪现　01:18</b></div><div>下一件<b>中娅沙漏</b></div></div>
       <div class="pf-sample-full">
        <div class="pf-views"><b>阵容</b><span>战绩</span><span>出装</span><span>技能计时</span></div>
        <div class="pf-sample-gold">14:32　　领先 7%　　　装备价值 28,211 ∶ 26,304</div>
        <div class="pf-rosters">${[['蓝方','临风','夜航','北屿','山海','晴天'],['红方','雾灯','海月','青山','冬夜','照夜云']].map((names,i)=>`<div><b>${names[0]}</b>${names.slice(1).map((n,j)=>`<div><i>${n[0]}</i><span>${n}</span><b>${[60,50,70,40,60][(i+j)%5]}%</b></div>`).join('')}</div>`).join('')}</div>
        <div class="pf-sample-cd"><b>技能计时</b>${['雾灯','海月','青山','冬夜','照夜云'].map((n,i)=>`<div><span>${n}</span><b>闪现　${i===3?'01:18':'就绪'}</b><span>引燃　就绪</span><span>R　就绪</span></div>`).join('')}</div>
       </div>
     </div>
     <small>模拟画面 · 位置与大小按比例示意</small>
   </div>
  </div>
  <footer><button data-opt="reset">恢复默认</button><button data-opt="undo">还原上次布局</button>
   <span class="pf-status" role="status"></span><button class="pf-primary" data-opt="apply">应用布局</button></footer>`;
  document.body.append(box);
  const q=s=>box.querySelector(s),scene=q('.pf-scene'),model=q('.pf-model'),status=q('.pf-status');
  const defaults={zoom:100,opacity:100,x:null,y:null,compact:false};
  let saved=null,state={...defaults},drag=null,revision=0,writing=false;
  const clamp=x=>Math.max(0,Math.min(1,x));
  function paint(){
    const w=scene.clientWidth,h=scene.clientHeight;
    const k=Math.min(w/1280,h/720)*state.zoom/100;
    const z=Math.min(w/400,h/560,k);
    const dw=w-400*z,dh=h-(state.compact?184:560)*z;
    model.style.setProperty('--pf-alpha',state.opacity/100);
    model.style.transform='scale('+z+')';
    model.style.left=(state.x==null?Math.max(0,dw-16*z):state.x*dw)+'px';
    model.style.top=dh*(state.y??.5)+'px';
    model.classList.toggle('small',state.compact);
    for(const k of ['zoom','opacity']){
      q('#pf-'+k).value=state[k];q('#pf-'+k+'-value').textContent=state[k]+'%';
    }
    for(const [name,on] of Object.entries({compact:state.compact,full:!state.compact,left:state.x!=null&&state.x<.12,right:state.x==null||state.x>.88}))
      q('[data-opt="'+name+'"]').setAttribute('aria-pressed',String(on));
    q('[data-opt="apply"]').disabled=!saved||writing;
    q('[data-opt="undo"]').disabled=!saved||writing;
  }
  async function load(){
    const v=++revision;saved=null;state={...defaults};status.textContent='读取布局…';paint();
    try{
      const value=await window.lolAPI.battlePreferences();
      if(v!==revision||!box.open)return;
      if(!value||!Number.isFinite(value.zoom))throw Error();
      saved={...defaults,...value};state={...saved};status.textContent='仅预览，尚未更改';paint();
    }catch{if(v===revision)status.textContent='当前仅可预览，暂时无法读取布局。'}
  }
  function open(){
    if(box.open)return;
    q('#pf-layout-hint').textContent=(typeof hkCurrentCombo==='function'?hkCurrentCombo('f11'):'F11')+' 交互';
    box.showModal();load();
  }
  function close(){if(!writing){revision++;drag=null;box.close()}}
  const observer=new ResizeObserver(()=>{if(box.open)paint()});observer.observe(scene);
  model.addEventListener('pointerdown',e=>{
    if(e.button!==0||writing)return;
    const rect=model.getBoundingClientRect();drag={id:e.pointerId,x:e.clientX-rect.left,y:e.clientY-rect.top};
    model.setPointerCapture(e.pointerId);
  });
  model.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId||writing)return;
    const b=scene.getBoundingClientRect(),p=model.getBoundingClientRect();
    state.x=clamp((e.clientX-b.left-drag.x)/Math.max(1,scene.clientWidth-p.width));
    state.y=clamp((e.clientY-b.top-drag.y)/Math.max(1,scene.clientHeight-p.height));
    paint();
  });
  model.onlostpointercapture=()=>{drag=null};
  box.oninput=e=>{if(!writing){const k=e.target.id.slice(3);if(['zoom','opacity'].includes(k))state[k]=e.target.valueAsNumber;paint()}};
  box.onclick=async e=>{
    const action=e.target.closest('[data-opt]')?.dataset.opt;
    if(!action||writing)return;
    if(action==='close')return close();
    if(action==='reset')state={...defaults};
    if(action==='undo'&&saved)state={...saved};
    if(action==='left'||action==='right'){state.x=action==='left'?.025:.975;state.y=.5}
    if(action==='compact'||action==='full')state.compact=action==='compact';
    if(action==='apply'&&saved){
      writing=true;paint();q('.pf-adjust').inert=true;
      try{
        const result=await window.lolAPI.battlePreferences({...state},saved);
        if(result?.changed){
          await load();status.textContent='布局已在局内变更，已重新读取。';return;
        }
        if(!result||!Number.isFinite(result.zoom))throw Error();
        saved={...defaults,...result};state={...saved};status.textContent='布局已保存';
        window.showToast?.('已应用战报布局','positive');
      }catch{status.textContent='保存失败，原布局未改变。'}
      finally{writing=false;q('.pf-adjust').inert=false;paint()}
      return;
    }
    status.textContent=saved?'仅预览，尚未更改':'当前仅可预览';paint();
  };
  box.oncancel=e=>{e.preventDefault();close()};
  window.addEventListener('keydown',e=>{if(box.open&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close()}},true);
  document.addEventListener('click',e=>{if(e.target.closest('[data-pf-preview]'))open()});
  window.PoroBattle={open};
})();
