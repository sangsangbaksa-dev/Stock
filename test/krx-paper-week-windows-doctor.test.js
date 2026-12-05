import test from 'node:test';
import assert from 'node:assert/strict';
import {krxPaperWeekWindowsTriggers} from '../lib/krx-paper-week-windows.js';
import {inspectKrxPaperWeekWindowsReceipt,inspectKrxPaperWeekWindowsTask,
  matchesKrxPaperWeekWindowsSchedule} from '../lib/krx-paper-week-windows-doctor.js';

const days=['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'];
const expiresAt='2026-12-12T00:00:00.007Z';
const plan={weekId:'local-operator-do-not-disclose',days,expiresAt,expires:Date.parse(expiresAt),
  calendar:Object.fromEntries(days.map((d,i)=>[d,{open:'09:00',close:i===1?'16:00':'15:30'}])),evidenceDirectory:'private'};
const early=new Date('2026-12-07T06:29Z'),later=new Date('2026-12-08T08:03Z');
const privateValues={manifestPath:'C:\\운영\\private fixture.json',rawSha:'b'.repeat(64),plan,
  userSid:'S-1-5-21-10-11-12-1000',nodePath:'C:\\Program Files\\nodejs\\node.exe',root:'C:\\운영\\Stock',now:early};
const format=trigger=>({
  type:'TimeTrigger',id:trigger.expiryOnly?'PaperExpiryReconcile':'',enabled:'true',
  startAt:trigger.startAt,endAt:trigger.endAt,repetition:!!trigger.repeatMinutes,
  interval:trigger.repeatMinutes?'PT30M':'',duration:trigger.durationMinutes?'PT'+trigger.durationMinutes+'M':'',
  stopAtDurationEnd:trigger.repeatMinutes?'false':'',
});
const task=(at=early)=>({state:'installed',runtimeState:'Disabled',definition:{
  uri:'\\MarketDesk-KRX-Paper-5',actionCount:1,actionType:'Exec',actionContext:'Operator',
  node:privateValues.nodePath,workingDirectory:privateValues.root,
  arguments:'scripts/krx-paper-week.mjs "'+privateValues.manifestPath+'" --manifest-sha256='+privateValues.rawSha,
  principalCount:1,principalId:'Operator',principalSid:privateValues.userSid,logonType:'InteractiveToken',
  runLevel:'LeastPrivilege',triggers:krxPaperWeekWindowsTriggers(plan,at).map(format),
  settings:{multipleInstances:'IgnoreNew',onDemand:'false',disallowBatteryStart:'false',stopOnBattery:'false',
    catchUp:'false',wake:'false',restartOnFailure:false,maxRuntime:'PT4M'},
}});

test('reports the disabled registry state and exact manifest bind without revealing the local action, SHA, path or identity',()=>{
  const result=inspectKrxPaperWeekWindowsTask(task(),privateValues);
  assert.equal(result.definition,'matches');
  assert.equal(result.runtime,'Disabled');
  assert.equal(result.pin,'matches');
  assert.equal(result.remainingSchedule,'matches-remaining');
  assert.deepEqual(result.issues,[]);
  assert.equal(result.launch.state,'disabled');
  assert.equal(result.launch.nextEvaluationAt,'2026-12-07T06:32:00.000Z');
  for(const name of ['manifestPath','rawSha','userSid','nodePath','root'])assert(!JSON.stringify(result).includes(privateValues[name]));
  assert.equal(inspectKrxPaperWeekWindowsTask({state:'missing'},privateValues).definition,'missing');
  assert.equal(inspectKrxPaperWeekWindowsTask({state:'unavailable'},privateValues).definition,'unavailable');
});

test('native omitted concurrency uses the documented safe IgnoreNew default; explicit alternatives fail',()=>{
  const fallback=task(); delete fallback.definition.settings.multipleInstances;
  assert.equal(inspectKrxPaperWeekWindowsTask(fallback,privateValues).definition,'matches');
  fallback.definition.settings.multipleInstances='Parallel';
  assert.deepEqual(inspectKrxPaperWeekWindowsTask(fallback,privateValues).issues,['policy-mismatch']);
});

