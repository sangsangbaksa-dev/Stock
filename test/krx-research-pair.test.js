import test from 'node:test';
import assert from 'node:assert/strict';
import {compareKrxResearch,compareKrxResearchPair,packKrxResearch} from '../public/krx-research.js';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';
const metrics=(returnPct,meanStockWeightPct=65,costKrw=1000)=>({returnPct,meanStockWeightPct,costKrw,
  fills:8,paused:false,blockedRounds:0,partialRounds:0,latestCommon:true,reconciled:true});
const roster=()=>({'filtered-1':metrics(9,58,910),'matched-1':metrics(7),'filtered-2':metrics(5,60,1820),'matched-2':metrics(6,65,2000)});
const common={sessions:42,commonFrames:42,evaluated:8,skipped:0};

test('preset matched pair reports cost-sensitive reversal and exposure without attributing alpha',()=>{
  const pair=compareKrxResearchPair(roster(),common);
  assert.equal(pair.benchmark,'matched');
  assert.equal(pair.variant,'filtered');
  assert.equal(pair.costAgreement,'direction-changes');
  assert.deepEqual(pair.rows[0].values,{netGapPp:2,stockExposureGapPp:-7,costGapKrw:-90});
  assert.deepEqual(pair.rows[1].values,{netGapPp:-1,stockExposureGapPp:-5,costGapKrw:-180});
});
test('missing common dates and partial or unobserved fills never manufacture a pairwise number',()=>{
  const variants=roster();
  assert.ok(compareKrxResearchPair(variants,{...common,commonFrames:41}).rows.every(r=>r.values===null));
  variants['matched-1'].partialRounds=1;variants['filtered-2'].fills=0;
  const pair=compareKrxResearchPair(variants,common);
  assert.equal(pair.costAgreement,'insufficient');
  assert.ok(pair.rows.every(r=>r.values===null));
  assert.deepEqual(pair.rows.map(r=>r.reasons),[['execution-unverified'],['no-observed-fills']]);
});
test('the same controlled marks produce the same paired diagnostic in native and compact demo inputs',()=>{
  const sample=makeKrxResearchDemo();sample.feeBps=1;sample.slippageBps=0;
  for(const day of sample.sessions)for(const item of Object.values(day.universe))item.sellTaxBps=0;
  const direct=compareKrxResearch(sample),compact=compareKrxResearch(packKrxResearch(sample));
  assert.deepEqual(direct.paired,compact.paired);
  assert.equal(direct.status,'synthetic-only');
  assert.ok(direct.paired.rows.every(row=>row.values!==null&&row.reasons.length===0));
  for(const q of Object.values(sample.sessions[79].quotes))q.close=null;
  assert.ok(compareKrxResearch(sample).paired.rows.every(row=>row.values===null&&row.reasons.includes('incomplete-common-closes')));
});
