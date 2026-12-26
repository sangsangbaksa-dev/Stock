// Optional browser check: the edge lab runs the synthetic demo locally, makes no outside requests and fits a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {flowMissingOutcomesFixture} from './fixtures/flow-missing-outcomes.js';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;

test('edge lab renders the kill report from synthetic data without leaving the page',{skip:!driver,timeout:60_000},async t=>{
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
    await page.goto('http://127.0.0.1:'+server.address().port+'/edge-lab.html');
    await page.locator('#lab-demo').click();
    await page.locator('#lab-output').waitFor({state:'visible',timeout:30_000});
    assert.match(await page.locator('#lab-summary').innerText(),/변형 27개 중 \d+개/);
    assert.match(await page.locator('#lab-source').innerText(),/가상 자료/);
    assert.equal(await page.locator('#lab-funnel .funnel-row').count(),7);
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
    assert.ok(overflow<=1,`horizontal overflow ${overflow}px at ${width}`);
    if(width===320){
      const {edgeLabDemoInput}=await import('../public/krx-edge-lab-demo.js');
      const demo=edgeLabDemoInput();
      await page.locator('#lab-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(demo))});
      await page.locator('#lab-output').waitFor({state:'visible',timeout:30_000});
      assert.match(await page.locator('#lab-source').innerText(),/가상 자료입니다.*실제 시장 성과/);
      assert.match(await page.locator('#lab-summary').innerText(),/개 입력 행/);
      for(const id of ['lab-json','lab-report']){
        const pending=page.waitForEvent('download');await page.locator('#'+id).click();const download=await pending;
        const value=await readFile(await download.path(),'utf8');
        if(id==='lab-json')assert.equal(JSON.parse(value).inputKind,'synthetic');
        else assert.match(value,/가상 자료입니다.*실제 시장 성과/);
      }
      const {isKrxSession}=await import('../public/krx-sessions.js');
      const dates=[];for(let t=Date.parse('2026-10-12T00:00:00Z');dates.length<30;t+=86400000){const day=new Date(t).toISOString().slice(0,10);if(isKrxSession(day))dates.push(day);}
      const missing={inputKind:'historical-unverified',source:'synthetic validation',costBps:20,holdoutStart:dates[22],sessions:dates.filter((_,i)=>i!==10).map(date=>({date,marketClose:1000,symbols:{}}))};
      await page.locator('#lab-file').setInputFiles({name:'gap.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(missing))});
      await page.waitForFunction(()=>document.querySelector('#lab-status').textContent.includes('거래일 자료가 누락'));
      assert.equal(await page.locator('#lab-output').isHidden(),true);
      const {missing:cohort}=flowMissingOutcomesFixture();
      await page.locator('#lab-file').setInputFiles({name:'missing-outcomes.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(cohort))});
      await page.waitForFunction(()=>document.querySelector('#lab-killed').textContent.includes('결과 누락 9건'));
      assert.match(await page.locator('#lab-summary').innerText(),/변형 1개 중 0개/);
      const pending=page.waitForEvent('download');await page.locator('#lab-json').click();const file=await pending;
      const json=JSON.parse(await readFile(await file.path(),'utf8'));assert.equal(json.results[0].coverage.holdout.missing,9);assert.equal(json.results[0].coverage.holdout.scored,3);


    }
    assert.deepEqual(errors,[]);
    await context.close();
  }
  assert.ok(calls.every(url=>/^\/[a-z0-9-]+\.(js|html|css)$/.test(url)),calls.join(','));
});
