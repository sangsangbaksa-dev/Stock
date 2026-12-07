import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {claimKrxBudget,checkKrxBudgetClaim,readKrxBudgetStatus,claimedKrxSignals,startKrxManualUrgent} from '../lib/krx-budget-store.js';
import {krxBudgetId,krxSlotCaps,dailyUsage} from '../public/krx-budget.js';
import {krxReviewPolicy,krxBarMs,priceOrigin} from '../public/trade-case.js';
import {krxPortfolioBaseline} from '../public/krx-sweep.js';
import {runKrxAutomatic} from '../lib/krx-auto.js';
import {krxEntryPolicy} from '../lib/krx-universe.js';

const day='2026-12-04', checkedAt=day+'T00:31:00Z', quoteAt=day+'T00:30:00Z';
const t=minutes=>new Date(day+'T00:'+String(minutes).padStart(2,'0')+':00Z');
const symbols=['100000','100001','100002','100003'];
const weights=Object.fromEntries(symbols.map(s=>[s,500]));
const slot=Math.floor(Date.parse(checkedAt)/krxBarMs);
function packet({sameNews=false,ordinary=false}={}){
  return {mode:'full',reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    portfolioBaseline:krxPortfolioBaseline(weights,null),review:symbols,
    facts:symbols.map(symbol=>({symbol,fresh:true,move:.02})),
    eventKeys:symbols.map((symbol,i)=>symbol+':'+(sameNews&&i<2?'article:shared':ordinary?'headline:test-'+i:'price:'+quoteAt)),
    daily:symbols.map(symbol=>({symbol,sessions:22})),roundTripCostBps:Object.fromEntries(symbols.map(s=>[s,25])),
    draft:{market:'KRX',version:1,reviewPolicy:krxReviewPolicy,state:'complete',checkedAt,
      rows:symbols.map(symbol=>({symbol,currentBps:weights[symbol],route:ordinary?'skip':'urgent',quoteAt,...(!ordinary?{trigger:'price'}:{})}))}};
}
async function fixture(tcase) {
  const folder=await mkdtemp(join(tmpdir(),'stock-slot-quota-'));
  tcase.after(()=>rm(folder,{recursive:true,force:true}));
  await writeFile(join(folder,'positions.json'),JSON.stringify(weights));
  const usage=(minutes,bps=0)=>writeFile(join(folder,day+'-usage.json'),JSON.stringify({checkedAt:t(minutes).toISOString(),
    sessionPct:1,weeklyPct:20,fableWeeklyPct:1,observedBps:bps}));
  return {folder,usage,claims:join(folder,day,'claims')};
}

test('two distinct manual urgent reservations really work in the same slot with a new usage reading',async tcase=>{
  const {folder,usage,claims}=await fixture(tcase);
  const raw=JSON.stringify(packet());
  await usage(31);
  const a=await claimKrxBudget(folder,raw,'urgent',t(32));
  assert.deepEqual(a.symbols,[symbols[0]]);
  const sameMeter=await claimKrxBudget(folder,raw,'urgent',t(35));
  assert.equal(sameMeter.mode,'observe');
  await usage(35);
  const b=await claimKrxBudget(folder,raw,'urgent',t(36));
  assert.deepEqual(b.symbols,[symbols[1]]);
  assert.equal(b.slot,a.slot);
  await startKrxManualUrgent(folder,raw,b.claimId,t(36));
  assert.equal(b.protectedUsedBps,2*dailyUsage.manualUrgent);
  await usage(40);
  assert.match((await claimKrxBudget(folder,raw,'urgent',t(41))).reason,/30분/);
  assert.deepEqual((await readdir(claims)).sort(),[slot+'-1.json',slot+'-2.json']);
  assert.deepEqual((await readKrxBudgetStatus(folder,t(41))).slotClaims,{full:0,urgent:2});
  assert.deepEqual((await readKrxBudgetStatus(folder,t(41))).slotCaps,krxSlotCaps);
  await checkKrxBudgetClaim(folder,raw,{checkedAt,rows:[{symbol:symbols[1],route:'urgent',currentBps:500,targetBps:600}]},t(41));
  await assert.rejects(checkKrxBudgetClaim(folder,raw,{checkedAt,rows:b.symbols.concat(a.symbols).map(symbol=>
    ({symbol,route:'urgent',currentBps:500,targetBps:600}))},t(41)),/한 검토권/);
});

test('multiple ticker reports on one urgent event are not repeatedly reserved',async tcase=>{
  const {folder,usage}=await fixture(tcase);
  const raw=JSON.stringify(packet({sameNews:true}));
  await usage(31);
  const first=await claimKrxBudget(folder,raw,'urgent',t(32));
  assert.deepEqual(first.symbols,[symbols[0]]);
  await startKrxManualUrgent(folder,raw,first.claimId,t(32));
  await usage(35);
  const second=await claimKrxBudget(folder,raw,'urgent',t(36));
  assert.deepEqual(second.symbols,[symbols[2]]);
  await startKrxManualUrgent(folder,raw,second.claimId,t(36));
  assert.deepEqual([...await claimedKrxSignals(folder,day)].sort(),[symbols[0]+':article:shared',symbols[2]+':price:'+quoteAt]);
});