test('distinguishes changed exact bytes from a different/missing manifest and never accepts an extra launch path',()=>{
  const rawDiff=inspectKrxPaperWeekWindowsTask(task(),{...privateValues,rawSha:'c'.repeat(64)});
  assert.equal(rawDiff.pin,'mismatch');
  assert.deepEqual(rawDiff.issues,['manifest-bytes-changed']);
  const changed=task();
  changed.definition.arguments=changed.definition.arguments.replace(privateValues.manifestPath,'\\\\remote\\other.json');
  assert.deepEqual(inspectKrxPaperWeekWindowsTask(changed,privateValues).issues,['launcher-mismatch']);
  const outside=task();
  outside.definition.actionCount=2;
  outside.definition.settings.catchUp='true';
  outside.definition.principalId='Admin';
  assert.deepEqual(inspectKrxPaperWeekWindowsTask(outside,privateValues).issues,
    ['launcher-mismatch','principal-mismatch','policy-mismatch']);
  assert.equal(inspectKrxPaperWeekWindowsTask(task(),{...privateValues,rawSha:null,plan:null}).definition,'unverified');
});

test('permits planned second-day partial windows after earlier wakes elapsed, but blocks omitted future ticks',()=>{
  const original=task().definition.triggers;
  const laterDef=task(later).definition.triggers;
  assert(matchesKrxPaperWeekWindowsSchedule(original,plan,later));
  assert(matchesKrxPaperWeekWindowsSchedule(laterDef,plan,later));
  assert(!matchesKrxPaperWeekWindowsSchedule(laterDef,plan,early));
  assert(!matchesKrxPaperWeekWindowsSchedule(original.filter((_,i)=>i!==2),plan,early));
  assert(!matchesKrxPaperWeekWindowsSchedule(original.filter(t=>t.id==='PaperExpiryReconcile'),plan,early));
});

test('after a missed sleep/reboot window, readback lists only still-future configured evaluations',()=>{
  const definition={...task(),runtimeState:'Ready'};
  const before=inspectKrxPaperWeekWindowsTask(definition,privateValues).launch;
  assert.equal(before.remainingEvaluationWakes,36);
  const after=inspectKrxPaperWeekWindowsTask(definition,{...privateValues,now:new Date('2026-12-07T07:13:00Z')}).launch;
  assert.equal(after.state,'evaluation-scheduled');
  assert.equal(after.remainingEvaluationWakes,34);
  assert.equal(after.nextEvaluationAt,'2026-12-07T07:32:00.000Z');
  assert.deepEqual(after.conditions,{requiresInteractiveLogon:true,wakesComputer:false,catchesUpMissedStarts:false});
});

test('matching task with no future evaluations distinguishes expiry-only reconciliation, exhaustion, and disabled runtime',()=>{
  const definition={...task(),runtimeState:'Ready'};
  const liveAt=now=>inspectKrxPaperWeekWindowsTask(definition,{...privateValues,now:new Date(now)});
  const only=liveAt('2026-12-11T23:59:00Z');
  assert.equal(only.definition,'matches');
  assert.equal(only.launch.state,'reconciliation-only');
  assert.equal(only.launch.remainingEvaluationWakes,0);
  assert.equal(only.launch.nextEvaluationAt,null);
  assert.equal(only.launch.nextExpiryReconciliationAt,'2026-12-12T00:00:01.000Z');
  assert.equal(liveAt(expiresAt).launch.state,'reconciliation-only');
  const over=liveAt('2026-12-12T00:00:01Z');
  assert.equal(over.definition,'matches');
  assert.equal(over.launch.state,'no-future-wakes');
  assert.equal(over.launch.nextExpiryReconciliationAt,null);
  const disabled=inspectKrxPaperWeekWindowsTask(task(),{...privateValues,now:new Date('2026-12-11T23:59:00Z')});
  assert.equal(disabled.launch.state,'disabled');
  assert.equal(disabled.launch.remainingEvaluationWakes,0);
  assert.equal(disabled.launch.nextExpiryReconciliationAt,'2026-12-12T00:00:01.000Z');
});

