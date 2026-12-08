// A bounded renderer for Market Desk's locally authored Blender scene. Static
// meshes are uploaded once, not reprojected and painter-sorted on every step.
// No network, clocks, animation loop, external shader code, or model clients.
const STRIDE=16, MAX_STATIC=75000, MAX_POINTS=110000, MAX_DYNAMIC=40000;
const VS='attribute vec3 aPosition;attribute vec4 aColor;uniform mat4 uProjection;uniform float uFloor;varying lowp vec4 vColor;void main(){vColor=aColor;gl_Position=uProjection*vec4(aPosition+vec3(0.,uFloor,0.),1.);}';
const FS='precision mediump float;varying lowp vec4 vColor;void main(){gl_FragColor=vColor;}';
const LABEL_VS='attribute vec3 aPosition;attribute vec2 aUV;uniform mat4 uProjection;varying mediump vec2 vUV;void main(){vUV=aUV;gl_Position=uProjection*vec4(aPosition,1.);}';
const LABEL_FS='precision mediump float;varying mediump vec2 vUV;uniform sampler2D uAtlas;void main(){gl_FragColor=texture2D(uAtlas,vUV);}';
const LABEL_STRIDE=20, ATLAS_WIDTH=512, ATLAS_HEIGHT=256;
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
// Six finished sign graphics rasterized with Noto Sans CJK KR (SIL OFL 1.1,
// https://github.com/notofonts/noto-cjk/blob/main/Sans/LICENSE). No font data or
// reusable glyph map is distributed. Regeneration recipe: office-blender-gpu.test.js.
// Bounded format: small LZ dictionary over 8-bit (run, ink ID + 4-bit alpha)
// pairs. Loading these pixels avoids a first-person pause for OS font raster.
const SIGN_RLE_SIZE=28344, SIGN_INKS=[[232,187,115],[238,240,221],[199,213,199],[244,223,172]];
const SIGN_ART=[
  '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',
  'hPYLJQwCCAECDQABJQEsAS0BJgIAASICLwEuASsBIwEAASYELwEjASaCEgAEKgEhAoEoAAgvASsBAAEoBYEaAAkpAS0CAAEhASmCIAAJIgIAASkB',
  'LwEigToAEQEvASEBAAEjASwBLwEpASEwk9AAgmQChYoBjMwAAjkCgYoDgYoC/8oA0MoAiKAPFQoIDwEEDAABJAQvASYBAAEiAS8BLYJwAAEtg4IA',
  'AgMsgb4AAwEvAoEUAAUqAgABKIYcAIHuAIEYAIXEAAMrAy+CCACBwAABJ4jAAAUtAy8BJ428AAUHPwE7C4GkBwE+goQHATKGVAKBIgWJNgMBNovY',
  'Dv+8ALq8AITiEQEEh74ACSsBLwEkASMBLoKaAIHEAIHMAAEngoAAgYYAAiIDg44AgRICASqBpAABAoEyAIFIAoIWAIK0AIE6AAEjgeQAgkgCg0IA',
  'gQgAASyGygCBHgAFJwEhASiPRgKEzgCCtgQBBYOYBQE9gRAA/7gAvbgAgvoTgW4QgagGhbgABC8BKQKDqAABI4a2AIGSA4IqAoq2AAcoAS8CAAEu',
  'ghAAASWOuACBTAKBDgCBtgOBFACB3gABIoS2AAEkgbYAATaCpgsBGIf2BgE2gg4NiNwHAQuKvhL/rgCprgABKIT0AQICAIJAAAEljwICBAIsASmE',
  'yAEDIgEjgpoDg+4BAyIBLYLWAIuiAAQqAS0DgVYCgSYAgaAAAywBKIaGAwEugyQCAZX/egCBRgCBXgGDdACHcgSB0AUCJgOECAABBIVEBAEugl4A',
  'ASyOcgAEKwEsA4J4AIJyAAUsAScBLoLWAYFyAAIlAoFUAAIilPdyAIxeAYJkAIWQBoVyAgMsAS6CZgCBtgaBTAUBLpxWAQUsASEBL4KGAoECBAEj',
  'goACASr1cgABKZBYAwEEi24AASKCaACBHgEBLILAB5FQA4FYAIVQA4F0AIF6AAUvASEEAIGiAfBqAAMrAS2BSAABAoaQBY5qAIFgAYEqA4MGAIEg',
  'AYEIAI+QBYUCB4OQBYIyBwQCLwIhgtIIBSEBLQEr+nQAgfAHgS4AiHAABAMsASSGCgWBIAKBdgACJAKBIAGBNgGIbgAEAgABLIbsB4FmAAIhAoEG',
  'AwEngUQI5WIABioAAScCLoIYAoZiAAEEgfoCiMwFhvgBgWIBjWAAASKE5ggBI4YSAAEqhMwDgQgAAy4BKIOwBOVoAOn8IcsGAJXUIqcCAIO+Dem0',
  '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',
  'AP+kJffaJaUCAAIrAA==',
].join('');
function signPixels(){
  const source=atob(SIGN_ART),runs=new Uint8Array(SIGN_RLE_SIZE);let i=0,o=0;
  while(i<source.length){
    const token=source.charCodeAt(i++),copy=(token&128)!==0,n=copy?(token&127)+3:token;
    if(!n||o+n>runs.length)throw Error();
    if(copy){
      if(i+2>source.length)throw Error();
      const delta=source.charCodeAt(i++)+(source.charCodeAt(i++)<<8);
      if(delta<1||delta>o)throw Error();
      for(let j=0;j<n;j++,o++)runs[o]=runs[o-delta];
    }else{
      if(i+n>source.length)throw Error();
      for(let j=0;j<n;j++,o++)runs[o]=source.charCodeAt(i++);
    }
  }
  if(o!==runs.length)throw Error();
  const pixels=new Uint8Array(ATLAS_WIDTH*ATLAS_HEIGHT*4);o=0;
  for(let j=0;j<runs.length;j+=2){
    const n=runs[j],ink=runs[j+1],a=(ink&15)*17,c=SIGN_INKS[ink>>4];
    if(!n||!c||o+n*4>pixels.length)throw Error();
    if(!a){o+=n*4;continue;}
    const r=Math.round(c[0]*a/255),g=Math.round(c[1]*a/255),b=Math.round(c[2]*a/255);
    for(let k=0;k<n;k++){pixels[o++]=r;pixels[o++]=g;pixels[o++]=b;pixels[o++]=a;}
  }
  if(o!==pixels.length)throw Error();
  return pixels;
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
// Also used by the offline renderer quality check; buffers are owned by the caller.
export function packOfficeStaticFloors(model){
  if(model?.schema!==1||model.kind!=='market-desk-blender-mesh'||model.unitsPerMetre!==1000||
    !Array.isArray(model.palette)||!model.palette.length||model.palette.length>384||
    !Array.isArray(model.floors)||model.floors.length!==3)return invalid();
  const palette=model.palette.map(c=>typeof c==='string'&&hexPattern.test(c)?hexColor(c):invalid());
  // Preserve the authored lamp swatch, independent of palette ordering.
  const fixtures=model.palette.map(c=>c.toLowerCase()==='#fff0c0');
  const found=new Map();let total=0;
  for(const row of model.floors){
    const {level,positions:p,triangles:t}=row??{};
    if(!integer(level)||level<1||level>3||found.has(level)||!Array.isArray(p)||p.length<9||
      p.length%3||p.length>MAX_POINTS*3||!Array.isArray(t)||!t.length||t.length%4)return invalid();
    const count=t.length/4,cut='interiorTriangleStart' in row?row.interiorTriangleStart:count;
    const exteriorEnd='exteriorTriangleEnd' in row?row.exteriorTriangleEnd:count;
    if(!integer(cut)||cut<0||cut>count||!integer(exteriorEnd)||exteriorEnd<cut||exteriorEnd>count)return invalid();
    total+=count;if(total>MAX_STATIC)return invalid();
    for(const x of p)if(!integer(x)||Math.abs(x)>128000)return invalid();
    const block=createBlock(count*3);
    // All three storeys share the same west glazing and south entrance. Bake a
    // broad daylight gradient and darker floor contact into each static point
    // once. Shared triangle corners sample the identical field: no diagonal
    // seams, no animated lighting, extra attributes, textures or shader passes.
    const pointLight=new Float32Array(p.length/3);
    for(let i=0,q=0;i<p.length;i+=3,q++){
      const west=Math.max(0,Math.min(1,(7000-p[i])/14000)),
        south=Math.max(0,Math.min(1,(p[i+2]+4000)/8500)),
        height=Math.max(0,Math.min(1,p[i+1]/2400));
      pointLight[q]=.61*west+.24*south+.15*height;
    }
    for(let j=0,n=0;j<t.length;j+=4){
      const a=t[j],b=t[j+1],c=t[j+2],k=t[j+3],max=p.length/3;
      if(!integer(a)||a<0||a>=max||!integer(b)||b<0||b>=max||!integer(c)||c<0||c>=max||
        !integer(k)||k<0||k>=palette.length)return invalid();
      const ia=a*3,ib=b*3,ic=c*3,ux=p[ib]-p[ia],uy=p[ib+1]-p[ia+1],uz=p[ib+2]-p[ia+2],
        vx=p[ic]-p[ia],vy=p[ic+1]-p[ia+1],vz=p[ic+2]-p[ia+2],
        nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,len=Math.hypot(nx,ny,nz);
      // A warm west/south key and cool shadow fill separate limestone,
      // window reveals and soffits. This is an art-directed sRGB bake, not a
      // physical daylight estimate. The authored fixture lamp is self-lit.
      const inv=len?1/len:0,up=Math.max(0,ny*inv),
        sun=Math.max(0,(-.76*nx+.48*ny+.44*nz)*inv),
        lamp=fixtures[k];
      const color=palette[k],base=.64+.11*up+.18*sun;
      const red=base+.035*sun,green=base+.015,blue=base+.075*(1-sun);
      for(const i of [ia,ib,ic]){
        const daylight=.18*pointLight[i/3];
        vertex(block,n++,p[i]/1000,p[i+1]/1000,p[i+2]/1000,
          lamp?color[0]:Math.min(255,Math.round(color[0]*(red+daylight))),
          lamp?color[1]:Math.min(255,Math.round(color[1]*(green+.86*daylight))),
          lamp?color[2]:Math.min(255,Math.round(color[2]*(blue+.57*daylight))));
      }
    }
    found.set(level,{bytes:block.rgba,count:count*3,cut:cut*3,exteriorEnd:exteriorEnd*3});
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
    if(gl&&!gl.isContextLost()){
      for(const b of owned)gl.deleteBuffer(b);
      if(program)gl.deleteProgram(program);
      if(signLayer?.texture)gl.deleteTexture(signLayer.texture);
      if(signLayer?.program)gl.deleteProgram(signLayer.program);
      // The layer never reuses a detached canvas. Release its graphics
      // context now, rather than letting retained canvases exhaust the
      // browser's context pool until it runs garbage collection. The loss
      // listener was removed above, so this intentional close is silent.
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    gl=null;program=null;canvas=null;signLayer=null;
    batches.clear();owned=[];
  }
  let mesh;try{mesh=packOfficeStaticFloors(model);}catch{notify('invalid-model');return null;}
  try{
    gl=canvas?.getContext?.('webgl',{alpha:true,depth:true,stencil:false,antialias:true,
      premultipliedAlpha:false,preserveDrawingBuffer:false,powerPreference:'low-power'});
    if(!gl){notify('webgl-unavailable');return null;}
    const lost=()=>{dispose();notify('context-lost');};
    canvas.addEventListener('webglcontextlost',lost);off=()=>canvas.removeEventListener('webglcontextlost',lost);
    program=makeProgram(gl,VS,FS);
    const pos=gl.getAttribLocation(program,'aPosition'),col=gl.getAttribLocation(program,'aColor'),
      matrix=gl.getUniformLocation(program,'uProjection'),offset=gl.getUniformLocation(program,'uFloor');
    if(pos<0||col<0||matrix===null||offset===null)throw Error();
    const gpuBuffer=()=>{const b=gl.createBuffer();if(!b)throw Error();owned.push(b);return b;};
    for(const [level,{bytes,count,cut,exteriorEnd}] of mesh){
      const fixed=gpuBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,fixed);gl.bufferData(gl.ARRAY_BUFFER,bytes,gl.STATIC_DRAW);
      batches.set(level,{fixed,count,cut,exteriorEnd,mutable:null,dynamicCount:0,lastFaces:null,scratch:null,signs:[]});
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
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,ATLAS_WIDTH,ATLAS_HEIGHT,0,gl.RGBA,gl.UNSIGNED_BYTE,signPixels());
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
    function render({projection,floors,width,height,interior=false,exterior=false}={}){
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
          const b=batches.get(level);gl.uniform1f(offset,y);const count=exterior?b.exteriorEnd:interior?b.count:b.cut;if(count)draw(b.fixed,count);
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
