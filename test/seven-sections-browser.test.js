import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('desktop and phone have seven unclipped links; detail bookmarks select the correct section',{
  skip:!driver,timeout:80_000
},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [320,390,1024,1440]){
    const page=await browser.newPage({viewport:{width,height:850},hasTouch:width<500});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='https://desk.test')return route.abort();
      let file=url.pathname.slice(1);
      if(!file)file=url.searchParams.has('view')?'index.html':'landing.html';
      if(!/^[a-z0-9-]+\.(html|js|css|md)$/.test(file))return route.fulfill({status:404,contentType:'application/json',body:'{}'});
      const mime={js:'text/javascript',css:'text/css',html:'text/html',md:'text/plain'}[file.split('.').at(-1)];
      return route.fulfill({contentType:mime,body:await readFile(new URL('../public/'+file,import.meta.url))});
    });
    const verify=async selector=>{
      await page.locator(selector).scrollIntoViewIfNeeded();
      const bounds=await page.locator(selector+' > a').evaluateAll(nodes=>nodes.map(n=>{
        const {x,y,right,height,width:w}=n.getBoundingClientRect();
        const hit=document.elementFromPoint(x+w/2,y+height/2);
        return {x,right,height,hit:n===hit||n.contains(hit)};
      }));
      assert.equal(bounds.length,7);
      assert.ok(bounds.every(b=>b.x>=0&&b.right<=width&&b.height>=44&&b.hit),JSON.stringify({width,selector,bounds}));
    };
    await page.goto('https://desk.test/');
    await verify('.product-nav');
    await page.locator('.product-nav a[href="/?view=guide"]').click();
    await page.waitForSelector('[data-desk-view="guide"]:not([hidden])');
    await verify('.desk-nav');
    const current=page.locator('.desk-nav a[aria-current]');
    const section=page.locator('[data-desk-section]:not([hidden])');
    assert.equal(await current.getAttribute('data-desk-route'),'guide');
    await section.getByText('운용 명령',{exact:true}).click();
    assert.equal(await current.getAttribute('aria-current'),'location');
    assert.equal(await section.locator('[aria-current="page"]').textContent(),'운용 명령');
    await page.locator('.desk-nav a[href="/?view=flow"]').click();
    await section.getByText('분석팀',{exact:true}).click();
    assert.equal(await current.getAttribute('data-desk-route'),'flow');
    await page.goBack();
    assert.equal(await current.getAttribute('aria-current'),'page');
    await page.goto('https://desk.test/?view=latest-decision');
    assert.equal(await current.getAttribute('data-desk-route'),'overview');
    assert.equal(await section.locator('[aria-current="page"]').textContent(),'최근 판단');
    await page.locator('.desk-nav a[href="/?view=comparison"]').click();
    assert.equal(await section.locator('a[href="/research.html"]').isVisible(),true);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
