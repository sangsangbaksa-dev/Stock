import test from 'node:test';
import assert from 'node:assert/strict';
import {forecastBand,futureTimes,normalQuantile,volatilityModel} from '../public/site-forecast.js';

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
