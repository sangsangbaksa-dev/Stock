import {basketPacket,recentBasketBars} from './fixtures/krx-basket-packet.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isKrxSession} from '../public/krx-sessions.js';
import {readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
import {KRX_EVENT_GUARD,koDay,krxPostEventLabel,krxPostEventRelease,krxPostEventStatus,krxSessionAfter} from '../public/krx-event-guard.js';
import {krxEntryPolicy,selectCoverage,validateKrxEntryEligibility} from '../lib/krx-universe.js';
import {paperBasket} from '../lib/krx-basket.js';
import {quietDaily,quietDailyBars} from './fixtures/krx-quiet-daily.js';

const withLast=(change,{ago=0,volume=1}={})=>{
  const bars=quietDailyBars(26);
  const i=bars.length-1-ago;
  bars[i]={...bars[i],c:Math.round(bars[i-1].c*(1+change)),v:Math.round(100000*volume)};
  // Later sessions stay at the new level so only the planted day is a large move.
  for(let k=i+1;k<bars.length;k++)bars[k]={...bars[k],c:bars[i].c+(k%2)*50};
  return bars;
};

test('post-event guard flags a recent large move or a 4% move on heavy volume, in either direction',()=>{
  assert.equal(krxPostEventStatus(quietDailyBars(26)).status,'clear');
  const up=krxPostEventStatus(withLast(.045,{volume:2}));
  assert.equal(up.status,'event');
  assert.equal(up.sessionsAgo,0);
  assert.ok(up.moveBps>=400&&up.volumeRatio>=1.5);
  assert.equal(krxPostEventStatus(withLast(-.05,{volume:1.6,ago:3})).status,'event');
  assert.equal(krxPostEventStatus(withLast(.045,{volume:1.2})).status,'clear','4% on ordinary volume is not an event');
  assert.equal(krxPostEventStatus(withLast(-.09,{volume:.5})).status,'event','8% moves count without a volume spike');
  assert.equal(krxPostEventStatus(withLast(.12,{volume:3,ago:KRX_EVENT_GUARD.lookbackSessions})).status,'clear',
    'only the last five completed sessions are checked');
  assert.match(krxPostEventLabel(up),/\+4\.\d%, 거래량 2배/);
});

test('missing or malformed daily history is unknown, never clear',()=>{
  assert.equal(krxPostEventStatus(undefined).status,'unknown');
  assert.equal(krxPostEventStatus(quietDailyBars(25)).status,'unknown');
  const bad=quietDailyBars(26);bad[20]={...bad[20],v:0};
  assert.equal(krxPostEventStatus(bad).status,'unknown');
  const unordered=quietDailyBars(26);[unordered[3],unordered[4]]=[unordered[4],unordered[3]];
  assert.equal(krxPostEventStatus(unordered).status,'unknown');
});

test('kr:validate blocks a paper increase after an event but still allows holding or reducing',()=>{
  const symbol='005930',day='2026-12-04',row={symbol,currentBps:800,listingMarket:'KOSPI'};
  const packet=daily=>({draft:{checkedAt:day+'T01:00:00.000Z',rows:[row]},universe:{dates:{KOSPI:day}},daily,
    entryEligibility:{[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}}});
  const change=(p,targetBps)=>validateKrxEntryEligibility(p,{rows:[{...row,targetBps}]});
  assert.doesNotThrow(()=>change(packet([quietDaily(symbol)]),900));
  const hot=packet([{symbol,sessions:26,bars:withLast(.07,{volume:3,ago:1}).map((b,i)=>({...b,date:quietDaily(symbol).bars[i].date}))}]);
  assert.throws(()=>change(hot,900),/급등락·거래량 급증/);
  assert.doesNotThrow(()=>change(hot,800));
  assert.doesNotThrow(()=>change(hot,400));
  assert.throws(()=>change(packet(undefined),900),/급등락/,'no daily bars cannot clear an increase');
  assert.throws(()=>change(packet([quietDaily('000660')]),900),/급등락/,'another symbol\'s bars do not count');
});

test('coverage and the paper basket rank by market cap, with turnover as the fallback',()=>{
  const listing=(symbol,marketCapEok,basePrice,previousVolume)=>({market:'KOSPI',symbol,name:symbol,blocked:null,group:'ST',
    entryBlock:null,basePrice,previousVolume,marketCapEok});
  const names=[
    listing('111111',1000,10000,9_000_000), // hottest turnover, small cap
    listing('222222',900_000,70000,100_000),
    listing('333333',50_000,20000,200_000),
    listing('444444',null,50000,5_000_000)  // cap unknown: after every known cap
  ];
  assert.deepEqual(selectCoverage(names,{}).map(r=>r.symbol),['222222','333333','111111','444444']);

  const rows=names.map((n,i)=>({symbol:n.symbol,quoteAt:'2026-12-03T00:30:00Z',sector:'업종'+i}));
  const daily=names.map(n=>({symbol:n.symbol,bars:recentBasketBars('2026-12-03',()=>({c:n.basePrice,v:n.previousVolume}))}));
  const marketCapEok=Object.fromEntries(names.map(n=>[n.symbol,n.marketCapEok]));
  const basket=paperBasket({...basketPacket(rows,daily),marketCapEok});
  assert.equal(basket.ranking,'market-cap-then-turnover');
  assert.deepEqual(basket.holdings.map(r=>r.symbol),['222222','333333','111111','444444']);
  assert.deepEqual(paperBasket(basketPacket(rows,daily)).holdings.map(r=>r.symbol),['444444','111111','222222','333333'],
    'without caps the old turnover order is kept');
});

test('release day is the first check at which the same bars read clear, across the year-end closures',()=>{
  // 2026-12-25·31, 2027-01-01 휴장. 12/23 급변이면 24·28·29·30·1/4 봉이 쌓인 뒤 1/5 점검부터 풀린다.
  const days=[];
  for(let d='2026-12-01';d&&d<'2027-01-29';d=krxSessionAfter(d,1))days.push(d);
  assert.ok(!days.includes('2026-12-25')&&!days.includes('2026-12-31')&&!days.includes('2027-01-01'));
  const early=[];for(let at=Date.parse('2026-11-30T00:00:00Z');early.length<30;at-=86400000){const d=new Date(at).toISOString().slice(0,10);if(isKrxSession(d))early.unshift({date:d.replaceAll('-',''),c:100,v:1000});}
  const bars=[...early,...days.map(d=>({date:d.replaceAll('-',''),c:100,v:1000}))];
  const at=bars.findIndex(b=>b.date==='20261223');
  for(const b of bars.slice(at))b.c=94;bars[at].v=3000;
  // 그날 점검에는 전날까지의 완료 일봉만 들어간다
  const statusOn=day=>krxPostEventStatus(bars.filter(b=>b.date<day.replaceAll('-','')));
  const event=statusOn('2026-12-24');
  assert.equal(event.status,'event');
  assert.equal(krxPostEventRelease(event),'2027-01-05');
  assert.equal(days.find(d=>d>'2026-12-23'&&statusOn(d).status==='clear'),'2027-01-05');
  assert.equal(statusOn('2027-01-04').status,'event');
  assert.equal(krxPostEventLabel(event),'12월 23일 −6.0%, 거래량 3배');
});

test('days outside the confirmed closure calendar are left blank, not guessed',()=>{
  assert.equal(krxSessionAfter('2027-12-28',6),null);
  assert.equal(krxSessionAfter('2025-12-22',1),null);
  assert.equal(krxPostEventRelease({status:'event',date:'20271227'}),null);
  // 설 연휴(2/8·9)를 끼면 그만큼 늦게 풀린다: 2/4·5·10·11·12일 봉이 쌓인 다음 거래일
  assert.equal(krxPostEventRelease({status:'event',date:'20270203'}),'2027-02-15');
  assert.equal(krxPostEventRelease({status:'clear'}),null);
  assert.equal(koDay('20261223'),'12월 23일');assert.equal(koDay('2027-01-05',2026),'2027년 1월 5일');assert.equal(koDay('x'),'');
});

test('the browser closure list matches the operating calendar',async()=>{
  const closed=Object.entries(await readKrxOperatingCalendar('/nonexistent-market-desk')).filter(([,v])=>v===null).map(([d])=>d);
  assert.ok(closed.length>=17);
  for(const d of closed)
    assert.notEqual(krxSessionAfter(new Date(Date.parse(d+'T00:00:00Z')-864e5).toISOString().slice(0,10),1),d);
});

test('post-event thresholds are raw observations, not rounded display values',()=>{
  const bars=quietDailyBars(26).map(b=>({...b,c:100000,v:100000}));
  for(const [c,v,expected] of [[103996,150000,'clear'],[104000,149600,'clear'],[107996,100000,'clear'],[96004,150000,'clear'],[104000,150000,'event'],[96000,150000,'event'],[108000,100000,'event'],[92000,100000,'event']]){
    bars.at(-1).c=c;bars.at(-1).v=v;assert.equal(krxPostEventStatus(bars).status,expected,c+'/'+v);
  }
});
test('impossible days, weekend rows, and known missing sessions never clear the guard',()=>{
  const bars=quietDailyBars(27,'20261102');
  const gap=bars.filter((_,i)=>i!==5);assert.equal(krxPostEventStatus(gap).status,'unknown');
  const weekend=bars.slice(0,26).map(x=>({...x}));weekend[4].date='20261107';assert.equal(krxPostEventStatus(weekend).status,'unknown');
  const malformed=bars.slice(0,26).map(x=>({...x}));malformed[4].date='20261199';assert.equal(krxPostEventStatus(malformed).status,'unknown');
  for(const date of ['20260230','20261301','20261107','20261225']){assert.equal(krxPostEventRelease({status:'event',date}),null);}
  assert.equal(krxSessionAfter('20260230',1),null);assert.equal(koDay('20260230'),'');
});
