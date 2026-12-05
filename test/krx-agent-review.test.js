import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {prepareKrxAgentReview,krxReviewRoles} from '../lib/krx-agent-review.js';
import {krxEntryPolicy} from '../lib/krx-universe.js';
const now=new Date('2026-12-04T00:34:00.000Z'),at='2026-12-04T00:32:00.000Z',quote='2026-12-04T00:30:00.000Z';
const day='2026-12-04',ids=['005930','000660'];
const command={mode:'normal'};
const base=()=>({
  mode:'full',draft:{market:'KRX',state:'complete',checkedAt:at,
    rows:ids.map(symbol=>({symbol,route:'skip',quoteAt:quote,currentBps:800,listingMarket:'KOSPI'}))},
  portfolioBaseline:{version:1,source:'configured',symbols:ids},
  facts:ids.map(symbol=>({symbol,fresh:true,move:-.02})),daily:ids.map(symbol=>({symbol,sessions:25})),
  entryEligibility:Object.fromEntries(ids.map(symbol=>[symbol,{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}])),
  universe:{dates:{KOSPI:day}},roundTripCostBps:Object.fromEntries(ids.map(symbol=>[symbol,20])),
});
test('coordinator planning is not a claim, model run, or trading decision',()=>{
  const result=prepareKrxAgentReview(base(),command,now);
  assert.deepEqual([result.route,result.claimMode,result.maxDebates,result.expectedHoldings,result.checkedHoldings],['ordinary','full',5,2,2]);
  assert.equal(result.modelInvoked,false);
  assert.equal(result.claimReserved,false);
  assert.equal(result.noLiveOrders,true);
  assert.deepEqual(result.stages.map(s=>s.name),
    ['debate-triage','krx-debate-pro','krx-debate-con','evidence-juror','risk-juror','countercase-juror','final-judge','kr:validate']);
  assert.equal(result.optionalAfterValidation.name,'closing-reporter');
});
test('verified urgent reviews never enter ordinary debate and unknown exposure cannot be added',()=>{
  const packet=base();
  packet.draft.rows[0]={...packet.draft.rows[0],route:'urgent',trigger:'price'};
  packet.entryEligibility[ids[0]].block='거래소 위험 예고';
  const plan=prepareKrxAgentReview(packet,{mode:'urgent-only'},now);
  assert.deepEqual([plan.route,plan.requiresExplicitUrgentStart,plan.maxDebates],['urgent',true,0]);
  assert.deepEqual(plan.candidates,[{symbol:ids[0],scope:'reduce-only'}]);
  assert.deepEqual(plan.stages.map(s=>s.name),['krx-urgent-risk','final-judge','kr:validate']);
  packet.entryEligibility[ids[0]].day='2026-12-03';
  assert.equal(prepareKrxAgentReview(packet,command,now).route,'hold');
  assert.equal(prepareKrxAgentReview(base(),{mode:'urgent-only'},now).route,'rules');
  assert.equal(prepareKrxAgentReview(base(),{mode:'observe-only'},now).route,'rules');
});
test('missing holdings and older files cannot become verified reviews',()=>{
  const packet=base();
  packet.daily.pop();
  assert.equal(prepareKrxAgentReview(packet,command,now).route,'rules');
  assert.equal(prepareKrxAgentReview(base(),command,new Date('2026-12-04T01:01:00.000Z')).route,'rules');
  assert.equal(prepareKrxAgentReview({mode:'data'},command,now).route,'status-only');
});
test('role instructions and checked-in model defaults match the plan',async()=>{
  for(const {name,model,effort} of Object.values(krxReviewRoles).filter(role=>role.model!=='local')){
    const md=await readFile(new URL('../.claude/agents/'+name+'.md',import.meta.url),'utf8');
    const identifier=model==='Fable'?'claude-fable-5-2':model.toLowerCase();
    assert.match(md,new RegExp('^model: '+identifier+'$','m'));
    assert.match(md,new RegExp('^effort: '+effort,'m'));
  }
});

test('review help and both agent roles explain the existing ordinary scale gate',async()=>{
  for(const name of ['../docs/krx-agent-review.md','../public/market-desk-guide.md',
    '../.claude/agents/krx-review-coordinator.md','../.claude/agents/final-judge.md']){
    const text=await readFile(new URL(name,import.meta.url),'utf8');
    assert.match(text,/kr:approve-scale/,name);
    assert.match(text,/운영자.*확인|운영자가 대화형 터미널/,name);
    assert.match(text,/없으면.{0,30}유지/,name);
  }
});

test('headless coordinator cannot submit the interactive scale confirmation',async()=>{
  const {spawnSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const cli=fileURLToPath(new URL('../scripts/desktop-check.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[cli,'--approve-scale','point-in-time.json','requested-range.json'],{
    input:'승인 005930\n',encoding:'utf8',timeout:3000,
  });
  assert.equal(result.status,1);
  assert.match(result.stderr,/본인이 대화형 터미널에서 확인/);
  assert.equal(result.stdout,'');
});
