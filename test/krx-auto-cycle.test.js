import assert from 'node:assert/strict';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';
import {readKrxAutoHealth,runKrxAutoCycle,saveKrxAutoHealth} from '../lib/krx-auto-cycle.js';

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
  assert.deepEqual(failure.result.fallback,{mode:'error'});
  const invalid=await runKrxAutoCycle({file:privateField,runClaude:()=>({...result,unansweredSymbols:['999999']}),
    rulesOnly:()=>assert.fail('unrequested scope must not write')});
  assert.equal(invalid.failed,true);
  assert.equal(attempts,1);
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
