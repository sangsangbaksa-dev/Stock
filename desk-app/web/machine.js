// 대시보드의 혼천의. 모형은 Blender에서 만들고(machine-model.js) 여기서 실시간으로 그린다.
// 고리 = 시세 연결, 중심 = Astra 분석, 구슬 = 보유 종목과 손익, 앞쪽 등 여섯 = 주문 단계.
// 표시만 한다. 주문·승인 동작을 부르지 않으며, 실패하면 정지 그림으로 바꾸고 화면은 그대로 쓴다.
import {$,el,finite,pct,setText,signedWon} from './dom.js';
import {data,parts,stationAngles} from './machine-model.js';
import {stepView} from './chrome.js';
import {currentProposals} from './circuit.js';

const steps=[['quotes','시세'],['analysis','분석'],['risk','검사'],['approval','승인'],['order','주문'],['fill','체결']];
const lamp={idle:[.10,.17,.14],ok:[.12,.80,.42],running:[1,.60,.12],waiting:[1,.60,.12],blocked:[1,.12,.07]};
const BRASS=[.86,.60,.27],BRONZE=[.13,.20,.165],UP=[.86,.09,.06],DOWN=[.09,.24,.88];
const RAD=Math.PI/180,AXIS=52.5*RAD,TILT=23.5*RAD; // 극축 고도는 서울 위도 37.5도

// ---- 행렬(열 우선 4×4) ----
const mul=(a,b)=>{const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s;}return o;};
const move=(x,y,z)=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,x,y,z,1]);
const size=s=>new Float32Array([s,0,0,0,0,s,0,0,0,0,s,0,0,0,0,1]);
const rx=a=>{const c=Math.cos(a),s=Math.sin(a);return new Float32Array([1,0,0,0,0,c,s,0,0,-s,c,0,0,0,0,1]);};
const ry=a=>{const c=Math.cos(a),s=Math.sin(a);return new Float32Array([c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1]);};
const rz=a=>{const c=Math.cos(a),s=Math.sin(a);return new Float32Array([c,s,0,0,-s,c,0,0,0,0,1,0,0,0,0,1]);};
const unit=v=>{const l=Math.hypot(...v)||1;return v.map(n=>n/l);};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function look(eye,at){
  const z=unit(eye.map((n,i)=>n-at[i])),x=unit(cross([0,0,1],z)),y=cross(z,x);
  return new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,eye),-dot(y,eye),-dot(z,eye),1]);
}

const solidVS=`#version 300 es
layout(location=0) in vec3 p;layout(location=1) in vec4 n;
uniform mat4 M,V;uniform vec3 lo,span;out vec3 wp,wn;out float ao;
void main(){vec4 w=M*vec4(lo+p*span,1.);wp=w.xyz;wn=mat3(M)*(n.xyz*255.-128.);ao=n.w;gl_Position=V*w;}`;
const solidFS=`#version 300 es
precision highp float;in vec3 wp,wn;in float ao;out vec4 o;
uniform vec3 eye,tint,emit,heart;uniform float metal,rough,calm;
float box(vec3 d,vec3 c,float w){float k=dot(d,normalize(c));return smoothstep(1.-w-rough*.32,1.-w*.35,k);}
vec3 room(vec3 d){
  vec3 c=mix(vec3(.012,.035,.028),vec3(.055,.12,.098),smoothstep(-.7,.9,d.z));
  c+=vec3(1.,.90,.74)*2.7*box(d,vec3(-.62,-.5,.72),.10);
  c+=vec3(.55,.92,.80)*1.5*box(d,vec3(.85,.35,.42),.09);
  c+=vec3(1.,.82,.58)*.75*box(d,vec3(.55,-.85,.10),.12);
  c+=vec3(.9,1.,.94)*.55*smoothstep(.06+rough*.3,0.,abs(d.z-.16));
  return c;}
void main(){
  vec3 N=normalize(wn),E=normalize(eye-wp),R=reflect(-E,N);
  float f=pow(1.-max(dot(N,E),0.),5.),shade=mix(.18,1.,ao*ao);
  vec3 spec=mix(vec3(.05),tint,metal);
  vec3 c=room(R)*(spec+(1.-spec)*f*(1.-rough))*shade;
  float key=max(dot(N,normalize(vec3(-.62,-.5,.72))),0.);
  c+=tint*(1.-metal)*(key*1.15+.22)*shade+tint*metal*(key*.16+.03)*shade;
  vec3 h=-wp;float d2=dot(h,h);h=normalize(h);
  c+=heart*tint*(max(dot(N,h),0.)*.5+pow(max(dot(R,h),0.),14.)*1.6)*ao/(.35+d2);
  c+=emit;
  c=mix(c,vec3(dot(c,vec3(.3,.55,.15)))*vec3(.92,.96,.94),calm);
  c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
  float edge=smoothstep(-2.06,-1.86,wp.z);
  o=vec4(pow(clamp(c,0.,1.),vec3(.4545))*mix(.72,1.,edge),1.);}`;
