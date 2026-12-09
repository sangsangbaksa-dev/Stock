// WebGL2 orbit view of agent activity. Self-contained: no libraries, no network.
// Geometry, shaders and camera are written here; every station, edge and packet
// comes from agents-state.js. When WebGL2 is unavailable the caller falls back
// to the 2D map, which shows the same state.
import {STATIONS,ROUTES,stationById} from './agents-state.js';

const TAU=Math.PI*2;
const hex=h=>{const n=parseInt(h.slice(1),16);return [(n>>16&255)/255,(n>>8&255)/255,(n&255)/255];};
const lerp=(a,b,t)=>a+(b-a)*t;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

// ---------- small matrix helpers (column-major) ----------
function perspective(fovy,aspect,near,far){
  const f=1/Math.tan(fovy/2),nf=1/(near-far);
  return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
}
function lookAt(eye,target,up=[0,1,0]){
  let zx=eye[0]-target[0],zy=eye[1]-target[1],zz=eye[2]-target[2];
  let l=Math.hypot(zx,zy,zz);zx/=l;zy/=l;zz/=l;
  let xx=up[1]*zz-up[2]*zy,xy=up[2]*zx-up[0]*zz,xz=up[0]*zy-up[1]*zx;
  l=Math.hypot(xx,xy,xz);xx/=l;xy/=l;xz/=l;
  const yx=zy*xz-zz*xy,yy=zz*xx-zx*xz,yz=zx*xy-zy*xx;
  return new Float32Array([xx,yx,zx,0, xy,yy,zy,0, xz,yz,zz,0,
    -(xx*eye[0]+xy*eye[1]+xz*eye[2]),-(yx*eye[0]+yy*eye[1]+yz*eye[2]),-(zx*eye[0]+zy*eye[1]+zz*eye[2]),1]);
}
function mul(a,b){
  const o=new Float32Array(16);
  for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s;}
  return o;
}
function model(pos,scale,rotY,rotX=0){
  const cy=Math.cos(rotY),sy=Math.sin(rotY),cx=Math.cos(rotX),sx=Math.sin(rotX);
  // R = Ry * Rx, then scale (sx,sy,sz)
  const [a,b,c]=scale;
  return new Float32Array([
    cy*a,0,-sy*a,0,
    sy*sx*b,cx*b,cy*sx*b,0,
    sy*cx*c,-sx*c,cy*cx*c,0,
    pos[0],pos[1],pos[2],1]);
}

