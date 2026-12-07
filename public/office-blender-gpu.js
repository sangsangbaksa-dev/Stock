// A bounded renderer for Market Desk's locally authored Blender scene. Static
// meshes are uploaded once, not reprojected and painter-sorted on every step.
// No network, clocks, animation loop, external shader code, or model clients.
const STRIDE=16, MAX_STATIC=75000, MAX_POINTS=110000, MAX_DYNAMIC=40000;
const VS='attribute vec3 aPosition;attribute vec4 aColor;uniform mat4 uProjection;uniform float uFloor;varying lowp vec4 vColor;void main(){vColor=aColor;gl_Position=uProjection*vec4(aPosition+vec3(0.,uFloor,0.),1.);}';
const FS='precision mediump float;varying lowp vec4 vColor;void main(){gl_FragColor=vColor;}';
const invalid=()=>{throw new Error('invalid office mesh');};
const integer=Number.isSafeInteger, finite=Number.isFinite;
const hexPattern=/^#[\da-f]{6}$/i, rgbPattern=/^rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/;
const hexColor=h=>[parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];
const createBlock=n=>{
  const storage=new ArrayBuffer(n*STRIDE);
  return {storage,xyz:new Float32Array(storage),rgba:new Uint8Array(storage),capacity:n};
};
function vertex(block,n,x,y,z,r,g,b){
  const f=n*4,i=n*STRIDE+12;
  block.xyz[f]=x;block.xyz[f+1]=y;block.xyz[f+2]=z;
  block.rgba[i]=r;block.rgba[i+1]=g;block.rgba[i+2]=b;block.rgba[i+3]=255;
}
function packStatic(model){
  if(model?.schema!==1||model.kind!=='market-desk-blender-mesh'||model.unitsPerMetre!==1000||
    !Array.isArray(model.palette)||!model.palette.length||model.palette.length>384||
    !Array.isArray(model.floors)||model.floors.length!==3)return invalid();
  const palette=model.palette.map(c=>typeof c==='string'&&hexPattern.test(c)?hexColor(c):invalid());
  const found=new Map();let total=0;
  for(const row of model.floors){
    const {level,positions:p,triangles:t}=row??{};
    if(!integer(level)||level<1||level>3||found.has(level)||!Array.isArray(p)||p.length<9||
      p.length%3||p.length>MAX_POINTS*3||!Array.isArray(t)||!t.length||t.length%4)return invalid();
    const count=t.length/4,cut='interiorTriangleStart' in row?row.interiorTriangleStart:count;
    if(!integer(cut)||cut<0||cut>count)return invalid();
    total+=count;if(total>MAX_STATIC)return invalid();
    for(const x of p)if(!integer(x)||Math.abs(x)>128000)return invalid();
    const block=createBlock(count*3);
    for(let j=0,n=0;j<t.length;j+=4){
      const a=t[j],b=t[j+1],c=t[j+2],k=t[j+3],max=p.length/3;
      if(!integer(a)||a<0||a>=max||!integer(b)||b<0||b>=max||!integer(c)||c<0||c>=max||
        !integer(k)||k<0||k>=palette.length)return invalid();
      const ia=a*3,ib=b*3,ic=c*3,ux=p[ib]-p[ia],uy=p[ib+1]-p[ia+1],uz=p[ib+2]-p[ia+2],
        vx=p[ic]-p[ia],vy=p[ic+1]-p[ia+1],vz=p[ic+2]-p[ia+2],
        nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,len=Math.hypot(nx,ny,nz);
      // The palette is sRGB. Soft sky illumination and a warm diagonal key
      // keep the cutaway readable, including inside faces; no live shadow pass.
      const light=.78+.22*Math.max(0,len?(nx*-.38+ny*.86+nz*.33)/len:0);
      const color=palette[k],r=Math.round(color[0]*light),g=Math.round(color[1]*light),bl=Math.round(color[2]*light);
      for(const i of [ia,ib,ic])vertex(block,n++,p[i]/1000,p[i+1]/1000,p[i+2]/1000,r,g,bl);
    }
    found.set(level,{bytes:block.rgba,count:count*3,cut:cut*3});
  }
  return found;
}
function prepareDynamic(batch,faces){
  if(!Array.isArray(faces)||faces.length>MAX_DYNAMIC)return invalid();
  let count=0;
  for(const face of faces){
    const v=face?.vertices;
    if(!Array.isArray(v)||v.length<3||v.length>32)return invalid();
    count+=(v.length-2)*3;if(count>3*MAX_DYNAMIC)return invalid();
  }
  if(!batch.scratch||batch.scratch.capacity<count)batch.scratch=createBlock(Math.max(12,Math.min(3*MAX_DYNAMIC,Math.ceil(count*1.25))));
  const block=batch.scratch,colors=new Map();let n=0;
  for(const {vertices,color} of faces){
    let rgb=colors.get(color);
    if(!rgb){
      const m=typeof color==='string'&&color.length<=20?rgbPattern.exec(color):null;
      if(!m)return invalid();rgb=[+m[1],+m[2],+m[3]];if(rgb.some(v=>v>255))return invalid();
      colors.set(color,rgb);
    }
    for(const p of vertices)if(!Array.isArray(p)||p.length!==3||!p.every(x=>finite(x)&&Math.abs(x)<=128))return invalid();
    for(let j=1;j+1<vertices.length;j++)for(const q of [vertices[0],vertices[j],vertices[j+1]])
      vertex(block,n++,q[0],q[1],q[2],rgb[0],rgb[1],rgb[2]);
  }
  return {bytes:block.rgba.subarray(0,n*STRIDE),count:n};
}

