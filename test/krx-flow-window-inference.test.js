import test from 'node:test';import assert from 'node:assert/strict';
import {runFlowEventStudy} from '../public/krx-flow-events.js';
const date=i=>new Date(Date.UTC(2020,0,1+i)).toISOString().slice(0,10);
test('one market-wide event date cannot become thirty independent research observations',()=>{
 const sessions=Array.from({length:36},(_,i)=>({date:date(i),marketClose:100,symbols:{}}));
 for(let k=0;k<=160;k++)for(let i=0;i<sessions.length;i++){
  const discover=k<120,at=discover?20:30,event=i===at;
  const close=i===at+1?(discover?11000:k<160?10800+(k%4)*100:10000):10000;
  sessions[i].symbols[String(900001+k)]={open:10000,close,volume:event?1000:100,marketCapKrw:1e9,
   netBuyKrw:{institution:event?(discover?k+1:k<160?200:1)*1e6:0,foreign:0,retail:0},halted:false,corporateAction:false};
 }
 const out=runFlowEventStudy({inputKind:'synthetic',source:'shared-date test',sessions,holdoutStart:date(28),horizons:[1],costBps:20});
 const v=out.verdicts.find(v=>v.type==='institution');
 assert.equal(v.discoveryQ4.n,30);assert.equal(v.holdoutQ4.n,40);assert.equal(v.discoveryQ4.windows,1);assert.equal(v.holdoutQ4.windows,1);
 assert.equal(v.holdoutQ4.tStat,null);assert.equal(v.verdict,'insufficient');assert.match(v.reason,/겹치지 않는.*기간/);
 assert.ok(Math.abs(v.holdoutQ4.meanBps-930)<1e-9);
});
test('transitively overlapping multi-session outcomes form one window, while the next non-overlapping period is separate',()=>{
 const sessions=Array.from({length:64},(_,i)=>({date:date(i),marketClose:100,symbols:{}}));
 for(let k=0;k<48;k++){
  const discover=k<32,at=discover?[20,22,24,28][k%4]:[45,47,49,53][k%4];
  for(let i=0;i<sessions.length;i++){
   const strength=discover?k+1:k<44?80:1;
   sessions[i].symbols[String(910000+k)]={open:100,close:i===at+3?105+(at%5):100,volume:i===at?1000:100,marketCapKrw:1e9,
    netBuyKrw:{institution:strength*1e6,foreign:0,retail:0},halted:false,corporateAction:false};
  }
 }
 const v=runFlowEventStudy({inputKind:'synthetic',sessions,holdoutStart:date(40),horizons:[3],costBps:20,minEvents:3}).verdicts.find(v=>v.type==='institution');
 assert.equal(v.discoveryQ4.n,8);assert.equal(v.holdoutQ4.n,12);
 assert.equal(v.discoveryQ4.windows,2);assert.equal(v.holdoutQ4.windows,2);
 assert.ok(v.discoveryQ4.windowMeanBps>0&&v.holdoutQ4.windowMeanBps>0);
 assert.equal(v.verdict,'insufficient');
});
test('edge lab must not pass four mutually overlapping forward return windows',async()=>{
 const {runEdgeLab}=await import('../public/krx-edge-lab.js');
 const sessions=Array.from({length:40},(_,i)=>({date:date(i),marketClose:100,symbols:{}}));
 for(let k=0;k<17;k++)for(let i=0;i<sessions.length;i++){
  const discover=k<12,at=discover?20:30+k-12;
  sessions[i].symbols[String(900001+k)]={open:10000,close:i===at+5?(discover?11000:k<16?10800+(k-12)*100:10000):10000,volume:i===at?1000:100,marketCapKrw:1e9,
   netBuyKrw:{institution:i===at?(discover?k+1:k<16?20:1)*1e6:0,foreign:0,retail:0},halted:false,corporateAction:false};
 }
 const input={inputKind:'synthetic',sessions,holdoutStart:date(28),costBps:20,horizons:[5],minEvents:3,variants:[{volumeRatio:5,horizon:5,type:'institution'}]};
 assert.equal(runFlowEventStudy(input).verdicts[0].verdict,'insufficient');
 const r=runEdgeLab(input).results[0];assert.equal(r.holdoutN,4);assert.equal(r.holdoutDays,4);
 assert.equal(r.state,'killed');assert.equal(r.round,0);assert.equal(r.holdoutWindows,1);assert.equal(r.holdoutT,null);
});
