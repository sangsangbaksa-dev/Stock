import test from 'node:test';
import assert from 'node:assert/strict';
import {krxSeasonPlan,KRX_SEASON_PLAN} from '../public/krx-season.js';

const big=Array.from({length:200},(_,i)=>({market:'KOSPI',symbol:String(100000+i*10).padStart(6,'0'),name:'대형'+i,group:'ST',
  blocked:null,entryBlock:null,basePrice:50000,previousVolume:100000,marketCapEok:100000-i}));
const small=Array.from({length:120},(_,i)=>({market:'KOSDAQ',symbol:String(300000+i*10),name:'소형'+i,group:'ST',
  blocked:null,entryBlock:null,basePrice:i===0?900000:5000,previousVolume:200000,marketCapEok:500-i}));
const listings=[...big,...small,
  {market:'KOSDAQ',symbol:'400000',name:'경보',group:'ST',blocked:null,entryBlock:'시장경보 지정',basePrice:5000,previousVolume:200000,marketCapEok:100},
  {market:'KOSDAQ',symbol:'400010',name:'한산',group:'ST',blocked:null,entryBlock:null,basePrice:5000,previousVolume:1000,marketCapEok:90},
  {market:'KOSDAQ',symbol:'400015',name:'우선주',group:'ST',blocked:null,entryBlock:null,basePrice:5000,previousVolume:200000,marketCapEok:80}];

test('season plan picks only small caps outside the top 200 with enough turnover and no flags',()=>{
  const plan=krxSeasonPlan(listings,{year:2026,amountKrw:15_000_000});
  assert.equal(plan.ok,true);
  assert.equal(plan.exDate,'2026-12-29');
  assert.equal(plan.exitDate,'2027-01-14');
  assert.equal(plan.eligible,120);
  assert.equal(plan.picked,KRX_SEASON_PLAN.defaultCount);
  const picked=new Set(plan.picks.map(p=>p.symbol));
  for (const s of ['400000','400010','400015']) assert.ok(!picked.has(s));
  assert.ok(plan.picks.every(p=>p.symbol.startsWith('3')&&p.shares>=1&&p.krw<=plan.perStockKrw));
  assert.ok(plan.investedKrw<=15_000_000);
  assert.ok(plan.stressKrw<0);
  assert.equal(plan.guard,'unchecked');
  assert.equal(plan.reserve.length,KRX_SEASON_PLAN.reserve);
  assert.ok(plan.reserve.every(s=>!picked.has(s)));
});

test('season plan order is reproducible and does not depend on listing order',()=>{
  const a=krxSeasonPlan(listings,{year:2026,amountKrw:15_000_000});
  const b=krxSeasonPlan([...listings].reverse(),{year:2026,amountKrw:15_000_000});
  assert.deepEqual(a.picks.map(p=>p.symbol),b.picks.map(p=>p.symbol));
  const next=krxSeasonPlan(listings,{year:2027,amountKrw:15_000_000});
  assert.notDeepEqual(a.picks.map(p=>p.symbol),next.picks.map(p=>p.symbol));
});

test('season plan refuses baskets that were unstable in the past and stocks it cannot afford',()=>{
  assert.equal(krxSeasonPlan(listings,{year:2026,amountKrw:15_000_000,count:10}).ok,false);
  assert.equal(krxSeasonPlan(listings,{year:2026,amountKrw:0}).ok,false);
  const plan=krxSeasonPlan(listings,{year:2026,amountKrw:15_000_000,count:30});
  assert.ok(!plan.picks.some(p=>p.symbol==='300000'));
  const tight=krxSeasonPlan(listings.slice(0,230),{year:2026,amountKrw:15_000_000,count:50});
  assert.equal(tight.ok,false);
});

test('season plan is a paper sheet that never promises a dividend or an order',()=>{
  const text=krxSeasonPlan(listings,{year:2026,amountKrw:15_000_000}).notes.join(' ');
  assert.match(text,/실제 주문은 내지 않으며/);
  assert.match(text,/배당을 받으려는 계획이 아닙니다/);
  assert.match(text,/레버리지·신용·미수는 쓰지 않습니다/);
});

test('paper basket never duplicates a ticker or trusts conflicting/invalid turnover records',()=>{
  const code={...small[1],symbol:'3000A0',name:'영숫자 일반주'};
  const duplicate=small[2];
  const conflict=small[3];
  const invalid=small[4];
  const modified=[...big,...small.slice(5),code,code,duplicate,duplicate,conflict,{...conflict,basePrice:10000}, {...invalid,previousVolume:'200000'}, {...small[0],previousVolume:Infinity}];
  const p=krxSeasonPlan(modified,{year:2026,amountKrw:15_000_000,count:80});
  assert.equal(p.ok,true);
  assert.equal(p.eligible,117);
  const symbols=[...p.picks.map(x=>x.symbol),...p.reserve];
  assert.equal(new Set(symbols).size,symbols.length);
  assert.ok(!symbols.includes(conflict.symbol));
  assert.ok(!symbols.includes(invalid.symbol));
  assert.ok(p.picks.every(x=>Number.isSafeInteger(x.krw)));
  assert.deepEqual(krxSeasonPlan([...modified].reverse(),{year:2026,amountKrw:15_000_000,count:80}).picks,p.picks);
});

test('reserve substitutions respect the same per-stock affordability as primary picks',()=>{
 const options={year:2026,amountKrw:15_000_000};
 const initial=krxSeasonPlan(listings,options),symbol=initial.reserve[0];
 const changed=listings.map(r=>r.symbol===symbol?{...r,basePrice:900000}:r);
 const plan=krxSeasonPlan(changed,options);
 assert.equal(plan.ok,true);assert.deepEqual(plan.picks,initial.picks);
 assert.ok(!plan.reserve.includes(symbol));assert.ok(plan.skippedTooPricey.includes(symbol));
 assert.equal(plan.reserve.length,KRX_SEASON_PLAN.reserve);
 assert.ok(plan.reserve.every(s=>changed.find(r=>r.symbol===s).basePrice<=plan.perStockKrw));
 assert.deepEqual(plan.reserve.slice(0,-1),initial.reserve.slice(1));
});
