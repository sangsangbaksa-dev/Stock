import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildPages} from '../scripts/build-pages.mjs';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const types={js:'text/javascript',css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml'};
test('command wall works on mobile and desktop and never fetches the retired building',{
  skip:!driver,timeout:45_000,
},async t=>{
  const root=await mkdtemp(join(tmpdir(),'command-wall-')),out=join(root,'Stock');
  t.after(()=>rm(root,{recursive:true,force:true}));
  await buildPages(out);
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [320,1440]){
    const page=await browser.newPage({viewport:{width,height:760},reducedMotion:'reduce',hasTouch:width===320});
    const requests=[],errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url()),name=url.pathname.slice(7),type=types[name.split('.').at(-1)];
      requests.push([route.request().method(),url.origin,url.pathname]);
      if(url.origin!=='https://mirror.test'||!url.pathname.startsWith('/Stock/')||!type||!/^[a-z0-9./-]+$/.test(name))return route.abort();
      try{return route.fulfill({contentType:type,body:await readFile(join(out,name))});}
      catch{return route.abort();}
    });
    await page.goto('https://mirror.test/Stock/office.html?view=stack&visual=3d');
    const wall=page.locator('#office-command-wall');
    await wall.getByRole('heading',{name:'사장실 관제 화면'}).waitFor();
    assert.equal(await wall.getByText('연결되지 않음',{exact:true}).isVisible(),true);
    assert.equal(await wall.getByRole('button',{name:'회전 켜기'}).getAttribute('aria-pressed'),'false');
    const role=wall.locator('[data-key="con"] .cw-role');
    await role.click();
    assert.equal(await role.getAttribute('aria-pressed'),'true');
    assert.match(await wall.locator('.cw-focus').textContent(),/가장 강한 반론/);
    const routes=wall.getByRole('region',{name:'선택 역할의 구조상 연결'});
    assert.match(await routes.textContent(),/받는 곳 1.*중기 매매 의견.*보내는 곳 0/);
    await routes.getByRole('button',{name:'중기 매매 의견 연결 보기'}).click();
    assert.match(await routes.getByRole('heading').textContent(),/중기 매매 의견/);
    await role.click();
    assert.equal(await routes.getByRole('button',{name:'중기 매매 의견 연결 보기'}).count(),1);
    await routes.getByRole('button',{name:'중기 매매 의견 연결 보기'}).click();
    await routes.getByRole('button',{name:'반론 배심 연결 보기'}).click();
    assert.match(await routes.getByRole('heading').textContent(),/반론 배심/);
    assert.equal(await routes.getByRole('heading').evaluate(n=>n===document.activeElement),true);
    assert.equal(await wall.locator('[data-key="counter"] .cw-role').getAttribute('aria-pressed'),'true');
    await wall.locator('[data-key="news"] .cw-role').click();
    assert.equal(await routes.getByRole('button').count(),0);
    assert.equal(await routes.getByText('표시된 역할 간 경로 없음').count(),2);
    await wall.locator('[data-key="news"] .cw-role').click();
    assert.equal(await routes.isVisible(),false);
    assert.equal(await wall.locator('form,input,textarea').count(),0);
    assert.equal(await wall.getByRole('link',{name:/Claude 원격 세션/}).count(),0);
    assert.equal(await wall.getByRole('button',{name:'다음 단계'}).count(),0);
    assert.match(await wall.locator('.cw-log').textContent(),/연결된 작업 신호가 없습니다/);
    assert.match(await wall.locator('.cw-live-note').textContent(),/npm run kr:office/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.equal(requests.some(([method,origin,path])=>method!=='GET'||origin!=='https://mirror.test'||/blender|makehuman|office-scene|\/office-state$/.test(path)),false);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});

test('local wall shows verified hook metadata, never sample data, and clears activity when disconnected',{
  skip:!driver,timeout:30_000,
},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'});let offline=false,old=false;
  const freshAt=Date.now(), stamp=ms=>new Date(ms).toISOString();
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());const name=url.pathname.slice(1);
    if(url.origin!=='http://127.0.0.1:4397')return route.abort();
    if(name==='office-state')return route.fulfill({status:offline?503:200,json:{version:1,mode:'live',source:'claude-code-hooks',stale:false,
      serverAt:stamp(freshAt-(old?120_000:0)),events:[{run:'test',role:'debate-triage',kind:'work',at:stamp(freshAt-(old?121_000:1000)),prompt:'DO NOT RENDER'}]}});
    const type=types[name.split('.').at(-1)];if(!type||!/^[a-z0-9./-]+$/.test(name))return route.abort();
    try{return route.fulfill({contentType:type,body:await readFile(new URL('../public/'+(name==='office.html'?'command-center.html':name),import.meta.url))});}
    catch{return route.abort();}
  });
  await page.goto('http://127.0.0.1:4397/office.html');
  const wall=page.locator('#office-command-wall');
  await wall.getByText('로컬 작업 신호 · 읽기 전용',{exact:true}).waitFor();
  await wall.getByText('수신 확인',{exact:true}).waitFor();
  assert.match(await wall.locator('.cw-log').textContent(),/일반 후보 선별.*작업 신호/);
  await page.clock.setFixedTime(freshAt+91_000);
  const resumed=await page.evaluate(()=>{
    document.dispatchEvent(new Event('visibilitychange'));
    return document.querySelector('#office-command-wall').textContent;
  });
  assert.match(resumed,/오래된 기록/);
  await page.clock.setFixedTime(Date.now());
  await wall.getByText('수신 확인',{exact:true}).waitFor({timeout:9000});
  old=true;
  await wall.getByText('오래된 기록',{exact:true}).waitFor({timeout:9000});
  assert.match(await wall.locator('.cw-log').textContent(),/일반 후보 선별/);
  assert.doesNotMatch(await wall.textContent(),/DO NOT RENDER|데모 화면/);
  assert.equal(await wall.getByRole('button',{name:'다음 단계'}).count(),0);
  assert.equal(await wall.locator('form,input,textarea').count(),0);
  offline=true;
  await wall.getByText('로컬 작업 신호 · 연결 없음',{exact:true}).waitFor({timeout:9000});
  assert.doesNotMatch(await wall.locator('.cw-log').textContent(),/일반 후보 선별/);
});
