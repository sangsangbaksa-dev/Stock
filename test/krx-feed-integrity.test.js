import test from 'node:test';
import assert from 'node:assert/strict';
import {loadStock,sessionTiming,verifyStockHistory} from '../lib/krx-feed.js';
import {buildDesktopCheck} from '../lib/desktop-check.js';

const halfHour=30*60000;
const slot=Date.parse('2026-12-04T10:00:00+09:00');
const timing={day:'2026-12-04',slot,full:true,session:{start:slot-2*halfHour,end:slot+11*halfHour},nextAt:null};
const a={symbol:'005930',name:'삼성전자'}, b={symbol:'000660',name:'SK하이닉스'};
const candle={openPrice:100,highPrice:110,lowPrice:95,currentPrice:106,accumulatedTradingVolume:900};
const near={...candle,localDateTime:'202612040930'};
const first={...candle,localDateTime:'202612040900'};
const tomorrow={...candle,localDateTime:'202612041000'};
const d1={...candle,localDate:'20261203'};
const d2={...candle,localDate:'20261202'};
const mock=(t,data)=>t.mock.method(globalThis,'fetch',async input=>{
  const path=new URL(input).pathname.split('/');
  if (path[1]==='news') return Response.json(data[path.at(-1)]?.news??[]);
  assert.equal(path[1],'chart');
  const series=data[path.at(-2)]?.[path.at(-1)];
  return series===null?new Response(null,{status:503}):Response.json(series??[]);
});

test('duplicate delivery with equal normalized completed OHLCV is ignored for both chart periods',async t=>{
  const {currentPrice,...rest}=near;
  mock(t,{[a.symbol]:{minute30:[
    near,{...rest,closePrice:currentPrice,localDateTime:'20261204093000',metadata:'repeated'},
    tomorrow,{...tomorrow,currentPrice:108},null,first
  ],day:[d1,d1,{...d1,localDate:'20261204'},{...d1,localDate:'20261204',currentPrice:107},d2]}});
  const x=await loadStock(a,timing);
  assert.equal(x.issue,null);
  assert.deepEqual(x.bars.map(row=>row.t),['2026-12-04T00:00:00.000Z','2026-12-04T00:30:00.000Z']);
  assert.deepEqual(x.daily.bars.map(row=>row.date),['20261202','20261203']);
  assert.equal(x.daily.sessions,2);
});

test('a conflicting stock chart quarantines only that stock and cannot produce a fresh quote',async t=>{
  mock(t,{[a.symbol]:{minute30:[first,near,{...near,currentPrice:107}],day:[d1]},
    [b.symbol]:{minute30:[first,near],day:[d1]}});
  const [bad,good]=await Promise.all([loadStock(a,timing),loadStock(b,timing)]);
  assert.equal(bad.issue,'장중 시세 동일 시각 데이터 불일치');
  assert.deepEqual(bad.bars,[]);
  assert.equal(bad.daily.sessions,1);
  assert.equal(good.issue,null);
  const report=buildDesktopCheck({now:new Date(slot),timing,series:[bad,good],feed:{items:[]},positions:{},korean:true});
  assert.equal(report.mode,'full');
  assert.equal(report.draft.rows[0].quoteAt,null);
  assert.equal(report.draft.rows[1].quoteAt,'2026-12-04T01:00:00.000Z');
});

test('conflicting daily volume quarantines history but preserves clean intraday bars',async t=>{
  mock(t,{[a.symbol]:{minute30:[near],day:[d1,{...d1,accumulatedTradingVolume:901},d2]}});
  const x=await loadStock(a,timing);
  assert.equal(x.issue,'일봉 동일 날짜 데이터 불일치');
  assert.equal(x.daily,null);
  assert.equal(x.bars.length,1);
});

test('invalid duplicate price cannot hide conflicting data, while other failures remain visible',async t=>{
  mock(t,{[a.symbol]:{minute30:[near,{...near,accumulatedTradingVolume:0}],day:null}});
  const x=await loadStock(a,timing);
  assert.deepEqual(x.bars,[]);
  assert.deepEqual(x.daily,{symbol:a.symbol,sessions:0,bars:[]});
  assert.equal(x.issue,'일봉 조회 실패, 장중 시세 동일 시각 데이터 불일치');
});

