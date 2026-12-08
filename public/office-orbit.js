// A local strategy/agent visualization, not a trading feed. All coordinates
// originate here or from allowlisted role statuses; no I/O or event replay.
const TAU=2*Math.PI, MAX_ROLES=12, FRAME_MS=1000/30, PIXEL_LIMIT=1050000;
const TURN_SECONDS=Object.freeze({turbo:2,fast:4,slow:10});
export const orbitTurnSeconds=mode=>Object.hasOwn(TURN_SECONDS,mode)?TURN_SECONDS[mode]:TURN_SECONDS.fast;
const states={
  idle:{label:'대기',color:'#b5965c'},
  active:{label:'진행',color:'#ffd98e'},
  review:{label:'검토',color:'#f3a75f'},
  complete:{label:'완료',color:'#b9d5ba'},
  blocked:{label:'차단',color:'#f39284'},
};
const example=[
  {id:'data',label:'시장 자료',status:'idle'},
  {id:'signals',label:'신호 검사',status:'idle'},
  {id:'risk',label:'위험 검산',status:'idle'},
  {id:'decision',label:'결과 기록',status:'idle'},
];
const clip=(v,a,b)=>Math.max(a,Math.min(b,v));
const clampText=(s,n)=>typeof s==='string'?[...s.slice(0,n*2).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'')].slice(0,n).join('').trim():'';
export function normalizeOrbitRoles(rows){
  if(!Array.isArray(rows))return [];
  const roles=[],seen=new Set();
  // Bounds apply even when the caller sends a sparse or malformed array.
  for(let i=0;i<Math.min(rows.length,MAX_ROLES);i++){
    const row=rows[i];if(!row||typeof row!=='object')continue;
    const id=clampText(row.id,48),label=clampText(row.label,24);
    if(!/^[a-z0-9_-]+$/i.test(id)||!label||seen.has(id))continue;
    const status=typeof row.status==='string'&&Object.hasOwn(states,row.status)?row.status:'idle';
    seen.add(id);roles.push({id,label,status});
  }
  return roles;
}

