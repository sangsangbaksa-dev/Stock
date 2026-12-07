import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {saveRuleObservation} from '../lib/krx-fallback.js';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {recoverKrxSlot} from '../lib/krx-auto-recovery.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {krxBudgetId} from '../public/krx-budget.js';

const checkedAt='2026-12-04T01:02:00.000Z',now=new Date('2026-12-04T01:03:00Z');
const stamp=Math.floor(+now/krxBarMs);
const snapshot={version:1,reviewPolicy:krxReviewPolicy,market:'KRX',state:'complete',checkedAt,
  rows:[{symbol:'005930',route:'skip',currentBps:0,quoteAt:'2026-12-04T01:00:00Z'}]};
const answered=row=>({...row,reason:'모의 응답',invalidate:'조건',arguments:[{side:'자동 관찰의 반대 근거',note:'반대'}]});
const packet={reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,draft:snapshot};
const save=(path,value)=>writeFile(path,JSON.stringify(value));
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'krx-crash-resume-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'2026-12-04'),claims=join(dir,'claims'),file=join(dir,'0100Z.json');
  await mkdir(claims,{recursive:true});
  await save(file,packet);
  let model=0,fallback=0;
  const run=()=>runKrxAutoCycle({now:()=>now,checkMarket:()=>({mode:'duplicate',file}),
    recoverDuplicate:(name,at)=>recoverKrxSlot(root,name,at),
    runClaude:async()=>{model++;return {mode:'watched'};},rulesOnly:async(path,options)=>{
      fallback++;
      return saveRuleObservation(path,{...options,now});
    }});
  return {root,dir,claims,file,run,counts:()=>({model,fallback})};
}
test('a crashed scanner that only persisted its packet resumes the model phase in the same fresh slot',async t=>{
  const f=await fixture(t);
  const result=await f.run();
  assert.deepEqual(f.counts(),{model:1,fallback:0});
  assert.equal(result.result.recovered,'model');
  assert.equal(result.health.state,'watched');
  await save(join(f.dir,stamp+'.watch.json'),{...snapshot,observationOnly:true,rows:[answered(snapshot.rows[0])],modelReview:{requested:1,responded:1}});
  const duplicate=await f.run();
  assert.equal(duplicate.health.state,'duplicate');
  assert.deepEqual(f.counts(),{model:1,fallback:0});
});
test('dispatched or uncertain same-slot attempts only recover local rules and never resend',async t=>{
  for(const caseName of ['claim','marker','corrupt','watch']){
    const f=await fixture(t);
    if(caseName==='claim')await save(join(f.claims,stamp+'-1.json'),{automatic:true});
    if(caseName==='marker')await mkdir(join(f.claims,'.automatic-follow-through'));
    if(caseName==='corrupt')await writeFile(join(f.claims,stamp+'-1.json'),'{');
    if(caseName==='watch')await save(join(f.dir,stamp+'.watch.json'),{...snapshot,observationOnly:false});
    const result=await f.run();
    assert.equal(result.result.recovered,'rules',caseName);
    assert.equal(result.health.state,'rules');
    assert.equal(result.result.mode,'observe');
    assert.deepEqual(f.counts(),{model:0,fallback:1});
    assert.equal((await f.run()).health.state,'duplicate');
  }
});
test('old, future, malformed and unrelated duplicate paths cannot dispatch',async t=>{
  const f=await fixture(t);
  assert.equal((await recoverKrxSlot(f.root,f.file,new Date('2026-12-04T01:31:00Z'))).action,'skip');
  assert.equal((await recoverKrxSlot(f.root,f.file,new Date('2026-12-04T01:01:00Z'))).action,'blocked');
  assert.equal((await recoverKrxSlot(f.root,join(f.dir,'0100Z.rules.json'),now)).action,'skip');
  for(const raw of [JSON.stringify({...packet,budgetPolicy:'other'}),'','{','null']) {
    await writeFile(f.file,raw);
    const failure=await f.run();
    assert.equal(failure.health.state,'check-error');
    assert.equal(failure.failed,true);
  }
  assert.deepEqual(f.counts(),{model:0,fallback:0});
});

