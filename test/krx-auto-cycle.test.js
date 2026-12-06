import assert from 'node:assert/strict';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {readKrxAutoHealth,runKrxAutoCycle,saveKrxAutoHealth} from '../lib/krx-auto-cycle.js';

import {saveRuleObservation} from '../lib/krx-fallback.js';
import {runKrxScheduledTick} from '../lib/krx-scheduled-tick.js';
import {parseKrxSchedulerReceipt} from '../public/krx-scheduler-report.js';
import {krxReviewPolicy} from '../public/trade-case.js';

const exec=promisify(execFile);
const privateField='private-path-or-vendor-detail';
const syncFailure=()=>{throw Error(privateField)};

test('missing input, duplicate and busy scans do not enter the model or rules workflow',async()=>{
  for (const [check,state,failed] of [
    [{mode:'closed'},'closed',false],
    [{mode:'busy'},'busy',false],
    [{mode:'data',review:[]},'no-data',false],
    [{mode:'duplicate',file:privateField},'duplicate',false],
    [{mode:'unexpected'},'check-error',true],
  ]) {
    let calls=0;
    const unused=()=>{calls++;throw Error('must not be called')};
    const result=await runKrxAutoCycle({checkMarket:()=>check,runClaude:unused,rulesOnly:unused});
    assert.equal(result.health.state,state);
    assert.equal(result.failed,failed);
    assert.equal(calls,0);
    assert.ok(!JSON.stringify(result.health).includes(privateField));
  }
});

test('failed scan publishes sanitized status and does not affect the retry',async()=>{
  const statuses=[];
  const opts={checkMarket:()=>statuses.length?{mode:'data',file:privateField}:syncFailure(),
    rulesOnly:async(file)=>{assert.equal(file,privateField);return {mode:'observe',file}}};
  for (let i=0;i<2;i++) statuses.push(await runKrxAutoCycle(opts));
  assert.deepEqual(statuses.map(x=>[x.health.state,x.failed]),[['check-error',true],['rules',false]]);
  for (const {health} of statuses) {
    assert.ok(!JSON.stringify(health).includes(privateField));
    assert.ok(Date.parse(health.finishedAt)>=Date.parse(health.startedAt));
  }
});

test('partial model responses cannot broaden fallback or vanish if scoped rules fail',async()=>{
  const result={mode:'partial-watch',modelReview:{requested:2,responded:1},
    symbols:['005930','000660'],unansweredSymbols:['000660']};
  let attempts=0;
  const failure=await runKrxAutoCycle({file:privateField,runClaude:()=>result,rulesOnly:(_file,opts)=>{
    attempts++;
    assert.deepEqual(opts.symbols,['000660']);
    throw Error(privateField);
  }});
  assert.equal(failure.failed,true);
  assert.equal(failure.health.state,'partial-watch');
  assert.deepEqual(failure.health.modelReview,{requested:2,responded:1});
  assert.equal(failure.health.unansweredRules,'error');
  assert.deepEqual(failure.result.fallback,{mode:'error'});
  const invalid=await runKrxAutoCycle({file:privateField,runClaude:()=>({...result,unansweredSymbols:['999999']}),
    rulesOnly:()=>assert.fail('unrequested scope must not write')});
  assert.equal(invalid.failed,true);
  assert.equal(attempts,1);
});

// Exercise the actual scheduler, cycle, disk writer and receipt parser. Only the
// market check, model and clock are synthetic; there is no network or live account.
for (const responded of [0,1]) for (const expired of [false,true]) {
  test(`scoped rule coverage: ${responded}/2 replies; ${expired?'expired':'current'} packet`,async t=>{
    const dir=await mkdtemp(join(tmpdir(),'krx-scoped-coverage-'));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const file=join(dir,'slot.json'),symbols=['005930','000660'];
    let time=Date.parse('2026-12-04T01:02:00Z'),modelCalls=0,rulesCalls=0,cycle;
    const now=()=>new Date(time),checkedAt=now().toISOString();
    const missing=symbols.slice(responded),mode=responded?'partial-watch':'no-opinion';
    const draft={version:1,market:'KRX',reviewPolicy:krxReviewPolicy,state:'complete',checkedAt,
      rows:symbols.map(symbol=>({symbol,currentBps:800,route:'skip',sector:'test',quoteAt:checkedAt}))};
    await writeFile(file,JSON.stringify({draft}));
    const receipt=await runKrxScheduledTick({now,run:async runMode=>{
      assert.equal(runMode,'normal');
      cycle=await runKrxAutoCycle({now,checkMarket:()=>({mode:'observe',file}),runClaude:()=>{
        modelCalls++;time+=(expired?30:1)*60000;
        return {mode,modelReview:{requested:2,responded},symbols,unansweredSymbols:missing};
      },rulesOnly:(path,options)=>{
        rulesCalls++;return saveRuleObservation(path,{...options,now:now()});
      }});
      return {exitCode:cycle.failed?1:0,result:{...cycle.result,health:cycle.health,statusSaved:true}};
    }});
    const parsed=parseKrxSchedulerReceipt(receipt,{now:time});
    assert.deepEqual([modelCalls,rulesCalls],[1,1]);
    assert.deepEqual(cycle.health.modelReview,{requested:2,responded});
    assert.equal(cycle.failed,expired);
    assert.equal(cycle.health.unansweredRules,expired?'stale':'complete');
    assert.equal(parsed.state,expired?'degraded':'completed');
    assert.deepEqual(parsed.attempts,[{mode:'normal',state:mode,ok:!expired}]);
    const artifact=JSON.parse(await readFile(cycle.result.fallback.file,'utf8'));
    assert.equal(artifact.state,expired?'error':'complete');
    assert.equal(artifact.ruleReport.mode,expired?'stale':'observe');
    assert.deepEqual(artifact.rows.map(row=>row.symbol),missing);
  });
}
test('a fresh packet with one expired quote cannot complete unanswered-name coverage',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'krx-scoped-quote-expiry-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'slot.json'),symbols=['005930','000660','035420'];
  let time=Date.parse('2026-12-04T01:32:00Z'),calls=0,cycle;
  const now=()=>new Date(time),checkedAt=now().toISOString();
  const rows=symbols.map((symbol,i)=>({symbol,currentBps:800,route:'skip',sector:'test',
    quoteAt:i===1?'2026-12-04T01:30:00.000Z':checkedAt}));
  await writeFile(file,JSON.stringify({draft:{version:1,market:'KRX',reviewPolicy:krxReviewPolicy,
    state:'complete',checkedAt,rows}}));
  const receipt=await runKrxScheduledTick({now,run:async()=>{
    cycle=await runKrxAutoCycle({now,checkMarket:()=>({mode:'observe',file}),
      runClaude:()=>{
        calls++;time=Date.parse('2026-12-04T02:00:15.000Z');
        return {mode:'partial-watch',modelReview:{requested:3,responded:1},symbols,unansweredSymbols:symbols.slice(1)};
      },rulesOnly:(path,options)=>saveRuleObservation(path,{...options,now:now()})});
    return {exitCode:cycle.failed?1:0,result:{...cycle.result,health:cycle.health,statusSaved:true}};
  }});
  assert.equal(calls,1);
  assert.equal(receipt.state,'degraded');
  assert.deepEqual(cycle.health.modelReview,{requested:3,responded:1});
  const artifact=JSON.parse(await readFile(cycle.result.fallback.file,'utf8'));
  assert.deepEqual(artifact.rows.map(row=>[row.symbol,row.quoteAt]),[[symbols[1],null],[symbols[2],checkedAt]]);
  assert.equal(artifact.ruleReport.counts.fresh,1);
  assert.equal(artifact.ruleReport.counts.missingQuote,1);
  assert.equal(artifact.state,'error');
});

