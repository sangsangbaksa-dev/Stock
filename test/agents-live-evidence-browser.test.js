import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('live observatory expires during sleep, and late polling never overwrites demo mode',{
  skip:!driver, timeout:30_000,
},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const pending=[];
  await page.route('http://127.0.0.1:4397/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/office-state'){pending.push(route);return;}
    if(!/^\/[\w.-]+\.(html|css|js)$/.test(path))return route.abort();
    const type=path.endsWith('html')?'text/html':path.endsWith('js')?'text/javascript':'text/css';
    await route.fulfill({body:await readFile(new URL('../public'+path,import.meta.url)),contentType:type});
  });
  const next=async()=>{
    for(let i=0;i<120&&!pending.length;i++)await new Promise(r=>setTimeout(r,50));
    assert.ok(pending.length,'next collector poll');return pending.shift();
  };
  const reply=async(route,age=0)=>{const received=Date.now(),now=received-age,at=new Date(now-500).toISOString();
    await page.clock.setFixedTime(received);
    return route.fulfill({json:{version:1,mode:'live',source:'claude-code-hooks',stale:false,serverAt:new Date(now).toISOString(),
      events:[{at,kind:'work',role:'debate-triage',run:'test',actor:'actor-1'},
        {at,kind:'work',role:'debate-triage',run:'test',actor:'actor-2'},
        {at,kind:'end',role:'debate-triage',run:'test',actor:'actor-1'},
        {at,kind:'end',role:'session',run:'different-run'}]}});
  };
  const status=page.locator('#ag-status'),kpi=page.locator('#kpi-active');
  await page.goto('http://127.0.0.1:4397/agents.html');
  await page.getByRole('button',{name:'내 PC 실시간'}).click();
  const first=await next();assert.equal(await kpi.textContent(),'0');
  await reply(first);await page.waitForFunction(()=>document.querySelector('#kpi-active').textContent==='1');
  await page.clock.setFixedTime(Date.now()+91_000);
  const resumed=await page.evaluate(()=>{
    document.dispatchEvent(new Event('visibilitychange'));
    return [document.querySelector('#ag-status').textContent,document.querySelector('#kpi-active').textContent];
  });
  assert.match(resumed[0],/오래된 관측 기록/);assert.equal(resumed[1],'0');
  await page.clock.setFixedTime(Date.now());
  await reply(await next(),180_000);await status.filter({hasText:'오래된 관측 기록'}).waitFor();assert.equal(await kpi.textContent(),'0');
  await reply(await next());await page.waitForFunction(()=>document.querySelector('#kpi-active').textContent==='1');
  await (await next()).fulfill({status:503,body:''});await status.filter({hasText:'연결하지 못했습니다'}).waitFor();assert.equal(await kpi.textContent(),'0');
  const late=await next();
  await page.getByRole('button',{name:'데모 재생'}).click();
  await reply(late);
  await page.waitForTimeout(100);
  assert.match(await status.textContent(),/가상 회차/);assert.equal(await page.locator('#ag-mode-text').textContent(),'DEMO');
});
