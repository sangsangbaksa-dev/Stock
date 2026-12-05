import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {recordDecision} from '../lib/decision-audit.js';

const stamp='2026-12-04T00:32:00.000Z', quoteAt='2026-12-04T00:30:00.000Z', now=new Date('2026-12-04T00:36:00.000Z');
const symbols=['005930','000660','010100','010200','010300'];
function base(weights=[1000,1000,1500,1500,1500],sameIndustry=false){
  return {checkedAt:stamp,rows:symbols.map((symbol,i)=>({symbol,quoteAt,route:'skip',
    currentBps:weights[i],sector:sameIndustry&&i<2?'반도체 '+(i?' ':''):'업종 '+i}))};
}
function result(draft,i,targetBps,claimId){
  return {...draft,claimId,rows:draft.rows.map((row,j)=>i===j?{...row,route:'debate',targetBps}:row)};
}
const receipt=(claimId,index,packetHash='a'.repeat(64))=>({claimId,packetHash,claimedSymbols:[symbols[index]]});
const install=(folder,value,approval,time=now)=>recordDecision(folder,value,time,{freshOnly:true,claimScoped:true,beforeRecord:async()=>approval});
async function ledgerEntries(folder){
  const names=await readdir(folder);
  assert.ok(names.every(name=>name.endsWith('.json')||name==='.decision-lock.sqlite'||/^\.round-.*Z$/.test(name)),
    'a normal run should not leave temporary ledger or journal files');
  return names.filter(name=>name.endsWith('.json'));
}
async function directory(t){
  const dir=await mkdtemp(join(tmpdir(),'stock-claim-ledger-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('separate claim entries preserve distinct same-round decisions and remain idempotent',async t=>{
  const dir=await directory(t),draft=base();
  const a=result(draft,0,1250,'100-1'),b=result(draft,1,1250,'100-2');
  const fa=await install(dir,a,receipt(a.claimId,0));
  const fb=await install(dir,b,receipt(b.claimId,1));
  assert.notEqual(fa,fb);
  assert.equal(JSON.parse(await readFile(fa,'utf8')).result.rows[0].targetBps,1250);
  assert.deepEqual(JSON.parse(await readFile(fb,'utf8')).claimedSymbols,[symbols[1]]);
  assert.equal(await install(dir,b,receipt(b.claimId,1),new Date('2026-12-05T00:36:00.000Z')),fb);
  await assert.rejects(install(dir,result(draft,1,1400,b.claimId),receipt(b.claimId,1)),/이미 다른 판정/);
  await assert.rejects(install(dir,result(draft,1,1450,'100-3'),receipt('100-3',1)),/겹치거나 다릅니다/);
  await assert.rejects(install(dir,result(draft,2,1450,'100-3'),receipt('100-3',2,'b'.repeat(64))),/겹치거나 다릅니다/);
  assert.equal((await ledgerEntries(dir)).length,2);
});

test('aggregate ledger rejects two locally admissible proposals that exceed combined risk',async t=>{
  const dir=await directory(t),draft=base([1100,1100,1000,1000,1000],true);
  await install(dir,result(draft,0,1800,'100-1'),receipt('100-1',0));
  await assert.rejects(install(dir,result(draft,1,1800,'100-2'),receipt('100-2',1)),/업종 30%/);
  assert.equal((await ledgerEntries(dir)).length,1);
});
test('a paired cut cannot fund other separate proposals in the adverse subset',async t=>{
  const dir=await directory(t),draft=base([1000,1000,2000,1800,1400]);
  await install(dir,result(draft,2,1750,'100-1'),receipt('100-1',2));
  await install(dir,result(draft,0,1450,'100-2'),receipt('100-2',0));
  // Both new entries together would spend 8100 without the cut, even though union spends 7850.
  await assert.rejects(install(dir,result(draft,1,1450,'100-3'),receipt('100-3',1)),/현금/);
  assert.equal((await ledgerEntries(dir)).length,2);
});
test('a prior single-file round is replayable but cannot take a late append',async t=>{
  const dir=await directory(t), first=result(base(),0,1250,'100-1');
  const original=await recordDecision(dir,first,now,{freshOnly:true});
  assert.equal(await install(dir,first,receipt(first.claimId,0)),original);
  await assert.rejects(install(dir,result(base(),1,1250,'100-2'),receipt('100-2',1)),/이미 다른 판정/);
  assert.equal((await ledgerEntries(dir)).length,1);
});
