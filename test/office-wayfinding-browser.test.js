// Verified against the real scene and its parent application, over local intercepted requests only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('floor selection, workstation monitor, director plan and shared role state agree', {skip:!driver,timeout:90_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [1280,375,320])await t.test(width+'px',async()=>{
    const context=await browser.newContext({viewport:{width,height:760},hasTouch:width<500,reducedMotion:'reduce'});
    try{
      const page=await context.newPage(),errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',async r=>{
        const url=new URL(r.request().url()),file=url.pathname.slice(1);
        if(url.origin!=='https://office.test'||(!/^[\w-]+\.(js|css|html)$/.test(file)&&!['assets/icons/clawd.webp','favicon.svg'].includes(file))){errors.push('unexpected network request');await r.abort();return;}
        await r.fulfill({contentType:({js:'text/javascript',css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml'})[file.split('.').pop()],body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      // Capture the physical guideboard's ink bounds, not just a DOM label.
      await page.addInitScript(()=>{
        const paint=CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...args){
          if(text==='계단·승강기 →'){
            const m=this.getTransform(),left=new DOMPoint(x,y).matrixTransform(m),right=new DOMPoint(x+this.measureText(text).width,y).matrixTransform(m);
            if(left.x>=0&&right.x<this.canvas.width&&right.y>=0&&left.y<this.canvas.height)this.canvas.dataset.eastGuideInView='yes';
          }
          return paint.call(this,text,x,y,...args);
        };
      });
      await page.goto('https://office.test/office.html');
      const button=name=>page.getByRole('button',{name,exact:true}),floor=n=>page.locator('.md-at-floor').nth(n-1);
      const selector=page.getByLabel('사무실 역할 선택'),ident=page.locator('.md-atelier-ident');
      const map=page.locator('.md-at-plan'),marker=map.locator('.plan-you'),summary=map.locator('summary');
      assert.ok(!await map.isVisible());
      await floor(2).click();assert.equal(await ident.textContent(),'FLOOR 02 / RESEARCH');
      assert.equal(await selector.inputValue(),'debate-triage');
      await button('모니터 열기').click();assert.match(await page.locator('.md-atelier-monitor h3').textContent(),/^2F/);
      await button('모니터 닫기').click();await selector.selectOption('krx-debate-con');
      await button('자리 확대').click();assert.equal(await ident.textContent(),'FLOOR 02 / RESEARCH');
      await floor(3).click();await selector.selectOption('risk-juror');await floor(2).click();
      assert.equal(await selector.inputValue(),'krx-debate-con');
      await button('사장 1인칭').click();assert.equal(await map.evaluate(n=>n.open),width>=651);
      if(width<651)await summary.click();
      await map.locator('.plan-target').waitFor({state:'attached'});
      assert.equal(await map.locator('.plan-seat').count(),4);
      assert.equal(await map.locator('.plan-target').count(),1);
      assert.equal(await map.locator('strong').textContent(),'2F / 리서치 스튜디오');
      await page.locator('.md-atelier-stage').scrollIntoViewIfNeeded();
      await page.locator('canvas[data-east-guide-in-view=yes]').waitFor({state:'attached'});
      const before=await marker.getAttribute('transform');
      await page.locator('.md-atelier canvas').focus();
      await page.keyboard.down('ArrowRight');
      await page.waitForFunction(v=>document.querySelector('.plan-you').getAttribute('transform')!==v,before);
      await page.keyboard.up('ArrowRight');
      const startPos=(await marker.getAttribute('transform')).split(' rotate')[0];
      await page.keyboard.down('KeyD');
      await page.waitForFunction(v=>document.querySelector('.plan-you').getAttribute('transform').split(' rotate')[0]!==v,startPos);
      await page.keyboard.up('KeyD');
      await button('엘리베이터 호출').click();
      assert.match(await map.locator('.md-at-plan-zone').textContent(),/^현위치 · 엘리베이터 홀/);
      await floor(3).click();assert.equal(await selector.inputValue(),'risk-juror');
      assert.equal(await map.locator('.plan-seat').count(),5);
      assert.equal(await map.locator('strong').textContent(),'3F / 의사결정실');
      if(width<500){
        const card=await map.boundingBox(),reticle=await page.locator('.md-atelier-reticle').boundingBox();
        assert.ok(card.x+card.width<reticle.x,'the expanded phone map must leave the aiming reticle clear');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      }
      await summary.click();assert.ok(!await map.locator('svg').isVisible());
      await button('회사 전체').click();assert.ok(!await map.isVisible());assert.deepEqual(errors,[]);
    }finally{await context.close();}
  });
});
