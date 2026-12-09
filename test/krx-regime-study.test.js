import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {makeKrxResearchDemo as fixture} from '../public/krx-research-demo.js';
import {studyKrxRegime as study} from '../lib/krx-regime-study.js';
const ticker='900001';
test('compares unconditional, rolling, and two-state forward-filter forecasts on exactly the same days',()=>{
  const input=fixture(),out=study(input,ticker);
  assert.equal(out.status,'descriptive-only');assert.equal(out.pairedDays,75);
  assert.equal(out.pairedEvents,35);
  for(const key of ['noFilter','rollingGate','hmmGate']){
    let n=0,sse=0;
    for(const d of out.days){const p=d.forecasts[key];assert.ok(p>0&&p<1);sse+=(p-d.observedShock)**2;n++;}
    assert.equal(out.metrics[key].brier,sse/n);
  }
  assert.equal(out.metrics.noFilter.flagged,0);
});
test('frozen threshold, current forecast, and all past rows survive changing target and later closes',()=>{
  const input=fixture(),out=study(input,ticker),index=91;
  for(const d of input.sessions.slice(index))d.quotes[ticker].signalClose*=4;
  const changed=study(input,ticker),n=index-63;
  assert.deepEqual(out.training,changed.training);
  assert.deepEqual(out.days.slice(0,n),changed.days.slice(0,n));
  assert.deepEqual(out.days[n].forecasts,changed.days[n].forecasts);
  assert.equal(changed.days[n].informationThrough,input.sessions[index-1].date);
  assert.equal(changed.days[n].observedShock,1);
});
test('missing quotes reset filter and force a full common five-return warmup',()=>{
  const input=fixture();delete input.sessions[75].quotes[ticker];
  const out=study(input,ticker),rows=out.days;
  assert.ok(rows[12].forecasts);assert.equal(rows[12].observedShock,null);
  for(let j=13;j<19;j++)assert.equal(rows[j].forecasts,null);
  assert.ok(rows[19].forecasts);assert.ok(out.pairedDays<75);
});
test('unclosed synthetic candles, insufficient variation and invalid inputs never fabricate a result',()=>{
  const input=fixture(),asOf=Date.parse(input.sessions[70].date+'T15:29:59+09:00');
  const partial=study(input,ticker,{asOf});
  assert.equal(partial.days.at(-1).date,input.sessions[69].date);assert.equal(partial.metrics,null);
  for(const d of input.sessions)d.quotes[ticker].signalClose=10000;
  assert.equal(study(input,ticker).status,'insufficient-training');
  assert.throws(()=>study(input,'notastock'));
});
test('actual CLI accepts a local synthetic file; no model, broker, or remote data is needed',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'regime-cli-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'sample.json');await writeFile(file,JSON.stringify(fixture()));
  const cli=fileURLToPath(new URL('../scripts/krx-regime-study.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[cli,file,ticker],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);const r=JSON.parse(run.stdout);
  assert.equal(r.schema,'krx-regime-study-v1');assert.equal(r.mode,'research-only');
  assert.equal(r.inputKind,'synthetic');assert.equal(r.pairedDays,75);
  assert.equal(spawnSync(process.execPath,[cli,file,'NO'],{encoding:'utf8'}).status,1);
});