test('malformed news payload cannot abort price checks or leave a bogus urgent news signal',async t=>{
  mock(t,{[a.symbol]:{minute30:[near],day:[d1],news:[null,{items:[null]}]},
    [b.symbol]:{minute30:[first,near],day:[d1]}});
  const [bad,good]=await Promise.all([loadStock(a,timing),loadStock(b,timing)]);
  assert.equal(bad.issue,'뉴스 데이터 형식 불일치');
  assert.deepEqual(bad.news,[]);
  assert.equal(bad.bars.length,1);
  assert.equal(good.issue,null);
});

test('a live unfinished benchmark bar cannot confirm the session, even with a valid prior opening bar',async t=>{
  mock(t,{KOSPI:{minute30:[first,tomorrow,d1]}});
  await assert.rejects(sessionTiming(new Date(slot)),/완결 봉 미확인/);
});

test('contradictory completed benchmark values stop the session and equal duplicates are safe',async t=>{
  const fetch=mock(t,{KOSPI:{minute30:[first,near,{...near,currentPrice:105}]}});
  await assert.rejects(sessionTiming(new Date(slot)),/서로 다릅니다/);
  fetch.mock.mockImplementation(async()=>Response.json([
    first,near,{...near,localDateTime:'20261204093000'},
    tomorrow,{...tomorrow,currentPrice:109},
  ]));
  const checked=await sessionTiming(new Date(slot));
  assert.equal(checked.slot,slot);
});

test('contradictory most recent past benchmark cannot silently fall back to an older trading date',async t=>{
  mock(t,{KOSPI:{minute30:[first,near,
    {...first,localDateTime:'202612030900'},
    {...first,localDateTime:'202612030900',currentPrice:107},
    {...first,localDateTime:'202612020900'},
  ]}});
  const checked=await sessionTiming(new Date(slot));
  assert.equal(checked.previousTradingDay,null);
  assert.equal(verifyStockHistory({daily:{bars:[{date:'20261203'}]}},checked.previousTradingDay).historyStale,true);
});

test('calendar rollover dates and non-slot timestamps cannot inflate completed price history',async t=>{
  const bogusNews={datetime:'202611310910',title:'삼성전자 잠정실적',officeName:'테스트 매체',mobileNewsUrl:'https://n.news.naver.com/test'};
  mock(t,{[a.symbol]:{
    minute30:[near,{...near,localDateTime:'202611310930'},{...near,localDateTime:'202612040929'},{...near,localDateTime:'20261204093001'}],
    day:[d1,{...d1,localDate:'20261131'},{...d1,localDate:'20260230'},{...d1,localDate:'20261301'}],
    news:[{items:[bogusNews]}],
  }});
  const loaded=await loadStock(a,timing);
  assert.equal(loaded.bars.length,1);
  assert.equal(loaded.daily.sessions,1);
  assert.deepEqual(loaded.news,[]);
});

test('an invalid date that rolls into the current session is not an urgent news item',async t=>{
  const item={datetime:'202611310910',title:'삼성전자 잠정실적',officeName:'테스트 매체',mobileNewsUrl:'https://n.news.naver.com/test'};
  mock(t,{[a.symbol]:{news:[{items:[item,{...item,datetime:'202612010910',mobileNewsUrl:'https://n.news.naver.com/valid'}]}]}});
  const time=Date.parse('2026-12-01T10:00:00+09:00');
  const loaded=await loadStock(a,{day:'2026-12-01',slot:time});
  assert.equal(loaded.news.length,1);
  assert.equal(loaded.news[0].url,'https://n.news.naver.com/valid');
  assert.equal(loaded.news[0].material,true);
});

test('weekend and explicitly closed receipts cannot be used as the prior completed trading day',async t=>{
  const at=new Date('2026-12-07T10:00:00+09:00');
  mock(t,{KOSPI:{minute30:[
    {...first,localDateTime:'202612070900'},{...near,localDateTime:'202612070930'},
    {...first,localDateTime:'202612060900'}, // Sunday receipt
    {...first,localDateTime:'202612050900'}, // Saturday receipt
    {...first,localDateTime:'202612040900'}, // explicit local closure
    {...first,localDateTime:'202612030900'},
  ]}});
  const result=await sessionTiming(at,{'2026-12-04':null});
  assert.equal(result.previousTradingDay,'2026-12-03');
  assert.notEqual(verifyStockHistory({daily:{bars:[{date:'20261203'}]}},result.previousTradingDay).historyStale,true);
  assert.equal(verifyStockHistory({daily:{bars:[{date:'20261206'}]}},result.previousTradingDay).historyStale,true);
});
