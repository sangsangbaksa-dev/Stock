import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {once} from 'node:events';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {acquireKrxScanLock} from '../lib/krx-scan-lock.js';
import {krxWindowsTaskXml} from '../lib/krx-windows-task.js';
import {nextKrxScheduledTick,krxSchedulerFreshness,runKrxScheduledTick,readKrxSchedulerReceipt,saveKrxSchedulerReceipt} from '../lib/krx-scheduled-tick.js';
const exec=promisify(execFile);

const t0=Date.parse('2026-12-04T00:32:00.000Z');
const date=(ms=0)=>new Date(t0+ms);
const health=(when,state,extra={})=>({version:1,kind:'krx-auto-health',market:'KRX',source:'scheduled',
  state,startedAt:when.toISOString(),finishedAt:when.toISOString(),...extra});
const result=(when,state,code=0)=>({result:{statusSaved:true,health:health(when,state)},exitCode:code});
const windowsFields={nodePath:'C:\\Program Files\\nodejs\\node.exe',
  workingDirectory:'C:\\Stock & Stocks\\한글',userSid:'S-1-5-21-123-456-789-1001',now:date(-30000)};

test('Windows task has explicit UTC time, half-hour repeat, current interactive account and no catch-up',()=>{
  const xml=krxWindowsTaskXml(windowsFields);
  assert.match(xml,/<StartBoundary>2026-12-04T00:32:00Z<\/StartBoundary>/);
  assert.match(xml,/<Interval>PT30M<\/Interval>/);
  assert.doesNotMatch(xml,/<Duration>/);
  assert.match(xml,/<LogonType>InteractiveToken<\/LogonType>/);
  assert.match(xml,/<RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(xml,/<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
  assert.match(xml,/<StartWhenAvailable>false<\/StartWhenAvailable>/);
  assert.match(xml,/<WorkingDirectory>C:\\Stock &amp; Stocks\\한글<\/WorkingDirectory>/);
  assert.doesNotMatch(xml,/broker|password|token=|KRX_AUTO_ENABLED=true/i);
  for(const invalid of [
    {workingDirectory:'\\\\network\\stock'}, {nodePath:'node.exe'}, {userSid:'S-1-5-18'}, {nodePath:'C:\\node.exe"'}])
    assert.throws(()=>krxWindowsTaskXml({...windowsFields,...invalid}));
});

test('missed windows do not backfill or update a receipt; status distinguishes pending and missing',async()=>{
  for(const offset of [-500,360000,1200000]){
    const run=()=>assert.fail('outside window');
    assert.equal((await runKrxScheduledTick({run,now:()=>date(offset)})).state,'outside-window');
  }
  assert.equal(nextKrxScheduledTick(date()).toISOString(),'2026-12-04T01:02:00.000Z');
  assert.equal(krxSchedulerFreshness(null,date(0)).state,'pending');
  assert.equal(krxSchedulerFreshness({slotAt:'2026-12-04T00:00:00.000Z'},date(780000)).state,'missing');
  assert.equal(krxSchedulerFreshness({slotAt:'2026-12-04T00:30:00.000Z'},date(780000)).state,'recorded');
});

test('one rules-only retry, with no repeat on a healthy dispatch, closed market, or competing scan',async()=>{
  for(const scenario of [
    {first:'check-error',code:1,expected:'completed',retry:true},
    {first:'rules-error',code:1,expected:'completed',retry:true},
    {first:'partial-watch',code:1,expected:'completed',retry:true},
    {first:'unverified',code:1,expected:'completed',retry:true},
    {first:'no-opinion',code:0,expected:'completed',retry:false},
    {first:'closed',code:0,expected:'completed',retry:false},
    {first:'watched',code:0,expected:'completed',retry:false},
    {first:'busy',code:0,expected:'busy',retry:false},
  ]){
    let offset=0;
    const modes=[];
    const state=await runKrxScheduledTick({now:()=>date(offset),sleep:async ms=>{offset+=ms;},run:mode=>{
      modes.push(mode);
      const first=modes.length===1;
      return result(date(offset),first?scenario.first:'rules',first?scenario.code:0);
    }});
    assert.equal(state.state,scenario.expected,scenario.first);
    assert.deepEqual(modes,scenario.retry?['normal','rules-only']:['normal']);
  }
});

test('time rollover and an out-of-slot health result do not authorize a normal retry',async()=>{
  let offset=0; const modes=[];
  const resultAtNextSlot=await runKrxScheduledTick({now:()=>date(offset),sleep:async()=>{offset=1800000;},run:mode=>{
    modes.push(mode); return result(date(-1800000),'watched');
  }});
  assert.deepEqual(modes,['normal']);
  assert.equal(resultAtNextSlot.state,'degraded');
  assert.equal(resultAtNextSlot.attempts[0].state,'unverified');
});

test('latest receipt is atomic and has no raw paths, account details or provider output',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-schedule-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal(await readKrxSchedulerReceipt(root),null);
  const r=await runKrxScheduledTick({now:()=>date(0),run:()=>({...result(date(0),'watched'),
    private:'broker-credentials-kl',result:{...result(date(0),'watched').result,file:'/private/holdings.json'}})});
  await saveKrxSchedulerReceipt(root,r);
  await saveKrxSchedulerReceipt(root,r);
  assert.deepEqual(await readdir(root),['scheduler-status.json']);
  const raw=await readFile(join(root,'scheduler-status.json'),'utf8');
  assert.doesNotMatch(raw,/holdings|credentials/);
  assert.deepEqual(await readKrxSchedulerReceipt(root),r);
});

test('a terminated scan releases its OS lock without deleting a file; legacy marker is kept',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-scan-lock-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const source=new URL('../lib/krx-scan-lock.js',import.meta.url).href;
  const child=spawn(process.execPath,['--input-type=module','-e',
    `import {acquireKrxScanLock} from ${JSON.stringify(source)}; const release=await acquireKrxScanLock(process.argv[1]); if(!release)process.exit(2); console.log('ready');setInterval(()=>{},1000)`,root],
    {stdio:['ignore','pipe','pipe']});
  t.after(()=>{if(child.exitCode===null)child.kill();});
  const exited=once(child,'exit');
  const ready=await Promise.race([once(child.stdout,'data').then(([x])=>x.toString()),exited.then(()=>null)]);
  assert.equal(ready?.trim(),'ready');
  assert.equal(await acquireKrxScanLock(root),null);
  child.kill('SIGKILL'); await exited;
  const release=await acquireKrxScanLock(root);
  assert.equal(typeof release,'function');
  release(); release();
  await mkdir(join(root,'.checking'));
  assert.equal(await acquireKrxScanLock(root),null);
  assert.ok((await readdir(root)).includes('.checking'));
});