// Rotated model-space points projected onto the screen, with a true depth
// value used for attenuation and occlusion ordering. No scene graph/GL assets.
const ring=(n,r,height=0,tilt=0,axis=0)=>{
  const out=new Float32Array(n*3),st=Math.sin(tilt),ct=Math.cos(tilt),sa=Math.sin(axis),ca=Math.cos(axis);
  for(let i=0;i<n;i++){
    const t=i/n*TAU,x=r*Math.cos(t),z=r*Math.sin(t),y=height*ct-z*st,d=height*st+z*ct;
    out[3*i]=x*ca+d*sa;out[3*i+1]=y;out[3*i+2]=d*ca-x*sa;
  }
  return out;
};
const wires=[
  ...[-.81,-.57,-.29,0,.29,.57,.81].map(y=>ring(72,Math.sqrt(1-y*y),y)),
  ...Array.from({length:8},(_,i)=>ring(72,1,0,Math.PI/2,i*Math.PI/8)),
];
const inner=[ring(64,.72,0,1.03,-.71),ring(64,.46,0,.44,.91)];
const outer=[
  ring(88,1.20,0,.74,-.40),ring(88,1.29,0,-.37,-.97),ring(88,1.40,0,.47,1.22),
];
const motes=(()=>{
  const out=new Float32Array(72*3);
  for(let i=0;i<72;i++){
    const y=1-2*(i+.5)/72,a=i*2.39996323,r=Math.sqrt(1-y*y),d=i%9===0?1:.89+.048*(i%3);
    out[3*i]=r*Math.cos(a)*d;out[3*i+1]=y*d;out[3*i+2]=r*Math.sin(a)*d;
  }
  return out;
})();
// Connect neighbouring nodes on the existing 3D shell. Build topology once.
const shellEdges=[];
for(let i=0;i<motes.length;i+=3){
  for(let j=i+3;j<motes.length;j+=3){
    const distance=(motes[i]-motes[j])**2+(motes[i+1]-motes[j+1])**2+(motes[i+2]-motes[j+2])**2;
    if(distance<.185)shellEdges.push([i,j]);
  }
}
function drawShell(ctx,points,front){
  ctx.beginPath();
  for(const [i,j] of shellEdges){
    if((points[i+2]+points[j+2]>0)!==front)continue;
    ctx.moveTo(points[i],points[i+1]);ctx.lineTo(points[j],points[j+1]);
  }
  ctx.strokeStyle=front?'#f4cf694f':'#e0b84822';ctx.lineWidth=.8;ctx.stroke();
}
const orbits=[...wires,...inner,...outer],outerStart=wires.length+inner.length;
const buffer=()=>({
  tracks:orbits.map(path=>new Float32Array(path.length)),
  marker:new Float32Array(MAX_ROLES*3),motes:new Float32Array(motes.length),
});
function project(out,model,ca,sa,cb,sb,cx,cy,scale){
  for(let j=0;j<model.length;j+=3){
    const vx=model[j],vy=model[j+1],vz=model[j+2];
    const x=vx*ca+vz*sa,d=vz*ca-vx*sa,z=vy*sb+d*cb;
    const f=scale*(3.7/(3.7-z));
    out[j]=cx+x*f;out[j+1]=cy-(vy*cb-d*sb)*f;out[j+2]=z;
  }
}
function strokes(ctx,tracks,start,end,threshold){
  ctx.beginPath();
  for(let k=start;k<end;k++){
    const p=tracks[k];let pen=false;
    for(let i=0;i<p.length;i+=3){
      const next=(i+3)%p.length;
      if((p[i+2]+p[next+2]>=0)!==threshold){pen=false;continue;}
      if(!pen)ctx.moveTo(p[i],p[i+1]);
      ctx.lineTo(p[next],p[next+1]);pen=true;
    }
  }
  ctx.stroke();
}
function dots(ctx,xyz,size,visible){
  ctx.beginPath();
  for(let i=0;i<xyz.length;i+=3){
    if((xyz[i+2]>=0)!==visible)continue;
    const x=xyz[i],y=xyz[i+1],r=Math.max(.52,size*(1+xyz[i+2]*.32));
    ctx.moveTo(x+r,y);ctx.arc(x,y,r,0,TAU);
  }
  ctx.fill();
}
// Extrude a pixel silhouette. The same outline supplies both caps and the side walls.
const outline = [
  [-6,4],[6,4],[6,1],[8,1],[8,-1],[6,-1],[6,-3],
  [5,-3],[5,-5],[4,-5],[4,-3],[2,-3],[2,-5],[1,-5],[1,-3],
  [-1,-3],[-1,-5],[-2,-5],[-2,-3],[-4,-3],[-4,-5],[-5,-5],[-5,-3],[-6,-3],
  [-6,-1],[-8,-1],[-8,1],[-6,1],
];
const layer = depth => outline.map(([u,v])=>[u*.092,(v+.6)*.092,depth]);
const front=layer(.235),back=layer(-.235);
const mask = (u,v,width,height) => [[u,v],[u+width,v],[u+width,v-height],[u,v-height]]
  .map(([x,y])=>[x*.092,(y+.6)*.092,.235]);
const eyes=[mask(-4.5,2.6,1.15,1.65),mask(3.35,2.6,1.15,1.65)];
const facets=outline.map(([u,v],i)=>{
  const j=(i+1)%outline.length,[nextU,nextV]=outline[j];
  const nx=v-nextV,ny=nextU-u,length=Math.hypot(nx,ny);
  return {points:[front[i],front[j],back[j],back[i]],nx:nx/length,ny:ny/length,
    x:(front[i][0]+front[j][0])/2,y:(front[i][1]+front[j][1])/2};
});

function drawMascot(ctx,x,y,r,angle){
  const yaw=angle+.23, ca=Math.cos(yaw),sa=Math.sin(yaw),cb=.96,sb=.28;
  function face(points,fill){
    ctx.beginPath();
    for(let i=0;i<points.length;i++){
      const [u,v,d]=points[i],side=u*ca+d*sa,depth=d*ca-u*sa;
      const scale=r*3.7/(3.7-v*sb-depth*cb);
      const px=x+side*scale,py=y-(v*cb-depth*sb)*scale;
      if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
    }
    ctx.closePath();ctx.fillStyle=fill;ctx.fill();
  }
  const cap=ca>=0?front:back;
  face(ca>=0?back:front,'#ba682b');
  const walls=facets.filter(f=>-f.nx*sa*cb+f.ny*sb>0)
    .sort((a,b)=>(a.y-b.y)*sb-(a.x-b.x)*sa*cb);
  for(const f of walls){
    const sideLight=f.nx*ca;
    face(f.points,f.ny>0?'#ffe2a3':f.ny<0?'#8f431f':sideLight<0?'#d99146':'#ad5a31');
  }
  face(cap,ca>=0?'#f2a366':'#d99252');
  if(ca>0){for(const eye of eyes)face(eye,'#291d16');}
}

