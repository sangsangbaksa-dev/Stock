import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('keyboard stays with the same signal through refresh and a replay round trip', {skip:!driver,timeout:60_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const terminal of [false,true])await t.test(terminal?'terminal':'3D timeline',async()=>{
    const page=await browser.newPage({viewport:{width:terminal?375:1280,height:760},reducedMotion:'reduce'});
    try{
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url()),file=url.pathname.slice(1);
        if(url.origin!=='https://office.test'||!/^[\w-]+\.(js|css|html)$/.test(file))return route.abort();
        return route.fulfill({contentType:({js:'text/javascript',css:'text/css',html:'text/html'})[file.split('.').pop()],
          body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await page.clock.install({time:new Date('2026-12-07T00:00:00Z')});
      await page.clock.pauseAt(new Date('2026-12-07T00:00:01Z'));
      await page.goto('https://office.test/office.html?renderer=canvas'+(terminal?'&view=terminal':''));
      const rows=page.locator(terminal?'.office-terminal-signals tbody tr:has(button)':'#office-events li:has(button)');
      const exit=page.locator('#office-replay-exit'),demo=page.locator('#office-demo');
      await demo.focus();await page.keyboard.press('Enter');
      await page.clock.runFor(3500);assert.equal(await rows.count(),3);
      const at=await rows.nth(1).locator('time').getAttribute('datetime');
      const origin=rows.filter({has:page.locator('time[datetime="'+at+'"]')}).getByRole('button');
      await origin.focus();await page.clock.runFor(2200);
      assert.equal(await rows.count(),4);
      assert.equal(await origin.evaluate(n=>n===document.activeElement),true,'next signal must not throw focus to the page body');
      await page.keyboard.press('Enter');
      assert.equal(await exit.evaluate(n=>n===document.activeElement),true);
      await page.keyboard.press('Enter');
      assert.equal(await origin.evaluate(n=>n===document.activeElement),true,'return to the very same event, not a view tab or filter');
      await demo.focus();await page.clock.runFor(3000);
      assert.equal(await demo.evaluate(n=>n===document.activeElement),true,'a refresh must not steal unrelated focus');
      if(terminal){
        await origin.focus();await page.clock.fastForward(30000);
        assert.equal(await origin.count(),0,'old signal fell out of the last twelve');
        assert.equal(await page.locator('.office-terminal-filters select').first().evaluate(n=>n===document.activeElement),true);
      }
    }finally{await page.close();}
  });
});
