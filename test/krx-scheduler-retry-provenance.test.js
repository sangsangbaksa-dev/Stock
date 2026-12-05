import test from 'node:test';
import assert from 'node:assert/strict';
import {runKrxScheduledTick} from '../lib/krx-scheduled-tick.js';
import {parseKrxSchedulerReceipt,scheduleOutcomeLabels} from '../public/krx-scheduler-report.js';

const start=Date.parse('2026-12-04T00:32:00.000Z');
const auto=(time,state,exitCode)=>({exitCode,result:{statusSaved:true,health:{
  version:1,kind:'krx-auto-health',market:'KRX',source:'scheduled',state,
  startedAt:new Date(time).toISOString(),finishedAt:new Date(time).toISOString(),
}}});
async function fixture(first,exitCode,{fallback='rules',fallbackCode=0,fallbackResult={}}={}){
  let now=start;
  const modes=[];
  const receipt=await runKrxScheduledTick({now:()=>new Date(now),sleep:async ms=>{now+=ms;},run:mode=>{
    modes.push(mode);
    if(mode==='normal') return auto(now,first,exitCode);
    const attempt=auto(now,fallback,fallbackCode);
    const {health,...fields}=fallbackResult;
    return {...attempt,result:{...attempt.result,...fields,health:{...attempt.result.health,...health}}};
  }});
  return {receipt,modes,now};
}

test('only first-attempt failures eligible in the writer can import a second rules-only attempt',async()=>{
  const retryable=new Set(['check-error','rules-error','no-opinion','partial-watch','unverified']);
  for(const first of scheduleOutcomeLabels.keys()){
    const {receipt,modes,now}=await fixture(first,1);
    assert.deepEqual(modes,retryable.has(first)?['normal','rules-only']:['normal'],first);
    assert.deepEqual(parseKrxSchedulerReceipt(receipt,{now}),receipt,first);
    if(!retryable.has(first)){
      const impossible={...receipt,state:'completed',attempts:[...receipt.attempts,{mode:'rules-only',state:'rules',ok:true}]};
      assert.throws(()=>parseKrxSchedulerReceipt(impossible,{now}),/예약 점검 기록 JSON/,first);
    }else{
      assert.equal(receipt.state,'completed',first);
      assert.deepEqual(receipt.attempts[1],{mode:'rules-only',state:'rules',ok:true},first);
    }
  }
});

test('successful no-opinion or partial observation never retries, and a legal retry can independently fail',async()=>{
  for(const first of ['no-opinion','partial-watch']){
    const {receipt,modes,now}=await fixture(first,0);
    assert.deepEqual(modes,['normal']);
    assert.deepEqual(parseKrxSchedulerReceipt(receipt,{now}),receipt);
    assert.throws(()=>parseKrxSchedulerReceipt({...receipt,attempts:[
      ...receipt.attempts,{mode:'rules-only',state:'rules',ok:true},
    ]},{now}),/예약 점검 기록 JSON/);
  }
  for(const [outcome,expected] of [['rules-error','rules-error'],['watched','unverified'],['feed-blocked','feed-blocked']]){
    const {receipt,modes,now}=await fixture('check-error',1,{fallback:outcome,fallbackCode:1});
    assert.deepEqual(modes,['normal','rules-only']);
    assert.deepEqual(receipt.attempts[1],{mode:'rules-only',state:expected,ok:false});
    assert.equal(receipt.state,'degraded');
    assert.deepEqual(parseKrxSchedulerReceipt(receipt,{now}),receipt);
  }
});


test('rules-only retries cannot count model observations unless saved unanswered scope was recovered',async()=>{
  for(const state of ['partial-watch','no-opinion']){
    const modelReview={requested:2,responded:state==='partial-watch'?1:0};
    const symbols=['000001','000002'], unansweredSymbols=symbols.slice(modelReview.responded);
    const genuine={mode:state,recovered:'scoped-rules',modelReview,symbols,unansweredSymbols,
      fallback:{mode:'observe',scope:'unanswered-model-symbols'},health:{modelReview}};
    for(const falsified of [
      {mode:state,modelReview},
      {...genuine,recovered:'model'},
      {...genuine,unansweredSymbols:['123456']},
      {...genuine,health:{}},
      {...genuine,fallback:{mode:'stale',scope:'unanswered-model-symbols'}},
    ]) {
      const {receipt,modes}=await fixture('check-error',1,{fallback:state,fallbackResult:falsified});
      assert.deepEqual(modes,['normal','rules-only']);
      assert.deepEqual(receipt.attempts[1],{mode:'rules-only',state:'unverified',ok:false});
      assert.equal(receipt.state,'degraded');
    }
    const {receipt,now}=await fixture('check-error',1,{fallback:state,fallbackResult:genuine});
    assert.equal(receipt.state,'completed');
    assert.deepEqual(receipt.attempts[1],{mode:'rules-only',state,ok:true});
    assert.deepEqual(parseKrxSchedulerReceipt(receipt,{now}),receipt);
  }
});

test('an actual auto-cycle recovery reports scoped local work without dispatching the model',async()=>{
  const {runKrxAutoCycle}=await import('../lib/krx-auto-cycle.js');
  let now=start;
  const symbols=['005930','000660'],unansweredSymbols=['000660'];
  let rulesCalls=0;
  const receipt=await runKrxScheduledTick({now:()=>new Date(now),sleep:async ms=>{now+=ms;},run:async mode=>{
    if(mode==='normal') return auto(now,'unverified',1);
    const {result,health,failed}=await runKrxAutoCycle({
      now:()=>new Date(now),
      checkMarket:()=>({mode:'duplicate',file:'synthetic-check.json'}),
      recoverDuplicate:()=>({action:'scoped-rules',modelReview:{requested:2,responded:1},symbols,unansweredSymbols}),
      rulesOnly:(_file,{symbols:scope})=>{
        rulesCalls++;
        assert.deepEqual(scope,unansweredSymbols);
        return {mode:'observe',scope:'unanswered-model-symbols'};
      },
    });
    return {exitCode:failed?1:0,result:{...result,health,statusSaved:true}};
  }});
  assert.equal(rulesCalls,1);
  assert.deepEqual(receipt.attempts,[{mode:'normal',state:'unverified',ok:false},
    {mode:'rules-only',state:'partial-watch',ok:true}]);
  assert.equal(receipt.state,'completed');
});
