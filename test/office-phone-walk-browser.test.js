import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
// Local static resources only. Verify actual touch geometry and movement, not CSS class names.
test('walking dock and aim fit the same phone viewport without covering the scene', {skip:!driver,timeout:60_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const [width,height,touch] of [[320,640,true],[390,700,true],[844,390,true],[844,390,false],[1280,760,false]])await t.test(width+'px '+(touch?'touch':'mouse'),async()=>{
    const ctx=await browser.newContext({viewport:{width,height},isMobile:touch,hasTouch:touch,deviceScaleFactor:touch?2:1,reducedMotion:'reduce'});
    try{
      const page=await ctx.newPage(),errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',async r=>{
        const u=new URL(r.request().url()),file=u.pathname.slice(1),types={js:'text/javascript',css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml'};
        if(u.origin!=='https://office.test'||(!/^[\w-]+\.(js|css|html)$/.test(file)&&!['assets/icons/clawd.webp','favicon.svg'].includes(file))){errors.push('unexpected request');await r.abort();return;}
        await r.fulfill({contentType:types[file.split('.').pop()],body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      const button=name=>page.getByRole('button',{name,exact:true});
      await page.goto('https://office.test/office.html');
      const stage=page.locator('.md-atelier-stage'),pad=page.locator('.md-atelier-walk-tools'),reticle=page.locator('.md-atelier-reticle');
      const enter=button('사장 1인칭');if(touch)await enter.tap();else await enter.click();
      // Measure the three positions in one layout snapshot. A touch click or
      // the intentional entry scroll can change viewport-relative y between
      // otherwise-valid separate locator calls.
      const geometry=()=>page.evaluate(()=>{
        const rect=selector=>document.querySelector(selector).getBoundingClientRect().toJSON();
        return {frame:rect('.md-atelier-stage'),p:rect('.md-atelier-walk-tools'),
          aim:rect('.md-atelier-reticle'),map:rect('.md-at-plan')};
      });
      const {frame,p,aim}=await geometry();
      if(!touch){
        assert.ok(p.y>frame.y+frame.height+30,'desktop keeps its original tool order');
      }else{
        assert.ok(p.y>=frame.y+frame.height-1&&p.y<=frame.y+frame.height+2,'dock immediately follows rather than overlays the canvas');
        assert.ok(aim.y>=0&&p.y+p.height<=height+1,`frame=${JSON.stringify(frame)}, aim y=${aim.y}, pad bottom=${p.y+p.height}, viewport=${height}`);
        const controls=await pad.locator('button').all();
        for(const control of controls){const b=await control.boundingBox();assert.ok(b.width>=44&&b.height>=44);}
        const map=page.locator('.md-at-plan'),marker=map.locator('.plan-you');
        if(!await map.evaluate(n=>n.open))await map.locator('summary').tap();
        const opened=await geometry(),m=opened.map;
        assert.ok(m.y+m.height<=opened.p.y);
        assert.ok(m.x+m.width<opened.aim.x);
        await page.waitForFunction(()=>document.querySelector('.plan-you').hasAttribute('transform'));
        const still=await stage.locator('canvas').evaluate(c=>c.toDataURL());
        await button('점프').tap();
        await page.waitForFunction(before=>document.querySelector('.md-atelier canvas').toDataURL()!==before,still,{timeout:2500});
        await page.waitForFunction(before=>document.querySelector('.md-atelier canvas').toDataURL()===before,still,{timeout:4000});
        const pose=()=>marker.getAttribute('transform');
        const initial=await pose(),cdp=await ctx.newCDPSession(page);
        const touchAt=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
        const center=r=>({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)});
        const {x,y}=center(await button('왼쪽 이동').boundingBox());
        await touchAt('touchStart',[{x,y}]);
        try{await page.waitForFunction(v=>document.querySelector('.plan-you').getAttribute('transform')!==v,initial,{timeout:3000});}
        finally{await touchAt('touchEnd',[]);}
        const moved=await pose();assert.notEqual(moved.split(' rotate')[0],initial.split(' rotate')[0]);
        const a=center(aim);
        await touchAt('touchStart',[a]);await touchAt('touchMove',[{x:a.x+40,y:a.y+2}]);await touchAt('touchEnd',[]);
        await page.waitForFunction(v=>document.querySelector('.plan-you').getAttribute('transform').split('rotate')[1]!==v,moved.split('rotate')[1]);
        // Ordinary page scrolling still works outside the interactive canvas/dock buttons.
        const scroll=await page.evaluate(()=>scrollY);
        const outside={x:Math.round(width/2),y:Math.round(p.y+p.height+16)};
        await page.mouse.move(outside.x,outside.y);await page.mouse.wheel(0,130);
        await page.waitForFunction(s=>window.scrollY>s+5,scroll,{timeout:3000});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await button('엘리베이터 호출').tap();
        await page.getByRole('button',{name:'2층 리서치 스튜디오',exact:true}).tap();
        assert.match(await page.locator('.md-atelier-ident').textContent(),/FLOOR 02/);
      }
      assert.deepEqual(errors,[]);
    }finally{await ctx.close();}
  });
});