test('scoped recovery never claims completion on expired, missing or unscoped evidence',async()=>{
  const review={requested:2,responded:1};
  for(const candidate of [undefined,{mode:'observe'},{mode:'stale',scope:'unanswered-model-symbols'},
    {mode:'unexpected',scope:'unanswered-model-symbols'}]){
    let calls=0;
    const result=await runKrxAutoCycle({checkMarket:()=>({mode:'duplicate',file:privateField}),
      recoverDuplicate:()=>({action:'scoped-rules',mode:'partial-watch',modelReview:review,
        symbols:['005930','000660'],unansweredSymbols:['000660']}),
      runClaude:()=>{calls++;},rulesOnly:()=>candidate});
    assert.equal(result.failed,true);
    assert.equal(result.result.recovered,undefined);
    assert.equal(result.result.fallback.mode,candidate?.mode==='stale'?'stale':'error');
    assert.deepEqual(result.health.modelReview,review);
    assert.equal(calls,0);
  }
});
test('whole-scan fallback cannot certify missing, unrelated or scoped outcomes',async()=>{
  for(const candidate of [null,{}, {mode:'error'}, {mode:'observe',scope:'unanswered-model-symbols'}]){
    const result=await runKrxAutoCycle({file:privateField,rulesOnly:()=>candidate});
    assert.equal(result.health.state,'rules-error');
    assert.equal(result.failed,true);
  }
});

test('provided replay does not replace scheduled status; status writes leave no temp files',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'stock-auto-health-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const scheduled=await runKrxAutoCycle({checkMarket:()=>({mode:'closed'})});
  const provided=await runKrxAutoCycle({file:privateField,checkMarket:syncFailure,runClaude:syncFailure,
    rulesOnly:()=>({mode:'stale',file:privateField})});
  assert.deepEqual([scheduled.health.state,provided.health.state],['closed','stale']);
  assert.equal(await readKrxAutoHealth(dir,'scheduled'),null);
  await saveKrxAutoHealth(dir,scheduled.health);
  await saveKrxAutoHealth(dir,provided.health);
  assert.deepEqual(await readKrxAutoHealth(dir,'scheduled'),scheduled.health);
  assert.deepEqual(await readKrxAutoHealth(dir,'provided'),provided.health);
  assert.deepEqual((await readdir(dir)).sort(),['auto-provided-status.json','auto-status.json']);
});

test('CLI has a separate sanitized status on config/file failure',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'stock-auto-cli-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const env={...process.env,MARKET_DESK_DIR:dir,KRX_AUTO_ENABLED:'false'};
  const run=(...args)=>exec(process.execPath,args,{env});
  const empty=JSON.parse((await run('scripts/krx-health.mjs')).stdout);
  assert.equal(empty.state,'missing');
  const failure=await run('scripts/krx-auto.mjs',join(dir,privateField)).catch(e=>e);
  assert.equal(failure.code,1);
  assert.deepEqual(JSON.parse(failure.stdout).health.state,'rules-error');
  assert.ok(!failure.stderr.includes(privateField));
  const health=JSON.parse((await run('scripts/krx-health.mjs','--provided')).stdout);
  assert.equal(health.state,'rules-error');
  assert.ok(!JSON.stringify(health).includes(dir));
  assert.equal(JSON.parse((await run('scripts/krx-health.mjs')).stdout).state,'missing');
});
