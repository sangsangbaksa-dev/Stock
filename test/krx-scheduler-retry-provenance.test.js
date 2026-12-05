import test from 'node:test';
import assert from 'node:assert/strict';
import {runKrxScheduledTick} from '../lib/krx-scheduled-tick.js';
import {parseKrxSchedulerReceipt,scheduleOutcomeLabels} from '../public/krx-scheduler-report.js';

const start=Date.parse('2026-12-04T00:32:00.000Z');
const auto=(time,state,exitCode)=>({exitCode,result:{statusSaved:true,health:{
  version:1,kind:'krx-auto-health',market:'KRX',source:'scheduled',state,
  startedAt:new Date(time).toISOString(),finishedAt:new Date(time).toISOString(),
}}});
async function fixture(first,exitCode,{fallback='rules',fallbackCode=0}={}){
  let now=start;
  const modes=[];
  const receipt=await runKrxScheduledTick({now:()=>new Date(now),sleep:async ms=>{now+=ms;},run:mode=>{
    modes.push(mode);
    return mode==='normal'?auto(now,first,exitCode):auto(now,fallback,fallbackCode);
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
