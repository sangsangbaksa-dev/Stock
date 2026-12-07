// Browser mouse actions exercise native pointer capture and multi-button transitions.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('first-person camera stops tracking when a PC look drag ends',{skip:!driver,timeout:60000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const mode of ['lost capture','primary button released first'])await t.test(mode,async()=>{
    const page=await browser.newPage({viewport:{width:1280,height:920},reducedMotion:'reduce'});
    try{
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url()),file=u.pathname.slice(1);
        if(u.origin!=='https://office.test'||!/^[\w-]+\.(html|js|css)$/.test(file))return route.abort();
        return route.fulfill({contentType:({html:'text/html',js:'text/javascript',css:'text/css'})[file.split('.').pop()],
          body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await page.goto('https://office.test/office.html?renderer=canvas');
      await page.getByRole('button',{name:'사장 1인칭',exact:true}).click();
      const canvas=page.locator('.md-atelier canvas').first();
      await canvas.scrollIntoViewIfNeeded();
      const box=await canvas.boundingBox(),x=box.x+box.width*.58,y=box.y+box.height*.45;
      const read=()=>page.locator('.plan-you').getAttribute('transform');
      const rendered=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
      await rendered();const initial=await read();assert.ok(initial?.includes('rotate'));
      // Observe the id from the real press, without assuming the mouse id is 1.
      await canvas.evaluate(el=>el.addEventListener('pointerdown',e=>{el.dataset.activePointer=String(e.pointerId);},{once:true}));
      await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+24,y);
      await rendered();const dragged=await read();assert.notEqual(dragged,initial,'ordinary primary drag must still rotate');
      if(mode==='lost capture'){
        await canvas.evaluate(el=>{const id=Number(el.dataset.activePointer);if(!el.hasPointerCapture(id))throw Error('capture missing');el.releasePointerCapture(id);});
        await page.mouse.move(x+25,y); // Flush native lostpointercapture while over the canvas.
      }else{
        await page.mouse.down({button:'right'});await page.mouse.up({button:'left'});
      }
      await rendered();const stopped=await read();
      await page.mouse.move(x+79,y);await rendered();
      assert.equal(await read(),stopped,'movement after loss of the primary look gesture must not move the camera');
      await page.mouse.up({button:mode==='lost capture'?'left':'right'});
      await page.mouse.move(x+82,y);await page.mouse.down();await page.mouse.move(x+118,y);
      await rendered();assert.notEqual(await read(),stopped,'the next deliberate primary drag should work');
      await page.mouse.up();
    }finally{await page.close();}
  });
});
