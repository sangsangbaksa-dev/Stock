import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {commandOrigin,commandSyncHandler} from '../lib/command-sync.js';

const hash=s=>createHash('sha256').update(s).digest('hex');
const owner='md_owner_'+'a'.repeat(43);
const reader='md_reader_'+'b'.repeat(43);
const setup={owner:hash(owner),reader:hash(reader),storage:true};
const sample={version:1,mode:'urgent-only',untilDate:'2026-12-10',note:'긴급으로만 운영'};
function fixture({config=()=>setup,iso='2026-12-04T05:55:00Z',crossOn}={}){
  let item, reads=0, writes=0, latest=new Date(iso);
  const cross=when=>{if(crossOn===when) latest=new Date('2026-12-10T15:00:00.000Z');};
  const store={
    async read(){reads++;cross('read');return item},
    async write(fields,revision){
      if((item?.revision??'empty')!==revision) return null;
      item={...fields,revision:'"test-'+(++writes)+'"'};
      cross('write');
      return item;
    },
  };
  const handler=commandSyncHandler({store,config,clock:()=>latest,
    legacyOwnerActive:async()=>{cross('authorize');return false;}});
  async function call(method,headers={},body){
    const output={headers:{}};
    const res={setHeader(name,value){output.headers[name]=value},status(code){output.code=code;return this},
      json(body){output.body=body;return output}};
    await handler({method,headers:{'content-type':'application/json',...headers},body},res);
    return output;
  }
  const signIn=async token=>{
    const result=await call('POST',{origin:commandOrigin},{token});
    assert.equal(result.code,200);
    assert.match(result.headers['Set-Cookie'],/Secure; HttpOnly; SameSite=Strict/);
    assert.ok(!result.headers['Set-Cookie'].includes(token));
    return result.headers['Set-Cookie'].split(';')[0];
  };
  return {call,signIn,reads:()=>reads,writes:()=>writes,time:value=>{latest=new Date(value);}};
}

test('unconfigured and unauthenticated access never touches private storage or leaks commands',async()=>{
  const disabled=fixture({config:()=>({...setup,storage:false})});
  assert.equal((await disabled.call('GET')).code,503);
  const f=fixture();
  assert.equal((await f.call('GET')).code,401);
  assert.equal((await f.call('PUT',{origin:commandOrigin,'if-match':'empty'},sample)).code,401);
  assert.equal((await f.call('POST',{origin:'https://other.test'},{token:owner})).code,403);
  assert.equal((await f.call('POST',{origin:commandOrigin},{token:'md_owner_incorrect'})).code,401);
  assert.equal(f.reads(),0);
  assert.equal(f.writes(),0);
});

test('an owner saves once, independent reader sees the latest update and cannot modify it',async()=>{
  const f=fixture();
  const cookie=await f.signIn(owner), otherCookie=await f.signIn(reader);
  assert.equal((await f.call('GET',{cookie})).body.revision,'empty');
  assert.equal((await f.call('PUT',{cookie,'if-match':'empty'},sample)).code,403);
  const result=await f.call('PUT',{cookie,origin:commandOrigin,'if-match':'empty'},sample);
  assert.equal(result.code,200);
  assert.equal(result.headers['Cache-Control'],'private, no-store');
  const seen=await f.call('GET',{cookie:otherCookie});
  assert.equal(seen.body.role,'reader');
  assert.equal(seen.body.effectiveMode,'urgent-only');
  assert.deepEqual(seen.body.command,sample);
  assert.equal((await f.call('PUT',{cookie:otherCookie,origin:commandOrigin,'if-match':seen.body.revision},sample)).code,403);
  const second=await f.call('PUT',{cookie,origin:commandOrigin,'if-match':seen.body.revision},{...sample,mode:'observe-only'});
  assert.equal(second.body.effectiveMode,'observe-only');
  const agent=await f.call('GET',{authorization:'Bearer '+reader});
  assert.equal(agent.body.effectiveMode,'observe-only');
});

test('concurrent stale writes cannot overwrite and KST expiry is inclusive',async()=>{
  const f=fixture();
  const authorization='Bearer '+owner;
  let result=await f.call('PUT',{authorization,'if-match':'empty'},sample);
  assert.equal(result.code,200);
  assert.equal((await f.call('PUT',{authorization,'if-match':'empty'},sample)).code,409);
  assert.equal((await f.call('PUT',{authorization},sample)).code,428);
  assert.equal((await f.call('PUT',{authorization,'if-match':result.body.revision},{...sample,key:'forbidden'})).code,400);
  f.time('2026-12-10T14:59:59Z');
  assert.equal((await f.call('GET',{authorization})).body.effectiveMode,'urgent-only');
  f.time('2026-12-10T15:00:00Z');
  result=await f.call('GET',{authorization});
  assert.equal(result.body.effectiveMode,'normal');
  assert.equal(result.body.expired,true);
  assert.deepEqual((await f.call('GET',{authorization:'Bearer '+reader})).body.command,
    {version:1,mode:'normal',untilDate:null,note:''});
});

test('cookie changes and expiry do not grant access and lock discards the cookie',async()=>{
  const f=fixture();
  const cookie=await f.signIn(reader);
  assert.equal((await f.call('GET',{cookie:cookie.replace('reader','owner')})).code,401);
  const lock=await f.call('DELETE',{origin:commandOrigin,cookie});
  assert.match(lock.headers['Set-Cookie'],/Max-Age=0/);
  f.time('2026-12-04T18:00:00Z');
  assert.equal((await f.call('GET',{cookie})).code,401);
});

test('a store read crossing KST midnight returns the already-expired command without its reader memo',async()=>{
  const f=fixture({crossOn:'read'});
  const saved=await f.call('PUT',{authorization:'Bearer '+owner,'if-match':'empty'},sample);
  assert.equal(saved.body.effectiveMode,'urgent-only');
  f.time('2026-12-10T14:59:59.999Z');
  const response=await f.call('GET',{authorization:'Bearer '+reader});
  assert.equal(response.code,200);
  assert.equal(response.body.expired,true);
  assert.equal(response.body.effectiveMode,'normal');
  assert.equal(response.body.revision,saved.body.revision);
  assert.deepEqual(response.body.command,{version:1,mode:'normal',untilDate:null,note:''});
});

test('a valid write returning after KST midnight is not reported as an active command',async()=>{
  const f=fixture({crossOn:'write',iso:'2026-12-10T14:59:59.999Z'});
  const response=await f.call('PUT',{authorization:'Bearer '+owner,'if-match':'empty'},sample);
  assert.equal(response.code,200);
  assert.equal(response.body.updatedAt,'2026-12-10T14:59:59.999Z');
  assert.equal(response.body.expired,true);
  assert.equal(response.body.effectiveMode,'normal');
  assert.deepEqual(response.body.command,sample); // editable by the owner, not active
  assert.equal(f.writes(),1);
});

test('a command that expires while owner authorization is checked is not saved',async()=>{
  const f=fixture({crossOn:'authorize',iso:'2026-12-10T14:59:59.999Z'});
  const response=await f.call('PUT',{authorization:'Bearer '+owner,'if-match':'empty'},sample);
  assert.equal(response.code,400);
  assert.equal(f.writes(),0);
});
