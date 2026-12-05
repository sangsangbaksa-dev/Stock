import {win32 as path} from 'node:path';
import {krxWindowsTaskArguments,krxWindowsTaskInterval,krxWindowsTaskExecutionLimit} from './krx-windows-task.js';

const isObject=value=>value&&typeof value==='object'&&!Array.isArray(value);
const normalPath=value=>typeof value==='string'&&/^[a-z]:[\\/]/i.test(value)
  ?path.normalize(value).replace(/[\\/]+$/,'').toLowerCase():null;
const samePath=(actual,expected)=>normalPath(actual)!==null&&normalPath(actual)===normalPath(expected);
const trueOrDefault=(value,dflt)=>value===true||value==='true'||((value===undefined||value===null||value==='')&&dflt);
const falseOrDefault=(value,dflt)=>value===false||value==='false'||((value===undefined||value===null||value==='')&&dflt);
const durationSeconds=value=>{
  const parsed=typeof value==='string'&&/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if(!parsed||!parsed.slice(1).some(Boolean))return null;
  return parsed.slice(1).reduce((total,n,i)=>total+(+n||0)*[86400,3600,60,1][i],0);
};
const aligned=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?(?:Z|[+-]\d\d:\d\d)$/.test(value)
  && Number.isFinite(Date.parse(value))&&((Date.parse(value)%1800000)+1800000)%1800000===120000;
const utc=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT/.test(value)
  && Number.isFinite(Date.parse(value))&&Date.parse(value)>=946684800000?new Date(value).toISOString():null;
const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
const taskStates=new Set(['Ready','Running','Disabled','Queued','Unknown']);
const windowsResultStates=new Map([
  [0,'launcher-exit-0'],[1,'launcher-exit-1'],[0x00041300,'scheduler-ready'],[0x00041301,'scheduler-running'],
  [0x00041302,'scheduler-disabled'],[0x00041303,'scheduler-never-run'],[0x00041304,'scheduler-no-more-runs'],
  [0x00041305,'scheduler-not-scheduled'],[0x00041306,'scheduler-terminated'],
  [0x80070002,'launcher-not-found'],[0x80070003,'launcher-path-not-found'],[0x8007010b,'working-directory-invalid'],
  [0x80070005,'scheduler-access-denied'],[0x8004131f,'scheduler-already-running'],
  [0x80041320,'scheduler-account-not-logged-on'],
]);

// A scheduler process exit is not evidence that quotes, rules, or model work succeeded.
export function classifyKrxWindowsTaskResult(raw){
  if(!Number.isInteger(raw)||raw< -0x80000000||raw>0xffffffff)return {code:null,state:'unknown'};
  const code=raw>>>0;
  const state=windowsResultStates.get(code)??(code>=0x80000000?'windows-error':'nonzero-result');
  return {code:'0x'+code.toString(16).toUpperCase().padStart(8,'0'),state};
}

export function inspectKrxWindowsTask(snapshot,{nodePath,workingDirectory,userSid}={}){
  if(!isObject(snapshot)||snapshot.state==='unavailable')return {state:'unavailable',issues:['task-query-unavailable']};
  if(snapshot.state==='missing')return {state:'missing',issues:['task-not-installed']};
  if(snapshot.state!=='installed'||!isObject(snapshot.definition))return {state:'unavailable',issues:['task-definition-unavailable']};
  const task=snapshot.definition,d=snapshot.details??{},issues=[];
  const state=taskStates.has(snapshot.runtimeState)?snapshot.runtimeState:null;
  if(state==='Disabled'||!trueOrDefault(task.enabled,true))issues.push('task-disabled');
  if(task.actionCount!==1||!samePath(task.nodePath,nodePath)||!samePath(task.workingDirectory,workingDirectory)||
      typeof task.arguments!=='string'||task.arguments.trim()!==krxWindowsTaskArguments)issues.push('launcher-mismatch');
  const expectedSid=typeof userSid==='string'&&/^S-1-5-21-[0-9]+-[0-9]+-[0-9]+-[0-9]+$/.test(userSid);
  const principalChecks={single:task.principalCount===1,identity:expectedSid&&task.userSid===userSid,
    interactive:task.logonType==='InteractiveToken',leastPrivilege:task.runLevel==='LeastPrivilege'};
  const identitySources=Object.fromEntries(['xmlPresent','nativePresent','xmlSid','nativeSid','xmlCurrent','nativeCurrent',
    'xmlLocal','nativeLocal','localSidResolved'].map(key=>[key,task.identitySources?.[key]===true]));
  identitySources.expectedSidShape=expectedSid;
  if(Object.values(principalChecks).some(ok=>!ok))issues.push('principal-mismatch');
  if(task.triggerCount!==1||task.triggerType!=='TimeTrigger'||!aligned(task.startAt)||!trueOrDefault(task.triggerEnabled,true)||
      durationSeconds(task.interval)!==durationSeconds(krxWindowsTaskInterval)||Boolean(task.repetitionDuration)||
      Boolean(task.endAt)||!falseOrDefault(task.stopAtDurationEnd,true))issues.push('trigger-mismatch');
  if((task.multipleInstances||'IgnoreNew')!=='IgnoreNew'||!falseOrDefault(task.startWhenAvailable,true)||
      !falseOrDefault(task.wakeToRun,true)||!falseOrDefault(task.disallowStartOnBattery,false)||
      !falseOrDefault(task.stopOnBattery,false)||!falseOrDefault(task.runOnlyIfIdle,true)||
      !falseOrDefault(task.runOnlyIfNetworkAvailable,true)||
      durationSeconds(task.executionTimeLimit)!==durationSeconds(krxWindowsTaskExecutionLimit))issues.push('policy-mismatch');
  return {state:issues.length?'review':'matched',runtimeState:state,issues,principalChecks,...(!principalChecks.identity?{identitySources}:{}),
    lastRunAt:utc(d.lastRunAt),nextRunAt:utc(d.nextRunAt),missedRuns:count(d.missedRuns),
    lastResult:classifyKrxWindowsTaskResult(d.lastResult)};
}