test('a crash after partial watch resumes only the bound unanswered rules step',async t=>{
  const f=await fixture(t);
  const a='005930',b='000660',symbols=[a,b],unansweredSymbols=[b];
  const fresh={...snapshot,rows:[snapshot.rows[0],{...snapshot.rows[0],symbol:b}]};
  const raw=JSON.stringify({...packet,draft:fresh});
  await writeFile(f.file,raw);
  const packetHash=createHash('sha256').update(raw).digest('hex');
  await save(join(f.claims,stamp+'-1.json'),{automatic:true,packetHash,checkedAt,symbols});
  await save(join(f.dir,stamp+'.watch.json'),{...fresh,rows:[answered(fresh.rows[0]),fresh.rows[1]],observationOnly:true,modelReview:{requested:2,responded:1},
    reviewScope:{packetHash,symbols,unansweredSymbols}});
  const recovered=await f.run();
  assert.equal(recovered.health.state,'partial-watch');
  assert.deepEqual(recovered.result.unansweredSymbols,[b]);
  assert.equal(recovered.result.recovered,'scoped-rules');
  assert.deepEqual(f.counts(),{model:0,fallback:1});
  assert.equal((await f.run()).health.state,'duplicate');
  assert.deepEqual(f.counts(),{model:0,fallback:1});
});

test('an empty-response receipt resumes only the previously requested names and does not send again',async t=>{
  const f=await fixture(t);
  const {beginKrxDispatchProvenance}=await import('../lib/krx-dispatch-provenance.js');
  const requested=['005930'];
  const hash=createHash('sha256').update(JSON.stringify(packet)).digest('hex');
  await save(join(f.claims,stamp+'-1.json'),{automatic:true,packetHash:hash,checkedAt,slot:stamp,role:'urgent',symbols:requested});
  const tracer=beginKrxDispatchProvenance('claude-opus-5-5',{rows:[{symbol:'005930'}]},{wall:()=>+now});
  await save(join(f.dir,stamp+'.dispatch.json'),tracer.complete([]));
  const resumed=await f.run();
  assert.equal(resumed.health.state,'no-opinion');
  assert.deepEqual(resumed.result.unansweredSymbols,requested);
  assert.equal(resumed.result.recovered,'scoped-rules');
  assert.deepEqual(f.counts(),{model:0,fallback:1});
  assert.equal((await f.run()).health.state,'duplicate');
});

test('a leftover scoped rules file cannot suppress unverified same-slot review',async t=>{
  const f=await fixture(t);
  await save(join(f.dir,'0100Z.unanswered.rules.json'),{...snapshot,observationOnly:true,engine:'local-rules',
    ruleReport:{scope:'unanswered-model-symbols'}});
  const result=await f.run();
  assert.equal(result.result.recovered,'rules');
  assert.deepEqual(f.counts(),{model:0,fallback:1});
  assert.equal((await f.run()).health.state,'duplicate');
});

test('empty-response recovery replaces scopes unrelated to the verified claim',async t=>{
  const f=await fixture(t);
  const {beginKrxDispatchProvenance}=await import('../lib/krx-dispatch-provenance.js');
  const symbols=['005930'];
  const hash=createHash('sha256').update(JSON.stringify(packet)).digest('hex');
  await save(join(f.claims,stamp+'-1.json'),{automatic:true,packetHash:hash,checkedAt,slot:stamp,role:'urgent',symbols});
  const tracer=beginKrxDispatchProvenance('claude-opus-5-5',{rows:[{symbol:'005930'}]},{wall:()=>+now});
  await save(join(f.dir,stamp+'.dispatch.json'),tracer.complete([]));
  await save(join(f.dir,'0100Z.unanswered.rules.json'),{...snapshot,observationOnly:true,engine:'local-rules',
    rows:[{...snapshot.rows[0],symbol:'000660'}],ruleReport:{scope:'unanswered-model-symbols'}});
  const recovered=await f.run();
  assert.equal(recovered.health.state,'no-opinion');
  assert.deepEqual(recovered.result.unansweredSymbols,symbols);
  assert.equal(recovered.result.recovered,'scoped-rules');
  assert.deepEqual(f.counts(),{model:0,fallback:1});
  assert.equal((await f.run()).health.state,'duplicate');
  assert.deepEqual(f.counts(),{model:0,fallback:1});
});

