import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildDesktopCheck} from '../lib/desktop-check.js';
import {sessionTiming,verifyStockHistory} from '../lib/krx-feed.js';
import {claimKrxBudget,claimedKrxSignals} from '../lib/krx-budget-store.js';
import {krxCoverage} from '../lib/krx-coverage.js';
import {krxBudgetId,budgetPlan} from '../public/krx-budget.js';
import {krxReviewPolicy} from '../public/trade-case.js';

const start=Date.parse('2026-12-04T09:00:00+09:00'), half=1800000, day='2026-12-04';
const a='005930', b='000660';
const make=(move,symbol)=>({symbol,bars:move.map((c,i)=>({t:new Date(start+i*half).toISOString(),o:c,h:c,l:c,c,v:1000}))});
function check(slot,series,seen=new Set(),news=[]){
  return buildDesktopCheck({now:new Date(slot+120000),timing:{slot,session:{start,end:start+13*half},full:false},
    series,feed:{items:news},positions:{[a]:0,[b]:500},seen,korean:true});
}
const close=(n)=>start+n*half;

test('unclaimed price shock can reach the next bar once, only while the dislocation persists',()=>{
  const first=check(close(2),[make([100,104],a)]);
  assert.equal(first.mode,'urgent');
  const next=check(close(3),[make([100,104,104.1],a)]);
  assert.equal(next.mode,'urgent');
  assert.equal(next.facts[0].priceShock.carried,true);
  assert.deepEqual(next.eventKeys,first.eventKeys);
  assert.equal(check(close(3),[make([100,104,104.1],a)],new Set(first.eventKeys)).mode,'data');
  assert.equal(check(close(3),[make([100,104,102],a)]).mode,'data');
  assert.equal(check(close(4),[make([100,104,104.1,105],a)]).mode,'data');
});