// projection is a column-major 4×4 world-to-clip matrix, including near/far.
// width/height are framebuffer pixels. render({floors:[],...}) clears transparently.
// Interior mode draws optional walls/ceiling after the cutaway triangle prefix.
// Static floor coordinates and dynamic convex polygons use metres; offsets
// translate each storey on +Y. Supply a new dynamicFaces reference on change.
export function createOfficeBlenderGPU(canvas,model,{onUnavailable}={}){
  let gl,program,disposed=false,notified=false,off=()=>{},owned=[];
  const stats={frames:0,lastDrawCalls:0,staticUploads:0,dynamicUploads:0,staticTriangles:0,lastTriangles:0};
  const batches=new Map();
  const notify=why=>{if(!notified){notified=true;onUnavailable?.(why);}};
  function dispose(){
    if(disposed)return;disposed=true;off();
    if(gl){for(const b of owned)gl.deleteBuffer(b);if(program)gl.deleteProgram(program);}
    batches.clear();owned=[];
  }
  let mesh;try{mesh=packStatic(model);}catch{notify('invalid-model');return null;}
  try{
    gl=canvas?.getContext?.('webgl',{alpha:true,depth:true,stencil:false,antialias:true,
      premultipliedAlpha:false,preserveDrawingBuffer:false,powerPreference:'low-power'});
    if(!gl){notify('webgl-unavailable');return null;}
    const lost=e=>{e.preventDefault();dispose();notify('context-lost');};
    canvas.addEventListener('webglcontextlost',lost);off=()=>canvas.removeEventListener('webglcontextlost',lost);
    program=gl.createProgram();if(!program)throw Error();
    const shaders=[];
    try{
      for(const [type,source] of [[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,FS]]){
        const s=gl.createShader(type);if(!s)throw Error();shaders.push(s);
        gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error();
        gl.attachShader(program,s);
      }
      gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error();
    }finally{for(const s of shaders)gl.deleteShader(s);}
    const pos=gl.getAttribLocation(program,'aPosition'),col=gl.getAttribLocation(program,'aColor'),
      matrix=gl.getUniformLocation(program,'uProjection'),offset=gl.getUniformLocation(program,'uFloor');
    if(pos<0||col<0||matrix===null||offset===null)throw Error();
    const gpuBuffer=()=>{const b=gl.createBuffer();if(!b)throw Error();owned.push(b);return b;};
    for(const [level,{bytes,count,cut}] of mesh){
      const fixed=gpuBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,fixed);gl.bufferData(gl.ARRAY_BUFFER,bytes,gl.STATIC_DRAW);
      batches.set(level,{fixed,count,cut,mutable:null,dynamicCount:0,lastFaces:null,scratch:null});
      stats.staticUploads++;stats.staticTriangles+=count/3;
    }
    // The model JSON and CPU-side static data are no longer retained.
    mesh=null;model=null;
    if(gl.getError()!==gl.NO_ERROR)throw Error();
    const cap=gl.getParameter(gl.MAX_VIEWPORT_DIMS),cw=Math.min(4096,cap[0]),ch=Math.min(4096,cap[1]);
    gl.useProgram(program);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);
    gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.clearColor(0,0,0,0);
    gl.enableVertexAttribArray(pos);gl.enableVertexAttribArray(col);
    const draw=(buf,count)=>{
      gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.vertexAttribPointer(pos,3,gl.FLOAT,false,STRIDE,0);
      gl.vertexAttribPointer(col,4,gl.UNSIGNED_BYTE,true,STRIDE,12);gl.drawArrays(gl.TRIANGLES,0,count);
      stats.lastDrawCalls++;stats.lastTriangles+=count/3;
    };
    function render({projection,floors,width,height,interior=false}={}){
      if(disposed)return false;
      if(!Number.isSafeInteger(width)||width<1||!Number.isSafeInteger(height)||height<1||
        !projection||projection.length!==16||!Array.prototype.every.call(projection,finite)||!Array.isArray(floors)||floors.length>3)return false;
      const seen=new Set();
      for(const floor of floors){
        if(!floor||!batches.has(floor.level)||seen.has(floor.level)||!finite(floor.offset)||Math.abs(floor.offset)>128)return false;
        seen.add(floor.level);
      }
      try{
        const scale=Math.min(1,cw/width,ch/height,Math.sqrt(4194304/width/height)),
          w=Math.max(1,Math.floor(width*scale)),h=Math.max(1,Math.floor(height*scale));
        if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;
        gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.uniformMatrix4fv(matrix,false,projection);
        stats.lastDrawCalls=0;stats.lastTriangles=0;
        for(const {level,offset:y,dynamicFaces} of floors){
          const b=batches.get(level);gl.uniform1f(offset,y);const count=interior?b.count:b.cut;if(count)draw(b.fixed,count);
          if(!dynamicFaces?.length)continue;
          if(b.lastFaces!==dynamicFaces){
            const pack=prepareDynamic(b,dynamicFaces);
            if(!b.mutable)b.mutable=gpuBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b.mutable);
            gl.bufferData(gl.ARRAY_BUFFER,pack.bytes,gl.DYNAMIC_DRAW);
            b.dynamicCount=pack.count;b.lastFaces=dynamicFaces;stats.dynamicUploads++;
          }
          if(b.dynamicCount)draw(b.mutable,b.dynamicCount);
        }
        stats.frames++;return true;
      }catch{dispose();notify('render-failed');return false;}
    }
    return {render,dispose,get stats(){return {...stats};}};
  }catch{dispose();notify('webgl-initialization-failed');return null;}
}
