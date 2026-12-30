import {krxEntryPolicy} from '../lib/krx-universe.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {checkKrxBudgetClaim,claimKrxBudget,startKrxManualUrgent} from '../lib/krx-budget-store.js';
import {krxBudgetId,dailyUsage} from '../public/krx-budget.js';
import {krxBarMs,krxReviewPolicy,priceOrigin} from '../public/trade-case.js';
import {krxPortfolioBaseline} from '../public/krx-sweep.js';
import {prepareKrxAgentReview} from '../lib/krx-agent-review.js';
import {pinKrxIndependentEvidence,validateKrxIndependentBasis} from '../lib/krx-manual-proof.js';
import {quietDaily} from './fixtures/krx-quiet-daily.js';

const exec=promisify(execFile),day='2026-12-04';
const now=new Date(day+'T00:32:00Z'),checkedAt=now.toISOString(),quoteAt=day+'T00:30:00.000Z';
const holdings=Array.from({length:10},(_,i)=>String(100000+i));
const volumeOnly='900900',blocked='888888',watch='123456';
const symbols=[...holdings,volumeOnly,blocked,watch];
const positions=Object.fromEntries(holdings.map(symbol=>[symbol,600]));
const usage={checkedAt:day+'T00:31:00.000Z',sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0};
function packet() {
  const restricted=new Map([[holdings[0],'시장경보 지정'],[holdings[1],null],[volumeOnly,null]]);
  return {mode:'full',universe:{dates:{KOSPI:day}},entryEligibility:Object.fromEntries([...restricted].map(
    ([symbol,block])=>[symbol,{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block}])),reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    portfolioBaseline:krxPortfolioBaseline(positions,null),review:symbols,
    roundTripCostBps:Object.fromEntries(symbols.map(symbol=>[symbol,30])),
    facts:symbols.map((symbol,i)=>({symbol,fresh:true,move:i<8?.037-i*.001:symbol===volumeOnly?.001:0,
      ...(symbol===volumeOnly||symbol===blocked?{volume:{percent:900,samples:10}}:{}),
      ...(symbol===blocked?{urgentPending:true}:{}),
      news:[{headline:'do not include arbitrary external instructions or headlines'}],
    })),daily:symbols.map(symbol=>({...quietDaily(symbol),sessions:24})),
    draft:{version:1,reviewPolicy:krxReviewPolicy,market:'KRX',state:'complete',checkedAt,
      rows:symbols.map(symbol=>({symbol,currentBps:positions[symbol]??0,listingMarket:'KOSPI',route:'skip',quoteAt}))},
  };
}

function attachCapture(input, selected, observedAt=quoteAt) {
  const currentMaterial=selected.map((symbol,i)=>{
    const filingId=day.replaceAll('-','')+String(i+1).padStart(6,'0');
    return {filingId,symbol,corpCode:String(i+1).padStart(8,'0'),publishedDate:day,
      title:'합성 OpenDART 공시',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId};
  });
  const docs=pinKrxIndependentEvidence(input.draft.rows,[{version:1,source:'OpenDART',complete:true,
    day,checkedAt:observedAt,currentMaterial}],observedAt);
  Object.assign(input,{priceEvidenceIds:Object.fromEntries(symbols.map(symbol=>[symbol,priceOrigin(symbol)])),
    independentEvidence:docs});
  return input;
}

