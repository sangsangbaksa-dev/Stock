import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runComparison} from '../public/comparison.js';
import {paperPerformancePresentation} from '../public/performance-attribution.js';

const symbol='910001', initialKrw=10000;
const at=(date,clock)=>date+'T'+clock+':00+09:00';
const quote=open=>({open,close:open,openVolume:100000,halted:false,corporateAction:false});
const date='2026-12-07';
const openAt=(clock,open,day=date)=>({at:at(day,clock),quotes:{[symbol]:quote(open)}});
const webInput=(frames,hasTarget)=>({market:'KRX',source:'synthetic integer-share boundary fixture',
  symbols:[symbol],initialKrw,initialWeights:hasTarget?{[symbol]:800}:{},feeBps:0,slippageBps:0,
  sellTaxBps:{[symbol]:0},participationBps:100,frames});
async function readBoth(t,frames,hasTarget=true){
  const f=webInput(frames,hasTarget);
  const web=runComparison(f,[symbol],true);
  const folder=await mkdtemp(join(tmpdir(),'paper-entry-rounding-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=join(folder,'synthetic.json');
  await writeFile(file,JSON.stringify({...f,
    snapshots:[{observedAt:at(date,'08:55'),universeAsOf:at(date,'08:50'),holdings:hasTarget?
      [{symbol,sector:'가상 업종',paperBps:800}]:[]}],
    frames:frames.map(row=>({...row,quotes:hasTarget?row.quotes:{},closeAt:new Date(Date.parse(row.at)+1800000).toISOString()}))}));
  const cli=fileURLToPath(new URL('../scripts/krx-replay.mjs',import.meta.url));
  const {base,stress}=JSON.parse(execFileSync(process.execPath,[cli,file],{encoding:'utf8'}));
  return {web,scenarios:[base,stress.result]};
}
test('positive initial weight with no affordable whole share is not a filled stock basket or a verified flat return',async t=>{
  const {web,scenarios}=await readBoth(t,[openAt('09:00',801)]);
  assert.equal(web.initialStatus,'pending');
  assert.equal(web.strategies.ai.fills.length,0);
  assert.equal(paperPerformancePresentation(web,web.strategies.ai).openingUnverified,true);
  assert.equal(paperPerformancePresentation(web,web.strategies.ai).canShowValuation,false);
  for(const result of scenarios){
    assert.deepEqual(result.activation,{status:'unverified',at:null});
    assert.equal(result.latestAligned,null);
    assert.equal(result.unprocessedSnapshots,1);
    for(const book of [result.strategy,result.baseline]){
      assert.equal(book.fills,0);
      assert.equal(book.returnPct,null);
      assert.equal(book.maxDrawdownPct,null);
      assert.equal(book.cashKrw,initialKrw);
    }
  }
});
test('a one-won cheaper same-day open may admit the first share, but a next-day open may not rescue an expired intent',async t=>{
  const first=openAt('09:00',801),next=openAt('09:30',800);
  const {web,scenarios}=await readBoth(t,[first,next]);
  const entry=new Date(next.at).toISOString();
  assert.equal(web.initialStatus,'filled');
  for(const book of [web.strategies.ai,web.strategies.equal]){
    assert.equal(book.fills.length,1);
    assert.equal(book.fills[0].at,entry);
    assert.equal(book.fills[0].units,1);
  }
  for(const result of scenarios){
    assert.deepEqual(result.activation,{status:'stock-filled',at:entry});
    for(const book of [result.strategy,result.baseline]){
      assert.equal(book.fills,1);
      assert.equal(book.fillRecords[0].at,entry);
      assert.equal(book.fillRecords[0].units,1);
    }
  }
  assert.equal(scenarios[0].strategy.returnPct,0,'flat after a real simulated fill');
  const expired=await readBoth(t,[openAt('15:00',801),openAt('09:00',800,'2026-12-08')]);
  assert.equal(expired.web.initialStatus,'unfilled');
  assert.equal(expired.web.strategies.ai.fills.length,0);
  for(const result of expired.scenarios){
    assert.equal(result.strategy.expiredRounds,1);
    assert.equal(result.strategy.fills,0);
    assert.equal(result.activation.status,'unverified');
    assert.equal(result.strategy.returnPct,null);
  }
});
test('an explicitly confirmed all-cash initial basket still needs no fill for a valid zero',async t=>{
  const {web,scenarios}=await readBoth(t,[openAt('09:00',801)],false);
  assert.equal(web.initialStatus,'cash');
  assert.equal(web.strategies.ai.netReturn,0);
  assert.equal(paperPerformancePresentation(web,web.strategies.ai,{now:Date.parse(web.asOf)}).canShowValuation,true);
  for(const result of scenarios){
    assert.equal(result.activation.status,'confirmed-cash');
    assert.equal(result.strategy.fills,0);
    assert.equal(result.strategy.returnPct,0);
    assert.equal(result.baseline.maxDrawdownPct,0);
  }
});
