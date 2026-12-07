// A bounded renderer for Market Desk's locally authored Blender scene. Static
// meshes are uploaded once, not reprojected and painter-sorted on every step.
// No network, clocks, animation loop, external shader code, or model clients.
const STRIDE=16, MAX_STATIC=75000, MAX_POINTS=110000, MAX_DYNAMIC=40000;
const VS='attribute vec3 aPosition;attribute vec4 aColor;uniform mat4 uProjection;uniform float uFloor;varying lowp vec4 vColor;void main(){vColor=aColor;gl_Position=uProjection*vec4(aPosition+vec3(0.,uFloor,0.),1.);}';
const FS='precision mediump float;varying lowp vec4 vColor;void main(){gl_FragColor=vColor;}';
const LABEL_VS='attribute vec3 aPosition;attribute vec2 aUV;uniform mat4 uProjection;varying mediump vec2 vUV;void main(){vUV=aUV;gl_Position=uProjection*vec4(aPosition,1.);}';
const LABEL_FS='precision mediump float;varying mediump vec2 vUV;uniform sampler2D uAtlas;void main(){gl_FragColor=texture2D(uAtlas,vUV);}';
const LABEL_STRIDE=20, ATLAS_WIDTH=512, ATLAS_HEIGHT=256;
const SIGN_COPY=[
  ['운영 관제','OPERATIONS'],['리서치 스튜디오','RESEARCH'],['의사결정실','BOARDROOM'],
];
const TILE_WIDTH=244, TILE_HEIGHT=64;
const tile=(level,east)=>[east==='→'?6:262,6+(level-1)*80];
function makeProgram(gl,vs,fs){
  const program=gl.createProgram();if(!program)throw Error();
  const shaders=[];
  try{
    for(const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
      const shader=gl.createShader(type);if(!shader)throw Error();shaders.push(shader);
      gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error();
      gl.attachShader(program,shader);
    }
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error();
    return program;
  }catch(error){gl.deleteProgram(program);throw error;}
  finally{for(const shader of shaders)gl.deleteShader(shader);}
}
function paintSignAtlas(doc){
  const canvas=doc.createElement('canvas');canvas.width=ATLAS_WIDTH;canvas.height=ATLAS_HEIGHT;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error();
  for(const [i,[ko,en]] of SIGN_COPY.entries())for(const east of ['→','←']){
    const [x,y]=tile(i+1,east);
    // Preserve the Canvas directory's original layout, a fixed local string set.
    ctx.setTransform(TILE_WIDTH/220,0,0,TILE_HEIGHT/39,x,y);
    ctx.fillStyle='#e8bb73';ctx.fillRect(0,0,3,39);
    ctx.font='700 18px system-ui,sans-serif';ctx.fillText('0'+(i+1),9,25);
    ctx.fillStyle='#eef0dd';ctx.font='650 12px system-ui,sans-serif';ctx.fillText(ko,40,16,91);
    ctx.fillStyle='#c7d5c7';ctx.font='600 9px system-ui,sans-serif';ctx.fillText(en,40,29,91);
    ctx.fillStyle='#f4dfac';ctx.font='600 12px system-ui,sans-serif';ctx.fillText('계단·승강기 '+east,135,24,81);
  }
  return canvas;
}
function packSignPlanes(storage,batches){
  let o=0;
  for(const [face,y] of batches){
    const [a,b,c]=face.vertices,ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],
      vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2],
      nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,len=Math.hypot(nx,ny,nz);
    if(len<1e-6)continue;
    // Lettering is 1 mm in front of the physical board on each side. Nothing
    // here bypasses perspective clipping or building/avatar depth testing.
    const gap=.001/len,[x,top]=tile(face.sign.floor,face.sign.east);
    for(const i of [0,1,2,0,2,3]){
      const p=face.vertices[i];
      storage[o++]=p[0]+nx*gap;storage[o++]=p[1]+y+ny*gap;storage[o++]=p[2]+nz*gap;
      storage[o++]=(x+((i===1||i===2)?TILE_WIDTH:0))/ATLAS_WIDTH;
      storage[o++]=(top+(i<2?TILE_HEIGHT:0))/ATLAS_HEIGHT;
    }
  }
  return o;
}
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
function prepareDynamic(batch,faces,level){
  if(!Array.isArray(faces)||faces.length>MAX_DYNAMIC)return invalid();
  let count=0;
  for(const face of faces){
    const v=face?.vertices;
    if(!Array.isArray(v)||v.length<3||v.length>32)return invalid();
    count+=(v.length-2)*3;if(count>3*MAX_DYNAMIC)return invalid();
  }
  if(!batch.scratch||batch.scratch.capacity<count)batch.scratch=createBlock(Math.max(12,Math.min(3*MAX_DYNAMIC,Math.ceil(count*1.25))));
  const block=batch.scratch,colors=new Map(),signs=new Map();let n=0;
  for(const face of faces){
    const {vertices,color,sign}=face;
    let rgb=colors.get(color);
    if(!rgb){
      const m=typeof color==='string'&&color.length<=20?rgbPattern.exec(color):null;
      if(!m)return invalid();rgb=[+m[1],+m[2],+m[3]];if(rgb.some(v=>v>255))return invalid();
      colors.set(color,rgb);
    }
    for(const p of vertices)if(!Array.isArray(p)||p.length!==3||!p.every(x=>finite(x)&&Math.abs(x)<=128))return invalid();
    if(vertices.length===4&&sign?.floor===level&&(sign.east==='→'||sign.east==='←')&&!signs.has(sign.east))signs.set(sign.east,face);
    for(let j=1;j+1<vertices.length;j++)for(const q of [vertices[0],vertices[j],vertices[j+1]])
      vertex(block,n++,q[0],q[1],q[2],rgb[0],rgb[1],rgb[2]);
  }
  return {bytes:block.rgba.subarray(0,n*STRIDE),count:n,signs:[...signs.values()]};
}

