// Optional real-browser regression. Never contacts a deployment, model or account.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('3D office: animated lift/stairs, interruption, offscreen arrival without stealing focus, and compact phone controls', {skip:!driver,timeout:90_000}, async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const [width,reduce] of [[1280,false],[375,false],[320,true]]){
    const context=await browser.newContext({viewport:{width,height:760},hasTouch:width<500,reducedMotion:reduce?'reduce':'no-preference'});
    try{
      const page=await context.newPage(),errors=[],reqs=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url()),file=u.pathname.slice(1),ext=file.split('.').pop();
        const mime={js:'text/javascript',css:'text/css',html:'text/html'};
        reqs.push(u.origin+u.pathname);
        if(u.origin!=='https://office.test'||!/^[a-z0-9-]+\.(?:js|css|html)$/.test(file)||!mime[ext]){
          await route.fulfill({status:404,body:''});return;
        }
        await route.fulfill({contentType:mime[ext],body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await page.goto('https://office.test/office.html');
      const button=name=>page.getByRole('button',{name,exact:true}),floor=n=>page.locator('.md-at-floor').nth(n-1);
      const arrived=n=>page.waitForFunction(n=>document.querySelector('.md-atelier-ident').textContent.startsWith('FLOOR 0'+n),n,{timeout:6000});
      const focus=()=>page.evaluate(()=>document.activeElement.id);
      await button('사장 1인칭').click();await button('계단실로').click();assert.ok(await button('계단 내려가기').isDisabled());
      await button('계단 올라가기').click();
      if(!reduce){
        await page.locator('.office-building-directory summary').click();
        await page.locator('#office-view-terminal').click();await arrived(2);
        assert.equal(await focus(),'office-facility-close');await button('3D 사무실').click();
        await page.waitForTimeout(160);assert.equal(await focus(),'office-view-scene');
      }else await arrived(2);
      await button('계단 올라가기').click();if(!reduce)await button('도착층 바로 보기').click();
      await arrived(3);assert.ok(await button('계단 올라가기').isDisabled());
      await button('사무실로').click();await button('엘리베이터 호출').click();await floor(1).click();
      if(!reduce){
        // Cancel a trip, start a different one, then wait past both old deadlines.
        await button('회사 전체').click();await floor(2).click();await button('사장 1인칭').click();
        await floor(3).click();await page.emulateMedia({reducedMotion:'reduce'});await arrived(3);
        await page.waitForTimeout(1600);await arrived(3);
      }else await arrived(1);
      await button('회사 전체').click();await button('모니터 열기').click();assert.ok(await page.locator('.md-atelier-monitor').isVisible());
      await button('모니터 닫기').click();await button('데모 재생').click();assert.ok(await page.locator('#office-chat').isVisible());
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      assert.deepEqual(errors,[]);assert.ok(reqs.every(r=>r.startsWith('https://office.test/')&&!/api|broker|submit/.test(r)));
    }finally{await context.close();}
  }
});
