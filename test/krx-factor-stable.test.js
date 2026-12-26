import test from 'node:test';
import assert from 'node:assert/strict';
import {compareKrxResearch,packKrxResearch} from '../public/krx-research.js';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';
function fixture(vary=false){
 const input=makeKrxResearchDemo(),sessions=input.sessions.slice(0,121).map((r,i)=>{
  const universe={},quotes={};for(let k=0;k<10;k++){
   const s=String(900001+k),rank=vary&&i%10>=5?k:(k===0?1:k===1?0:k);
   universe[s]={state:'eligible',sector:'가상 '+k,sellTaxBps:0};
   quotes[s]={open:10000,close:10000+100*rank,signalClose:100000+i*(100+k*100),openVolume:100000,halted:false,corporateAction:false};
  }
  return {date:r.date,universe,quotes};
 });
 return {...input,source:'synthetic only',initialKrw:1_000_000,feeBps:1,slippageBps:1,sessions,holdoutStart:sessions[63].date};
}
test('identical weekly rank IC cannot claim significance through full validated research comparison',()=>{
 const result=compareKrxResearch(fixture()).factorCheck.factors.momentum63[1];
 assert.equal(result.all.observed,13);assert.equal(result.discovery.observed,6);assert.equal(result.confirmation.observed,7);
 assert.equal(new Set(result.rows.filter(r=>r.ic!==null).map(r=>r.ic)).size,1);
 assert.equal(result.confirmation.icStd,0);assert.equal(result.confirmation.icir,null);assert.equal(result.confirmation.tStat,null);
 assert.equal(result.pValue,null);assert.equal(result.qValue,null);assert.notEqual(result.verdict,'consistent');assert.ok(result.reasons.includes('constant-confirmation-ic'));
 const varied=compareKrxResearch(fixture(true)).factorCheck.factors.momentum63[1];
 assert.ok(varied.confirmation.icStd>0);assert.ok(Number.isFinite(varied.confirmation.tStat));assert.ok(Number.isFinite(varied.qValue));
});

test('actual opening volume is required for observed factor return and weekly rank IC, including packed input',()=>{
 const input=fixture(true),base=compareKrxResearch(input),factor=base.factorCheck.factors.momentum63[1],signal=factor.split.firstConfirmationSignal,entry=factor.rows.find(r=>r.signalDate===signal).entryDate;
 assert.equal(factor.verdict,'consistent');assert.ok(Number.isFinite(factor.pValue));assert.equal(base.weeklyRankIC.find(r=>r.signalDate===signal).observed,10);
 for(const value of [0,null,'missing']){
  const gap=structuredClone(input),quote=gap.sessions.find(r=>r.date===entry).quotes['900010'];if(value==='missing')delete quote.openVolume;else quote.openVolume=value;
  for(const raw of [gap,packKrxResearch(gap)]){
   const result=compareKrxResearch(raw),check=result.factorCheck.factors.momentum63[1],row=check.rows.find(r=>r.signalDate===signal),weekly=result.weeklyRankIC.find(r=>r.signalDate===signal);
   assert.equal(check.verdict,'insufficient');assert.equal(check.pValue,null);assert.equal(check.qValue,null);assert.equal(row.observed,9);assert.equal(row.quantileCoverage[4].observed,1);assert.equal(row.quantiles[4],null);assert.equal(row.spread,null);
   assert.equal(weekly.observed,9);assert.equal(weekly.ic,null);assert.ok(weekly.reasons.includes('outcome-coverage'));
  }
 }
 // Intermediate opens are not used when measuring a multi-session horizon.
 const longer=base.factorCheck.factors.momentum63[5],longRow=longer.rows.find(r=>r.signalDate===signal);assert.equal(longRow.observed,10);
 const mid=structuredClone(input),i=mid.sessions.findIndex(r=>r.date===entry);mid.sessions[i+1].quotes['900010'].openVolume=0;
 const same=compareKrxResearch(mid).factorCheck.factors.momentum63[5].rows.find(r=>r.signalDate===signal);assert.equal(same.observed,10);assert.deepEqual(same.quantiles,longRow.quantiles);
});
