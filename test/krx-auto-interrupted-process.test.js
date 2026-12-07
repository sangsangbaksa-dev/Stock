import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { recoverKrxSlot } from '../lib/krx-auto-recovery.js';
import { krxEntryPolicy } from '../lib/krx-universe.js';
import { krxBudgetId } from '../public/krx-budget.js';
import { krxReviewPolicy } from '../public/trade-case.js';

const day='2026-12-04', symbol='900001';
const firstTime=day+'T00:32:00.000Z', nextTime=day+'T01:02:00.000Z';
const worker=`
import { appendFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { runKrxScreenedAutomatic } from ${JSON.stringify(new URL('../lib/krx-auto.js',import.meta.url).href)};
import { subscriptionExecutionFailure } from ${JSON.stringify(new URL('../lib/claude-subscription.js',import.meta.url).href)};
const [root,file,time,hash,log,behavior]=process.argv.slice(1);
if(behavior==='timeout-stop-write-failed') {
  const write=fs.writeFile;
  fs.writeFile=async(path,...args)=>{
    if(typeof path==='string'&&path.endsWith('-auto-stop.json')) {
      throw Object.assign(Error('synthetic ENOSPC writing only the day stop'),{code:'ENOSPC'});
    }
    return write(path,...args);
  };
  syncBuiltinESMExports();
}
const result=await runKrxScreenedAutomatic(root,file,{
  now:new Date(time),expectedPacketSha256:hash,authorizeDispatch:()=>behavior!=='next-day-local-only',
  readSharedInstruction:null,
  clientFactory:()=>({
    verify:()=>appendFileSync(log,'auth\\n'),
    ask:()=>{
      // The stub records receipt synchronously, then ends this process in the same turn.
      // No live subprocess, credentials or provider traffic, and no sleep/kill race.
      appendFileSync(log,'prompt received\\n');
      if(behavior==='force-signal') process.kill(process.pid,'SIGKILL');
      if(behavior==='abrupt-exit') process.exit(86);
      if(behavior==='timeout'||behavior==='timeout-stop-write-failed') throw subscriptionExecutionFailure('dispatch',{code:'ETIMEDOUT'});
      throw Error('Unexpected second invocation');
    }
  })
});
console.log(JSON.stringify(result));
`;

