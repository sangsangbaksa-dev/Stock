import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createOfficeBlenderGPU} from '../public/office-blender-gpu.js';
function model(){
  return {schema:1,kind:'market-desk-blender-mesh',unitsPerMetre:1000,palette:['#ff0000','#0000ff'],
    floors:[1,2,3].map(level=>({level,positions:[-900,-900,0,900,-900,0,0,900,0,-900,-900,-500,900,-900,-500,0,900,-500],
      triangles:[0,1,2,0,3,4,5,1],interiorTriangleStart:1}))};
}
test('malformed Blender geometry and out-of-bounds storey ranges never allocate a GPU context',()=>{
  for(const breakIt of [
    m=>{m.schema=2;},m=>{m.unitsPerMetre=1;},m=>{m.floors.pop();},m=>{m.floors[1].level=1;},
    m=>{m.floors[1].positions[0]=Infinity;},m=>{m.floors[0].triangles[0]=6;},m=>{m.floors[0].triangles[3]=5;},
    m=>{m.floors[2].interiorTriangleStart=-1;},m=>{m.floors[2].interiorTriangleStart=3;},
    m=>{m.floors[2].interiorTriangleStart=null;},m=>{m.palette[0]='url(external)';},
  ]){
    const m=model();breakIt(m);const reason=[];let request=0;
    assert.equal(createOfficeBlenderGPU({getContext:()=>{request++;return null;}},m,{onUnavailable:r=>reason.push(r)}),null);
    assert.deepEqual(reason,['invalid-model']);assert.equal(request,0);
  }
});
test('unsupported WebGL reports it once with no animation or canvas mutation',()=>{
  const c={width:320,height:180,getContext:()=>null};const reasons=[];
  assert.equal(createOfficeBlenderGPU(c,model(),{onUnavailable:r=>reasons.push(r)}),null);
  assert.deepEqual(reasons,['webgl-unavailable']);assert.equal(c.width,320);assert.equal(c.height,180);
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
async function openTestCanvas(t){
  const {chromium}=await import(driver),browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(()=>browser.close());
  const page=await browser.newPage(),errors=[],source=await readFile(new URL('../public/office-blender-gpu.js',import.meta.url),'utf8');
  await page.route('**/*',async r=>{
    const url=r.request().url();
    if(url==='https://office.test/')return r.fulfill({contentType:'text/html',body:'<canvas id="stage" width="320" height="240"></canvas>'});
    if(url==='https://office.test/office-blender-gpu.js')return r.fulfill({contentType:'text/javascript',body:source});
    errors.push(url);return r.abort();
  });
  await page.goto('https://office.test/');
  return {page,errors};
}
test('WebGL pixels: storey interior, actor occlusion both directions, upload reuse and context loss',{skip:!driver,timeout:45_000},async t=>{
  const {page,errors}=await openTestCanvas(t);
  const result=await page.evaluate(async m=>{
    const {createOfficeBlenderGPU}=await import('./office-blender-gpu.js'),stage=document.querySelector('#stage'),reasons=[];
    const gpu=createOfficeBlenderGPU(stage,m,{onUnavailable:r=>reasons.push(r)});
    if(!gpu)return {error:reasons};
    const gl=stage.getContext('webgl'),projection=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
    const draw=(floor,interior=false)=>gpu.render({width:80,height:80,projection,floors:[floor],interior});
    const actor=z=>[{vertices:[[-.8,-.8,z],[.8,-.8,z],[0,.8,z]],color:'rgb(0, 249, 0)'}];
    const pixel=()=>{const p=new Uint8Array(4);gl.readPixels(40,40,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);return [...p];};
    const f={level:1,offset:0,dynamicFaces:actor(.5)},result={};
    draw(f);result.behind=pixel();
    draw(f);result.reuse=gpu.stats;
    f.dynamicFaces=actor(-.3);draw(f);result.ahead=pixel();
    draw(f,true);result.interiors=pixel();result.interiorStats=gpu.stats;
    result.invalid=gpu.render({width:80,height:80,projection,floors:[f,f]});
    gpu.render({width:80,height:80,projection,floors:[]});result.cleared=pixel();
    result.blank=gpu.stats;
    const ext=gl.getExtension('WEBGL_lose_context');
    if(!ext)throw Error('test GPU missing WEBGL_lose_context');
    const ended=new Promise(resolve=>stage.addEventListener('webglcontextlost',resolve,{once:true}));ext.loseContext();await ended;
    result.afterLoss=draw(f);result.reasons=reasons;gpu.dispose();gpu.dispose();
    return result;
  },model());
  assert.deepEqual(errors,[]);assert.ok(!result.error,'SwiftShader WebGL unavailable: '+result.error);
  const {behind,ahead,interiors,reuse,interiorStats}=result;
  assert.ok(behind[0]>180&&behind[1]===0&&behind[2]===0&&behind[3]===255);
  assert.deepEqual(ahead,[0,249,0,255]);assert.ok(interiors[2]>180&&interiors[0]===0&&interiors[1]===0);
  assert.equal(reuse.staticUploads,3);assert.equal(reuse.dynamicUploads,1);
  assert.equal(reuse.lastDrawCalls,2);assert.equal(reuse.lastTriangles,2);
  assert.equal(interiorStats.dynamicUploads,2);assert.equal(interiorStats.lastTriangles,3);
  assert.equal(result.invalid,false);assert.deepEqual(result.cleared,[0,0,0,0]);assert.equal(result.blank.lastDrawCalls,0);
  assert.deepEqual(result.reasons,['context-lost']);assert.equal(result.afterLoss,false);
});

test('WebGL directory ink is readable on both faces, hides behind real walls and reuses one atlas',
  {skip:!driver,timeout:45_000},async t=>{
  const {page,errors}=await openTestCanvas(t);
  const m=model();m.palette=['#232c24'];
  m.floors=m.floors.map(({level})=>({level,positions:[
    -900,-350,-250,900,-350,-250,900,350,-250,-900,350,-250,
    -1000,-400,400,0,-400,400,0,400,400,-1000,400,400,
  ],triangles:[0,1,2,0,0,2,3,0,4,5,6,0,4,6,7,0],interiorTriangleStart:2}));
  const result=await page.evaluate(async mesh=>{
    const {createOfficeBlenderGPU}=await import('./office-blender-gpu.js'),canvas=document.querySelector('#stage'),why=[];
    const gpu=createOfficeBlenderGPU(canvas,mesh,{onUnavailable:r=>why.push(r)});
    if(!gpu)return {why};
    const gl=canvas.getContext('webgl'),color='rgb(53, 73, 63)',w=320,h=240;
    const front={vertices:[[-.9,-.35,.02],[.9,-.35,.02],[.9,.35,.02],[-.9,.35,.02]],color,sign:{floor:1,east:'→'}};
    const back={vertices:[[.9,-.35,-.02],[-.9,-.35,-.02],[-.9,.35,-.02],[.9,.35,-.02]],color,sign:{floor:1,east:'←'}};
    const solid=[front,back].map(({vertices,color})=>({vertices,color}));
    const matrix=(fromFront)=>[fromFront?1:-1,0,0,0,0,1,0,0,0,0,fromFront?-1:1,0,0,0,0,1];
    function draw(faces,{fromFront=true,interior=false,floors=null}={}){
      if(!gpu.render({width:w,height:h,projection:matrix(fromFront),interior,
        floors:floors??[{level:1,offset:0,dynamicFaces:faces}]}))throw Error('directory frame failed: '+why.join(','));
      const pixels=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return pixels;
    }
    function visible(before,after,x0,x1){
      let count=0;
      for(let y=80;y<160;y++)for(let x=x0;x<x1;x++){
        const i=(y*w+x)*4;
        if(after[i]-before[i]>20&&after[i+1]-before[i+1]>20)count++;
      }
      return count;
    }
    draw(solid);const cold=gpu.stats;
    const emptyA=draw(solid),paintedA=draw([front,back]),facing=gpu.stats;
    const emptyW=draw(solid,{interior:true}),paintedW=draw([front,back],{interior:true});
    const emptyB=draw(solid,{fromFront:false}),paintedB=draw([front,back],{fromFront:false});
    // The static back surface is behind the ±.02 boards in the front
    // view and covers the boards in the reverse view. Omit that storey in
    // this direct reverse-side check by positioning the reverse face
    // in front of the back surface.
    const reverseVisible={...back,vertices:back.vertices.map(([x,y])=>[x,y,-.40])};
    const emptyR=draw([{vertices:reverseVisible.vertices,color}],{fromFront:false}),
      paintedR=draw([reverseVisible],{fromFront:false});
    draw([front,back]);const beforeReuse=gpu.stats;
    draw([front,back,{vertices:[[.94,-.8,0],[.94,-.7,0],[.98,-.7,0]],color}]);
    const afterReuse=gpu.stats;
    const second={...front,sign:{floor:2,east:'→'}};
    draw(null,{floors:[{level:1,offset:0,dynamicFaces:[front,back]},{level:2,offset:.8,dynamicFaces:[second]}]});
    const threeSigns=gpu.stats;
    return {why,cold,facing,beforeReuse,afterReuse,threeSigns,
      front:visible(emptyA,paintedA,16,304),occludedLeft:visible(emptyW,paintedW,16,155),
      openRight:visible(emptyW,paintedW,165,304),behind:visible(emptyB,paintedB,16,304),
      reverse:visible(emptyR,paintedR,16,304),glError:gl.getError()};
  },m);
  assert.deepEqual(errors,[]);assert.deepEqual(result.why,[]);
  assert.equal(result.cold.signTextureUploads,0);assert.equal(result.facing.signTextureUploads,1);
  assert.equal(result.facing.lastSignDraws,1);assert.equal(result.facing.signUploads,1);
  assert.ok(result.front>500&&result.reverse>500,JSON.stringify(result));
  assert.equal(result.occludedLeft,0);assert.equal(result.behind,0);
  assert.ok(result.openRight>120,JSON.stringify(result));
  assert.equal(result.afterReuse.signUploads,result.beforeReuse.signUploads);
  assert.equal(result.afterReuse.dynamicUploads,result.beforeReuse.dynamicUploads+1);
  assert.equal(result.threeSigns.signTextureUploads,1);assert.equal(result.threeSigns.lastSignDraws,1);
  assert.equal(result.glError,0);
});
