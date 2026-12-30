import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {defaultSymbols} from '../lib/performance.js';
import {desktopState} from '../public/desktop.js';
import {parseFlowImport} from '../public/flow-observation.js';

const symbol='910001',stamp=clock=>`2026-12-07T${clock}:00.000Z`;
const bar=(clock,volume,close)=>({at:stamp(clock),quotes:{[symbol]:{open:800,close,
  openVolume:volume,halted:false,corporateAction:false}}});
const bars=()=>[bar('00:00',0,800),bar('01:00',1000,null)];
function report(checkedAt,frames=bars()) {
  return {version:1,market:'KRX',state:'complete',checkedAt,
    rows:[{symbol,route:'skip',currentBps:800,quoteAt:checkedAt}],
    comparison:{market:'KRX',symbols:[symbol],source:'synthetic cutoff evidence',initialKrw:100000,
      initialWeights:{[symbol]:800},feeBps:0,slippageBps:0,participationBps:100,sellTaxBps:{[symbol]:0},frames}};
}
const parse=input=>parseFlowImport(input,{now:Date.parse(stamp('02:00'))}).state;

test('report rejects a later fill when the last actual valuation predates the snapshot',()=>{
  for(const cutoff of [stamp('00:45'),stamp('01:00'),'2026-12-07T01:29:59.999Z']){
    assert.throws(()=>parse(report(cutoff)),/점검 이후 가격/,cutoff);
  }
  // No valuation timestamp at all must not permit prices from the unfinished bar.
  assert.throws(()=>parse(report(stamp('01:15'),[bar('01:00',1000,null)])),/점검 이후 가격/);
});

test('exact bar-end evidence is admissible, without promoting a stale cash mark to a stock valuation',()=>{
  const comparison=parse(report('2026-12-07T10:30:00+09:00')).comparison;
  assert.equal(comparison.asOf,stamp('00:30'));
  assert.equal(comparison.strategies.ai.fills.length,1);
  assert.equal(comparison.strategies.ai.fills[0].at,stamp('01:00'));
  assert.equal(comparison.strategies.ai.positions[symbol].units,10);
  assert.equal(comparison.strategies.ai.equity,null);
  assert.equal(parse(report(stamp('00:01'),[])).comparison,null);
});

test('legacy US reports keep their existing end-of-frame cutoff',()=>{
  const symbols=defaultSymbols,checkedAt=stamp('01:30');
  const prices=Object.fromEntries(symbols.map(s=>[s,100]));
  const input={version:1,market:'US',state:'complete',checkedAt,rows:symbols.map(symbol=>({symbol,route:'skip'})),
    comparison:{symbols,frames:[{at:stamp('01:00'),open:prices,close:prices}]}};
  assert.equal(desktopState(input).comparison.asOf,checkedAt);
  assert.throws(()=>desktopState({...input,checkedAt:stamp('01:29')}),/점검 이후 가격/);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('portfolio file import rejects the future fill and keeps the last accepted paper report',
  {skip:!driver,timeout:30000},async t=>{
    const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:390,height:844}});
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='https://paper.test')return route.abort();
      const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
      if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.fulfill({status:404,body:''});
      const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);
      return body?route.fulfill({contentType:({js:'text/javascript',css:'text/css',html:'text/html'})[name.split('.').at(-1)],body}):route.fulfill({status:404,body:''});
    });
    await page.clock.setFixedTime(new Date(stamp('02:00')));
    await page.goto('https://paper.test/?view=portfolio');
    const load=(name,value)=>page.locator('#desktop-file').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
    await load('accepted.json',report(stamp('00:30'),[bar('00:00',1000,820)]));
    await page.waitForFunction(()=>document.querySelector('#import-feedback').textContent.includes('불러왔습니다'));
    const oldEquity=await page.locator('#equity').textContent(),oldFills=await page.locator('#fills').innerText();
    assert.notEqual(oldEquity,'—');
    await load('stale-report-with-future-fill.json',report(stamp('00:45')));
    await page.waitForFunction(()=>document.querySelector('#import-feedback').textContent.includes('점검 시각을 확인하세요'),{},{timeout:4000});
    assert.equal(await page.locator('#equity').textContent(),oldEquity);
    assert.equal(await page.locator('#fills').innerText(),oldFills);
    await load('exact-cutoff.json',report(stamp('01:30')));
    await page.getByRole('button',{name:'전체 모의 체결 기록 내보내기'}).waitFor();
    assert.match(await page.locator('#fills').innerText(),/800/);
  });