const glowVS=`#version 300 es
uniform mat4 V;uniform vec3 at;uniform vec2 s;out vec2 q;
void main(){q=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec4 c=V*vec4(at,1.);c.z-=.03*c.w;gl_Position=c+vec4(q*s,0.,0.);}`;
const glowFS=`#version 300 es
precision highp float;in vec2 q;out vec4 o;uniform vec3 tint;
void main(){float r=length(q),a=max(0.,1.-r);o=vec4(tint*(a*a*a*.55+smoothstep(.16,0.,r)*.35),0.);}`;

function program(gl,vs,fs){
  const p=gl.createProgram();
  for(const [type,text] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const s=gl.createShader(type);gl.shaderSource(s,text);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)&&!gl.isContextLost())throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(p,s);
  }
  gl.linkProgram(p);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS)&&!gl.isContextLost())throw Error(gl.getProgramInfoLog(p));
  const u={};
  for(let i=0,n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i<n;i++){const {name}=gl.getActiveUniform(p,i);u[name]=gl.getUniformLocation(p,name);}
  return {p,u};
}
function load(gl){
  const raw=atob(data),bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const out={};
  for(const [name,m] of Object.entries(parts)){
    const vao=gl.createVertexArray();gl.bindVertexArray(vao);
    const put=(kind,from,length)=>{gl.bindBuffer(kind,gl.createBuffer());gl.bufferData(kind,bytes.subarray(from,from+length),gl.STATIC_DRAW);};
    put(gl.ARRAY_BUFFER,m.p,m.v*6);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.UNSIGNED_SHORT,true,0,0);
    put(gl.ARRAY_BUFFER,m.a,m.v*4);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,4,gl.UNSIGNED_BYTE,true,0,0);
    put(gl.ELEMENT_ARRAY_BUFFER,m.i,m.n*2);
    out[name]={vao,n:m.n,lo:m.min,span:m.size};
  }
  gl.bindVertexArray(null);
  return out;
}

// 화면 상태를 모형의 목표값으로 바꾼다. 확인하지 못한 상태를 정상처럼 움직이지 않는다.
export function machineState(snap,link='online',ready=0){
  const online=!!snap&&link==='online',stopped=!!snap?.stop?.active,quotes=snap?.connection?.quotes;
  const outside=['closed','holiday','pre'].includes(snap?.market?.phase);
  const live=online&&!stopped&&['stream','poll'].includes(quotes);
  const ring=live?(outside?1.5:quotes==='stream'?7:4):online&&!stopped&&outside?1.5:0;
  const thinking=online&&!stopped&&!!snap.analysis?.running;
  const list=new Map((snap?.pipeline??[]).map(p=>[p.key,p]));
  const lamps=steps.map(([key])=>stepView(list.get(key)??{key,state:'idle'},snap,link,ready).state);
  const holdings=[...(snap?.portfolio?.holdings??[])].filter(h=>h.valueKrw>0).sort((a,b)=>b.valueKrw-a.valueKrw).slice(0,12)
    .map(({symbol,name,valueKrw,pnlKrw,avgPrice,shares})=>({symbol,name,valueKrw,pnlKrw,
      pnlRate:finite(pnlKrw)&&avgPrice*shares>0?pnlKrw/(avgPrice*shares):null}));
  const words=[!online?'앱 연결 확인 중':stopped?'긴급 정지 중':outside?'장이 닫혀 천천히 도는 중':live?'시세 수신 중':'시세를 기다리는 중',
    thinking?'Astra 분석 중':null,holdings.length?'보유 '+holdings.length+'종목':'보유 종목 없음'];
  return {ring,thinking,stopped,online,lamps,holdings,text:words.filter(Boolean).join(', ')};
}

