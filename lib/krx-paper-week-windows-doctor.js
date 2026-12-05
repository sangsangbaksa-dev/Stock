import {win32 as path} from 'node:path';
import {krxPaperWeekTaskName,krxPaperWeekWindowsTriggers} from './krx-paper-week-windows.js';
import {parseKrxPaperWeekEvidence} from '../public/krx-paper-week-evidence.js';

const sha256=/^[0-9a-f]{64}$/;
const epoch=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?(?:Z|[+-]\d\d:\d\d)$/.test(value)
  ?Date.parse(value):NaN;
const seconds=value=>{
  const parts=typeof value==='string'&&/^P(?:(\d{1,2})D)?(?:T(?:(\d{1,2})H)?(?:(\d{1,3})M)?(?:(\d{1,6})S)?)?$/.exec(value);
  return parts&&parts.slice(1).some(Boolean)?Number(parts[1]||0)*86400+Number(parts[2]||0)*3600+Number(parts[3]||0)*60+Number(parts[4]||0):NaN;
};
const normalPath=value=>typeof value==='string'&&/^[a-z]:[\\/]/i.test(value)
  ?path.normalize(value).replace(/[\\/]+$/,'').toLowerCase():null;
const samePath=(one,two)=>normalPath(one)!==null&&normalPath(one)===normalPath(two);
const bool=(value,desired,unclear)=>value===String(desired)||value===desired||((value==null||value==='')&&unclear===desired);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const runtimeStates=new Set(['Ready','Running','Disabled','Queued','Unknown']);
const closeAt=(plan,day)=>Date.parse(day+'T'+plan.calendar[day].close+':00+09:00');
const halfHour=30*60000;

function expectedTicks(trigger){
  const start=epoch(trigger.startAt),n=trigger.durationMinutes?1+Math.floor((trigger.durationMinutes-1)/30):1;
  return Array.from({length:n},(_,i)=>start+i*halfHour);
}

// A task installed after the opening of a plan can omit elapsed launches.
// Validate every listed launch against the original algorithm, and require
// every still-future one. This deliberately cannot prove historical wakes.
function inspectSchedule(triggers,plan,now){
  if(!Number.isFinite(+now)||!Array.isArray(triggers)||triggers.length<1||triggers.length>7||!plan)return null;
  try{
    const original=krxPaperWeekWindowsTriggers(plan,new Date(closeAt(plan,plan.days[0])-60000));
    const allowed=original.filter(t=>!t.expiryOnly).map(t=>expectedTicks(t));
    const reconcile=original.find(t=>t.expiryOnly);
    const seen=new Set(),categories=new Set();
    let expirySeen=false;
    for(const t of triggers){
      if(!t||t.type!=='TimeTrigger'||!bool(t.enabled,true,true))return null;
      const start=epoch(t.startAt),end=epoch(t.endAt);
      if(t.id==='PaperExpiryReconcile'||(!t.id&&start===epoch(reconcile.startAt))){
        if(expirySeen||start!==epoch(reconcile.startAt)||end!==epoch(reconcile.endAt)||t.repetition)return null;
        expirySeen=true;
        continue;
      }
      if(t.id||end!==plan.expires||start>=end)return null;
      const cluster=allowed.findIndex(ticks=>ticks.includes(start));
      if(cluster<0||categories.has(cluster))return null;
      categories.add(cluster);
      const ticks=allowed[cluster].filter(at=>at>=start);
      if(ticks.length===1){
        if(t.repetition)return null;
      }else if(!t.repetition||seconds(t.interval)!==1800||seconds(t.duration)!==(ticks.length-1)*1800+60||
          !bool(t.stopAtDurationEnd,false,false))return null;
      for(const at of ticks)seen.add(at);
    }
    const future=allowed.flat().filter(at=>at>+now).sort((a,b)=>a-b);
    if(!expirySeen||!future.every(at=>seen.has(at)))return null;
    const expiryAt=epoch(reconcile.startAt);
    return {remainingEvaluationWakes:future.length,nextEvaluationAt:future.length?new Date(future[0]).toISOString():null,
      nextExpiryReconciliationAt:expiryAt>+now?new Date(expiryAt).toISOString():null};
  }catch{return null;}
}

export function matchesKrxPaperWeekWindowsSchedule(triggers,plan,now){
  return inspectSchedule(triggers,plan,now)!==null;
}

// Prove configured, still-future triggers only. A scheduler entry is not
// evidence that this machine will be awake or the principal logged in then.
function describeLaunch(definition,runtime,schedule){
  if(definition!=='matches'||!schedule)return {state:'unverified',remainingEvaluationWakes:null,
    nextEvaluationAt:null,nextExpiryReconciliationAt:null,conditions:null};
  const state=runtime==='Disabled'?'disabled':!['Ready','Queued','Running'].includes(runtime)?'runtime-unverified':
    schedule.remainingEvaluationWakes?'evaluation-scheduled':
      schedule.nextExpiryReconciliationAt?'reconciliation-only':'no-future-wakes';
  return {state,...schedule,conditions:{requiresInteractiveLogon:true,wakesComputer:false,catchesUpMissedStarts:false}};
}

