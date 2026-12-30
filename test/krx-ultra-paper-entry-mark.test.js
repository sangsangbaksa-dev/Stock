import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runComparison} from '../public/comparison.js';
import {paperPerformancePresentation,performanceAttribution} from '../public/performance-attribution.js';
import {replayKrxBasket} from '../lib/krx-paper-replay.js';

const symbol='910001',stamp=clock=>'2026-12-07T'+clock+':00.000Z';
const frame=(time,volume,close)=>({at:stamp(time),quotes:{[symbol]:{open:800,close,
  openVolume:volume,halted:false,corporateAction:false}}});
const fixture=(frames,cash=false)=>({market:'KRX',symbols:[symbol],source:'synthetic opening/mark evidence',initialKrw:100000,
  initialWeights:cash?{}:{[symbol]:800},feeBps:0,slippageBps:0,participationBps:100,sellTaxBps:{[symbol]:0},frames});
function both(input){
  const web=runComparison(input,input.symbols,true),cli=replayKrxBasket({...input,
    snapshots:[{observedAt:'2026-12-06T23:59:00.000Z',universeAsOf:'2026-12-06T23:58:00.000Z',
      holdings:Object.keys(input.initialWeights).map(s=>({symbol:s,sector:'가상 업종',paperBps:800}))}],
    frames:input.frames.map(row=>({...row,quotes:Object.keys(input.initialWeights).length?row.quotes:{},
      closeAt:new Date(Date.parse(row.at)+1800000).toISOString()}))});
  return {web,cli};
}
test('earlier cash observation is not a verified closing mark for subsequently filled or partially filled initial shares',()=>{
  for(const [entry,volume,n] of [['filled',1000,10],['partial',100,1]]){
    for(const buyClock of ['00:30','01:00']){
      const input=fixture([frame('00:00',0,800),frame(buyClock,volume,null)]);
      const {web,cli}=both(input);
      assert.equal(web.initialStatus,entry);
      assert.equal(web.asOf,stamp('00:30'),'preserve the time of the actual previous cash observation');
      for(const b of [web.strategies.ai,web.strategies.equal]){
        assert.equal(b.fills.length,1);
        assert.equal(b.positions[symbol].units,n);
        assert.equal(b.positions[symbol].mark,null);
        assert.equal(b.cash,input.initialKrw-800*n);
        assert.equal(b.reconciled,true);
        assert.equal(b.equity,null,'no mark of the newly held stock');
        assert.equal(b.netReturn,cli.strategy.returnPct);
        assert.equal(b.drawdown,cli.strategy.maxDrawdownPct);
        assert.equal(b.intrabarDrawdown,null);
        const view=paperPerformancePresentation(web,b,{now:Date.parse(stamp('02:00'))});
        assert.equal(view.canShowValuation,false);
        assert.equal(view.openingUnverified,false,'the initial trade itself is verified');
        assert.equal(view.valuationGap,true);
      }
      assert.equal(performanceAttribution(web,web.strategies.ai).baselinePnl,null);
      const marked=both({...input,frames:[...input.frames,frame('01:30',1000,800)]});
      assert.equal(marked.web.strategies.ai.netReturn,0);
      assert.equal(marked.web.strategies.ai.drawdown,0);
      assert.equal(marked.cli.strategy.returnPct,0);
      assert.equal(marked.web.asOf,stamp('02:00'));
    }
  }
  const cash=both(fixture([frame('00:00',0,800),frame('00:30',5000,null)],true));
  assert.equal(cash.web.initialStatus,'cash');
  assert.equal(cash.web.strategies.ai.netReturn,0);
  assert.equal(cash.web.strategies.ai.drawdown,0);
  assert.equal(cash.cli.strategy.returnPct,0);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('the investment dashboard shows the actual initial fill without attributing a historical cash-only zero',
  {skip:!driver,timeout:30000},async t=>{
    const {chromium}=await import(driver);
    const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:390,height:844}});
    let release,requested;const gate=new Promise(r=>release=r),waiting=new Promise(r=>requested=r);
    t.after(()=>release());
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin!=='https://paper.test')return route.abort();
      const name=u.pathname==='/'?'index.html':u.pathname.slice(1);
      if(name==='app.js'){requested();await gate;}
      if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.fulfill({status:404,body:''});
      const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);
      return body?route.fulfill({contentType:({js:'text/javascript',css:'text/css',html:'text/html'})[name.split('.').at(-1)],body}):route.fulfill({status:404,body:''});
    });
    await page.clock.setFixedTime(new Date(stamp('02:01')));
    await page.goto('https://paper.test/?view=portfolio');
    const comparison=fixture([frame('00:00',0,800),frame('00:30',1000,null)]);
    const data={version:1,market:'KRX',state:'complete',checkedAt:stamp('02:00'),
      rows:[{symbol,route:'skip',currentBps:800,quoteAt:stamp('02:00')}],comparison};
    const load=()=>page.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    await waiting;await load(); // selected while runtime module is deliberately blocked
    assert.equal(await page.locator('#desktop-file').evaluate(x=>x.files.length),1);release();
    await page.getByRole('button',{name:'전체 모의 체결 기록 내보내기'}).waitFor({state:'visible'});
    assert.match(await page.locator('#fills').innerText(),/800/);
    for(const id of ['equity','pnl','return','drawdown','baseline-pnl','ai-delta-amount'])
      assert.equal(await page.locator('#'+id).textContent(),'—',id);
    assert.equal(await page.locator('#valuation-asof').isHidden(),true);
    comparison.frames.push(frame('01:00',1000,800));
    await load();
    await page.waitForFunction(()=>document.querySelector('#valuation-asof').textContent.includes('10:30:00'));
    assert.notEqual(await page.locator('#equity').textContent(),'—');
    assert.match(await page.locator('#return').textContent(),/^\+?0(?:\.0+)?%$/);
  });

