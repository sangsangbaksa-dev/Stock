import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readSiteFile} from '../public/site-data.js';
import {riskBoard} from '../public/site-risk.js';
const symbol='005930',other='000660',now=Date.parse('2026-12-04T01:32:00.000Z');
const at=t=>'2026-12-04T'+t+':00.000Z';
const q=(open,close)=>({open,close,openVolume:100000,halted:false,corporateAction:false});
function input(pair=false){
 const symbols=pair?[symbol,other]:[symbol];
 return {version:1,market:'KRX',state:'complete',checkedAt:at('01:30'),
  rows:symbols.map(s=>({symbol:s,name:s===symbol?'삼성전자':'SK하이닉스',sector:'전기·전자',route:'skip',currentBps:s===symbol?0:800,quoteAt:at('01:30'),reason:'유지',invalidate:'변경'})),
  comparison:{symbols,initialWeights:Object.fromEntries(symbols.map(s=>[s,800])),initialKrw:50_000_000,
   feeBps:0,slippageBps:0,sellTaxBps:Object.fromEntries(symbols.map(s=>[s,0])),participationBps:100,
   frames:[{at:at('00:00'),quotes:{[symbol]:q(10000,10000),...(pair?{[other]:q(10000,10000)}:{})},
      decidedAt:at('00:31'),ai:{[symbol]:0,...(pair?{[other]:800}:{})}},
     {at:at('01:00'),quotes:{[symbol]:q(20000,undefined),...(pair?{[other]:q(10000,undefined)}:{})}}]}};
}
test('historical common valuation is never decomposed using later cash or used for current cash/holding ratios',()=>{
 const view=readSiteFile(input(),{now});
 assert.equal(view.equity,50_000_000);
 assert.equal(view.cash,54_000_000);
 assert.equal(view.valuationGap,true);assert.equal(view.valuationCash,46_000_000);
 assert.equal(view.unrealized,null);assert.equal(riskBoard(view).limits.find(l=>l.key==='cash').state,'unknown');
 const pair=readSiteFile(input(true),{now});
 assert.equal(pair.valuationGap,true);assert.ok(pair.holdings.length);assert.ok(pair.holdings.every(h=>h.weight===null));
 assert.deepEqual(riskBoard(pair).limits.filter(l=>['symbol','sector','cash'].includes(l.key)).map(l=>l.state),['unknown','unknown','unknown']);
 const profitable=input();profitable.comparison.feeBps=10;profitable.comparison.frames[0].quotes[symbol].close=11000;
 const costView=readSiteFile(profitable,{now});assert.ok(costView.preCostPnl>0&&costView.costs.total>0);
 assert.equal(riskBoard(costView).cost.shareOfGain,null,'later costs cannot be divided by earlier gains');
});
const actionNow=Date.parse('2026-12-10T01:00:00.000Z');
function actionInput(flag){
 const raw=input();raw.checkedAt='2026-12-10T01:00:00.000Z';raw.rows[0].quoteAt=raw.checkedAt;raw.rows[0].currentBps=3000;
 Object.assign(raw.comparison,{initialKrw:1_000_000,initialWeights:{[symbol]:3000},frames:[
  {at:'2026-12-09T06:00:00.000Z',quotes:{[symbol]:q(10000,10000)}},
  {at:'2026-12-10T00:00:00.000Z',quotes:{[symbol]:{...q(5000,5000),corporateAction:flag}}},
  {at:'2026-12-10T00:30:00.000Z',quotes:{[symbol]:q(5000,5000)}}
 ]});return raw;
}
test('unknown held corporate-action basis cannot resume later valuation or connect unadjusted prices',()=>{
 for(const flag of [undefined,null,true]){
   const raw=actionInput(flag),view=readSiteFile(raw,{now:actionNow});
   assert.equal(view.equity,1_000_000);assert.equal(view.valuationGap,true);
   assert.equal(view.actionBasisGap,flag!==true);assert.equal(view.actionBasisHalted,flag===true);
   assert.equal(view.unrealized,null);assert.equal(view.holdings[0].weight,null);
   assert.deepEqual(view.holdings[0].series.map(p=>p.v),[10000]);
   assert.deepEqual(riskBoard(view).limits.filter(x=>['cash','symbol','sector'].includes(x.key)).map(x=>x.state),['unknown','unknown','unknown']);
 }
 for(const mode of ['omit','null']){
   const raw=actionInput(false);if(mode==='omit')delete raw.comparison.frames[1].quotes[symbol];else raw.comparison.frames[1].quotes[symbol]=null;
   const view=readSiteFile(raw,{now:actionNow});assert.equal(view.equity,1000000);assert.equal(view.actionBasisGap,true);assert.equal(view.valuationGap,true);assert.equal(view.unrealized,null);assert.deepEqual(view.holdings[0].series.map(p=>p.v),[10000]);assert.deepEqual(riskBoard(view).limits.filter(x=>['cash','symbol','sector'].includes(x.key)).map(x=>x.state),['unknown','unknown','unknown']);
 }
 const normal=actionInput(false);normal.comparison.frames[1].quotes[symbol].close=null;
 const reopened=readSiteFile(normal,{now:actionNow});assert.equal(reopened.equity,850000);assert.equal(reopened.valuationGap,false);assert.equal(reopened.actionBasisGap,false);
 assert.deepEqual(reopened.holdings[0].series.map(p=>p.v),[10000,5000]);
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('dashboard keeps old common mark and later cash separate on actual mobile page',{skip:!driver,timeout:60_000},async t=>{
 const {chromium}=await import(driver);const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
 const page=await context.newPage();const errors=[];let market=false;page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',route=>route.abort());await context.route('https://desk.test/**',async route=>{
  let f=new URL(route.request().url()).pathname;if(f==='/')f='/home.html';
  if(f==='/api/market'){const code=new URL(route.request().url()).searchParams.get('codes');return route.fulfill({status:200,json:market&&code?{state:'ok',session:'open',fetchedAt:'2026-12-10T01:00:00Z',quotes:{[code]:{price:5000,change:0,rate:0,prevClose:5000}}}:{state:'off',reason:'keys'}});}
  if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return route.abort();
  const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[f.split('.').at(-1)],body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);
  return body?route.fulfill({body,contentType:type}):route.fulfill({status:404,body:'missing'});
 });
 await page.clock.setFixedTime(new Date(now));await page.goto('https://desk.test/');await page.waitForSelector('#h-rows');
 await page.locator('#site-file').setInputFiles({name:'result.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input()))});
 await page.waitForFunction(()=>document.getElementById('site-chip').dataset.source==='file');
 assert.match(await page.locator('#k-equity-sub').textContent(),/평가 당시.*4,000,000원.*46,000,000원/);
 assert.doesNotMatch(await page.locator('#k-equity-sub').textContent(),/−4,000,000원/);
 assert.match(await page.locator('#k-cash').textContent(),/54,000,000원/);
 assert.match(await page.locator('#k-cash-sub').textContent(),/평가.*보류/);
 assert.equal(await page.locator('#h-cash-weight').textContent(),'—');
 assert.match(await page.locator('#k-split-sub').textContent(),/합산 보류/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.goto('https://desk.test/detail.html?code=005930');await page.waitForSelector('#d-recon li');
 assert.match(await page.locator('#d-recon').textContent(),/합산 보류.*마지막 공통 평가 수익/);
 await page.goto('https://desk.test/home.html');await page.waitForSelector('#h-rows');await page.clock.setFixedTime(new Date(actionNow));
 await page.locator('#site-file').setInputFiles({name:'unknown-action.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(actionInput(null)))});
 await page.getByText(/기업행사 여부가 누락되어 가격 기준의 연속성을 확인하지 못했습니다/).waitFor();
 assert.equal(await page.locator('#k-equity').textContent(),'1,000,000원');assert.doesNotMatch(await page.locator('#h-day').textContent(),/150,000원/);
 assert.doesNotMatch(await page.locator('body').innerText(),/한도 4개를 모두 지키고 있어요/);
 market=true;
 for(const [flag,message] of [[true,/기업행사가 확인되어/],[null,/기업행사 여부가 누락되어/],['omit',/기업행사 여부가 누락되어/],['null-row',/기업행사 여부가 누락되어/]]){
   await page.goto('https://desk.test/home.html');await page.waitForSelector('#h-rows');
   const raw=actionInput(flag);if(flag==='omit')delete raw.comparison.frames[1].quotes[symbol];if(flag==='null-row')raw.comparison.frames[1].quotes[symbol]=null;
   await page.locator('#site-file').setInputFiles({name:'action-basis.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
   await page.locator('#site-note').filter({hasText:message}).waitFor();
   await page.goto('https://desk.test/detail.html?code=005930');await page.locator('#d-market-price').filter({hasText:'5,000원'}).waitFor();
   assert.match(await page.locator('#d-quote').innerText(),/기록 속 가격과 차이.*비교 보류/s);
   assert.doesNotMatch(await page.locator('#d-quote').innerText(),/기록보다 −50/);
 }
 const control=actionInput(false);control.comparison.frames[1].quotes[symbol].close=10000;control.comparison.frames[2].quotes[symbol].close=10000;
 await page.goto('https://desk.test/home.html');await page.waitForSelector('#h-rows');
 await page.locator('#site-file').setInputFiles({name:'normal-basis.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(control))});
 await page.waitForFunction(()=>!document.querySelector('#site-note').textContent.includes('기업행사'));
 await page.goto('https://desk.test/detail.html?code=005930');await page.locator('#d-market-price').filter({hasText:'5,000원'}).waitFor();
 assert.match(await page.locator('#d-quote').innerText(),/기록보다 −50/);
 assert.deepEqual(errors,[]);await context.close();
});