// projection is a column-major 4×4 world-to-clip matrix, including near/far.
// width/height are framebuffer pixels. render({floors:[],...}) clears transparently.
// Interior mode draws optional walls/ceiling after the cutaway triangle prefix.
// Static floor coordinates and dynamic convex polygons use metres; offsets
// translate each storey on +Y. Supply a new immutable dynamicFaces reference
// on change. An authored board face may carry sign:{floor:level,east:'→'|'←'};
// its four consistently outward-wound corners are [BL,BR,TR,TL].
export function createOfficeBlenderGPU(canvas,model,{onUnavailable}={}){
  let gl,program,disposed=false,notified=false,off=()=>{},owned=[],signLayer=null;
  const stats={frames:0,lastDrawCalls:0,staticUploads:0,dynamicUploads:0,staticTriangles:0,lastTriangles:0,
    signTextureUploads:0,signUploads:0,lastSignDraws:0};
  const batches=new Map();
  const notify=why=>{if(!notified){notified=true;onUnavailable?.(why);}};
  function dispose(){
    if(disposed)return;disposed=true;off();
    if(gl){
      for(const b of owned)gl.deleteBuffer(b);
      if(program)gl.deleteProgram(program);
      if(signLayer?.texture)gl.deleteTexture(signLayer.texture);
      if(signLayer?.program)gl.deleteProgram(signLayer.program);
    }
    signLayer=null;
    batches.clear();owned=[];
  }
  let mesh;try{mesh=packStatic(model);}catch{notify('invalid-model');return null;}
  try{
    gl=canvas?.getContext?.('webgl',{alpha:true,depth:true,stencil:false,antialias:true,
      premultipliedAlpha:false,preserveDrawingBuffer:false,powerPreference:'low-power'});
    if(!gl){notify('webgl-unavailable');return null;}
    const lost=e=>{e.preventDefault();dispose();notify('context-lost');};
    canvas.addEventListener('webglcontextlost',lost);off=()=>canvas.removeEventListener('webglcontextlost',lost);
    program=makeProgram(gl,VS,FS);
    const pos=gl.getAttribLocation(program,'aPosition'),col=gl.getAttribLocation(program,'aColor'),
      matrix=gl.getUniformLocation(program,'uProjection'),offset=gl.getUniformLocation(program,'uFloor');
    if(pos<0||col<0||matrix===null||offset===null)throw Error();
    const gpuBuffer=()=>{const b=gl.createBuffer();if(!b)throw Error();owned.push(b);return b;};
    for(const [level,{bytes,count,cut}] of mesh){
      const fixed=gpuBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,fixed);gl.bufferData(gl.ARRAY_BUFFER,bytes,gl.STATIC_DRAW);
      batches.set(level,{fixed,count,cut,mutable:null,dynamicCount:0,lastFaces:null,scratch:null,signs:[]});
      stats.staticUploads++;stats.staticTriangles+=count/3;
    }
    // The model JSON and CPU-side static data are no longer retained.
    mesh=null;model=null;
    if(gl.getError()!==gl.NO_ERROR)throw Error();
    const cap=gl.getParameter(gl.MAX_VIEWPORT_DIMS),cw=Math.min(4096,cap[0]),ch=Math.min(4096,cap[1]);
    gl.useProgram(program);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);
    gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.clearColor(0,0,0,0);
    const draw=(buf,count)=>{
      gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.vertexAttribPointer(pos,3,gl.FLOAT,false,STRIDE,0);
      gl.vertexAttribPointer(col,4,gl.UNSIGNED_BYTE,true,STRIDE,12);gl.drawArrays(gl.TRIANGLES,0,count);
      stats.lastDrawCalls++;stats.lastTriangles+=count/3;
    };
    function drawSigns(planes,projection){
      if(!planes.length)return;
      if(!signLayer){
        const gpu=signLayer={};gpu.program=makeProgram(gl,LABEL_VS,LABEL_FS);
        gpu.texture=gl.createTexture();if(!gpu.texture)throw Error();
        gpu.pos=gl.getAttribLocation(gpu.program,'aPosition');gpu.uv=gl.getAttribLocation(gpu.program,'aUV');
        gpu.proj=gl.getUniformLocation(gpu.program,'uProjection');gpu.sampler=gl.getUniformLocation(gpu.program,'uAtlas');
        if(gpu.pos<0||gpu.uv<0||gpu.proj===null||gpu.sampler===null)throw Error();
        gpu.buf=gpuBuffer();gpu.scratch=new Float32Array(3*2*6*5);gpu.last=[];gpu.count=0;
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,gpu.texture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
        try{
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,paintSignAtlas(canvas.ownerDocument));
        }finally{gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);}
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.generateMipmap(gl.TEXTURE_2D);
        if(gl.getError()!==gl.NO_ERROR)throw Error();
        stats.signTextureUploads++;
      }
      const g=signLayer;
      gl.bindBuffer(gl.ARRAY_BUFFER,g.buf);
      if(g.last.length!==planes.length||planes.some(([face,y],i)=>g.last[i][0]!==face||g.last[i][1]!==y)){
        const n=packSignPlanes(g.scratch,planes);g.count=n/5;g.last=planes;
        gl.bufferData(gl.ARRAY_BUFFER,g.scratch.subarray(0,n),gl.STATIC_DRAW);stats.signUploads++;
      }
      if(!g.count)return;
      // The texture only contributes ink. Draw after all opaque objects so even
      // another floor can occlude it; no glyph writes to the depth buffer.
      gl.disableVertexAttribArray(pos);gl.disableVertexAttribArray(col);
      gl.useProgram(g.program);gl.uniformMatrix4fv(g.proj,false,projection);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,g.texture);gl.uniform1i(g.sampler,0);
      gl.enableVertexAttribArray(g.pos);gl.enableVertexAttribArray(g.uv);
      gl.vertexAttribPointer(g.pos,3,gl.FLOAT,false,LABEL_STRIDE,0);
      gl.vertexAttribPointer(g.uv,2,gl.FLOAT,false,LABEL_STRIDE,12);
      gl.depthMask(false);gl.enable(gl.CULL_FACE);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES,0,g.count);
      gl.depthMask(true);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);
      gl.disableVertexAttribArray(g.pos);gl.disableVertexAttribArray(g.uv);
      stats.lastDrawCalls++;stats.lastTriangles+=g.count/3;stats.lastSignDraws=1;
    }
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
        gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(program);
        gl.enableVertexAttribArray(pos);gl.enableVertexAttribArray(col);gl.uniformMatrix4fv(matrix,false,projection);
        stats.lastDrawCalls=0;stats.lastTriangles=0;stats.lastSignDraws=0;
        const signPlanes=[];
        for(const {level,offset:y,dynamicFaces} of floors){
          const b=batches.get(level);gl.uniform1f(offset,y);const count=interior?b.count:b.cut;if(count)draw(b.fixed,count);
          if(!dynamicFaces?.length)continue;
          if(b.lastFaces!==dynamicFaces){
            const pack=prepareDynamic(b,dynamicFaces,level);
            if(!b.mutable)b.mutable=gpuBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b.mutable);
            gl.bufferData(gl.ARRAY_BUFFER,pack.bytes,gl.DYNAMIC_DRAW);
            b.dynamicCount=pack.count;b.lastFaces=dynamicFaces;b.signs=pack.signs;stats.dynamicUploads++;
          }
          if(b.dynamicCount)draw(b.mutable,b.dynamicCount);
          for(const face of b.signs)signPlanes.push([face,y]);
        }
        drawSigns(signPlanes,projection);stats.frames++;return true;
      }catch{dispose();notify('render-failed');return false;}
    }
    return {render,dispose,get stats(){return {...stats};}};
  }catch{dispose();notify('webgl-initialization-failed');return null;}
}
