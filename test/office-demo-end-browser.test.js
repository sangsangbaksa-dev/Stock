import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {officeDemoSeconds} from '../public/office-state.js';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('demo completion returns focus from expired playback control to restart only when needed',{skip:!driver},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'});
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url()),f=u.pathname.slice(1);
    if(u.origin!=='https://office.test'||!/^[-\w]+\.(html|css|js)$/.test(f))return r.abort();
    await r.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[f.split('.').pop()],body:await readFile(new URL('../public/'+f,import.meta.url))});
  });
  await page.clock.install();await page.goto('https://office.test/office.html?renderer=canvas');
  const demo=page.locator('#office-demo'),pause=page.locator('#office-pause');
  for(const id of ['office-pause','office-view-scene']){
    await demo.focus();await page.keyboard.press('Enter');
    await page.locator('#'+id).focus();await page.clock.fastForward((officeDemoSeconds+1)*1000);
    assert.equal(await pause.isDisabled(),true);
    assert.equal(await page.evaluate(()=>document.activeElement.id),id==='office-pause'?'office-demo':id);
  }
});
