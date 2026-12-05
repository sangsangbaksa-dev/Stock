import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {basename,join} from 'node:path';
import {tmpdir} from 'node:os';
import {syntheticKisCapture} from '../lib/krx-kis-capture.js';
import {readKisQuoteReadiness as diagnose} from '../lib/krx-kis-readiness.js';

const d='2024-12-04',now=new Date(d+'T07:30:00.000Z'),sym='999999',other='555555';
const grant={version:1,provider:'kis-openapi',scope:'domestic-minute-local-paper-analysis',authorizationRef:'PRIVATE-REF-NOT-FOR-REPORT',
  validFrom:'2024-12-02',validThrough:'2024-12-06',symbols:[sym],externalModel:false,orders:false};
async function local(t){
  const root=await fs.mkdtemp(join(tmpdir(),'kis-readiness-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dir=join(root,'kis-quotes'),daily=join(dir,'captures',d);await fs.mkdir(daily,{recursive:true,mode:0o700});
  await fs.writeFile(join(dir,'authorization.json'),JSON.stringify(grant),{mode:0o600});
  await fs.writeFile(join(dir,'credential.json'),'PRIVATE KEY MUST NEVER BE OPENED',{mode:0o600});
  const writes=(scope=grant)=>fs.writeFile(join(dir,'authorization.json'),JSON.stringify(scope));
  return {root,dir,daily,writes};
}
function capture(index,symbol=sym){
  const raw=syntheticKisCapture(),start=Date.parse(d+'T09:00:00+09:00')+index*1800000;
  const clock=sec=>new Date(start+9*3600000+sec*1000).toISOString().slice(11,19).replaceAll(':','');
  raw.fromLabel=clock(0).slice(0,2)+':'+clock(0).slice(2,4);raw.symbol=symbol;raw.source='operator-export';
  const p=raw.pages[0];p.request.FID_INPUT_ISCD=symbol;p.request.FID_INPUT_HOUR_1=clock(29*60);
  p.receivedAt=new Date(start+1800000+3000).toISOString();
  p.response.output2.forEach((r,i)=>r.stck_cntg_hour=clock((29-i)*60));
  return raw;
}
const store=async(dir,index,modify=()=>{},symbol=sym)=>{
  const raw=capture(index,symbol);modify(raw);return fs.writeFile(join(dir,symbol+'-'+capture(index,symbol).fromLabel.replace(':','')+'.json'),JSON.stringify(raw),{mode:0o600});
};
function watched(){
  const opened=[],listed=[],stat=[];
  const forbid=p=>{if(/credential|token|capture-attempts|\.env/i.test(basename(p)))throw Error('readiness touched credentials');};
  return {opened,listed,stat,io:{
    async lstat(p){forbid(p);stat.push(p);return fs.lstat(p);},
    async open(p,...rest){forbid(p);opened.push(p);return fs.open(p,...rest);},
    async opendir(p){forbid(p);listed.push(p);return fs.opendir(p);},
  }};
}
test('default reports allowance dates/count only, explicitly unknown token and manual activation; does not inspect credentials/captures',async t=>{
  const network=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected provider call');});
  const {root}=await local(t),w=watched(),report=await diagnose(root,{now,fs:w.io});
  assert.equal(network.mock.callCount(),0);
  assert.deepEqual(report.scope,{state:'record-current',validFrom:grant.validFrom,validThrough:grant.validThrough,allowedSymbols:1});
  assert.equal(report.credentialOrToken,'not-inspected');assert.equal(report.activation,'explicit-local-command-only');assert.equal(report.networkRequests,0);
  assert.deepEqual(w.opened.map(basenameSafe),['authorization.json']);assert.deepEqual(w.listed,[]);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE|999999|555555|\.market-desk-private/);
});
function basenameSafe(p){return basename(p);}
test('expired, future, invalid, removed or out-of-range grant never opens a capture file or lists its directory',async t=>{
  const {root,dir,writes}=await local(t);
  for(const [mod,desired] of [[{validThrough:'2024-12-03'},'expired'],[{validFrom:'2024-12-05'},'not-yet-effective'],
    [{externalModel:true},'invalid'],[{orders:true},'invalid']]){
    await writes({...grant,...mod});const w=watched(),r=await diagnose(root,{now,day:d,fs:w.io});
    assert.equal(r.scope.state,desired);assert.equal(r.inventory.state,'not-inspected-outside-current-scope');assert.deepEqual(w.listed,[]);
  }
  await writes();const w=watched();assert.equal((await diagnose(root,{now,day:'2024-11-30',fs:w.io})).inventory.state,'not-inspected-outside-current-scope');
  assert.deepEqual(w.listed,[]);await fs.unlink(join(dir,'authorization.json'));
  assert.equal((await diagnose(root,{now})).scope.state,'missing');
});
test('13 complete captured labels ranges still do not prove a trading day; symbol/price/reference never escape summary',async t=>{
  const {root,daily}=await local(t),w=watched();
  for(let i=0;i<13;i++)await store(daily,i);
  await store(daily,0,()=>{},other);
  const r=await diagnose(root,{day:d,now,fs:w.io}),i=r.inventory;
  assert.equal(i.completeRanges,13);assert.equal(i.receivedMinuteLabels,390);assert.equal(i.ignoredEntries,1);assert.equal(i.distinctSymbolsWithValidFiles,1);
  assert.equal(i.fullTradingDayProven,false);assert.ok(!w.opened.some(p=>basename(p).startsWith(other)));
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE|999999|555555|firstOpen|1002/);
});
test('partial, no-trade, malformed and synthetic captures remain separate; the folder is never credited as live coverage',async t=>{
  const {root,daily}=await local(t);await store(daily,0,r=>r.pages[0].response.output2.pop());
  await store(daily,1,r=>r.pages[0].response.output2.forEach(x=>x.cntg_vol='0'));
  await store(daily,2,r=>r.source='synthetic');await store(daily,3,r=>r.day='2024-12-05');
  const r=await diagnose(root,{day:d,now});assert.equal(r.inventory.state,'contains-invalid-files');
  assert.equal(r.inventory.partialRanges,1);assert.equal(r.inventory.noTradeRanges,1);
  assert.equal(r.inventory.invalidFiles,2);assert.equal(r.inventory.missingLabelsWithinFiles,1);assert.equal(r.inventory.completeRanges,0);
});
test('grant revoked in flight blocks subsequent inspection and publication of pre-revocation counts',async t=>{
  const {root,daily,dir}=await local(t);await store(daily,0);await store(daily,1);
  const w=watched();const io={...w.io,async open(p,...rest){
    const handle=await w.io.open(p,...rest);
    if(p.startsWith(daily))await fs.unlink(join(dir,'authorization.json'));
    return handle;
  }};
  const r=await diagnose(root,{now,day:d,fs:io});assert.equal(r.scope.state,'changed-during-check');assert.deepEqual(r.inventory,{day:d,state:'authorization-changed',fullTradingDayProven:false});
  assert.equal(w.opened.filter(p=>p.startsWith(daily)).length,1);
});
test('status is read-only: absent setup returns missing without creating a home directory',async t=>{
  const folder=await fs.mkdtemp(join(tmpdir(),'kis-readiness-missing-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));
  const root=join(folder,'unconfigured'),r=await diagnose(root,{now,day:d});
  assert.equal(r.scope.state,'missing');assert.equal(r.inventory.fullTradingDayProven,false);
  assert.deepEqual(await fs.readdir(folder),[]);await assert.rejects(diagnose(root,{now,day:'2024-02-31'}),/date/);
});
test('KST final date expires at local midnight, and symlink/hardlink aliases cannot open private credentials through the capture directory',async t=>{
  const {root,dir,daily}=await local(t);
  assert.equal((await diagnose(root,{now:new Date('2024-12-06T14:59:59.999Z')})).scope.state,'record-current');
  assert.equal((await diagnose(root,{now:new Date('2024-12-06T15:00:00.000Z')})).scope.state,'expired');
  if(process.platform!=='win32'){
    await fs.symlink(join(dir,'credential.json'),join(daily,sym+'-0900.json'));
    await fs.link(join(dir,'credential.json'),join(daily,sym+'-0930.json'));
    const w=watched(),r=await diagnose(root,{now,day:d,fs:w.io});
    assert.equal(r.inventory.invalidFiles,2);assert.equal(w.opened.filter(p=>p.startsWith(daily)).length,0);
    assert.doesNotMatch(JSON.stringify(r),/PRIVATE KEY/);
  }
});
test('same-reference allowance narrowing or date extension does not publish stale redacted counts or grant dates',async t=>{
  const {root,daily,writes}=await local(t);await store(daily,0);
  const first={...grant,symbols:[sym,other]};
  for(const replacement of [grant,{...first,validThrough:'2024-12-07'}]){
    await writes(first);
    const w=watched(),io={...w.io,async open(p,...rest){
      const handle=await w.io.open(p,...rest);
      if(p.startsWith(daily))await writes(replacement);
      return handle;
    }};
    const r=await diagnose(root,{now,day:d,fs:io});
    assert.deepEqual(r.scope,{state:'changed-during-check'});
    assert.deepEqual(r.inventory,{day:d,state:'authorization-changed',fullTradingDayProven:false});
  }
});
