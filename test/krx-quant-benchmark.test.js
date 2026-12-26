import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';
import {runKrxQuantBenchmark} from '../lib/krx-quant-benchmark.js';
const fixture=()=>makeKrxResearchDemo();
const opts={symbols:Array.from({length:15},(_,i)=>String(900001+i)),pick:10};

test('covariance search uses a fixed cardinality and beats its greedy training objective',()=>{
  const r=runKrxQuantBenchmark(fixture(),opts);
  assert.ok(r.feasibleBaskets>1);
  assert.equal(r.exact.basket.length,10);
  assert.equal(r.greedy.basket.length,10);
  assert.ok(r.exact.trainingScore>=r.greedy.trainingScore-1e-14);
  assert.equal(r.comparable,true);
  assert.equal(r.exact.holdout.days,75);
  assert.deepEqual(r,runKrxQuantBenchmark(fixture(),{...opts,symbols:[...opts.symbols].reverse()}));
});

test('changing future marks and sector data cannot change either frozen training basket',()=>{
  const input=fixture(),original=runKrxQuantBenchmark(input,opts);
  for(const row of input.sessions.filter(s=>s.date>=input.holdoutStart)){
    row.quotes[original.exact.basket[0]].signalClose*=3;
    row.universe[original.exact.basket[0]].sector='미래에 바뀐 업종';
  }
  const changed=runKrxQuantBenchmark(input,opts);
  for(const k of ['exact','greedy']){
    assert.deepEqual(changed[k].basket,original[k].basket);
    assert.equal(changed[k].trainingScore,original[k].trainingScore);
  }
  assert.notEqual(changed.exact.holdout.endValueMultiple,original.exact.holdout.endValueMultiple);
});

test('one missing future mark makes the shared comparison unavailable, not backfilled',()=>{
  const input=fixture(),first=runKrxQuantBenchmark(input,opts);
  delete input.sessions.at(-1).quotes[first.exact.basket[0]];
  const r=runKrxQuantBenchmark(input,opts);
  assert.equal(r.comparable,false);
  assert.equal(r.exact.holdout,null);
  assert.equal(r.exact.missingDate,input.sessions.at(-1).date);
  assert.deepEqual(r.exact.basket,first.exact.basket);
});

test('missing decision-time data and impossible sector diversity fail closed',()=>{
  const input=fixture();
  delete input.sessions[62].quotes['900001'];
  assert.throws(()=>runKrxQuantBenchmark(input,opts),/시세/);
  const single=fixture();
  for(const s of opts.symbols)single.sessions[62].universe[s].sector=' 반도체 ';
  assert.throws(()=>runKrxQuantBenchmark(single,opts),/분산/);
});

test('research universe supports the same six-character Korean code throughout benchmark and display',async()=>{
  const input=fixture(),old=opts.symbols[0],symbol='00A001';
  for(const row of input.sessions){
    row.universe[symbol]=row.universe[old];delete row.universe[old];
    row.quotes[symbol]=row.quotes[old];delete row.quotes[old];
  }
  const options={...opts,symbols:opts.symbols.map(x=>x===old?symbol:x)};
  const result=runKrxQuantBenchmark(input,options);
  assert.equal(result.comparable,true);
  const {portfolioBenchmarkSummary}=await import('../public/research-evidence.js');
  assert.ok(portfolioBenchmarkSummary(result));
  assert.throws(()=>runKrxQuantBenchmark(input,{...opts,symbols:opts.symbols.map(x=>x===old?'ABCDEF':x)}),/종목코드/);
});

test('covariance training and frozen holdout must observe the symbol in that session roster',()=>{
  const base=runKrxQuantBenchmark(fixture(),opts),symbol=base.exact.basket[0];
  const training=fixture();delete training.sessions[0].universe[symbol];
  assert.throws(()=>runKrxQuantBenchmark(training,opts),/종목 목록.*시세/);
  const holdout=fixture();delete holdout.sessions.at(-1).universe[symbol];
  const missing=runKrxQuantBenchmark(holdout,opts);
  assert.equal(missing.comparable,false);assert.equal(missing.exact.holdout,null);
  assert.equal(missing.exact.missingDate,holdout.sessions.at(-1).date);assert.deepEqual(missing.exact.basket,base.exact.basket);
  // A present but excluded symbol is still an observed price for a frozen holding.
  const excluded=fixture();excluded.sessions.at(-1).universe[symbol].state='excluded';
  assert.equal(runKrxQuantBenchmark(excluded,opts).comparable,true);
});

