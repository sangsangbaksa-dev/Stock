import test from 'node:test';
import assert from 'node:assert/strict';
import {officeDeviceHandler} from '../lib/office-device-settings.js';
import {ownerHandle,passkeySession,sealPasskeySession} from '../lib/owner-passkey-session.js';
import {officeDeviceOrigin} from '../public/office-device-schema.js';

export const fixtureDate=new Date('2026-12-09T00:00:00Z');
const secret='12'.repeat(32);
export const fixtureOwner=passkeySession+'='+sealPasskeySession('owner',{sub:ownerHandle.toString('base64url')},secret,fixtureDate,300);
export function fixtureHandler(){
  let record=null,next=0;
  const ops={reads:0,writes:0};
  const store={
    async read(){ops.reads++;return record&&structuredClone(record);},
    async write(value,prev){ops.writes++;if((record?.etag??null)!==prev)return null;const etag='v'+(++next);record={value,etag};return etag;}
  };
  const handler=officeDeviceHandler({store,config:()=>secret,clock:()=>fixtureDate});
  return {ops,record:()=>record,async call(method='GET',body,headers={}){
    const d={headers:{}};
    const res={status(i){d.status=i;return this;},json(x){d.body=x;return this;},setHeader(k,x){d.headers[k]=x;}};
    await handler({method,body,headers:{origin:officeDeviceOrigin,cookie:fixtureOwner,'content-type':'application/json','sec-fetch-site':'same-origin',...headers}},res);
    return d;
  }};
}
test('device saves are passkey-only, same-origin and narrowly typed',async()=>{
  const f=fixtureHandler(),read=await f.call();
  const original=read.body;
  assert.equal(read.headers['Cache-Control'],'private, no-store');
  assert.deepEqual(original.settings,{role:'auto',motion:'system'});
  assert.equal((await f.call('GET',null,{cookie:''})).status,401);
  assert.equal((await f.call('GET',null,{origin:'https://unrelated.test'})).status,403);
  const revision=original.revision,settings={role:'risk',motion:'off'};
  assert.equal((await f.call('POST',{revision,settings},{'content-type':'text/plain'})).status,415);
  assert.equal((await f.call('POST',{revision,settings},{origin:undefined})).status,403);
  assert.equal((await f.call('POST',{revision,settings},{'content-length':'1025'})).status,413);
  assert.equal((await f.call('POST',{revision,settings:{...settings,prompt:'buy'}})).status,400);
  assert.equal((await f.call('POST',{revision,settings:{...settings,role:'admin'}})).status,400);
  assert.equal(f.ops.writes,0);
  const saved=await f.call('POST',{revision,settings});
  assert.equal(saved.status,200);
  assert.deepEqual(saved.body.settings,settings);
  assert.notEqual(saved.body.revision,revision);
  assert.equal(Object.keys(f.record().value.settings).length,2);
  assert.deepEqual((await f.call()).body,saved.body);
});
test('concurrent devices cannot silently replace an updated revision',async()=>{
  const f=fixtureHandler(),{revision}=(await f.call()).body;
  const send=role=>f.call('POST',{revision,settings:{role,motion:'off'}});
  const results=await Promise.all([send('risk'),send('judge')]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const winner=results.find(x=>x.status===200).body;
  assert.deepEqual((await f.call()).body,winner);
  assert.deepEqual((await f.call('POST',{revision:winner.revision,settings:winner.settings})).body,winner);
  assert.equal(f.ops.writes,2);
});
test('malformed JSON is the caller\'s 400, not a storage outage',async()=>{
  // Vercel의 req.body는 읽는 순간 JSON을 해석하고, 형식이 틀리면 던진다.
  const handler=officeDeviceHandler({store:{read(){throw Error('must not read');}},config:()=>secret,clock:()=>fixtureDate});
  const out={};
  const res={status(i){out.status=i;return this;},json(x){out.body=x;return this;},setHeader(){}};
  await handler({method:'POST',get body(){throw Error('Invalid JSON');},headers:{origin:officeDeviceOrigin,cookie:fixtureOwner,
    'content-type':'application/json'}},res);
  assert.deepEqual(out,{status:400,body:{error:'invalid'}});
});
