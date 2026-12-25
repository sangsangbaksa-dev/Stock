import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';
import {packKrxResearch} from '../public/krx-research.js';
import {studyKrxVolatility} from '../lib/krx-volatility-study.js';

const ticker='900001', run=input=>studyKrxVolatility(input,ticker);
const entry=fileURLToPath(new URL('../scripts/krx-volatility-study.mjs',import.meta.url));

test('same-sequence, same-date comparisons include a real daily-persistence baseline',()=>{
  const input=makeKrxResearchDemo(),r=run(input),cutoff=63;
  assert.equal(r.training.rows,40);
  assert.equal(r.comparison.pairedDays,75);
  assert.equal(r.comparison.status,'descriptive-only');
  assert.equal(r.days[0].asOf,input.sessions[cutoff-1].date);
  const close=i=>input.sessions[i].quotes[ticker].signalClose;
  const move=i=>Math.abs(Math.log(close(i)/close(i-1)))*10000;
  assert.equal(r.days[0].forecasts.persistence,move(cutoff-1));
  assert.equal(r.days[0].realizedAbsLogMoveBps,move(cutoff));
  const y=r.days.map(d=>Math.abs(d.realizedAbsLogMoveBps-d.forecasts.persistence));
  assert.equal(r.comparison.byMethod.persistence.maeBps,y.reduce((a,b)=>a+b,0)/75);
  assert.deepEqual(run(packKrxResearch(input)),r);
});

test('future-only price or eligibility changes cannot alter frozen model or earlier forecasts',()=>{
  const input=makeKrxResearchDemo(),base=run(input),boundary=12;
  for(const row of input.sessions.slice(63+boundary)){
    row.quotes[ticker].signalClose*=3;
    row.universe[ticker].state='excluded';
  }
  const changed=run(input);
  assert.deepEqual(changed.training,base.training);
  assert.deepEqual(changed.days.slice(0,boundary),base.days.slice(0,boundary));
  assert.deepEqual(changed.days[boundary].forecasts,base.days[boundary].forecasts);
  assert.notEqual(changed.days[boundary].realizedAbsLogMoveBps,base.days[boundary].realizedAbsLogMoveBps);
  assert.equal(changed.days[boundary+1].forecasts,null);
});

test('missing or halted marks and corporate actions do not manufacture returns over gaps',()=>{
  for(const kind of ['halted','corporateAction','missing','noRoster']){
    const data=makeKrxResearchDemo(),i=20,row=data.sessions[63+i];
    if(kind==='missing')delete row.quotes[ticker];else if(kind==='noRoster')delete row.universe[ticker];else row.quotes[ticker][kind]=true;
    const examined=run(data);
    assert.ok(examined.days[i].forecasts);
    assert.equal(examined.days[i].unavailableReason,'missing-outcome');
    assert.equal(examined.days[i+1].realizedAbsLogMoveBps,null);
    assert.equal(examined.days[i+22].forecasts,null);
    assert.ok(examined.days[i+24].forecasts);
    assert.equal(examined.coverage.requestedDays,75);
    assert.ok(examined.comparison.pairedDays<75);
  }
});

test('insufficient training or paired days returns no comparison; flat valid prices are not missing',()=>{
  const sparse=makeKrxResearchDemo();
  for(const row of sparse.sessions.slice(0,45))row.quotes[ticker].signalClose=null;
  assert.equal(run(sparse).training.frozenModel,null);
  assert.equal(run(sparse).comparison.byMethod,null);
  const short=makeKrxResearchDemo();
  for(const row of short.sessions.slice(63+12))row.quotes[ticker].signalClose=null;
  assert.equal(run(short).comparison.byMethod,null);
  assert.equal(run(short).comparison.pairedDays,12);
  const flat=makeKrxResearchDemo();
  for(const row of flat.sessions)row.quotes[ticker].signalClose=10000;
  const r=run(flat);
  for(const m of Object.values(r.comparison.byMethod))assert.equal(m.rmseBps,0);
  assert.equal(r.coverage.forecastDays,75);
});

test('missing pre-holdout membership cannot be inferred from later listings; bad calendar fails',()=>{
  const input=makeKrxResearchDemo();
  for(const row of input.sessions.slice(0,63))delete row.universe[ticker];
  assert.throws(()=>run(input),/평가 시작 전/);
  const broken=makeKrxResearchDemo();delete broken.calendar[broken.sessions[70].date];
  assert.throws(()=>run(broken),/시간순/);
  assert.throws(()=>studyKrxVolatility(makeKrxResearchDemo(),'BTC-USD'),/종목코드/);
});

test('public CLI consumes real research schema, writes only JSON, rejects missing files',()=>{
  const dir=mkdtempSync(join(tmpdir(),'krx-vol-'));
  try{
    const path=join(dir,'input.json'),input=makeKrxResearchDemo();
    writeFileSync(path,JSON.stringify(input));
    const out=JSON.parse(execFileSync(process.execPath,[entry,path,ticker],{encoding:'utf8'}));
    assert.deepEqual(out,run(input));
    const bad=spawnSync(process.execPath,[entry,join(dir,'absent.json'),ticker],{encoding:'utf8'});
    assert.notEqual(bad.status,0);assert.equal(bad.stdout,'');
    assert.ok(!bad.stderr.includes(dir));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('as-of seal hides all unclosed synthetic outcomes and prevents rolling into future marks',()=>{
  const input=makeKrxResearchDemo(),symbol=ticker;
  const asOf=Date.parse('2020-04-02T05:00:00Z');
  const partial=studyKrxVolatility(input,symbol,{asOf});
  assert.equal(partial.comparison.pairedDays,0);
  assert.equal(partial.coverage.forecastDays,1);
  assert.ok(partial.days[0].forecasts);
  assert.ok(partial.days.every(row=>row.realizedAbsLogMoveBps===null && row.unavailableReason==='outcome-not-closed'));
  const atClose=studyKrxVolatility(input,symbol,{asOf:Date.parse('2020-04-02T06:30:00Z')});
  assert.equal(atClose.comparison.pairedDays,1);
  assert.equal(atClose.coverage.forecastDays,2);
  assert.deepEqual(atClose.days[0].forecasts,partial.days[0].forecasts);
  for(const row of input.sessions.slice(63))row.quotes[symbol].signalClose*=3;
  assert.deepEqual(studyKrxVolatility(input,symbol,{asOf}),partial);
});

test('training model cannot be declared frozen before the planned training close',()=>{
  const input=makeKrxResearchDemo(),date=input.sessions[62].date;
  const close=Date.parse(date+'T'+input.calendar[date].close+':00+09:00');
  assert.throws(()=>studyKrxVolatility(input,ticker,{asOf:close-1}),/학습 종료 시점/);
  assert.throws(()=>studyKrxVolatility(input,ticker,{asOf:Date.parse(input.sessions[55].date+'T15:30:00+09:00')}),/학습 종료 시점/);
  const model=studyKrxVolatility(input,ticker,{asOf:close});
  assert.equal(model.training.through,date);assert.ok(model.training.frozenModel);
  assert.equal(model.comparison.pairedDays,0);
});
