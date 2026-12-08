// A blank terminal hides the narrow-column regression: replay one local demo event first.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('phone office terminal keeps every KST timestamp inside its own signal column',{skip:!driver,timeout:60000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [320,375,390])await t.test(width+'px',async()=>{
    const page=await browser.newPage({viewport:{width,height:760},hasTouch:true,reducedMotion:'reduce'});
    try{
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url()),file=u.pathname.slice(1);
        if(u.origin!=='https://office.test'||!/^[\w-]+\.(html|js|css|json)$/.test(file))return route.abort();
        const mime={js:'text/javascript',css:'text/css',html:'text/html',json:'application/json'};
        await route.fulfill({contentType:mime[file.split('.').pop()],body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await page.goto('https://office.test/office.html');
      await page.locator('.md-atelier-stage canvas').first().waitFor({state:'visible'});
      await page.getByRole('button',{name:'데모 재생',exact:true}).tap();
      await page.locator('.office-building-directory summary').tap();
      await page.locator('#office-view-terminal').tap();
      const time=page.locator('.office-terminal-signals tbody time').first();
      await time.waitFor({state:'visible'});
      const metrics=await time.evaluate(at=>{
        const cell=at.closest('td'),row=cell.parentElement;
        const range=document.createRange();
        range.selectNodeContents(row.cells[1]);
        return {
          stamp:at.textContent,
          endPadding:cell.getBoundingClientRect().right-at.getBoundingClientRect().right,
          nextTextGap:range.getBoundingClientRect().left-at.getBoundingClientRect().right,
          overflow:document.documentElement.scrollWidth-innerWidth,
        };
      });
      assert.match(metrics.stamp,/^\d{2}:\d{2}:\d{2}$/);
      assert.ok(metrics.endPadding>=2,'time spills into next cell: '+JSON.stringify(metrics));
      assert.ok(metrics.nextTextGap>=4,'KST time and event type run together: '+JSON.stringify(metrics));
      assert.ok(metrics.overflow<=1,'terminal causes sideways scrolling');
    }finally{await page.close();}
  });
});
