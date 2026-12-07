import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
// A closed map does not expose clipping: enter walking view and open the map.
test('short touch landscape keeps the floor label, map toggle and last map line reachable',{skip:!driver,timeout:60000},async t=>{
  const {chromium}=await import(driver),browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const [width,height] of [[740,280],[740,320],[667,375],[568,320]])await t.test(width+'×'+height,async()=>{
    const ctx=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
    try{
      const page=await ctx.newPage();
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url()),file=u.pathname.slice(1);
        if(u.origin!=='https://office.test'||!/^[\w-]+\.(js|css|html)$/.test(file))return route.abort();
        return route.fulfill({contentType:({js:'text/javascript',css:'text/css',html:'text/html'})[file.split('.').pop()],body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await page.goto('https://office.test/office.html?renderer=canvas');
      await page.getByRole('button',{name:'사장 1인칭',exact:true}).tap();
      const map=page.locator('.md-at-plan'),toggle=map.locator('summary');
      if(!await map.evaluate(n=>n.open))await toggle.tap();
      const read=()=>map.evaluate(n=>{
        const stage=n.closest('.md-atelier-stage'),box=selector=>stage.querySelector(selector).getBoundingClientRect(),card=n.querySelector('.md-at-plan-card'),bounds=card.getBoundingClientRect(),toggle=box('summary');
        return {toggleTop:toggle.top,brandBottom:box('.md-atelier-ident').bottom,frameBottom:stage.getBoundingClientRect().bottom,cardTop:bounds.top,cardBottom:bounds.bottom,
          lastBottom:box('.md-at-plan-seat').bottom,scrollMax:card.scrollHeight-card.clientHeight,scroll:card.scrollTop,toggleHeight:toggle.height,
          point:{x:Math.round(bounds.left+bounds.width*.6),y:Math.floor(bounds.bottom-8)}};
      });
      let m=await read();
      assert.ok(m.toggleTop>=m.brandBottom+2,'the map must not cover the floor name or clip its toggle');
      assert.ok(m.toggleHeight>=44&&m.cardBottom<=m.frameBottom-2);
      if(m.scrollMax>1){
        const cdp=await ctx.newCDPSession(page),{x,y}=m.point,drag=Math.min(82,y-m.cardTop-4);
        assert.ok(drag>24);
        for(let attempt=0;attempt<6&&m.lastBottom>m.cardBottom-1;attempt++){
          await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
          for(let i=1;i<=4;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-drag*i/4}]});
          await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await page.waitForFunction(offset=>document.querySelector('.md-at-plan-card').scrollTop>offset,m.scroll,{timeout:2000});
          m=await read();
        }
      }
      assert.ok(m.lastBottom<=m.cardBottom+1,'the last map line must be reachable');
      await toggle.tap();assert.equal(await map.evaluate(n=>n.open),false);
    }finally{await ctx.close();}
  });
});