test('a present empty or oversized watch/dispatch artifact is never permission to resend',async t=>{
  for(const [suffix,raw] of [['watch',''],['dispatch',' '.repeat(1024*1024+1)]]){
    const f=await fixture(t);
    await writeFile(join(f.dir,stamp+'.'+suffix+'.json'),raw);
    assert.equal((await f.run()).result.recovered,'rules');
    assert.deepEqual(f.counts(),{model:0,fallback:1});
  }
});
test('conflicting partial receipts preserve the watch and rerun only full local rules',async t=>{
  const f=await fixture(t);
  const a='005930',b='000660',symbols=[a,b];
  const fresh={...snapshot,rows:[snapshot.rows[0],{...snapshot.rows[0],symbol:b}]};
  const raw=JSON.stringify({...packet,draft:fresh});
  await writeFile(f.file,raw);
  const packetHash=createHash('sha256').update(raw).digest('hex');
  await save(join(f.claims,stamp+'-1.json'),{automatic:true,packetHash,checkedAt,symbols});
  const bad={...fresh,rows:[answered(fresh.rows[0]),fresh.rows[1]],observationOnly:true,modelReview:{requested:2,responded:1},
    reviewScope:{packetHash,symbols,unansweredSymbols:[a]}};
  const watchFile=join(f.dir,stamp+'.watch.json');
  await save(watchFile,bad);
  assert.equal((await f.run()).result.recovered,'rules');
  assert.deepEqual(f.counts(),{model:0,fallback:1});
  assert.equal(await readFile(watchFile,'utf8'),JSON.stringify(bad));
});

async function bindingFixture(t,partial=false,urgent=false){
  const f=await fixture(t);
  const symbols=partial?['005930','000660']:['005930'];
  const rows=symbols.map(symbol=>({...snapshot.rows[0],symbol,...(urgent?{route:'urgent',trigger:'price'}:{})}));
  const draft={...snapshot,rows};
  const raw=JSON.stringify({...packet,draft}),packetHash=createHash('sha256').update(raw).digest('hex');
  await writeFile(f.file,raw);
  const claim={automatic:true,role:urgent?'urgent':'full',slot:stamp,checkedAt,claimedAt:checkedAt,packetHash,symbols};
  const dispatchId='1'.repeat(32),dispatchTrace={version:2,kind:'krx-auto-dispatch',dispatchId,
    requestedModel:urgent?'claude-opus-5-5':'claude-sonnet-5-5',startedAt:checkedAt,finishedAt:now.toISOString(),
    elapsedMs:60000,responseCount:1,promptSha256:'a'.repeat(64),replySha256:'b'.repeat(64)};
  const stored={...draft,observationOnly:true,dispatchId,dispatchTrace,
    modelReview:{requested:symbols.length,responded:1},rows:[answered(rows[0]),...rows.slice(1)],
    reviewScope:{packetProof:createHash('sha256').update('krx-watch-scope/v2\0'+dispatchId+':'+packetHash).digest('hex'),symbols,unansweredSymbols:symbols.slice(1)}};
  const watch=join(f.dir,stamp+'.watch.json'),claimFile=join(f.claims,stamp+'-1.json');
  await save(claimFile,claim);
  return {...f,watch,claimFile,stored,claim};
}

