import test from 'node:test';
import assert from 'node:assert/strict';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';
import {compareKrxResearch,packKrxResearch,summarizeWeeklyRankIC} from '../public/krx-research.js';

function fixture(scores=[1,2,3],outcomes=[1,2,3]){
  const input=makeKrxResearchDemo(), cutoff=input.sessions.findIndex(r=>r.date===input.holdoutStart);
  const before=input.sessions[cutoff-1], after=input.sessions[cutoff];
  const names=Object.keys(before.universe).slice(0,scores.length);
  for(const [s,u] of Object.entries(before.universe))if(!names.includes(s))u.state='excluded';
  names.forEach((s,i)=>{
    input.sessions[cutoff-63].quotes[s].signalClose=100;
    before.quotes[s].signalClose=100+scores[i];
    after.quotes[s].open=100;after.quotes[s].close=100+outcomes[i];
  });
  return {input,before,after,names};
}
const result=input=>compareKrxResearch(input);
const first=input=>result(input).weeklyRankIC[0];

test('weekly rank IC: previous-close fixed cohort, tied average ranks and true zero',()=>{
  for(const [scores,outcomes,expected] of [
    [[1,2,3],[2,3,4],1], [[1,2,3],[3,2,1],-1], [[1,1,3],[1,2,3],Math.sqrt(3)/2],
    [[3,1,1],[3,2,1],Math.sqrt(3)/2], [[1,2,3,4],[2,4,1,3],0],
  ]){
    const {input,before,after,names}=fixture(scores,outcomes);
    const raw=first(input);
    assert.equal(raw.signalDate,before.date);assert.equal(raw.outcomeDate,after.date);
    assert.deepEqual([raw.eligible,raw.scorable,raw.observed],[names.length,names.length,names.length]);
    assert.deepEqual(raw.reasons,[]);assert.ok(Math.abs(raw.ic-expected)<1e-12);
    // A new outcome-day member, its future signal score and its extreme price cannot move this cohort.
    after.quotes['999999']={...after.quotes[names[0]],signalClose:500000,close:900000};
    after.universe['999999']={...after.universe[names[0]]};
    after.quotes[names[0]].signalClose=800000;
    assert.deepEqual(first(input),raw);
  }
});

test('missing outcomes or membership never shrink the original cohort to get a reported IC',()=>{
  for(const change of ['halted','action','missing-open','missing-close','missing-roster']){
    const {input,after,names}=fixture();
    const s=names[0],q=after.quotes[s];
    if(change==='halted')q.halted=true;
    if(change==='action')q.corporateAction=true;
    if(change==='missing-open')q.open=null;
    if(change==='missing-close')q.close=null;
    if(change==='missing-roster')delete after.universe[s];
    const row=first(input);
    assert.deepEqual([row.eligible,row.scorable,row.observed,row.ic],[3,3,2,null]);
    assert.deepEqual(row.reasons,['outcome-coverage']);
  }
});

test('signal coverage, constant ranks and a small cohort are unknown, not zero',()=>{
  for(const values of [[[1,1,1],[1,2,3]],[[1,2,3],[0,0,0]]]){
    const row=first(fixture(...values).input);assert.equal(row.ic,null);assert.deepEqual(row.reasons,['constant-ranks']);
  }
  const small=first(fixture([1,2],[1,2]).input);assert.equal(small.ic,null);assert.deepEqual(small.reasons,['small-cohort']);
  const {input,names}=fixture([1,2,3,4],[3,1,2,4]);input.sessions[30].quotes[names[3]].signalClose=null;
  const row=first(input);assert.deepEqual([row.eligible,row.scorable,row.observed,row.ic],[4,3,3,null]);
  assert.deepEqual(row.reasons,['signal-coverage']);
});

test('all scorable names included beyond ten; compact round-trip and synthetic labelling preserved',()=>{
  const original=makeKrxResearchDemo();
  const native=result(original), packed=result(packKrxResearch(original));
  assert.deepEqual(native,packed);assert.equal(native.status,'synthetic-only');
  assert.ok(native.weeklyRankIC.length>1);assert.ok(native.weeklyRankIC.every(r=>r.eligible===15&&r.scorable===15&&r.observed===15));
  assert.equal(new Set(native.weeklyRankIC.map(r=>r.signalDate)).size,native.weeklyRankIC.length);
});

test('weekly rank summary does not mask missing weeks or turn a zero into a positive',()=>{
  const sample=[null,.6,-.2,0,.4,null].map(ic=>({ic}));
  assert.deepEqual(summarizeWeeklyRankIC(sample),{scheduled:6,observed:4,omitted:2,positive:2,negative:1,neutral:1,median:.2});
  assert.deepEqual(summarizeWeeklyRankIC([{ic:null}]),{scheduled:1,observed:0,omitted:1,positive:0,negative:0,neutral:0,median:null});
  const r=result(makeKrxResearchDemo());
  assert.deepEqual(r.weeklyRankSummary,summarizeWeeklyRankIC(r.weeklyRankIC));
});