test('display rejects impossible shared candidate universe and feasible subset counts',async()=>{
  const {portfolioBenchmarkSummary}=await import('../public/research-evidence.js');
  const valid=runKrxQuantBenchmark(fixture(),opts);
  assert.ok(portfolioBenchmarkSummary(valid));
  const excessive=structuredClone(valid);excessive.feasibleBaskets=999999999;
  assert.equal(portfolioBenchmarkSummary(excessive),null);
  const boundary=structuredClone(valid);boundary.feasibleBaskets=43758;
  assert.ok(portfolioBenchmarkSummary(boundary));
  boundary.feasibleBaskets++;assert.equal(portfolioBenchmarkSummary(boundary),null);
  const disjoint=structuredClone(valid);
  disjoint.exact.basket=Array.from({length:10},(_,i)=>String(910001+i));
  assert.equal(portfolioBenchmarkSummary(disjoint),null);
  const distinct=structuredClone(valid);distinct.exact.basket[0]='910001';distinct.feasibleBaskets=1;
  assert.equal(portfolioBenchmarkSummary(distinct),null);
  const unique=structuredClone(valid);unique.exact={...structuredClone(unique.greedy),name:'exact-covariance-search'};unique.feasibleBaskets=1;
  assert.ok(portfolioBenchmarkSummary(unique));
});

test('historical benchmark viewer cannot show a future 40-session evaluation',async()=>{
 const {isKrxSession}=await import('../public/krx-sessions.js'),{portfolioBenchmarkSummary}=await import('../public/research-evidence.js');
 const input=fixture(),rows=input.sessions.slice(0,103),start='2026-12-24',symbols=['900001','900004','900007'],dates=[];
 for(let t=Date.parse(start+'T00:00:00Z')-86400000;dates.length<63;t-=86400000){const d=new Date(t).toISOString().slice(0,10);if(isKrxSession(d))dates.unshift(d);}
 for(let t=Date.parse(start+'T00:00:00Z');dates.length<103;t+=86400000){const d=new Date(t).toISOString().slice(0,10);if(isKrxSession(d))dates.push(d);}
 const calendar={};for(let t=Date.parse(dates[0]+'T00:00:00Z');t<=Date.parse(dates.at(-1)+'T00:00:00Z');t+=86400000){const d=new Date(t).toISOString().slice(0,10);calendar[d]=isKrxSession(d)?{open:d==='2027-01-04'?'10:00':'09:00',close:'15:30'}:null;}
 const historical={...input,inputKind:'historical-unverified',holdoutStart:start,sessions:rows.map((r,i)=>({...r,date:dates[i]})),calendar};
 const early=Date.parse(start+'T07:30:00Z'),close=Date.parse(dates.at(-1)+'T06:30:00Z');
 assert.throws(()=>runKrxQuantBenchmark(historical,{symbols,pick:3,asOf:early}),/마감/);
 const report=runKrxQuantBenchmark(historical,{symbols,pick:3,asOf:close});
 assert.equal(report.holdoutEnd,dates.at(-1));assert.equal(report.exact.holdout.days,40);
 assert.equal(portfolioBenchmarkSummary(report,{now:early}),null);
 assert.equal(portfolioBenchmarkSummary(report,{now:close-1}),null);assert.ok(portfolioBenchmarkSummary(report,{now:close}));
 const legacy=structuredClone(report);delete legacy.holdoutEnd;delete legacy.holdoutCloseAt;
 assert.equal(portfolioBenchmarkSummary(legacy,{now:early}),null);assert.ok(portfolioBenchmarkSummary(legacy,{now:close}));
 const inflated=structuredClone(report);inflated.exact.holdout.days=inflated.greedy.holdout.days=41;assert.equal(portfolioBenchmarkSummary(inflated,{now:close}),null);
 const omitted=structuredClone(report);omitted.exact.holdout.days=omitted.greedy.holdout.days=39;assert.equal(portfolioBenchmarkSummary(omitted,{now:close}),null);
 assert.ok(portfolioBenchmarkSummary({...report,inputKind:'synthetic'},{now:early}));
});