export function inspectKrxPaperWeekWindowsTask(snapshot,{manifestPath,rawSha,plan,userSid,nodePath,root,now}){
  const absent=(state,issue)=>({definition:state,runtime:null,pin:'unavailable',remainingSchedule:'unavailable',
    issues:[issue],launch:describeLaunch(state)});
  if(snapshot?.state==='missing')return absent('missing','task-not-installed');
  if(snapshot?.state!=='installed'||!snapshot.definition)return absent('unavailable','task-query-unavailable');
  const task=snapshot.definition,issues=[];
  const arg=typeof task.arguments==='string'&&/^scripts\/krx-paper-week\.mjs "([^"\r\n]+)" --manifest-sha256=([a-f0-9]{64})$/.exec(task.arguments);
  const pin=arg&&arg[1]===manifestPath&&rawSha
    ?(arg[2]===rawSha?'matches':'mismatch'):'unavailable';
  if((task.uri&&task.uri!=='\\'+krxPaperWeekTaskName)||task.actionCount!==1||task.actionType!=='Exec'||!samePath(task.node,nodePath)||
    !samePath(task.workingDirectory,root)||!arg||arg[1]!==manifestPath)issues.push('launcher-mismatch');
  if(pin==='mismatch')issues.push('manifest-bytes-changed');
  if(task.principalCount!==1||task.principalSid!==userSid||(task.actionContext&&task.actionContext!==task.principalId)||
    task.logonType!=='InteractiveToken'||task.runLevel!=='LeastPrivilege')issues.push('principal-mismatch');
  const policy=task.settings;
  if(!policy||(policy.multipleInstances||'IgnoreNew')!=='IgnoreNew'||!bool(policy.onDemand,false,true)||
    !bool(policy.disallowBatteryStart,false,true)||!bool(policy.stopOnBattery,false,true)||
    !bool(policy.catchUp,false,false)||!bool(policy.wake,false,false)||!bool(policy.runOnlyWhenIdle,false,false)||
    !bool(policy.runOnlyWithNetwork,false,false)||policy.restartOnFailure||seconds(policy.maxRuntime)!==240)issues.push('policy-mismatch');
  const schedule=plan?inspectSchedule(task.triggers,plan,now):null;
  const remainingSchedule=plan?(schedule?'matches-remaining':'mismatch'):'unavailable';
  if(remainingSchedule==='mismatch')issues.push('trigger-mismatch');
  const definition=issues.length?'review':(plan&&pin==='matches'?'matches':'unverified');
  const runtime=runtimeStates.has(snapshot.runtimeState)?snapshot.runtimeState:null;
  return {definition,runtime,pin,remainingSchedule,issues,launch:describeLaunch(definition,runtime,schedule)};
}

const fileState=file=>file?.state==='missing'?'missing':'unreadable';
const noReceipt=(state,published='unavailable')=>({state,published,verifiedDays:null,legacyVerifiedDays:null,
  coverageOnlyDays:null,comparisonState:null,expectedDays:5});
const comparisonStates=new Set(['pending','complete','unverified']);
const checkedEvidence=(receipt,plan,now)=>{
  const parsed=parseKrxPaperWeekEvidence(receipt,{now:+now});
  const generated=Date.parse(parsed.generatedAt);
  if(generated>+now||parsed.weekId!==plan.weekId||parsed.expectedDays.some((d,i)=>d!==plan.days[i])||
      parsed.days.some(record=>['verified','coverage-only'].includes(record.state)&&generated<closeAt(plan,record.day))||
      ((parsed.state==='expired')!==(generated>=plan.expires)))throw Error('receipt-evidence-mismatch');
  return parsed;
};
// The shared parser owns the complete public receipt schema (including any
// compatible version upgrades). Compare its normalized fields, including any
// reportable provenance, without depending on JSON object-key order.
const sortedValue=value=>Array.isArray(value)?value.map(sortedValue):
  value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sortedValue(value[key])])):value;
const canonicalEvidence=receipt=>JSON.stringify(sortedValue(receipt));

// Inspect the fixed local per-plan evidence. The globally published summary is
// corroboration only; another week or a spoofed launcher result cannot count.
export function inspectKrxPaperWeekWindowsReceipt(files,{plan,normalizedDigest,now}){
  if(!plan||!sha256.test(normalizedDigest)||!Number.isFinite(+now))return noReceipt('unavailable');
  const {binding,final,progress,published}=files??{};
  if(binding?.state!=='ok')return noReceipt(fileState(binding));
  if(!exact(binding.value,['digest'])||binding.value.digest!==normalizedDigest)return noReceipt('binding-mismatch');
  let receipt;
  try{
    if(final?.state==='ok'){
      if(!exact(final.value,['digest','status'])||final.value.digest!==normalizedDigest)return noReceipt('binding-mismatch');
      receipt=checkedEvidence(final.value.status,plan,now);
      if(receipt.state==='waiting')return noReceipt('invalid');
    }else if(final?.state==='missing'){
      if(progress?.state!=='ok')return noReceipt(fileState(progress));
      receipt=checkedEvidence(progress.value,plan,now);
      if(receipt.state!=='waiting')return noReceipt('invalid');
    }else return noReceipt('unreadable');
  }catch{return noReceipt('invalid');}
  let publishedState=fileState(published);
  if(published?.state==='ok'){
    try{
      const latest=checkedEvidence(published.value,plan,now);
      publishedState=canonicalEvidence(latest)===canonicalEvidence(receipt)?'matches':'out-of-sync';
    }catch{publishedState='out-of-sync';}
  }
  const coverageOnlyDays=receipt.days.filter(row=>row.state==='coverage-only').length;
  // V1 recorded synthetic and local evidence without distinct qualification.
  // Do not use its original complete label or count as today's proof.
  if(receipt.version===1)return {...noReceipt('legacy',publishedState),
    legacyVerifiedDays:receipt.verifiedDays,coverageOnlyDays};
  if(receipt.version!==2)return noReceipt('invalid',publishedState);
  return {...noReceipt(receipt.state==='waiting'&&+now>=plan.expires?'reconcile-required':receipt.state,publishedState),
    verifiedDays:receipt.verifiedDays,coverageOnlyDays,
    comparisonState:comparisonStates.has(receipt.comparisonState)?receipt.comparisonState:null};
}
