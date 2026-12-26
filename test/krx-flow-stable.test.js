import test from 'node:test';
import assert from 'node:assert/strict';
import {runFlowEventStudy} from '../public/krx-flow-events.js';
import {runEdgeLab,clusteredT} from '../public/krx-edge-lab.js';
function fixture(n,variation=0){
 const dates=Array.from({length:53+n},(_,i)=>new Date(Date.UTC(2023,0,2+i)).toISOString().slice(0,10));
 const sessions=dates.map(date=>({date,marketClose:1000,symbols:{}}));
 for(let i=0;i<13+n;i++){
  const symbol=String(900001+i),event=i<12?20+i:50+i-12,high=i<12+n;
  for(let j=0;j<sessions.length;j++){
   const close=j===event+1&&high?110.01+(i>=12?(i-12)%3*variation:0):100;
   sessions[j].symbols[symbol]={open:100,close,volume:j===event?1000:100,marketCapKrw:1e9,
    netBuyKrw:{institution:(i<12?i+1:high?20:1)*1e6,foreign:0,retail:0},halted:false,corporateAction:false};
  }
 }
 return {inputKind:'synthetic',source:'constant-outcome-fixture',sessions,holdoutStart:dates[42],horizons:[1],costBps:20.3,minEvents:3,variants:[{volumeRatio:5,horizon:1,type:'institution'}]};
}
test('constant nonzero event outcomes cannot create a fictitious t statistic at different sample counts',()=>{
 for(const n of [3,10,30]){
  const direct=clusteredT(Array.from({length:n},(_,index)=>({index,netBps:980.7000000000005})));
  assert.deepEqual(direct,{t:null,days:n});
  const input=fixture(n),flow=runFlowEventStudy(input),inst=flow.verdicts.find(v=>v.type==='institution'),edge=runEdgeLab(input).results[0];
  assert.equal(inst.holdoutQ4.n,n);assert.equal(inst.holdoutQ4.tStat,null);assert.equal(inst.verdict,'not-supported');
  assert.equal(edge.holdoutN,n);assert.equal(edge.holdoutT,null);assert.equal(edge.state,'killed');assert.equal(edge.round,2);
 }
 const varying=fixture(10,0.02),flow=runFlowEventStudy(varying).verdicts.find(v=>v.type==='institution'),edge=runEdgeLab(varying).results[0];
 assert.ok(Number.isFinite(flow.holdoutQ4.tStat)&&flow.holdoutQ4.tStat>2);assert.equal(flow.verdict,'hypothesis-survives');assert.equal(edge.state,'survived');
});
