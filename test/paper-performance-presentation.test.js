import test from 'node:test';
import assert from 'node:assert/strict';
import {runComparison} from '../public/comparison.js';
import {paperPerformancePresentation} from '../public/performance-attribution.js';

const stamp=time=>'2026-12-04T'+time+':00.000Z', symbol='999001';
const q=(open,close,openVolume=100000)=>({open,close,openVolume,halted:false,corporateAction:false});
const frame=(time,quote,more={})=>({at:stamp(time),quotes:quote?{[symbol]:quote}:{},...more});
function paper(frames,overrides={}) {
  const config={symbols:[symbol],initialKrw:50_000_000,feeBps:0,slippageBps:0,
    sellTaxBps:{[symbol]:0},participationBps:100,frames,...overrides};
  return runComparison(config,config.symbols,true);
}
const display=(comparison,now='01:32')=>paperPerformancePresentation(comparison,comparison?.strategies.ai,
  {now:Date.parse(stamp(now))});

test('missing and unfilled opening receipts are not an intentional zero-return cash strategy',()=>{
  assert.deepEqual(display(null),{openingUnverified:false,explicitCash:false,
    canShowValuation:false,valuationGap:false,historical:false,at:null});
  for(const [slot,now,status] of [['00:00','01:32','pending'],['06:00','06:31','unfilled']]){
    const comparison=paper([frame(slot,q(10000,20000,null))]);
    assert.equal(comparison.initialStatus,status);
    assert.equal(comparison.strategies.ai.equity,50_000_000);
    assert.equal(comparison.strategies.ai.netReturn,0);
    assert.deepEqual(display(comparison,now),{openingUnverified:true,explicitCash:false,
      canShowValuation:false,valuationGap:false,historical:false,at:null});
  }
  const cash=paper([frame('01:00',null)],{symbols:[],initialWeights:{},sellTaxBps:{}});
  assert.deepEqual(display(cash),{openingUnverified:false,explicitCash:true,canShowValuation:true,
    valuationGap:false,historical:false,at:stamp('01:30')});
  assert.equal(cash.strategies.ai.netReturn,0);
  assert.equal(cash.strategies.ai.drawdown,0);
});

test('a historical common valuation remains exact and distinct from subsequent simulated fills and cash',()=>{
  const comparison=paper([
    frame('00:00',q(10000,10000),{decidedAt:stamp('00:31'),ai:{[symbol]:0}}),
    frame('01:00',q(20000,undefined)),
  ]);
  const ai=comparison.strategies.ai;
  assert.equal(ai.equity,50_000_000);
  assert.equal(ai.cash,54_000_000);
  assert.equal(ai.fills.at(-1).at,stamp('01:00'));
  assert.equal(ai.fills.length,2);
  assert.deepEqual(display(comparison),{openingUnverified:false,explicitCash:false,
    canShowValuation:true,valuationGap:true,historical:true,at:stamp('00:30')});
});

test('a fully aligned current mark keeps observed performance and becomes historical only as it ages',()=>{
  const aligned=paper([frame('01:00',q(10000,20000))]);
  const ai=aligned.strategies.ai;
  assert.equal(ai.equity,54_000_000);
  assert.equal(display(aligned).historical,false);
  assert.equal(display(aligned,'02:00').historical,true);
  assert.equal(display(aligned,'02:00').at,stamp('01:30'));
  assert.equal(display(aligned,'01:29').canShowValuation,false);
  const mismatched={...ai,equity:ai.equity+1};
  assert.equal(paperPerformancePresentation(aligned,mismatched,
    {now:Date.parse(stamp('01:32'))}).canShowValuation,false);
});
