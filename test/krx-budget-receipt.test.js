import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeKrxObservationBudgetReceipt as make,readKrxObservationBudgetReceipt as read} from '../lib/krx-budget-receipt.js';
import {parseKrxObservationBudgetReceipt as verify} from '../public/krx-budget-receipt.js';
const now=new Date('2026-12-04T01:41:00.000Z'), prior='2026-12-04T01:34:00.000Z',old='2026-12-04T01:03:00.000Z';
const row=(claimedAt,role,automatic)=>({claimedAt,role,automatic,slot:Math.floor(Date.parse(claimedAt)/1800000),
  reserveBps:10,protectedUsedBps:30,manualUrgency:{claimId:'PRIVATE_CLAIM'},symbols:['005930']});
const usage={checkedAt:'2026-12-04T01:39:00.000Z',sessionPct:11,weeklyPct:13,usedToday:0,account:'PRIVATE_ACCOUNT'};
test('outgoing fixed scope counts reservations but never emits raw account, claim, symbols or status text',()=>{
  const receipt=make(now,{claims:[row(old,'urgent',true),row(prior,'full',true),row(prior,'urgent',false)],usage});
  assert.deepEqual(receipt.counts,{dayAutomatic:{ordinary:1,urgent:1},slotAll:{ordinary:1,urgent:1},
    slotAutomatic:{ordinary:1,urgent:0}});
  assert.equal(receipt.guardState,'normal');assert.equal(receipt.usageRecordAt,usage.checkedAt);
  assert.doesNotMatch(JSON.stringify(receipt),/PRIVATE|005930|weeklyPct|reserveBps|slotClaims/);
  assert.deepEqual(verify(receipt,{now:+now}),receipt);
  assert.throws(()=>verify({...receipt,notAnAllowedClaim:'flag'},{now:+now}));
  assert.throws(()=>verify({claims:receipt.counts},{now:+now}));
});
test('unknown, total breaches, future meter, impossible slot subsets and timezones fail closed',()=>{
  const no=make(now);
  assert.equal(no.counts,null);assert.equal(no.guardState,'unknown');
  const excessive=make(now,{claims:[row(old,'urgent',true),row(old,'urgent',true),row(prior,'urgent',true)],usage});
  assert.equal(excessive.counts,null);assert.equal(excessive.usageRecordAt,null);
  const known=make(now,{claims:[],usage});
  assert.equal(known.counts.dayAutomatic.ordinary,0);
  for(const patch of [{slotAt:'2026-12-04T01:31:00.000Z'},{usageRecordAt:'2026-12-04T01:59:00.000Z'},
    {readAt:'2026-12-04T03:00:00.000Z'},{counts:{...known.counts,slotAutomatic:{ordinary:1,urgent:1}}}]){
    assert.throws(()=>verify({...known,...patch},{now:+now}));
  }
  assert.equal(make(new Date('2026-12-04T14:59:00.000Z')).day,'2026-12-04');
  assert.equal(make(new Date('2026-12-04T15:00:00.000Z')).day,'2026-12-05');
});
test('safe local CLI backend ignores unrelated files and will not open a linked claim or disclose its target',async t=>{
  const root=await fs.mkdtemp(join(tmpdir(),'krx-budget-receipt-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  assert.equal((await read(root,{now})).counts,null);
  const ledger=join(root,'2026-12-04','claims');await fs.mkdir(ledger,{recursive:true});
  const entry=row(prior,'full',true);
  const original=join(ledger,entry.slot+'-1.json');await fs.writeFile(original,JSON.stringify(entry));
  const meter=join(root,'2026-12-04-usage.json');await fs.writeFile(meter,JSON.stringify(usage));
  assert.equal((await read(root,{now})).counts.dayAutomatic.ordinary,1);
  assert.equal((await read(root,{now})).usageRecordAt,usage.checkedAt);
  const fake=join(root,'PRIVATE_FAKE_SOURCE');await fs.writeFile(fake,'do not read');
  await fs.link(fake,join(ledger,entry.slot+'-2.json'));
  const opened=[];
  const protectedResult=await read(root,{now,fs:{...fs,open:(p,...args)=>{opened.push(p);return fs.open(p,...args);}}});
  assert.equal(protectedResult.counts,null);
  assert.deepEqual(opened,[original]);assert.doesNotMatch(JSON.stringify(protectedResult),/PRIVATE/);
});
