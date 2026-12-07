// Render scheduling contract: synthetic signals, real Chromium/SwiftShader.
// Count full-scene clears, not rAF callbacks or machine-dependent FPS.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const dir=process.env.MARKET_DESK_OFFICE_TEST_PUBLIC
  ?pathToFileURL(resolve(process.env.MARKET_DESK_OFFICE_TEST_PUBLIC)+'/'):new URL('../public/',import.meta.url);
const assets=new Set(['office-scene.css','office-scene.js','krx-review-roles.js','office-blender.js','office-blender-gpu.js','office-ambience.js','office-blender-model.json','office-makehuman.js','office-makehuman-people.json']);
test('handoff only spends animation frames on a visible sender or handoff line',{skip:!driver,timeout:35000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM,
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(()=>browser.close());
  const p=await browser.newPage({viewport:{width:1000,height:800},reducedMotion:'no-preference'});
  await p.route('**/*',async route=>{
    const url=new URL(route.request().url()),name=url.pathname.slice(1);
    if(url.origin!=='https://office.test')return route.abort();
    if(!name)return route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/office-scene.css"><main></main>'});
    if(!assets.has(name))return route.abort();
    await route.fulfill({contentType:({js:'text/javascript',css:'text/css',json:'application/json'})[name.split('.').at(-1)],body:await readFile(new URL(name,dir))});
  });
  await p.goto('https://office.test/');
  await p.evaluate(async()=>{const {mountOfficeScene}=await import('/office-scene.js');window.fixture=mountOfficeScene(document.querySelector('main'));});
  await p.waitForFunction(()=>{const s=document.querySelector('.md-atelier-stage');return s?.dataset.renderer==='blender'&&s.dataset.people==='makehuman';});
  await p.locator('.md-at-floors button').first().click();
  const results=await p.evaluate(async()=>{
    const tick=()=>new Promise(requestAnimationFrame);await tick();await tick();
    const ctx=CanvasRenderingContext2D.prototype,orig=ctx.clearRect;let n=0;
    ctx.clearRect=function(...args){n++;return orig.apply(this,args);};
    const results={};
    try{for(const [id,from,to] of [['away','risk-juror','final-judge'],['local','session','scheduled-normal'],['outbound','session','risk-juror']]){
      n=0;const snapshot={mode:'live',lastHandoff:{id,from,to}};window.fixture.update(snapshot);
      await tick();const first=n;
      // Mimic a polling refresh with unchanged input; it must not resume distant animation.
      window.fixture.update(snapshot);await new Promise(r=>setTimeout(r,1950));
      results[id]={first,total:n};
    }}finally{ctx.clearRect=orig;window.fixture.dispose();}
    return results;
  });
  t.diagnostic(JSON.stringify(results));
  assert.equal(results.away.first,1);
  assert.equal(results.away.total,results.away.first,'3F signal should settle after the one 1F state update');
  for(const key of ['local','outbound'])assert.ok(results[key].total>results.away.total+1,'a visible moving sender must still animate: '+key);
});
