import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {recoverKrxSlot} from '../lib/krx-auto-recovery.js';
import {saveRuleObservation} from '../lib/krx-fallback.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {krxBudgetId} from '../public/krx-budget.js';

const checkedAt='2026-12-04T01:02:00.000Z',written=new Date('2026-12-04T01:03:00.000Z');
async function create(t) {
  const root=await mkdtemp(join(tmpdir(),'krx-rule-receipt-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'2026-12-04'),file=join(dir,'0100Z.json');
  await mkdir(dir);
  const source={reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    draft:{version:1,market:'KRX',reviewPolicy:krxReviewPolicy,state:'complete',checkedAt,
      rows:[{symbol:'005930',name:'모의 종목',sector:'제조',currentBps:800,route:'skip',quoteAt:'2026-12-04T01:00:00.000Z'}]},
    daily:[{symbol:'005930',sessions:22}],roundTripCostBps:{'005930':20}};
  await writeFile(file,JSON.stringify(source));
  const {file:record}=await saveRuleObservation(file,{now:written});
  let model=0,fallback=0;
  const run=(when=written)=>runKrxAutoCycle({now:()=>when,
    checkMarket:()=>({mode:'duplicate',file}),recoverDuplicate:(p,at)=>recoverKrxSlot(root,p,at),
    runClaude:()=>{model++;throw Error('model must not be called');},
    rulesOnly:(p,options)=>{fallback++;return saveRuleObservation(p,{...options,now:when});}});
  return {source,file,record,run,calls:()=>({model,fallback})};
}
test('restart repairs a full rules artifact whose paper exposure or alerts contradict the exact scanner snapshot',async t=>{
  for(const field of ['weight','urgent','counts','portfolio']){
    const f=await create(t);
    const original=JSON.parse(await readFile(f.record,'utf8'));
    if(field==='weight'){
      // Same clock and symbol, but the current packet contains a different position.
      f.source.draft.rows[0].currentBps=3600;
      await writeFile(f.file,JSON.stringify(f.source));
    }else{
      if(field==='urgent'){original.rows[0].route='urgent';original.rows[0].trigger='price';}
      if(field==='counts')original.ruleReport.counts.fresh=0;
      if(field==='portfolio')original.ruleReport.cashBps=0;
      await writeFile(f.record,JSON.stringify(original));
    }
    const result=await f.run();
    assert.equal(result.health.state,'rules',field);
    assert.equal(result.result.recovered,'rules',field);
    assert.deepEqual(f.calls(),{model:0,fallback:1},field);
    const repaired=JSON.parse(await readFile(f.record,'utf8'));
    assert.equal(repaired.rows[0].currentBps,f.source.draft.rows[0].currentBps);
    assert.equal(repaired.ruleReport.cashBps,10000-f.source.draft.rows[0].currentBps);
    assert.equal(repaired.rows[0].route,'skip');
    assert.equal(repaired.ruleReport.counts.fresh,1);
    assert.equal(repaired.ruleReport.alerts.some(a=>a.code==='symbol-cap'),field==='weight');
    assert.equal((await f.run()).health.state,'duplicate',field);
    assert.deepEqual(f.calls(),{model:0,fallback:1},field);
  }
});
test('a valid full rules receipt is evaluated at write time even if a recorded quote would now be stale',async t=>{
  const f=await create(t);
  f.source.draft.rows[0].quoteAt='2026-12-04T00:34:00.000Z';
  await writeFile(f.file,JSON.stringify(f.source));
  await saveRuleObservation(f.file,{now:written});
  assert.equal((await f.run(new Date('2026-12-04T01:29:00Z'))).health.state,'duplicate');
  assert.deepEqual(f.calls(),{model:0,fallback:0});
});

test('an unanswered receipt with the right quote and wrong route only repeats the local scoped check',async t=>{
  const f=await create(t),second='000660',first=f.source.draft.rows[0].symbol;
  f.source.draft.rows.push({...f.source.draft.rows[0],symbol:second});
  const text=JSON.stringify(f.source),packetHash=createHash('sha256').update(text).digest('hex');
  await writeFile(f.file,text);
  const dir=join(f.file,'..'),stamp=Math.floor(+written/krxBarMs),symbols=[first,second];
  await mkdir(join(dir,'claims'));
  await writeFile(join(dir,'claims',stamp+'-1.json'),JSON.stringify({automatic:true,packetHash,checkedAt,symbols}));
  const watch=JSON.stringify({...f.source.draft,modelReview:{requested:2,responded:1},observationOnly:true,
    rows:[{...f.source.draft.rows[0],reason:'모의 관찰',invalidate:'기각 조건',
      arguments:[{side:'자동 관찰의 반대 근거',note:'반대'}]},f.source.draft.rows[1]],
    reviewScope:{packetHash,symbols,unansweredSymbols:[second]}});
  const watchFile=join(dir,stamp+'.watch.json');
  await writeFile(watchFile,watch);
  const {file:scoped}=await saveRuleObservation(f.file,{now:written,symbols:[second]});
  const corrupt=JSON.parse(await readFile(scoped,'utf8'));
  corrupt.rows[0].route='urgent';corrupt.rows[0].trigger='price';
  await writeFile(scoped,JSON.stringify(corrupt));
  const recovered=await f.run();
  assert.equal(recovered.result.recovered,'scoped-rules');
  assert.deepEqual(recovered.result.unansweredSymbols,[second]);
  assert.deepEqual(f.calls(),{model:0,fallback:1});
  assert.equal(await readFile(watchFile,'utf8'),watch);
  const fixed=JSON.parse(await readFile(scoped,'utf8'));
  assert.deepEqual(fixed.rows.map(r=>[r.symbol,r.route]),[[second,'skip']]);
  assert.equal((await f.run()).health.state,'duplicate');
  assert.deepEqual(f.calls(),{model:0,fallback:1});
});
