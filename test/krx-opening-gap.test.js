import assert from 'node:assert/strict';
import test from 'node:test';
import {buildDesktopCheck} from '../lib/desktop-check.js';
import {loadStock,verifyStockHistory} from '../lib/krx-feed.js';
import {planKrxPortfolio} from '../public/krx-sweep.js';

const start=Date.parse('2026-12-04T09:00:00+09:00'), half=1800000, symbol='005930';
const previousTradingDay='2026-12-03';
const at=value=>new Date(value).toISOString();
const bar=(i,o,c=o)=>({t:at(start+i*half),o,h:Math.max(o,c),l:Math.min(o,c),c,v:900});
const verifiedDaily=(c=100,date='20261203')=>({symbol,sessions:1,bars:[{date,c}]});
const openingBar=bar(0,90);
const stableKey=symbol+':price:'+at(start+half);
function input(n,{bars=[openingBar],daily=verifiedDaily(),historyStale,prior=previousTradingDay,seen=new Set(),items=[],korean=true}={}){
  const slot=start+n*half;
  return {now:new Date(slot+120000),timing:{day:'2026-12-04',previousTradingDay:prior,slot,
    session:{start,end:start+13*half},full:false},series:[{symbol,bars,daily,historyStale}],
    feed:{items},positions:{[symbol]:1000},seen,korean};
}

test('a verified KRX opening gap routes urgent even when the first completed bar is flat',()=>{
  const report=buildDesktopCheck(input(1));
  assert.equal(report.mode,'urgent');
  assert.deepEqual(report.review,[symbol]);
  assert.deepEqual(report.eventKeys,[stableKey]);
  assert.equal(report.draft.rows[0].trigger,'price');
  assert.match(report.draft.rows[0].reason,/전 거래일 종가 대비 시초가/);
  assert.equal(report.facts[0].move,null);
  const expected={openAt:openingBar.t,previousSessionDate:previousTradingDay,
    openingPrice:90,previousClose:100,move:-0.1};
  assert.deepEqual(report.facts[0].openingGap,expected);
  assert.deepEqual(report.facts[0].priceShock,{kind:'opening-gap',...expected,at:at(start+half),carried:false});
});

test('opening gap evidence requires the exact first completed candle and verified previous session',()=>{
  for(const args of [
    input(0),input(1,{prior:null}),input(1,{daily:verifiedDaily(100,'20261202')}),
    input(1,{daily:verifiedDaily(100,'20261204')}),input(1,{daily:verifiedDaily(0)}),
    input(1,{historyStale:true}),input(2,{bars:[bar(1,90)]}),input(1,{korean:false}),
  ]){
    const report=buildDesktopCheck(args);
    assert.equal(report.draft.rows[0].trigger,undefined);
    assert.equal(report.facts[0]?.openingGap,undefined);
  }
  const slight=buildDesktopCheck(input(1,{bars:[bar(0,97)],daily:verifiedDaily()}));
  assert.equal(slight.draft.rows[0].trigger,undefined);
  assert.equal(slight.facts[0].openingGap.move,-0.03);
  const exact=buildDesktopCheck(input(1,{bars:[bar(0,96)]}));
  assert.equal(exact.draft.rows[0].trigger,'price');
});

test('an unclaimed opening gap is retryable once without repeating or hiding a new intraday shock',()=>{
  const nextBars=[openingBar,bar(1,89.5)];
  const carried=buildDesktopCheck(input(2,{bars:nextBars}));
  assert.deepEqual(carried.eventKeys,[stableKey]);
  assert.equal(carried.facts[0].priceShock.carried,true);
  assert.equal(buildDesktopCheck(input(2,{bars:nextBars,seen:new Set([stableKey])})).mode,'data');
  assert.equal(buildDesktopCheck(input(2,{bars:[openingBar,bar(1,96.2)]})).mode,'urgent'); // A new up move is distinct.
  const rebound=buildDesktopCheck(input(2,{bars:[bar(0,90,95),bar(1,97)]}));
  assert.equal(rebound.mode,'data');
  assert.equal(rebound.facts[0].priceShock,undefined);
  const third=buildDesktopCheck(input(3,{bars:[...nextBars,bar(2,89.5)]}));
  assert.equal(third.mode,'data');
  const dropped=buildDesktopCheck(input(2,{bars:[openingBar,bar(1,85)],seen:new Set([stableKey])}));
  assert.notEqual(dropped.facts[0].priceShock.kind,'opening-gap');
  assert.deepEqual(dropped.eventKeys,[symbol+':price:'+at(start+2*half)]);
  const newNews={at:at(start+10*60000),providerId:'new',headline:'테스트 공시',source:'거래소',
    url:'https://example.org/news',symbols:[symbol],material:true};
  const freshNews=buildDesktopCheck(input(2,{bars:nextBars,seen:new Set([stableKey]),items:[newNews]}));
  assert.equal(freshNews.draft.rows[0].trigger,'news');
  assert.ok(!freshNews.eventKeys.includes(stableKey));
});

test('normalized provider session and daily candle reach the same opening alert path',async t=>{
  const record=price=>({openPrice:price,highPrice:price,lowPrice:price,currentPrice:price,accumulatedTradingVolume:900});
  t.mock.method(globalThis,'fetch',async input=>{
    const p=new URL(input).pathname;
    if (p.endsWith('/minute30')) return Response.json([
      {...record(90),localDateTime:'202612040900'},
      {...record(70),localDateTime:'202612040930'}, // still unfinished at the first decision slot
    ]);
    if (p.endsWith('/day')) return Response.json([{...record(100),localDate:'20261203'}]);
    assert.match(p,/\/news\/stock\//);
    return Response.json([]);
  });
  const args=input(1);
  const stock=verifyStockHistory(await loadStock({symbol,name:'삼성전자'},args.timing),previousTradingDay);
  assert.equal(stock.issue,null);
  assert.equal(stock.bars.length,1);
  const report=buildDesktopCheck({...args,series:[stock]});
  assert.equal(report.draft.rows[0].trigger,'price');
  assert.equal(report.facts[0].openingGap.move,-0.1);
});

test('opening evidence goes through the same complete-holdings and ordinary-isolation gates',()=>{
  const args=input(1);
  args.timing.full=true;
  const report=buildDesktopCheck(args);
  const packet={...report,portfolioBaseline:{version:1,source:'configured',symbols:[symbol]},
    roundTripCostBps:{[symbol]:20},daily:[{symbol,sessions:24}]};
  const ready=planKrxPortfolio(packet,args.now);
  assert.equal(ready.sweep.complete,true);
  assert.deepEqual(ready.urgent,[symbol]);
  assert.deepEqual(ready.ordinary,[]);
  const blocked=planKrxPortfolio({...packet,issues:[{symbol,issue:'required data missing'}]},args.now);
  assert.equal(blocked.sweep.complete,false);
  assert.deepEqual(blocked.urgent,[]);
});
