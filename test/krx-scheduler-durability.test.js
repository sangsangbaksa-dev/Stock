import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {archiveKrxScheduledTick,krxSchedulerDayReport,persistKrxScheduledTick} from '../lib/krx-scheduler-day.js';
import {readKrxSchedulerReceipt,saveKrxSchedulerReceipt} from '../lib/krx-scheduled-tick.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {krxReviewPolicy} from '../public/trade-case.js';

const fixture=async t=>{
  const base=await mkdtemp(join(tmpdir(),'krx-scheduler-durability-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  return base;
};
const slotReceipt=(day,slot,outcome)=>{
  const at=day+'T'+slot+':00.000Z',start=new Date(Date.parse(at)+120000).toISOString();
  return {version:1,kind:'krx-scheduler-receipt',market:'KRX',slotAt:at,startedAt:start,finishedAt:start,
    state:'completed',attempts:[{mode:'normal',state:outcome,ok:true}]};
};
const pathFor=(base,day,slot)=>join(base,day,'scheduler',slot+'Z.json');
const firstDay='2026-12-03',nextDay='2026-12-04';

test('durable canonical scheduler receipt and day report precede the latest pointer; same-slot restart cannot erase an observation',async t=>{
  const base=await fixture(t),root=join(base,'kr'),dir=join(root,nextDay),dummy=join(dir,'0030Z.json');
  await mkdir(dir,{recursive:true});
  await writeFile(dummy,JSON.stringify({reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    draft:{version:1,reviewPolicy:krxReviewPolicy,market:'KRX',state:'complete',checkedAt:nextDay+'T00:31:32.000Z',
      rows:[{symbol:'005930',route:'skip',currentBps:0,quoteAt:nextDay+'T00:30:00.000Z'}]}}));
  const preload=join(base,'clock-and-termination.mjs');
  await writeFile(preload,`
import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
import {basename} from 'node:path';import {appendFileSync} from 'node:fs';
const oldDate=Date,at=oldDate.parse('2026-12-04T00:32:00.000Z');
global.Date=class extends oldDate {constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
global.fetch=async()=>{appendFileSync(process.env.SYNTHETIC_NETWORK_LOG,'attempt');throw Error('no external requests');};
if(basename(process.argv[1]??'')==='krx-schedule.mjs'&&process.env.SYNTHETIC_TERMINATE==='yes'){
  const rename=fs.rename;
  fs.rename=async (from,to)=>{
    // Stop after publishing the latest pointer, before any subsequent JS cleanup.
    const result=await rename(from,to);
    if(basename(to)==='scheduler-status.json')process.exit(86);
    return result;
  };
  syncBuiltinESMExports();
}`);
  const cli=fileURLToPath(new URL('../scripts/krx-schedule.mjs',import.meta.url)),networkLog=join(base,'network.log');
  const run=(terminate,...args)=>{
    const proc=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:30000,
      env:{...process.env,NODE_OPTIONS:'--import='+pathToFileURL(preload).href,MARKET_DESK_DIR:base,
        KRX_AUTO_ENABLED:'false',MARKET_DESK_CLAUDE:join(base,'must-not-run'),SYNTHETIC_NETWORK_LOG:networkLog,
        SYNTHETIC_TERMINATE:terminate?'yes':'no'}});
    assert.equal(proc.status,terminate?86:0,proc.stderr);
    return terminate?null:JSON.parse(proc.stdout);
  };
  run(true);
  assert.equal(JSON.parse(await readFile(dummy.replace('.json','.rules.json'),'utf8')).engine,'local-rules');
  assert.equal((await readKrxSchedulerReceipt(root)).attempts[0].state,'rules');
  const archived=pathFor(root,nextDay,'0030'),first=await readFile(archived,'utf8');
  assert.equal(JSON.parse(first).attempts[0].state,'rules');
  assert.equal(JSON.parse(await readFile(join(dir,'scheduler','day-report.json'),'utf8')).summary.observed,1);
  assert.equal(run(false).attempts[0].state,'duplicate');
  assert.equal(run(false,'--day',nextDay).summary.observed,1);
  assert.equal(await readFile(archived,'utf8'),first);
  await assert.rejects(readFile(networkLog),{code:'ENOENT'});
});

