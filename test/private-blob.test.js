import test from 'node:test';
import assert from 'node:assert/strict';
import {BlobPreconditionFailedError} from '@vercel/blob';
import {privateBlob} from '../lib/private-blob.js';

const stream=text=>new Response(text).body;
const found=(text,etag='"now"')=>({stream:stream(text),blob:{etag,size:Buffer.byteLength(text)}});
const client=({get=async()=>null,put=async()=>({etag:'"saved"'})}={})=>({get,put});
const store=(fake,ms=50)=>privateBlob({client:client(fake),token:()=>'fixture',ms});

test('reads bypass the cache and enforce the record size limit',async()=>{
  const calls=[];
  const blob=store({async get(name,options){calls.push([name,options]);return found('{"a":1}');}});
  assert.deepEqual(await blob.read('record.json',{limit:10}),{value:{a:1},etag:'"now"'});
  assert.equal(calls[0][0],'record.json');
  assert.equal(calls[0][1].useCache,false);
  assert.equal(calls[0][1].access,'private');
  assert.ok(calls[0][1].abortSignal instanceof AbortSignal);
  await assert.rejects(blob.read('record.json',{limit:6}));
  // 길이 헤더가 없으면 SDK는 0으로 알려 준다. 본문 길이도 직접 확인해야 한다.
  const unsized=store({async get(){return {stream:stream('{"a":1}'),blob:{etag:'"now"',size:0}};}});
  await assert.rejects(unsized.read('record.json',{limit:6}));
  assert.equal(await store().read('missing.json',{limit:6}),null);
});

test('a stalled read or write ends with an abort instead of holding the screen for minutes',async()=>{
  let signal;
  const stall=(_name,...rest)=>{signal=rest.at(-1).abortSignal;return new Promise(()=>{});};
  await assert.rejects(store({get:stall},10).read('record.json',{limit:10}),/blob-timeout/);
  assert.equal(signal.aborted,true);
  // TimeoutError면 SDK가 계속 재시도한다. AbortError여야 바로 멈춘다.
  assert.equal(signal.reason.name,'AbortError');
  await assert.rejects(store({put:stall},10).write('record.json',{a:1},'"old"',{limit:10}),/blob-timeout/);
  assert.equal(signal.aborted,true);
});

test('writes are conditional: create refuses an existing record, update requires the read version',async()=>{
  const puts=[];
  const put=async(name,body,options)=>{puts.push({name,body,options});return {etag:'"next"'};};
  assert.equal(await store({put}).write('record.json',{a:1},null,{limit:10}),'"next"');
  assert.equal(puts[0].options.allowOverwrite,false);
  assert.equal('ifMatch' in puts[0].options,false);
  assert.equal(await store({put}).write('record.json',{a:1},'"old"',{limit:10}),'"next"');
  assert.equal(puts[1].options.ifMatch,'"old"');
  assert.equal(puts[1].options.allowOverwrite,true);
  assert.equal(await store({put,get:async()=>found('{"a":0}')}).write('record.json',{a:1},null,{limit:10}),null);
  assert.equal(puts.length,2);
});

test('an accepted write whose response was lost is not reported as another device\'s change',async()=>{
  const lost=async()=>{throw new BlobPreconditionFailedError();};
  const same=store({put:lost,get:async()=>found('{"a":1}','"mine"')});
  assert.equal(await same.write('record.json',{a:1},'"old"',{limit:10,sameIsSaved:true}),'"mine"');
  // 로그인 시도 횟수와 패스키 기록은 같은 내용이어도 충돌로 남긴다.
  assert.equal(await same.write('record.json',{a:1},'"old"',{limit:10}),null);
  const other=store({put:lost,get:async()=>found('{"a":2}','"other"')});
  assert.equal(await other.write('record.json',{a:1},'"old"',{limit:10,sameIsSaved:true}),null);
  const unread=store({put:lost,get:async()=>{throw Error('offline');}});
  assert.equal(await unread.write('record.json',{a:1},'"old"',{limit:10,sameIsSaved:true}),null);
});

test('storage failures other than a version conflict stay failures',async()=>{
  const down=store({put:async()=>{throw Error('down');}});
  await assert.rejects(down.write('record.json',{a:1},'"old"',{limit:10,sameIsSaved:true}),/down/);
  await assert.rejects(down.write('record.json',{a:1},null,{limit:10}),/down/);
});