test('real scheduled entry point reports a confirmed Saturday without reading quotes or calling Claude',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-schedule-cli-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const preload=join(root,'time.mjs');
  await writeFile(preload,`
const RealDate=Date;const fixed=RealDate.parse('2026-12-05T00:32:00.000Z');
global.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};
global.fetch=async()=>{throw Error('unexpected network request')};`);
  const cli=fileURLToPath(new URL('../scripts/krx-schedule.mjs',import.meta.url));
  const env={...process.env,MARKET_DESK_DIR:root,KRX_AUTO_ENABLED:'true',
    MARKET_DESK_CLAUDE:join(root,'must-not-run-claude.exe'),NODE_OPTIONS:'--import='+pathToFileURL(preload).href};
  const invoke=async(...args)=>JSON.parse((await exec(process.execPath,[cli,...args],{env})).stdout);
  const r=await invoke();
  assert.equal(r.state,'completed');
  assert.deepEqual(r.attempts,[{mode:'normal',state:'closed',ok:true}]);
  const status=await invoke('--status');
  assert.deepEqual(status.receipt,r);
  assert.equal(status.freshness.state,'recorded');
});

test('real scheduler recovers a saved packet during a feed outage and preserves the prior observation in the day ledger',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-schedule-resume-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {krxBudgetId}=await import('../public/krx-budget.js');
  const {krxReviewPolicy}=await import('../public/trade-case.js');
  const dir=join(root,'kr','2026-12-04'),probe=join(root,'unexpected-fetch.log');
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,'0030Z.json'),JSON.stringify({reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    draft:{version:1,reviewPolicy:krxReviewPolicy,market:'KRX',state:'complete',checkedAt:'2026-12-04T00:31:32.000Z',
      rows:[{symbol:'005930',route:'skip',currentBps:0,quoteAt:'2026-12-04T00:30:00.000Z'}]}}));
  const preload=join(root,'time.mjs');
  await writeFile(preload,`
const RealDate=Date;const fixed=RealDate.parse('2026-12-04T00:32:00.000Z');
global.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};
const {appendFileSync}=await import('node:fs');
global.fetch=async()=>{appendFileSync(${JSON.stringify(probe)},'fetch\\n');throw Error('feed outage')};`);
  const cli=fileURLToPath(new URL('../scripts/krx-schedule.mjs',import.meta.url));
  const env={...process.env,MARKET_DESK_DIR:root,KRX_AUTO_ENABLED:'false',NODE_OPTIONS:'--import='+pathToFileURL(preload).href};
  const invoke=async(...args)=>JSON.parse((await exec(process.execPath,[cli,...args],{env})).stdout);
  assert.deepEqual((await invoke()).attempts,[{mode:'normal',state:'rules',ok:true}]);
  assert.deepEqual((await invoke()).attempts,[{mode:'normal',state:'duplicate',ok:true}]);
  const day=await invoke('--day','2026-12-04');
  assert.equal(day.calendar,'planned-session');
  assert.deepEqual(day.summary,{planned:13,recorded:1,observed:1,problems:0,pending:12});
  assert.equal(day.slots[0].outcome,'rules');
  assert.equal(JSON.parse(await readFile(join(dir,'scheduler','day-report.json'),'utf8')).slots[0].outcome,'rules');
  await assert.rejects(readFile(probe),{code:'ENOENT'});
});

