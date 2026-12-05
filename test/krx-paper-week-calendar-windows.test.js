import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildKrxPaperWeekFromCalendar,encodeKrxPaperWeekPlan} from '../lib/krx-paper-week-calendar.js';
import {readKrxPaperWeekFile,runKrxPaperWeek,validateKrxPaperWeekPlan} from '../lib/krx-paper-week.js';
import {krxPaperWeekWindowsTaskXml,krxPaperWeekWindowsTriggers} from '../lib/krx-paper-week-windows.js';
const sha=b=>createHash('sha256').update(b).digest('hex');
const decision=new Date('2026-12-03T23:59:59.999Z'); // 1ms before the opening on the 4th in KST.
function choose(){
  const days=[['04','09:00','15:30'],['05'],['06'],['07','09:00','15:30'],['08'],['09','09:00','15:30'],
    ['10','09:00','15:30'],['11','10:00','15:00']].map(([d,open,close])=>open?
    {day:'2026-12-'+d,state:'open',open,close,refs:['local']}:{day:'2026-12-'+d,state:'closed',refs:['local']});
  const bytes=Buffer.from('fictional calendar only'),t='2026-12-03T12:00:00.000Z';
  const dossier={version:1,kind:'krx-local-calendar-dossier',source:'synthetic',capturedAt:t,
    sources:[{id:'local',publisher:'fixture',url:null,sha256:sha(bytes),observedAt:t,coversFrom:days[0].day,coversThrough:days.at(-1).day}],days};
  return buildKrxPaperWeekFromCalendar({dossierBytes:Buffer.from(JSON.stringify(dossier)),documentBytesById:{local:bytes},
    asOf:decision,evidenceDirectory:'paper-inbox',weekId:'cross-platform-test'});
}

test('evidenced KST plan feeds Windows UTC triggers and pins exactly the same bytes even if a BOM was present at registration',async t=>{
  const root=await mkdtemp(join(tmpdir(),'paper-calendar-windows-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const {plan,selection}=choose(),file=join(root,'plan.json'),plain=encodeKrxPaperWeekPlan(plan);
  await writeFile(file,plain);const canonical=validateKrxPaperWeekPlan(await readKrxPaperWeekFile(file,16384,selection.planSha256));
  const ticks=krxPaperWeekWindowsTriggers(canonical,decision);
  assert.deepEqual(ticks.filter(x=>x.day).map(x=>x.startAt),[
    '2026-12-04T06:32:00Z','2026-12-07T06:32:00Z','2026-12-09T06:32:00Z','2026-12-10T06:32:00Z','2026-12-11T06:02:00Z']);
  assert.equal(ticks.at(-1).expiryOnly,true);assert.equal(Date.parse(ticks.at(-1).startAt),Date.parse(plan.expiresAt));
  const delayed=krxPaperWeekWindowsTriggers(canonical,new Date('2026-12-09T03:00:00Z'));
  assert.deepEqual(delayed.filter(x=>x.day).map(x=>x.day),['2026-12-09','2026-12-10','2026-12-11']);
  // Windows planner accepts one leading UTF-8 BOM on a user-saved manifest
  // and pins those ORIGINAL bytes. The scheduled evaluator must accept the same hash.
  const saved=Buffer.concat([Buffer.from([239,187,191]),plain]),hash=sha(saved);await writeFile(file,saved);
  assert.notEqual(hash,selection.planSha256);
  const winPlan=validateKrxPaperWeekPlan(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(saved)));
  const xml=krxPaperWeekWindowsTaskXml({nodePath:'C:\\Node\\node.exe',workingDirectory:'C:\\Stock',
    manifestPath:'C:\\Paper\\plan.json',manifestSha256:hash,userSid:'S-1-5-21-1-2-3-1001',plan:winPlan,now:decision});
  assert.ok(xml.includes('--manifest-sha256='+hash));assert.match(xml,/<Enabled>false<\/Enabled>\s*<WakeToRun>false<\/WakeToRun>/);
  await assert.rejects(readKrxPaperWeekFile(file,16384,selection.planSha256),/manifest-mismatch/); // re-save AFTER registration: reject
  assert.deepEqual(await readKrxPaperWeekFile(file,16384,hash),plan); // re-save BEFORE registration: accept
  // Past days stay expected in the immutable run, not replaced because the PC had no ticks.
  const noRecords=async()=>{throw Object.assign(Error('no fixture record'),{code:'ENOENT'});};
  const late=await runKrxPaperWeek(root,plan,{now:new Date('2026-12-09T03:00:00Z'),read:noRecords});
  assert.deepEqual(late.days.map(x=>x.state),['missing','missing','waiting','waiting','waiting']);
  await assert.rejects(runKrxPaperWeek(root,{...plan,expiresAt:'2026-12-12T07:00:00.000Z'},{now:decision,read:noRecords}),/plan-changed/);
  const expired=await runKrxPaperWeek(root,plan,{now:new Date(plan.expiresAt),read:noRecords});
  assert.equal(expired.state,'expired');assert.equal(expired.verifiedDays,0);assert.ok(expired.days.every(x=>x.state==='missing'));
});
