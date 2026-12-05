import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildKrxPaperWeekFromCalendar as build,encodeKrxPaperWeekPlan,parseKrxCalendarDossier} from '../lib/krx-paper-week-calendar.js';
import {validateKrxPaperWeekPlan} from '../lib/krx-paper-week.js';
const sha=b=>createHash('sha256').update(b).digest('hex');
const pack=x=>Buffer.from(JSON.stringify(x)+'\n');
const bytes=Buffer.from('INVENTED EXCHANGE CALENDAR. NOT A REAL SCHEDULE.\n');
const evening='2026-12-03T16:00:00.000Z'; // 01:00 KST December 4, not December 3.
const previous='2026-12-03T12:00:00.000Z';
function fake(){
  const sources=[{id:'example',publisher:'fixture',url:null,sha256:sha(bytes),observedAt:previous,
    coversFrom:'2026-12-01',coversThrough:'2026-12-20'}],days=[];
  for(let d=4;d<=15;d++){
    const day='2026-12-'+String(d).padStart(2,'0'),weekend=[0,6].includes(new Date(day+'T12:00:00Z').getUTCDay());
    // Tuesday the 8th is explicitly a synthetic closure; Friday the 11th opens late.
    const closed=weekend||d===8;
    days.push(closed?{day,state:'closed',refs:['example']}:{day,state:'open',refs:['example'],open:d===11?'10:00':'09:00',close:d===11?'15:00':'15:30'});
  }
  return {version:1,kind:'krx-local-calendar-dossier',source:'synthetic',capturedAt:previous,sources,days};
}
const spec=(change=()=>{},extra={})=>{const d=fake();change(d);return {weekId:'weekly-simulation',evidenceDirectory:'paper-inbox',
  dossierBytes:pack(d),documentBytesById:{example:bytes},asOf:new Date(evening),...extra};};
