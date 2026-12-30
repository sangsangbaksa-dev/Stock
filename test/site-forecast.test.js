import test from 'node:test';
import assert from 'node:assert/strict';
import {forecastBand,futureTimes,krxOpenDay,normalQuantile,tickRange,volatilityModel} from '../public/site-forecast.js';
import {krxTick,demoInput,readSiteFile} from '../public/site-data.js';
import {readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';

// 결정적 의사난수(정규)로 만든 가격 경로
function path(n,sigma,seed=7,start=10000){
  let s=seed;const u=()=>{s=(s*1103515245+12345)%2147483648;return (s+1)/2147483649;};
  const out=[];let v=start,t=Date.parse('2026-11-02T00:30:00Z');
  for(let i=0;i<n;i++){const z=Math.sqrt(-2*Math.log(u()))*Math.cos(2*Math.PI*u());v*=Math.exp(sigma*z);out.push({t:new Date(t+i*86400000).toISOString(),v});}
  return out;
}

test('normal quantile matches known values',()=>{
  assert.ok(Math.abs(normalQuantile(.9)-1.2815516)<1e-6);
  assert.ok(Math.abs(normalQuantile(.025)+1.959964)<1e-5);
  assert.ok(Number.isNaN(normalQuantile(0)));
});

test('volatility model recovers the generating sigma and never uses the latest return for its own z-score',()=>{
  const m=volatilityModel(path(400,.02).map(p=>p.v),{lookback:300});
  assert.ok(m.sigma>.014&&m.sigma<.027,String(m.sigma));
  assert.equal(m.method,'empirical');
  assert.ok(m.zLo<0&&m.zHi>0);
  assert.equal(volatilityModel([1,2,3]),null);
});

test('band centre is flat at the last value and widens with the square root of the horizon',()=>{
  const pts=path(150,.015);
  const fc=forecastBand(pts,{horizon:9});
  assert.equal(fc.band.length,10);
  assert.ok(fc.center.every(p=>p.v===pts.at(-1).v),'no direction is forecast');
  const w=i=>Math.log(fc.band[i].hi/fc.band[i].lo);
  assert.ok(Math.abs(w(9)/w(1)-3)<1e-9);
  assert.ok(fc.band.every(b=>b.lo<=pts.at(-1).v&&b.hi>=pts.at(-1).v));
  assert.equal(forecastBand(pts.slice(0,5)),null);
});

test('future times skip nights and weekends for 30-minute bars and daily bars',()=>{
  // 금요일 14:30·15:00·15:30 KST 봉 → 다음은 월요일 09:30 KST
  const fri=['2026-12-11T05:30:00Z','2026-12-11T06:00:00Z','2026-12-11T06:30:00Z'];
  const next=futureTimes(fri,3);
  assert.deepEqual(next,['2026-12-14T00:30:00.000Z','2026-12-14T01:00:00.000Z','2026-12-14T01:30:00.000Z']);
  const daily=futureTimes(['2026-12-10T06:30:00Z','2026-12-11T06:30:00Z'],2);
  assert.deepEqual(daily,['2026-12-14T06:30:00.000Z','2026-12-15T06:30:00.000Z']);
});

test('80% band covers about 80% of one-step-ahead outcomes on a random walk (walk-forward, no look-ahead)',()=>{
  const pts=path(900,.02,11);let hit=0,n=0;
  for(let i=200;i<pts.length-1;i++){
    const fc=forecastBand(pts.slice(0,i+1),{horizon:1});
    const b=fc.band[1],y=pts[i+1].v;n++;if(y>=b.lo&&y<=b.hi)hit++;
  }
  const cover=hit/n;
  assert.ok(cover>.74&&cover<.88,'coverage '+cover);
});

test('the next session skips Christmas, the year-end closure and New Year, matching the confirmed operating calendar',async()=>{
  // 12/24(목) 마지막 봉 → 12/25(금) 휴장, 주말 → 12/28(월)
  const bars=['2026-12-24T05:30:00Z','2026-12-24T06:00:00Z','2026-12-24T06:30:00Z'];
  assert.equal(futureTimes(bars,1)[0],'2026-12-28T00:30:00.000Z');
  // 12/30(수) → 12/31(목)·1/1(금) 휴장 → 2027-01-04(월)
  assert.deepEqual(futureTimes(['2026-12-29T06:30:00Z','2026-12-30T06:30:00Z'],1),['2027-01-04T06:30:00.000Z']);
  const known=await readKrxOperatingCalendar('/nonexistent-market-desk');
  for(const [day,v] of Object.entries(known))if(v===null)assert.equal(krxOpenDay(day),false,day);
  assert.equal(krxOpenDay('2022-12-30'),false,'주말인 12/31은 직전 평일에 쉰다');
  for(const day of ['2026-12-24','2026-12-28','2026-12-30','2027-01-04'])assert.equal(krxOpenDay(day),true,day);
});

test('forecast ends snap outward to a real KRX price step and never narrow the range',()=>{
  assert.deepEqual(tickRange(66882.8,69543.1,krxTick),{lo:66800,hi:69600});
  assert.deepEqual(tickRange(207727.1,219688.9,krxTick),{lo:207500,hi:220000});
  assert.deepEqual(tickRange(68200,68200,krxTick),{lo:68200,hi:68200},'이미 호가면 그대로');
  // 호가 단위가 바뀌는 경계를 걸쳐도 각 끝은 자기 구간의 호가다
  assert.deepEqual(tickRange(198712,200120,krxTick),{lo:198700,hi:200500});
  assert.deepEqual(tickRange(1998.4,2003,krxTick),{lo:1998,hi:2005});
  for(let p=900;p<600000;p=p*1.013+7){
    const r=tickRange(p,p*1.02,krxTick);
    assert.ok(r.lo<=p&&r.hi>=p*1.02);assert.equal(r.lo%krxTick(r.lo),0,String(p));assert.equal(r.hi%krxTick(r.hi),0,String(p));
  }
  assert.equal(tickRange(NaN,1,krxTick),null);
});

test('delayed 2027 opening uses only completed bars and rolls the remaining 13-step horizon to the next day',()=>{
  const afterClose=futureTimes(['2026-12-30T06:00:00Z','2026-12-30T06:30:00Z'],13);
  assert.equal(afterClose.length,13);
  assert.equal(afterClose[0],'2027-01-04T01:30:00.000Z');
  assert.equal(afterClose[10],'2027-01-04T06:30:00.000Z');
  assert.deepEqual(afterClose.slice(11),['2027-01-05T00:30:00.000Z','2027-01-05T01:00:00.000Z']);
  assert.deepEqual(futureTimes(['2027-01-04T01:30:00Z','2027-01-04T02:00:00Z'],1),['2027-01-04T02:30:00.000Z']);
  assert.deepEqual(futureTimes(['2027-01-04T02:00:00Z','2027-01-04T02:00:00Z'],1),[]);
});

test('30 minute forecast requires adjacent intraday observations rather than daily sparse frames',()=>{
  const now=Date.parse('2026-12-24T07:00:00Z'),input=demoInput(now,18);
  const sparse=structuredClone(input);sparse.comparison.frames=sparse.comparison.frames.filter(f=>f.at.slice(11,16)==='06:00');
  const h=readSiteFile(sparse,{now}).holdings[0];
  assert.equal(h.series.length,18);assert.equal(forecastBand(h.series,{horizon:13,cadence:'30min'}),null);
  const dense=readSiteFile(input,{now}).holdings[0].series,fc=forecastBand(dense,{horizon:13,cadence:'30min'});
  assert.ok(fc&&fc.samples>=10);assert.equal(fc.center.length,14);
  assert.equal(fc.center[1].t,'2026-12-24T00:30:00.000Z');assert.equal(fc.center.at(-1).t,'2026-12-24T06:30:00.000Z');
  const recent=[...dense.slice(-30),{t:'2027-01-04T01:30:00Z',v:dense.at(-1).v}];
  assert.equal(forecastBand(recent,{cadence:'30min'}),null,'old intraday volatility is not relabelled as a fresh forecast');
  const bars=Array.from({length:13},(_,i)=>({t:new Date(Date.parse('2026-12-30T00:30:00Z')+i*1800000).toISOString(),v:10000+(i%2)*100+i}));
  const late=forecastBand(bars,{cadence:'30min',horizon:13});
  assert.equal(late.samples,12);assert.equal(late.center[1].t,'2027-01-04T01:30:00.000Z');
  assert.equal(late.center.at(-1).t,'2027-01-05T01:00:00.000Z');
  const broken=bars.filter((_,i)=>i!==6);assert.equal(forecastBand(broken,{cadence:'30min'}).samples,10);
  const hole=[...dense.slice(-30,-4),dense.at(-1)];assert.equal(forecastBand(hole,{cadence:'30min'}),null,'a long missing tail cannot be forecast as current');
});

test('imported exceptional session calendars guide both account and holding forecasts',()=>{
 const at=(day,t)=>day+'T'+t+':00+09:00',sym='900001';
 function build(close,lastMark,closedTomorrow=false){
   const firstDay='2025-12-01',secondDay='2025-12-02';
   const calendar={[firstDay]:{open:'09:00',close:'15:30'},[secondDay]:{open:'10:00',close},...(closedTomorrow?{'2025-12-03':null}:{})};
   const frames=Object.entries(calendar).filter(([,s])=>s).flatMap(([day,hours],d)=>{
     const first=Date.parse(at(day,hours.open)),end=Date.parse(at(day,d?lastMark:hours.close));
     return Array.from({length:(end-first)/1800000},(_,i)=>({at:new Date(first+i*1800000).toISOString(),quotes:{[sym]:{open:10000,close:10000+d*100+i*10+(i%2?80:-60),openVolume:100000,halted:false,corporateAction:false}}}));
   });
   const checkedAt=at(secondDay,lastMark);
   return readSiteFile({version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol:sym,route:'skip',currentBps:800,sector:'가상',quoteAt:checkedAt}],
     comparison:{symbols:[sym],initialKrw:1000000,initialWeights:{[sym]:800},feeBps:0,slippageBps:0,sellTaxBps:{[sym]:0},participationBps:100,calendar,frames}},{now:Date.parse(checkedAt)});
 }
 for(const [close,lastMark,closedTomorrow,expected] of [
   ['13:00','13:00',false,['2025-12-03T00:30:00.000Z','2025-12-03T01:00:00.000Z']],
   ['13:00','13:00',true,['2025-12-04T00:30:00.000Z','2025-12-04T01:00:00.000Z']],
   ['16:30','15:30',false,['2025-12-02T07:00:00.000Z','2025-12-02T07:30:00.000Z']]
 ]){
   const v=build(close,lastMark,closedTomorrow);assert.equal(v.valued,true);
   for(const points of [v.history,v.holdings[0].series]){
     const forecast=forecastBand(points,{horizon:13,cadence:'30min',calendar:v.valuationCalendar});assert.ok(forecast);
     assert.deepEqual(forecast.center.slice(1,3).map(p=>p.t),expected);
     assert.equal(forecast.center.length,14);assert.ok(forecast.samples>=10);
   }
 }
});
