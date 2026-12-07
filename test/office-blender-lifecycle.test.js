import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const fixture=()=>({schema:1,kind:'market-desk-blender-mesh',unitsPerMetre:1000,
  palette:['#fff0c0'],floors:[1,2,3].map(level=>({level,positions:[
    -500,-500,0,500,-500,0,0,500,0,
  ],triangles:[0,1,2,0],interiorTriangleStart:1,exteriorTriangleEnd:1}))});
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
test('explicit WebGL disposal retires every old context without requesting fallback',
  {skip:!driver,timeout:45_000},async t=>{
  const {page,errors}=await openTestCanvas(t);
  const result=await page.evaluate(async m=>{
    const {createOfficeBlenderGPU}=await import('./office-blender-gpu.js');
    const stage=document.querySelector('#stage'),notices=[],contexts=[];
    for(let i=0;i<12;i++){
      const surface=stage.cloneNode();const gpu=createOfficeBlenderGPU(surface,m,{onUnavailable:r=>notices.push(r)});
      if(!gpu)throw Error('Unable to open controlled context '+i+': '+notices.join(','));
      const gl=surface.getContext('webgl');
      if(!gl.getExtension('WEBGL_lose_context'))throw Error('test browser lacks WEBGL_lose_context');
      contexts.push(gl);
      gpu.dispose();gpu.dispose();
      if(gpu.render({width:1,height:1,projection:new Float32Array(16),floors:[]}))throw Error('retired renderer drew');
    }
    // Deliberately keep old contexts strongly referenced. Explicit close must
    // not be reliant on a device/browser collecting detached canvas wrappers.
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return {retired:contexts.filter(gl=>gl.isContextLost()).length,notices};
  },fixture());
  assert.deepEqual(errors,[]);assert.deepEqual(result,{retired:12,notices:[]});
});