export function initMachine(ctx){
  const box=$('machine'),canvas=$('machine-canvas'),labels=$('machine-labels'),tip=$('machine-tip'),pause=$('machine-pause');
  if(!box||!canvas)return null;
  const still=()=>{box.dataset.still='true';};
  const gl=canvas.getContext('webgl2',{antialias:true,alpha:true,premultipliedAlpha:true,powerPreference:'low-power'});
  if(!gl){still();return null;}
  let solid,glow,mesh,empty;
  const build=()=>{
    solid=program(gl,solidVS,solidFS);glow=program(gl,glowVS,glowFS);mesh=load(gl);empty=gl.createVertexArray();
    gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);
  };
  try{build();}catch(error){console.warn('혼천의를 그리지 못해 정지 그림을 씁니다.',error);still();return null;}

  const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
  const names=steps.map(([key,name])=>{const n=el('span',null,name);n.dataset.key=key;labels.append(n);return n;});
  const read=snap=>machineState(snap,ctx.state.link,ctx.state.displayFault?0:currentProposals(snap,ctx.state.link,ctx.serverNow()).filter(p=>p.status==='ready').length);
  let now=machineState(null),frame=0,last=0,near=true,lost=false,pixel=Math.min(2,window.devicePixelRatio||1);
  let sky=.6,sight=1.9,shell=0,clock=0,ringSpeed=0,shellSpeed=0,heat=0,calm=0,yaw=0,drift=0,held=null,slow=0;
  let view=null,W=0,H=0,beads=[];
  const sizes=new Map();

  function resize(){
    const r=box.getBoundingClientRect();W=r.width;H=r.height;
    const w=Math.max(1,Math.round(W*pixel)),h=Math.max(1,Math.round(H*pixel));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  }
  function camera(){
    const wide=W>760,offset=wide?.40:0,room=wide?W*(1-offset):W;
    const half=Math.max(2.34,2.5*H/room),dist=10.5,near_=3,far=20;
    const f=dist/half,a=W/H,el_=13*RAD,y=yaw+Math.sin(drift)*.10;
    const eye=[Math.sin(y)*Math.cos(el_)*dist,-Math.cos(y)*Math.cos(el_)*dist,Math.sin(el_)*dist-.56];
    const P=new Float32Array([f/a,0,0,0,0,f,0,0,-offset,wide?.02:0,(far+near_)/(near_-far),-1,0,0,2*far*near_/(near_-far),0]);
    return {V:mul(P,look(eye,[0,0,-.52])),eye,f,a};
  }
  const project=(x,y,z)=>{const V=view.V,w=V[3]*x+V[7]*y+V[11]*z+V[15];
    return [((V[0]*x+V[4]*y+V[8]*z+V[12])/w*.5+.5)*W,(.5-(V[1]*x+V[5]*y+V[9]*z+V[13])/w*.5)*H,w];};
  function draw(name,M,{tint=BRASS,metal=1,rough=.24,emit=[0,0,0]}={}){
    const m=mesh[name],u=solid.u;
    gl.uniformMatrix4fv(u.M,false,M);gl.uniform3fv(u.lo,m.lo);gl.uniform3fv(u.span,m.span);
    gl.uniform3fv(u.tint,tint);gl.uniform3fv(u.emit,emit);gl.uniform1f(u.metal,metal);gl.uniform1f(u.rough,rough);
    gl.bindVertexArray(m.vao);gl.drawElements(gl.TRIANGLES,m.n,gl.UNSIGNED_SHORT,0);
  }
  function paint(){
    if(lost||!W||!H)return;
    view=camera();
    gl.viewport(0,0,canvas.width,canvas.height);gl.depthMask(true);gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.useProgram(solid.p);
    const beat=.5+.5*Math.sin(clock*3.1),warm=now.stopped?[1,.10,.05]:[1,.58,.20],power=(now.online?.30:.08)+heat*(.75+beat*.5);
    const heart=warm.map(c=>c*power*1.7);
    gl.uniformMatrix4fv(solid.u.V,false,view.V);gl.uniform3fv(solid.u.eye,view.eye);gl.uniform3fv(solid.u.heart,heart);gl.uniform1f(solid.u.calm,calm*.75);
    const I=move(0,0,0),axis=ry(AXIS),glows=[];
    draw('base',I,{tint:BRONZE,rough:.42});draw('pillars',I,{rough:.30});draw('horizon',I);draw('meridian',I);
    const S=mul(axis,rz(sky));
    draw('sky',S);draw('sight',mul(axis,rz(sight)));
    draw('shell',mul(rz(shell),rx(shell*.63)),{rough:.20});
    gl.uniform1f(solid.u.calm,0);
    draw('core',I,{tint:warm,metal:0,rough:.6,emit:warm.map(c=>c*(.25+power*1.5))});
    glows.push([[0,0,0],1.0+heat*.5,warm.map(c=>c*(.16+power*.5))]);
    // 보유 종목: 크기 = 평가액, 색 = 평가손익
    const top=now.holdings[0]?.valueKrw||1,E=mul(S,rx(TILT));
    beads=now.holdings.map((h,i)=>{
      const want=.062+.058*Math.sqrt(h.valueKrw/top),had=sizes.get(h.symbol)??0,r=reduce.matches?want:had+(want-had)*.08;
      sizes.set(h.symbol,r);
      const a=i/now.holdings.length*Math.PI*2,at=mul(E,mul(rz(a),move(1.17,0,0)));
      const tint=!(h.pnlKrw||0)?[.62,.60,.52]:h.pnlKrw>0?UP:DOWN;
      const on=held?.symbol===h.symbol;
      draw('bead',mul(at,size(r*(on?1.18:1))),{tint,metal:0,rough:.12,emit:tint.map(c=>c*(on?.55:.16))});
      draw('beadring',mul(at,mul(rx(Math.PI/2),size(r))));
      return {...h,x:at[12],y:at[13],z:at[14],r};
    });
    let runner=null;
    stationAngles.forEach((deg,i)=>{
      const a=deg*RAD,x=Math.cos(a)*1.86,y=Math.sin(a)*1.86,M=move(x,y,-1.70),state=now.lamps[i],c=lamp[state]??lamp.idle;
      const k=state==='running'?.65+beat*.6:state==='waiting'?.55+.45*Math.sin(clock*1.8):state==='idle'?.35:.9;
      gl.uniform1f(solid.u.calm,calm*.75);draw('post',M);gl.uniform1f(solid.u.calm,0);draw('lens',M,{tint:c,metal:0,rough:.1,emit:c.map(n=>n*k*.8)});
      if(state!=='idle')glows.push([[x,y,-1.28],.36,c.map(n=>n*k*.75)]);
      if(state==='running'&&!now.stopped)runner=i;
    });
    if(runner!==null&&!reduce.matches){ // 앞 단계에서 지금 단계로 건너가는 빛
      const t=(clock*.8)%1,from=stationAngles[Math.max(0,runner-1)]-(runner?0:20),a=(from+(stationAngles[runner]-from)*t)*RAD;
      glows.push([[Math.cos(a)*1.86,Math.sin(a)*1.86,-1.62],.26,[1,.66,.2].map(n=>n*Math.sin(t*Math.PI))]);
    }
    gl.useProgram(glow.p);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);gl.depthMask(false);gl.bindVertexArray(empty);
    gl.uniformMatrix4fv(glow.u.V,false,view.V);
    for(const [at,r,c] of glows){gl.uniform3fv(glow.u.at,at);gl.uniform2f(glow.u.s,r*view.f/view.a,r*view.f);gl.uniform3fv(glow.u.tint,c);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);}
    gl.depthMask(true);
    names.forEach((n,i)=>{
      const a=stationAngles[i]*RAD,[x,y]=project(Math.cos(a)*2.02,Math.sin(a)*2.02,-1.80);
      n.style.transform='translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px) translate(-50%,0)';
    });
    if(held)place();
  }
  function step(dt){
    clock+=dt;
    const ease=(a,b,k)=>a+(b-a)*Math.min(1,dt*k);
    ringSpeed=ease(ringSpeed,now.ring,now.stopped?3:1.2);shellSpeed=ease(shellSpeed,now.thinking?80:now.ring?9:0,1.4);
    heat=ease(heat,now.thinking?1:0,1.6);calm=ease(calm,now.stopped||!now.online?1:0,2);
    sky+=ringSpeed*RAD*dt;sight-=ringSpeed*1.9*RAD*dt;shell+=shellSpeed*RAD*dt;
    if(now.ring)drift+=dt*.16;
  }
  const paused=()=>reduce.matches||!!ctx.state.prefs.machineStill;
  const active=()=>near&&!document.hidden&&!lost&&!paused()&&W>0;
  function loop(t){
    frame=0;
    if(!active())return;
    const gap=(t-last)/1000;last=t;
    // 느린 PC에서는 해상도를 먼저 낮춘다.
    if(gap>.034&&gap<.5){if(++slow>45&&pixel>1){pixel=1;slow=0;resize();}}else if(slow)slow--;
    try{step(Math.min(.05,gap));paint();}catch(error){console.warn('혼천의를 멈췄습니다.',error);lost=true;still();return;}
    frame=requestAnimationFrame(loop);
  }
  function wake(){
    if(!active()){if(!lost&&near&&!document.hidden&&W>0){settle();paint();}return;}
    if(!frame){last=performance.now();frame=requestAnimationFrame(loop);}
  }
  // 멈춘 화면도 현재 상태의 색과 크기로 한 번 그린다.
  function settle(){
    heat=now.thinking?1:0;calm=now.stopped||!now.online?1:0;
    const top=now.holdings[0]?.valueKrw||1;for(const h of now.holdings)sizes.set(h.symbol,.062+.058*Math.sqrt(h.valueKrw/top));
  }

  // ---- 끌어서 돌리기, 구슬 설명 ----
  let drag=null;
  function pick(e){
    if(!view)return null;
    const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
    let best=null,limit=Infinity;
    for(const b of beads){const [px,py,w]=project(b.x,b.y,b.z),reach=Math.max(14,b.r*view.f/w*H*.5+7),d=Math.hypot(px-x,py-y);
      if(d<reach&&w<limit){best=b;limit=w;}}
    return best;
  }
  function place(){
    const b=beads.find(n=>n.symbol===held?.symbol);
    if(!b){show(null);return;}
    const [x,y]=project(b.x,b.y,b.z);
    tip.style.transform='translate('+Math.min(W-90,Math.max(90,x)).toFixed(1)+'px,'+Math.max(58,y-16).toFixed(1)+'px) translate(-50%,-100%)';
  }
  function show(b){
    held=b;tip.hidden=!b;canvas.dataset.pick=String(!!b);
    if(!b)return;
    tip.dataset.tone=b.pnlKrw>0?'up':b.pnlKrw<0?'down':'flat';
    tip.replaceChildren(el('b',null,b.name),el('span',null,signedWon(b.pnlKrw)+(finite(b.pnlRate)?' ('+pct(b.pnlRate)+')':'')));
    place();
  }
  canvas.addEventListener('pointerdown',e=>{if(e.button)return;drag={x:e.clientX,yaw,moved:false};});
  canvas.addEventListener('pointermove',e=>{
    if(drag){
      const dx=e.clientX-drag.x;
      if(!drag.moved&&Math.abs(dx)>4){drag.moved=true;canvas.setPointerCapture(e.pointerId);show(null);}
      if(drag.moved){yaw=Math.max(-1.1,Math.min(1.1,drag.yaw-dx*.006));if(!frame)paint();}
      return;
    }
    const b=pick(e);if(b?.symbol!==held?.symbol){show(b);if(!frame)paint();}
  });
  const drop=e=>{
    const click=drag&&!drag.moved&&e.type==='pointerup';drag=null;
    if(click){const b=pick(e);show(b);if(!frame)paint();}
  };
  canvas.addEventListener('pointerup',drop);canvas.addEventListener('pointercancel',drop);
  canvas.addEventListener('pointerleave',()=>{if(!drag&&held){show(null);if(!frame)paint();}});

  const paintPause=()=>{const s=!!ctx.state.prefs.machineStill;pause.hidden=reduce.matches;setText(pause,s?'움직이기':'멈추기');
    pause.setAttribute('aria-label',s?'혼천의 다시 움직이기':'혼천의 움직임 멈추기');};
  pause.addEventListener('click',()=>{ctx.state.prefs.machineStill=!ctx.state.prefs.machineStill;ctx.savePrefs();paintPause();wake();});
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;still();});
  canvas.addEventListener('webglcontextrestored',()=>{try{build();lost=false;delete box.dataset.still;wake();}catch{still();}});
  reduce.addEventListener?.('change',()=>{paintPause();wake();});
  document.addEventListener('visibilitychange',wake);
  new IntersectionObserver(rows=>{near=rows.at(-1).isIntersecting;wake();}).observe(box);
  new ResizeObserver(()=>{resize();if(W&&H){if(frame)paint();else wake();}}).observe(box);
  paintPause();resize();box.dataset.ready='true';

  let key='';
  return {
    render(snap){
      now=read(snap);
      const next=JSON.stringify([now.ring,now.thinking,now.stopped,now.online,now.lamps,now.holdings]);
      if(next===key)return;
      key=next;
      canvas.setAttribute('aria-label','계좌 상태를 보여 주는 3D 혼천의. '+now.text);
      names.forEach((n,i)=>{n.dataset.state=now.lamps[i];});
      if(held){const h=now.holdings.find(b=>b.symbol===held.symbol);show(h?{...held,...h}:null);}
      wake();
    },
  };
}
