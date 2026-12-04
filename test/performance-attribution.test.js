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
