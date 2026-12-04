import test from 'node:test';
import assert from 'node:assert/strict';
import {downsideScenarios} from '../lib/krx-downside-scenarios.js';

test('configured 30% position at -20% risk is -6% and 3M won only in 50M won paper scenario',()=>{
  const scenarios=downsideScenarios([{symbol:'005930',currentBps:3000,sector:'반도체'},
    {symbol:'000660',currentBps:1500,sector:'반도체  '},{symbol:'005380',currentBps:1000,sector:null}],
    {capitalKrw:50_000_000});
  assert.deepEqual(scenarios.single[0],{symbol:'005930',weightPct:30,shockPct:20,portfolioLossPct:6,lossKrw:3000000});
  assert.deepEqual(scenarios.sectors,[{sector:'반도체',weightPct:45,shockPct:15,portfolioLossPct:6.75,lossKrw:3375000}]);
  assert.deepEqual(scenarios.unidentified,['005380']);
});

test('stress screen does not invent holdings or monetary losses for unverified inputs',()=>{
  assert.equal(downsideScenarios([{symbol:'005930',currentBps:null}]),null);
  assert.equal(downsideScenarios([{symbol:'005930',currentBps:6000},{symbol:'000660',currentBps:5000}]),null);
  assert.deepEqual(downsideScenarios([{symbol:'005930',currentBps:0}]).single,[]);
  assert.equal(downsideScenarios([{symbol:'005930',currentBps:1000}]).single[0].lossKrw,null);
});