test('unread or changed launch settings cannot advertise an eligible evaluation',()=>{
  const unverified=inspectKrxPaperWeekWindowsTask({state:'unavailable'},privateValues).launch;
  assert.equal(unverified.state,'unverified');
  assert.equal(unverified.remainingEvaluationWakes,null);
  assert.equal(unverified.conditions,null);
  const drifted={...task(),runtimeState:'Ready'};
  drifted.definition.settings.wake='true';
  assert.deepEqual(inspectKrxPaperWeekWindowsTask(drifted,privateValues).launch,unverified);
  const wrongPin=inspectKrxPaperWeekWindowsTask({...task(),runtimeState:'Ready'},{...privateValues,rawSha:'c'.repeat(64)});
  assert.deepEqual(wrongPin.launch,unverified);
  assert.equal(inspectKrxPaperWeekWindowsTask({...task(),runtimeState:'Unknown'},privateValues).launch.state,'runtime-unverified');
});

test('checks session, completion boundary and bounded nonrepeating expiry reconciliation',()=>{
  const all=task().definition.triggers;
  const last=all.at(-1);
  assert.equal(last.startAt,'2026-12-12T00:00:01Z');
  const normalized=all.map(t=>({...t,interval:t.interval==='PT30M'?'P0DT1800S':t.interval,
    startAt:t.startAt.replace('Z','+00:00')}));
  assert(matchesKrxPaperWeekWindowsSchedule(normalized,plan,early));
  for(const mutation of [
    t=>t[0].endAt='2026-12-12T00:00:00.000Z',
    t=>t[1].startAt='2026-12-08T06:32:00Z',
    t=>t[1].interval='PT29M',
    t=>t[0].duration='PT211M',
    t=>t[0].enabled='false',
    t=>t.at(-1).repetition=true,
    t=>t.at(-1).endAt='2026-12-12T00:05:01Z',
  ]){
    const clone=structuredClone(all);mutation(clone);
    assert(!matchesKrxPaperWeekWindowsSchedule(clone,plan,early));
  }
});

const digest='c'.repeat(64),ok=value=>({state:'ok',value}),missing={state:'missing'};
const receipt=(state='waiting',verifiedDays=2,generatedAt='2026-12-08T07:01:00.000Z')=>({
  version:1,kind:'krx-paper-week',mode:'paper-only',state,weekId:plan.weekId,generatedAt,
  expectedDays:days,days:days.map((day,i)=>({day,state:i<verifiedDays?'verified':state==='expired'?'missing':'waiting'})),
  verifiedDays,noLiveOrders:true,
});
const modern=(state='waiting',verifiedDays=2,generatedAt='2026-12-08T07:01:00.000Z',
  comparisonState=state==='complete'?'complete':'pending')=>{
  const v1=receipt(state,verifiedDays,generatedAt);
  return {...v1,version:2,comparisonState,
    days:v1.days.map(row=>({...row,reasonCode:row.state==='verified'?null:
      row.state==='waiting'?'before-close':'not-observed-before-deadline'}))};
};
const local=(progress=receipt())=>({binding:ok({digest}),final:missing,progress:ok(progress),published:ok(progress)});
const check=(files=local(),now=new Date('2026-12-08T07:02Z'))=>inspectKrxPaperWeekWindowsReceipt(files,{plan,normalizedDigest:digest,now});

test('valid legacy progress is historical before and after expiry, not current verification',()=>{
  const historical={state:'legacy',published:'matches',verifiedDays:null,legacyVerifiedDays:2,
    coverageOnlyDays:0,comparisonState:null,expectedDays:5};
  assert.deepEqual(check(),historical);
  assert.deepEqual(check(local(),new Date(expiresAt)),historical);
  assert.equal(check({...local(),published:missing}).published,'missing');
  assert.equal(check({...local(),published:ok({...receipt(),weekId:'other-plan'})}).published,'out-of-sync');
  const reordered=Object.fromEntries(Object.entries(receipt()).reverse());
  assert.equal(check({...local(),published:ok(reordered)}).published,'matches');
});

