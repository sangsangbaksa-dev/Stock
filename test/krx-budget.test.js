import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {budgetPlan,budgetTier,observedUsage,dailyUsage} from '../public/krx-budget.js';
import {claimKrxBudget,checkKrxBudgetClaim,readKrxBudgetStatus,startKrxManualUrgent} from '../lib/krx-budget-store.js';

import {krxEntryPolicy} from '../lib/krx-universe.js';
import {priceOrigin} from '../public/trade-case.js';
import {runKrxScreenedAutomatic} from '../lib/krx-auto.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {krxSessionWindow} from '../lib/krx-feed.js';

const now=new Date('2026-12-03T00:33:00Z');
const observed={checkedAt:'2026-12-03T00:32:00Z',sessionPct:10,weeklyPct:30,fableWeeklyPct:40,usedToday:0};
const positions=Object.fromEntries(Array.from({length:5},(_,i)=>[String(100007+i),700]));
const install=folder=>writeFile(join(folder,'positions.json'),JSON.stringify(positions));
function packet(at='2026-12-03T00:32:00Z') {
  const symbols=Array.from({length:12},(_,i)=>String(i+100000));
  const quoteAt=new Date(Math.floor(Date.parse(at)/1800000)*1800000).toISOString();
  return {mode:'full',reviewPolicy:4,budgetPolicy:'subscription-local-v4',review:symbols,
    portfolioBaseline:{version:1,source:'configured',symbols:Object.keys(positions)},
    roundTripCostBps:Object.fromEntries(symbols.map(s=>[s,30])),
    facts:symbols.map(symbol=>({symbol,fresh:true,move:.02})),
    daily:symbols.map(symbol=>({symbol,sessions:20})),
    draft:{market:'KRX',state:'complete',checkedAt:at,rows:symbols.map((symbol,i)=>({symbol,route:i<3?'urgent':'skip',trigger:i<3?'price':null,currentBps:i>6?700:0,quoteAt}))}};
}