test('an abandoned manual urgency expires without consuming the signal or refunding uncertain allowance',async tcase=>{
  const {folder,usage}=await fixture(tcase),raw=JSON.stringify(packet());
  await usage(31);
  const first=await claimKrxBudget(folder,raw,'urgent',t(32));
  assert.equal(first.manualUrgency.startedAt,null);
  assert.equal((await claimedKrxSignals(folder,day)).size,0);
  assert.equal((await readKrxBudgetStatus(folder,t(33))).manualUrgentReservations[0].state,'reserved');
  const result={checkedAt,rows:[{symbol:symbols[0],route:'urgent',currentBps:500,targetBps:400}]};
  await assert.rejects(checkKrxBudgetClaim(folder,raw,result,t(35)),/먼저 시작/);
  await assert.rejects(startKrxManualUrgent(folder,raw,first.claimId,t(37)),/대기 시간이 끝났습니다/);
  assert.equal((await readKrxBudgetStatus(folder,t(37))).manualUrgentReservations[0].state,'expired');
  await usage(37);
  const retry=await claimKrxBudget(folder,raw,'urgent',t(38));
  assert.deepEqual(retry.symbols,first.symbols);
  assert.equal(retry.protectedUsedBps,2*dailyUsage.manualUrgent);
  await assert.rejects(startKrxManualUrgent(folder,raw+' ',retry.claimId,t(38)),/원본 점검/);
  assert.equal((await startKrxManualUrgent(folder,raw,retry.claimId,t(38))).mode,'started');
  await assert.rejects(startKrxManualUrgent(folder,raw,retry.claimId,t(38)),/다시 시작/);
  assert.equal((await claimedKrxSignals(folder,day)).size,1);
  await checkKrxBudgetClaim(folder,raw,result,t(39));
});
test('automatic runner cannot reserve twice, and manual urgency still obeys the 4.5% protection',async tcase=>{
  const {folder,usage}=await fixture(tcase),raw=JSON.stringify(packet());
  await usage(31);
  assert.equal((await claimKrxBudget(folder,raw,'urgent',t(32),{automatic:true})).mode,'claimed');
  await usage(35,221);
  assert.match((await claimKrxBudget(folder,raw,'urgent',t(36),{automatic:true})).reason,/자동/);
  assert.equal((await claimKrxBudget(folder,raw,'urgent',t(36))).mode,'observe');
});

test('the general 30-minute ceiling is separate from the conservative daily reserve',async tcase=>{
  const {folder,usage,claims}=await fixture(tcase);
  assert.deepEqual(krxSlotCaps,{full:5,urgent:2});
  await mkdir(claims,{recursive:true});
  for(let i=1;i<=krxSlotCaps.full;i++) await writeFile(join(claims,slot+'-'+i+'.json'),JSON.stringify({
    slot,role:'full',automatic:false,claimedAt:t(31).toISOString(),reserveBps:1,symbols:[],
  }));
  await usage(35);
  const out=await claimKrxBudget(folder,JSON.stringify(packet({ordinary:true})),'full',t(36));
  assert.match(out.reason,/30분/);
});


test('an in-flight automatic run blocks an overlapping manual claim even after a meter refresh',async tcase=>{
  const {folder,usage}=await fixture(tcase),raw=JSON.stringify(packet());
  const file=join(folder,'check.json');
  await writeFile(file,raw);await usage(31);
  let complete,entered;
  const busy=new Promise(resolve=>{complete=resolve}), verifying=new Promise(resolve=>{entered=resolve});
  const run=runKrxAutomatic(folder,file,{now:t(32),clientFactory:()=>({
    async verify(){entered();await busy;},
    ask(){return [{symbol:symbols[0],thesis:'관측',risk:'위험',invalidation:'반례'}];}
  })});
  try {
    await verifying;
    await usage(32);
    assert.match((await claimKrxBudget(folder,raw,'urgent',t(36))).reason,/실행 중/);
  } finally {complete();}
  assert.equal((await run).mode,'watched');
  await usage(35);
  assert.deepEqual((await claimKrxBudget(folder,raw,'urgent',t(36))).symbols,[symbols[1]]);
});

test('ordinary same-slot work can be a manual reservation plus one nonoverlapping compact scheduled one',async tcase=>{
  const {folder,usage}=await fixture(tcase),p=packet({ordinary:true});
  p.remainingOrdinaryWindows=0;
  p.review=[...symbols];
  for(const symbol of ['100004','100005']){
    p.review.push(symbol);
    p.draft.rows.push({symbol,route:'skip',currentBps:0,quoteAt});
    p.facts.push({symbol,fresh:true,move:symbol==='100005'?0:.02});p.daily.push({symbol,sessions:22});
    p.roundTripCostBps[symbol]=25;
  }
  const symbol=symbols[0],filingId='20261204000001';
  p.draft.rows[0].listingMarket='KOSPI';
  p.universe={dates:{KOSPI:day}};
  p.entryEligibility={[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}};
  p.priceEvidenceIds={[symbol]:priceOrigin(symbol)};
  p.independentEvidence={[symbol]:[{symbol,source:'OpenDART',id:'krx:opendart:'+filingId,filingId,publishedDate:day,
    observedAt:quoteAt,title:'합성 공시',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId}]};
  const raw=JSON.stringify(p);
  await usage(31);
  const manual=await claimKrxBudget(folder,raw,'full',t(32));
  assert.equal(manual.mode,'claimed');
  assert.deepEqual(manual.symbols,[...symbols,'100004']);
  await usage(35);
  const auto=await claimKrxBudget(folder,raw,'full',t(36),{automatic:true});
  assert.equal(auto.mode,'claimed');
  assert.equal(auto.profile,'compact');
  assert.deepEqual(auto.symbols,['100005']);
  assert.ok(auto.protectedUsedBps+auto.protectedUrgentBps+dailyUsage.meterBuffer<=dailyUsage.cap);
});
