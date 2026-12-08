import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('enlarged phone terminal keeps signal time, type, and keyboard filters separate',
  {skip:!driver,timeout:45_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const [width,scale] of [[320,1.5],[320,2],[375,2]])await t.test(width+'px, '+(scale*100)+'% text',async()=>{
    const page=await browser.newPage({viewport:{width,height:690},hasTouch:true,reducedMotion:'reduce'});
    try{
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url()),f=u.pathname.slice(1);
        if(u.origin!=='https://office.test'||!/^[-\w]+\.(html|css|js|json)$/.test(f))return route.abort();
        return route.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript',json:'application/json'})[f.split('.').at(-1)],
          body:await readFile(new URL('../public/'+f,import.meta.url))});
      });
      await page.goto('https://office.test/office.html?renderer=canvas');
      await page.locator('#office-demo').tap();
      await page.locator('#office-pause').tap();
      await page.locator('.office-building-directory summary').tap();
      await page.locator('#office-view-terminal').tap();
      const signal=page.locator('.office-terminal-signals tbody time').first();
      await signal.waitFor();
      const before=await signal.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
      await page.evaluate(px=>document.documentElement.style.fontSize=px+'px',16*scale);
      await page.waitForFunction(min=>parseFloat(getComputedStyle(document.querySelector('.office-terminal-signals time')).fontSize)>=min,before*scale*.99);
      const gaps=await signal.evaluate(el=>{
        const end=el.getBoundingClientRect().right,cell=el.closest('td');
        const text=document.createRange();text.selectNodeContents(cell.nextElementSibling);
        return {time:el.textContent,padding:cell.getBoundingClientRect().right-end,gap:text.getBoundingClientRect().left-end};
      });
      assert.match(gaps.time,/^\d{2}:\d{2}:\d{2}$/);
      assert.ok(gaps.padding>=2&&gaps.gap>=4,'overlapping time/type: '+JSON.stringify(gaps));
      const select=page.locator('.office-terminal-filters select'),link=page.locator('.office-terminal-signals tbody button').first();
      await select.first().focus();
      await page.keyboard.press('Tab');
      assert.ok(await select.nth(1).evaluate(el=>el===document.activeElement));
      await page.keyboard.press('Tab');
      assert.ok(await link.evaluate(el=>el===document.activeElement));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,'the role selector must fit without horizontal page panning');
      assert.equal(await page.evaluate(()=>scrollX),0);
      await page.keyboard.press('Enter');
      await page.locator('#office-replay:not([hidden])').waitFor();
    }finally{await page.close();}
  });
});
