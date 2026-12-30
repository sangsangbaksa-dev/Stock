import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {syntheticKisCycle} from '../lib/krx-kis-demo.js';
import {checkLossPeriods,reviewCashIntent} from '../lib/krx-kis-order-risk.js';
const plan={version:1,state:'plan-only',liveOrdersEnabled:false,market:'KRX-cash-stocks-only',
  capitalKrw:10000000,perStockKrw:1000000,perSectorKrw:2500000,
  stopNewPurchasesKrw:{daily:100000,weekly:500000,cumulative:1000000}};
const snapshot={day:'2026-12-28',queriedAt:'2026-12-28T01:32:00.000Z',totals:{accountValuationKrw:10000000}};
const history=s=>Object.fromEntries(Object.keys(plan.stopNewPurchasesKrw).map(k=>[k,{
  start:k==='cumulative'?'inception':k==='weekly'&&s.day==='2026-12-04'?'2026-11-30':s.day,
  asOf:s.queriedAt,complete:true,openKrw:10000000,netInKrw:0,worstLossKrw:0}]));
for(const [k,limit] of Object.entries(plan.stopNewPurchasesKrw)){
  test(k+' checks deposits, fee reserve, exact threshold and a prior breach',()=>{
    const h=history(snapshot);
    h[k].netInKrw=limit-1;
    assert.equal(checkLossPeriods(plan,snapshot,h,0),null);
    assert.equal(checkLossPeriods(plan,snapshot,h,1),k+'-stop');
    h[k].netInKrw=-1000;h[k].worstLossKrw=limit;
    assert.equal(checkLossPeriods(plan,snapshot,h,0),k+'-stop');
    h[k].complete=false;
    assert.equal(checkLossPeriods(plan,snapshot,h,0),'incomplete-loss-history');
  });
}
test('synthetic order verifies real policy shape, requires loss evidence and enforces exposure',async t=>{
  const root=await mkdtemp(join(tmpdir(),'stock-limit-test-'));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const {input}=await syntheticKisCycle(root,'buy',{cash:plan.capitalKrw});
  const h=history(input.snapshot);
  const run=p=>reviewCashIntent(input,p,h);
  assert.equal(run(plan).state,'preview');
  assert.equal(run(plan).submission,false);
  assert.equal(reviewCashIntent(input,plan).reason,'incomplete-loss-history');
  assert.equal(run({...plan,perStockKrw:1}).reason,'stock-limit');
  assert.equal(run({...plan,market:'margin'}).reason,'invalid-limits');
  assert.equal(run({...plan,liveOrdersEnabled:true}).reason,'invalid-limits');
});
