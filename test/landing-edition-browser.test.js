import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('new Market Desk cover keeps seven destinations and opens the real 3D wall at phone and desktop widths',{skip:!driver,timeout:30000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [320,390,1440]){
    const page=await browser.newPage({viewport:{width,height:850},reducedMotion:'reduce'});
    const types={js:'text/javascript',css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml'};
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async r=>{
      const url=new URL(r.request().url());
      if(url.origin!=='https://desk.test'||r.request().method()!=='GET')return r.abort();
      const file=url.pathname==='/'?'landing.html':url.pathname==='/office.html'?'command-center.html':url.pathname.slice(1);
      if(!/^[a-z0-9./-]+$/.test(file)||file.includes('..'))return r.abort();
      try{return r.fulfill({contentType:types[file.split('.').at(-1)],body:await readFile(new URL('../public/'+file,import.meta.url))});}
      catch{return r.fulfill({status:404,body:''});}
    });
    await page.goto('https://desk.test');
    const hero=page.locator('.hero');
    assert.match(await hero.getByRole('heading').textContent(),/판단은 기록하고,성과는 비교합니다/);
    assert.equal(await page.locator('.product-nav a').count(),7);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
    await hero.getByRole('link',{name:'3D 관제실 보기'}).click();
    await page.waitForURL('**/office.html');
    await page.locator('#office-command-wall h1').waitFor();
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
