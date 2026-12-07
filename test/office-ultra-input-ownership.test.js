import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('first-person directions last until their final physical control is released',{skip:!driver,timeout:45000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  async function scene(t){
    const page=await browser.newPage({viewport:{width:390,height:740},hasTouch:true,reducedMotion:'reduce'});
    t.after(()=>page.close());
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url()),file=url.pathname.slice(1);
      if(url.origin!=='https://office.test')return route.abort();
      if(!file)return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/office-scene.css"><main></main>'});
      if(!/^(?:office-[a-z-]+|krx-review-roles)\.(?:js|css)$/.test(file))return route.abort();
      return route.fulfill({contentType:file.endsWith('.css')?'text/css':'text/javascript',body:await readFile(new URL('../public/'+file,import.meta.url))});
    });
    await page.goto('https://office.test/?renderer=canvas');
    await page.evaluate(async()=>{const {mountOfficeScene}=await import('/office-scene.js');mountOfficeScene(document.querySelector('main'));});
    await page.getByRole('button',{name:'사장 1인칭',exact:true}).tap();
    const plan=page.locator('.md-at-plan');
    if(!await plan.evaluate(el=>el.open))await plan.locator('summary').tap();
    await page.waitForFunction(()=>document.querySelector('.plan-you').hasAttribute('transform'));
    await page.locator('.md-atelier-stage canvas').focus({preventScroll:true});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
    await page.evaluate(()=>{
      let now=performance.now(),seq=0;const queue=new Map();
      Object.defineProperty(performance,'now',{configurable:true,value:()=>now});
      window.requestAnimationFrame=cb=>{queue.set(++seq,cb);return seq;};
      window.cancelAnimationFrame=id=>queue.delete(id);
      window.poseAfter=count=>{
        while(count--){now+=50;const callbacks=[...queue.values()];queue.clear();for(const cb of callbacks)cb(now);}
        return document.querySelector('.plan-you').getAttribute('transform');
      };
    });
    return {page,tick:n=>page.evaluate(n=>window.poseAfter(n),n)};
  }
  await t.test('keyboard aliases, repeat and unmatched release',async t=>{
    const {page,tick}=await scene(t),key=page.keyboard;
    await key.down('w');await key.down('w');await key.down('ArrowUp');const before=await tick(2);
    await key.up('w');const after=await tick(3);
    assert.notEqual(after,before,'releasing W must not stop the still-held ArrowUp');
    await key.up('ArrowUp');assert.equal(await tick(3),after,'a repeated W must not leave an extra owner');
    await key.down('s');const backward=await tick(2);
    await key.up('ArrowDown');assert.notEqual(await tick(2),backward,'stray release cannot cancel the held S key');
    await key.up('s');
  });
  await t.test('releasing a real touch pointer preserves the physical keyboard owner',async t=>{
    const {page,tick}=await scene(t),client=await page.context().newCDPSession(page);
    const box=await page.getByRole('button',{name:'왼쪽 회전',exact:true}).boundingBox();
    const touch={x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)};
    await page.keyboard.down('ArrowLeft');
    await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[touch]});
    const together=await tick(2);
    await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    const alone=await tick(3);
    assert.notEqual(alone,together,'touchend and lost capture must not cancel the held arrow');
    await page.keyboard.up('ArrowLeft');assert.equal(await tick(3),alone);
  });
});
