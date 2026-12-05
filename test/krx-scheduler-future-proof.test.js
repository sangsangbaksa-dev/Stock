import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {countKrxSchedulerDay,parseKrxSchedulerDay,parseKrxSchedulerReceipt} from '../public/krx-scheduler-report.js';

const day='2026-12-04',at=(h)=>day+'T'+h+':00.000Z';
const scheduler=fileURLToPath(new URL('../scripts/krx-schedule.mjs',import.meta.url));
const archive=(slot,started,finished,state)=>JSON.stringify({version:1,kind:'krx-scheduler-receipt',market:'KRX',
  slotAt:at(slot),startedAt:at(started),finishedAt:at(finished),state:'completed',attempts:[{mode:'normal',state,ok:true}]});
async function setup(t){
  const base=await mkdtemp(join(tmpdir(),'krx-scheduler-asof-'));t.after(()=>rm(base,{recursive:true,force:true}));
  const folder=join(base,'kr',day,'scheduler'),log=join(base,'unexpected-network-or-child.log');await mkdir(folder,{recursive:true});
  const run=async now=>{
    const preload='data:text/javascript,'+encodeURIComponent(`
      import {appendFileSync} from 'node:fs';import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';
      const D=Date,stamp=${JSON.stringify(now)};
      Date=class extends D {constructor(...a){super(...(a.length?a:[stamp]));} static now(){return D.parse(stamp);}};
      const no=()=>{appendFileSync(${JSON.stringify(log)},'attempt');throw Error('No external requests or subprocesses');};
      globalThis.fetch=no;cp.execFile=no;cp.execFileSync=no;syncBuiltinESMExports();
    `);
    const result=spawnSync(process.execPath,['--import',preload,scheduler,'--repair-day',day],
      {encoding:'utf8',timeout:6000,env:{MARKET_DESK_DIR:base,KRX_AUTO_ENABLED:'true',
        ...(process.platform==='win32'&&process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{})}});
    assert.ifError(result.error);await assert.rejects(lstat(log),{code:'ENOENT'});return result;
  };
  return {folder,run};
}
test('offline repair ignores not-due archives, quarantines future finish after due, then accepts exact finished time',async t=>{
  const {folder,run}=await setup(t),past=join(folder,'0030Z.json'),future=join(folder,'0100Z.json');
  const good=archive('00:30','00:32','00:33','rules'),pending=archive('01:00','01:02','01:04','watched');
  await writeFile(past,good);await writeFile(future,pending);
  const calls=[['00:59:30','upcoming',1],['01:02:30','unreadable',1],['01:04:00','completed',2]];
  for(const [clock,expected,count] of calls){
    const time=day+'T'+clock+'.000Z',res=await run(time);
    assert.equal(res.status,0,res.stderr);
    const body=JSON.parse(res.stdout);
    assert.deepEqual(JSON.parse(await readFile(join(folder,'day-report.json'),'utf8')),body);
    const slot=body.slots.find(row=>row.at===at('01:00'));assert.equal(slot.state,expected);
    assert.equal(slot.attempts??0,expected==='completed'?1:0);
    assert.equal(body.summary.observed,count);assert.equal(body.summary.recorded,count);
    assert.equal(await readFile(past,'utf8'),good);assert.equal(await readFile(future,'utf8'),pending);
    assert.doesNotThrow(()=>parseKrxSchedulerDay(body,{now:Date.parse(time)}));
  }
});
test('future-only canonical evidence cannot qualify a report for repair',async t=>{
  const {folder,run}=await setup(t),future=join(folder,'0100Z.json');
  const state=archive('01:00','01:02','01:04','watched');await writeFile(future,state);
  for(const stamp of ['00:59:30','01:02:30']){
    assert.equal((await run(day+'T'+stamp+'.000Z')).status,1);
    await assert.rejects(readFile(join(folder,'day-report.json')),{code:'ENOENT'});
    assert.equal(await readFile(future,'utf8'),state);
  }
});
test('a report may arrive with browser skew, but its own generation cannot certify an attempt before due',()=>{
  const before=at('01:01'),due=at('01:02');
  for(const [state,outcome] of [['completed','watched'],['busy','busy'],['degraded','check-error']]){
    const slots=[{at:at('01:00'),dueAt:due,state,outcome,attempts:1}];
    const report={version:1,kind:'krx-scheduler-day',market:'KRX',day,generatedAt:before,
      calendar:'planned-session',slots,summary:countKrxSchedulerDay(slots)};
    assert.throws(()=>parseKrxSchedulerDay(report,{now:Date.parse(at('01:10'))}),/형식/);
    // A slightly ahead writer clock and equality to due are still valid ingest.
    assert.doesNotThrow(()=>parseKrxSchedulerDay({...report,generatedAt:due},{now:Date.parse(before)}));
  }
  assert.doesNotThrow(()=>parseKrxSchedulerReceipt(JSON.parse(archive('01:00','01:02','01:04','watched')),
    {now:Date.parse(at('01:01'))}));
});
