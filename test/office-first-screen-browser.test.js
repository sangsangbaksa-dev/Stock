// Real-browser guard for the office as a primary workspace rather than a below-the-fold demo.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('the office is visible without scrolling at common desktop and phone sizes',{skip:!driver,timeout:60_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [1280,375,320])await t.test(width+'px',async()=>{
    const height=760;
    const page=await browser.newPage({viewport:{width,height},hasTouch:width<500,reducedMotion:'reduce'});
    try{
      const unexpected=[];
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url()),file=url.pathname.slice(1);
        const type={js:'text/javascript',css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml'}[file.split('.').pop()];
        if(url.origin!=='https://office.test'||(!/^[\w-]+\.(js|css|html)$/.test(file)&&!['assets/icons/clawd.webp','favicon.svg'].includes(file))){
          unexpected.push(url.pathname);return route.abort();
        }
        await route.fulfill({contentType:type,body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await page.goto('https://office.test/office.html');
      const stage=page.locator('.md-atelier-stage'),canvas=stage.locator('canvas');
      await canvas.waitFor({state:'visible'});
      await canvas.evaluate(el=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const box=await stage.boundingBox();
      assert.equal(await page.evaluate(()=>scrollY),0);
      assert.ok(box&&box.y<=height*.49,`scene starts at ${box?.y}px, below the upper half of a ${height}px viewport`);
      assert.ok(Math.min(height-box.y,box.height)>=box.height*.62,'the first screen should show most of the visible scene');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      const disclosure=page.locator('.office-record-tools > summary');
      const file=page.getByRole('button',{name:'기록 파일 열기',exact:true});
      assert.ok(!await file.isVisible());
      assert.ok((await disclosure.boundingBox()).height>=44);
      await disclosure.focus();
      await page.keyboard.press('Enter');
      assert.ok(await file.isVisible());
      await page.keyboard.press('Enter');
      assert.ok(!await file.isVisible());
      await page.locator('.office-building-directory summary').click();
      const terminal=page.locator('#office-view-terminal');
      await terminal.focus();
      await page.keyboard.press('Enter');
      assert.ok(await page.locator('#office-terminal').isVisible());
      assert.ok(await page.locator('#office-facility-close').evaluate(n=>n===document.activeElement));
      const office=page.getByRole('button',{name:'3D 사무실',exact:true});
      await office.focus();
      await page.keyboard.press('Enter');
      assert.equal(await office.getAttribute('aria-pressed'),'true');
      assert.deepEqual(unexpected,[]);
    }finally{await page.close();}
  });
});
