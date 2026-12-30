import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runKrxAutomatic} from '../lib/krx-auto.js';
import {krxUrgentContext} from '../lib/krx-urgent-context.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';

const day='2026-12-04',start=Date.parse(day+'T09:30:00+09:00'),now=new Date(start+120000);
const quoteAt=new Date(start).toISOString(),[a,b,c]=['005930','000660','005380'];
const rows=[
  {symbol:a,currentBps:3000,sector:'반도체',sectorSource:'KRX KIND',route:'urgent',trigger:'price',quoteAt},
  {symbol:b,currentBps:1700,sector:'반도체',sectorSource:'KRX KIND',route:'skip',quoteAt},
  {symbol:c,currentBps:1200,sector:'기계',sectorSource:'KRX KIND',route:'skip',quoteAt},
];
const riskFact={symbol:a,fresh:true,move:-.05,priceShock:{move:-.20,at:quoteAt}};
const build=()=>({
  mode:'full',reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
  portfolioBaseline:{version:1,source:'configured',symbols:[a,b,c]},
  roundTripCostBps:{[a]:30,[b]:30,[c]:30},
  facts:[structuredClone(riskFact),{symbol:b,fresh:true,move:.02},{symbol:c,fresh:true,move:0}],
  daily:[a,b,c].map(symbol=>({symbol,sessions:22})),eventKeys:[a+':price:'+quoteAt],
  draft:{market:'KRX',version:1,reviewPolicy:krxReviewPolicy,state:'complete',checkedAt:now.toISOString(),rows:structuredClone(rows)},
});
async function fixture(t,packet){
  const dir=await mkdtemp(join(tmpdir(),'stock-urgent-context-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'packet.json');
  const positions=Object.fromEntries(packet.draft.rows.map(row=>[row.symbol,row.currentBps]));
  await Promise.all([
    writeFile(file,JSON.stringify(packet)),
    writeFile(join(dir,'positions.json'),JSON.stringify(positions)),
    writeFile(join(dir,day+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),
      sessionPct:10,weeklyPct:10,fableWeeklyPct:10,usedToday:0})),
  ]);
  return {dir,file};
}

test('urgent Opus receives its verified observed exposure but no sector or holding identifiers beyond the scoped ticker',async t=>{
  const {dir,file}=await fixture(t,build());
  const calls=[];
  const out=await runKrxAutomatic(dir,file,{now,clientFactory:()=>({verify(){},ask(model,payload){
    calls.push({model,payload});
    return [];
  }})});
  assert.equal(out.mode,'no-opinion');
  assert.equal(calls[0].model,'claude-opus-5-5');
  const [{symbol,riskContext}]=calls[0].payload.rows;
  assert.equal(symbol,a);
  assert.deepEqual(riskContext,{basis:'installed-weights',positionBps:3000,observedDeclineBps:2000,
    portfolioLossContributionBps:600,sectorConcentrationBps:4700});
  assert.doesNotMatch(JSON.stringify(calls[0].payload),/000660|005380|반도체|positions\.json/);
});

test('unverified industry and stale price shock cannot become inferred exposure, paper weights stay clearly labeled',()=>{
  const draft=build();
  draft.draft.rows[1].sectorSource='manual';
  const older={...riskFact,move:null,priceShock:{move:-.50,at:new Date(start-2*krxBarMs).toISOString()}};
  assert.deepEqual(krxUrgentContext(draft,older),{basis:'installed-weights',positionBps:3000,
    observedDeclineBps:null,portfolioLossContributionBps:null});
  draft.portfolioBaseline.source='paper';
  draft.paperBasket={holdings:[a,b,c].map(symbol=>({symbol,paperBps:800}))};
  assert.deepEqual(krxUrgentContext(draft,riskFact),{basis:'reference-paper-weights',positionBps:800,
    observedDeclineBps:2000,portfolioLossContributionBps:160});
  delete draft.paperBasket.holdings[1].paperBps;
  assert.equal(krxUrgentContext(draft,riskFact).positionBps,null);
});

test('an ineligible raw urgent marker does not suppress independent ordinary names or route itself through Sonnet',async t=>{
  const packet=build();
  packet.roundTripCostBps[a]=null;
  const {dir,file}=await fixture(t,packet);
  const calls=[];
  const out=await runKrxAutomatic(dir,file,{now,clientFactory:()=>({verify(){},ask(model,payload){
    calls.push({model,payload});
    return [];
  }})});
  assert.equal(out.mode,'no-opinion');
  assert.equal(calls.length,1);
  assert.equal(calls[0].model,'claude-sonnet-5-5');
  assert.deepEqual(calls[0].payload.rows.map(row=>row.symbol).sort(),[b,c].sort());
  assert.ok(calls[0].payload.rows.every(row=>!Object.hasOwn(row,'riskContext')));
});

test('an eligible urgent signal denied by already-claimed event is never sent or replaced by an ordinary call',async t=>{
  const packet=build();
  const {dir,file}=await fixture(t,packet);
  const folder=join(dir,day,'claims'),previous=start-krxBarMs;
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,previous/krxBarMs+'-1.json'),JSON.stringify({
    role:'urgent',slot:previous/krxBarMs,automatic:true,reserveBps:100,claimedAt:new Date(previous).toISOString(),
    symbols:[a],signalKeys:packet.eventKeys,
  }));
  const out=await runKrxAutomatic(dir,file,{now,clientFactory:()=>assert.fail('valid urgent must not borrow ordinary route')});
  assert.equal(out.mode,'observe');
  assert.deepEqual(out.symbols,[]);
});

test('urgent exposure joins official sector code aliases and does not infer an unverified holding',()=>{
 const packet=build();
 packet.draft.rows[0]={...packet.draft.rows[0],currentBps:1500,sector:'반도체',sectorCode:'261'};
 packet.draft.rows[1]={...packet.draft.rows[1],currentBps:1500,sector:'반도체 제조업',sectorCode:'261'};
 packet.draft.rows[2]={...packet.draft.rows[2],currentBps:1000,sector:'보험',sectorCode:'650'};
 assert.equal(krxUrgentContext(packet,riskFact).sectorConcentrationBps,3000);
 delete packet.draft.rows[1].sector;
 assert.equal(krxUrgentContext(packet,riskFact).sectorConcentrationBps,3000,'verified code alone is sufficient');
 packet.draft.rows[1].sectorSource='manual';
 assert.equal(Object.hasOwn(krxUrgentContext(packet,riskFact),'sectorConcentrationBps'),false);
 packet.draft.rows[1].sectorSource='KRX KIND';packet.draft.rows[1].sectorCode='bad code!';
 assert.equal(Object.hasOwn(krxUrgentContext(packet,riskFact),'sectorConcentrationBps'),false);
});
