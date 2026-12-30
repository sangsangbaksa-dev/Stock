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
  rows:syms.map((symbol,i)=>({symbol,sector:['가상 업종 A','가상 업종 B','가상 업종 C'][i],route:'skip',currentBps:2500,quoteAt:now,reason:'같은 비중 유지',invalidate:'완료된 봉의 근거가 다를 때',
    sources:[{label:'가공 자료',url:'https://example.com/evidence',at:now}]})),
  comparison:{symbols:syms,initialWeights:{'005930':2800,'000660':2500,'035420':2200},initialKrw:50000000,
    feeBps:8,slippageBps:15,sellTaxBps:Object.fromEntries(syms.map(s=>[s,15])),participationBps:100,
    frames:days.map((d,i)=>({at:d+(i===days.length-1?'T00:00:00.000Z':'T06:00:00.000Z'),quotes:Object.fromEntries(syms.map(s=>[s,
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
        await page.waitForFunction(()=>!!document.getElementById('mode')?.dataset.mode);
        assert.equal(await page.locator('#xray').isHidden(),true,'no ledger, no X-ray');
        assert.equal(await page.locator('#xray-empty').isVisible(),true);
        await page.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
        await page.locator('#xray').waitFor({state:'visible'});
        assert.equal(await page.locator('#xray-empty').isHidden(),true);
        assert.equal(await page.locator('#xray-flags li').count(),7);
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
        const early={...input,comparison:{...input.comparison,frames:input.comparison.frames.map(f=>f.at.startsWith('2026-12-07')?{...f,at:'2026-12-07T00:00:00.000Z'}:f)}};
        await page.locator('#desktop-file').setInputFiles({name:'synthetic-early.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(early))});
        await page.waitForFunction(()=>document.querySelector('#circuit').dataset.state==='unknown');
        assert.match(await page.locator('#circuit-detail').textContent(),/마감 평가 기록 부족/);
        assert.match(await page.locator('#daygrid-note').textContent(),/마감 평가 미확인/);
        const gap={...input,comparison:{...input.comparison,frames:input.comparison.frames.filter(f=>!f.at.startsWith('2026-12-07'))}};
        await page.locator('#desktop-file').setInputFiles({name:'synthetic-gap.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(gap))});
        await page.waitForFunction(()=>document.querySelector('#circuit').dataset.state==='unknown');
        assert.equal(await page.locator('#circuit-state').textContent(),'기록 부족');
        assert.match(await page.locator('#circuit-detail').textContent(),/기록 부족.*미확인/);
        assert.match(await page.locator('#daygrid-note').textContent(),/직전 거래일 기록 없음/);
        await page.goto('https://stock.test/?view=portfolio');
        await page.waitForFunction(()=>!!document.getElementById('mode')?.dataset.mode);
        await page.locator('#desktop-file').setInputFiles({name:'synthetic-gap.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(gap))});
        await page.locator('#xray').waitFor({state:'visible'});
        assert.match(await page.locator('#xray-flags [data-state=unknown]').innerText(),/낙폭 차단기.*확인 불가/s);
        assert.equal(await page.locator('#xray-verdict').textContent(),'미확인 항목 있음');
        assert.equal(await page.locator('#xray-verdict').getAttribute('data-tone'),'warn');
        assert.match(await page.locator('#xray-actions').innerText(),/거래일 평가 기록 확인/);
        const sectorSymbols=['000001','000002'],sectorAt='2026-12-24T06:30:00Z';
        const sectorDrift={version:1,market:'KRX',state:'complete',checkedAt:sectorAt,
          rows:sectorSymbols.map((symbol,i)=>({symbol,route:'skip',currentBps:1500,quoteAt:sectorAt,sector:i?'반도체 제조업':'반도체',sectorCode:'261',sectorSource:'KRX KIND'})),
          comparison:{symbols:sectorSymbols,initialKrw:1000000,initialWeights:Object.fromEntries(sectorSymbols.map(s=>[s,1500])),
            feeBps:0,slippageBps:0,sellTaxBps:Object.fromEntries(sectorSymbols.map(s=>[s,0])),participationBps:100,
            frames:['2026-12-23','2026-12-24'].map((d,i)=>({at:d+'T06:00:00Z',quotes:Object.fromEntries(sectorSymbols.map(s=>[s,{open:i?14000:10000,close:i?14000:10000,openVolume:100000,halted:false,corporateAction:false}]))}))}};
        await page.clock.setFixedTime(new Date(Date.parse(sectorAt)+60000));
        await page.locator('#desktop-file').setInputFiles({name:'synthetic-sector.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(sectorDrift))});
        await page.waitForFunction(()=>document.querySelector('#xray-flags').textContent.includes('37.5%'));
        const sectorFlag=page.locator('#xray-flags li').filter({hasText:'업종 집중'});
        assert.equal(await sectorFlag.getAttribute('data-state'),'over');assert.match(await sectorFlag.innerText(),/37\.5%/);
        assert.equal(await page.locator('#xray-verdict').textContent(),'점검 필요');
        assert.match(await page.locator('#xray-actions').innerText(),/업종 비중 확인/);
        assert.doesNotMatch(await page.locator('#xray-actions').innerText(),/지금은 유지로 충분/);
        const sym='900001',day='2026-12-24',at=day+'T00:00:00Z',checkedAt=day+'T01:30:00Z';
        const trailing={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol:sym,route:'skip',currentBps:0,quoteAt:checkedAt,reason:'합성',invalidate:'기록'}],
          comparison:{symbols:[sym],initialWeights:{[sym]:2000},initialKrw:50000000,feeBps:8,slippageBps:15,sellTaxBps:{[sym]:15},participationBps:100,frames:[
            {at,decidedAt:day+'T00:31:00Z',ai:{[sym]:0},quotes:{[sym]:{open:50000,close:50000,openVolume:100000,halted:false,corporateAction:false}}},
            {at:day+'T00:30:00Z',quotes:{[sym]:{halted:false,corporateAction:false}}},
            {at:day+'T01:00:00Z',quotes:{[sym]:{open:60000,close:null,openVolume:100000,halted:false,corporateAction:false}}}
          ]}};
        await page.clock.setFixedTime(new Date(Date.parse(checkedAt)+60000));
        await page.locator('#desktop-file').setInputFiles({name:'synthetic-trailing-mark.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(trailing))});
        await page.waitForFunction(()=>document.querySelector('#xray-empty-title')?.textContent.includes('평가 시각이 달라'));
        assert.equal(await page.locator('#xray').isHidden(),true);
        assert.match(await page.locator('#xray-empty-text').innerText(),/이전 평가 이후 체결과 현금을 섞어/);
        assert.deepEqual(errors,[]);
      }catch(error){console.error('import state',width,await page.locator('#import-feedback').textContent().catch(()=>''),errors);throw error;}finally{release?.();await page.close();}
    }
  });
