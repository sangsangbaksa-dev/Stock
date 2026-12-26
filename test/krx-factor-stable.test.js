import test from 'node:test';
import assert from 'node:assert/strict';
import {compareKrxResearch} from '../public/krx-research.js';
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