async function fixture(t) {
  const root=await mkdtemp(join(tmpdir(),'krx-dispatch-process-restart-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const daily=join(root,day), claims=join(daily,'claims'), log=join(root,'stub-call-log');
  await mkdir(daily);
  const write=(file,data)=>writeFile(file,JSON.stringify(data));
  await write(join(root,'positions.json'),{[symbol]:800});
  const setUsage=checkedAt=>write(join(root,checkedAt.slice(0,10)+'-usage.json'),{
    checkedAt,sessionPct:10,weeklyPct:10,fableWeeklyPct:40,observedBps:0
  });
  async function packet(name,checkedAt,quoteAt) {
    const packetDay=checkedAt.slice(0,10), folder=join(root,packetDay);
    await mkdir(folder,{recursive:true});
    const file=join(folder,name);
    await write(file,{
      mode:'full',budgetPolicy:krxBudgetId,reviewPolicy:krxReviewPolicy,review:[symbol],
      portfolioBaseline:{version:1,source:'configured',symbols:[symbol]},
      facts:[{symbol,fresh:true,move:.021,bars:[{t:quoteAt,c:1000}]}],
      daily:[{symbol,sessions:25}],roundTripCostBps:{[symbol]:20},
      universe:{dates:{KOSPI:packetDay}},
      entryEligibility:{[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day:packetDay,block:null}},
      draft:{version:1,state:'complete',market:'KRX',reviewPolicy:krxReviewPolicy,checkedAt,
        rows:[{symbol,currentBps:800,route:'skip',quoteAt,listingMarket:'KOSPI'}]}
    });
    return {file,hash:createHash('sha256').update(await readFile(file)).digest('hex')};
  }
  const first=await packet('0030Z.json',firstTime,day+'T00:30:00.000Z');
  const next=await packet('0100Z.json',nextTime,day+'T01:00:00.000Z');
  function run(packet,time,behavior) {
    const result=spawnSync(process.execPath,[
      '--input-type=module','--eval',worker,'--',root,packet.file,time,packet.hash,log,behavior
    ],{encoding:'utf8',timeout:7_000,windowsHide:true});
    assert.ifError(result.error);
    return result;
  }
  return {root,claims,log,setUsage,first,next,packet,run,stop:join(root,day+'-auto-stop.json')};
}

async function exercise(t,behavior) {
  const {root,claims,log,setUsage,first,next,run,stop}=await fixture(t);
  await setUsage(firstTime);
  const before=run(first,firstTime,behavior);
  if(behavior==='force-signal') assert.equal(before.signal,'SIGKILL');
  if(behavior==='abrupt-exit') assert.equal(before.status,86);
  if(behavior==='timeout') {
    assert.equal(before.status,0,before.stderr);
    assert.equal(JSON.parse(before.stdout).failureKind,'dispatch-uncertain');
    assert.ok(await readFile(stop,'utf8'));
  } else {
    assert.equal(before.stdout,'');
    await assert.rejects(readFile(stop),{code:'ENOENT'});
  }

  const prior=(await readdir(claims)).sort();
  assert.equal(prior.filter(name=>/^\d+-\d+\.json$/.test(name)).length,1);
  assert.equal(prior.includes('.automatic-follow-through'),behavior!=='timeout');
  const sameSlot=day+'T00:36:00.000Z';
  assert.equal((await recoverKrxSlot(root,first.file,new Date(sameSlot))).action,'rules-only');
  const restartedSame=run(first,sameSlot,'deny');
  // A fresh later packet and meter isolate the day guard from stale-quote/usage rejection.
  await setUsage(nextTime);
  const restartedNext=run(next,nextTime,'deny');
  const reason=behavior==='timeout'?/이 거래일.*중지/:/종료됐는지 확인할 수 없어/;
  for(const result of [restartedSame,restartedNext]){
    assert.equal(result.status,0,result.stderr);
    const report=JSON.parse(result.stdout);
    assert.equal(report.mode,'observe');
    assert.match(report.reason,reason);
  }
  assert.equal(await readFile(log,'utf8'),'auth\nprompt received\n');
  assert.deepEqual((await readdir(claims)).sort(),prior);
}

test('sent prompt plus transport timeout and separate restart: the day latch prevents any second request',
  async t=>exercise(t,'timeout'));
test('portable forced process exit after stub receipt: persistent claim and follow-through block restart',
  async t=>exercise(t,'abrupt-exit'));
test('POSIX SIGKILL after stub receipt: no second request in the same or next slot',
  {skip:process.platform==='win32'?'POSIX signal reporting only':false},
  async t=>exercise(t,'force-signal'));

test('a disk failure persisting an uncertain transport stop retains durable claim and day guard',
  async t=>{
    const {root,claims,log,setUsage,first,next,packet,run,stop}=await fixture(t);
    await setUsage(firstTime);
    const failed=run(first,firstTime,'timeout-stop-write-failed');
    assert.equal(failed.status,1);
    assert.match(failed.stderr,/synthetic ENOSPC/);
    await assert.rejects(readFile(stop),{code:'ENOENT'});
    const recorded=(await readdir(claims)).sort();
    assert.equal(recorded.filter(name=>/^\d+-\d+\.json$/.test(name)).length,1);
    assert.ok(recorded.includes('.automatic-follow-through'));
    const sameTime=day+'T00:36:00.000Z';
    assert.equal((await recoverKrxSlot(root,first.file,new Date(sameTime))).action,'rules-only');
    const same=run(first,sameTime,'deny');
    await setUsage(nextTime);
    const sameDayNextSlot=run(next,nextTime,'deny');
    for (const result of [same,sameDayNextSlot]) {
      assert.equal(result.status,0,result.stderr);
      assert.match(JSON.parse(result.stdout).reason,/종료됐는지 확인할 수 없어/);
    }
    assert.equal(await readFile(log,'utf8'),'auth\nprompt received\n');
    const nextDay='2026-12-07', later=nextDay+'T00:32:00.000Z';
    const newSession=await packet('0030Z.json',later,nextDay+'T00:30:00.000Z');
    assert.equal((await recoverKrxSlot(root,first.file,new Date(later))).action,'skip');
    await setUsage(later);
    const authorizedLocalOnlyRun=run(newSession,later,'next-day-local-only');
    // The retained marker applies only to the old day. The new session can pass
    // authentication and decline external dispatch; the old observation is never retried.
    assert.equal(authorizedLocalOnlyRun.status,0,authorizedLocalOnlyRun.stderr);
    assert.match(JSON.parse(authorizedLocalOnlyRun.stdout).reason,/외부 모델 처리 허가/);
    assert.equal(await readFile(log,'utf8'),'auth\nprompt received\nauth\n');
    assert.deepEqual(await readdir(join(root,nextDay,'claims')),[]);
    assert.deepEqual((await readdir(claims)).sort(),recorded);
  });