test('observed, budget-denied, and confirmed urgent claims are distinct signal states',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'stock-claimed-event-'));
  try {
    const feed=[a,b].map(symbol=>({symbols:[symbol],providerId:symbol,at:new Date(start).toISOString(),
      headline:'거래정지 관련 공시',source:'거래소',url:'https://example.org/news',material:true}));
    const snapshot=check(close(2),[make([100,101],a),make([100,101],b)],new Set(),feed);
    snapshot.draft.market='KRX';
    snapshot.reviewPolicy=krxReviewPolicy;
    snapshot.budgetPolicy=krxBudgetId;
    snapshot.portfolioBaseline={version:1,source:'configured',symbols:[b]};
    await writeFile(join(dir,'positions.json'),JSON.stringify({[b]:500}));
    snapshot.daily=[a,b].map(symbol=>({symbol,sessions:30}));
    snapshot.roundTripCostBps={[a]:20,[b]:20};
    const raw=JSON.stringify(snapshot), now=new Date(Date.parse(snapshot.draft.checkedAt)+1000);
    assert.equal((await claimedKrxSignals(dir,day)).size,0);
    assert.equal((await claimKrxBudget(dir,raw,'urgent',now,{automatic:true})).mode,'observe');
    assert.equal((await claimedKrxSignals(dir,day)).size,0);
    await writeFile(join(dir,day+'-usage.json'),JSON.stringify({checkedAt:snapshot.draft.checkedAt,sessionPct:10,
      weeklyPct:10,fableWeeklyPct:10,observedBps:0}));
    // The verified holding outranks an unheld news candidate; only its event is consumed.
    assert.deepEqual((await claimKrxBudget(dir,raw,'urgent',now,{automatic:true})).symbols,[b]);
    const seen=await claimedKrxSignals(dir,day);
    assert.equal(seen.size,2);
    assert.ok([...seen].every(key=>key.startsWith(b+':')));
    const next=check(close(3),[make([100,101,101],a),make([100,101,101],b)],seen,feed);
    assert.deepEqual(next.review,[a]);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('KOSPI prior session handles a Monday and a shifted open without naming a weekend session',async t=>{
  const candle={openPrice:100,highPrice:110,lowPrice:95,currentPrice:106,accumulatedTradingVolume:900};
  t.mock.method(globalThis,'fetch',async()=>Response.json(['202611270930','202611301000','202611301030']
    .map(localDateTime=>({...candle,localDateTime}))));
  const monday=new Date('2026-11-30T10:35:00+09:00');
  const shifted=await sessionTiming(monday,{'2026-11-30':{open:'10:00',close:'15:30'}});
  assert.equal(shifted.previousTradingDay,'2026-11-27');
  assert.equal(shifted.full,true);
});

test('stale daily history leaves a valid 30-minute quote visible but blocks portfolio/model use',()=>{
  const fresh=make([100,101],a);
  const data={...fresh,daily:{symbol:a,sessions:40,bars:[{date:'20261202'}]},issue:null};
  const stale=verifyStockHistory(data,'2026-12-03');
  assert.equal(stale.historyStale,true);
  assert.match(stale.issue,/완료 일봉/);
  assert.equal(verifyStockHistory({...data,daily:{...data.daily,bars:[{date:'20261203'}]}},'2026-12-03').issue,null);
  assert.match(verifyStockHistory(data,null).issue,/지수 자료/);
  const row={symbol:a,listingMarket:'KOSPI',quoteAt:new Date(close(2)).toISOString(),route:'skip',currentBps:0,sector:'반도체'};
  const counts=krxCoverage([{symbol:a,market:'KOSPI'}],[row],[stale],row.quoteAt).markets.KOSPI;
  assert.deepEqual([counts.requested,counts.fresh,counts.ready],[1,1,0]);
  const p={mode:'full',review:[a],roundTripCostBps:{[a]:20},facts:[{symbol:a,fresh:true}],daily:[data.daily],issues:[stale],draft:{rows:[row]}};
  const now=new Date(close(2));
  assert.deepEqual(budgetPlan(p,{checkedAt:now.toISOString(),sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0},
    now,'full',{automatic:true}).symbols,[]);
});

test('KRX current-slot volume cannot use holiday, weekend or invalid delayed-open historical samples',()=>{
 const symbol='900001',bar=(d,v,hour='09:00')=>({t:new Date(d+'T'+hour+':00+09:00').toISOString(),o:10000,h:10000,l:10000,c:10000,v});
 const dates=['2026-12-22','2026-12-23','2026-12-24'],today='2026-12-28',start=Date.parse(today+'T09:00:00+09:00'),slot=start+half;
 const build=(bars,calendar)=>buildDesktopCheck({now:new Date(slot+120000),timing:{slot,session:{start,end:start+13*half},full:false},series:[{symbol,bars}],feed:{items:[]},positions:{[symbol]:800},korean:true,calendar});
 const clean=[...dates.map(d=>bar(d,100)),bar(today,100)];
 const extra=[...dates.map(d=>bar(d,100)),...['2026-12-25','2026-12-26','2026-12-27'].map(d=>bar(d,10)),bar(today,100)];
 const good=build(clean),rejected=build(extra);assert.deepEqual(rejected.facts[0].volume,good.facts[0].volume);
 assert.deepEqual(rejected.draft.rows[0].volume,{scope:'네이버증권 국내 30분봉',slot:'09:00',samples:3,percent:0});
 assert.equal(build(extra,{'2026-12-24':null}).draft.rows[0].volume,null);
 assert.equal(build(extra,{'2026-12-24':{open:'10:00',close:'15:30'}}).draft.rows[0].volume,null);
 const {volume}=build(extra,{'2026-12-25':{open:'09:00',close:'15:30'}}).draft.rows[0];assert.equal(volume.samples,3);
});

test('actual portfolio displays only genuine KRX volume samples from the producer',{skip:!process.env.MARKET_DESK_PLAYWRIGHT_MODULE,timeout:30000},async t=>{
 const {chromium}=await import(process.env.MARKET_DESK_PLAYWRIGHT_MODULE),browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});t.after(()=>browser.close());
 const {readFile}=await import('node:fs/promises'),page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://stock.test')return r.abort();const name=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return r.fulfill({status:404,body:''});const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);return body?r.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[name.split('.').at(-1)],body}):r.fulfill({status:404,body:''});});
 const dates=['2026-12-22','2026-12-23','2026-12-24','2026-12-25','2026-12-26','2026-12-27','2026-12-28'],symbol='900001',start=Date.parse(dates.at(-1)+'T09:00:00+09:00'),slot=start+half;
 const bars=dates.map((d,i)=>({t:new Date(d+'T09:00:00+09:00').toISOString(),o:10000,h:10000,l:10000,c:10000,v:i<3||i===6?100:10}));
 const packet=buildDesktopCheck({now:new Date(slot+120000),timing:{slot,session:{start,end:start+13*half},full:false},series:[{symbol,bars}],feed:{items:[]},positions:{[symbol]:800},korean:true});
 const raw={...packet.draft,market:'KRX'};await page.clock.setFixedTime(new Date(slot+180000));await page.goto('https://stock.test/?view=portfolio');
 await page.locator('#desktop-file').setInputFiles({name:'volume-calendar.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 const row=page.locator('.portfolio-row').filter({hasText:'네이버증권 국내 30분봉'});await row.waitFor();assert.match(await row.innerText(),/거래량 \+0\.00%.*3일 중앙값/);assert.doesNotMatch(await row.innerText(),/900\.00%/);assert.deepEqual(errors,[]);
});
