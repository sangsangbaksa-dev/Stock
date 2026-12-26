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

test('official sector code combines aliases and code-only holdings for one correlated shock',()=>{
 const rows=[
  {symbol:'900001',currentBps:2000,sector:'가상 업종 A',sectorSource:'KRX KIND',sectorCode:'99'},
  {symbol:'900002',currentBps:2000,sector:'가상 업종 별칭 B',sectorSource:'KRX KIND',sectorCode:'99'},
  {symbol:'900003',currentBps:1000,sector:null,sectorSource:'KRX KIND',sectorCode:'99'},
  {symbol:'900004',currentBps:100,sector:null,sectorSource:'manual',sectorCode:'99'}
 ];
 const options={capitalKrw:50_000_000};
 const report=downsideScenarios(rows,options);
 assert.deepEqual(report.sectors,[{sector:'가상 업종 A',weightPct:50,shockPct:15,portfolioLossPct:7.5,lossKrw:3750000}]);
 assert.deepEqual(report.unidentified,['900004']);
 assert.deepEqual(downsideScenarios([...rows].reverse(),options).sectors,report.sectors);
 assert.equal(downsideScenarios([rows[2]],options).sectors[0].sector,'업종 코드 99');
});