test('known year-end market closures are local defaults that only a valid user entry changes, and the announced late opening in January needs no file',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-schedule-calendar-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {readKrxOperatingCalendar}=await import('../lib/krx-market-calendar.js');
  const {krxSchedulerDayReport}=await import('../lib/krx-scheduler-day.js');
  const added={'2027-01-04':{open:'10:00',close:'15:30'}};
  assert.deepEqual((await readKrxOperatingCalendar(root))['2027-01-04'],added['2027-01-04']);
  await writeFile(join(root,'calendar.json'),JSON.stringify(added));
  const calendar=await readKrxOperatingCalendar(root);
  for(const day of ['2026-12-25','2026-12-31','2027-01-01']){
    assert.equal(calendar[day],null);
    const report=await krxSchedulerDayReport(root,{calendar,day});
    assert.equal(report.calendar,'confirmed-closed');
    assert.deepEqual(report.slots,[]);
  }
  // 사용자가 올바르게 적은 값은 기본값보다 우선하고, 읽을 수 없는 값은 확인된 휴장을 풀지 못한다.
  await writeFile(join(root,'calendar.json'),JSON.stringify({...added,'2026-12-31':{open:'09:00',close:'15:30'},'2027-01-01':'open'}));
  const edited=await readKrxOperatingCalendar(root);
  assert.equal((await krxSchedulerDayReport(root,{calendar:edited,day:'2026-12-31'})).calendar,'planned-session');
  assert.equal(edited['2027-01-01'],null);
  await writeFile(join(root,'calendar.json'),JSON.stringify(added));
  const shifted=await krxSchedulerDayReport(root,{calendar,day:'2027-01-04'});
  assert.equal(shifted.slots[0].dueAt,'2027-01-04T01:32:00.000Z');
  assert.deepEqual(JSON.parse(await readFile(join(root,'calendar.json'),'utf8')),added);
  await assert.rejects(krxSchedulerDayReport(root,{calendar,day:'2027-02-29'}));
});

test('daily diagnostics show a missed start and a malformed receipt without inventing model or observation evidence',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-day-status-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {krxSchedulerDayReport}=await import('../lib/krx-scheduler-day.js');
  const day='2026-12-04',dir=join(root,day,'scheduler');
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,'0100Z.json'),'not receipt JSON');
  const r=await krxSchedulerDayReport(root,{day,calendar:{},now:new Date('2026-12-04T01:46:00Z')});
  assert.deepEqual(r.slots.slice(0,3).map(slot=>slot.state),['missing','unreadable','missing']);
  assert.deepEqual(r.summary,{planned:13,observed:0,recorded:0,problems:3,pending:10});
});

