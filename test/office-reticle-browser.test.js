// No deployment, Claude, trading account, or external network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('E and touch use the first-person sightline, never a desk behind the visitor', {skip:!driver,timeout:90_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [1280,375])await t.test(width+'px',async()=>{
    const ctx=await browser.newContext({viewport:{width,height:760},hasTouch:width<500,reducedMotion:'reduce'});
    try{
      const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',async r=>{
        const u=new URL(r.request().url()),file=u.pathname.slice(1),mime={js:'text/javascript',css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml'}[file.split('.').pop()];
        if(u.origin!=='https://office.test'||(!/^[\w-]+\.(js|css|html)$/.test(file)&&!['assets/icons/clawd.webp','favicon.svg'].includes(file))){errors.push('unexpected network request');await r.abort();return;}
        await r.fulfill({contentType:mime,body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await page.goto('https://office.test/office.html');
      const button=name=>page.getByRole('button',{name,exact:true}),canvas=page.locator('.md-atelier canvas'),use=page.locator('.md-at-use'),monitor=page.locator('.md-atelier-monitor');
      const step=async(name,count)=>{await button(name).evaluate((el,n)=>{for(let i=0;i<n;i++)el.click();},count);};
      const pressE=async()=>{await canvas.focus();await page.keyboard.press('KeyE');};
      await button('사장 1인칭').click();await pressE();assert.ok(!await monitor.isVisible());
      // The first floor's front-right desk is about 1.8m away. Turn 181.5°
      // from the arrival bearing; the old radius-only search opened it here.
      await step('오른쪽 이동',12);await step('왼쪽 회전',16);await pressE();
      assert.ok(!await monitor.isVisible());
      // Pointer affordances update on the next draw, but the interaction itself must be safe immediately.
      await page.waitForFunction(()=>document.querySelector('.md-at-use').disabled,null,{timeout:1000});
      assert.ok(await use.isDisabled());
      await step('오른쪽 회전',18);await canvas.scrollIntoViewIfNeeded();
      const target='긴급 독립 위험 모니터';
      await page.getByRole('button',{name:'바라보는 대상 열기 · '+target,exact:true}).waitFor();
      assert.equal(await page.locator('.md-at-aim').textContent(),target);
      if(width<500)await use.tap();else await pressE();
      await monitor.waitFor();assert.match(await monitor.locator('h3').textContent(),new RegExp(target));
      await button('모니터 닫기').click();
      assert.equal(await page.evaluate(()=>document.activeElement.matches('canvas')?'canvas':document.activeElement.className),width<500?'md-at-use':'canvas');
      // Same signed sightline at the real lift: turning to face the exit must
      // not re-open a landing control just because the passenger is nearby.
      await button('엘리베이터 호출').click();await page.getByRole('button',{name:'바라보는 대상 열기 · 엘리베이터',exact:true}).waitFor();
      await step('오른쪽 회전',16);await canvas.scrollIntoViewIfNeeded();
      await page.waitForFunction(()=>document.querySelector('.md-at-use').disabled);
      await pressE();assert.ok(await use.isDisabled());
      // Global role inspection stays available away from and facing away from a desk.
      await page.getByLabel('사무실 역할 선택').selectOption('session');await button('모니터 열기').click();
      assert.match(await monitor.locator('h3').textContent(),/Claude Code 세션/);assert.deepEqual(errors,[]);
    }finally{await ctx.close();}
  });
});
