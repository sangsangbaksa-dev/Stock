import test from 'node:test';
import assert from 'node:assert/strict';
import {runComparison} from '../public/comparison.js';
import {performanceAttribution} from '../public/performance-attribution.js';

const symbols=Array.from({length:10},(_,i)=>String(100000+i));
const table=(price,first=price)=>Object.fromEntries(symbols.map((symbol,i)=>[symbol,i===0?first:price]));
const at=clock=>'2026-12-04T'+clock+':00Z';
const run=(frames,costs={})=>runComparison({
  symbols,frames:frames.map(frame=>({openVolume:table(10_000_000),halted:table(false),corporateAction:table(false),...frame})),
  participationBps:100,initialKrw:50_000_000,feeBps:0,slippageBps:0,sellTaxBps:table(0),...costs,
},symbols,true);

test('50M to 54M initial exposure remains +8% portfolio and +8% baseline but zero model effect',()=>{
  const comparison=run([{at:at('00:00'),open:table(100),close:table(110)}]);
  assert.equal(comparison.strategies.ai.equity,54_000_000);
  assert.equal((comparison.strategies.ai.equity-comparison.initialCapital)/comparison.initialCapital,.08);
  assert.deepEqual(performanceAttribution(comparison,comparison.strategies.ai),{
    baselineReturn:.08,baselinePnl:4_000_000,aiDelta:0,aiDeltaPnl:0,appliedRounds:0,
  });
});

test('marks and costs stay paired when a model decision moves performance in either direction',()=>{
  for(const quote of [150,50]) {
    const comparison=run([
      {at:at('00:00'),open:table(100),close:table(100),decidedAt:at('00:31'),ai:table(600,2000)},
      {at:at('01:00'),open:table(100),close:table(100,quote)},
    ],{feeBps:5,slippageBps:3,sellTaxBps:table(10)});
    const {ai,equal}=comparison.strategies;
    assert.ok(ai.cost>equal.cost);
    const result=performanceAttribution(comparison,ai);
    assert.equal(result.appliedRounds,1);
    assert.equal(result.baselineReturn,(equal.equity-comparison.initialCapital)/comparison.initialCapital);
    assert.equal(result.aiDeltaPnl,ai.equity-equal.equity);
    assert.equal(result.aiDelta,result.aiDeltaPnl/comparison.initialCapital);
    assert.equal(result.baselinePnl+result.aiDeltaPnl,ai.equity-comparison.initialCapital);
    assert.equal(Math.sign(result.aiDelta),Math.sign(quote-100));
  }
});

test('unknown comparisons, unrelated account books and missing or contradictory marks are not zero returns',()=>{
  const comparison=run([{at:at('00:00'),open:table(100),close:table(110)}]);
  const {ai,equal}=comparison.strategies;
  const unavailable={baselineReturn:null,baselinePnl:null,aiDelta:null,aiDeltaPnl:null,appliedRounds:null};
  assert.deepEqual(performanceAttribution(null,ai),unavailable);
  assert.deepEqual(performanceAttribution(comparison,{...ai}),unavailable);
  assert.deepEqual(performanceAttribution({...comparison,strategies:{ai}},ai),
    {...unavailable,appliedRounds:0});
  const wrongEquity=equal.equity+1;
  const contradictory={...equal,equity:wrongEquity,history:[{t:comparison.asOf,value:wrongEquity}]};
  assert.equal(performanceAttribution({...comparison,strategies:{ai,equal:contradictory}},ai).aiDelta,null);
  assert.equal(performanceAttribution({...comparison,strategies:{ai,equal:contradictory}},ai).aiDeltaPnl,null);
});

const one='910001';
const stamp=clock=>'2026-12-07T'+clock+':00.000Z';
const row=(t,close,dec,weight)=>({at:stamp(t),quotes:{[one]:{open:800,close,openVolume:1000,halted:false,corporateAction:false}},
  ...(dec?{decidedAt:stamp(dec),ai:weight===null?null:{[one]:weight}}:{})});
const evidenceFrames=()=>[row('00:00',800,'00:31',800),row('00:30',800,'01:01',1600),row('01:00',null,'01:31',2400),
  row('01:30',null,'02:01',3000),row('02:00',null),row('02:30',832)];
const input=frames=>({market:'KRX',symbols:[one],initialKrw:100000,initialWeights:{},feeBps:0,slippageBps:0,
  sellTaxBps:{[one]:0},participationBps:100,frames});
const replay=frames=>runComparison(input(frames),[one],true);
const effect=r=>performanceAttribution(r,r.strategies.ai);

test('a shared post-fill mark covers four applications but never invents missing period returns',()=>{
  const frames=evidenceFrames(),report=replay(frames);
  assert.equal(report.observations,3);assert.equal(report.unmarkedFrames,3);
  assert.equal(report.appliedDecisions.length,4);
  assert.deepEqual(report.strategies.ai.fills.map(f=>f.units),[10,10,10,7]);
  // 37 shares gained KRW 32 each, with fees set to zero in this synthetic case.
  assert.deepEqual(effect(report),{baselineReturn:0,baselinePnl:0,aiDelta:1184/100000,aiDeltaPnl:1184,appliedRounds:4});
  assert.equal(effect(replay(frames.slice(0,-1))).aiDeltaPnl,null);
  assert.equal(effect(replay([...frames,row('03:00',null)])).aiDeltaPnl,null);
  const noop=replay([row('00:00',800,'00:31',null),row('00:30',800),row('01:00',800)]);
  assert.equal(noop.appliedDecisions[0].fills,0);assert.equal(effect(noop).appliedRounds,1);
  assert.equal(effect(noop).aiDeltaPnl,0);
  const partial=replay([row('00:00',800,'00:31',3000),row('00:30',800),row('01:00',832)]);
  assert.equal(partial.partialRounds,1);assert.equal(partial.appliedDecisions[0].fills,1);
  assert.equal(effect(partial).aiDeltaPnl,320);
});

test('a forged, duplicate, future, stale or unreconciled KRX application is not attributable',()=>{
  for(const mutate of [
    r=>r.appliedDecisions.pop(),r=>r.appliedDecisions[1]={...r.appliedDecisions[0]},
    r=>r.appliedDecisions[0].appliedAt=r.asOf,r=>r.appliedDecisions[0].decidedAt=r.appliedDecisions[0].appliedAt,
    r=>r.appliedDecisions[0].decidedAt=stamp('00:32'),r=>r.appliedDecisions[0].fills=0,
    r=>r.appliedDecisions[0].decidedAt=stamp('00:31').slice(0,19),r=>r.replayThrough=null,
    r=>r.strategies.ai.reconciled=false,r=>r.strategies.equal.valuationCurrent=false,
    r=>delete r.appliedDecisions, r=>{r.market='legacy';},
  ]){
    const r=replay(evidenceFrames());mutate(r);
    assert.equal(effect(r).aiDeltaPnl,null);assert.equal(effect(r).appliedRounds,null);
  }
});

test('a dated contribution survives a trailing gap without including its later executions',()=>{
  const report=replay([...evidenceFrames(),row('03:00',null)]);
  const ai=report.strategies.ai;
  assert.equal(performanceAttribution(report,ai).aiDeltaPnl,null);
  assert.equal(performanceAttribution(report,ai,{throughLastMark:true}).aiDeltaPnl,1184);
  const beforeFirstStockMark=replay(evidenceFrames().slice(0,5));
  assert.equal(performanceAttribution(beforeFirstStockMark,beforeFirstStockMark.strategies.ai,{throughLastMark:true}).aiDeltaPnl,null);
});