test('bound watch restart accepts only corroborated full and partial scopes',async t=>{
  for(const [partial,urgent] of [[false,false],[false,true],[true,false]]){
    const f=await bindingFixture(t,partial,urgent);
    await save(f.watch,f.stored);
    const next=await f.run();
    assert.equal(next.health.state,partial?'partial-watch':'duplicate');
    assert.deepEqual(f.counts(),{model:0,fallback:partial?1:0});
    if(partial){
      assert.deepEqual(next.result.unansweredSymbols,['000660']);
      assert.equal((await f.run()).health.state,'duplicate');
      assert.deepEqual(f.counts(),{model:0,fallback:1});
    }
  }
});
test('a fresh process repairs a legacy scoped file whose observed quote was missing',async t=>{
  const f=await bindingFixture(t,true);
  await save(f.watch,f.stored);
  const result=await saveRuleObservation(f.file,{now,symbols:['000660']});
  const stale=JSON.parse(await readFile(result.file,'utf8'));
  stale.rows[0].quoteAt=null;
  stale.ruleReport.counts.fresh=0;
  stale.ruleReport.counts.missingQuote=1;
  await save(result.file,stale); // Legacy files may say complete/observe despite missing prices.
  const evaluate=`
    import {recoverKrxSlot} from './lib/krx-auto-recovery.js';
    import {runKrxAutoCycle} from './lib/krx-auto-cycle.js';
    import {saveRuleObservation} from './lib/krx-fallback.js';
    const [root,file,stamp]=process.argv.slice(1),now=()=>new Date(stamp);
    let calls=0;
    const cycle=await runKrxAutoCycle({now,checkMarket:()=>({mode:'duplicate',file}),
      recoverDuplicate:(name,at)=>recoverKrxSlot(root,name,at),
      runClaude:()=>{calls++;throw Error('do not dispatch on restart');},
      rulesOnly:(name,options)=>saveRuleObservation(name,{...options,now:now()})});
    console.log(JSON.stringify({calls,cycle}));
  `;
  const restart=async()=>JSON.parse((await promisify(execFile)(process.execPath,
    ['--input-type=module','--eval',evaluate,f.root,f.file,now.toISOString()])).stdout);
  const recovered=await restart();
  assert.equal(recovered.calls,0);
  assert.equal(recovered.cycle.failed,false);
  assert.equal(recovered.cycle.result.recovered,'scoped-rules');
  assert.deepEqual(recovered.cycle.health.modelReview,{requested:2,responded:1});
  const repaired=JSON.parse(await readFile(result.file,'utf8'));
  assert.equal(repaired.state,'complete');
  assert.equal(repaired.rows[0].quoteAt,f.stored.rows[1].quoteAt);
  assert.equal(await readFile(f.watch,'utf8'),JSON.stringify(f.stored));
  const next=await restart();
  assert.equal(next.calls,0);
  assert.equal(next.cycle.health.state,'duplicate');
});

