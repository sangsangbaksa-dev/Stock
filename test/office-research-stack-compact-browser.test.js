import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const replay={version:1,kind:'market-desk-office-replay',recordedAt:'2026-12-07T01:01:00.000Z',
  events:[{role:'krx-urgent-risk',run:'run-1',kind:'work',at:'2026-12-07T01:00:00.000Z'}]};

test('research logs and mode controls scale without losing the engine or horizontal space',
  {skip:!driver,timeout:60_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  for(const [width,height] of [[320,715],[390,844],[667,375],[1280,800]])await t.test(width+'×'+height,async()=>{
    const page=await browser.newPage({viewport:{width,height},hasTouch:width<800,reducedMotion:'reduce'});
    try{
      await page.route('**/*',async route=>{
        const req=route.request(),u=new URL(req.url()),file=u.pathname.slice(1);
        if(req.method()!=='GET'||u.origin!=='https://office.test'||!/^[-\w]+\.(html|css|js|json)$/.test(file))return route.abort();
        const body=await readFile(new URL('../public/'+file,import.meta.url)).catch(()=>null);
        const contentType={html:'text/html',css:'text/css',js:'text/javascript',json:'application/json'}[file.split('.').at(-1)];
        return body?route.fulfill({body,contentType}):route.fulfill({status:404,body:''});
      });
      await page.goto('https://office.test/office.html?view=stack');
      await page.locator('#office-file').setInputFiles({name:'replay.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(replay))});
      const region=page.locator('#office-stack'),event=region.locator('.ors-event-name').first();
      await event.waitFor();
      const flat=region.getByRole('button',{name:'2D 회로',exact:true});
      const space=region.getByRole('button',{name:'3D 궤도',exact:true});
      const selectors=['.ors-event-name','.ors-event-time','.ors-mode','.ors-card-name'];
      await page.waitForFunction(()=>[...document.querySelectorAll('link[rel=stylesheet]')].every(link=>link.sheet));
      const sizes=()=>region.evaluate((el,ss)=>ss.map(s=>parseFloat(getComputedStyle(el.querySelector(s)).fontSize)),selectors);
      await page.evaluate(async()=> {
        document.documentElement.style.fontSize='16px';
        await document.fonts.ready;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      });
      const normal=await sizes();
      for(const scale of [1,2]){
        await page.evaluate(scale=>document.documentElement.style.fontSize=16*scale+'px',scale);
        // Chromium can report the prior frame during a root text-size change.
        await page.waitForFunction(({selectors,normal,scale})=>selectors.every((s,i)=>
          parseFloat(getComputedStyle(document.querySelector(s)).fontSize)>=normal[i]*scale-.1),
        {selectors,normal,scale},{timeout:3000});
        const scaled=await sizes();
        assert.ok(scaled.every((size,i)=>size>=normal[i]*scale-.1), 'text must grow with the reading preference: '+scaled);
        await space.focus(); await page.keyboard.press('Enter');
        const canvas=region.locator('canvas'); await canvas.waitFor();
        const [orb,events]=await Promise.all([canvas.boundingBox(),region.locator('.ors-events').boundingBox()]);
        assert.ok(orb.width>=200&&orb.height>=190);
        if(width>height)assert.ok(orb.x>=events.x+events.width,'logs must be left of the engine');
        else assert.ok(orb.y+orb.height<=events.y,'stacked viewport avoids squeezing the engine');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        await flat.focus(); await page.keyboard.press('Enter');
        assert.equal(await flat.getAttribute('aria-pressed'),'true');
        assert.equal(await region.locator('canvas').count(),0);
        assert.equal(await event.isVisible(),true);
      }
      // An explicit pause must outlive switching visualization modes, even when
      // the platform motion preference changes while the canvas is unmounted.
      await page.emulateMedia({reducedMotion:'no-preference'});
      await space.click();
      const speed=region.getByRole('combobox',{name:'회전 속도'});
      const motion=region.locator('.md-orbit');
      const pause=region.getByRole('button',{name:'회전 일시정지',exact:true});
      const start=region.getByRole('button',{name:'회전 시작',exact:true});
      await speed.selectOption('slow');
      await pause.click();
      await start.waitFor();
      await flat.click();
      await page.emulateMedia({reducedMotion:'reduce'});
      await space.click();
      await region.getByRole('button',{name:/기기 설정/}).waitFor();
      assert.equal(await speed.isDisabled(),true);
      assert.equal(await speed.inputValue(),'slow','switching modes must not reset the chosen speed');
      await page.emulateMedia({reducedMotion:'no-preference'});
      await start.waitFor();
      assert.equal(await motion.getAttribute('data-motion'),'paused');
      await start.click();
      await pause.waitFor();
      await flat.click();
      await space.click();
      await pause.waitFor();
      assert.equal(await speed.inputValue(),'slow');
    }finally{await page.close();}
  });
});