function draw({ctx,width:w,height:h,dpr,bg,coreGlow,frame,rolePoints,roles,angle}){
  const x=w*.5,y=h*.50,r=Math.min(w,h)*.319,a=angle,b=.37;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
  const ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
  const {tracks,marker,motes:star}=frame;
  for(let i=0;i<orbits.length;i++)project(tracks[i],orbits[i],ca,sa,cb,sb,x,y,r);
  project(star,motes,ca,sa,cb,sb,x,y,r);project(marker,rolePoints,ca,sa,cb,sb,x,y,r);
  ctx.lineWidth=.75;
  ctx.strokeStyle='#72502378';strokes(ctx,tracks,0,outerStart,false);
  ctx.strokeStyle='#80683b76';strokes(ctx,tracks,outerStart,tracks.length,false);
  drawShell(ctx,star,false);
  ctx.fillStyle='#b498579a';dots(ctx,star,1.0,false);

  ctx.fillStyle=coreGlow;
  ctx.fillRect(x-r*.8,y-r*.8,r*1.6,r*1.6);
  // Rear tracks sit behind the solid icon. Foreground arcs pass in front of it.
  drawMascot(ctx,x,y,r,a);
  drawShell(ctx,star,true);
  ctx.fillStyle='#efba5938';dots(ctx,star,3.2,true);
  ctx.fillStyle='#ffe399';dots(ctx,star,1.22,true);
  ctx.strokeStyle='#d3a94d72';strokes(ctx,tracks,0,wires.length,true);
  ctx.strokeStyle='#f1bd619a';strokes(ctx,tracks,wires.length,outerStart,true);
  ctx.strokeStyle='#e9c762d4';strokes(ctx,tracks,outerStart,tracks.length,true);
  // Brighter hand-drawn segments pick out the rings' leading edges. They are
  // decorative geometry, not orders, signals, or synthesized role messages.
  ctx.lineWidth=1.25;ctx.strokeStyle='#ffca76e3';ctx.lineCap='round';ctx.beginPath();
  for(let i=0;i<outer.length;i++){
    const path=tracks[outerStart+i],n=path.length/3;
    const start=(Math.floor(a/TAU*n)+n+i*29)%n;
    for(let j=0;j<9;j++){
      const offset=((start+j)%n)*3;
      if(j===0)ctx.moveTo(path[offset],path[offset+1]);else ctx.lineTo(path[offset],path[offset+1]);
    }
  }
  ctx.stroke();ctx.lineCap='butt';
  // Small bounded halos and leader lines. No blur buffers or extra layers.
  // Numbers refer only to the semantic, accessible role list below.
  const compact=w<430;
  for(const visible of [false,true]){
    for(let i=0;i<roles.length;i++){
      const j=i*3,z=marker[j+2];if((z>=0)!==visible)continue;
      const [mx,my]=[marker[j],marker[j+1]],c=states[roles[i].status].color,size=roles[i].status==='idle'?1.7:2.7;
      ctx.fillStyle=c;ctx.globalAlpha=visible?.22:.09;ctx.beginPath();ctx.arc(mx,my,size*2.7,0,TAU);ctx.fill();
      ctx.globalAlpha=visible?1:.52;ctx.beginPath();ctx.arc(mx,my,size,0,TAU);ctx.fill();
      ctx.globalAlpha=1;
      if(!visible||compact||i>=8)continue;
      const direction=mx>=x?1:-1,nx=clip(mx+direction*(24+(i%3)*8),24,w-24),ny=clip(my+(my>=y?1:-1)*13,16,h-16);
      ctx.lineWidth=.65;ctx.strokeStyle='#d0aa6688';ctx.beginPath();ctx.moveTo(mx,my);ctx.lineTo(nx-direction*10,ny);ctx.lineTo(nx,ny);ctx.stroke();
      ctx.font='10px ui-monospace, monospace';ctx.fillStyle='#e9cc96';ctx.textBaseline='middle';
      ctx.textAlign=direction===1?'left':'right';ctx.fillText(String(i+1).padStart(2,'0'),nx+direction*4,ny);
    }
  }
}

