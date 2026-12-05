import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectKrxWindowsTask,classifyKrxWindowsTaskResult} from '../lib/krx-windows-doctor.js';
import {krxWindowsTaskArguments,krxWindowsTaskXml} from '../lib/krx-windows-task.js';

const expected={nodePath:'C:\\Program Files\\nodejs\\node.exe',workingDirectory:'D:\\Stock & Desk',userSid:'S-1-5-21-123-456-789-1001'};
const definition={
  ...expected,actionCount:1,arguments:krxWindowsTaskArguments,principalCount:1,logonType:'InteractiveToken',runLevel:'LeastPrivilege',
  triggerCount:1,triggerType:'TimeTrigger',startAt:'2026-12-07T09:32:00+09:00',triggerEnabled:'true',interval:'PT30M',
  repetitionDuration:'',endAt:'',stopAtDurationEnd:'false',enabled:'true',multipleInstances:'IgnoreNew',
  startWhenAvailable:'false',wakeToRun:'false',disallowStartOnBattery:'false',stopOnBattery:'false',
  runOnlyIfIdle:'false',runOnlyIfNetworkAvailable:'false',executionTimeLimit:'PT13M',
};
const installed={state:'installed',runtimeState:'Ready',definition,
  details:{lastRunAt:'1999-11-30T00:00:00Z',nextRunAt:'2026-12-07T00:32:00+00:00',missedRuns:0,lastResult:0x41303}};
const examine=change=>inspectKrxWindowsTask({...installed,definition:{...definition,...change}},expected);

test('matched definition reports native result separately and does not disclose paths, arguments, or SID',()=>{
  const result=examine({nodePath:'c:/Program Files/nodejs/NODE.EXE',workingDirectory:'D:/stock & desk/'});
  assert.equal(result.state,'matched');
  assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.principalChecks,{single:true,identity:true,interactive:true,leastPrivilege:true});
  assert.deepEqual(result.lastResult,{state:'scheduler-never-run',code:'0x00041303'});
  assert.equal(result.lastRunAt,null);
  assert.equal(result.nextRunAt,'2026-12-07T00:32:00.000Z');
  assert.equal(result.missedRuns,0);
  assert.doesNotMatch(JSON.stringify(result),/program files|node\.exe|S-1-5|stock & desk|--env-file/i);
});

test('doctor names unsupported scheduler states without claiming that a task was launched',()=>{
  for(const [state,issue] of [['missing','task-not-installed'],['unavailable','task-query-unavailable']]){
    assert.deepEqual(inspectKrxWindowsTask({state},expected),{state,issues:[issue]});
  }
  assert.deepEqual(inspectKrxWindowsTask({state:'installed'},expected),{
    state:'unavailable',issues:['task-definition-unavailable'],
  });
  assert.deepEqual(examine({enabled:'false'}).issues,['task-disabled']);
});

test('doctor detects wrong checkout, pasted arguments, extra actions, and elevated/mismatched principal',()=>{
  for(const change of [
    {nodePath:'C:\\stale\\node.exe'},{workingDirectory:'D:\\old-stock'},{actionCount:2},
    {arguments:krxWindowsTaskArguments+' --status'},{nodePath:'\\\\share\\node.exe'},
  ]) assert.deepEqual(examine(change).issues,['launcher-mismatch']);
  for(const change of [
    {principalCount:2},{userSid:'S-1-5-21-9999-9999-9999-1000'},{logonType:'Password'},{runLevel:'HighestAvailable'},
  ]) assert.deepEqual(examine(change).issues,['principal-mismatch']);
  const system=inspectKrxWindowsTask({...installed,definition:{...definition,userSid:'S-1-5-18'}},
    {...expected,userSid:'S-1-5-18'});
  assert.deepEqual(system.principalChecks,{single:true,identity:false,interactive:true,leastPrivilege:true});
  assert.deepEqual(system.issues,['principal-mismatch']);
});

test('doctor accepts equivalent ISO durations but rejects skipped, shifted, or catch-up policy',()=>{
  assert.equal(examine({interval:'PT1800S',executionTimeLimit:'PT780S',startAt:'2026-12-07T00:32:00.0000000+00:00'}).state,'matched');
  for(const change of [
    {triggerCount:2},{triggerType:'BootTrigger'},{startAt:'2026-12-07T00:31:59.999Z'},{startAt:'2026-12-07T00:32:00'},
    {triggerEnabled:'false'},{interval:'PT29M'},{repetitionDuration:'PT120M'},{endAt:'2030-12-07T00:32:00Z'},{stopAtDurationEnd:'true'},
  ]) assert.deepEqual(examine(change).issues,['trigger-mismatch']);
  for(const change of [
    {multipleInstances:'Parallel'},{startWhenAvailable:'true'},{wakeToRun:'true'},{runOnlyIfIdle:'true'},
    {runOnlyIfNetworkAvailable:'true'},{disallowStartOnBattery:'true'},{stopOnBattery:'true'},{executionTimeLimit:'PT14M'},
  ]) assert.deepEqual(examine(change).issues,['policy-mismatch']);
});

test('Windows error numbers use unsigned HRESULT while exit zero remains launcher-only',()=>{
  assert.deepEqual(classifyKrxWindowsTaskResult(0),{code:'0x00000000',state:'launcher-exit-0'});
  assert.deepEqual(classifyKrxWindowsTaskResult(-2147024894),{code:'0x80070002',state:'launcher-not-found'});
  assert.deepEqual(classifyKrxWindowsTaskResult(0x80041320),{code:'0x80041320',state:'scheduler-account-not-logged-on'});
  assert.deepEqual(classifyKrxWindowsTaskResult('0'),{code:null,state:'unknown'});
});

test('generated Windows action tracks the same launcher and timing constants the doctor checks',()=>{
  const xml=krxWindowsTaskXml({...expected,now:new Date('2026-12-07T00:27:00.000Z')});
  assert.ok(xml.includes('<Arguments>'+krxWindowsTaskArguments+'</Arguments>'));
  assert.match(xml,/<StartBoundary>2026-12-07T00:32:00Z<\/StartBoundary>/);
  assert.match(xml,/<Interval>PT30M<\/Interval>/);
  assert.match(xml,/<ExecutionTimeLimit>PT13M<\/ExecutionTimeLimit>/);
});
