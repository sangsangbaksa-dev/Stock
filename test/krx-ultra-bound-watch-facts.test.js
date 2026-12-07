import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {annotateWatch} from '../lib/krx-auto.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {recoverKrxSlot} from '../lib/krx-auto-recovery.js';
import {saveRuleObservation} from '../lib/krx-fallback.js';
import {beginKrxDispatchProvenance,krxWatchPacketProof} from '../lib/krx-dispatch-provenance.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {krxBudgetId} from '../public/krx-budget.js';

const checkedAt='2026-12-04T01:02:00.000Z',now=new Date('2026-12-04T01:03:00Z');
const quoteAt='2026-12-04T01:00:00.000Z',slot=Math.floor(+now/krxBarMs);
async function fixture(t,{urgent=false,partial=false}={}){
  const root=await mkdtemp(join(tmpdir(),'watch-packet-facts-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'2026-12-04'),claims=join(dir,'claims'),file=join(dir,'0100Z.json'),watch=join(dir,slot+'.watch.json');
  await mkdir(claims,{recursive:true});
  const first='910011',second='910012',symbols=partial?[first,second]:[first];
  const source={label:'모의 공시',url:'https://example.test/synthetic',at:'2026-12-04T00:28:00.000Z'};
  const newsTrigger={key:'synthetic-source',url:source.url,at:source.at};
  const rows=[{symbol:first,route:urgent?'urgent':'skip',currentBps:3600,quoteAt,name:'모의 보유',sector:'모의 업종',
    ...(urgent?{trigger:'news',newsAt:source.at,newsTrigger,sources:[source,{...source,label:'보조 출처'}]}:{})},
    {symbol:second,route:'skip',currentBps:800,quoteAt,name:'모의 후보',sector:'모의 업종'}];
  const draft={version:1,market:'KRX',reviewPolicy:krxReviewPolicy,state:'complete',checkedAt,rows};
  const raw=JSON.stringify({draft,reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId});
  const packetHash=createHash('sha256').update(raw).digest('hex');
  const claim={automatic:true,role:urgent?'urgent':'full',slot,checkedAt,claimedAt:checkedAt,packetHash,symbols};
  const reply=[{symbol:first,thesis:'모의 관찰',risk:'모의 위험',invalidation:'가설 기각'}];
  const trace=beginKrxDispatchProvenance(urgent?'claude-opus-5-5':'claude-sonnet-5-5',{rows},
    {wall:()=>+now}).complete(reply);
  const evidenceId='article-'+createHash('sha256').update(JSON.stringify([newsTrigger.key,source.url,source.at])).digest('hex');
  const news=urgent?new Map([[first,{...source,source:source.label,evidenceId}]]):new Map();
  const stored={...annotateWatch({draft},claim,reply,news),modelReview:{requested:symbols.length,responded:1},
    dispatchId:trace.dispatchId,dispatchTrace:trace,reviewScope:{symbols,unansweredSymbols:partial?[second]:[],
      packetProof:krxWatchPacketProof(trace.dispatchId,packetHash)}};
  await writeFile(file,raw);await writeFile(join(claims,slot+'-1.json'),JSON.stringify(claim));
  let model=0,rules=0;
  const run=()=>runKrxAutoCycle({now:()=>now,checkMarket:()=>({mode:'duplicate',file}),
    recoverDuplicate:(name,at)=>recoverKrxSlot(root,name,at),runClaude:()=>{model++;throw Error('No redispatch');},
    rulesOnly:(name,options)=>{rules++;return saveRuleObservation(name,{...options,now});}});
  const save=()=>writeFile(watch,JSON.stringify(stored));
  return {stored,watch,file,save,run,counts:()=>({model,rules})};
}
test('a properly bound watch retains scanner-owned position facts on answered, unanswered and out-of-scope rows',async t=>{
  for(const [mode,mutate] of [
    [{},rows=>{rows[0].currentBps=800;}], // scanner says 36%, a watch erroneously displays 8%
    [{partial:true},rows=>{rows[1].quoteAt='2026-12-04T00:00:00.000Z';}],
    [{},rows=>{rows[1].sector='다른 업종';}],
    [{urgent:true},rows=>{rows[0].newsTrigger.url='https://example.test/unrelated';}],
  ]){
    const f=await fixture(t,mode);mutate(f.stored.rows);await f.save();
    const initial=await readFile(f.watch,'utf8'),fixed=await f.run();
    assert.equal(fixed.health.state,'rules');
    assert.equal(fixed.result.recovered,'rules');assert.equal(fixed.health.modelReview,undefined);
    const derived=JSON.parse(await readFile(fixed.result.fallback.file,'utf8'));
    assert.equal(derived.rows.length,2);
    assert.equal(derived.rows[0].currentBps,3600);
    assert.ok(derived.ruleReport.alerts.some(row=>row.code==='symbol-cap'&&row.symbol==='910011'));
    assert.equal((await f.run()).health.state,'duplicate');
    assert.deepEqual(f.counts(),{model:0,rules:1});assert.equal(await readFile(f.watch,'utf8'),initial);
  }
});
test('genuine annotated watches, including an urgent article narrowed to the chosen source, still recover without redispatch',async t=>{
  for(const mode of [{},{urgent:true},{partial:true}]){
    const f=await fixture(t,mode);await f.save();
    assert.equal((await f.run()).health.state,mode.partial?'partial-watch':'duplicate');
    assert.equal((await f.run()).health.state,'duplicate');
    assert.deepEqual(f.counts(),{model:0,rules:mode.partial?1:0});
  }
});
