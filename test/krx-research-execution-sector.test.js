import test from 'node:test';
import assert from 'node:assert/strict';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';
import {compareKrxResearch,packKrxResearch} from '../public/krx-research.js';

const formats=input=>[input,JSON.parse(JSON.stringify(packKrxResearch(input)))];
const openingIndex=input=>input.sessions.findIndex(row=>row.date===input.holdoutStart);
const unify=row=>Object.values(row.universe).forEach((stock,i)=>{
  stock.sector=i%2?'  Ｌab  group  ':'lab GROUP'; // One normalized classification.
});

test('an effective opening reclassification limits new entries without reselecting from opening data',()=>{
  const input=makeKrxResearchDemo(),first=openingIndex(input);
  input.sessions.slice(first).forEach(unify);
  const results=formats(input).map(value=>compareKrxResearch(value));
  assert.deepEqual(results[0],results[1]);
  for(const multiplier of [1,2]){
    const fixed=results[0].variants['fixed-'+multiplier];
    // Ten names were selected at the prior close in diverse sectors. Seven
    // targets now cannot fill; they are not replaced by ex-post alternatives.
    assert.equal(fixed.fills,3);
    assert.equal(fixed.partialRounds,1);
    assert.equal(fixed.blockedRounds,0);
    assert.equal(fixed.reconciled,true);
  }
});

test('an opening split does not create candidates unavailable under the signal-date sector limit',()=>{
  const input=makeKrxResearchDemo(),first=openingIndex(input);
  unify(input.sessions[first-1]); // Opening roster reverts to five groups.
  for(const value of formats(input)){
    const out=compareKrxResearch(value);
    for(const multiplier of [1,2]){
      const fixed=out.variants['fixed-'+multiplier];
      assert.equal(fixed.fills,3);
      assert.equal(fixed.partialRounds,0);
      assert.equal(fixed.reconciled,true);
    }
  }
});

test('a later sector merger does not liquidate the existing fixed basket or rewrite prior fills',()=>{
  const input=makeKrxResearchDemo(),base=compareKrxResearch(input),first=openingIndex(input);
  input.sessions.slice(first+1).forEach(unify);
  for(const value of formats(input)){
    const out=compareKrxResearch(value);
    for(const multiplier of [1,2]){
      const key='fixed-'+multiplier;
      assert.equal(out.variants[key].fills,10);
      assert.deepEqual(out.variants[key],base.variants[key]);
    }
  }
});

test('the opening guard counts reclassified holdings left behind by partial exits',()=>{
  const input=makeKrxResearchDemo(),first=openingIndex(input);
  const next=input.sessions.findIndex((row,i)=>i>first&&new Date(row.date+'T00:00:00Z').getUTCDay()===1);
  assert.ok(next>first+1);
  const symbols=Object.keys(input.sessions[0].universe).sort();
  for(const [i,row] of input.sessions.entries()){
    if(i>=next)unify(row);
    for(const [k,s] of symbols.entries()){
      const q=row.quotes[s];
      q.open=q.close=10000;
      q.signalClose=(i===next-1&&k<5)?30000:10000+i*(1+k);
      // Opening fill: 50 shares in seven names (5..11); the global
      // ten-name cap still has three free places. Next sell one share of
      // 5..9, not their full positions;
      // existing targets cannot top up and new targets have ample capacity.
      q.openVolume=i===first?(k<12?5000:1):i===next?(k<5?150000:k<10?100:1):1;
    }
  }
  for(const value of formats(input)){
    const out=compareKrxResearch(value);
    for(const multiplier of [1,2]){
      assert.equal(out.variants['fixed-'+multiplier].fills,7);
      const momentum=out.variants['momentum-'+multiplier];
      assert.equal(momentum.fills,12,'seven entries and five partial exits, no new entrant');
      assert.ok(momentum.reconciled);
    }
  }
});
