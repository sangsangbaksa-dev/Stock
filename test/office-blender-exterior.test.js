// The building is not routed through a screenshot: the WebGL pass itself must
// omit the walk-only city fringe, without deleting it from the indoor viewpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createOfficeBlenderGPU} from '../public/office-blender-gpu.js';

const threePass=()=>({schema:1,kind:'market-desk-blender-mesh',unitsPerMetre:1000,
  palette:['#ef2222','#22ef22','#2222ef'],floors:[1,2,3].map(level=>({level,
    positions:[-950,-950,0,950,-950,0,0,950,0,-950,-950,-200,950,-950,-200,0,950,-200,-950,-950,-400,950,-950,-400,0,950,-400],
    triangles:[0,1,2,0,3,4,5,1,6,7,8,2],interiorTriangleStart:1,exteriorTriangleEnd:2}))});
test('invalid exterior triangle bounds cannot allocate a graphics context',()=>{
  for(const end of [0,2.1,4,null,true]){const m=threePass();m.floors[0].exteriorTriangleEnd=end;
    let tried=0;assert.equal(createOfficeBlenderGPU({getContext:()=>{tried++;}},m),null);assert.equal(tried,0);}
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('GPU cutaway, exterior and full interior have distinct depth-tested surfaces',{skip:!driver},async t=>{
  const {chromium}=await import(driver),browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});t.after(()=>browser.close());
  const p=await browser.newPage();
  await p.route('https://office.test/**',async r=>r.fulfill(r.request().url().endsWith('/gpu.js')?{contentType:'text/javascript',body:await readFile(new URL('../public/office-blender-gpu.js',import.meta.url))}:{contentType:'text/html',body:'<canvas></canvas>'}));
  await p.goto('https://office.test/');
  const groups=await p.evaluate(async m=>{
    const {createOfficeBlenderGPU}=await import('/gpu.js'),c=document.querySelector('canvas'),gpu=createOfficeBlenderGPU(c,m),gl=c.getContext('webgl');
    const rows=[];for(const pass of [{},{exterior:true},{interior:true}]){
      gpu.render({width:80,height:80,projection:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],floors:[{level:1,offset:0}],...pass});
      const a=new Uint8Array(4);gl.readPixels(40,40,1,1,gl.RGBA,gl.UNSIGNED_BYTE,a);rows.push([a.indexOf(Math.max(...a.slice(0,3))),gpu.stats.lastTriangles]);
    }gpu.dispose();return rows;
  },threePass());
  assert.deepEqual(groups,[[0,1],[1,2],[2,3]]);
});
test('exterior, entrance, lobby and cutaway keep one input canvas and distinguish the street from free walking',{skip:!driver,timeout:60_000},async t=>{
  const {chromium}=await import(driver),browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});t.after(()=>browser.close());
  for(const width of [1280,375]){
    const p=await browser.newPage({viewport:{width,height:720},hasTouch:width<500,reducedMotion:'no-preference'}),errors=[];
    p.on('pageerror',e=>errors.push(e.message));const types={css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml',js:'text/javascript',json:'application/json'};
    await p.route('**/*',async r=>{const u=new URL(r.request().url()),n=u.pathname.slice(1);
      if(u.origin!=='https://office.test'||(!/^[a-z0-9-]+\.(css|html|js)$/.test(n)&&!['office-blender-model.json','office-makehuman-people.json','assets/icons/clawd.webp','favicon.svg'].includes(n))){errors.push('unknown request');return r.abort();}
      return r.fulfill({contentType:types[n.split('.').at(-1)],body:await readFile(new URL('../public/'+n,import.meta.url))});
    });
    await p.goto('https://office.test/office.html');const b=name=>p.getByRole('button',{name,exact:true}),check=mode=>p.locator('.md-atelier-stage[data-renderer=blender][data-office-view='+mode+']').waitFor();
    await check('exterior');assert.equal(await p.locator('.md-atelier canvas').count(),1);
    await b('정문 가까이').click();await check('entry');await b('로비 입장').click();await check('walk');
    assert.equal(await p.evaluate(()=>document.activeElement.tagName),'CANVAS');await p.keyboard.press('Escape');await check('all');
    await b('사옥 외관').click();await check('exterior');await b('기본 보기로 전환').click();
    await p.locator('.md-atelier-stage[data-renderer=canvas][data-office-view=all]').waitFor();
    assert.deepEqual(errors,[]);await p.close();
  }
});
