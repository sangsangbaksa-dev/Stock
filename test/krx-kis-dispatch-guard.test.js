import test from 'node:test';
import assert from 'node:assert/strict';
import {unlinkSync,writeFileSync} from 'node:fs';
import {mkdtemp,mkdir,rm,writeFile,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {collectLocalKisCapture} from '../lib/krx-kis-capture-store.js';
import {syntheticKisCapture} from '../lib/krx-kis-capture.js';

const sample=syntheticKisCapture(),spec={symbol:sample.symbol,day:sample.day,fromLabel:sample.fromLabel};
const alternate='888888';
const grant={version:1,provider:'kis-openapi',scope:'domestic-minute-local-paper-analysis',symbols:[spec.symbol,alternate],
  authorizationRef:'invented-allowance',validFrom:spec.day,validThrough:'2024-12-06',externalModel:false,orders:false};
const credentials={version:1,provider:'kis-openapi',appKey:'invented-key',appSecret:'invented-secret',
  accessToken:'invented-token',expiresAt:'2024-12-05T00:30:00.000Z'};
const stamp=new Date('2024-12-04T00:32:00.000Z');
const response=()=>Response.json(sample.pages[0].response);
const absent=p=>assert.rejects(lstat(p),{code:'ENOENT'});
async function setup(t,allowance=grant){
  const root=await mkdtemp(join(tmpdir(),'kis-dispatch-guard-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'kis-quotes');await mkdir(dir,{mode:0o700});
  const auth=join(dir,'authorization.json'),db=join(dir,'capture-attempts.sqlite'),target=join(dir,'captures',spec.day,spec.symbol+'-0900.json');
  await writeFile(auth,JSON.stringify(allowance),{mode:0o600});await writeFile(join(dir,'credential.json'),JSON.stringify(credentials),{mode:0o600});
  return {root,auth,db,target};
}
test('withdrawal, narrowing or same-reference date extension just before dispatch reaches zero transports and consumes no attempt',async t=>{
  const direct=t.mock.method(globalThis,'fetch',()=>assert.fail('no direct provider path'));
  for(const mode of ['removed','narrowed','extended']){
    const {root,auth,db,target}=await setup(t);let n=0,calls=0;
    const now=()=>{
      if(++n===2){
        if(mode==='removed')unlinkSync(auth);
        else writeFileSync(auth,JSON.stringify(mode==='narrowed'?{...grant,symbols:[spec.symbol]}:{...grant,validThrough:'2024-12-07'}));
      }
      return stamp;
    };
    await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher:async()=>{calls++;return response();}}),/허가가 바뀌었거나 만료/);
    assert.equal(calls,0);await absent(db);await absent(target);
  }
  assert.equal(direct.mock.callCount(),0);
});
test('symbol list reordering is not a permission change; narrowing in flight cannot publish even if requested symbol remains allowed',async t=>{
  const {root,auth,target}=await setup(t);let n=0;
  const now=()=>{if(++n===2)writeFileSync(auth,JSON.stringify({...grant,symbols:[alternate,spec.symbol]}));return stamp;};
  let calls=0;
  await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher:async()=>{
    calls++;writeFileSync(auth,JSON.stringify({...grant,symbols:[spec.symbol]}));return response();
  }}),/허가가 바뀌었거나 만료/);
  assert.equal(calls,1);await absent(target);
});
test('cache summary needs current scope on publication; no transport or new attempt if scope withdrawn after cached bytes are read',async t=>{
  const {root,auth,db}=await setup(t);
  assert.equal((await collectLocalKisCapture(root,spec,{now:()=>stamp,fetcher:async()=>response()})).mode,'saved-local-capture');
  const delayed=new Date(+stamp+3000);let n=0,calls=0;
  const now=()=>{if(++n===3)unlinkSync(auth);return delayed;};
  await assert.rejects(collectLocalKisCapture(root,spec,{now,fetcher:async()=>{calls++;return response();}}),/허가가 바뀌었거나 만료/);
  assert.equal(calls,0);const sql=new DatabaseSync(db);try{assert.equal(sql.prepare('SELECT COUNT(*) n FROM quote_attempts').get().n,1);}finally{sql.close();}
});
test('delayed preparation does not let a second symbol dispatch within two seconds; rate clock is dispatch, not opening stamp',async t=>{
  const {root,db}=await setup(t),at=new Date(+stamp+3000);
  let checks=0,signal,release;const started=new Promise(r=>{signal=r;}),waiting=new Promise(r=>{release=r;});
  const launches=[];
  const first=collectLocalKisCapture(root,spec,{now:()=>++checks===1?stamp:at,fetcher:async()=>{launches.push(+at);signal();await waiting;return response();}});
  await started;
  try{
    const next={...spec,symbol:alternate};
    for(const ms of [0,1999]){
      const now=()=>new Date(+at+ms);
      await assert.rejects(collectLocalKisCapture(root,next,{now,fetcher:async()=>{launches.push(+now());return response();}}),/시도 제한/);
    }
    const now=()=>new Date(+at+2000);
    await collectLocalKisCapture(root,next,{now,fetcher:async()=>{launches.push(+now());return response();}});
    assert.deepEqual(launches,[+at,+at+2000]);
  }finally{release();await first;}
  const sql=new DatabaseSync(db);
  try{assert.deepEqual(sql.prepare('SELECT stamp FROM quote_attempts ORDER BY stamp').all().map(row=>row.stamp),launches);}
  finally{sql.close();}
});
test('a crash/transport error after KST midnight consumes the fresh calendar-day attempt; no refund',async t=>{
  const {root,db}=await setup(t),before=new Date('2024-12-04T14:59:59.000Z'),after=new Date('2024-12-04T15:00:01.000Z');
  let n=0,calls=0;
  await assert.rejects(collectLocalKisCapture(root,spec,{now:()=>++n===1?before:after,fetcher:async()=>{calls++;throw Error('invented failure');}}),/조회에 실패/);
  const sql=new DatabaseSync(db);try{assert.equal(sql.prepare('SELECT stamp FROM quote_attempts').get().stamp,+after);}finally{sql.close();}
  await assert.rejects(collectLocalKisCapture(root,{...spec,symbol:alternate},{now:()=>after,fetcher:async()=>{calls++;return response();}}),/시도 제한/);
  assert.equal(calls,1);
});
test('a withdrawal during reservation is caught before transport, while its conservative attempt remains',async t=>{
  const {root,auth,db,target}=await setup(t);
  const original=DatabaseSync.prototype.exec;
  const wrapper=t.mock.method(DatabaseSync.prototype,'exec',function(sql){
    const result=original.call(this,sql);
    if(sql==='COMMIT')unlinkSync(auth);
    return result;
  });
  let calls=0;
  try{
    await assert.rejects(collectLocalKisCapture(root,spec,{now:()=>stamp,fetcher:async()=>{calls++;return response();}}),/허가가 바뀌었거나 만료/);
    assert.equal(calls,0);await absent(target);
  }finally{wrapper.mock.restore();}
  const led=new DatabaseSync(db);
  try{assert.equal(led.prepare('SELECT COUNT(*) n FROM quote_attempts').get().n,1);}finally{led.close();}
});
