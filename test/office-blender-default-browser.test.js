// Optional Chromium browser contract test. Only same-origin, fixture-backed
// static assets are reachable. No deployment, PC observer or model is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const origin='https://office.test',model='/office-blender-model.json';
const people=['/office-makehuman.js','/office-makehuman-people.json'];
const staticFiles=new Set(['/office.html','/office.css','/office-scene.css','/office-chat.css','/office-terminal.css','/office-research-stack.css','/office-orbit.css','/ds.css','/mobile.css',
  '/office-command-wall.css','/office-command-wall.js','/assets/icons/clawd.webp','/favicon.svg','/mechanic.js',
  '/office.js','/office-scene.js','/office-state.js','/office-plan.js','/office-terminal.js','/office-chat.js','/krx-review-roles.js',
  '/office-blender.js','/office-blender-gpu.js','/office-ambience.js',model,...people]);
const previewFiles=['/office-blender.js','/office-blender-gpu.js','/office-ambience.js',model];
const mime={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',webp:'image/webp',svg:'image/svg+xml'};
const dir=process.env.MARKET_DESK_OFFICE_TEST_PUBLIC
  ?pathToFileURL(resolve(process.env.MARKET_DESK_OFFICE_TEST_PUBLIC)+'/'):new URL('../public/',import.meta.url);
const labels={
  canvas:'그래픽 · 기본 보기',
  loading:'그래픽 · 3D 사무실 불러오는 중',
  blender:'그래픽 · Blender 3D',
  fallback:'그래픽 · 기본 보기 (3D 불러오기 실패)',
};
const cases=[
  {name:'ordinary desktop navigation selects Blender',width:1280,want:'blender'},
  {name:'ordinary phone navigation selects Blender',width:375,want:'blender'},
  {name:'explicit Canvas does not request Blender',width:375,query:'?renderer=canvas',want:'canvas'},
  {name:'reduced-motion defaults to Canvas',width:1280,reduced:true,want:'canvas'},
  {name:'Save-Data defaults to Canvas',width:375,saveData:true,want:'canvas'},
  {name:'explicit Blender is allowed with both preferences',width:375,query:'?renderer=blender',reduced:true,saveData:true,want:'blender'},
  {name:'failed default reports Canvas fallback without suggesting activity',width:375,want:'fallback',fail:true},
];

async function installStaticRoutes(page,fail){
  const requests=[],unexpected=[],errors=[];
  let release;
  const gate=new Promise(r=>{release=r;});
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname;
    if(url.origin!==origin||(!staticFiles.has(path))||request.method()!=='GET'||
      (url.search&&path!=='/office.html')){
      unexpected.push(request.method()+' '+url.href);return route.abort();
    }
    requests.push(path);
    if(path===model){
      await gate;
      if(fail)return route.fulfill({status:404,contentType:'text/plain',body:'synthetic absent asset'});
    }
    try{return await route.fulfill({contentType:mime[path.split('.').at(-1)],body:await readFile(new URL(path.slice(1),dir))});}
    catch(error){
      if(error.code!=='ENOENT')throw error;
      return route.fulfill({status:404,body:''});
    }
  });
  return {release,requests,unexpected,errors};
}