test('terminated claim and usage writers release their locks but preserve legacy guards',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-other-locks-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const source=new URL('../lib/krx-scan-lock.js',import.meta.url).href;
  const {acquireKrxClaimLock,acquireKrxUsageLock}=await import(source);
  const dir=join(root,'kr','2026-12-04','claims'),kr=join(root,'kr');
  await mkdir(dir,{recursive:true});
  for(const [fn,acquire,folder,legacy] of [
    ['acquireKrxClaimLock',acquireKrxClaimLock,dir,'.claiming'],
    ['acquireKrxUsageLock',acquireKrxUsageLock,kr,'.usage-lock'],
  ]){
    const program=`import {${fn} as acquire} from ${JSON.stringify(source)};
      if(!await acquire(process.argv[1]))process.exit(2); console.log('ready'); setInterval(()=>{},1000)`;
    const child=spawn(process.execPath,['--input-type=module','-e',program,folder],{stdio:['ignore','pipe','pipe']});
    const exited=once(child,'exit');
    t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();});
    const ready=await Promise.race([once(child.stdout,'data').then(([x])=>x.toString()),exited.then(()=>null)]);
    assert.equal(ready?.trim(),'ready');
    assert.equal(await acquire(folder),null);
    child.kill('SIGKILL');await exited;
    const release=await acquire(folder);
    assert.equal(typeof release,'function');release();
    await mkdir(join(folder,legacy));
    assert.equal(await acquire(folder),null);
  }
  assert.deepEqual(await readdir(dir),['.claiming']);
});

test('all explicitly supplied CLI packets stay local even when Claude automatic configuration is enabled',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-rules-override-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {krxEntryPolicy}=await import('../lib/krx-universe.js');
  const {krxBudgetId}=await import('../public/krx-budget.js');
  const {krxReviewPolicy}=await import('../public/trade-case.js');
  const kr=join(root,'kr'),preload=join(root,'time.mjs'),packet=join(root,'eligible.json');
  const stamp='2026-12-04T00:32:00.000Z',symbol='005930';
  await mkdir(kr);
  await writeFile(join(kr,'2026-12-04-usage.json'),JSON.stringify({
    checkedAt:stamp,sessionPct:10,weeklyPct:10,fableWeeklyPct:10,usedToday:0}));
  await writeFile(packet,JSON.stringify({mode:'full',reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,review:[symbol],
    portfolioBaseline:{version:1,source:'paper',symbols:[symbol]},paperBasket:{holdings:[{symbol}]},
    roundTripCostBps:{[symbol]:30},facts:[{symbol,fresh:true}],daily:[{symbol,sessions:22}],
    universe:{dates:{KOSPI:'2026-12-04'}},entryEligibility:{[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day:'2026-12-04',block:null}},
    draft:{market:'KRX',version:1,reviewPolicy:krxReviewPolicy,state:'complete',checkedAt:stamp,
      rows:[{symbol,currentBps:0,route:'skip',quoteAt:'2026-12-04T00:30:00.000Z',listingMarket:'KOSPI'}]}}));
  await writeFile(preload,`
const RealDate=Date;const fixed=RealDate.parse(${JSON.stringify(stamp)});
global.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};
global.fetch=async()=>{throw Error('unexpected network request')};`);
  const cli=fileURLToPath(new URL('../scripts/krx-auto.mjs',import.meta.url));
  const env={...process.env,MARKET_DESK_DIR:root,KRX_AUTO_ENABLED:'true',
    MARKET_DESK_CLAUDE:process.execPath,NODE_OPTIONS:'--import='+pathToFileURL(preload).href};
  const result=JSON.parse((await exec(process.execPath,[cli,'--rules-only',packet],{env})).stdout);
  assert.equal(result.health.state,'rules');
  assert.equal(result.health.source,'provided');
  assert.equal(result.statusSaved,true);
  assert.deepEqual((await readdir(kr)).sort(),['2026-12-04-usage.json','auto-provided-status.json']);
  assert.equal(JSON.parse(await readFile(join(root,'eligible.rules.json'),'utf8')).observationOnly,true);
  const declaration={version:1,provider:'naver-stock',scope:'automated-quotes-and-news-analysis',
    authorizationRef:'invented-source-declaration',validThrough:'2026-12-04'};
  // A current grant for the existing source cannot be transferred to an arbitrary file.
  for(const claudeUseApproved of [false,true]){
    await writeFile(join(kr,'feed-access.json'),JSON.stringify({...declaration,claudeUseApproved}));
    const control=JSON.parse((await exec(process.execPath,[cli,packet],{env})).stdout);
    assert.equal(control.health.state,'rules');assert.equal(control.health.source,'provided');
    assert.match(control.reason,/직접 제공한 파일.*로컬 규칙/);
    assert.equal(control.health.readiness.failureKind,null);
  }
  assert.deepEqual((await readdir(kr)).sort(),['2026-12-04-usage.json','auto-provided-status.json','feed-access.json']);
  assert.equal(JSON.parse(await readFile(join(root,'eligible.rules.json'),'utf8')).observationOnly,true);
});

