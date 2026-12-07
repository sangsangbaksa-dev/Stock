import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {planKrxPortfolio,krxPortfolioBaseline} from '../public/krx-sweep.js';
import {budgetPlan,krxBudgetId} from '../public/krx-budget.js';
import {krxBarMs,krxReviewPolicy,priceOrigin} from '../public/trade-case.js';
import {validateKrxTargets} from '../public/krx-result.js';
import {runKrxAutomatic} from '../lib/krx-auto.js';
import {krxEntryPolicy} from '../lib/krx-universe.js';
import {claimKrxBudget,checkKrxBudgetClaim} from '../lib/krx-budget-store.js';

const now=new Date('2026-12-04T00:32:01Z');
const checkedAt='2026-12-04T00:32:00Z',quoteAt='2026-12-04T00:30:00Z';
const symbols=Array.from({length:10},(_,i)=>String(100000+i));
const positions=Object.fromEntries(symbols.map(symbol=>[symbol,700]));
const usage={checkedAt,sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0};
function make(){
  return {
    mode:'full',reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    portfolioBaseline:krxPortfolioBaseline(positions,null),review:symbols,
    roundTripCostBps:Object.fromEntries(symbols.map(symbol=>[symbol,25])),
    facts:symbols.map((symbol,i)=>({symbol,fresh:true,move:i<6?.02+i/1000:0})),
    daily:symbols.map(symbol=>({symbol,sessions:25})),
    draft:{version:1,reviewPolicy:krxReviewPolicy,market:'KRX',state:'complete',checkedAt,rows:symbols.map(symbol=>
      ({symbol,route:'skip',currentBps:positions[symbol],quoteAt,sector:'sector-'+symbol}))},
  };
}

test('all ten holdings are checked before six ordinary candidates enter the untruncated screening pool',()=>{
  const packet=make();
  const result=planKrxPortfolio(packet,now);
  assert.equal(result.sweep.complete,true);
  assert.deepEqual([result.sweep.expected,result.sweep.verified],[10,10]);
  assert.deepEqual(result.debate,symbols.slice(0,6).reverse());
  assert.deepEqual(budgetPlan(packet,usage,now,'full').symbols,result.debate);
  packet.facts.forEach(fact=>{fact.move=0});
  assert.deepEqual(planKrxPortfolio(packet,now).debate,[]);
  assert.deepEqual(budgetPlan(packet,usage,now,'full').symbols,[]);
});

test('a stale or absent tenth holding blocks both routes rather than becoming checked or ignored',()=>{
  for (const failure of ['stale','missing','history']) {
    const packet=make();
    packet.draft.rows[0].route='urgent';packet.draft.rows[0].trigger='price';
    if(failure==='stale') packet.draft.rows[9].quoteAt=new Date(+now-krxBarMs).toISOString();
    if(failure==='missing') packet.draft.rows.pop();
    if(failure==='history') packet.issues=[{symbol:symbols[9],issue:'최근 거래일 미확인'}];
    const result=planKrxPortfolio(packet,now);
    assert.equal(result.sweep.complete,false);
    assert.deepEqual([result.sweep.expected,result.sweep.verified],[10,9]);
    assert.deepEqual([result.debate,result.urgent,result.ordinary],[[],[],[]]);
    for (const role of ['full','urgent']) assert.deepEqual(budgetPlan(packet,usage,now,role,{automatic:true}).symbols,[]);
  }
});

test('confirmed and waiting urgent rows cannot leak into ordinary screening',()=>{
  const packet=make(), [a,b]=packet.draft.rows;
  a.route='urgent';a.trigger='price';
  packet.facts[1].urgentPending=true;
  const result=planKrxPortfolio(packet,now);
  assert.deepEqual(result.urgent,[a.symbol]);
  assert.ok(!result.ordinary.includes(a.symbol)&&!result.ordinary.includes(b.symbol));
  assert.equal(result.sweep.positions[1].route,'urgent-pending');
  for(const state of ['ready','stale']){
    const part=make();part.draft.rows.forEach(row=>{row.currentBps=null});
    part.paperBasket={holdings:[{symbol:symbols[3]}]};
    part.portfolioBaseline=krxPortfolioBaseline(null,part.paperBasket);
    if(state==='stale') part.facts[3].fresh=false;
    const plan=planKrxPortfolio(part,now);
    assert.equal(plan.sweep.complete,state==='ready');
    assert.equal(plan.sweep.expected,1);
  }
});

