import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {saveKrxSharedResponse,readKrxLatestSharedResponse} from '../lib/krx-shared-response.js';
import {beginKrxDispatchProvenance} from '../lib/krx-dispatch-provenance.js';
import {krxBarMs} from '../public/trade-case.js';

const clock=new Date('2026-12-04T05:42:00.000Z');
const latest=Math.floor(+clock/krxBarMs);
const makeTrace=(slot,reply=[])=>{
  let wall=slot*krxBarMs;
  const trace=beginKrxDispatchProvenance('claude-sonnet-5-5',{operatorMemo:'unpublished memo'},
    {wall:()=>wall,monotonic:()=>wall-slot*krxBarMs});
  wall+=1000;
  return trace.complete(reply);
};
const sample=(slot,revision)=>({slot,instruction:{revision,memoIncluded:true,ignored:'never save this'},trace:makeTrace(slot)});

test('distinct slot receipts are monotonic and no replacement or prompt content is stored',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-local-shared-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.deepEqual(await readKrxLatestSharedResponse(root,clock),{state:'none-recent',windowDays:7});
  assert.equal(await saveKrxSharedResponse(root,sample(latest,'latest-a')),true);
  assert.equal(await saveKrxSharedResponse(root,sample(latest-1,'earlier')),true);
  assert.equal(await saveKrxSharedResponse(root,sample(latest,'latest-b')),false);
  const result=await readKrxLatestSharedResponse(root,clock);
  assert.equal(result.state,'stored-response');
  assert.equal(result.record.revision,'latest-a');
  assert.equal(result.record.responseCount,0);
  assert.doesNotMatch(JSON.stringify(result),/memo"|unpublished|never save|Sha256/);
  assert.equal(await saveKrxSharedResponse(root,{...sample(latest-2,'unproven'),trace:makeTrace(latest)}),false);
  assert.equal((await readKrxLatestSharedResponse(root,new Date(+clock+8*86400_000))).state,'none-recent');
});

test('a corrupted current receipt never masquerades as an older successful response',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-local-shared-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal(await saveKrxSharedResponse(root,sample(latest-1,'older')),true);
  await writeFile(join(root,'shared-command-responses','slot-'+latest+'.json'),'corrupted');
  assert.deepEqual(await readKrxLatestSharedResponse(root,clock),{state:'unavailable'});
});
