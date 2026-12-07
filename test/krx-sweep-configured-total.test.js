import test from 'node:test';
import assert from 'node:assert/strict';
import {planKrxPortfolio} from '../public/krx-sweep.js';

const t='2026-12-07T01:00:00Z',symbols=['000001','000002','000003','000004'];
function plan(weights) {
  return planKrxPortfolio({mode:'full',portfolioBaseline:{version:1,source:'configured',symbols},
    draft:{state:'complete',checkedAt:t,rows:symbols.map((symbol,i)=>({symbol,currentBps:weights[i],quoteAt:t,
      ...(i===0?{route:'urgent',trigger:'price'}:{route:'skip'})}))},
    facts:symbols.map(symbol=>({symbol,fresh:true,move:-.02})),daily:symbols.map(symbol=>({symbol,sessions:20})),
    roundTripCostBps:Object.fromEntries(symbols.map(symbol=>[symbol,20]))});
}
test('configured holdings cannot collectively exceed a fully invested cash-only book',()=>{
  const invalid=plan([2500,2500,2500,2501]);
  assert.equal(invalid.sweep.complete,false);
  for(const route of ['urgent','ordinary','debate']) assert.deepEqual(invalid[route],[]);
});
test('100% allocation and valid concentrated holdings remain available for risk review',()=>{
  for(const weights of [[2500,2500,2500,2500],[4000,2000,2000,1999]]) {
    const valid=plan(weights);
    assert.equal(valid.sweep.complete,true);
    assert.deepEqual(valid.urgent,[symbols[0]]);
    assert.equal(valid.ordinary.length,3);
  }
});
