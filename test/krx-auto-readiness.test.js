import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runKrxAutomatic,readKrxAutoRecovery} from '../lib/krx-auto.js';
import {isRetryableSubscriptionProbe,subscriptionExecutionFailure} from '../lib/claude-subscription.js';
import {readKrxAutoReadiness} from '../lib/krx-auto-readiness.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {parseKrxHealth} from '../public/krx-health.js';
import {krxReadinessLabel} from '../public/krx-auto-readiness.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {krxReviewPolicy} from '../public/trade-case.js';

const day='2026-12-04', minute=60000, base=Date.parse(day+'T09:30:00+09:00'), symbol='005930';
const stamp=value=>new Date(value).toISOString();
const temporary=()=>subscriptionExecutionFailure('auth-status',{code:'ETIMEDOUT'});
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'md-krx-readiness-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const claims=join(dir,day,'claims');
  const meter=(t,m={})=>writeFile(join(dir,day+'-usage.json'),JSON.stringify({
    checkedAt:stamp(t),sessionPct:10,weeklyPct:20,fableWeeklyPct:20,observedBps:0,...m,
  }));
  const packet=async now=>{
    const file=join(dir,+now+'.json');
    await writeFile(file,JSON.stringify({
      mode:'full',reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
      portfolioBaseline:{version:1,source:'paper',symbols:[symbol]},paperBasket:{holdings:[{symbol}]},
      roundTripCostBps:{[symbol]:30},facts:[{symbol,fresh:true}],daily:[{symbol,sessions:22}],
      draft:{market:'KRX',version:1,reviewPolicy:krxReviewPolicy,state:'complete',checkedAt:stamp(now),
        rows:[{symbol,currentBps:0,route:'skip',quoteAt:stamp(+now-2*minute)}]},
    }));
    return file;
  };
  return {dir,claims,meter,packet};
}

test('only explicit local auth probe transport failures earn bounded recovery',()=>{
  for(const error of [{code:'EAGAIN'},{code:'ETIMEDOUT'},{killed:true,signal:'SIGTERM'}]){
    assert.equal(isRetryableSubscriptionProbe(subscriptionExecutionFailure('auth-status',error)),true);
    assert.equal(isRetryableSubscriptionProbe(subscriptionExecutionFailure('dispatch',error)),false);
  }
  for(const error of [{code:1,stderr:'rate_limit'},{code:'ENOENT'},{code:'EACCES'}]){
    const publicError=subscriptionExecutionFailure('auth-status',error);
    assert.equal(isRetryableSubscriptionProbe(publicError),false);
    assert.doesNotMatch(publicError.message,/rate_limit|ENOENT|EACCES/);
  }
});

test('transient auth probes release unspent lease, skip the same slot, and get one later eligible recovery',async t=>{
  const {dir,claims,meter,packet}=await setup(t);
  let probes=0,sends=0;
  const factory=()=>({verify(){
    probes++;
    if(probes!==2) throw temporary();
  },ask(){sends++;return [];}});
  async function run(i){
    const now=new Date(base+(30*i+2)*minute),file=await packet(now);
    await meter(now);
    return runKrxAutomatic(dir,file,{now,clientFactory:factory});
  }
  const first=await run(0);
  assert.equal(first.failureKind,'probe-retry-pending');
  assert.deepEqual(await readdir(claims),[]);
  assert.equal((await readKrxAutoRecovery(dir,day)).state,'waiting');
  assert.equal((await run(0)).failureKind,'probe-retry-pending');
  assert.equal(probes,1);
  const second=await run(1);
  assert.equal(second.mode,'no-opinion');
  assert.equal((await readKrxAutoRecovery(dir,day)).state,'recovered');
  assert.equal(sends,1);
  assert.equal((await run(1)).mode,'observe');
  assert.equal(probes,2);
  const third=await run(2);
  assert.equal(third.failureKind,'auth-error');
  assert.equal((await run(3)).mode,'observe');
  assert.equal(probes,3);
  assert.equal(sends,1);
  assert.equal((await readdir(claims)).length,1);
});

test('a used or uncertain dispatch is not eligible for preflight recovery and retains the receipt',async t=>{
  const {dir,claims,meter,packet}=await setup(t);
  const now=new Date(base+2*minute),file=await packet(now);
  await meter(now);
  let sends=0;
  const out=await runKrxAutomatic(dir,file,{now,clientFactory:()=>({verify(){},ask(){sends++;throw temporary();}})});
  assert.equal(out.failureKind,'dispatch-uncertain');
  assert.equal(sends,1);
  assert.equal(await readKrxAutoRecovery(dir,day),null);
  const [receipt]=await readdir(claims);
  assert.ok(JSON.parse(await readFile(join(claims,receipt),'utf8')).automatic);
  assert.equal(JSON.parse(await readFile(join(dir,day+'-auto-stop.json'),'utf8')).failureKind,'dispatch-uncertain');
});

