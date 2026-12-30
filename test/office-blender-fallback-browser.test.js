// Optional Chromium integration. Every request is intercepted and answered
// from checked-in static assets. No localhost observer, deployment, model,
// broker, browser storage, credentials, or physical GPU is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const origin='https://office.test',mesh='/office-blender-model.json';
const files=new Set(['office.html','office.css','office-scene.css','office-chat.css','office-terminal.css','office-research-stack.css','office-orbit.css','ds.css','mobile.css',
  'office-command-wall.css','office-command-wall.js','assets/icons/clawd.webp','favicon.svg','mechanic.js',
  'office.js','office-scene.js','office-state.js','office-plan.js','office-terminal.js','office-chat.js','krx-review-roles.js',
  'office-blender.js','office-blender-gpu.js','office-ambience.js','office-makehuman.js','office-makehuman-people.json',mesh.slice(1)]);
const mime={js:'text/javascript',css:'text/css',html:'text/html',json:'application/json',webp:'image/webp',svg:'image/svg+xml'};
const publicDir=process.env.MARKET_DESK_OFFICE_TEST_PUBLIC
  ?pathToFileURL(resolve(process.env.MARKET_DESK_OFFICE_TEST_PUBLIC)+'/'):new URL('../public/',import.meta.url);
const role='krx-debate-con',title='2F / 반대 토론 · 유지안 모니터';
const variants=['not-found','bad-json','bad-triangle','webgl-unavailable','context-lost'];

async function installPage(page,variant){
  const requests=[],errors=[],unexpected=[];
  const wantsLoss=variant==='context-lost',noGL=variant==='webgl-unavailable';
  let release,markDelivered;
  const gate=new Promise(r=>{release=r;}),delivered=new Promise(r=>{markDelivered=r;});
  page.on('pageerror',e=>errors.push(e.message));
  // Record only real canvas contexts. The scene may keep its renderer canvas
  // in a closed shadow root; this does not alter the app's DOM or controller.
  if(wantsLoss||noGL)await page.addInitScript(noGL=>{
    const original=HTMLCanvasElement.prototype.getContext;
    const contexts=[];
    window.__officeTestContexts=contexts;
    HTMLCanvasElement.prototype.getContext=function(kind,...args){
      const gl=kind==='webgl'||kind==='webgl2'||kind==='experimental-webgl';
      if(gl&&noGL){contexts.push(null);return null;}
      const context=original.call(this,kind,...args);
      if(gl&&context&&!contexts.includes(context))contexts.push(context);
      return context;
    };
  },noGL);
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),file=url.pathname.slice(1);
    if(url.origin!==origin||route.request().method()!=='GET'||!files.has(file)){
      unexpected.push(route.request().method()+' '+url.href);
      return route.abort();
    }
    requests.push(url.pathname);
    if(url.pathname===mesh){
      // Keep a bad asset in flight while the visitor selects a role and opens
      // its monitor. Settlement must preserve state and not take focus.
      if(!wantsLoss)await gate;
      if(variant==='not-found'){
        await route.fulfill({status:404,contentType:'text/plain',body:'missing mesh'});markDelivered();return;
      }
      if(variant==='bad-json'){
        await route.fulfill({contentType:mime.json,body:'{"schema":1,'});markDelivered();return;
      }
      if(variant==='bad-triangle'){
        const model=JSON.parse(await readFile(new URL(file,publicDir),'utf8'));
        model.floors[0].triangles[0]=model.floors[0].positions.length; // out-of-range index
        await route.fulfill({contentType:mime.json,body:JSON.stringify(model)});markDelivered();return;
      }
    }
    try{
      await route.fulfill({contentType:mime[file.split('.').at(-1)],body:await readFile(new URL(file,publicDir))});
    }catch(e){
      if(e?.code!=='ENOENT')throw e;
      await route.fulfill({status:404,body:''});
    }
    if(url.pathname===mesh)markDelivered();
  });
  return {release,delivered,requests,errors,unexpected};
}

async function currentFocus(locator){
  return locator.evaluate(node=>node===node.ownerDocument.activeElement);
}

async function roleView(page){
  const office=page.locator('.md-atelier'), button=(name)=>office.getByRole('button',{name,exact:true}),
    floor=office.getByRole('button',{name:'2층 리서치 스튜디오',exact:true}),
    selected=office.getByLabel('사무실 역할 선택'),
    monitor=office.getByRole('region',{name:'선택한 자리 모니터'});
  const open=button('모니터 열기'),close=button('모니터 닫기');
  await floor.click();
  await selected.selectOption(role);
  await open.focus();await page.keyboard.press('Enter');
  await monitor.waitFor();
  assert.equal(await monitor.getByRole('heading').textContent(),title);
  assert.equal(await floor.getAttribute('aria-pressed'),'true');
  assert.ok(await currentFocus(close),'opening the chosen monitor moves focus to its close control');
  return {office,button,floor,selected,monitor,open,close};
}

