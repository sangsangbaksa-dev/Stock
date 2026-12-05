import test from 'node:test';
import assert from 'node:assert/strict';
import {krxPaperWeekTaskName,krxPaperWeekWindowsTriggers,krxPaperWeekWindowsTaskXml} from '../lib/krx-paper-week-windows.js';

const days=['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'];
function input(expiresAt='2026-12-12T03:00:00.000Z'){
  return {days,calendar:Object.fromEntries(days.map(day=>[day,{close:'15:30',open:'09:00'}])),expiresAt,expires:Date.parse(expiresAt)};
}
const options={nodePath:'C:\\Program Files\\nodejs\\node.exe',workingDirectory:'D:\\Stock & Desk',
  manifestSha256:'a'.repeat(64),manifestPath:'D:\\Paper Week & Desk\\plan.json',userSid:'S-1-5-21-123-456-789-1001',
  now:new Date('2026-12-06T00:00:00Z')};

test('one cluster per publisher calendar date starts after that session close, with a bounded final reconciliation',()=>{
  const plan=input();
  plan.calendar[days[1]].close='16:30';
  const triggers=krxPaperWeekWindowsTriggers(plan,options.now);
  assert.equal(triggers.length,7);
  assert.deepEqual(triggers.slice(0,5).map(row=>row.day),days);
  assert.deepEqual(triggers.map(row=>row.startAt),[
    '2026-12-07T06:32:00Z','2026-12-08T07:32:00Z','2026-12-09T06:32:00Z',
    '2026-12-10T06:32:00Z','2026-12-11T06:32:00Z','2026-12-12T02:58:00Z','2026-12-12T03:00:00Z',
  ]);
  assert.ok(triggers.slice(0,-1).every(row=>row.endAt===plan.expiresAt));
  assert.deepEqual(triggers.at(-1),{day:null,startAt:'2026-12-12T03:00:00Z',endAt:'2026-12-12T03:04:00Z',
    repeatMinutes:null,durationMinutes:null,expiryOnly:true});
  assert.deepEqual(triggers.slice(0,5).map(row=>[row.repeatMinutes,row.durationMinutes]),Array(5).fill([30,181]));
  assert.equal(triggers[5].repeatMinutes,null);
});

test('obsolete trigger times are omitted; retries stay within the original close window and manifest expiry',()=>{
  const now=new Date('2026-12-08T08:02:00Z');
  const plan=input('2026-12-11T07:22:17.000Z');
  const triggers=krxPaperWeekWindowsTriggers(plan,now);
  assert.equal(triggers.length,5);
  assert.equal(triggers[0].startAt,'2026-12-08T08:32:00Z');
  assert.equal(triggers[0].durationMinutes,61);
  assert.deepEqual(triggers.at(-2),{day:'2026-12-11',startAt:'2026-12-11T06:32:00Z',
    endAt:plan.expiresAt,repeatMinutes:30,durationMinutes:31});
  assert.throws(()=>krxPaperWeekWindowsTriggers(input('2026-12-11T06:31:59Z'),now));
  assert.throws(()=>krxPaperWeekWindowsTriggers(plan,new Date('2026-12-11T07:23:00Z')));
  const fractional=krxPaperWeekWindowsTriggers(input('2026-12-12T03:00:00.700Z'),options.now);
  assert.equal(fractional.at(-2).startAt,'2026-12-12T02:58:00Z');
  assert.equal(fractional.at(-2).endAt,'2026-12-12T03:00:00.700Z');
  const late=krxPaperWeekWindowsTriggers(input('2026-12-12T03:00:00.700Z'),new Date('2026-12-12T02:59:00Z'));
  assert.deepEqual(late,[{day:null,startAt:'2026-12-12T03:00:01Z',endAt:'2026-12-12T03:04:01Z',
    repeatMinutes:null,durationMinutes:null,expiryOnly:true}]);
});

test('XML is a disabled, least-privilege plan with no env file, catch-up, wake, or broker/Claude launch',()=>{
  const xml=krxPaperWeekWindowsTaskXml({...options,plan:input()});
  assert.match(xml,new RegExp('<URI>\\\\'+krxPaperWeekTaskName+'</URI>'));
  assert.match(xml,/<Enabled>false<\/Enabled>\s*<WakeToRun>false<\/WakeToRun>/);
  assert.match(xml,/<AllowStartOnDemand>false<\/AllowStartOnDemand>/);
  assert.match(xml,/<StartWhenAvailable>false<\/StartWhenAvailable>/);
  assert.match(xml,/<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
  assert.match(xml,/<LogonType>InteractiveToken<\/LogonType>/);
  assert.match(xml,/<TimeTrigger id="PaperExpiryReconcile">/);
  assert.match(xml,/<Arguments>scripts\/krx-paper-week\.mjs &quot;D:\\Paper Week &amp; Desk\\plan\.json&quot; --manifest-sha256=a{64}<\/Arguments>/);
  assert.doesNotMatch(xml,/--env|broker|Claude|Register-ScheduledTask/i);
});

test('Windows plan rejects non-local and command-changing manifest inputs',()=>{
  for(const manifestPath of [
    '--paper.json','\\\\server\\share\\plan.json','D:\\paper\\..\\plan.json','D:\\paper\\plan" --anything.json',
    'D:\\paper\\plan.yaml','D:\\paper\\plan.json:stream','D:\\paper\\NUL.json',
  ]){
    assert.throws(()=>krxPaperWeekWindowsTaskXml({...options,manifestPath,plan:input()}));
  }
  assert.throws(()=>krxPaperWeekWindowsTriggers({...input(),days:[days[0],...days.slice(0,4)]},options.now));
  assert.throws(()=>krxPaperWeekWindowsTriggers({...input(),expiresAt:'2026-12-31T00:00:00Z'},options.now));
});

test('the Windows launch command pins one exact lowercase SHA-256 digest without alternate switches',()=>{
  for(const manifestSha256 of ['', 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65),
    'a'.repeat(64)+' --unexpected', 'a'.repeat(64)+'\n', 42]){
    assert.throws(()=>krxPaperWeekWindowsTaskXml({...options,manifestSha256,plan:input()}));
  }
  const manifestSha256='0123456789abcdef'.repeat(4);
  const xml=krxPaperWeekWindowsTaskXml({...options,manifestSha256,plan:input()});
  assert.ok(xml.includes('--manifest-sha256='+manifestSha256+'</Arguments>'));
  assert.equal((xml.match(/--manifest-sha256=/g)||[]).length,1);
});
