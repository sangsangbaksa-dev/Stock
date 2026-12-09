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
    await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{async writeText(value){window.copied=value;}}}));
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
    assert.equal(await wall.getByText(/데모 화면 · 실제 기록 아님/).isVisible(),true);
    assert.equal(await wall.getByRole('button',{name:'회전 켜기'}).getAttribute('aria-pressed'),'false');
    const role=wall.getByRole('button',{name:/반대 토론/});
    await role.click();
    assert.equal(await role.getAttribute('aria-pressed'),'true');
    assert.match(await wall.locator('.cw-focus').textContent(),/가장 강한 반론/);
    await wall.getByRole('button',{name:'다음 단계'}).click();
    assert.match(await wall.locator('.cw-log').textContent(),/검토권 확인/);
    await wall.getByRole('button',{name:'처음부터'}).click();
    assert.doesNotMatch(await wall.locator('.cw-log').textContent(),/검토권 확인/);
    const input=wall.getByRole('textbox',{name:'Claude에게 보낼 내용'});
    await input.fill('PAPER REMOTE OK');
    await wall.getByRole('button',{name:'복사',exact:true}).click();
    await wall.getByText(/아직 전송되지 않았습니다/).waitFor();
    assert.equal(await page.evaluate(()=>window.copied),'PAPER REMOTE OK');
    assert.equal(await wall.getByRole('link',{name:'Claude 원격 세션 열기'}).getAttribute('href'),'https://claude.ai/code');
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
  const page=await browser.newPage({reducedMotion:'reduce'});let offline=false;
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());const name=url.pathname.slice(1);
    if(url.origin!=='http://127.0.0.1:4397')return route.abort();
    if(name==='office-state')return route.fulfill({status:offline?503:200,json:{version:1,mode:'live',source:'claude-code-hooks',stale:false,
      serverAt:'2026-12-09T01:00:02.000Z',events:[{run:'test',role:'debate-triage',kind:'work',at:'2026-12-09T01:00:01.000Z',prompt:'DO NOT RENDER'}]}});
    const type=types[name.split('.').at(-1)];if(!type||!/^[a-z0-9./-]+$/.test(name))return route.abort();
    try{return route.fulfill({contentType:type,body:await readFile(new URL('../public/'+(name==='office.html'?'command-center.html':name),import.meta.url))});}
    catch{return route.abort();}
  });
  await page.goto('http://127.0.0.1:4397/office.html');
  const wall=page.locator('#office-command-wall');
  await wall.getByText('로컬 작업 신호 · 읽기 전용',{exact:true}).waitFor();
  assert.match(await wall.locator('.cw-log').textContent(),/10:00:01.*일반 토론 선별.*작업 신호/);
  assert.doesNotMatch(await wall.textContent(),/DO NOT RENDER|데모 화면/);
  assert.equal(await wall.getByRole('button',{name:'다음 단계'}).isVisible(),false);
  offline=true;
  await wall.getByText('로컬 작업 신호 · 연결 없음',{exact:true}).waitFor({timeout:9000});
  assert.doesNotMatch(await wall.locator('.cw-log').textContent(),/일반 토론 선별/);
});