async function stillUsable(page,view,width){
  const {office,button,floor,selected,monitor,open,close}=view;
  assert.equal(await floor.getAttribute('aria-pressed'),'true');
  assert.equal(await selected.inputValue(),role);
  assert.ok(await monitor.isVisible(),'selected role monitor stays open across renderer failure');
  assert.equal(await monitor.getByRole('heading').textContent(),title);
  assert.ok(await currentFocus(close),'renderer failure must not steal focus from monitor');
  await page.keyboard.press('Escape');
  await monitor.waitFor({state:'hidden'});
  assert.ok(await currentFocus(open),'Escape closes the monitor and returns keyboard focus');
  await button('사장 1인칭').click();
  const canvas=office.getByRole('group',{name:/3층 회사 전경/});
  assert.ok(await currentFocus(canvas),'first-person keeps the real input surface focused');
  // Position/heading is observable on the DOM minimap, independent of pixels
  // produced by Canvas2D or the WebGL adapter.
  const plan=office.locator('.md-at-plan');
  if(width<500)await plan.locator('summary').tap();
  const marker=plan.locator('.plan-you');
  await plan.locator('.plan-you[transform]').waitFor({state:'attached'});
  const before=await marker.getAttribute('transform');
  await canvas.focus();
  await page.keyboard.down('ArrowRight');
  try{await page.waitForFunction(before=>document.querySelector('.plan-you')?.getAttribute('transform')!==before,before);}
  finally{await page.keyboard.up('ArrowRight');}
  await page.keyboard.press('Escape');
  const all=button('회사 전체');
  assert.equal(await all.getAttribute('aria-pressed'),'true');
  assert.ok(await currentFocus(all),'Escape from first-person returns focus to the overview');
  await floor.click();
  assert.equal(await selected.inputValue(),role,'floor retains its last role after renderer failure and view changes');
  assert.equal(await canvas.count(),1,'exactly one accessible input surface');
  await canvas.scrollIntoViewIfNeeded();
  // Check for painted floor content without expecting an exact image, a
  // specific GPU vendor, or fixed geometry colors across browsers.
  await page.waitForFunction(()=>{
    const input=document.querySelector('.md-atelier canvas[role="group"]');
    const ctx=input?.getContext('2d');
    if(!ctx||!input.width||!input.height)return false;
    const pixels=ctx.getImageData(0,0,input.width,input.height).data, colors=new Set();
    for(let y=1;y<16;y++)for(let x=1;x<24;x++){
      const i=(Math.floor(y*input.height/16)*input.width+Math.floor(x*input.width/24))*4;
      if(pixels[i+3]>64)colors.add([pixels[i],pixels[i+1],pixels[i+2]].join(','));
    }
    return colors.size>=3;
  },null,{polling:150});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow');
}

test('Blender office: broken assets, missing WebGL and native context loss keep the office usable',
  {skip:!driver,timeout:120_000},async t=>{
    const {chromium}=await import(driver);
    const browser=await chromium.launch({
      ...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),
      // Use Chromium software WebGL. Native context-loss extension is still
      // optional on some supported builders; the three asset faults are not.
      args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
    });
    t.after(()=>browser.close());
    for(const width of [1280,375])for(const variant of variants)await t.test(width+'px / '+variant,async sub=>{
      const page=await browser.newPage({viewport:{width,height:760},hasTouch:width<500,isMobile:width<500,reducedMotion:'reduce'});
      page.setDefaultTimeout(5000);
      const fixture=await installPage(page,variant);
      try{
        if(variant==='context-lost'){
          const supported=await page.evaluate(()=>{
            const probe=document.createElement('canvas').getContext('webgl');
            return !!probe?.getExtension('WEBGL_lose_context');
          });
          if(!supported){sub.skip('Chromium has no WEBGL_lose_context');return;}
        }
        await page.goto(origin+'/office.html?renderer=blender',{waitUntil:'commit'});
        const view=await roleView(page);
        if(variant==='context-lost'){
          await page.locator('.md-atelier-stage[data-renderer="blender"]').waitFor();
          const lost=await page.evaluate(async()=>{
            const context=window.__officeTestContexts.find(gl=>gl?.canvas?.isConnected);
            const extension=context?.getExtension('WEBGL_lose_context');
            if(!extension)return false;
            return Promise.race([
              new Promise(resolve=>{
                context.canvas.addEventListener('webglcontextlost',()=>resolve(context.isContextLost()),{once:true});
                extension.loseContext();
              }),
              new Promise(resolve=>setTimeout(()=>resolve(false),3000)),
            ]);
          });
          assert.ok(lost,'the app-owned WebGL canvas emitted native context loss');
        }else fixture.release();
        // This condition is intentionally strict: the pre-Blender code must
        // not pass just because it can render its own Canvas2D default scene.
        await page.locator('.md-atelier-stage[data-renderer="fallback"]').waitFor();
        const meshRequests=fixture.requests.filter(path=>path===mesh);
        if(variant==='webgl-unavailable'){
          assert.ok(meshRequests.length<=1,'unsupported WebGL must not retry the mesh');
          assert.ok(await page.evaluate(()=>window.__officeTestContexts.length>0),'renderer tried unavailable WebGL');
        }else assert.deepEqual(meshRequests,[mesh]);
        if(meshRequests.length)await fixture.delivered;
        await stillUsable(page,view,width);
        assert.deepEqual(fixture.unexpected,[]);
        assert.deepEqual(fixture.errors,[]);
      }finally{fixture.release();await page.close();}
    });
  });