test('unknown, stale and near-exhausted usage do not start a full review',()=>{
  assert.equal(budgetTier(null,now).tier,'observe');
  assert.deepEqual(budgetTier({...observed,fableWeeklyPct:null},now).fableStage,{allowed:false,state:'unverified'});
  assert.equal(budgetTier(observed,new Date('2026-12-03T00:52:01Z')).tier,'observe');
  assert.equal(budgetTier({...observed,weeklyPct:85},now).tier,'observe');
  assert.equal(budgetTier({...observed,fableWeeklyPct:60},now).tier,'normal');
  assert.deepEqual(budgetPlan(packet(),{...observed,usedToday:10},now,'full').symbols,[]);
  assert.equal(budgetPlan(packet(),{...observed,usedToday:10},now,'urgent').symbols.length,0);
});
test('Fable-only limits do not suppress funded confirmed Opus or Sonnet reviews',()=>{
  for (const fableWeeklyPct of [null,80,99]) {
    const value={...observed,fableWeeklyPct};
    assert.equal(budgetTier(value,now).fableStage.allowed,false);
    assert.equal(budgetPlan(packet(),value,now,'urgent',{automatic:true}).symbols.length,1);
    assert.ok(budgetPlan(packet(),value,now,'full',{automatic:true}).symbols.length>0);
  }
  assert.equal(budgetTier(observed,now).fableStage.allowed,true);
  for (const limits of [{weeklyPct:85},{sessionPct:85},{observedBps:300}]) {
    const value={...observed,fableWeeklyPct:99,...limits};
    assert.equal(budgetTier(value,now).fableStage.allowed,false);
    assert.deepEqual(budgetPlan(packet(),value,now,'urgent',{automatic:true}).symbols,[]);
  }
});
test('full manual screening uses real cost/price data and the urgent shortlist stays capped',()=>{
  const p=packet();
  delete p.roundTripCostBps['100000'];
  assert.deepEqual(budgetPlan(p,observed,now,'full').symbols,['100007','100008','100009','100010','100011','100003','100004','100005','100006']);
  assert.deepEqual(budgetPlan(p,observed,now,'urgent').symbols,['100001']);
});
test('precise cutoffs leave an urgent reserve; urgent cannot bypass the 4.5% guard',()=>{
  const p=packet(), plan=(bps,role)=>budgetPlan(p,{...observed,observedBps:bps},now,role,{automatic:true});
  assert.equal(plan(170,'full').profile,'standard');
  assert.equal(plan(171,'full').profile,'compact');
  assert.equal(plan(171,'full').symbols.length,1);
  assert.equal(plan(210,'full').reserveBps,40);
  assert.equal(plan(211,'full').symbols.length,0);
  assert.equal(plan(250,'urgent').symbols.length,1);
  assert.equal(plan(251,'urgent').symbols.length,0);
  assert.equal(plan(450,'urgent').symbols.length,0);
  assert.equal(dailyUsage.cap,450);
  const noEvent=packet();noEvent.draft.rows=noEvent.draft.rows.map(row=>({...row,trigger:null}));
  assert.deepEqual(budgetPlan(noEvent,observed,now,'urgent',{automatic:true}).symbols,[]);
});
test('a weekly meter reset does not refund the daily allowance; stale measurements fail closed',()=>{
  const afterReset=observedUsage({observedBps:180,weeklyPct:85},2);
  assert.equal(afterReset,180);
  assert.equal(observedUsage({observedBps:afterReset,weeklyPct:2},2.13),193);
  assert.equal(budgetTier({...observed,observedBps:100},now,{lastClaimAt:'2026-12-03T00:32:00Z'}).tier,'observe');
  assert.equal(budgetTier({...observed,observedBps:100},now,{reservedBps:251}).tier,'observe');
});
test('claims are packet-bound and require fresh usage before the next claim in a slot',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'stock-budget-'));
  const usage=join(folder,'2026-12-03-usage.json');
  await install(folder);
  const p=packet(), row=p.draft.rows[7], symbol=row.symbol, day='2026-12-03', filingId='20261203000001';
  row.listingMarket='KOSPI';
  p.universe={dates:{KOSPI:day}};
  p.entryEligibility={[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}};
  p.priceEvidenceIds={[symbol]:priceOrigin(symbol)};
  p.independentEvidence={[symbol]:[{symbol,source:'OpenDART',id:'krx:opendart:'+filingId,filingId,publishedDate:day,
    observedAt:row.quoteAt,title:'합성 공시',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId}]};
  const raw=JSON.stringify(p);
  const changed={...p.draft,rows:[{...row,route:'debate',targetBps:100}]};
  try {
    await assert.rejects(checkKrxBudgetClaim(folder,raw,changed),/검토권/);
    assert.equal((await claimKrxBudget(folder,raw,'full',now)).mode,'observe');
    await writeFile(usage,JSON.stringify(observed));
    const settled=await Promise.all(Array.from({length:4},()=>claimKrxBudget(folder,raw,'full',now)));
    assert.equal(settled.filter(x=>x.mode==='claimed').length,1);
    assert.equal((await claimKrxBudget(folder,raw,'urgent',now)).mode,'observe');
    await checkKrxBudgetClaim(folder,raw,changed);
    await assert.rejects(checkKrxBudgetClaim(folder,raw+' ',changed),/검토권/);
    await assert.rejects(checkKrxBudgetClaim(folder,raw,{...changed,rows:[{...p.draft.rows[2],route:'debate'}]}),/토론 수를|벗어났습니다/);
    const later=new Date('2026-12-03T01:03:00Z');
    const p2=packet('2026-12-03T01:02:00Z'),r2=JSON.stringify(p2);
    await writeFile(usage,JSON.stringify({...observed,checkedAt:p2.draft.checkedAt}));
    const lease=await claimKrxBudget(folder,r2,'urgent',later);
    assert.equal(lease.mode,'claimed');
    const invalidPath={...p2.draft,rows:[{...p2.draft.rows[0],route:'debate'}]};
    await assert.rejects(checkKrxBudgetClaim(folder,r2,invalidPath,later),/먼저 시작/);
    assert.equal((await startKrxManualUrgent(folder,r2,lease.claimId,later)).mode,'started');
    await assert.rejects(checkKrxBudgetClaim(folder,r2,invalidPath,later),/벗어/);
  } finally { await rm(folder,{recursive:true,force:true}); }
});
test('reserves on top of observed usage even when a rounded counter does not move after a call',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'stock-budget-meter-'));
  const usage=join(folder,'2026-12-03-usage.json');
  await install(folder);
  try {
    await writeFile(usage,JSON.stringify({...observed,observedBps:171}));
    const first=await claimKrxBudget(folder,JSON.stringify(packet()),'full',now,{automatic:true});
    assert.equal(first.profile,'compact');
    assert.equal(first.protectedUsedBps,211);
    const later=new Date('2026-12-03T01:03:00Z'), raw=JSON.stringify(packet('2026-12-03T01:02:00Z'));
    await writeFile(usage,JSON.stringify({...observed,observedBps:171,checkedAt:'2026-12-03T01:02:00Z'}));
    assert.equal((await claimKrxBudget(folder,raw,'full',later,{automatic:true})).mode,'observe');
    const next=await claimKrxBudget(folder,raw,'urgent',later,{automatic:true});
    assert.equal(next.protectedUsedBps,311);
    assert.equal(next.roomBps,39);
  } finally {await rm(folder,{recursive:true,force:true});}
});
test('four balanced windows keep two later compact reviews and one urgent within 4.5%',async()=>{
  const cases=[
    {earlyUrgent:false,expected:['standard','standard','compact','compact'],usedBps:240},
    {earlyUrgent:true,expected:['standard','standard','compact','compact'],usedBps:340},
  ];
  for(const {earlyUrgent,expected,usedBps} of cases){
    const dir=await mkdtemp(join(tmpdir(),'stock-window-replay-'));
    try {
      await install(dir);
      const at=i=>new Date(Date.parse('2026-12-03T00:32:00Z')+i*60000);
      async function claim(minute,role,remaining) {
        const t=at(minute), p=packet(t.toISOString());p.remainingOrdinaryWindows=remaining;
        await writeFile(join(dir,'2026-12-03-usage.json'),JSON.stringify({...observed,checkedAt:t.toISOString()}));
        return claimKrxBudget(dir,JSON.stringify(p),role,new Date(+t+1000),{automatic:true});
      }
      const profiles=[(await claim(0,'full',3)).profile];
      if(earlyUrgent) assert.equal((await claim(30,'urgent',3)).profile,'compact');
      for(const [minute,remaining] of [[90,2],[210,1],[330,0]]){
        const item=await claim(minute,'full',remaining);
        assert.equal(item.mode,'claimed');
        profiles.push(item.profile);
      }
      assert.deepEqual(profiles,expected);
      const {readKrxBudgetStatus}=await import('../lib/krx-budget-store.js');
      const report=await readKrxBudgetStatus(dir,at(331));
      assert.deepEqual(report.claims,{full:4,urgent:Number(earlyUrgent)});
      assert.equal(report.reservedBps,usedBps);
      assert.equal(report.protectedUrgentBps,earlyUrgent?0:100);
      assert.equal(report.reservedBps+report.protectedUrgentBps+dailyUsage.meterBuffer,440);
      assert.equal(report.tier,'observe'); // Meter sample saved before the latest claim: next call waits.
    }finally{await rm(dir,{recursive:true,force:true});}
  }
});