// ---------- geometry: flat-shaded triangles with face normals ----------
function flat(vertices,faces){
  const out=[];
  for(const [a,b,c] of faces){
    const A=vertices[a],B=vertices[b],C=vertices[c];
    const u=[B[0]-A[0],B[1]-A[1],B[2]-A[2]],v=[C[0]-A[0],C[1]-A[1],C[2]-A[2]];
    let n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const l=Math.hypot(...n);n=n.map(x=>x/l);
    for(const P of [A,B,C])out.push(...P,...n);
  }
  return new Float32Array(out);
}
function icosahedron(sub=1){
  const t=(1+Math.sqrt(5))/2;
  let v=[[-1,t,0],[1,t,0],[-1,-t,0],[1,-t,0],[0,-1,t],[0,1,t],[0,-1,-t],[0,1,-t],[t,0,-1],[t,0,1],[-t,0,-1],[-t,0,1]];
  let f=[[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
  const norm=p=>{const l=Math.hypot(...p);return p.map(x=>x/l);};
  v=v.map(norm);
  for(let s=0;s<sub;s++){
    const cache=new Map(),nf=[];
    const mid=(a,b)=>{const k=a<b?a+'_'+b:b+'_'+a;if(!cache.has(k)){v.push(norm(v[a].map((x,i)=>(x+v[b][i])/2)));cache.set(k,v.length-1);}return cache.get(k);};
    for(const [a,b,c] of f){const ab=mid(a,b),bc=mid(b,c),ca=mid(c,a);nf.push([a,ab,ca],[b,bc,ab],[c,ca,bc],[ab,bc,ca]);}
    f=nf;
  }
  return flat(v,f);
}
function crystal(){
  // Elongated octahedron with a waist: reads as a "gem" agent at any angle.
  const v=[[0,1.5,0],[0,-1.1,0]];
  for(let i=0;i<6;i++){const a=i/6*TAU;v.push([Math.cos(a)*0.62,0.12,Math.sin(a)*0.62]);}
  const f=[];
  for(let i=0;i<6;i++){const a=2+i,b=2+(i+1)%6;f.push([0,b,a],[1,a,b]);}
  return flat(v,f);
}
function circle(radius,segments=128,y=0){
  const out=[];
  for(let i=0;i<segments;i++){const a=i/segments*TAU,b=(i+1)/segments*TAU;
    out.push(Math.cos(a)*radius,y,Math.sin(a)*radius,Math.cos(b)*radius,y,Math.sin(b)*radius);}
  return out;
}

// ---------- shaders ----------
const MESH_VS=`#version 300 es
in vec3 aPos;in vec3 aNormal;uniform mat4 uVP,uModel;out vec3 vN;out vec3 vW;
void main(){vec4 w=uModel*vec4(aPos,1.);vW=w.xyz;vN=normalize(mat3(uModel)*aNormal);gl_Position=uVP*w;}`;
const MESH_FS=`#version 300 es
precision highp float;in vec3 vN;in vec3 vW;uniform vec3 uColor,uCam;uniform float uGlow,uAlpha;out vec4 o;
void main(){vec3 n=normalize(vN);vec3 v=normalize(uCam-vW);vec3 l=normalize(vec3(.4,1.,.3));
float d=max(dot(n,l),0.);float rim=pow(1.-max(dot(n,v),0.),2.6);
float spec=pow(max(dot(reflect(-l,n),v),0.),28.);
vec3 base=uColor*(.16+.55*d)+uColor*rim*(.9+uGlow*1.4)+vec3(1.)*spec*.35+uColor*uGlow*.35;
o=vec4(base,uAlpha);}`;
const FLOOR_VS=`#version 300 es
in vec2 aPos;uniform mat4 uVP;uniform float uSize;out vec2 vP;
void main(){vP=aPos*uSize;gl_Position=uVP*vec4(vP.x,0.,vP.y,1.);}`;
const FLOOR_FS=`#version 300 es
precision highp float;in vec2 vP;uniform float uTime;out vec4 o;
float line(float x,float w){float d=abs(fract(x-.5)-.5)/fwidth(x);return 1.-min(d/w,1.);}
void main(){float r=length(vP);
float g=max(line(vP.x,1.),line(vP.y,1.))*.16+max(line(vP.x*.25,1.2),line(vP.y*.25,1.2))*.22;
float rings=0.;for(int i=0;i<4;i++){float rr=3.4+float(i)*1.3;rings+=smoothstep(.05,0.,abs(r-rr))*.22;}
float a=atan(vP.y,vP.x);float sweep=mod(a-uTime*.55,6.2831853);float beam=exp(-sweep*2.2)*smoothstep(9.5,1.,r)*.35;
float fade=smoothstep(16.,2.,r);
vec3 c=vec3(.25,.85,.75)*(g+rings)+vec3(.35,1.,.85)*beam;
o=vec4(c*fade,(g+rings+beam)*fade);}`;
const SPRITE_VS=`#version 300 es
in vec2 aCorner;in vec4 aPosSize;in vec4 aColor;uniform mat4 uVP;uniform vec3 uRight,uUp;out vec2 vUv;out vec4 vColor;
void main(){vUv=aCorner;vColor=aColor;vec3 p=aPosSize.xyz+(uRight*aCorner.x+uUp*aCorner.y)*aPosSize.w;gl_Position=uVP*vec4(p,1.);}`;
const SPRITE_FS=`#version 300 es
precision highp float;in vec2 vUv;in vec4 vColor;out vec4 o;
void main(){float r=length(vUv);if(r>1.)discard;float core=exp(-r*r*14.);float halo=exp(-r*r*3.2)*.55;
o=vec4(vColor.rgb*(core+halo)*vColor.a,1.);}`;
const DISC_VS=`#version 300 es
in vec2 aCorner;in vec4 aPosSize;in vec4 aColor;uniform mat4 uVP;out vec2 vUv;out vec4 vColor;
void main(){vUv=aCorner;vColor=aColor;vec3 p=aPosSize.xyz+vec3(aCorner.x,0.,aCorner.y)*aPosSize.w;gl_Position=uVP*vec4(p,1.);}`;
const DISC_FS=`#version 300 es
precision highp float;in vec2 vUv;in vec4 vColor;uniform float uTime;out vec4 o;
void main(){float r=length(vUv);if(r>1.)discard;float ring=smoothstep(.1,0.,abs(r-.82))*.9+smoothstep(.04,0.,abs(r-.62))*.35;
float fill=smoothstep(1.,0.,r)*.18;float tick=step(.5,fract(atan(vUv.y,vUv.x)/6.2831853*24.+uTime*.15))*smoothstep(.03,0.,abs(r-.94))*.6;
o=vec4(vColor.rgb*(ring+fill+tick)*vColor.a,1.);}`;
const LINE_VS=`#version 300 es
in vec3 aPos;in vec4 aColor;uniform mat4 uVP;out vec4 vColor;void main(){vColor=aColor;gl_Position=uVP*vec4(aPos,1.);}`;
const LINE_FS=`#version 300 es
precision highp float;in vec4 vColor;out vec4 o;void main(){o=vec4(vColor.rgb*vColor.a,1.);}`;

const QUAD_VS=`#version 300 es
in vec2 aPos;out vec2 vUv;void main(){vUv=aPos*.5+.5;gl_Position=vec4(aPos,0.,1.);}`;
const BRIGHT_FS=`#version 300 es
precision highp float;in vec2 vUv;uniform sampler2D uTex;out vec4 o;
void main(){vec3 c=texture(uTex,vUv).rgb;float l=max(c.r,max(c.g,c.b));o=vec4(c*smoothstep(.42,.95,l),1.);}`;
const BLUR_FS=`#version 300 es
precision highp float;in vec2 vUv;uniform sampler2D uTex;uniform vec2 uDir;out vec4 o;
void main(){vec3 c=texture(uTex,vUv).rgb*.227;
c+=texture(uTex,vUv+uDir*1.385).rgb*.316;c+=texture(uTex,vUv-uDir*1.385).rgb*.316;
c+=texture(uTex,vUv+uDir*3.231).rgb*.07;c+=texture(uTex,vUv-uDir*3.231).rgb*.07;o=vec4(c,1.);}`;
const COMPOSITE_FS=`#version 300 es
precision highp float;in vec2 vUv;uniform sampler2D uScene,uBloom;uniform float uTime,uBloomK;out vec4 o;
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){vec2 d=vUv-.5;float r=dot(d,d);
vec3 c=vec3(texture(uScene,vUv-d*.004).r,texture(uScene,vUv).g,texture(uScene,vUv+d*.004).b);
vec3 b=texture(uBloom,vUv).rgb;c+=b*uBloomK;
c=c/(1.+c*.18);c*=1.-r*.9;c+=(hash(vUv*vec2(1733.,977.)+uTime)-.5)*.018;
o=vec4(c,1.);}`;

function program(gl,vs,fs){
  const p=gl.createProgram();
  for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(p,s);
  }
  gl.linkProgram(p);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
  const u={};const n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);
  for(let i=0;i<n;i++){const name=gl.getActiveUniform(p,i).name;u[name]=gl.getUniformLocation(p,name);}
  return {p,u,a:name=>gl.getAttribLocation(p,name)};
}

