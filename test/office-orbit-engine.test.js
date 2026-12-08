import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {normalizeOrbitRoles,orbitTurnSeconds} from '../public/office-orbit.js';

test('role input is allowlisted, bounded and does not retain other supplied fields',()=>{
  const roles=normalizeOrbitRoles([
    {id:'risk',label:'\u202e<em>위험</em>\u0000',status:'active',order:'untrusted'},
    {id:'risk',label:'duplicate',status:'review'},
    {id:'other',label:'팀',status:'toString'},
    {id:'long_text',label:'다'.repeat(100),status:'complete'},
    {id:'bad/id',label:'invalid',status:'active'},
    ...Array.from({length:18},(_,i)=>({id:'i_'+i,label:'역할 '+i,status:'review'})),
  ]);
  assert.deepEqual(roles[0],{id:'risk',label:'<em>위험</em>',status:'active'});
  assert.deepEqual(roles[1],{id:'other',label:'팀',status:'idle'});
  assert.equal(roles[2].label.length,24);
  assert.equal(roles.length,10);
});

test('angular speed presets leave fast as the safe default',()=>{
  assert.equal(orbitTurnSeconds('fast'),4);
  assert.equal(orbitTurnSeconds('slow'),10);
  for(const mode of ['constructor','',null])assert.equal(orbitTurnSeconds(mode),4);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('gold orbit draws actual changing pixels; pause, hidden, offscreen and reduced-motion suspend work',
  {skip:!driver,timeout:35_000},async t=>{
    const {chromium}=await import(driver),browser=await chromium.launch({
      ...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),
    });
    t.after(()=>browser.close());
    const files=Object.fromEntries(await Promise.all(['js','css'].map(async ext=>[ext,await readFile(new URL('../public/office-orbit.'+ext,import.meta.url))])));
    const origin='https://orbit.test';
    for(const width of [1200,390])await t.test(width+' CSS pixels',async()=>{
      const page=await browser.newPage({viewport:{width,height:750},deviceScaleFactor:width===1200?1:3});
      const errors=[];
      page.on('pageerror',e=>errors.push(String(e)));
      await page.addInitScript(()=>{
        window.__orbitDraws=0;window.__officeHidden=false;
        Object.defineProperty(document,'hidden',{get:()=>window.__officeHidden});
        const fill=CanvasRenderingContext2D.prototype.fillRect;
        CanvasRenderingContext2D.prototype.fillRect=function(...args){
          if(this.canvas.classList.contains('md-orbit-view'))window.__orbitDraws++;
          return fill.apply(this,args);
        };
      });
      await page.route('**/*',r=>{
        const u=new URL(r.request().url()),ext=u.pathname.split('.').at(-1);
        if(u.origin===origin&&u.pathname==='/')return r.fulfill({contentType:'text/html; charset=utf-8',
          body:`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/office-orbit.css"><main id="host" style="max-width:660px"></main><div style="height:2400px"></div><script type="module">
            import {mountOfficeOrbit} from './office-orbit.js';
            window.__orbit=mountOfficeOrbit(document.querySelector('#host'));
          </script>`});
        if(u.origin===origin&&u.pathname==='/office-orbit.'+ext&&Object.hasOwn(files,ext))
          return r.fulfill({contentType:ext==='js'?'text/javascript; charset=utf-8':'text/css',body:files[ext]});
        errors.push(u.href);return r.abort();
      });
      try{
        await page.goto(origin+'/');
        await page.waitForFunction(()=>window.__orbitDraws>=8);
        const evaluateDraws=()=>page.evaluate(()=>window.__orbitDraws);
        const frame=()=>page.locator('canvas').evaluate(n=>n.toDataURL());
        const a=await frame();
        await page.waitForTimeout(120);
        assert.notEqual(a,await frame(),'moving 3D geometry changes canvas pixels');
        const dimensions=await page.locator('canvas').evaluate(n=>({x:n.width,y:n.height,css:n.clientWidth,scroll:document.documentElement.scrollWidth,inner:innerWidth}));
        assert.ok(dimensions.x>=dimensions.css);
        assert.ok(dimensions.x*dimensions.y<=1050000);
        assert.equal(dimensions.inner,dimensions.scroll);
        assert.match(await page.locator('.md-orbit-source').innerText(),/시각화 예시/);
        await page.evaluate(()=>window.__orbit.update({roles:[{id:'risk',label:'<em>위험 검산</em>',status:'blocked'}]}));
        assert.equal(await page.locator('.md-orbit-role em').count(),0);
        assert.equal(await page.locator('.md-orbit-name').innerText(),'<em>위험 검산</em>');
        assert.equal(await page.locator('.md-orbit-state').innerText(),'차단');
        assert.match(await page.locator('.md-orbit-source').innerText(),/전달된 상태 기준/);

        const pause=page.getByRole('button',{name:'회전 일시정지'});
        await pause.click();
        const assertIdle=async()=>{
          await page.waitForTimeout(100);const before=await evaluateDraws();
          await page.waitForTimeout(135);assert.equal(await evaluateDraws(),before);
        };
        await assertIdle();
        const speed=page.getByRole('combobox',{name:'회전 속도'});
        assert.equal(await speed.inputValue(),'fast');
        const still=await frame();
        await speed.selectOption('slow');await assertIdle();assert.equal(await frame(),still);
        await speed.selectOption('fast');await assertIdle();assert.equal(await frame(),still);
        assert.ok((await speed.boundingBox()).height>=44);
        const start=page.getByRole('button',{name:'회전 시작'});
        await start.click();
        const resume=await evaluateDraws();await page.waitForFunction(n=>window.__orbitDraws>n+3,resume);
        await page.evaluate(()=>scrollTo(0,1600));await assertIdle();
        await page.evaluate(()=>scrollTo(0,0));await page.waitForFunction(n=>window.__orbitDraws>n+3,resume+4);
        await page.evaluate(()=>{window.__officeHidden=true;document.dispatchEvent(new Event('visibilitychange'));});
        await assertIdle();
        await page.evaluate(()=>{window.__officeHidden=false;document.dispatchEvent(new Event('visibilitychange'));});
        await page.emulateMedia({reducedMotion:'reduce'});
        await page.getByRole('button',{name:/기기 설정/}).waitFor();
        assert.ok(await page.getByRole('button',{name:/기기 설정/}).isDisabled());
        assert.equal(await speed.isDisabled(),true);
        await assertIdle();
        await page.evaluate(()=>window.__orbit.dispose());
        assert.equal(await page.locator('.md-orbit').count(),0);
        await assertIdle();assert.deepEqual(errors,[]);
      }finally{await page.close();}
    });
});
