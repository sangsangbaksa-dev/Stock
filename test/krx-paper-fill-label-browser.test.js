import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('the actual investment page labels input and cost-equivalent prices and exports the distinction',
  {skip:!driver,timeout:30000},async t=>{
    const {chromium}=await import(driver);
    const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
    t.after(()=>browser.close());
    const now='2026-12-04T00:30:30.000Z',open='2026-12-04T00:00:00.000Z',symbol='005930';
    const input={
      version:1,market:'KRX',state:'complete',checkedAt:now,
      rows:[{symbol,route:'skip',currentBps:800,quoteAt:now,reason:'같은 비중 유지',invalidate:'완료된 봉의 근거가 다를 때',
        sources:[{label:'가공 자료',url:'https://example.com/evidence',at:now}]}],
      comparison:{symbols:[symbol],initialWeights:{[symbol]:800},initialKrw:50000000,
        feeBps:8,slippageBps:15,sellTaxBps:{[symbol]:15},participationBps:100,
        frames:[{at:open,quotes:{[symbol]:{open:13000,close:13000,openVolume:100000,halted:false,corporateAction:false}}}]},
    };
    for(const width of [390,1280]){
      const page=await browser.newPage({viewport:{width,height:800}});
      try{
        await page.route('**/*',async route=>{
          const url=new URL(route.request().url());
          if(url.origin!=='https://stock.test')return route.abort();
          const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
          if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.fulfill({status:404,body:'unavailable'});
          const mime={html:'text/html',css:'text/css',js:'text/javascript'};
          const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);
          return body?route.fulfill({contentType:mime[name.split('.').at(-1)],body}):route.fulfill({status:404,body:'missing'});
        });
        await page.clock.setFixedTime(new Date('2026-12-04T00:31:00.000Z'));
        await page.goto('https://stock.test/?view=portfolio');
        await page.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
        const exportButton=page.getByRole('button',{name:'전체 모의 체결 기록 내보내기'});
        await exportButton.waitFor({state:'visible'});
        // Direct example cannot masquerade as a user's paper ledger, including if one was already loaded.
        await page.locator('#desktop-file').setInputFiles({name:'demo.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...input,demo:true}))});
        await page.locator('#import-feedback').filter({hasText:'예시 파일은 기존 투자 기록 화면에 불러오지 않습니다'}).waitFor({state:'attached'});
        assert.equal(await exportButton.isVisible(),true);
        assert.equal(await page.locator('#valuation-label').textContent(),'최근 모의 평가액');
        assert.match(await page.locator('#valuation-asof').textContent(),/09:30:00.*KST/);
        const fills=await page.locator('#fills').innerText();
        assert.match(fills,/입력 시가.*13,000.*비용환산 단가.*13,020/s);
        assert.match(fills,/실제 체결가나 주문 가능 가격이 아닙니다/);
        const [download]=await Promise.all([page.waitForEvent('download'),exportButton.click()]);
        const exported=JSON.parse(await readFile(await download.path(),'utf8'));
        assert.deepEqual(exported.fillPriceBasis,{price:'slippage-adjusted-cost-equivalent',referencePrice:'input-opening-print',actualExecution:false});
        assert.equal(exported.fills[0].price,13020);assert.equal(exported.demo,false);
      }finally{await page.close();}
    }
  });