test('selects exactly the next five complete KST sessions, preserves exceptional hours and explicit closures; result is a valid ordinary plan',()=>{
  const {plan,selection}=build(spec());
  assert.deepEqual(Object.keys(plan.calendar),['2026-12-04','2026-12-07','2026-12-09','2026-12-10','2026-12-11']);
  assert.deepEqual(plan.calendar['2026-12-11'],{open:'10:00',close:'15:00'});assert.equal(plan.expiresAt,'2026-12-12T06:00:00.000Z');
  assert.deepEqual(validateKrxPaperWeekPlan(plan).days,Object.keys(plan.calendar));
  assert.equal(selection.planSha256,sha(encodeKrxPaperWeekPlan(plan)));
  assert.equal(selection.trace.find(r=>r.day==='2026-12-08').decision,'documented-closed');
  assert.equal(selection.schedulerActivated,false);assert.equal(selection.kstAnchor,'2026-12-04');
});
test('one millisecond before open includes today; exactly at open or after close does not backfill a partial/day-old session',()=>{
  for(const [stamp,eligible] of [['2026-12-03T23:59:59.999Z',true],['2026-12-04T00:00:00.000Z',false],['2026-12-04T07:00:00.000Z',false]]){
    const result=build(spec(()=>{},{asOf:new Date(stamp)}));
    assert.equal(Object.hasOwn(result.plan.calendar,'2026-12-04'),eligible);
    if(!eligible){assert.equal(result.selection.trace[0].decision,'already-opened');assert.equal(Object.keys(result.plan.calendar).at(-1),'2026-12-14');}
  }
});
test('missing Saturday, skipped unknown weekday, missing anchor and insufficient horizon cannot be guessed from weekdays',()=>{
  for(const date of ['2026-12-04','2026-12-05','2026-12-08','2026-12-10']){
    assert.throws(()=>build(spec(d=>d.days=d.days.filter(r=>r.day!==date))),new RegExp('calendar-gap:'+date));
  }
  assert.throws(()=>build(spec(d=>{const i=d.days.findIndex(r=>r.day==='2026-12-08');d.days[i]={day:'2026-12-08',state:'unknown',refs:[]};})),/calendar-gap/);
  assert.throws(()=>build(spec(d=>d.days=d.days.filter(r=>r.day<='2026-12-10'))),/calendar-gap/);
});
test('detached factual references must cover each selected/closed date, digest actual bytes and be observed no later than plan time',()=>{
  assert.throws(()=>build(spec(d=>d.sources[0].coversFrom='2026-12-05')),/source-date-mismatch/);
  assert.throws(()=>build(spec(d=>d.days.find(r=>r.day==='2026-12-05').refs=[])),/invalid-calendar-date/);
  assert.throws(()=>build(spec(d=>d.sources[0].sha256='0'.repeat(64))),/digest/);
  assert.throws(()=>build(spec(d=>d.capturedAt='2026-12-04T00:00:00.000Z')),/not-yet-observed/);
  assert.throws(()=>build(spec(d=>d.sources[0].observedAt='2026-12-04T00:00:00.000Z')),/invalid-calendar-source/);
  assert.throws(()=>build(spec(d=>d.days.push(d.days[0]))),/invalid-calendar-date/);
});
test('operator-reference gate rejects non-exchange/publication-root links, recording secrets, and source-kind mixing',()=>{
  const real=(d,url)=>{d.source='operator-archive';d.sources[0].publisher='KRX';d.sources[0].url=url;};
  for(const url of ['https://krx.co.kr.unrelated.invalid/calendar','http://kind.krx.co.kr/example',
    'https://kind.krx.co.kr/','https://user:pw@kind.krx.co.kr/docs','https://kind.krx.co.kr/docs?token=private'])
    assert.throws(()=>build(spec(d=>real(d,url))),/invalid-calendar-source/);
  assert.throws(()=>build(spec(d=>d.source='operator-archive')),/invalid-calendar-source/);
  assert.throws(()=>build(spec(d=>d.sources[0].id='../escape')),/invalid-calendar-source/);
});
test('bounds expiry strictly after fifth close, rejects unsupported/impossible sessions without changing an earlier plan',()=>{
  for(const value of [0,169,1.5,-1])assert.throws(()=>build(spec(()=>{},{afterCloseHours:value})),/options/);
  assert.equal(build(spec(()=>{},{afterCloseHours:168})).plan.expiresAt,'2026-12-18T06:00:00.000Z');
  assert.throws(()=>build(spec(d=>d.days[0].open='09:05')),/unsupported-calendar-session/);
  assert.throws(()=>build(spec(d=>d.days[0].close='08:30')),/unsupported-calendar-session/);
  assert.throws(()=>parseKrxCalendarDossier(Buffer.from('[]')),/dossier/);
});
test('CLI reads only named local sources, emits exact plan + provenance, never overrides an existing output, never activates a scheduler',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'krx-evidenced-week-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const files=join(dir,'sources'),f=join(dir,'dossier.json'),out=join(dir,'selected');
  await mkdir(files);await writeFile(join(files,'example.bin'),bytes);await writeFile(f,pack(fake()));
  const cli=fileURLToPath(new URL('../scripts/krx-paper-week-calendar.mjs',import.meta.url));
  const args=[cli,f,files,out,'weekly-simulation','paper-inbox','--fixture-as-of='+evening];
  const one=spawnSync(process.execPath,args,{encoding:'utf8'});assert.equal(one.status,0,one.stderr);
  const actual=await readFile(join(out,'plan.json')),s=JSON.parse(await readFile(join(out,'selection.json'),'utf8'));
  assert.equal(s.planSha256,sha(actual));assert.deepEqual((await readdir(out)).sort(),['plan.json','selection.json']);
  assert.equal(JSON.parse(one.stdout).schedulerActivated,false);
  const two=spawnSync(process.execPath,args,{encoding:'utf8'});assert.equal(two.status,1);assert.match(two.stderr,/이미 있습니다/);
  assert.deepEqual(await readFile(join(out,'plan.json')),actual);
  const trueish=fake();trueish.source='operator-archive';trueish.sources[0].publisher='KRX';trueish.sources[0].url='https://kind.krx.co.kr/example-notice';
  await writeFile(f,pack(trueish));assert.match(spawnSync(process.execPath,args,{encoding:'utf8'}).stderr,/fixture-time-is-synthetic-only/);
});
