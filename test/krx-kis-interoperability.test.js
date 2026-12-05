// Offline only: synthetic HTTP, a temporary local store and invented five-day plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,mkdir,writeFile,readFile,lstat,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectKisMinuteCapture,syntheticKisCapture} from '../lib/krx-kis-capture.js';
import {collectLocalKisCapture} from '../lib/krx-kis-capture-store.js';
import {fetchKisQuoteCapture} from '../lib/krx-kis-readonly-capture.js';
import {auditKrxPaperInputs} from '../lib/krx-paper-input-audit.js';
import {hasKrxFeedAccess} from '../lib/krx-feed-access.js';

const sample=syntheticKisCapture(),spec={day:sample.day,symbol:sample.symbol,fromLabel:sample.fromLabel};
const stamp=new Date('2024-12-04T00:32:00.000Z'),minute=60000,dayMs=86400000;
const grant={version:1,provider:'kis-openapi',scope:'domestic-minute-local-paper-analysis',authorizationRef:'fixture-document-only',
  validFrom:'2024-12-02',validThrough:'2024-12-06',symbols:[sample.symbol],externalModel:false,orders:false};
const credentials={version:1,provider:'kis-openapi',appKey:'fictional-key',appSecret:'fictional-secret',accessToken:'fictional-token',
  expiresAt:'2024-12-05T00:31:00.000Z'};
