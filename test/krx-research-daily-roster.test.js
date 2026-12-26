import test from 'node:test';import assert from 'node:assert/strict';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';
import {compareKrxResearch,packKrxResearch} from '../public/krx-research.js';
const formats=x=>[x,JSON.parse(JSON.stringify(packKrxResearch(x)))];
test('a terminal close with no dated ticker identities cannot mark holdings or validate a return',()=>{
 const input=makeKrxResearchDemo(),base=compareKrxResearch(input),last=input.sessions.at(-1),prev=base.dailyMarks.at(-2);
 assert.equal(base.holdout.commonFrames,base.holdout.sessions);
 last.universe={};for(const q of Object.values(last.quotes))q.close*=2;
 for(const value of formats(input)){
  const out=compareKrxResearch(value);
  assert.equal(out.holdout.commonFrames,base.holdout.sessions-1);
  assert.equal(out.dailyMarks.at(-1).equities,null);
  for(const key of ['fixed-1','fixed-2']){
   const r=out.variants[key];assert.equal(r.markedAt,prev.date);assert.equal(r.latestCommon,false);assert.equal(r.unmarked,1);
   assert.equal(r.returnPct,100*(prev.equities[key]/out.initialKrw-1));
  }
  assert.equal(out.monthly.at(-1).complete,false);assert.equal(out.monthly.at(-1).returnPct['fixed-1'],null);
  assert.ok(out.paired.rows.every(row=>row.values===null&&row.reasons.includes('incomplete-common-closes')));
  assert.equal(out.variants['fixed-1'].annualSharpe,null);
 }
});
test('a dated known exclusion still supports marking existing holdings; cash-only books need no roster',()=>{
 const input=makeKrxResearchDemo(),base=compareKrxResearch(input),last=input.sessions.at(-1);
 for(const u of Object.values(last.universe))u.state='excluded';
 for(const value of formats(input)){
  const out=compareKrxResearch(value);assert.deepEqual(out.dailyMarks.at(-1),base.dailyMarks.at(-1));
  assert.equal(out.holdout.commonFrames,base.holdout.sessions);assert.equal(out.variants['fixed-1'].latestCommon,true);
 }
 const cash=makeKrxResearchDemo();for(const row of cash.sessions)for(const u of Object.values(row.universe))u.state='excluded';cash.sessions.at(-1).universe={};
 const out=compareKrxResearch(cash);assert.equal(out.holdout.commonFrames,out.holdout.sessions);assert.equal(out.variants['fixed-1'].returnPct,0);assert.equal(out.variants['fixed-1'].fills,0);
});
