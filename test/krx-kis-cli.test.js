import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const entry=fileURLToPath(new URL('../scripts/krx-kis.mjs',import.meta.url));
// A hidden attempted request must still fail the process if application code catches the error.
const guard='data:text/javascript,'+encodeURIComponent(`
  import {Socket} from 'node:net';
  import {syncBuiltinESMExports} from 'node:module';
  import fs from 'node:fs';
  import promises from 'node:fs/promises';
  let attempts=0;
  const deny=()=>{attempts++; throw Error('unexpected external I/O')};
  globalThis.fetch=deny;
  Socket.prototype.connect=deny;
  for(const [api,methods] of [[fs,['readFileSync','openSync']],[promises,['readFile','open']]]){
    for(const name of methods){
      const original=api[name];
      api[name]=function(file,...args){
        if(['account.env','.env','credential.json'].includes(String(file).split(/[\\\\/]/).at(-1)))deny();
        return original.call(this,file,...args);
      };
    }
  }
  syncBuiltinESMExports();
  process.on('exit',()=>{if(attempts)process.exitCode=88});
`);

async function isolated(t){
  const dir=await mkdtemp(join(tmpdir(),'stock-kis-한글 경로-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const work=join(dir,'work'),state=join(dir,'installed');
  await mkdir(work);await mkdir(state);
  await writeFile(join(work,'.env'),'KIS_MODE=real\n');
  const env={HOME:dir,USERPROFILE:dir,TMP:dir,TEMP:dir,TMPDIR:dir,MARKET_DESK_DIR:state,
    KIS_MODE:'real',KIS_APP_KEY:'forbidden-from-env',KRX_AUTO_ENABLED:'true',
    ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})};
  const run=(...args)=>{
    const result=spawnSync(process.execPath,['--import',guard,entry,...args],{encoding:'utf8',env,cwd:work,timeout:15000});
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout+result.stderr,/forbidden-from-env|00000000|fixture-private|offline-fixture|bad-secret/);
    return result;
  };
  return {dir,state,run};
}

test('default and demo commands run both sides without sockets, real credentials or shared state',async t=>{
  const {run,dir,state}=await isolated(t);
  const reports=[run(),run('demo')].map(p=>{assert.equal(p.status,0,p.stderr);return JSON.parse(p.stdout);});
  assert.deepEqual(reports[0],reports[1]);
  const report=reports[0], [buy,sell]=report.cases;
  assert.equal(report.source,'synthetic');assert.equal(report.state,'passed');
  assert.equal(report.networkRequests,0);assert.equal(report.submission,false);
  assert.equal(report.liveTrading,false);assert.equal(report.credentialRead,false);
  assert.equal(buy.exampleFields.trId,'VTTC0012U');assert.equal(sell.exampleFields.trId,'VTTC0011U');
  assert.equal(sell.exampleFields.SLL_TYPE,'01');
  for(const c of report.cases){
    assert.equal(c.exampleFields.ORD_DVSN,'00');
    assert.equal(c.exampleFields.EXCG_ID_DVSN_CD,'KRX');
    assert.equal(c.exampleFields.ORD_QTY,'4');assert.equal(c.exampleFields.ORD_UNPR,'70000');
    assert.equal(c.journal.sameDecision,'duplicate');assert.equal(c.journal.whileUnresolved,'unresolved');
    assert.equal(c.journal.remainingUnresolved,0);assert.equal(c.journal.reservations,1);
    assert.equal(c.simulatedReadSteps.length,8);
  }
  assert.deepEqual(buy.journal.states,['reserved','accepted','partial','filled']);
  assert.deepEqual(sell.journal.states,['reserved','unknown','partial','cancelled']);
  assert.deepEqual(buy.journal.notices,{signals:['receipt-notice','execution-notice','execution-notice'],
    sharesBookedBeforeReconciliation:0});
  assert.deepEqual(sell.journal.notices,{signals:Array(3).fill('unmatched-notice'),sharesBookedBeforeReconciliation:0});
  assert.equal(buy.journal.simulatedFilledShares,4);assert.equal(sell.journal.simulatedFilledShares,1);
  assert.ok(buy.blockedAsExpected.includes('stop-switch')&&buy.blockedAsExpected.includes('open-orders'));
  assert.deepEqual(buy.lossDrill,{limits:{dailyBps:300,intradayDrawdownBps:500},
    results:{dayLoss:'daily-loss-stop',drawdownFromGain:'drawdown-stop',recoveredAfterBreach:'daily-loss-stop',
      depositMasksLoss:'daily-loss-stop',costTouchesLimit:'daily-loss-stop',oneWonInside:'preview',withdrawalOnly:'preview'}});
  assert.deepEqual(await readdir(state),[]);
  assert.deepEqual((await readdir(dir)).sort(),['installed','work']);
});