const syntheticResponse=rows=>async()=>Response.json({rt_cd:'0',output2:structuredClone(rows)});
const rows=sample.pages[0].response.output2;
async function local(t,g=grant){
  const root=await mkdtemp(join(tmpdir(),'krx-kis-interop-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'kis-quotes');await mkdir(dir,{mode:0o700});
  await writeFile(join(dir,'credential.json'),JSON.stringify(credentials),{mode:0o600});
  await writeFile(join(dir,'authorization.json'),JSON.stringify(g),{mode:0o600});
  return {root,dir};
}
test('two individually incomplete read-only responses can cover one declared label range offline, without counting the overlap twice',async()=>{
  // Page 1 ends at 09:14, page 2 starts 09:14, in descending provider order.
  const early=rows.filter(r=>r.stck_cntg_hour<='091400'),late=rows.filter(r=>r.stck_cntg_hour>='091400');
  const from=async(part,ms)=>fetchKisQuoteCapture(spec,{grant,credentials,now:()=>new Date(+stamp+ms),fetcher:syntheticResponse(part)});
  const a=await from(early,0),b=await from(late,1000);
  assert.equal(a.inspection.status,'incomplete');assert.equal(b.inspection.status,'incomplete');
  const merge={...a.capture,pages:[...b.capture.pages,...a.capture.pages]};
  const report=inspectKisMinuteCapture(merge,{now:new Date(+stamp+2000)});
  assert.equal(report.status,'complete-label-range');assert.equal(report.duplicateRows,1);
  assert.equal(report.range.volume,300);assert.equal(report.lastReceivedAt,'2024-12-04T00:32:01.000Z');
  const conflict=structuredClone(merge);
  conflict.pages[0].response.output2.find(r=>r.stck_cntg_hour==='091400').cntg_vol='11';
  assert.throws(()=>inspectKisMinuteCapture(conflict,{now:new Date(+stamp+2000)}),/서로 다릅니다/);
});
test('authorized KST date crossing midnight before receipt blocks persistence even when HTTP successfully returns bars',async t=>{
  const {root,dir}=await local(t,{...grant,validThrough:'2024-12-04'});
  let finished=false,calls=0;
  const now=()=>new Date(finished?'2024-12-04T15:00:00.001Z':'2024-12-04T14:59:59.999Z');
  const fetcher=async()=>{calls++;finished=true;return Response.json({rt_cd:'0',output2:rows});};
  await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher}),/시세 조회에 실패/);
  assert.equal(calls,1);
  await assert.rejects(lstat(join(dir,'captures',spec.day,spec.symbol+'-0900.json')),{code:'ENOENT'});
});
test('KIS-only consent never enables existing source or external model permission; KIS minute results never count as a completed scan',async t=>{
  const {dir}=await local(t);
  assert.equal(await hasKrxFeedAccess(dir,stamp),false);
  await writeFile(join(dir,'feed-access.json'),JSON.stringify(grant));
  assert.equal(await hasKrxFeedAccess(dir,stamp,{forModel:true}),false);
  const {inspection,capture}=await fetchKisQuoteCapture(spec,{grant,credentials,now:()=>stamp,fetcher:syntheticResponse(rows)});
  const calendar={},rosterByDay={};
  for(let ms=Date.parse('2024-10-28T00:00:00Z');ms<=Date.parse('2024-12-06T00:00:00Z');ms+=dayMs){
    const d=new Date(ms),key=d.toISOString().slice(0,10),open=![0,6].includes(d.getUTCDay());
    calendar[key]=open?{open:'09:00',close:'15:30'}:null;
    if(key>='2024-12-02'&&open)rosterByDay[key]=[sample.symbol];
  }
  const result=auditKrxPaperInputs({firstDay:'2024-12-02',source:'synthetic',calendar,rosterByDay,packets:[capture,inspection]},
    {now:new Date('2024-12-07T01:00:00Z')});
  assert.equal(result.counts.planned,65);assert.equal(result.counts.covered,0);assert.equal(result.counts.missing,65);
  assert.equal(result.unassignedPackets,2);assert.equal(result.status,'incomplete');
});
test('260-attempt ceiling uses local KST midnight: two UTC timestamps on the same UTC date can fall in different daily budgets',async t=>{
  const {root,dir}=await local(t),db=new DatabaseSync(join(dir,'capture-attempts.sqlite'));
  db.exec('CREATE TABLE quote_attempts(stamp INTEGER NOT NULL,symbol TEXT NOT NULL,day TEXT NOT NULL,label TEXT NOT NULL)');
  const insert=db.prepare('INSERT INTO quote_attempts VALUES(?,?,?,?)'),start=Date.parse('2024-12-04T00:00:00Z');
  db.exec('BEGIN');for(let i=0;i<260;i++)insert.run(start+i*2000,'000001','2024-12-03','09:30');db.exec('COMMIT');db.close();
  let calls=0;const fetcher=async()=>{calls++;return Response.json({rt_cd:'0',output2:rows});};
  await assert.rejects(collectLocalKisCapture(root,spec,{now:()=>new Date('2024-12-04T14:59:59.000Z'),fetcher}),/시도 제한/);
  assert.equal(calls,0);
  const r=await collectLocalKisCapture(root,spec,{now:()=>new Date('2024-12-04T15:00:01.000Z'),fetcher});
  assert.equal(calls,1);assert.equal(r.status,'complete-label-range');
  const stored=JSON.parse(await readFile(join(dir,r.file),'utf8'));
  assert.equal(stored.day,'2024-12-04');assert.equal(stored.pages[0].receivedAt,'2024-12-04T15:00:01.000Z');
});
test('a saved incomplete capture is visible, immutable and never silently retried as a fresh completed one',async t=>{
  const {root,dir}=await local(t);
  const p=await collectLocalKisCapture(root,spec,{now:()=>stamp,fetcher:syntheticResponse(rows.slice(1))});
  assert.equal(p.status,'incomplete');assert.equal(p.receivedLabels,29);
  const bytes=await readFile(join(dir,p.file),'utf8');
  const second=await collectLocalKisCapture(root,spec,{now:()=>new Date(+stamp+6*minute),fetcher:()=>assert.fail('unexpected network')});
  assert.equal(second.mode,'existing-local-capture');assert.equal(second.status,'incomplete');assert.equal(await readFile(join(dir,p.file),'utf8'),bytes);
});
