import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const fixture={version:1,kind:'market-desk-office-replay',recordedAt:'2026-12-07T01:01:00.000Z',events:[
  {role:'session',run:'run-1',kind:'start',at:'2026-12-07T01:00:00.000Z'},
  {role:'krx-urgent-risk',run:'run-1',kind:'work',at:'2026-12-07T01:01:00.000Z'},
]};
test('the real entry point keeps the research visual and evidence separate from trading',{skip:!driver,timeout:60000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  for(const width of [1280,320])await t.test(width+'px',async()=>{
    const page=await browser.newPage({viewport:{width,height:800},hasTouch:width===320,reducedMotion:'reduce'});
    try{
      const wanted=[],unwanted=[],errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',async route=>{
        const req=route.request(),u=new URL(req.url()),f=u.pathname.slice(1);
        if(u.origin!=='https://office.test'||req.method()!=='GET'||(!/^[-\w]+\.(html|js|css|json)$/.test(f)&&!['assets/icons/clawd.webp','favicon.svg'].includes(f))){
          unwanted.push(req.method()+' '+u.pathname);return route.abort();
        }
        wanted.push(f);const type={html:'text/html',webp:'image/webp',svg:'image/svg+xml',js:'text/javascript',css:'text/css',json:'application/json'}[f.split('.').at(-1)];
        const body=await readFile(new URL('../public/'+f,import.meta.url)).catch(()=>null);
        return body?route.fulfill({contentType:type,body}):route.fulfill({status:404,body:''});
      });
      await page.goto('https://office.test/office.html?view=stack');
      const region=page.locator('#office-stack');
      await region.getByRole('button',{name:'3D 궤도',exact:true}).first().waitFor();
      assert.equal(await page.locator('#office-facility-room').textContent(),'2F / 리서치 관제');
      assert.equal(wanted.includes('office-blender-model.json'),false,'research-only visit does not mount the architectural model');
      assert.equal(wanted.includes('office-orbit.js'),false,'2D research opens without a 3D scene');
      assert.match(await region.innerText(),/TradingAgents/);
      assert.match(await region.innerText(),/ib_async/);
      await page.locator('#office-file').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture))});
      await region.locator('.ors-events').getByText(/긴급 독립 위험.*작업 신호/).waitFor();
      assert.equal(await region.locator('.ors-card').count(),20);
      await region.getByRole('button',{name:'3D 궤도',exact:true}).first().click();
      await region.locator('canvas').waitFor();
      const [canvas,log]=await Promise.all([region.locator('canvas').boundingBox(),region.locator('.ors-events').boundingBox()]);
      if(width>=851)assert.ok(canvas.x>=log.x+log.width,'3D engine sits to the right of the 2D log');
      assert.ok(canvas.width>200&&canvas.height>190,'orb remains usable rather than collapsing into a thumbnail');
      assert.ok(wanted.includes('office-orbit.js'));
      assert.match(await region.innerText(),/TradingAgents/);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.locator('#office-facility-close').click();
      await page.locator('.office-building-directory summary').click();
      await page.locator('#office-view-plan').click();
      await page.locator('#office-plan svg').waitFor();
      assert.equal(await region.isVisible(),false);
      assert.deepEqual(unwanted,[]);assert.deepEqual(errors,[]);
    }finally{await page.close();}
  });
});
