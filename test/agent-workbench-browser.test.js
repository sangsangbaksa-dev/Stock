// Optional browser check: the agent workbench runs its demos locally, makes no outside requests and fits a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;

test('agent workbench runs all three tools locally and fits a phone',{skip:!driver,timeout:60_000},async t=>{
  const calls=[],mime={js:'text/javascript',html:'text/html',css:'text/css'};
  const server=createServer(async(req,res)=>{
    calls.push(req.url);
    const file=req.url?.slice(1);
    if(req.method!=='GET'||!/^[a-z0-9-]+\.(js|html|css)$/.test(file))return res.writeHead(404).end();
    const bytes=await readFile(new URL('../public/'+file,import.meta.url)).catch(()=>null);
    if(!bytes)return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':mime[file.split('.').at(-1)]}).end(bytes);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const {chromium}=await import(driver);
  const browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [320,1440]){
    const context=await browser.newContext({viewport:{width,height:800}});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port+'/agent-workbench.html');
    await page.locator('#spec-demo').click();
    assert.match(await page.locator('#spec-verdict').innerText(),/비용 문턱 통과/);
    assert.equal(await page.locator('#spec-download').isDisabled(),false);
    await page.locator('#pf-demo-fail').click();
    await page.locator('#pf-output').waitFor({state:'visible'});
    assert.match(await page.locator('#pf-overall').innerText(),/보류/);
    assert.match(await page.locator('#pf-checks').innerText(),/orderQty/);
    await page.locator('#pf-demo-pass').click();
    assert.match(await page.locator('#pf-overall').innerText(),/출고 가능/);
    await page.locator('#mem-demo').click();
    await page.locator('#mem-output').waitFor({state:'visible'});
    assert.match(await page.locator('#mem-strike').innerText(),/안전 모드/);
    assert.equal(await page.locator('#mem-strike .pips i.on').count(),3);
    assert.ok(await page.locator('#mem-table tbody tr').count()>=5);
    assert.equal(await page.locator('#stack-list li').count(),22);
    if(process.env.MARKET_DESK_WORKBENCH_SCREENSHOT_DIR)await page.screenshot({path:process.env.MARKET_DESK_WORKBENCH_SCREENSHOT_DIR+'/agent-workbench-'+width+'.png',fullPage:true});
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
    assert.ok(overflow<=1,`horizontal overflow ${overflow}px at ${width}`);
    assert.deepEqual(errors,[]);
    await context.close();
  }
  assert.ok(calls.every(url=>/^\/[a-z0-9-]+\.(js|html|css)$/.test(url)),calls.join(','));
});