test('Blender startup honors explicit choices and device preferences with accessible visual status',
  {skip:!driver,timeout:100_000},async t=>{
    const {chromium}=await import(driver);
    const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),
      args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    t.after(()=>browser.close());
    for(const one of cases)await t.test(one.name,async()=>{
      const {width,query='',reduced=false,saveData=false,want,fail=false}=one;
      const page=await browser.newPage({viewport:{width,height:760},isMobile:width<500,hasTouch:width<500,
        reducedMotion:reduced?'reduce':'no-preference'});
      page.setDefaultTimeout(5500);
      const f=await installStaticRoutes(page,fail);
      try{
        if(saveData)await page.addInitScript(()=>{
          // Set the observable browser preference, not anything in app state.
          if(navigator.connection)Object.defineProperty(navigator.connection,'saveData',{value:true});
          else Object.defineProperty(navigator,'connection',{value:{saveData:true}});
        });
        if(want==='canvas')await page.clock.install();
        await page.goto(origin+'/office.html'+query,{waitUntil:'commit'});
        const office=page.locator('.md-atelier'),stage=office.locator('.md-atelier-stage');
        const status=office.locator('.md-at-render-status[role="status"]');
        const floor=office.getByRole('button',{name:'2층 리서치 스튜디오',exact:true});
        const select=office.getByLabel('사무실 역할 선택');
        const overview=office.getByRole('button',{name:'회사 전체',exact:true});
        const input=office.getByRole('group',{name:/3층 회사 전경/});
        const evidence=page.locator('#office-mode');
        await input.waitFor();
        assert.equal(await overview.getAttribute('aria-pressed'),'true');
        assert.equal(await office.locator('.md-atelier-ident').textContent(),'MARKET DESK / HQ');
        assert.equal(await evidence.textContent(),'공개 화면 · 데모 대기');
        if(saveData)assert.equal(await page.evaluate(()=>navigator.connection.saveData),true);
        if(reduced)assert.equal(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches),true);
        if(want!=='canvas'){
          await office.locator('.md-atelier-stage[data-renderer="loading"]').waitFor();
          assert.equal(await status.textContent(),labels.loading);
          assert.ok(await status.isVisible(),'loading is visibly announced near the scene');
        }
        await floor.focus();await page.keyboard.press('Enter');
        assert.equal(await floor.getAttribute('aria-pressed'),'true');
        assert.equal(await select.inputValue(),'debate-triage');
        if(want==='canvas')await page.clock.runFor(1100);
        f.release();
        await office.locator('.md-atelier-stage[data-renderer="'+want+'"]').waitFor();
        assert.equal(await status.textContent(),labels[want]);
        assert.ok(await status.isVisible());
        assert.equal(await stage.locator('.md-atelier-ident').textContent(),'FLOOR 02 / RESEARCH');
        assert.equal(await select.inputValue(),'debate-triage');
        assert.ok(await floor.evaluate(n=>document.activeElement===n),'startup or fallback does not take keyboard focus');
        assert.equal(await evidence.textContent(),'공개 화면 · 데모 대기');
        assert.equal(await evidence.getAttribute('data-mode'),'waiting');
        assert.equal(await page.locator('#office-log-summary').textContent(),'');
        if(want==='blender')await office.locator('.md-atelier-stage[data-people="makehuman"]').waitFor();
        assert.deepEqual(f.requests.filter(path=>previewFiles.includes(path)).sort(),want==='canvas'?[]:[...previewFiles].sort());
        assert.deepEqual(f.requests.filter(path=>people.includes(path)).sort(),want==='blender'?[...people].sort():[]);
        assert.deepEqual(f.unexpected,[]);
        assert.deepEqual(f.errors,[]);
      }finally{f.release();await page.close();}
    });
  });


test('Claude demo reveals the occupied cutaway rather than leaving the exterior on screen', {skip:!driver,timeout:30_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM,
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(()=>browser.close());
  for(const early of [false,true])await t.test(early?'asset loading':'already outside',async()=>{
    const page=await browser.newPage({viewport:{width:1280,height:860},reducedMotion:'no-preference'});
    const f=await installStaticRoutes(page,false);
    try{
      await page.goto(origin+'/office.html',{waitUntil:'commit'});
      const stage=page.locator('.md-atelier-stage'),demo=page.locator('#office-demo');
      await page.locator('[data-renderer="loading"]').waitFor();
      if(!early){f.release();await page.locator('[data-office-view="exterior"]').waitFor();}
      await demo.click();
      assert.equal(await stage.getAttribute('data-office-view'),'all');
      assert.equal(await page.locator('#office-mode').textContent(),'모의 데모 · 실제 데이터 아님');
      f.release();
      await page.locator('.md-atelier-stage[data-renderer="blender"]').waitFor();
      assert.equal(await stage.getAttribute('data-office-view'),'all');
      await page.getByRole('button',{name:'사장 1인칭',exact:true}).click();
      await demo.click();
      assert.equal(await stage.getAttribute('data-office-view'),'walk');
      assert.deepEqual(f.errors,[]);
    }finally{f.release();await page.close();}
  });
});