test('wave-two coverage-only days never count as replay and cannot be booked before that session closes',()=>{
  const mixed=receipt('waiting',1);
  mixed.days[1].state='coverage-only';
  assert.deepEqual(check(local(mixed)),{state:'legacy',published:'matches',verifiedDays:null,legacyVerifiedDays:1,
    coverageOnlyDays:1,comparisonState:null,expectedDays:5});
  assert.equal(check({...local(mixed),published:ok(receipt('waiting',1))}).published,'out-of-sync');
  assert.equal(check(local({...mixed,generatedAt:'2026-12-08T06:59:00.000Z'})).state,'invalid');
});

test('accepts only matching terminal receipt with actual calendar and state, not the global latest alone',()=>{
  const at=new Date('2026-12-12T01:00Z');
  const frozen=receipt('complete',5,'2026-12-11T06:31:00.000Z');
  const expired=receipt('expired',2,'2026-12-12T00:03:00.000Z');
  const files=terminal=>({...local(),final:ok({digest,status:terminal}),published:ok(terminal)});
  const legacy=(count)=>({state:'legacy',published:'matches',verifiedDays:null,legacyVerifiedDays:count,
    coverageOnlyDays:0,comparisonState:null,expectedDays:5});
  const historical=check(files(frozen),at);
  assert.deepEqual(historical,legacy(5));
  assert.deepEqual(check(files(expired),at),legacy(2));
  assert(!JSON.stringify(historical).includes(plan.weekId));
  assert(!JSON.stringify(historical).includes(digest));
  assert.equal(check(files({...frozen,comparisonState:'complete'}),at).state,'invalid');
  assert.equal(check({...local(),binding:missing,published:ok(frozen)},at).verifiedDays,null);
  assert.equal(check({...files(expired),binding:ok({digest:'d'.repeat(64)})},at).state,'binding-mismatch');
  assert.equal(check({...files(expired),final:ok({digest:'d'.repeat(64),status:expired})},at).state,'binding-mismatch');
  assert.equal(check(files({...frozen,generatedAt:'2026-12-12T00:05:00.000Z'}),at).state,'invalid');
  assert.equal(check(files({...expired,generatedAt:'2026-12-11T23:55:00.000Z'}),at).state,'invalid');
  assert.equal(check(files({...frozen,generatedAt:'2026-12-11T06:29:00.000Z'}),at).state,'invalid');
  assert.equal(check({...files(frozen),final:{state:'unreadable'}},at).verifiedDays,null);
});

test('version two distinguishes comparison completion, incomplete evidence, and missed expiry without upgrading history',()=>{
  const partial=modern();
  assert.deepEqual(check(local(partial)),{state:'waiting',published:'matches',verifiedDays:2,legacyVerifiedDays:null,
    coverageOnlyDays:0,comparisonState:'pending',expectedDays:5});
  assert.equal(check(local(partial),new Date(expiresAt)).state,'reconcile-required');
  const at=new Date('2026-12-12T01:00Z');
  const complete=modern('complete',5,'2026-12-11T06:31:00.000Z');
  const unverified=modern('expired',5,'2026-12-12T00:03:00.000Z','unverified');
  const terminal=(value,published=value)=>({...local(),final:ok({digest,status:value}),published:ok(published)});
  assert.deepEqual(check(terminal(complete),at),{state:'complete',published:'matches',verifiedDays:5,legacyVerifiedDays:null,
    coverageOnlyDays:0,comparisonState:'complete',expectedDays:5});
  assert.deepEqual(check(terminal(unverified),at),{state:'expired',published:'matches',verifiedDays:5,legacyVerifiedDays:null,
    coverageOnlyDays:0,comparisonState:'unverified',expectedDays:5});
  assert.equal(check(terminal(complete,receipt('complete',5,complete.generatedAt)),at).published,'out-of-sync');
  assert.equal(check(terminal(complete,{...complete,generatedAt:'2026-12-11T06:31:00.001Z'}),at).published,'out-of-sync');
});