test('a scheduled scan with no valid provider grant records a blocked slot, with zero network or model attempts',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-feed-permission-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const kr=join(root,'kr'),preload=join(root,'time.mjs'),network=join(root,'fetch.log');
  await mkdir(kr,{recursive:true});
  await writeFile(preload,`
import {appendFileSync} from 'node:fs';
const RealDate=Date;const fixed=RealDate.parse('2026-12-04T00:32:00.000Z');
global.Date=class extends RealDate {constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};
global.fetch=async()=>{appendFileSync(${JSON.stringify(network)},'unexpected');throw Error('unexpected network request')};`);
  const cli=fileURLToPath(new URL('../scripts/krx-schedule.mjs',import.meta.url));
  const env={...process.env,MARKET_DESK_DIR:root,KRX_AUTO_ENABLED:'true',
    MARKET_DESK_CLAUDE:process.execPath,NODE_OPTIONS:'--import='+pathToFileURL(preload).href};
  const {hasKrxFeedAccess}=await import('../lib/krx-feed-access.js');
  const now=new Date('2026-12-04T00:32:00.000Z'),file=join(kr,'feed-access.json');
  const ref={version:1,provider:'naver-stock',scope:'automated-quotes-and-news-analysis',
    authorizationRef:'fictional fixture, not a live grant',validThrough:'2026-12-04',claudeUseApproved:false};
  assert.equal(await hasKrxFeedAccess(kr,now),false);
  for (const bad of [
    {...ref,validThrough:'2026-12-03'}, {...ref,validThrough:'2026-11-31'}, {...ref,scope:'manual only'},
    {...ref,authorizationRef:' '}, {...ref,provider:'unknown'}, {...ref,claudeUseApproved:'true'},
  ]){
    await writeFile(file,JSON.stringify(bad));
    assert.equal(await hasKrxFeedAccess(kr,now),false);
  }
  const parsed=await exec(process.execPath,[cli],{env}).catch(e=>e);
  assert.equal(parsed.code,1);
  assert.deepEqual(JSON.parse(parsed.stdout).attempts,[{mode:'normal',state:'feed-blocked',ok:false}]);
  const health=JSON.parse(await readFile(join(kr,'auto-status.json'),'utf8'));
  assert.equal(health.state,'feed-blocked');assert.equal(health.readiness.state,'feed-blocked');
  await assert.rejects(readFile(network),{code:'ENOENT'});
  assert.ok(!(await readdir(kr)).some(f=>f.endsWith('auto-stop.json')));
  await writeFile(file,JSON.stringify(ref));
  assert.equal(await hasKrxFeedAccess(kr,now),true);
  assert.equal(await hasKrxFeedAccess(kr,now,{forModel:true}),false);
  const status=JSON.parse((await exec(process.execPath,[cli,'--status'],{env})).stdout);
  assert.deepEqual(status.feed,{sourceRecorded:true,externalModelApproved:false});
  assert.doesNotMatch(JSON.stringify(status),/fictional fixture/);
  await writeFile(file,JSON.stringify({...ref,claudeUseApproved:true}));
  assert.equal(await hasKrxFeedAccess(kr,now,{forModel:true}),true);
});
