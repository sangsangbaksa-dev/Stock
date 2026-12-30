import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadPriorHypotheses,modelPriorHypothesis,parseInvalidationPrice,priorHypotheses} from '../lib/krx-hypothesis.js';

const code='005930',second='000660',now=new Date('2026-12-04T01:32:00Z');
const prior='2026-12-04T01:02:00Z',open='2026-12-04T01:00:00Z',quote='2026-12-04T01:30:00Z';
const observation=(symbol=code,at=prior,rule='종가 1만 원 미만이면 가설 폐기')=>({
  version:1,market:'KRX',state:'complete',observationOnly:true,checkedAt:at,
  rows:[{symbol,reason:'가격 회복 가설',invalidate:rule,arguments:[{side:'자동 관찰의 반대 근거',note:'수급 약화'}]}],
});
const packet=(close=9950)=>({draft:{market:'KRX',checkedAt:now.toISOString(),rows:[{symbol:code,quoteAt:quote}]},
  facts:[{symbol:code,fresh:true,bars:[{t:open,c:close}]}]});

test('only strict Korean completed-close conditions can be evaluated automatically',()=>{
  assert.deepEqual(parseInvalidationPrice('종가 1만 원 미만이면 가설 폐기'),{operator:'lt',threshold:10000});
  assert.deepEqual(parseInvalidationPrice('30분봉 종가가 10,000원 이하'),{operator:'lte',threshold:10000});
  for(const input of ['10,00원','종가 1억원 이상','종가 0원 미만','시가 10000원 미만','종가 1만원 미만 시 매도 실행','조건 무효'])assert.equal(parseInvalidationPrice(input),null);
});

test('the next fresh completed close flags the latest prior observation without changing route eligibility',()=>{
  const earlier=observation(code,'2026-12-04T00:32:00Z','종가 9000원 미만');
  const update=priorHypotheses([observation(),earlier,observation(second)],packet(),now);
  assert.equal(update[code].status,'met');
  assert.equal(update[code].observedClose,9950);
  assert.equal(update[code].rule.threshold,10000);
  assert.equal(update[second],undefined);
  assert.equal(priorHypotheses([observation()],packet(10000),now)[code].status,'not-met');
  assert.deepEqual(modelPriorHypothesis({...update[code],status:'not-met',observedClose:999999},now.toISOString(),{fact:packet().facts[0],quoteAt:quote}),update[code]);
  const stale=packet();
  stale.facts[0].fresh=false;
  assert.equal(priorHypotheses([observation()],stale,now)[code].status,'unverified');
  assert.equal(priorHypotheses([observation(code,prior,'실적 공시로 가설 재검토')],stale,now)[code].status,'manual-review');
});

test('local hypothesis loading ignores rules, missing model provenance, future/stale entries and duplicate tickers',async t=>{
  const root=await mkdtemp(join(tmpdir(),'market-desk-previous-watch-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'2026-12-04');
  await mkdir(dir);
  const invalid=[
    {...observation(),engine:'local-rules'},observation(code,'2026-12-04T01:40:00Z'),
    observation(code,'2026-11-20T01:02:00Z'),{...observation(),rows:[...observation().rows,...observation().rows]},
    {...observation(),rows:[{...observation().rows[0],arguments:[]}]},
  ];
  for(const [i,snapshot] of invalid.entries())await writeFile(join(dir,`100${i}.watch.json`),JSON.stringify(snapshot));
  await writeFile(join(dir,'1006.watch.json'),'{');
  assert.deepEqual(await loadPriorHypotheses(root,packet(),now),{});
  await writeFile(join(dir,'1007.watch.json'),JSON.stringify(observation()));
  assert.equal((await loadPriorHypotheses(root,packet(),now))[code].status,'met');
});

test('automatic payload carries only the selected symbol’s prior hypothesis and recomputes a crossed threshold',async t=>{
  const {runKrxAutomatic}=await import('../lib/krx-auto.js');
  const {krxReviewPolicy}=await import('../public/trade-case.js');
  const {krxBudgetId}=await import('../public/krx-budget.js');
  const dir=await mkdtemp(join(tmpdir(),'market-desk-auto-hypothesis-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const p=packet();
  const selected=p.draft.rows[0];
  Object.assign(selected,{currentBps:700,route:'urgent',trigger:'price'});
  Object.assign(p.draft,{version:1,reviewPolicy:krxReviewPolicy,state:'complete'});
  Object.assign(p,{mode:'urgent',reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    portfolioBaseline:{version:1,source:'configured',symbols:[code]},review:[code],
    roundTripCostBps:{[code]:30},daily:[{symbol:code,sessions:22}]});
  const candidates=priorHypotheses([observation()],p,now);
  p.priorHypotheses={[code]:{...candidates[code],observedClose:999999,status:'not-met'},[second]:candidates[code]};
  const file=join(dir,'packet.json');
  await writeFile(file,JSON.stringify(p));
  await writeFile(join(dir,'positions.json'),JSON.stringify({[code]:700}));
  await writeFile(join(dir,'2026-12-04-usage.json'),JSON.stringify({checkedAt:now.toISOString(),sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0}));
  let seen;
  await runKrxAutomatic(dir,file,{now,clientFactory:()=>({verify(){},ask(_model,prompt){seen=prompt;return [];}})});
  assert.equal(seen.rows.length,1);
  assert.equal(seen.rows[0].symbol,code);
  assert.equal(seen.rows[0].previousHypothesis.status,'met');
  assert.equal(seen.rows[0].previousHypothesis.observedClose,9950);
  assert.match(seen.task,/prior hypothesis is context only/);
});

test('same-instant conflicting prior hypotheses are quarantined rather than chosen by load order',()=>{
 const a=observation(code,prior,'종가 10000원 미만'),b=observation(code,'2026-12-04T10:02:00+09:00','종가 9000원 미만');
 const old=observation(code,'2026-12-04T00:32:00Z','종가 8000원 미만');
 assert.deepEqual(priorHypotheses([a,b,old],packet(),now),{});
 assert.deepEqual(priorHypotheses([old,b,a],packet(),now),{});
 const duplicate={...a,checkedAt:b.checkedAt};
 assert.equal(priorHypotheses([a,duplicate],packet(),now)[code].status,'met');
 const newer=observation(code,'2026-12-04T01:10:00Z','종가 9000원 미만');
 assert.equal(priorHypotheses([a,b,newer],packet(),now)[code].status,'not-met');
 assert.equal(priorHypotheses([newer,b,a],packet(),now)[code].status,'not-met');
 const p=packet();p.draft.checkedAt='2026-03-02T01:32:00Z';p.draft.rows[0].quoteAt='2026-03-02T01:30:00Z';p.facts[0].bars[0].t='2026-03-02T01:00:00Z';
 assert.deepEqual(priorHypotheses([observation(code,'2026-02-30T01:02:00Z')],p,new Date(p.draft.checkedAt)),{});
 assert.equal(modelPriorHypothesis({sourceAt:'2026-02-30T01:02:00Z',thesis:'가상 가설',invalidation:'종가 10000원 미만'},p.draft.checkedAt,{fact:p.facts[0],quoteAt:p.draft.rows[0].quoteAt}),null);
});
