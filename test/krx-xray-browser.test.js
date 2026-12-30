import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const syms=['005930','000660','035420'];
const days=['2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-07','2026-12-08'];
const path={'005930':[70000,71500,73000,72000,71000,70200],'000660':[200000,198000,194000,190000,186000,183000],
  '035420':[180000,183000,187000,190000,189000,187500]};
const now=days.at(-1)+'T00:30:30.000Z';
const input={version:1,market:'KRX',state:'complete',checkedAt:now,
  rows:syms.map(symbol=>({symbol,route:'skip',currentBps:2500,quoteAt:now,reason:'같은 비중 유지',invalidate:'완료된 봉의 근거가 다를 때',
    sources:[{label:'가공 자료',url:'https://example.com/evidence',at:now}]})),
  comparison:{symbols:syms,initialWeights:{'005930':2800,'000660':2500,'035420':2200},initialKrw:50000000,
    feeBps:8,slippageBps:15,sellTaxBps:Object.fromEntries(syms.map(s=>[s,15])),participationBps:100,
    frames:days.map((d,i)=>({at:d+'T00:00:00.000Z',quotes:Object.fromEntries(syms.map(s=>[s,
      {open:path[s][Math.max(0,i-1)],close:path[s][i],openVolume:1000000,halted:false,corporateAction:false}]))}))}};

test('portfolio X-ray and the drawdown circuit read the imported paper ledger on desktop and phone',
  {skip:!driver,timeout:40000},async t=>{
    const {chromium}=await import(driver);
    const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
    t.after(()=>browser.close());
    for(const width of [390,1280]){
      const page=await browser.newPage({viewport:{width,height:900}});
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      let waitForSelection=null,release;
      try{
        await page.route('**/*',async route=>{
          const url=new URL(route.request().url());
          if(url.origin!=='https://stock.test')return route.abort();
          const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
          if(name==='app.js'&&waitForSelection)await waitForSelection;
          if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.fulfill({status:404,body:'unavailable'});
          const mime={html:'text/html',css:'text/css',js:'text/javascript'};
          const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);
          return body?route.fulfill({contentType:mime[name.split('.').at(-1)],body}):route.fulfill({status:404,body:'missing'});
        });
        await page.clock.setFixedTime(new Date(Date.parse(now)+60000));
        await page.goto('https://stock.test/?view=portfolio');
        assert.equal(await page.locator('#xray').isHidden(),true,'no ledger, no X-ray');
        assert.equal(await page.locator('#xray-empty').isVisible(),true);
        await page.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
        await page.locator('#xray').waitFor({state:'visible'});
        assert.equal(await page.locator('#xray-empty').isHidden(),true);
        assert.equal(await page.locator('#xray-flags li').count(),6);
        const bars=await page.locator('#xray-bars').innerText();
        assert.match(bars,/000660[\s\S]*−1,082,535원 · −8\.7%/);
        assert.match(await page.locator('#xray-cost').innerText(),/누적 거래비용\s*86,020원/);
        assert.match(await page.locator('#xray-actions').innerText(),/확대는 다음 거래일 이후로[\s\S]*000660 손실 −8\.7%/);
        assert.equal(await page.locator('#xray-verdict').textContent(),'주의 신호 있음');
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
        assert.ok(overflow<=1,'X-ray must not widen the page at '+width+'px');
        // The file picker is present before navigation's lazy app import has finished.
        // Delay that import so the early selection cannot pass by winning a timing race.
        waitForSelection=new Promise(resolve=>{release=resolve;});
        await page.goto('https://stock.test/?view=overview',{waitUntil:'domcontentloaded'});
        await page.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
        assert.equal(await page.locator('#desktop-file').evaluate(n=>n.files.length),1);
        release();
        await page.locator('#mode[data-mode]').waitFor({state:'attached'});
        await page.waitForFunction(()=>document.getElementById('desktop-file').files.length===0,null,{timeout:4000});
        await page.locator('#circuit').waitFor({state:'visible'});
        assert.equal(await page.locator('#circuit').getAttribute('data-state'),'cooldown');
        assert.equal(await page.locator('#circuit-state').textContent(),'쉬어 가기');
        assert.deepEqual(errors,[]);
      }finally{release?.();await page.close();}
    }
  });
