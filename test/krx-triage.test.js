import {krxEntryPolicy} from '../lib/krx-universe.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {checkKrxBudgetClaim,claimKrxBudget} from '../lib/krx-budget-store.js';
import {krxBudgetId,dailyUsage} from '../public/krx-budget.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {krxPortfolioBaseline} from '../public/krx-sweep.js';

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
    })),daily:symbols.map(symbol=>({symbol,sessions:24})),
    draft:{version:1,reviewPolicy:krxReviewPolicy,market:'KRX',state:'complete',checkedAt,
      rows:symbols.map(symbol=>({symbol,currentBps:positions[symbol]??0,listingMarket:'KOSPI',route:'skip',quoteAt}))},
  };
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

test('actual manual claim CLI shows every verified holding and the low-price +900% volume candidate with only one reserved quota',async t=>{
  const {root,dir,file,raw,claims}=await directory(t,packet());
  const clock=join(root,'fixed.mjs');
  await writeFile(clock,"const D=Date;const stamp="+JSON.stringify(checkedAt)+
    ";globalThis.Date=class extends D{constructor(...values){super(...(values.length?values:[stamp]));}static now(){return D.parse(stamp);}};");
  const {stdout}=await exec(process.execPath,['--import',clock,'scripts/desktop-check.mjs','--claim-daily','full',file],
    {env:{...process.env,MARKET_DESK_DIR:root}});
  const receipt=JSON.parse(stdout);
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
  assert.equal(receipt.screening.evidenceReadyDebates,0);
  assert.ok(receipt.screening.candidates.every(c=>c.paperChangeProof==='missing-pinned-pair'));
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
