import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('all playback controls share one touch row on narrow phones instead of three stacked rows',
  {skip:!driver,timeout:45_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  for(const width of [320,375,667])await t.test(width+'px',async()=>{
    const page=await browser.newPage({viewport:{width,height:width<400?640:375},hasTouch:true,reducedMotion:'reduce'});
    try{
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url()),f=url.pathname.slice(1);
        if(url.origin!=='https://office.test'||!/^[-\w]+\.(html|js|css|json)$/.test(f))return route.abort();
        return route.fulfill({contentType:({html:'text/html',js:'text/javascript',css:'text/css',json:'application/json'})[f.split('.').at(-1)],
          body:await readFile(new URL('../public/'+f,import.meta.url))});
      });
      await page.goto('https://office.test/office.html?renderer=canvas');
      await page.locator('#office-demo').tap();
      const rects=()=>page.locator('#office-controls button:visible').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
      let buttons=await rects();assert.equal(buttons.length,3);
      for(let i=0;i<buttons.length;i++){
        const b=buttons[i];assert.ok(b.left>=0&&b.right<=width&&b.height>=44);
        assert.equal(Math.round(b.top),Math.round(buttons[0].top),'do not stack the playback buttons inside the narrow middle cell');
        if(i)assert.ok(b.left>=buttons[i-1].right);
      }
      const tabs=await page.locator('.office-view-tabs').boundingBox();
      if(width<400)assert.ok(buttons[0].top>=tabs.y+tabs.height);
      else assert.ok(Math.abs(buttons[0].top-tabs.y)<5,'wide rail should stay on one line');
      await page.locator('.office-record-tools summary').tap();
      const sheet=await page.locator('.office-record-sheet').boundingBox();buttons=await rects();
      assert.ok(sheet.y>=Math.max(...buttons.map(b=>b.bottom)),'expanded sheet must not collide with playback');
      if(width===320){
        const initial=await page.locator('#office-demo').evaluate(n=>parseFloat(getComputedStyle(n).fontSize));
        await page.evaluate(()=>{document.documentElement.style.fontSize='32px';});
        // Check the rendered control, not just the :root setting: transitions
        // can leave the previous text size in place for the first frame.
        await page.waitForFunction(size=>parseFloat(getComputedStyle(document.querySelector('#office-demo')).fontSize)>=size*1.99,initial);
        buttons=await rects();
        assert.ok(new Set(buttons.map(b=>Math.round(b.top))).size>1,'allow enlarged actions to wrap instead of clipping text');
        for(const b of buttons)assert.ok(b.left>=0&&b.right<=width&&b.height>=44);
        const expanded=await page.locator('.office-record-sheet').boundingBox();
        assert.ok(expanded.y>=Math.max(...buttons.map(b=>b.bottom)));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      }
      await page.locator('#office-demo-exit').tap();
      assert.equal(await page.locator('#office-mode').textContent(),'공개 화면 · 데모 대기');
    }finally{await page.close();}
  });
});
