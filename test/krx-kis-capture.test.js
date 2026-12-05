import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inspectKisMinuteCapture as inspect,syntheticKisCapture as fixture} from '../lib/krx-kis-capture.js';

const now=new Date('2024-12-04T00:32:00Z');
const run=(mutate=()=>{})=>{const d=fixture();mutate(d,d.pages[0],d.pages[0].response.output2);return inspect(d,{now});};
test('reverse-chronological KIS minute rows use minute volume and chronological OHLC; source remains offline',()=>{
  const result=run((d,p,rows)=>{p.response.output1={acml_vol:'7000000'};for(const r of rows)r.acml_vol='9000';});
  assert.equal(result.status,'complete-label-range');assert.equal(result.receivedLabels,30);
  assert.deepEqual(result.range,{firstOpen:1000,high:1031,low:999,lastClose:1030,volume:300});
  assert.equal(result.throughLabel,'09:29');assert.equal(result.observationOnly,true);assert.equal(result.source,'synthetic');
  assert.ok(!JSON.stringify(result).includes('7000000'));
});
test('only selected label range: no 09:30 values or cumulative snapshot values bleed into 09:00–09:29',()=>{
  const out=run((d,p,rows)=>rows.push({...rows[0],stck_cntg_hour:'093000',stck_hgpr:'999999',cntg_vol:'999999'}));
  assert.equal(out.receivedLabels,30);assert.equal(out.range.volume,300);assert.equal(out.range.high,1031);
});
test('overlapping pages are deduplicated only when all normalized fields match',()=>{
  const out=run((d,p,rows)=>{const copy=structuredClone(p);copy.response.output2=[{...rows[0],cntg_vol:'010'}];d.pages.push(copy);});
  assert.equal(out.duplicateRows,1);assert.equal(out.range.volume,300);
  assert.throws(()=>run((d,p,rows)=>{const copy=structuredClone(p);copy.response.output2=[{...rows[0],cntg_vol:'11'}];d.pages.push(copy);}),/서로 다릅니다/);
});
test('partial tape never invents a zero-volume bar, aggregates no full range and reports the missing minute',()=>{
  const out=run((d,p,rows)=>rows.splice(rows.findIndex(x=>x.stck_cntg_hour==='090700'),1));
  assert.equal(out.status,'incomplete');assert.equal(out.range,null);assert.deepEqual(out.missingLabels,['09:07']);
  const empty=run((d,p)=>p.response.output2=[]);assert.equal(empty.status,'incomplete');assert.equal(empty.receivedLabels,0);
});
test('zero-trade labels cannot create a price or move the observed high',()=>{
  let result=run((d,p,rows)=>{rows[0].cntg_vol='0';rows[0].stck_hgpr='1000000';});
  assert.equal(result.range.high,1030);assert.equal(result.tradedLabels,29);
  result=run((d,p,rows)=>{for(const r of rows)r.cntg_vol='0';});
  assert.equal(result.status,'no-trades');assert.equal(result.range,null);
});
test('capture cannot be relabeled with another requested date/symbol/market/transaction, or fabricated ticks',()=>{
  for(const values of [{FID_INPUT_ISCD:'123456'},{FID_INPUT_DATE_1:'20241203'},{FID_COND_MRKT_DIV_CODE:'UN'},
    {FID_PW_DATA_INCU_YN:'Y'},{FID_FAKE_TICK_INCU_YN:'Y'},{FID_INPUT_HOUR_1:'090000'},{FID_INPUT_HOUR_1:'096000'}])
    assert.throws(()=>run((d,p)=>Object.assign(p.request,values)));
  assert.throws(()=>run((d,p)=>p.trId='FHKST03010200'));
  assert.throws(()=>run((d,p,rows)=>rows[2].stck_bsop_date='20241203'));
});
test('invalid receipt/cutoff or impossible dates and clock labels rejected',()=>{
  for(const received of ['2024-12-04T00:29:59.999Z','2024-12-04T00:32:00.001Z','2024-02-31T00:00:00.000Z','2024-12-04 09:30:05']){
    assert.throws(()=>run((d,p)=>p.receivedAt=received));
  }
  for(const label of ['090060','090032','93000','246000'])assert.throws(()=>run((d,p,rows)=>rows[0].stck_cntg_hour=label));
  for(const day of ['2024-11-31','2024-13-04'])assert.throws(()=>run(d=>d.day=day));
  assert.throws(()=>run(d=>d.fromLabel='09:05'));
});
test('provider failures, malformed envelope, OHLC errors, volume overflow and cumulative-only inputs are rejected',()=>{
  assert.throws(()=>run((d,p)=>p.response.rt_cd='1'));
  assert.throws(()=>run(d=>d.unexpected='no'));
  assert.throws(()=>run((d,p)=>p.request.key='do-not-print'));
  assert.throws(()=>run((d,p,rows)=>rows[0].stck_lwpr='123456'));
  assert.throws(()=>run((d,p,rows)=>{delete rows[0].cntg_vol;rows[0].acml_vol='44';}));
  assert.throws(()=>run((d,p,rows)=>{for(const r of rows)r.cntg_vol='9007199254740991';}));
  for(const bad of [null,-1,'-1','2e3','1.5',true,'NaN',''])assert.throws(()=>run((d,p,rows)=>rows[0].cntg_vol=bad));
});
test('refuses huge payloads and pages, does not leak unknown fields from provider response',()=>{
  assert.throws(()=>run((d,p)=>d.pages=Array(9).fill(p)));
  assert.throws(()=>run((d,p,rows)=>{p.response.output2=Array(121).fill(rows[0]);}));
  const out=run((d,p)=>p.response.msg1='private-untrusted-text');
  assert.ok(!JSON.stringify(out).includes('private-untrusted-text'));
});
test('CLI synthetic example, template readback, missing/partial/error exit codes and no raw data disclosure',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'market-desk-kis-capture-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const script=fileURLToPath(new URL('../scripts/krx-kis-capture.mjs',import.meta.url));
  const invoke=arg=>spawnSync(process.execPath,[script,arg],{encoding:'utf8'});
  const example=invoke('--example');assert.equal(example.status,0);
  const capture=JSON.parse(example.stdout),file=join(dir,'capture.json');
  await writeFile(file,example.stdout);
  const good=invoke(file);assert.equal(good.status,0);assert.equal(JSON.parse(good.stdout).source,'synthetic');
  capture.pages[0].response.output2.pop();await writeFile(file,JSON.stringify(capture));assert.equal(invoke(file).status,2);
  await writeFile(file,'{"private-value"');const bad=invoke(file);assert.equal(bad.status,1);
  assert.ok(!bad.stderr.includes('private-value'));assert.equal(bad.stdout,'');
  await writeFile(file,Buffer.alloc(512*1024+1));assert.equal(invoke(file).status,1);
  assert.equal(invoke(dir).status,1);
});