test('five synthetic sessions carry cash, partial fills, rejection and overnight uncertainty without external I/O',async t=>{
  const {run,state}=await isolated(t);
  const p=run('week');
  assert.equal(p.status,0,p.stderr);
  const report=JSON.parse(p.stdout);
  assert.equal(report.source,'synthetic');
  assert.equal(report.submission,false);
  assert.equal(report.credentialRead,false);
  assert.equal(report.networkRequests,0);
  assert.deepEqual(report.days.map(d=>d.confirmedShares),[4,null,3,3,0]);
  assert.deepEqual(report.days.map(d=>d.confirmedCashKrw),[3719720,null,3789650,3789650,3999440]);
  assert.equal(report.days[1].unresolved,true);
  assert.deepEqual(report.days[2].states,['blocked-overnight','prior-partial-cancelled','market-risk']);
  assert.equal(report.days[2].requestedShares,0);
  assert.deepEqual(report.totals,{sessions:5,simulatedReadSteps:40,reservations:4,duplicateBlocks:4,
    requestedShares:14,simulatedFilledShares:8,cancelledShares:3,rejectedShares:3,
    remainingUnresolved:0,endingShares:0,startCashKrw:4000000,endingCashKrw:3999440,simulatedCostKrw:560,oneWayCostBps:10});
  assert.deepEqual(await readdir(state),[]);
});

test('no grant, no decision, live switch, arbitrary input and stray CLI flags never cause a call',async t=>{
  const {run,state}=await isolated(t);
  const local=run('coverage');
  assert.equal(local.status,2);
  assert.equal(JSON.parse(local.stdout).reason,'master-missing');
  for(const args of [['status'],['status','bad-secret'],['preflight','bad-secret','--read-vts']]){
    const p=run(...args);
    assert.equal(p.status,2,p.stderr);
    const report=JSON.parse(p.stdout);
    assert.equal(report.state,'blocked');assert.equal(report.networkRequests,0);
    assert.equal(report.submission,false);
    if(args[0]==='status'){
      assert.ok(report.blockers.includes('grant-missing'));
      assert.equal(report.credentialRead,false);
    }
  }
  for(const args of [['--real'],['order'],['demo','--read-vts'],['status','file','--read-vts'],
    ['preflight','bad-secret'],['preflight','bad-secret','--real'],['preflight','x','--read-vts','--live']]){
    const p=run(...args);assert.equal(p.status,1,p.stderr);assert.equal(p.stdout,'');assert.match(p.stderr,/사용법/);
  }
  assert.deepEqual(await readdir(state),[]);
});

test('network preflight is isolated from public, scheduled and observation paths',async()=>{
  const parent=new URL('../',import.meta.url),files=[],execution=[],writes=[],activation=[];
  for(const d of ['lib','scripts','public','api']){
    for(const path of await readdir(new URL(d+'/',parent),{recursive:true})){
      if(!/\.(?:m?js|ps1|html)$/.test(path))continue;
      const name=d+'/'+path.replaceAll('\\','/');
      const src=await readFile(new URL(name,parent),'utf8');
      if(/\bkrx-kis-preflight\.js|\bkrx-kis\.mjs|--read-vts/.test(src))files.push(name);
      if(/\bkrx-kis-vts-execution\.js/.test(src))execution.push(name);
      if(/\bkrx-kis-vts-orders\.js/.test(src))writes.push(name);
      if(/--paper-orders|\bkrx-kis-vts\.mjs/.test(src))activation.push(name);
      if(!['lib/krx-kis-demo.js','lib/krx-kis-preflight.js','lib/krx-kis-vts-execution.js','lib/krx-kis-vts-orders.js'].includes(name))
        assert.doesNotMatch(src,/\bkrx-kis-vts\.js/,name);
    }
  }
  assert.deepEqual(files.sort(),['lib/krx-kis-vts-policy.js','scripts/krx-kis-once.mjs','scripts/krx-kis.mjs']);
  assert.deepEqual(execution.sort(),['lib/krx-kis-vts-rehearsal.js','scripts/krx-kis-vts.mjs']);
  assert.deepEqual(writes,['lib/krx-kis-vts-execution.js']);
  assert.deepEqual(activation.sort(),['scripts/krx-kis-once.mjs','scripts/krx-kis-vts.mjs']);
  const pkg=JSON.parse(await readFile(new URL('package.json',parent),'utf8'));
  assert.equal(pkg.scripts['kr:kis'],'node scripts/krx-kis.mjs');
  assert.equal(pkg.scripts['kr:kis:vts'],'node scripts/krx-kis-vts.mjs');
  assert.ok(Object.values(pkg.scripts).every(s=>!s.includes('--read-vts')&&!s.includes('--paper-orders')));
});
