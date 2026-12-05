import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,rm,writeFile,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {krxEntryPolicy} from '../lib/krx-universe.js';
import {krxReviewPolicy} from '../public/trade-case.js';
import {makeKrxPaperWeekEntryProof as make,validateKrxPaperWeekEntryProof as valid,readKrxPaperWeekEntryProof as read} from '../lib/krx-paper-week-entry-proof.js';

const day='2024-12-04',quoteAt='2024-12-04T00:30:00.000Z',checkedAt='2024-12-04T00:32:00.000Z';
const notAfter=new Date('2024-12-04T07:00:00.000Z');
const symbols=['100001','200002','03000A'],boards=['KOSPI','KOSDAQ','KONEX'];
function packet(){
  const holdings=symbols.map((symbol,i)=>({symbol,sector:'업종'+i,paperBps:800}));
  return {reviewPolicy:krxReviewPolicy,draft:{version:1,state:'complete',market:'KRX',checkedAt,reviewPolicy:krxReviewPolicy,
    rows:symbols.map((symbol,i)=>({symbol,sector:holdings[i].sector,listingMarket:boards[i],quoteAt,currentBps:800}))},
    issues:[],entryEligibility:Object.fromEntries(symbols.map((s,i)=>[s,{policy:krxEntryPolicy,market:boards[i],group:i===2?'KN':'ST',day,block:null}])),
    universe:{dates:Object.fromEntries(boards.map(m=>[m,day]))},
    paperBasket:{type:'equal-weight-paper-reference',targetHoldings:10,cashBps:7600,holdings:holdings.map(r=>({...r,vol:0.12,turnover:1e9}))},
    paperReplaySnapshot:{observedAt:'2024-12-04T00:32:49.000Z',universeAsOf:'2024-12-04T00:32:11.000Z',holdings}};
}
function input(p,seed){
  const packetBytes=Buffer.from(seed??(JSON.stringify(p)+'\n')),snapshot=structuredClone(p.paperReplaySnapshot);
  const proof={kind:'krx-paper-week-entry-proof',version:1,checkedAt:p.draft.checkedAt,packetSha256:createHash('sha256').update(packetBytes).digest('hex')};
  return {day,notAfter,packetBytes,snapshot,proof};
}
test('same-day original direct equities on all supported boards are bound and positive success value is explicit',()=>{
  const x=input(packet());assert.deepEqual(make(x),x.proof);
  const result=valid(x);assert.equal(result.kind,'krx-paper-week-entry-check');assert.deepEqual(result.symbols,symbols);
  assert.equal(result.scope,'scanner-paper-basket-only');
});
test('retaining original packet bytes matters: reformat, extra newline, empty, objects, other-day proof and invalid UTF-8 rejected',()=>{
  const p=packet(),x=input(p);
  const changed=Buffer.from(JSON.stringify(p,null,2));
  assert.throws(()=>valid({...x,packetBytes:changed}),/digest/);
  assert.throws(()=>valid({...x,packetBytes:Buffer.concat([x.packetBytes,Buffer.from('\n')])}),/digest/);
  for(const bytes of [Buffer.from(''),p])assert.throws(()=>valid({...x,packetBytes:bytes}));
  assert.throws(()=>valid({...x,day:'2024-12-05'}),/proof/);
  const bad=Buffer.from([123,34,255,34,58,49,125]);assert.throws(()=>valid({...x,packetBytes:bad,proof:{...x.proof,packetSha256:createHash('sha256').update(bad).digest('hex')}}),/bytes/);
});
test('even recomputing a matching digest cannot make a blocked, stale, unverified or derivative stock pass as clear',()=>{
  for(const delta of [
    p=>p.entryEligibility[symbols[1]].block='시장경보 지정',
    p=>p.entryEligibility[symbols[1]].block='선물',
    p=>p.entryEligibility[symbols[1]].group='EF',
    p=>p.entryEligibility[symbols[0]].group='KN',
    p=>p.entryEligibility[symbols[0]].market='KOSDAQ',
    p=>p.entryEligibility[symbols[0]].day='2024-12-03',
    p=>p.entryEligibility[symbols[0]].policy=krxEntryPolicy-1,
    p=>delete p.entryEligibility[symbols[2]].block,
    p=>delete p.entryEligibility[symbols[2]],
    p=>p.issues.push({symbol:symbols[2],issue:'시세 누락'}),
    p=>p.draft.rows[2].quoteAt='2024-12-04T00:00:00.000Z',
    p=>p.draft.rows.push({...p.draft.rows[0]}),
    p=>p.universe.dates.KONEX='2024-12-03',
  ]){
    const p=packet();delta(p);assert.throws(()=>valid(input(p)));
  }
});
test('a snapshot cannot change issue identity, roster, sector, size, order, holdings weight or captured clock',()=>{
  for(const delta of [s=>s.holdings.reverse(),s=>s.holdings[0].symbol='777777',s=>s.holdings[0].sector='새 업종',
    s=>s.holdings[0].paperBps=3000,s=>s.holdings.pop(),s=>s.holdings.push({...s.holdings[0]}),
    s=>s.observedAt='2024-12-04T00:32:48.000Z',s=>s.universeAsOf='2024-12-04T00:32:12.000Z',
    s=>s.holdings[0].targetBps=3000,s=>s.attestation='not-a-provider-signature']){
    const x=input(packet());delta(x.snapshot);assert.throws(()=>valid(x));
  }
  const p=packet();p.paperBasket.holdings.pop();assert.throws(()=>valid(input(p)),/mismatch/);
});
test('no look-ahead: capture must be after scan start, before frozen snapshot, same slot, before archive cutoff',()=>{
  for(const edit of [s=>s.universeAsOf=quoteAt,s=>s.universeAsOf='2024-12-04T00:32:50.000Z',
    s=>s.observedAt='2024-12-04T01:00:00.000Z',s=>s.observedAt='2024-12-05T01:00:00.000Z']){
    const p=packet();edit(p.paperReplaySnapshot);assert.throws(()=>valid(input(p)),/time/);
  }
  assert.throws(()=>valid({...input(packet()),notAfter:new Date('2024-12-04T00:32:48.999Z')}),/time/);
});
test('cash requires an explicitly timed empty frozen snapshot, configured empty holdings and checked zero weights; missing data is not cash',()=>{
  const empty=()=>{const p=packet();p.paperReplaySnapshot.holdings=[];p.paperBasket.holdings=[];p.paperBasket.cashBps=10000;
    p.portfolioBaseline={version:1,source:'configured',symbols:[]};for(const r of p.draft.rows)r.currentBps=0;return p;};
  assert.deepEqual(valid(input(empty())).symbols,[]);
  for(const modify of [p=>delete p.portfolioBaseline,p=>p.portfolioBaseline.source='paper',p=>p.draft.rows=[],
    p=>p.draft.rows[0].currentBps=null,p=>p.draft.rows[1].currentBps=800,p=>p.portfolioBaseline.symbols.push(symbols[0]),
    p=>p.paperBasket.cashBps=9000]){
    const p=empty();modify(p);assert.throws(()=>valid(input(p)));
  }
  const p=empty(),x=input(p);delete p.paperReplaySnapshot;const bytes=Buffer.from(JSON.stringify(p));
  assert.throws(()=>make({...x,packetBytes:bytes}),/mismatch/);
});
test('reader selects canonical slot under the KST day only and rejects directory/symlink/path substitution',async t=>{
  const root=await mkdtemp(join(tmpdir(),'paper-stock-proof-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const x=input(packet()),s={day,proof:x.proof,snapshot:x.snapshot,notAfter};
  const dir=join(root,day),file=join(dir,'0030Z.json');await mkdir(dir);await writeFile(file,x.packetBytes);
  assert.deepEqual((await read(root,s)).symbols,symbols);
  await assert.rejects(read(root,{...s,proof:{...s.proof,path:'../../some-file'}}),/proof/);
  await assert.rejects(read(root,{...s,day:'../2024-12-04'}),/proof/);
  await writeFile(file,JSON.stringify(packet(),null,2));await assert.rejects(read(root,s),/digest/);
  await rm(file);await mkdir(file);await assert.rejects(read(root,s),/archive/);
  if(process.platform!=='win32'){
    await rm(file,{recursive:true});const real=join(root,'original.json');await writeFile(real,x.packetBytes);
    await symlink(real,file);await assert.rejects(read(root,s),/archive/);
  }
});

test('same-sector aliases count together without rewriting exact legacy snapshot bytes',()=>{
  const p=packet();
  for(const [i,sector] of ['전기 전자','전기  전자','전기   전자'].entries()){
    p.paperReplaySnapshot.holdings[i].sector=sector;
    p.paperBasket.holdings[i].sector=sector;
    p.draft.rows[i].sector=i===0?'전기　전자':sector;
  }
  const legacy=input(p);
  const result=valid(legacy);
  assert.deepEqual(result.symbols,symbols);
  assert.equal(result.packetSha256,legacy.proof.packetSha256);
  assert.deepEqual(make(legacy),legacy.proof);
  legacy.snapshot.holdings[1].sector='전기 전자';
  assert.throws(()=>valid(legacy),/mismatch/);
  const symbol='000004', sector='전기    전자', add={symbol,sector,paperBps:800};
  p.paperReplaySnapshot.holdings.push(add);
  p.paperBasket.holdings.push({...add,vol:0.12,turnover:1e9});
  p.paperBasket.cashBps-=800;
  p.draft.rows.push({...p.draft.rows[0],symbol,sector});
  p.entryEligibility[symbol]={...p.entryEligibility[symbols[0]]};
  assert.throws(()=>valid(input(p)),/invalid-entry-basket/);
});
