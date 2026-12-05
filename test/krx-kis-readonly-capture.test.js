import test from 'node:test';
import assert from 'node:assert/strict';
import {chmod,lstat,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {syntheticKisCapture} from '../lib/krx-kis-capture.js';
import {canCaptureKisQuote,fetchKisQuoteCapture,planKisQuoteCapture,usableKisQuoteCredential} from '../lib/krx-kis-readonly-capture.js';
import {collectLocalKisCapture} from '../lib/krx-kis-capture-store.js';

const stamp=new Date('2024-12-04T00:32:00.000Z'),now=()=>stamp;
const spec={symbol:'999999',day:'2024-12-04',fromLabel:'09:00'};
const grant={version:1,provider:'kis-openapi',scope:'domestic-minute-local-paper-analysis',symbols:['999999','888888'],
  authorizationRef:'test-ref',validFrom:'2024-12-01',validThrough:'2024-12-06',externalModel:false,orders:false};
const credentials={version:1,provider:'kis-openapi',appKey:'synthetic-key',appSecret:'synthetic-secret',accessToken:'synthetic-token',expiresAt:'2024-12-05T00:30:00.000Z'};
const body=()=>structuredClone(syntheticKisCapture().pages[0].response);
const never=()=>assert.fail('no network transport should be called');
const opt=(fetcher,over={})=>({grant:structuredClone(grant),credentials:{...credentials},now,fetcher,...over});

test('fixed official quotation GET only, no account payload; keep validated selected response fields only',async()=>{
  let calls=0;
  const result=await fetchKisQuoteCapture(spec,opt(async(url,op)=>{
    calls++;assert.equal(url.origin,'https://openapi.koreainvestment.com:9443');
    assert.equal(url.pathname,'/uapi/domestic-stock/v1/quotations/inquire-time-dailychartprice');
    assert.equal(op.method,'GET');assert.equal(op.redirect,'error');assert.equal(op.credentials,'omit');assert.equal(op.body,undefined);
    assert.equal(op.headers.tr_id,'FHKST03010230');assert.equal(op.headers.authorization,'Bearer synthetic-token');
    assert.deepEqual(Object.fromEntries(url.searchParams),{FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:'999999',FID_INPUT_DATE_1:'20241204',
      FID_INPUT_HOUR_1:'092900',FID_PW_DATA_INCU_YN:'N',FID_FAKE_TICK_INCU_YN:''});
    const x=body();x.msg1='untrusted-operator-identifiers';x.output1={extra:'should-not-escape'};
    x.output2[0].account='do-not-echo';x.output2.push({...x.output2[0],stck_cntg_hour:'085900',stck_prpr:'sensitive-earlier-row'});
    return Response.json(x);
  }));
  assert.equal(calls,1);assert.equal(result.inspection.status,'complete-label-range');assert.equal(result.inspection.range.volume,300);
  assert.equal(result.capture.pages[0].response.output2.length,30);
  assert.doesNotMatch(JSON.stringify(result),/untrusted-operator|should-not|do-not-echo|sensitive-earlier|synthetic-key|synthetic-secret|synthetic-token|test-ref/);
});
test('unverified authorization, wrong symbol, scope or expiry never contacts KIS',async()=>{
  for(const update of [{orders:true},{externalModel:true},{provider:'naver-stock'},{scope:'any'},{symbols:['123456']},
    {symbols:['999999','999999']},{validFrom:'2024-12-05'},{validThrough:'2024-12-03'},{authorizationRef:''},{grantExtras:true}]){
    const g={...grant,...update};
    assert.equal(canCaptureKisQuote(g,spec,stamp),false);
    await assert.rejects(fetchKisQuoteCapture(spec,opt(never,{grant:g})),/허가/);
  }
});
test('token must have a declared remaining lifetime greater than 30s and at most 24h; no refresh route exists',async()=>{
  for(const expiresAt of ['2024-12-04T00:00:00.000Z','2024-12-04T00:32:30.000Z','2024-12-05T00:32:00.001Z','invalid']){
    const c={...credentials,expiresAt};assert.equal(usableKisQuoteCredential(c,stamp),false);
    await assert.rejects(fetchKisQuoteCapture(spec,opt(never,{credentials:c})),/토큰/);
  }
  assert.ok(usableKisQuoteCredential({...credentials,expiresAt:'2024-12-04T00:32:30.001Z'},stamp));
  assert.ok(usableKisQuoteCredential({...credentials,expiresAt:'2024-12-05T00:32:00.000Z'},stamp));
  assert.equal(usableKisQuoteCredential({...credentials,account:'not-needed'},stamp),false);
});
test('rejects future/partial-date or wrong kind before reading credentials or transport',async()=>{
  for(const partial of [{symbol:'unsafe/..'},{day:'2024-12-31'},{fromLabel:'09:30'},{fromLabel:'15:30'},{fromLabel:'09:05'},{day:'2023-01-01'}])
    assert.throws(()=>planKisQuoteCapture({...spec,...partial},{now:stamp}));
  assert.deepEqual(planKisQuoteCapture(spec,{now:stamp}).request.FID_INPUT_HOUR_1,'092900');
});
test('provider/network errors, redirects and excess responses redact diagnostics and never retry',async()=>{
  for(const generate of [()=>new Response('not allowed synthetic-secret',{status:429}),
    ()=>new Response('x',{status:302,headers:{location:'https://other.invalid'}}),
    ()=>Response.json({rt_cd:'1',msg1:'synthetic-secret'}),
    ()=>Response.json(body(),{headers:{'content-length':String(512*1024+1)}}),
    ()=>new Response('x'.repeat(512*1024+1),{headers:{'content-type':'application/json'}}),
    ()=>{throw Error('transport details synthetic-secret');}]){
    let calls=0;
    await assert.rejects(fetchKisQuoteCapture(spec,opt(async()=>{calls++;return generate();})),e=>
      /시세 조회에 실패/.test(e.message)&&!/synthetic-secret|other.invalid/.test(e.message));
    assert.equal(calls,1);
  }
});
test('success with absent prints is explicitly incomplete; wrong response day or conflicting rows is not published',async()=>{
  const empty=await fetchKisQuoteCapture(spec,opt(async()=>Response.json({rt_cd:'0',output2:[]})));
  assert.equal(empty.inspection.status,'incomplete');assert.equal(empty.inspection.range,null);
  for(const change of [x=>x.output2[0].stck_bsop_date='20241203',x=>x.output2[0].stck_cntg_hour='093000',
    x=>x.output2.push({...x.output2[0],cntg_vol:'999'})]){
    const x=body();change(x);await assert.rejects(fetchKisQuoteCapture(spec,opt(async()=>Response.json(x))));
  }
});
async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'kis-quotes-regression-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'kis-quotes');await mkdir(dir,{mode:0o700});
  await writeFile(join(dir,'authorization.json'),JSON.stringify(grant),{mode:0o600});
  await writeFile(join(dir,'credential.json'),JSON.stringify(credentials),{mode:0o600});
  return {root,dir};
}
test('private store saves once without credentials, summary contains no market prices, repeated invocation reuses local evidence',async t=>{
  const {root,dir}=await setup(t);let n=0;
  const record=await collectLocalKisCapture(root,spec,{now,fetcher:async()=>{n++;return Response.json(body());}});
  assert.equal(record.mode,'saved-local-capture');assert.equal(n,1);assert.equal(record.status,'complete-label-range');
  assert.doesNotMatch(JSON.stringify(record),/volume|firstOpen|synthetic-token/);
  const data=await readFile(join(dir,record.file),'utf8');assert.doesNotMatch(data,/synthetic-key|synthetic-token|test-ref/);
  if(process.platform!=='win32')assert.equal((await lstat(join(dir,record.file))).mode&0o077,0);
  assert.equal((await collectLocalKisCapture(root,spec,{now,fetcher:never})).mode,'existing-local-capture');
  await writeFile(join(dir,record.file),'{}');await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher:never}));
});
test('ambiguous failure consumes one attempt, no automatic retry, repeat and parallel attempts are limited before network',async t=>{
  const {root}=await setup(t);let calls=0;
  const fail={now,fetcher:async()=>{calls++;throw Error('transport-unavailable');}};
  await assert.rejects(collectLocalKisCapture(root,spec,fail),/조회에 실패/);
  await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher:never}),/시도 제한/);assert.equal(calls,1);
  const later=()=>new Date(+stamp+5*60000);
  await assert.rejects(collectLocalKisCapture(root,spec,{now:later,fetcher:fail.fetcher}),/조회에 실패/);
  await assert.rejects(collectLocalKisCapture(root,spec,{now:()=>new Date(+stamp+11*60000),fetcher:never}),/시도 제한/);
});
test('grant checked before credentials; no generic .env or account file fallback',async t=>{
  const {root,dir}=await setup(t);
  await rm(join(dir,'credential.json'));await writeFile(join(dir,'authorization.json'),JSON.stringify({...grant,orders:true}));
  await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher:never}),/시세 허가/);
  await writeFile(join(dir,'authorization.json'),JSON.stringify(grant));
  await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher:never}),{code:'ENOENT'});
  if(process.platform!=='win32'){
    await writeFile(join(dir,'credential.json'),JSON.stringify(credentials));await chmod(join(dir,'credential.json'),0o644);
    await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher:never}),/개인 접근 권한/);
  }
});
test('CLI offline plan requires no credential and capture without exact opt-in is refused',()=>{
  const cli=fileURLToPath(new URL('../scripts/krx-kis-readonly-capture.mjs',import.meta.url));
  const day=new Date(Date.now()-2*86400000).toISOString().slice(0,10);
  const run=args=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});
  const dry=run(['plan','999999',day,'09:00']);assert.equal(dry.status,0);assert.equal(JSON.parse(dry.stdout).networkRequests,0);
  assert.equal(run(['capture','999999',day,'09:00']).status,1);
});
test('two overlapping process-equivalent invocations cannot issue the same new capture concurrently',async t=>{
  const {root}=await setup(t);let open,release,n=0;
  const began=new Promise(resolve=>{open=resolve;}),resume=new Promise(resolve=>{release=resolve;});
  const first=collectLocalKisCapture(root,spec,{now,fetcher:async()=>{n++;open();await resume;return Response.json(body());}});
  await began;
  try{await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher:never}),/시도 제한/);}
  finally{release();}
  assert.equal((await first).mode,'saved-local-capture');assert.equal(n,1);
});
test('scope removed, revoked, or replaced while GET is in flight is rechecked before publication; no retry or output file',async t=>{
  for(const mode of ['removed','revoked','replaced']){
    const {root,dir}=await setup(t),file=join(dir,'authorization.json');let calls=0;
    const fetcher=async()=>{
      calls++;
      if(mode==='removed')await rm(file);
      else await writeFile(file,JSON.stringify(mode==='revoked'?{...grant,symbols:['000001']}:{...grant,authorizationRef:'another-grant'}));
      return Response.json(body());
    };
    await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher}),/허가가 바뀌었거나 만료/);
    assert.equal(calls,1);await assert.rejects(lstat(join(dir,'captures',spec.day,'999999-0900.json')),{code:'ENOENT'});
  }
});