test('future reservations do not permit exceeding the guard or manufacture urgency',()=>{
  const p=packet();p.remainingOrdinaryWindows=3;
  const exhausted={...observed,observedBps:290};
  for(const role of ['full','urgent']) assert.deepEqual(budgetPlan(p,exhausted,now,role,{automatic:true}).symbols,[]);
  const partial=budgetPlan(p,{...observed,observedBps:90},now,'full',{automatic:true});
  assert.equal(partial.profile,'compact');
  assert.equal(partial.futureCompactBps,120);
});

test('usage must be from the same KST date as well as the inclusive 20-minute interval; a UTC date change alone does not reset it',()=>{
  const at=s=>new Date(s),meter=checkedAt=>({...observed,checkedAt});
  const crossKst=budgetTier(meter('2026-12-03T14:59:59.999Z'),at('2026-12-03T15:00:00.000Z'));
  assert.equal(crossKst.tier,'observe');assert.equal(crossKst.usedBps,null);assert.equal(crossKst.roomBps,null);
  assert.equal(crossKst.fableStage.allowed,false);
  const afterUtc=at('2026-12-04T00:02:00.000Z');
  assert.equal(budgetTier(meter('2026-12-03T23:42:00.000Z'),afterUtc).tier,'normal');
  assert.equal(budgetTier(meter('2026-12-03T23:41:59.999Z'),afterUtc).tier,'observe');
  assert.equal(budgetTier(meter('2026-12-04T00:02:00.001Z'),afterUtc).tier,'observe');
});
test('scheduled quote acquisition is closed at midnight; explicit-file review cannot borrow copied prior-KST-day usage',async t=>{
  const workspace=await mkdtemp(join(tmpdir(),'krx-budget-local-date-'));t.after(()=>rm(workspace,{recursive:true,force:true}));
  const folder=join(workspace,'kr'),day='2026-12-04',at=new Date('2026-12-03T15:02:00.000Z');
  await mkdir(folder);await install(folder);
  const usagePath=join(folder,day+'-usage.json'),p=packet(at.toISOString()),file=join(folder,'provided-fixture.json');
  p.entryEligibility=Object.fromEntries(p.draft.rows.map(row=>{
    Object.assign(row,{listingMarket:'KOSPI',route:'skip',trigger:null});
    return [row.symbol,{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}];
  }));
  p.universe={dates:{KOSPI:day,KOSDAQ:day,KONEX:day}};
  Object.assign(p.draft,{version:1,reviewPolicy:p.reviewPolicy});
  const raw=JSON.stringify(p);await writeFile(file,raw);
  const copied={...observed,checkedAt:'2026-12-03T14:55:00.000Z'};
  // Both same-UTC-day and less than 20 minutes old, but this is yesterday in Korea.
  await writeFile(join(folder,'2026-12-03-usage.json'),JSON.stringify(copied));
  await writeFile(usagePath,JSON.stringify(copied));
  const previousClaims=join(folder,'2026-12-03','claims');await mkdir(previousClaims,{recursive:true});
  await writeFile(join(previousClaims,'1.json'),JSON.stringify({
    role:'urgent',automatic:true,reserveBps:350,protectedUsedBps:350,claimedAt:'2026-12-03T14:50:00.000Z',
  }));
  const preload='data:text/javascript,'+encodeURIComponent(`
    const D=Date,at=${JSON.stringify(at.toISOString())};
    globalThis.Date=class extends D{constructor(...a){super(...(a.length?a:[at]));}static now(){return D.parse(at)}};
    globalThis.fetch=()=>{throw Error('No external data allowed in this fixture')};
  `);
  const check=spawnSync(process.execPath,['--import',preload,fileURLToPath(new URL('../scripts/krx-check.mjs',import.meta.url)),'check'],
    {encoding:'utf8',timeout:5000,env:{MARKET_DESK_DIR:workspace,
      ...(process.platform==='win32'&&process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})}});
  assert.ifError(check.error);assert.equal(check.status,0,check.stderr);assert.equal(JSON.parse(check.stdout).mode,'closed');
  assert.equal(krxSessionWindow(at,{[day]:{open:'00:00',close:'15:30'}}),null);
  assert.ok(krxSessionWindow(new Date('2026-12-03T15:30:00.000Z'),{[day]:{open:'00:00',close:'15:30'}}));
  let probes=0,asks=0;
  const automatic=()=>{
    return runKrxAutoCycle({file,now:()=>at,runClaude:f=>runKrxScreenedAutomatic(folder,f,{
      now:at,clientFactory:()=>({verify(){probes++;},ask(_model,prompt){asks++;
        return prompt.rows.map(({symbol})=>({symbol,thesis:'합성 관찰',risk:'합성 위험',invalidation:'합성 조건'}));
      }})
    }),rulesOnly:()=>({mode:'observe'})});
  };
  const actual=await automatic();
  assert.equal(actual.health.state,'rules');assert.equal(probes,0);assert.equal(asks,0);
  assert.match(actual.result.reason,/20분 이내/);
  const status=await readKrxBudgetStatus(folder,at);
  assert.equal(status.tier,'observe');assert.equal(status.usedBps,null);
  assert.equal((await claimKrxBudget(folder,raw,'full',at)).mode,'observe');
  assert.deepEqual(await readdir(join(folder,day,'claims')),[]);
  // Control: newly recorded KST meter enables only a fabricated ordinary reservation
  // via this explicit file path. It is not a claim the real market opens here.
  await writeFile(usagePath,JSON.stringify({...observed,checkedAt:'2026-12-03T15:01:00.000Z'}));
  assert.equal((await automatic()).health.state,'watched');
  assert.equal(probes,1);assert.equal(asks,1);
});