export function stationPosition(s){
  const a=s.angle*Math.PI/180;
  return [Math.cos(a)*s.radius,s.height,Math.sin(a)*s.radius];
}
function arc(a,b,lift,t){
  const mx=(a[0]+b[0])/2,mz=(a[2]+b[2])/2,my=Math.max(a[1],b[1])+lift;
  const u=1-t;
  return [u*u*a[0]+2*u*t*mx+t*t*b[0],u*u*a[1]+2*u*t*my+t*t*b[1],u*u*a[2]+2*u*t*mz+t*t*b[2]];
}

export function createAgentScene(canvas,{labels,onSelect,reducedMotion=false}={}){
  const gl=canvas.getContext('webgl2',{antialias:true,alpha:false,powerPreference:'high-performance'});
  if(!gl)return null;
  let mesh,floor,sprite,disc,lines;
  try{
    mesh=program(gl,MESH_VS,MESH_FS);floor=program(gl,FLOOR_VS,FLOOR_FS);
    sprite=program(gl,SPRITE_VS,SPRITE_FS);disc=program(gl,DISC_VS,DISC_FS);lines=program(gl,LINE_VS,LINE_FS);
  }catch{return null;}
  let post=null;
  try{post={bright:program(gl,QUAD_VS,BRIGHT_FS),blur:program(gl,QUAD_VS,BLUR_FS),comp:program(gl,QUAD_VS,COMPOSITE_FS)};}catch{post=null;}

  const buffer=(data,usage=gl.STATIC_DRAW)=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,usage);return b;};
  function meshVao(data){
    const vao=gl.createVertexArray();gl.bindVertexArray(vao);buffer(data);
    gl.enableVertexAttribArray(mesh.a('aPos'));gl.vertexAttribPointer(mesh.a('aPos'),3,gl.FLOAT,false,24,0);
    gl.enableVertexAttribArray(mesh.a('aNormal'));gl.vertexAttribPointer(mesh.a('aNormal'),3,gl.FLOAT,false,24,12);
    return {vao,count:data.length/6};
  }
  const coreMesh=meshVao(icosahedron(1)),gemMesh=meshVao(crystal()),orbMesh=meshVao(icosahedron(2));

  const floorVao=gl.createVertexArray();gl.bindVertexArray(floorVao);buffer(new Float32Array([-1,-1,1,-1,-1,1,1,1]));
  gl.enableVertexAttribArray(floor.a('aPos'));gl.vertexAttribPointer(floor.a('aPos'),2,gl.FLOAT,false,0,0);

  // Post-processing: MSAA scene -> resolve -> bright pass -> blur ping-pong -> composite.
  const quadVao=gl.createVertexArray();gl.bindVertexArray(quadVao);buffer(new Float32Array([-1,-1,1,-1,-1,1,1,1]));
  if(post)for(const k of ['bright','blur','comp']){const a=post[k].a('aPos');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);}
  const samples=Math.min(4,gl.getParameter(gl.MAX_SAMPLES)||0);
  let targets=null;
  function texture(w,h){const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);return t;}
  function fboFor(tex){const f=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,f);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);return f;}
  function buildTargets(w,h){
    if(!post)return null;
    if(targets){for(const x of targets.textures)gl.deleteTexture(x);for(const x of targets.fbos)gl.deleteFramebuffer(x);for(const x of targets.rbs)gl.deleteRenderbuffer(x);}
    const msaa=gl.createFramebuffer(),color=gl.createRenderbuffer(),depth=gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER,color);gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,gl.RGBA8,w,h);
    gl.bindRenderbuffer(gl.RENDERBUFFER,depth);gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,gl.DEPTH_COMPONENT24,w,h);
    gl.bindFramebuffer(gl.FRAMEBUFFER,msaa);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
    const ok1=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
    const hw=Math.max(1,w>>1),hh=Math.max(1,h>>1);
    const sceneTex=texture(w,h),a=texture(hw,hh),b=texture(hw,hh);
    const sceneFbo=fboFor(sceneTex),aFbo=fboFor(a),bFbo=fboFor(b);
    const ok2=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    const t={msaa,sceneTex,sceneFbo,a,b,aFbo,bFbo,w,h,hw,hh,textures:[sceneTex,a,b],fbos:[msaa,sceneFbo,aFbo,bFbo],rbs:[color,depth]};
    if(!ok1||!ok2){post=null;return null;}
    return t;
  }
  function pass(prog,fbo,w,h,bind){gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.viewport(0,0,w,h);gl.useProgram(prog.p);bind(prog);gl.bindVertexArray(quadVao);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);}
  function tex(prog,name,unit,t){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(prog.u[name],unit);}
  function finishPost(){
    const t=targets;
    gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,t.msaa);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,t.sceneFbo);
    gl.blitFramebuffer(0,0,t.w,t.h,0,0,t.w,t.h,gl.COLOR_BUFFER_BIT,gl.LINEAR);
    pass(post.bright,t.aFbo,t.hw,t.hh,p=>tex(p,'uTex',0,t.sceneTex));
    for(const scale of [1,2.2]){
      pass(post.blur,t.bFbo,t.hw,t.hh,p=>{tex(p,'uTex',0,t.a);gl.uniform2f(p.u.uDir,scale/t.hw,0);});
      pass(post.blur,t.aFbo,t.hw,t.hh,p=>{tex(p,'uTex',0,t.b);gl.uniform2f(p.u.uDir,0,scale/t.hh);});
    }
    pass(post.comp,null,t.w,t.h,p=>{tex(p,'uScene',0,t.sceneTex);tex(p,'uBloom',1,t.a);gl.uniform1f(p.u.uTime,time%10);gl.uniform1f(p.u.uBloomK,1.15);});
  }

  // Instanced quads (sprites + ground discs) share one corner buffer.
  const corners=new Float32Array([-1,-1,1,-1,-1,1,1,1]);
  function instanced(prog,max){
    const vao=gl.createVertexArray();gl.bindVertexArray(vao);buffer(corners);
    gl.enableVertexAttribArray(prog.a('aCorner'));gl.vertexAttribPointer(prog.a('aCorner'),2,gl.FLOAT,false,0,0);
    const data=new Float32Array(max*8),buf=buffer(data,gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(prog.a('aPosSize'));gl.vertexAttribPointer(prog.a('aPosSize'),4,gl.FLOAT,false,32,0);gl.vertexAttribDivisor(prog.a('aPosSize'),1);
    gl.enableVertexAttribArray(prog.a('aColor'));gl.vertexAttribPointer(prog.a('aColor'),4,gl.FLOAT,false,32,16);gl.vertexAttribDivisor(prog.a('aColor'),1);
    return {vao,buf,data,count:0,max,push(p,size,c,a){if(this.count>=max)return;const o=this.count*8;this.data.set([p[0],p[1],p[2],size,c[0],c[1],c[2],a],o);this.count++;}};
  }
  const sprites=instanced(sprite,4000),discs=instanced(disc,64);

  const lineMax=24000,lineData=new Float32Array(lineMax*7);let lineCount=0;
  const lineVao=gl.createVertexArray();gl.bindVertexArray(lineVao);const lineBuf=buffer(lineData,gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(lines.a('aPos'));gl.vertexAttribPointer(lines.a('aPos'),3,gl.FLOAT,false,28,0);
  gl.enableVertexAttribArray(lines.a('aColor'));gl.vertexAttribPointer(lines.a('aColor'),4,gl.FLOAT,false,28,12);
  const pushLine=(a,b,c,alpha,c2=c,alpha2=alpha)=>{if(lineCount+2>lineMax)return;lineData.set([...a,...c,alpha,...b,...c2,alpha2],lineCount*7);lineCount+=2;};

  const stations=STATIONS.map(s=>({...s,pos:stationPosition(s),rgb:hex(s.color),glow:0,pulse:0,spin:Math.random()*TAU}));
  const byId=new Map(stations.map(s=>[s.id,s]));
  // Deterministic dust field.
  let seed=1337;const rand=()=>(seed=(seed*16807)%2147483647)/2147483647;
  const dust=Array.from({length:520},()=>({a:rand()*TAU,r:1.5+rand()*11,y:rand()*7,s:0.02+rand()*0.05,v:0.05+rand()*0.18}));
  const bursts=[];

  const cam={yaw:-0.55,pitch:0.42,dist:17.5,target:[0,1.2,0],goal:[0,1.2,0],auto:!reducedMotion,last:0};
  let state=null,selected=null,width=1,height=1,raf=0,disposed=false,time=0,vp=null,eye=[0,0,0];

  function resize(){
    const dpr=Math.min(2,window.devicePixelRatio||1),r=canvas.getBoundingClientRect();
    const cap=Math.sqrt(2400000/Math.max(1,r.width*r.height*dpr*dpr));
    const scale=dpr*Math.min(1,cap);
    width=Math.max(1,Math.round(r.width*scale));height=Math.max(1,Math.round(r.height*scale));
    if(canvas.width!==width||canvas.height!==height||!targets&&post){canvas.width=width;canvas.height=height;targets=buildTargets(width,height);}
  }
  const ro=new ResizeObserver(resize);ro.observe(canvas);resize();

  // ---------- input: drag to orbit, wheel/pinch to zoom, tap to select ----------
  const pointers=new Map();let drag=null,pinch=0,moved=0;
  canvas.addEventListener('pointerdown',e=>{canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);drag=[e.clientX,e.clientY];moved=0;cam.auto=false;});
  canvas.addEventListener('pointermove',e=>{
    if(!pointers.has(e.pointerId))return;
    pointers.set(e.pointerId,[e.clientX,e.clientY]);
    if(pointers.size===2){const [a,b]=[...pointers.values()];const d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(pinch)cam.dist=clamp(cam.dist*pinch/d,7,30);pinch=d;return;}
    if(!drag)return;
    const dx=e.clientX-drag[0],dy=e.clientY-drag[1];moved+=Math.abs(dx)+Math.abs(dy);drag=[e.clientX,e.clientY];
    cam.yaw+=dx*0.006;cam.pitch=clamp(cam.pitch+dy*0.004,0.08,1.25);
  });
  const up=e=>{
    pointers.delete(e.pointerId);if(pointers.size<2)pinch=0;
    if(drag&&moved<6)pick(e.clientX,e.clientY);
    drag=null;
  };
  canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',up);
  canvas.addEventListener('wheel',e=>{e.preventDefault();cam.dist=clamp(cam.dist*(1+Math.sign(e.deltaY)*0.08),7,30);},{passive:false});
  canvas.addEventListener('dblclick',()=>{select(null);cam.auto=!reducedMotion;});

  function project(p){
    if(!vp)return null;
    const x=vp[0]*p[0]+vp[4]*p[1]+vp[8]*p[2]+vp[12],y=vp[1]*p[0]+vp[5]*p[1]+vp[9]*p[2]+vp[13],w=vp[3]*p[0]+vp[7]*p[1]+vp[11]*p[2]+vp[15];
    if(w<=0.01)return null;
    const r=canvas.getBoundingClientRect();
    return {x:(x/w*0.5+0.5)*r.width,y:(1-(y/w*0.5+0.5))*r.height,depth:w,left:r.left,top:r.top};
  }
  function pick(cx,cy){
    let best=null,bestD=34;
    for(const s of stations){const p=project([s.pos[0],s.pos[1]+0.4,s.pos[2]]);if(!p)continue;
      const d=Math.hypot(p.x+p.left-cx,p.y+p.top-cy);if(d<bestD){bestD=d;best=s;}}
    select(best?.id??null);onSelect?.(best?.id??null);
  }
  function select(id){
    selected=id&&byId.has(id)?id:null;
    const s=selected&&byId.get(selected);
    cam.goal=s?[s.pos[0]*0.6,s.pos[1],s.pos[2]*0.6]:[0,1.2,0];
  }

  // ---------- labels (HTML overlay keeps Korean text crisp) ----------
  const labelNodes=new Map();
  if(labels){
    labels.replaceChildren();
    for(const s of stations){
      const n=document.createElement('button');n.type='button';n.className='ag-label';n.dataset.team=s.team;n.dataset.id=s.id;
      const dot=document.createElement('i');const name=document.createElement('span');name.textContent=s.short;
      const st=document.createElement('small');n.append(dot,name,st);
      n.addEventListener('click',()=>{select(s.id);onSelect?.(s.id);});
      labels.append(n);labelNodes.set(s.id,{n,st});
    }
  }

  function setState(next){
    const previous=state;state=next;
    if(!next)return;
    // Spawn a burst when a packet lands this frame.
    for(const f of next.flights){
      if(f.progress>0.92&&!bursts.some(b=>b.key===f.from+f.to+f.at)){
        const s=byId.get(f.to);if(s)bursts.push({key:f.from+f.to+f.at,pos:s.pos,rgb:byId.get(f.from)?.rgb??s.rgb,age:0});
      }
    }
    if(previous&&previous.count>next.count)bursts.length=0;
  }

  function frame(now){
    if(disposed)return;
    raf=requestAnimationFrame(frame);
    if(document.hidden)return;
    const dt=Math.min(0.05,cam.last?(now-cam.last)/1000:0.016);cam.last=now;
    time+=reducedMotion?0:dt;
    if(cam.auto)cam.yaw+=dt*0.07;
    for(let i=0;i<3;i++)cam.target[i]=lerp(cam.target[i],cam.goal[i],1-Math.exp(-dt*3));
    const cp=Math.cos(cam.pitch),sp=Math.sin(cam.pitch);
    // Narrow (portrait) viewports pull the camera back so the whole ring fits.
    const dist=cam.dist*Math.max(1,Math.pow(1.45/(width/height),0.75));
    eye=[cam.target[0]+Math.cos(cam.yaw)*cp*dist,cam.target[1]+sp*dist,cam.target[2]+Math.sin(cam.yaw)*cp*dist];
    const view=lookAt(eye,cam.target),proj=perspective(0.82,width/height,0.1,120);
    vp=mul(proj,view);
    const right=[view[0],view[4],view[8]],upv=[view[1],view[5],view[9]];

    gl.bindFramebuffer(gl.FRAMEBUFFER,targets?.msaa??null);gl.viewport(0,0,width,height);gl.clearColor(0.027,0.039,0.055,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);

    // floor
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);gl.depthMask(false);gl.disable(gl.DEPTH_TEST);
    gl.useProgram(floor.p);gl.uniformMatrix4fv(floor.u.uVP,false,vp);gl.uniform1f(floor.u.uSize,18);gl.uniform1f(floor.u.uTime,time);
    gl.bindVertexArray(floorVao);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);

    // station dynamics
    const st=state?.status;
    for(const s of stations){
      const info=st?.get(s.id),status=info?.status??'idle';
      const target=status==='working'?1:status==='active'?0.75:status==='waiting'?0.45:status==='done'?0.3:status==='error'?1:0.08;
      s.glow=lerp(s.glow,target,1-Math.exp(-dt*4));
      s.status=status;
      s.spin+=dt*(status==='working'?2.6:status==='active'?1.1:0.25);
      s.y=s.pos[1]+(reducedMotion?0:Math.sin(time*1.4+s.angle)*0.08);
    }

    // ground discs
    discs.count=0;
    for(const s of stations){
      if(s.radius===0&&s.id==='session')continue;
      const sel=s.id===selected;
      discs.push([s.pos[0],0.02,s.pos[2]],s.id==='krx-review-coordinator'?1.9:0.95+s.glow*0.25,s.rgb,0.25+s.glow*0.7+(sel?0.5:0));
    }
    gl.blendFunc(gl.ONE,gl.ONE);
    gl.useProgram(disc.p);gl.uniformMatrix4fv(disc.u.uVP,false,vp);gl.uniform1f(disc.u.uTime,time);
    gl.bindVertexArray(discs.vao);gl.bindBuffer(gl.ARRAY_BUFFER,discs.buf);gl.bufferSubData(gl.ARRAY_BUFFER,0,discs.data,0,discs.count*8);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,discs.count);

    // lines: routes, tether beams, core orbit rings
    lineCount=0;
    const active=new Set((state?.flights??[]).map(f=>f.from+'>'+f.to));
    for(const [a,b] of ROUTES){
      const A=byId.get(a),B=byId.get(b);if(!A||!B)continue;
      const hot=active.has(a+'>'+b);
      const pa=[A.pos[0],A.y,A.pos[2]],pb=[B.pos[0],B.y,B.pos[2]];
      const lift=0.9+Math.hypot(pa[0]-pb[0],pa[2]-pb[2])*0.16;
      let prev=pa;
      for(let i=1;i<=28;i++){
        const p=arc(pa,pb,lift,i/28);
        const alpha=hot?0.55:0.07+0.12*Math.min(A.glow,B.glow);
        pushLine(prev,p,hot?A.rgb:[0.55,0.7,0.85],alpha,hot?B.rgb:[0.55,0.7,0.85],alpha);prev=p;
      }
    }
    for(const s of stations){
      // vertical tether from ground to node
      pushLine([s.pos[0],0.02,s.pos[2]],[s.pos[0],s.y-0.5,s.pos[2]],s.rgb,0.08+s.glow*0.35,s.rgb,0.02);
    }
    const core=byId.get('krx-review-coordinator');
    for(let k=0;k<3;k++){
      const ring=circle(1.55+k*0.38,96);const tilt=0.5+k*0.55,rot=time*(0.35+k*0.22)*(k%2?-1:1);
      const ct=Math.cos(tilt),stl=Math.sin(tilt),cr=Math.cos(rot),sr=Math.sin(rot);
      const tf=(x,y,z)=>{const y2=y*ct-z*stl,z2=y*stl+z*ct;return [x*cr-z2*sr+core.pos[0],y2+core.y,x*sr+z2*cr+core.pos[2]];};
      for(let i=0;i<ring.length;i+=6)pushLine(tf(ring[i],ring[i+1],ring[i+2]),tf(ring[i+3],ring[i+4],ring[i+5]),[1,0.85,0.55],0.16+core.glow*0.3);
    }
    gl.useProgram(lines.p);gl.uniformMatrix4fv(lines.u.uVP,false,vp);
    gl.bindVertexArray(lineVao);gl.bindBuffer(gl.ARRAY_BUFFER,lineBuf);gl.bufferSubData(gl.ARRAY_BUFFER,0,lineData,0,lineCount*7);
    gl.drawArrays(gl.LINES,0,lineCount);

    // solid meshes
    gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.disable(gl.BLEND);
    gl.useProgram(mesh.p);gl.uniformMatrix4fv(mesh.u.uVP,false,vp);gl.uniform3fv(mesh.u.uCam,eye);gl.uniform1f(mesh.u.uAlpha,1);
    for(const s of stations){
      const isCore=s.id==='krx-review-coordinator',isSession=s.id==='session';
      const m=isCore?coreMesh:isSession?orbMesh:gemMesh;
      const k=isCore?1.05:isSession?0.42:0.5+(s.id===selected?0.08:0);
      const err=s.status==='error'&&Math.sin(time*12)>0;
      gl.uniformMatrix4fv(mesh.u.uModel,false,model([s.pos[0],s.y,s.pos[2]],[k,k,k],s.spin,isCore?time*0.3:0));
      gl.uniform3fv(mesh.u.uColor,err?[1,0.3,0.35]:isCore?[1,0.86,0.58]:s.rgb);
      gl.uniform1f(mesh.u.uGlow,isCore?s.glow*0.45:s.glow);
      gl.bindVertexArray(m.vao);gl.drawArrays(gl.TRIANGLES,0,m.count);
    }

    // glow sprites: halos, packets, trails, bursts, dust
    sprites.count=0;
    for(const s of stations){
      const isCore=s.id==='krx-review-coordinator';
      const pulse=s.status==='working'?0.5+0.5*Math.sin(time*6+s.angle):0.6;
      sprites.push([s.pos[0],s.y+0.15,s.pos[2]],(isCore?2.4:1.7)*(0.6+s.glow*0.6),isCore?[1,0.72,0.4]:s.rgb,(isCore?0.1+s.glow*0.25:0.18+s.glow*0.55*pulse)+(s.id===selected?0.25:0));
      if(s.status==='working'){
        for(let k=0;k<3;k++){const a=time*2.2+k*TAU/3;
          sprites.push([s.pos[0]+Math.cos(a)*0.95,s.y+Math.sin(a*1.3)*0.25,s.pos[2]+Math.sin(a)*0.95],0.22,s.rgb,0.9);}
      }
    }
    for(const f of state?.flights??[]){
      const A=byId.get(f.from),B=byId.get(f.to);if(!A||!B)continue;
      const pa=[A.pos[0],A.y,A.pos[2]],pb=[B.pos[0],B.y,B.pos[2]];
      const lift=0.9+Math.hypot(pa[0]-pb[0],pa[2]-pb[2])*0.16;
      const t=clamp(f.progress,0,1),e=t<0.5?2*t*t:1-(-2*t+2)**2/2;
      for(let k=0;k<16;k++){
        const tt=e-k*0.018;if(tt<0)break;
        const c=k<2?[1,1,1]:A.rgb.map((x,i)=>lerp(x,B.rgb[i],tt));
        sprites.push(arc(pa,pb,lift,tt),k===0?0.55:0.36*(1-k/16),c,k===0?1.4:0.9*(1-k/16));
      }
    }
    for(let i=bursts.length-1;i>=0;i--){
      const b=bursts[i];b.age+=dt;if(b.age>1.1){bursts.splice(i,1);continue;}
      for(let k=0;k<14;k++){const a=k/14*TAU;const r=b.age*2.2;
        sprites.push([b.pos[0]+Math.cos(a)*r,b.pos[1]+Math.sin(b.age*3)*0.2,b.pos[2]+Math.sin(a)*r],0.2,b.rgb,(1-b.age/1.1)*0.9);}
      sprites.push(b.pos,1.2+b.age*3,b.rgb,(1-b.age/1.1)*0.8);
    }
    for(const d of dust){
      const y=(d.y+time*d.v)%7;
      sprites.push([Math.cos(d.a+time*0.02)*d.r,y,Math.sin(d.a+time*0.02)*d.r],d.s*3,[0.55,0.9,0.85],0.25*Math.sin(y/7*Math.PI));
    }
    gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);gl.depthMask(false);
    gl.useProgram(sprite.p);gl.uniformMatrix4fv(sprite.u.uVP,false,vp);gl.uniform3fv(sprite.u.uRight,right);gl.uniform3fv(sprite.u.uUp,upv);
    gl.bindVertexArray(sprites.vao);gl.bindBuffer(gl.ARRAY_BUFFER,sprites.buf);gl.bufferSubData(gl.ARRAY_BUFFER,0,sprites.data,0,sprites.count*8);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,sprites.count);
    gl.depthMask(true);
    if(targets&&post)finishPost();

    // labels: project, then nudge overlapping chips upward (nearest keep their place)
    const placed=[],items=[];
    for(const s of stations){
      const node=labelNodes.get(s.id);if(!node)continue;
      const p=project([s.pos[0],s.id==='krx-review-coordinator'?-0.15:s.y+1.05,s.pos[2]]);
      if(!p){node.n.hidden=true;continue;}
      node.w=node.w||node.n.offsetWidth||64;node.h=node.h||node.n.offsetHeight||24;
      items.push({s,node,p});
    }
    items.sort((a,b)=>a.p.depth-b.p.depth);
    for(const {s,node,p} of items){
      let x=p.x,y=p.y;const w=node.w,h=node.h;
      for(let k=0;k<6;k++){
        const hit=placed.find(r=>Math.abs(r.x-x)<(r.w+w)/2+4&&Math.abs(r.y-y)<(r.h+h)/2+2);
        if(!hit)break;
        y=hit.y-(hit.h+h)/2-3;
      }
      placed.push({x,y,w,h});
      node.n.hidden=false;
      node.n.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
      node.n.style.opacity=String(clamp(1.35-p.depth/34,0.35,1));
      node.n.dataset.status=s.status;node.n.toggleAttribute('data-selected',s.id===selected);
      const text=s.status==='idle'?'':s.status==='working'?'작업':s.status==='active'?'진행':s.status==='done'?'완료':s.status==='waiting'?'대기':s.status==='stale'?'갱신 없음':'오류';
      if(node.st.textContent!==text){node.st.textContent=text;node.w=0;}
    }
  }
  raf=requestAnimationFrame(frame);

  return {
    setState,select,
    setAutoRotate(on){cam.auto=!!on&&!reducedMotion;},
    reset(){select(null);cam.yaw=-0.55;cam.pitch=0.42;cam.dist=17.5;cam.auto=!reducedMotion;},
    dispose(){disposed=true;cancelAnimationFrame(raf);ro.disconnect();},
  };
}
export {stationById};
