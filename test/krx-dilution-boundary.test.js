import test from 'node:test';
import assert from 'node:assert/strict';
import {krxDilutionStatus,krxDilutionLabel} from '../public/krx-dilution-guard.js';
const history=(...shares)=>shares.map((n,i)=>({day:'2026-12-'+(21+i),shares:n}));
const status=(...shares)=>krxDilutionStatus({history:history(...shares),day:'2026-12-'+(20+shares.length)});
test('1% threshold uses the exact ratio rather than the rounded display bps',()=>{
 assert.equal(status(100000,100996).status,'partial');
 const boundary=status(100000,101000);assert.equal(boundary.status,'dilution');assert.equal(boundary.riseBps,100);
 assert.equal(status(100000,100999).status,'partial');
 const high=Number.MAX_SAFE_INTEGER-10000000;assert.equal(status(high,high+9999999).status,'partial');
});
test('confirmed event retains the exact event-day increase even after a later share decrease',()=>{
 const s=status(100000,102000,90000);assert.equal(s.status,'dilution');assert.equal(s.date,'2026-12-22');assert.equal(s.riseBps,200);
 assert.equal(s.previousDay,'2026-12-21');assert.match(krxDilutionLabel(s),/2026-12-22.*\+2\.0%.*2026-12-21/);
 const old={status:'dilution',source:'shares',date:'2026-12-22',riseBps:-1000};assert.doesNotMatch(krxDilutionLabel(old),/\+-|전 기록 대비/);
});
test('invalid calendar dates, conflicting same-day shares and duplicate flat samples do not create false evidence',()=>{
 assert.equal(krxDilutionStatus({day:'2026-12-23',filings:[{publishedDate:'2026-11-31',title:'전환청구권행사'}]}).status,'unknown');
 assert.equal(krxDilutionStatus({day:'2026-12-23',history:[...history(100000,100000,100000),{day:'2026-12-22',shares:200000}]}).status,'unknown');
 const duplicate=krxDilutionStatus({day:'2026-12-23',history:[...history(100000,100000,100000),{day:'2026-12-22',shares:100000}]});
 assert.deepEqual(duplicate,{status:'partial',sessions:2});
});

test('share counts from different market-master units are never compared as a dilution event',()=>{
 const a={day:'2026-12-21',shares:1000,market:'KOSDAQ'},b={day:'2026-12-22',shares:1_000_000,market:'KOSPI'};
 assert.deepEqual(krxDilutionStatus({day:b.day,history:[a,b]}),{status:'partial',sessions:0});
 const c={day:'2026-12-23',shares:1_020_000,market:'KOSPI'};
 const result=krxDilutionStatus({day:c.day,history:[a,b,c]});
 assert.equal(result.status,'dilution');assert.equal(result.date,c.day);assert.equal(result.riseBps,200);
 assert.deepEqual(krxDilutionStatus({day:b.day,history:[{day:a.day,shares:a.shares},b]}),{status:'partial',sessions:0});
});
test('local master snapshot retains market identity and rejects an invalid or conflicting input',async()=>{
 const {mkdtemp,readFile,rm}=await import('node:fs/promises'),{join}=await import('node:path'),{tmpdir}=await import('node:os');
 const {saveKrxShareSnapshot,loadKrxDilutionStates,loadKrxDilutionWatch}=await import('../lib/krx-share-history.js');
 const root=await mkdtemp(join(tmpdir(),'krx-dilution-fixture-'));
 try{
  const symbol='005930',dates=day=>({KOSPI:day,KOSDAQ:day}),row=(market,listedShares)=>({symbol,market,listedShares});
  await saveKrxShareSnapshot(root,dates('2026-12-21'),[row('KOSDAQ',1000)]);
  await saveKrxShareSnapshot(root,dates('2026-12-22'),[row('KOSPI',1_000_000)]);
  assert.deepEqual((await loadKrxDilutionStates(root,'2026-12-22',[symbol]))[symbol],{status:'partial',sessions:0});
  const saved=await readFile(join(root,'shares','2026-12-22.json'),'utf8');
  assert.equal(await saveKrxShareSnapshot(root,dates('2026-12-22'),[row('KOSPI',1_000_000),row('KOSDAQ',1000)]),null);
  assert.equal(await readFile(join(root,'shares','2026-12-22.json'),'utf8'),saved);
  assert.equal(await saveKrxShareSnapshot(root,dates('2026-11-31'),[row('KOSPI',1000)]),null);
  assert.deepEqual(await loadKrxDilutionStates(root,'2026-99-99',[symbol]),{});
  assert.deepEqual(await loadKrxDilutionWatch(root,'2026-99-99'),{status:'unknown'});
 }finally{await rm(root,{recursive:true,force:true});}
});
