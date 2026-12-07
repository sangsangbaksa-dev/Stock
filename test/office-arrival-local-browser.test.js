import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const local='http://127.0.0.1:4397', types={js:'text/javascript',css:'text/css',html:'text/html'};
const sceneFixture=`
export function mountOfficeScene(host){
  const stage=document.createElement('div'), entry=document.createElement('button'), idle=document.createElement('button');
  stage.className='md-atelier-stage';entry.textContent='로비 입장';idle.textContent='장식 이동';
  window.resetEntry=(commit=true)=>{
    stage.dataset.officeView='entry';entry.setAttribute('data-office-lobby-enter','');entry.dataset.commit=String(commit);
  };
  entry.addEventListener('click',()=>{
    if(entry.dataset.commit==='true'){
      stage.dataset.officeView='walk';stage.dataset.officeFloor='1';entry.removeAttribute('data-office-lobby-enter');
    }
  });
  host.append(entry,idle,stage);window.resetEntry();return {update(){},dispose(){}};
}
`;

test('only a committed, trusted local lobby entry can request a greeting', {skip:!driver,timeout:45000}, async t=>{
  const {chromium}=await import(driver);
  const at='2026-12-07T00:00:00.000Z';
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  async function open(origin){
    const context=await browser.newContext();
    const page=await context.newPage(),calls=[],errors=[],arrivalAssets=[];
    page.setDefaultTimeout(5000);
    let enabled=true,hold=null;
    const reply={state:'greeted',message:'어서 오세요. <b>로비</b>'};
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',async route=>{
      const r=route.request(),u=new URL(r.url());
      if(u.origin!==origin){errors.push('unexpected origin');return route.abort();}
      if(u.pathname==='/office-state')return route.fulfill({json:{version:1,mode:'live',source:'claude-code-hooks',serverAt:new Date().toISOString(),events:[]}});
      if(u.pathname==='/office-presence'){
        const method=r.method();
        calls.push({method,body:r.postData(),headers:await r.allHeaders()});
        if(method==='GET'){
          if(hold)await hold;
          return route.fulfill({json:{enabled}});
        }
        if(method==='POST')return route.fulfill({json:reply});
        throw Error('unexpected presence method');
      }
      const f=u.pathname.slice(1),ext=f.split('.').at(-1);
      if(f==='office-arrival.js')arrivalAssets.push(f);
      if(f==='office-scene.js')return route.fulfill({contentType:types.js,body:sceneFixture});
      if(!/^[a-z0-9-]+\.(?:js|css|html)$/.test(f))return route.abort();
      return route.fulfill({contentType:types[ext],body:await readFile(new URL('../public/'+f,import.meta.url))});
    });
    await page.goto(origin+'/office.html');
    const entry=page.getByRole('button',{name:'로비 입장',exact:true});
    await entry.waitFor();
    return {context,page,entry,calls,errors,arrivalAssets,hold(value){hold=value;},enabled(value){enabled=value;},
      reset(commit=true){return page.evaluate(commit=>window.resetEntry(commit),commit);}};
  }
  await t.test('capability, pending dedupe, inert greeting and no demo/file startup',async()=>{
    const f=await open(local);
    try{
      const {page,entry,calls}=f,status=page.locator('#office-presence-status');
      const desktop=page.getByText('Claude Desktop에서 열기',{exact:true});
      assert.ok(await desktop.isHidden());
      assert.equal(await desktop.getAttribute('href'),null);
      assert.equal(calls.length,0);
      assert.equal(f.arrivalAssets.length,1);
      await page.getByRole('button',{name:'장식 이동',exact:true}).click();
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      await entry.evaluate(button=>button.click());
      await f.reset(false);await entry.click();
      assert.equal(calls.length,0,'idle motion, reload hooks, synthetic click and non-commit never request a greeting');

      f.enabled(false);
      await f.reset();
      const cap=page.waitForResponse(r=>r.url().endsWith('/office-presence'));
      await entry.click();await (await cap).finished();
      await page.evaluate(()=>new Promise(requestAnimationFrame));
      assert.deepEqual(calls.map(c=>c.method),['GET']);
      assert.ok(await status.isHidden());

      f.enabled(true);
      let release;
      f.hold(new Promise(resolve=>{release=resolve;}));
      const began=page.waitForRequest(r=>r.method()==='GET'&&r.url().endsWith('/office-presence'));
      await f.reset();await entry.click();await began;
      await f.reset();await entry.click();release();f.hold(null);
      await status.waitFor({state:'visible'});
      assert.equal(await status.textContent(),'로비 인사 · 어서 오세요. <b>로비</b>');
      assert.equal(await status.locator('b').count(),0);
      assert.ok(await desktop.isVisible());
      const url=new URL(await desktop.getAttribute('href'));
      assert.equal(url.protocol,'claude:');
      assert.equal(url.host,'claude.ai');
      assert.equal(url.pathname,'/new');
      assert.deepEqual([...url.searchParams.keys()],['q']);
      assert.match(url.searchParams.get('q'),/^office_latest_arrival 연결 도구/);
      assert.doesNotMatch(url.href,/어서|2026-12|127\.0\.0\.1/);
      await page.evaluate(()=>{
        window.handoffClicks=[];
        document.addEventListener('click',e=>{
          if(e.target?.getAttribute('href')?.startsWith('claude://')){
            window.handoffClicks.push([e.isTrusted,e.defaultPrevented]);
            e.preventDefault();  // Never launch an external app from the fixture.
          }
        });
      });
      await desktop.evaluate(link=>link.click());
      await desktop.click();
      assert.deepEqual(await page.evaluate(()=>window.handoffClicks),[[false,true],[true,false]]);
      assert.equal(calls.length,3);
      assert.deepEqual(calls.map(c=>[c.method,c.body]),[['GET',null],['GET',null],['POST','{"event":"lobby-enter"}']]);
      assert.equal(calls[2].headers['content-type'],'application/json');
      assert.equal(calls[2].headers.cookie,undefined);
      assert.equal(calls[2].headers.authorization,undefined);
      assert.doesNotMatch(await page.locator('#office-mode').textContent(),/로비 인사|어서 오세요/);

      await page.getByRole('button',{name:'데모 재생',exact:true}).click();
      await f.reset();await entry.click();
      assert.ok(await status.isHidden());
      assert.ok(await desktop.isHidden());
      assert.equal(await desktop.getAttribute('href'),null);
      await page.locator('#office-file').setInputFiles({name:'record.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify({version:1,kind:'market-desk-office-replay',recordedAt:at,
          events:[{at,role:'session',kind:'start',run:'run-1'}]}))});
      await page.waitForFunction(()=>document.querySelector('#office-mode').textContent.includes('기록 파일'));
      await f.reset();await entry.click();
      assert.equal(calls.length,3);
      assert.deepEqual(f.errors,[]);
    }finally{await f.context.close();}
  });
  for(const host of ['https://stock-market-desk-phi.vercel.app','https://sangsangbaksa-dev.github.io',
    'http://localhost:4397','http://127.0.0.1:4398'])await t.test(host,async()=>{
    const f=await open(host);
    try{
      await f.entry.click();
      assert.deepEqual(f.calls,[]);
      assert.deepEqual(f.arrivalAssets,[]);
      assert.equal(await f.page.locator('#office-presence-status').count(),0);
      assert.equal(await f.page.locator('a[href^="claude:"]').count(),0);
      assert.deepEqual(f.errors,[]);
    }finally{await f.context.close();}
  });
});