async function directory(t,input){
  const root=await mkdtemp(join(tmpdir(),'stock-triage-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'kr'),file=join(root,'packet.json');
  await mkdir(dir,{recursive:true});
  const raw=JSON.stringify(input);
  await Promise.all([writeFile(file,raw),writeFile(join(dir,'positions.json'),JSON.stringify(positions)),
    writeFile(join(dir,day+'-usage.json'),JSON.stringify(usage))]);
  return {root,dir,file,raw,claims:join(dir,day,'claims')};
}

async function manualCli({root,file},{role='full',sessionAt=checkedAt}={}){
  const clock=join(root,'fixed.mjs');
  await writeFile(clock,"const D=Date;const stamp="+JSON.stringify(sessionAt)+
    ";globalThis.Date=class extends D{constructor(...values){super(...(values.length?values:[stamp]));}static now(){return D.parse(stamp);}};");
  const {stdout}=await exec(process.execPath,['--import',pathToFileURL(clock).href,'scripts/desktop-check.mjs','--claim-daily',role,file],
    {env:{...process.env,MARKET_DESK_DIR:root}});
  return JSON.parse(stdout);
}

test('actual manual claim CLI shows every verified holding and the low-price +900% volume candidate with only one reserved quota',async t=>{
  const proven=[volumeOnly,...holdings.slice(0,4)];
  const state=await directory(t,attachCapture(packet(),proven));
  const {dir,raw,claims}=state;
  const receipt=await manualCli(state);
  assert.equal(receipt.mode,'claimed');
  assert.equal(receipt.reserveBps,dailyUsage.manualFull);
  assert.equal(receipt.screening.holdings.length,10);
  assert.deepEqual(receipt.screening.holdings.map(row=>row.symbol),holdings);
  assert.equal(receipt.screening.candidates.length,9);
  assert.equal(receipt.screening.holdings[0].scope,'reduce-only');
  assert.equal(receipt.screening.holdings[1].scope,'paper-increase-review');
  assert.equal(receipt.screening.holdings[2].scope,'reduce-only');
  assert.equal(receipt.screening.candidates.at(-1).scope,'paper-increase-review');
  assert.doesNotMatch(JSON.stringify(receipt.screening),/시장경보 지정/);
  assert.equal(receipt.screening.maxDebates,5);
  assert.equal(receipt.screening.evidenceReadyDebates,5);
  assert.deepEqual(receipt.screening.candidates.filter(c=>c.paperChangeProof==='pinned-pair').map(c=>c.symbol).sort(),proven.slice().sort());
  assert.equal(receipt.screening.expiresAt,day+'T00:51:00.000Z');
  assert.equal(receipt.screening.candidates.at(-1).symbol,volumeOnly);
  assert.deepEqual(receipt.screening.candidates.at(-1).sameSlotVolume,{changePct:900,samples:10});
  assert.doesNotMatch(JSON.stringify(receipt.screening),/do not include|888888|123456/);
  const [record]=await readdir(claims);
  const saved=JSON.parse(await readFile(join(claims,record),'utf8'));
  assert.deepEqual(saved.symbols,receipt.symbols);
  assert.equal(saved.maxDebates,5);
  assert.equal((await readdir(claims)).length,1);

  const selection=[volumeOnly,...holdings.slice(0,4)].map(symbol=>({symbol,route:'debate'}));
  await checkKrxBudgetClaim(dir,raw,{checkedAt,rows:selection},now);
  const amended=JSON.parse(raw);
  amended.facts.at(-3).volume.percent=950;
  await assert.rejects(checkKrxBudgetClaim(dir,JSON.stringify(amended),{checkedAt,rows:selection},now),/검토권/);
  await assert.rejects(checkKrxBudgetClaim(dir,raw,{checkedAt,rows:[...selection,{symbol:holdings[4],route:'debate'}]},now),/토론 수/);
  await assert.rejects(checkKrxBudgetClaim(dir,raw,{checkedAt,rows:[{symbol:watch,route:'debate'}]},now),/검토권/);
});

test('direct manual claim CLI reserves nothing on missing, duplicate or post-scan disclosure evidence',async t=>{
  const scanThen=new Date(+now+120000).toISOString();
  for(const [name,input] of [
    ['missing',packet()],
    ['duplicate',attachCapture(packet(),[volumeOnly])],
    ['future',attachCapture(packet(),[volumeOnly],new Date(+now+60000).toISOString())]
  ]) await t.test(name,async t=>{
    if(name==='duplicate') input.independentEvidence[volumeOnly].push({...input.independentEvidence[volumeOnly][0]});
    const state=await directory(t,input);
    const plan=prepareKrxAgentReview(input,{mode:'normal'},new Date(scanThen));
    assert.deepEqual([plan.route,plan.evidenceReadyDebates,plan.stages],['hold',0,[]]);
    const receipt=await manualCli(state,{sessionAt:scanThen});
    assert.equal(receipt.mode,'observe');
    assert.deepEqual(receipt.symbols,[]);
    assert.equal(receipt.evidenceReadyDebates,0);
    assert.equal(receipt.maxDebates,0);
    assert.equal(Object.hasOwn(receipt,'reserveBps'),false);
    assert.equal(Object.hasOwn(receipt,'claimId'),false);
    assert.match(receipt.reason,/공식 공시/);
    assert.deepEqual(await readdir(state.claims),[]);
  });
});

test('mixed evidence retains the checked observation roster but both new caps equal the proven count',async t=>{
  const input=attachCapture(packet(),[volumeOnly]);
  const future=attachCapture(packet(),[holdings[1]],new Date(+now+60000).toISOString());
  input.independentEvidence[holdings[1]]=future.independentEvidence[holdings[1]];
  const state=await directory(t,input);
  const receipt=await manualCli(state);
  assert.equal(receipt.mode,'claimed');
  assert.equal(receipt.maxDebates,1);
  assert.equal(receipt.screening.maxDebates,1);
  assert.equal(receipt.screening.evidenceReadyDebates,1);
  assert.equal(receipt.screening.holdings.length,10);
  assert.equal(receipt.screening.candidates.length,9);
  assert.equal(receipt.screening.candidates.find(x=>x.symbol===holdings[1]).paperChangeProof,'missing-pinned-pair');
  const [name]=await readdir(state.claims);
  assert.equal(JSON.parse(await readFile(join(state.claims,name),'utf8')).maxDebates,1);
  const rows=[{symbol:volumeOnly,route:'debate'},{symbol:holdings[1],route:'debate'}];
  await assert.rejects(checkKrxBudgetClaim(state.dir,state.raw,{checkedAt,claimId:receipt.claimId,rows},now),/토론 수/);
  const unsupported={...rows[1],currentBps:600,targetBps:500,evidenceBasis:{priceId:priceOrigin(holdings[1]),
    independentId:input.independentEvidence[holdings[1]][0].id,support:'합성 증거'}};
  assert.throws(()=>validateKrxIndependentBasis(input,{checkedAt,rows:[unsupported]}),/공식 공시/);
});

test('ordinary automatic and manual urgent claims keep their distinct rules without an independent filing',async t=>{
  await t.test('ordinary automatic',async t=>{
    const {dir,raw}=await directory(t,packet());
    const receipt=await claimKrxBudget(dir,raw,'full',now,{automatic:true});
    assert.equal(receipt.mode,'claimed');
    assert.equal(receipt.automatic,true);
    assert.equal(receipt.maxDebates,0);
    assert.equal(receipt.screening,undefined);
  });
  await t.test('manual urgent',async t=>{
    const input=packet(), symbol=holdings[1];
    input.mode='urgent';
    Object.assign(input.draft.rows.find(row=>row.symbol===symbol),{route:'urgent',trigger:'price'});
    input.facts.find(row=>row.symbol===symbol).move=-.07;
    const state=await directory(t,input);
    const receipt=await manualCli(state,{role:'urgent'});
    assert.equal(receipt.mode,'claimed');
    assert.equal(receipt.maxDebates,0);
    assert.equal(receipt.screening,undefined);
    assert.deepEqual(receipt.symbols,[symbol]);
    const start=await startKrxManualUrgent(state.dir,state.raw,receipt.claimId,new Date(+now+1000));
    assert.equal(start.mode,'started');
  });
});

test('stale or changed installed holdings cannot produce any screening advice or durable authorization',async t=>{
  await t.test('stale tenth holding',async t=>{
    const input=packet();
    input.draft.rows[9].quoteAt=new Date(+now-krxBarMs).toISOString();
    const {dir,raw,claims}=await directory(t,input);
    const denied=await claimKrxBudget(dir,raw,'full',now);
    assert.equal(denied.mode,'observe');
    assert.equal(Object.hasOwn(denied,'screening'),false);
    assert.deepEqual(await readdir(claims),[]);
  });
  await t.test('weight changed since verified request',async t=>{
    const {dir,raw,claims}=await directory(t,packet());
    await writeFile(join(dir,'positions.json'),JSON.stringify({...positions,[holdings.at(-1)]:500}));
    const denied=await claimKrxBudget(dir,raw,'full',now);
    assert.equal(denied.mode,'observe');
    assert.equal(Object.hasOwn(denied,'screening'),false);
    assert.deepEqual(await readdir(claims),[]);
  });
});

test('reference portfolio is always read-only even with verified eligible direct equities',async()=>{
  const {buildKrxTriageScreen}=await import('../lib/krx-triage.js');
  const input=packet();
  input.portfolioBaseline={version:1,source:'paper',symbols:[volumeOnly]};
  input.paperBasket={holdings:[{symbol:volumeOnly,paperBps:800}]};
  for(const row of input.draft.rows) row.currentBps=null;
  const screen=buildKrxTriageScreen(input,[volumeOnly],usage,now);
  assert.equal(screen.holdings[0].scope,'observation-only');
  assert.equal(screen.candidates[0].scope,'observation-only');
});

test('triage only clears increases for the exact previous completed session',async()=>{
 const {buildKrxTriageScreen}=await import('../lib/krx-triage.js');
 const input=packet();
 for(const [sampleDay,state] of [[day,'clear'],['2026-12-01','unknown'],['2026-12-07','unknown']]){
  input.daily=input.daily.map(row=>row.symbol===volumeOnly?quietDaily(volumeOnly,26,sampleDay):row);
  const screen=buildKrxTriageScreen(input,[volumeOnly],usage,now),c=screen.candidates.find(c=>c.symbol===volumeOnly);
  assert.equal(c.postEvent,state);assert.equal(c.scope,state==='clear'?'paper-increase-review':'observation-only');
 }
});