test('old latest-only receipt is restored to its own eligible slot/day before replacement',async t=>{
  const root=await fixture(t),old=slotReceipt(firstDay,'00:30','rules'),next=slotReceipt(nextDay,'00:30','duplicate');
  await saveKrxSchedulerReceipt(root,old);
  await persistKrxScheduledTick(root,next,{});
  assert.deepEqual(await readKrxSchedulerReceipt(root,pathFor(root,firstDay,'0030')),old);
  assert.deepEqual(await readKrxSchedulerReceipt(root,pathFor(root,nextDay,'0030')),next);
  const report=JSON.parse(await readFile(join(root,firstDay,'scheduler','day-report.json'),'utf8'));
  assert.equal(report.summary.observed,1);
  assert.deepEqual(await readKrxSchedulerReceipt(root),next);
  assert.equal((await krxSchedulerDayReport(root,{day:nextDay,calendar:{}})).summary.observed,0);
});

test('legacy repair does not invent execution from a closed, future, malformed, or already archived tail',async t=>{
  const old=slotReceipt(firstDay,'00:30','rules'),next=slotReceipt(nextDay,'00:30','duplicate');
  for(const mode of ['closed','unavailable-calendar','newer','malformed','archived','corrupt-archive']){
    const root=await fixture(t),before=mode==='newer'?slotReceipt(nextDay,'01:00','rules'):old;
    if(mode==='malformed')await writeFile(join(root,'scheduler-status.json'),JSON.stringify({...old,rawPath:'not evidence'}));
    else await saveKrxSchedulerReceipt(root,before);
    const expectedFile=pathFor(root,before.slotAt.slice(0,10),before.slotAt.slice(11,16).replace(':',''));
    if(mode==='archived')await archiveKrxScheduledTick(root,{...old,attempts:[{mode:'normal',state:'closed',ok:true}]},{});
    if(mode==='corrupt-archive'){
      await mkdir(join(root,firstDay,'scheduler'),{recursive:true});await writeFile(expectedFile,'{');
    }
    await persistKrxScheduledTick(root,next,mode==='closed'?{[firstDay]:null}:mode==='unavailable-calendar'?null:{});
    if(mode==='archived')assert.equal(JSON.parse(await readFile(expectedFile,'utf8')).attempts[0].state,'closed');
    else if(mode==='corrupt-archive')assert.equal(await readFile(expectedFile,'utf8'),'{');
    else await assert.rejects(readFile(expectedFile),{code:'ENOENT'});
    assert.deepEqual(await readKrxSchedulerReceipt(root),next);
  }
});


test('an invalid time in a calendar entry cannot erase a verified attempt or fabricate a daily schedule',async t=>{
  const root=await fixture(t),next=slotReceipt(nextDay,'00:30','duplicate');
  await persistKrxScheduledTick(root,next,{[nextDay]:{open:'invalid',close:'15:30'}});
  assert.deepEqual(await readKrxSchedulerReceipt(root),next);
  await assert.rejects(readFile(pathFor(root,nextDay,'0030')),{code:'ENOENT'});
});

