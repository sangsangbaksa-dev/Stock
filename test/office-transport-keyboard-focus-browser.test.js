import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('keyboard transport hands focus to the next valid destination and never steals it on offscreen arrival', {skip:!driver,timeout:45000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const [width,height,touch] of [[1280,760,false],[320,640,true]])await t.test(width+'px',async()=>{
    const context=await browser.newContext({viewport:{width,height},isMobile:touch,hasTouch:touch,deviceScaleFactor:touch?2:1,reducedMotion:'no-preference'});
    try{
      const page=await context.newPage();
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url()),file=url.pathname.slice(1),ext=file.split('.').pop();
        const mime={js:'text/javascript',css:'text/css',html:'text/html'};
        if(url.origin!=='https://office.test'||!/^[a-z0-9-]+\.(js|css|html)$/.test(file))return route.abort();
        return route.fulfill({contentType:mime[ext],body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await page.goto('https://office.test/office.html');
      const button=name=>page.getByRole('button',{name,exact:true});
      const floor=n=>page.locator('.md-at-floor').nth(n-1);
      const active=locator=>locator.evaluate(el=>document.activeElement===el);
      const arrives=n=>page.waitForFunction(n=>document.querySelector('.md-atelier-ident').textContent.startsWith('FLOOR 0'+n),n,{timeout:7000});
      await button('사장 1인칭').press('Enter');
      await button('엘리베이터 호출').press('Enter');
      assert.ok(await floor(1).isDisabled(),'the current landing is not an actionable lift destination');
      assert.ok(await active(floor(2)),'calling the lift on 1F focuses its nearest destination rather than BODY');
      await page.keyboard.press('Enter');
      await page.locator('.office-building-directory summary').press('Enter');
      await page.locator('#office-view-terminal').press('Enter');
      const returnButton=page.locator('#office-facility-close');
      await arrives(2);
      assert.ok(await active(returnButton),'automatic arrival must not move the terminal focus');
      await button('3D 사무실').press('Enter');
      await button('사무실로').press('Enter');

      await button('계단실로').press('Space');
      assert.ok(await active(button('계단 올라가기')),'stairs on 2F put the next operation at the keyboard');
      await page.keyboard.press('Enter');
      await button('도착층 바로 보기').press('Enter');
      await arrives(3);
      await button('사무실로').press('Enter');
      await button('계단실로').press('Enter');
      assert.ok(await active(button('계단 내려가기')),'top-floor stairs do not focus the disabled up button');
      await button('사무실로').press('Enter');
      await button('엘리베이터 호출').press('Enter');
      assert.ok(await floor(3).isDisabled(),'arrival updates the excluded destination');
      assert.ok(await floor(1).isEnabled(),'the prior landing becomes a destination again');
      assert.ok(await active(floor(2)),'calling the lift on 3F focuses the floor below');
    }finally{await context.close();}
  });
});