export function mountOfficeOrbit(host,{win=host?.ownerDocument?.defaultView,preferences={}}={}){
  if(!host?.ownerDocument||!win)return {update(){},dispose(){}};
  const doc=host.ownerDocument,el=(tag,cls,text)=>{const n=doc.createElement(tag);n.className=cls;if(text)n.textContent=text;return n;};
  const root=el('section','md-orbit');root.setAttribute('aria-label','에이전트 상태 3D 시각화');
  const header=el('header','md-orbit-head'),intro=el('div','md-orbit-intro');
  const title=el('h3','md-orbit-title','클로드 코드 · 3D 궤도'),qualifier=el('p','md-orbit-source','시각화 예시 · 실제 주문이나 수익률이 아님');
  const toggle=el('button','md-orbit-motion','회전 일시정지');toggle.type='button';
  const controls=el('div','md-orbit-controls'),speedLabel=el('label','md-orbit-speed-label');
  const speed=el('select','md-orbit-speed');speed.setAttribute('aria-label','회전 속도');
  for(const [value,text] of [['fast','빠르게 · 4초'],['turbo','고속 · 2초'],['slow','천천히 · 10초']]){
    const option=el('option','',text);option.value=value;speed.append(option);
  }
  speed.value=Object.hasOwn(TURN_SECONDS,preferences.speed)?preferences.speed:'fast';
  speedLabel.append(speed);controls.append(speedLabel,toggle);
  intro.append(title,qualifier);header.append(intro,controls);
  const image=el('div','md-orbit-image'),canvas=el('canvas','md-orbit-view');
  canvas.setAttribute('aria-hidden','true');image.append(canvas);
  const legend=el('ul','md-orbit-roles');legend.setAttribute('aria-label','에이전트 역할 상태');
  root.append(header,image,legend);host.append(root);
  let ctx;try{ctx=canvas.getContext('2d',{alpha:false});}catch{}
  const frame=buffer();
  const rolePoints=new Float32Array(MAX_ROLES*3);
  const motion=win.matchMedia?.('(prefers-reduced-motion: reduce)');
  let width=0,height=0,dpr=1,displayDpr=0,densityQuery,bg,coreGlow,request=0,last=0,angle=-.84,stopped=false,manualPause=preferences.paused===true,
    checked=!win.IntersectionObserver,roles=[],identity='',dirty=true,measure=true;
  let rate=TAU/orbitTurnSeconds(speed.value);
  if(!ctx){image.hidden=true;controls.hidden=true;}
  function labelButton(){
    toggle.disabled=Boolean(motion?.matches);speed.disabled=toggle.disabled;
    toggle.textContent=motion?.matches?'회전 꺼짐 · 기기 설정':manualPause?'회전 시작':'회전 일시정지';
    root.dataset.motion=motion?.matches?'reduced':manualPause?'paused':'playing';
  }
  function rebuild(next){
    roles=next;
    const children=roles.map((role,i)=>{
      const li=el('li','md-orbit-role');li.dataset.status=role.status;
      const no=el('span','md-orbit-index',String(i+1).padStart(2,'0')),name=el('span','md-orbit-name',role.label),
        status=el('span','md-orbit-state',states[role.status].label);
      no.setAttribute('aria-hidden','true');name.title=role.label;li.append(no,name,status);
      const y=.74*(1-2*(i+.5)/roles.length),x=Math.sqrt(1-y*y)*Math.cos(i*2.39996+.38),z=Math.sqrt(1-y*y)*Math.sin(i*2.39996+.38);
      rolePoints.set([x,y,z],i*3);
      return li;
    });
    legend.replaceChildren(...children);
  }
  // A window can move to another display without changing the CSS box. A
  // resolution query wakes paused canvases; active frames also check DPR on
  // browsers that omit both a resize and a media-query event.
  const currentDpr=()=>Number(win.devicePixelRatio)||1;
  function dimensions(){
    if(!ctx)return false;
    const w=image.clientWidth,h=image.clientHeight;
    if(w<1||h<1)return false;
    const density=currentDpr();
    if(displayDpr!==density){
      densityQuery?.removeEventListener?.('change',resize);
      displayDpr=density;densityQuery=win.matchMedia?.(`(resolution: ${density}dppx)`);
      densityQuery?.addEventListener?.('change',resize);
    }
    const next=clip(density,1,2);
    const ratio=Math.min(next,Math.sqrt(PIXEL_LIMIT/(w*h)),2048/w,2048/h);
    if(w!==width||h!==height||ratio!==dpr){
      width=w;height=h;dpr=ratio;
      canvas.width=Math.max(1,Math.floor(w*ratio));canvas.height=Math.max(1,Math.floor(h*ratio));
      bg=ctx.createRadialGradient(w*.5,h*.52,0,w*.5,h*.52,Math.max(w,h)*.71);
      bg.addColorStop(0,'#2b1c0f');bg.addColorStop(.42,'#14110d');bg.addColorStop(1,'#090b0d');
      const r=Math.min(w,h)*.319;
      coreGlow=ctx.createRadialGradient(w*.5,h*.5,0,w*.5,h*.5,r*.74);
      coreGlow.addColorStop(0,'#ffdc7688');coreGlow.addColorStop(.62,'#daa83142');coreGlow.addColorStop(1,'#aa841900');
      dirty=true;
    }
    return true;
  }
  const canDraw=()=>!stopped&&ctx&&checked&&!doc.hidden;
  const rotates=()=>!manualPause&&!motion?.matches;
  const cancel=()=>{if(request)win.cancelAnimationFrame(request);request=0;last=0;};
  const ready=()=>{
    if(!canDraw()){cancel();return;}
    if(!request&&(dirty||rotates()))request=win.requestAnimationFrame(step);
  };
  function step(t){
    request=0;
    if(!canDraw()||((measure||displayDpr!==currentDpr())&&!dimensions())){last=0;return;}
    measure=false;
    if(dirty||!last||t-last>=FRAME_MS-1){
      if(rotates()&&last)angle=(angle+Math.min(.075,(t-last)/1000)*rate)%TAU;
      draw({ctx,width,height,dpr,bg,coreGlow,frame,rolePoints,roles,angle});
      last=t;dirty=false;
    }
    if(rotates())ready();else last=0;
  }
  const resize=()=>{measure=true;dirty=true;ready();};
  const changeMotion=()=>{labelButton();cancel();dirty=true;ready();};
  const pause=()=>{manualPause=!manualPause;preferences.paused=manualPause;changeMotion();};
  const changeSpeed=()=>{preferences.speed=speed.value;rate=TAU/orbitTurnSeconds(speed.value);cancel();ready();};
  speed.addEventListener('change',changeSpeed);
  toggle.addEventListener('click',pause);doc.addEventListener('visibilitychange',resize);
  motion?.addEventListener?.('change',changeMotion);
  const intersection=win.IntersectionObserver?new win.IntersectionObserver(events=>{
    const entry=events.find(e=>e.target===image);
    if(entry){checked=entry.isIntersecting;ready();}
  }):null;
  const sizing=win.ResizeObserver?new win.ResizeObserver(resize):null;
  if(ctx){intersection?.observe(image);sizing?.observe(image);win.addEventListener('resize',resize);}
  labelButton();rebuild(example);ready();
  return {
    update(state){
      if(stopped)return;
      const next=normalizeOrbitRoles(state?.roles),hash=JSON.stringify(next);
      if(identity===hash)return;
      identity=hash;rebuild(next.length?next:example);
      qualifier.textContent=next.length?'전달된 상태 기준 · 실제 주문이나 수익률이 아님':'시각화 예시 · 실제 주문이나 수익률이 아님';
      dirty=true;ready();
    },
    dispose(){
      if(stopped)return;stopped=true;cancel();intersection?.disconnect();sizing?.disconnect();
      win.removeEventListener('resize',resize);densityQuery?.removeEventListener?.('change',resize);
      motion?.removeEventListener?.('change',changeMotion);doc.removeEventListener('visibilitychange',resize);
      speed.removeEventListener('change',changeSpeed);toggle.removeEventListener('click',pause);root.remove();
    },
  };
}