test('readiness marks meter expiry, prospective gating and unknown schedule without vouching for a model call',async t=>{
  const {dir,meter}=await setup(t);
  const now=new Date(base+26*minute),check={nextModelSlotAt:stamp(base+30*minute)};
  const opts={source:'scheduled',now,check,enabled:true};
  const missing=await readKrxAutoReadiness(dir,opts);
  assert.equal(missing.state,'usage-required');
  assert.equal(missing.usageExpiresAt,null);
  await meter(new Date(base+9*minute));
  const stale=await readKrxAutoReadiness(dir,opts);
  assert.equal(stale.state,'usage-required');
  assert.equal(stale.usageExpiresAt,stamp(base+29*minute));
  await meter(new Date(base+10*minute));
  const edge=await readKrxAutoReadiness(dir,opts);
  assert.equal(edge.state,'conditional');
  assert.equal(edge.usageExpiresAt,check.nextModelSlotAt);
  assert.match(krxReadinessLabel(edge,+now),/신호·인증·한도 재확인/);
  assert.match(krxReadinessLabel(edge,+now+8*minute),/이전 점검 기준/);
  await meter(now,{sessionPct:90});
  assert.equal((await readKrxAutoReadiness(dir,opts)).state,'budget-blocked');
  for(const overrides of [{source:'provided'},{check:{}},{check:{nextModelSlotAt:stamp(base+2*60*minute)}}]){
    const out=await readKrxAutoReadiness(dir,{...opts,...overrides});
    assert.equal(out.nextSlotAt,null);
    assert.equal(out.state,'schedule-unknown');
  }
  assert.equal((await readKrxAutoReadiness(dir,{...opts,enabled:false})).state,'disabled');
  await writeFile(join(dir,day+'-auto-stop.json'),'{}');
  assert.equal((await readKrxAutoReadiness(dir,opts)).state,'stopped');
});

test('scheduled status carries only sanitized candidate and usage metadata',async t=>{
  const {dir,meter}=await setup(t);
  const now=new Date(base+26*minute),check={mode:'busy',nextModelSlotAt:stamp(base+30*minute),accountMemo:'secret'};
  await meter(now);
  const {health}=await runKrxAutoCycle({checkMarket:()=>check,now:()=>now,
    getReadiness:input=>readKrxAutoReadiness(dir,{...input,enabled:true})});
  assert.equal(health.state,'busy');
  assert.equal(health.readiness.state,'conditional');
  assert.deepEqual(parseKrxHealth(health,{now:+now}),health);
  assert.doesNotMatch(JSON.stringify(health),/secret|weeklyPct|sessionPct/);
  assert.throws(()=>parseKrxHealth({...health,readiness:{...health.readiness,secret:'bad'}},{now:+now}),/기록 형식/);
});

test('readiness state cannot contradict meter expiry at the exact next slot',async()=>{
 const {normaliseKrxAutoReadiness:normalise}=await import('../public/krx-auto-readiness.js');
 const now=new Date('2026-12-24T02:05:00Z'),check={nextModelSlotAt:'2026-12-24T02:30:00.000Z'};
 const readiness=await readKrxAutoReadiness('/synthetic-unused',{now,source:'scheduled',check,enabled:true},{
  budget:async()=>({usageAt:'2026-12-24T02:00:00.000Z',tier:'normal',stopped:false}),recovery:async()=>null});
 assert.equal(readiness.state,'usage-required');assert.equal(readiness.usageExpiresAt,'2026-12-24T02:20:00.000Z');
 const health={version:1,kind:'krx-auto-health',market:'KRX',state:'rules',source:'scheduled',startedAt:'2026-12-24T02:02:00.000Z',finishedAt:now.toISOString(),readiness};
 assert.deepEqual(parseKrxHealth(health,{now:+now}),health);
 for(const state of ['conditional','budget-blocked']){
  for(const usageExpiresAt of [null,readiness.usageExpiresAt])assert.throws(()=>parseKrxHealth({...health,readiness:{...readiness,state,usageExpiresAt}},{now:+now}),/기록 형식/);
  assert.ok(normalise({...readiness,state,usageExpiresAt:check.nextModelSlotAt}));
 }
 assert.equal(normalise({...readiness,usageExpiresAt:check.nextModelSlotAt}),null);
 assert.equal(normalise({...readiness,state:'schedule-unknown'}),null);
 assert.ok(normalise({...readiness,usageExpiresAt:null}));
});
