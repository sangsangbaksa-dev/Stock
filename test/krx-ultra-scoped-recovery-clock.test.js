import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {recoverKrxSlot} from '../lib/krx-auto-recovery.js';
import {saveRuleObservation} from '../lib/krx-fallback.js';
import {beginKrxDispatchProvenance,krxWatchPacketProof} from '../lib/krx-dispatch-provenance.js';
import {krxReviewPolicy,krxBarMs} from '../public/trade-case.js';
import {krxBudgetId} from '../public/krx-budget.js';

const time=minute=>new Date('2026-12-04T01:'+String(minute).padStart(2,'0')+':00.000Z');
async function fixture(t,partial) {
  const root=await mkdtemp(join(tmpdir(),'krx-scoped-clock-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'2026-12-04'),file=join(dir,'0100Z.json'),claims=join(dir,'claims');
  await mkdir(claims,{recursive:true});
  const checkedAt=time(2).toISOString(),slot=Math.floor(+time(2)/krxBarMs);
  const symbols=partial?['005930','000660']:['000660'],unansweredSymbols=['000660'];
  const rows=symbols.map(symbol=>({symbol,name:'가상 종목',sector:'제조',currentBps:800,route:'skip',
    quoteAt:'2026-12-04T00:38:00.000Z'}));
  const draft={version:1,market:'KRX',reviewPolicy:krxReviewPolicy,state:'complete',checkedAt,rows};
  const raw=JSON.stringify({reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,draft});
  const hash=createHash('sha256').update(raw).digest('hex');
  await writeFile(file,raw);
  await writeFile(join(claims,slot+'-1.json'),JSON.stringify({automatic:true,role:'full',symbols,slot,checkedAt,
    claimedAt:checkedAt,packetHash:hash}));
  const clock=[+time(4),+time(6)];
  const dispatch=beginKrxDispatchProvenance('claude-sonnet-5-5',{rows},{wall:()=>clock.shift()});
  const trace=dispatch.complete(partial?[{symbol:symbols[0],thesis:'관찰',risk:'반대',invalidation:'조건'}]:[]);
  if(partial) {
    const first={...rows[0],reason:'관찰',invalidate:'조건',arguments:[{side:'자동 관찰의 반대 근거',note:'반대'}]};
    await writeFile(join(dir,slot+'.watch.json'),JSON.stringify({...draft,observationOnly:true,
      rows:[first,rows[1]],modelReview:{requested:2,responded:1},dispatchId:trace.dispatchId,dispatchTrace:trace,
      reviewScope:{symbols,unansweredSymbols,packetProof:krxWatchPacketProof(trace.dispatchId,hash)}}));
  }else await writeFile(join(dir,slot+'.dispatch.json'),JSON.stringify(trace));
  let model=0,rules=0;
  const scopeFile=join(dir,'0100Z.unanswered.rules.json');
  const write=(at)=>saveRuleObservation(file,{symbols:unansweredSymbols,now:time(at)});
  const run=(at)=>runKrxAutoCycle({now:()=>time(at),checkMarket:()=>({mode:'duplicate',file}),
    recoverDuplicate:(path,when)=>recoverKrxSlot(root,path,when),runClaude:()=>{model++;throw Error('no dispatch');},
    rulesOnly:(path,opts)=>{rules++;return saveRuleObservation(path,{...opts,now:time(at)});}});
  return {file,write,run,scopeFile,calls:()=>({model,rules})};
}
for(const partial of [false,true]){
  const label=partial?'partial-watch':'no-opinion';
  test(label+': an exact scoped receipt from before the reply cannot complete unanswered-symbol review',async t=>{
    const f=await fixture(t,partial);
    assert.equal((await f.write(5)).mode,'observe'); // Model finished at 01:06, quote expires at 01:08.
    const first=await f.run(9);
    assert.equal(first.health.state,label);
    assert.equal(first.health.unansweredRules,'stale');
    assert.equal(first.failed,true);
    assert.deepEqual(f.calls(),{model:0,rules:1});
    const stale=await readFile(f.scopeFile,'utf8');
    const next=await f.run(14);
    assert.equal(next.health.state,label);
    assert.equal(next.health.unansweredRules,'stale');
    assert.equal(next.failed,true);
    assert.equal(next.result.recovered,undefined);
    assert.equal(await readFile(f.scopeFile,'utf8'),stale);
    assert.deepEqual(f.calls(),{model:0,rules:1});
  });
  test(label+': genuine stale evidence is not rewritten, while inconsistent stale evidence is repaired',async t=>{
    const f=await fixture(t,partial);
    assert.equal((await f.write(9)).mode,'stale');
    const original=await readFile(f.scopeFile,'utf8');
    const saved=await f.run(12);
    assert.equal(saved.health.unansweredRules,'stale');
    assert.equal(saved.failed,true);
    assert.deepEqual(f.calls(),{model:0,rules:0});
    assert.equal(await readFile(f.scopeFile,'utf8'),original);
    const corrupt=JSON.parse(original);
    corrupt.ruleReport.counts.fresh=1;
    await writeFile(f.scopeFile,JSON.stringify(corrupt));
    assert.equal((await f.run(13)).health.unansweredRules,'stale');
    assert.deepEqual(f.calls(),{model:0,rules:1});
    const fixed=JSON.parse(await readFile(f.scopeFile,'utf8'));
    assert.equal(fixed.ruleReport.counts.fresh,0);
    assert.equal(fixed.ruleReport.generatedAt,time(13).toISOString());
  });
  test(label+': valid scoped evidence at reply completion still counts after the quote ages',async t=>{
    const f=await fixture(t,partial);
    assert.equal((await f.write(6)).mode,'observe');
    assert.equal((await f.run(13)).health.state,'duplicate');
    assert.deepEqual(f.calls(),{model:0,rules:0});
  });
}

test('a full-book rules receipt cannot hide a corroborated zero-reply dispatch or satisfy its scoped shortfall',async t=>{
  for(const generated of [5,10]){
    const f=await fixture(t,false);
    // Full-book observation can say observe even when its only quote has expired.
    const whole=await saveRuleObservation(f.file,{now:time(generated)});
    assert.equal(whole.mode,'observe');
    assert.equal(whole.counts.fresh,generated===5?1:0);
    const original=await readFile(whole.file,'utf8');
    const replay=await f.run(14);
    assert.equal(replay.health.state,'no-opinion');
    assert.equal(replay.health.unansweredRules,'stale');
    assert.deepEqual(replay.health.modelReview,{requested:1,responded:0});
    assert.equal(replay.failed,true);
    assert.equal(await readFile(whole.file,'utf8'),original);
    assert.deepEqual(f.calls(),{model:0,rules:1});
    assert.equal((await f.run(15)).health.unansweredRules,'stale');
    assert.deepEqual(f.calls(),{model:0,rules:1});
  }
});
