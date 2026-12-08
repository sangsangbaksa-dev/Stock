import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('the headquarters prioritizes the viewport and keeps activity distinct from staged movement',{skip:!driver,timeout:45000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
  t.after(()=>browser.close());
  for(const [width,height,mobile] of [[1366,860,false],[390,844,true],[320,720,true]]) await t.test(width+'px',async()=>{
    const page=await browser.newPage({viewport:{width,height},hasTouch:mobile,reducedMotion:'reduce'});
    try{
      await page.route('**/*',async route=>{
        const u=new URL(route.request().url()),f=u.pathname.slice(1);
        if(u.origin!=='https://office.test'||!/^[-\w]+\.(html|js|css|json)$/.test(f))return route.abort();
        const contentType={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json'}[f.split('.').at(-1)];
        const body=await readFile(new URL('../public/'+f,import.meta.url)).catch(()=>null);
        return body?route.fulfill({contentType,body}):route.fulfill({status:404,body:''});
      });
      await page.goto('https://office.test/office.html?renderer=canvas');
      const floor=page.getByRole('region',{name:'사옥 둘러보기'});
      const directory=page.getByRole('complementary',{name:'좌석과 역할'});
      assert.equal(await floor.locator('.office-sheet-id').textContent(),'1–3층');
      assert.match(await floor.locator('.office-floor-note').textContent(),/이동은 연출/);
      const stage=floor.locator('.md-atelier-stage');
      await stage.waitFor();
      const [a,b]=await Promise.all([stage.boundingBox(),directory.boundingBox()]);
      if(mobile)assert.ok(b.y>a.y+a.height,'the directory must not crowd the scene on phones');
      else assert.ok(a.width>b.width*2.3&&b.x>=a.x+a.width,'the viewport is the primary desktop panel');
      assert.ok(a.y<height*.48,'the office must appear on the first screen');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.locator('.office-building-directory summary').click();
      const terminal=page.locator('#office-view-terminal');
      await terminal.focus();
      await page.keyboard.press('Enter');
      assert.ok(await page.locator('#office-terminal').isVisible());
      assert.ok(await page.locator('#office-facility-close').evaluate(n=>n===document.activeElement));
      assert.equal(await stage.isVisible(),false);
    }finally{await page.close();}
  });
});