test('Fable-only deep claims stop before reserving while simple model routing is unchanged',()=>{
  for(const fableWeeklyPct of [null,80]){
    const usage={...observed,fableWeeklyPct};
    const denied=budgetPlan(packet(),usage,now,'full',{requireFable:true});
    assert.deepEqual(denied.symbols,[]);
    assert.match(denied.reason,/Fable/);
    const standard=budgetPlan(packet(),usage,now,'full',{automatic:true});
    assert.ok(standard.symbols.length>0);
  }
  const deep=budgetPlan(packet(),observed,now,'full',{requireFable:true});
  assert.ok(deep.symbols.length>0);
});

test('Fable-only CLI path leaves no claim record when its allowance is unknown',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-fable-claim-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await install(folder);
  const usage=join(folder,'2026-12-03-usage.json');
  await writeFile(usage,JSON.stringify({...observed,fableWeeklyPct:null}));
  const payload=JSON.stringify(packet());
  const denied=await claimKrxBudget(folder,payload,'urgent',now,{requireFable:true});
  assert.notEqual(denied.mode,'claimed');
  assert.match(denied.reason,/Fable/);
  assert.deepEqual(await readdir(join(folder,'2026-12-03','claims')),[]);
  await writeFile(usage,JSON.stringify(observed));
  const allowed=await claimKrxBudget(folder,payload,'urgent',now,{requireFable:true});
  assert.equal(allowed.mode,'claimed');
  assert.equal(allowed.fableStage.allowed,true);
});