test('same-slot cross-attached and ambiguous modern watches fall back to rules without rewriting or resending',async t=>{
  const changes=[
    s=>{s.dispatchTrace.dispatchId='2'.repeat(32);},
    s=>{delete s.dispatchId;},
    s=>{delete s.dispatchTrace;},
    s=>{s.dispatchTrace.version=7; delete s.dispatchId;},
    s=>{delete s.reviewScope;},
    s=>{s.reviewScope.packetProof='a'.repeat(64);},
    s=>{s.reviewScope.packetHash='a'.repeat(64);},
    s=>{s.reviewScope.unansweredSymbols=['005930'];},
    s=>{s.dispatchTrace.responseCount=0;},
    s=>{s.dispatchTrace.requestedModel='claude-opus-5-5';},
    s=>{s.dispatchTrace.startedAt='2026-12-04T01:01:59.999Z';},
    s=>{s.dispatchTrace.finishedAt=new Date(+now+1).toISOString();},
    s=>{s.rows[0].route='debate';},
    (s,c)=>{c.packetHash='b'.repeat(64);},
    (s,c)=>{c.symbols=['000001'];},
    (s,c)=>{c.slot++;},
    (s,c)=>{c.role='other';},
    (s,c)=>{c.claimedAt=new Date(+now+1).toISOString();},
    (s,c)=>{c.automatic=false;},
    async(s,c,f)=>{await save(join(f.claims,stamp+'-2.json'),c);},
    async(s,c,f)=>{await writeFile(f.file,await readFile(f.file,'utf8')+'\n');},
  ];
  for(const partial of [false,true]){
    const f=await bindingFixture(t,partial);
    for(const [i,mutate] of changes.entries()){
      const original=structuredClone(f.stored),claim=structuredClone(f.claim);
      await mutate(original,claim,f);
      await save(f.watch,original);await save(f.claimFile,claim);
      assert.equal((await recoverKrxSlot(f.root,f.file,now)).action,'rules-only',String(i));
      assert.equal(await readFile(f.watch,'utf8'),JSON.stringify(original));
      await rm(join(f.claims,stamp+'-2.json'),{force:true});
    }
    await f.run();
    assert.deepEqual(f.counts(),{model:0,fallback:1});
  }
});
test('a marked full watch cannot silently downgrade when both dispatch fields are lost',async t=>{
  const f=await bindingFixture(t);
  const {dispatchId,dispatchTrace,...body}=f.stored;
  await save(f.watch,body);
  assert.equal((await recoverKrxSlot(f.root,f.file,now)).action,'rules-only');
  // A true v1 full watch predates scope binding; it remains legible without a model call.
  const {reviewScope,...legacy}=body;
  const {dispatchId:ignored,...v1}=dispatchTrace;
  await save(f.watch,{...legacy,dispatchTrace:{...v1,version:1}});
  assert.equal((await recoverKrxSlot(f.root,f.file,now)).action,'complete');
});

test('a competing same-slot claim or reversed dispatch times do not turn an unbound empty response into evidence for a particular roster',async t=>{
  for(const kind of ['extra-claim','reversed-times','unreadable-claim','active-legacy-marker']){
    const f=await bindingFixture(t);
    // Unlike a nonempty watch, a historical standalone empty trace has no packet proof.
    const trace={...f.stored.dispatchTrace,responseCount:0};
    if(kind==='extra-claim')await save(join(f.claims,stamp+'-2.json'),{...f.claim,packetHash:'c'.repeat(64)});
    if(kind==='reversed-times')Object.assign(trace,{startedAt:now.toISOString(),finishedAt:checkedAt});
    if(kind==='unreadable-claim')await writeFile(join(f.claims,stamp+'-2.json'),'{');
    if(kind==='active-legacy-marker')await mkdir(join(f.claims,'.automatic-follow-through'));
    await save(join(f.dir,stamp+'.dispatch.json'),trace);
    const cycle=await f.run();
    assert.equal(cycle.health.state,'rules',kind);
    assert.equal(cycle.health.modelReview,undefined,kind);
    assert.deepEqual(f.counts(),{model:0,fallback:1},kind);
  }
});

test('an unsubstantiated or future full rules report cannot suppress real full-book recovery',async t=>{
  for(const mutate of [r=>delete r.ruleReport,r=>r.ruleReport.generatedAt='2026-12-04T01:04:00Z',r=>r.ruleReport.mode='stale']){
    const f=await fixture(t);
    const {file}=await saveRuleObservation(f.file,{now});
    const record=JSON.parse(await readFile(file,'utf8'));
    mutate(record);
    await save(file,record);
    const first=await f.run();
    assert.equal(first.result.recovered,'rules');
    assert.deepEqual(f.counts(),{model:0,fallback:1});
    assert.equal((await f.run()).health.state,'duplicate');
  }
});