test('result verdicts and wrapped ledger dates reject JS calendar rollover',()=>{
  const symbol='900001',when='2026-11-31T09:32:00+09:00',quote='2026-11-31T09:30:00+09:00';
  const row={symbol,route:'debate',currentBps:0,targetBps:100,quoteAt:quote,sector:'가상',reason:'synthetic hypothesis',invalidate:'synthetic invalidation',
    tradeCase:{horizonSessions:5,basis:'synthetic evidence',roundTripCostBps:30,grossEdgeBps:40},votes:['증거','위험','반론'].map(voter=>({voter,action:'buy',origins:['krx:price:'+symbol]}))};
  const raw={version:1,market:'KRX',reviewPolicy:4,state:'complete',checkedAt:when,rows:[row]},now=Date.parse('2026-12-01T00:33:00Z');
  const read=x=>parseFlowImport(x,{now});
  assert.throws(()=>read(raw),/점검 시각/);
  const valid={...raw,checkedAt:'2026-12-01T09:32:00+09:00',rows:[{...row,quoteAt:'2026-12-01T09:30:00+09:00'}]};
  assert.equal(read(valid).state.snapshot.publication.routing[0].verdict.action,'buy');
  for(const invalid of [quote,'2026-02-30T00:30:00Z','2026-12-01T00:30:00+24:00']){
    assert.throws(()=>read({...valid,rows:[{...valid.rows[0],quoteAt:invalid}]}),/최신 시세/);
  }
  assert.throws(()=>read({recordedAt:'2026-11-31T09:33:00+09:00',result:valid}),/기록 시각/);
  const leap={...valid,checkedAt:'2028-02-29T09:32:00+09:00',rows:[{...valid.rows[0],quoteAt:'2028-02-29T00:30:00Z'}]};
  assert.equal(parseFlowImport(leap,{now:Date.parse('2028-02-29T00:33:00Z')}).state.snapshot.publication.routing[0].verdict.action,'buy');
});

test('legacy portfolio separates future ledger quantities from unobserved per-symbol marks',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!=='https://paper.test')return route.abort();
   const name=url.pathname==='/'?'index.html':url.pathname.slice(1);if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.fulfill({status:404,body:''});
   const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);
   return body?route.fulfill({contentType:({js:'text/javascript',css:'text/css',html:'text/html'})[name.split('.').at(-1)],body}):route.fulfill({status:404,body:''});
 });
 const symbol='900001',checkedAt='2026-12-28T00:30:00Z',input={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,route:'skip',currentBps:800,quoteAt:checkedAt}],comparison:{market:'KRX',symbols:[symbol],initialKrw:1000000,initialWeights:{[symbol]:800},feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:[{at:'2026-12-28T00:00:00Z',quotes:{[symbol]:{open:10000,close:11000,openVolume:100000,halted:false,corporateAction:false}}}]}};
 await page.clock.install({time:new Date('2026-12-28T00:29:00Z')});await page.goto('https://paper.test/?view=portfolio');
 await page.locator('#desktop-file').setInputFiles({name:'future.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
 await page.locator('#holdings').filter({hasText:'파일 원장 수량'}).waitFor();assert.equal(await page.locator('#equity').innerText(),'—');const held=await page.locator('#holdings').innerText();assert.match(held,/8주 · 평가 보류/);assert.match(held,/파일 원장 현금/);assert.doesNotMatch(held,/88,000|8\.7%|평가 기준 12\.28/);
 assert.match(await page.locator('#heartbeat').innerText(),/현재보다 뒤의 시각/);assert.ok(await page.getByRole('button',{name:'전체 모의 체결 기록 내보내기'}).isVisible());
 await page.clock.fastForward(120000);await page.locator('#holdings').filter({hasText:'88,000'}).waitFor();assert.match(await page.locator('#equity').innerText(),/1,008,000/);assert.match(await page.locator('#holdings').innerText(),/가상 현금/);assert.doesNotMatch(await page.locator('#holdings').innerText(),/평가 보류/);assert.deepEqual(errors,[]);
});