test('manual validation rejects urgent votes, missing independent risk and ordinary relabeling',()=>{
  const row={...make().draft.rows[0],route:'urgent',trigger:'price',targetBps:600,
    reason:'비중 감소',invalidate:'후속 자료',tradeCase:{horizonSessions:5,roundTripCostBps:25,grossEdgeBps:50,basis:'시세 근거'}};
  assert.throws(()=>validateKrxTargets([row],checkedAt,'complete',krxReviewPolicy),/독립 위험/);
  const riskReview={role:'독립 위험',verdict:'allow',origin:'krx:price:100000',note:'시세 반등 가능성 검토'};
  assert.throws(()=>validateKrxTargets([{...row,riskReview,votes:[{action:'sell'}]}],checkedAt,'complete',krxReviewPolicy),/배심/);
  assert.throws(()=>validateKrxTargets([{...row,route:'debate'}],checkedAt,'complete',krxReviewPolicy),/긴급 신호/);
  assert.doesNotThrow(()=>validateKrxTargets([{...row,riskReview}],checkedAt,'complete',krxReviewPolicy));
});

test('automatic runner records no second route when urgent capacity is exhausted',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'stock-sweep-test-')),day='2026-12-04';
  const packet=make(),first=packet.draft.rows[0];
  first.route='urgent';first.trigger='price';
  const packetFile=join(folder,'packet.json'),claims=join(folder,day,'claims');
  try {
    await mkdir(claims,{recursive:true});
    await Promise.all([
      writeFile(packetFile,JSON.stringify(packet)),writeFile(join(folder,'positions.json'),JSON.stringify(positions)),
      writeFile(join(folder,day+'-usage.json'),JSON.stringify(usage)),
      ...[1,2].map(ordinal=>writeFile(join(claims,Math.floor(+now/krxBarMs)+'-'+ordinal+'.json'),JSON.stringify({
        slot:Math.floor(+now/krxBarMs),role:'urgent',automatic:false,reserveBps:140,claimedAt:'2026-12-04T00:00:00Z',symbols:[],
      })))
    ]);
    assert.ok(budgetPlan(packet,usage,now,'full',{automatic:true,reservedBps:200,protectedUrgentBps:0}).symbols.length>0);
    let calls=0;
    const result=await runKrxAutomatic(folder,packetFile,{now,clientFactory:()=>{calls++;throw Error('not allowed');}});
    assert.equal(result.mode,'observe');
    assert.match(result.reason,/긴급|검토권/);
    assert.equal(calls,0);
    await assert.rejects(()=>readFile(join(claims,Math.floor(+now/krxBarMs)+'-3.json')), {code:'ENOENT'});
  } finally {await rm(folder,{recursive:true,force:true});}
});


test('manual claim screens six but validates no more than five and rechecks the positions file',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'stock-debate-recheck-')),day='2026-12-04';
  const p=make(),proven=symbols.slice(0,5);
  for (const row of p.draft.rows) row.listingMarket='KOSPI';
  p.universe={dates:{KOSPI:day}};
  p.entryEligibility=Object.fromEntries(proven.map(symbol=>[symbol,{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}]));
  p.priceEvidenceIds=Object.fromEntries(proven.map(symbol=>[symbol,priceOrigin(symbol)]));
  p.independentEvidence=Object.fromEntries(proven.map((symbol,i)=>{
    const filingId='2026120400000'+(i+1);
    return [symbol,[{symbol,source:'OpenDART',id:'krx:opendart:'+filingId,filingId,publishedDate:day,
      observedAt:quoteAt,title:'합성 공시',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId}]];
  }));
  const raw=JSON.stringify(p);
  try {
    await writeFile(join(folder,day+'-usage.json'),JSON.stringify(usage));
    await writeFile(join(folder,'positions.json'),JSON.stringify(positions));
    const claim=await claimKrxBudget(folder,raw,'full',now);
    assert.equal(claim.mode,'claimed');
    assert.equal(claim.maxDebates,5);
    assert.equal(claim.screening.holdings.length,10);
    assert.deepEqual(claim.screening.candidates.map(row=>row.symbol),claim.symbols);
    const rows=claim.symbols.slice(1).map(symbol=>({symbol,route:'debate'}));
    await checkKrxBudgetClaim(folder,raw,{checkedAt,rows},now);
    await assert.rejects(checkKrxBudgetClaim(folder,raw,{checkedAt,rows:[...rows,{symbol:claim.symbols[0],route:'debate'}]},now),/토론 수/);
    await writeFile(join(folder,'positions.json'),JSON.stringify({...positions,[symbols[9]]:300}));
    await assert.rejects(checkKrxBudgetClaim(folder,raw,{checkedAt,rows},now),/전체 보유 목록/);
  } finally {await rm(folder,{recursive:true,force:true});}
});
