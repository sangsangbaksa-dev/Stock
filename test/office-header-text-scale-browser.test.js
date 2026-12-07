import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('office header keeps every destination reachable with enlarged mobile text',{skip:!driver},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:640}});
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!=='https://office.test'||!/^\/office(?:-[\w-]+)?\.(html|css)$/.test(url.pathname))return route.abort();
    return route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':'text/html',body:await readFile(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://office.test/office.html');
  for(const fontSize of [16,24,32]){
    await page.evaluate(size=>{document.documentElement.style.fontSize=size+'px'},fontSize);
    const links=await page.locator('.office-top a').evaluateAll(items=>items.map(el=>{
      const r=el.getBoundingClientRect();
      return {label:el.textContent.trim(),left:r.left,right:r.right,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    }));
    assert.equal(links.length,4);
    for(const link of links)assert.ok(link.left>=0&&link.right<=320&&link.hit,fontSize+'px: '+JSON.stringify(link));
    await page.locator('.office-wordmark').focus();
    for(const link of links.slice(1)){
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),link.label);
      assert.equal(await page.evaluate(()=>scrollX),0,'keyboard navigation must not pan the page sideways');
    }
  }
});