test('intrabar comparison shows known opening costs even if every half-hour close rose',
  {skip:!driver,timeout:30000},async t=>{
    const {chromium}=await import(driver);
    const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:390,height:844}});
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin!=='https://paper.test')return route.abort();
      const name=u.pathname==='/'?'index.html':u.pathname.slice(1);
      if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.fulfill({status:404,body:''});
      const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);
      return body?route.fulfill({contentType:({js:'text/javascript',css:'text/css',html:'text/html'})[name.split('.').at(-1)],body}):route.fulfill({status:404,body:''});
    });
    const compare={market:'KRX',symbols:[symbol],source:'synthetic',initialKrw:1000000,
      initialWeights:{[symbol]:2000},feeBps:2,slippageBps:10,participationBps:100,sellTaxBps:{[symbol]:20},
      frames:[{at:stamp('00:00'),quotes:{[symbol]:{open:10000,close:11000,openVolume:100000,halted:false,corporateAction:false}}}],
      intrabar:{source:'synthetic',intervalMinutes:15,samples:[{at:stamp('00:15'),close:{[symbol]:11000}}]}};
    await page.clock.setFixedTime(new Date(stamp('00:31')));
    await page.goto('https://paper.test/?view=comparison');
    const data={version:1,market:'KRX',state:'complete',checkedAt:stamp('00:30'),rows:[{symbol,route:'skip',currentBps:2000,quoteAt:stamp('00:30')}],comparison:compare};
    await page.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    await page.waitForFunction(()=>document.querySelector('#comparison-results').textContent.includes('체결 직후 시가 평가 1회'));
    const report=await page.locator('#comparison-results .comparison-card').first().innerText();
    assert.match(report,/최대 낙폭 \(30분봉 종가\) 0\.00%/);
    assert.match(report,/장중 낙폭 \(공통 관측\) 0\.02%/);
    assert.match(report,/체결 직후 시가 평가 1회/);
  });