test('explicit offline day-report repair rebuilds corrupted/stale projections across dates without touching archived receipts',async t=>{
  const base=await fixture(t),root=join(base,'kr'),network=join(base,'network.log'),children=join(base,'children.log');
  const prepare=async(day,slot,checkAt)=>{
    const dir=join(root,day),file=join(dir,slot.replace(':','')+'Z.json');
    await mkdir(dir,{recursive:true});
    await writeFile(file,JSON.stringify({reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
      draft:{version:1,reviewPolicy:krxReviewPolicy,market:'KRX',state:'complete',checkedAt:day+'T'+checkAt+':00.000Z',
        rows:[{symbol:'005930',route:'skip',currentBps:0,quoteAt:day+'T'+slot+':00.000Z'}]}}));
  };
  const friday='2026-12-04',monday='2026-12-07',mondayNow=monday+'T01:32:00Z';
  await prepare(friday,'00:30','00:31');await prepare(friday,'06:30','06:31');await prepare(monday,'01:30','01:31');
  await writeFile(join(root,'calendar.json'),JSON.stringify({[monday]:{open:'10:00',close:'15:30'}}));
  const preload=join(base,'cross-date.mjs');
  await writeFile(preload,`
import fs from 'node:fs/promises';import {appendFileSync} from 'node:fs';import {syncBuiltinESMExports} from 'node:module';import {basename} from 'node:path';
const RealDate=Date,at=Date.parse(process.env.SYNTHETIC_NOW),script=basename(process.argv[1]??'');
global.Date=class extends RealDate {constructor(...a){super(...(a.length?a:[at]));}static now(){return at;}};
global.fetch=async()=>{appendFileSync(process.env.SYNTHETIC_NETWORK,'fetch');throw Error('no external requests');};
if(script==='krx-auto.mjs'||script==='krx-check.mjs')appendFileSync(process.env.SYNTHETIC_CHILDREN,script+'\\n');
if(script==='krx-schedule.mjs'&&process.env.SYNTHETIC_TERMINATE==='yes'){
  const rename=fs.rename;
  fs.rename=async(from,to)=>{const result=await rename(from,to);if(basename(to)==='0630Z.json')process.exit(86);return result;};
  syncBuiltinESMExports();
}
`);
  const cli=fileURLToPath(new URL('../scripts/krx-schedule.mjs',import.meta.url));
  const run=(time,args=[],{exit=0,terminate=false,rootOverride=base}={})=>{
    const proc=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:12000,
      env:{...process.env,NODE_OPTIONS:'--import='+pathToFileURL(preload).href,MARKET_DESK_DIR:rootOverride,KRX_AUTO_ENABLED:'false',
        MARKET_DESK_CLAUDE:join(base,'must-not-run'),SYNTHETIC_NOW:time,SYNTHETIC_TERMINATE:terminate?'yes':'no',
        SYNTHETIC_NETWORK:network,SYNTHETIC_CHILDREN:children}});
    assert.equal(proc.status,exit,proc.stderr||proc.error?.message);
    return exit===0?JSON.parse(proc.stdout):proc;
  };
  const projection=join(root,friday,'scheduler','day-report.json'),globalPointer=join(root,'scheduler-status.json');
  assert.equal(run(friday+'T00:32:00Z').attempts[0].state,'rules');
  run(friday+'T06:32:00Z',[],{exit:86,terminate:true});
  assert.equal(run('2026-12-06T00:32:00Z').attempts[0].state,'closed');
  assert.equal(run(mondayNow).attempts[0].state,'rules');
  assert.equal(run(mondayNow).attempts[0].state,'duplicate');
  assert.equal(run(mondayNow,['--day',monday]).summary.observed,1);
  const archiveFiles=[pathFor(root,friday,'0030'),pathFor(root,friday,'0630'),pathFor(root,monday,'0130'),globalPointer,children];
  const unchanged=await Promise.all(archiveFiles.map(f=>readFile(f,'utf8')));
  const stale=await readFile(projection,'utf8');
  assert.equal(JSON.parse(stale).summary.observed,1);
  for(const fileContents of [stale,'{corrupt projection']){
    await writeFile(projection,fileContents);
    assert.equal(run(mondayNow,['--day',friday]).summary.observed,2);
    assert.equal(await readFile(projection,'utf8'),fileContents);
    const repaired=run(mondayNow,['--repair-day',friday]);
    assert.equal(repaired.summary.observed,2);
    assert.deepEqual(JSON.parse(await readFile(projection,'utf8')),repaired);
  }
  for(const day of ['2026-02-30','2026-12-05','2026-12-03','2026-12-08']){
    // Invalid calendar date, closed Saturday, past date with no records, future date.
    run(mondayNow,['--repair-day',day],{exit:1});
    await assert.rejects(readFile(join(root,day,'scheduler','day-report.json')),{code:'ENOENT'});
  }
  run(mondayNow,['--repair-day',friday],{exit:1,rootOverride:join(base,'no-data')});
  const {acquireKrxSchedulerLock}=await import('../lib/krx-scan-lock.js');
  const release=await acquireKrxSchedulerLock(root);
  assert.equal(typeof release,'function');
  try {
    const locked=run(mondayNow,['--repair-day',friday],{exit:1});
    assert.deepEqual(JSON.parse(locked.stdout),{state:'scheduler-busy'});
  } finally {release();}
  assert.deepEqual(await Promise.all(archiveFiles.map(f=>readFile(f,'utf8'))),unchanged);
  await assert.rejects(readFile(network),{code:'ENOENT'});
});
