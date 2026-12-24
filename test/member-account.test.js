import test from 'node:test';
import assert from 'node:assert/strict';
import {memberAccountHandler} from '../lib/member-account.js';
import {getPasskeyOwner} from '../lib/owner-passkey-session.js';
const origin='https://stock-market-desk-phi.vercel.app';
const secret='11'.repeat(32), synthetic='Test fixture password 91';
const browserHeaders={'origin':origin,'content-type':'application/json','x-vercel-forwarded-for':'192.0.2.11'};
function memory(){
  const rows=new Map();let next=0;
  return {rows,async read(path){return rows.has(path)?structuredClone(rows.get(path)):null;},
    async write(path,value,expected){
      if((rows.get(path)?.revision??null)!==expected)return null;
      const revision='rev-'+(++next);rows.set(path,{value:structuredClone(value),revision});return {revision};
    }};
}
function server(store,{now=()=>new Date('2026-12-05T08:00:00.000Z'),configured=true,signing=secret,allowSignup=true}={}){
  const handle=memberAccountHandler({store,config:()=>configured?signing:null,clock:now,allowSignup});
  return async(method,body,cookie,extra={})=>{
    const out={headers:{}};
    const res={status(v){out.status=v;return res;},json(v){out.body=v;return out;},setHeader(k,v){out.headers[k.toLowerCase()]=v;}};
    await handle({method,body,headers:{...browserHeaders,...extra,...(cookie?{cookie}:{})}},res);
    return out;
  };
}
const token=result=>result.headers['set-cookie']?.split(';')[0];
test('production closes public signup before touching storage and existing accounts keep their notes',async()=>{
  const store=memory(),fixture=server(store);
  const old=await fixture('POST',{action:'signup',id:'saved-guide',password:synthetic});
  assert.equal(old.status,201);
  const saved=await fixture('POST',{action:'guide-save',accountId:'saved-guide',text:'기존 지침',revision:old.body.revision},token(old));
  assert.equal(saved.status,200);
  const locked=server(store,{allowSignup:false});
  const size=store.rows.size;
  const reject=await locked('POST',{action:'signup',id:'new-guide',password:synthetic});
  assert.equal(reject.status,403);
  assert.deepEqual(reject.body,{error:'signup-closed'});
  assert.equal(token(reject),undefined);
  assert.equal(store.rows.size,size);
  assert.equal((await locked('GET',null,token(old))).body.text,'기존 지침');
  const login=await locked('POST',{action:'login',id:'saved-guide',password:synthetic});
  assert.equal(login.status,200);
  assert.equal(login.body.text,'기존 지침');
  assert.equal(getPasskeyOwner(token(login),secret),null);
});
test('two devices log into the same password account and synchronize one versioned private guide',async()=>{
  const store=memory();
  const a=server(store),b=server(store);
  const signup=await a('POST',{action:'signup',id:' Demo-Research ',password:synthetic});
  assert.equal(signup.status,201);
  assert.equal(signup.body.id,'demo-research');
  assert.match(signup.headers['set-cookie'],/Secure; HttpOnly; SameSite=Strict/);
  assert.doesNotMatch(JSON.stringify(signup.body),/salt|password|hash/);
  assert.equal(getPasskeyOwner(token(signup),secret),null);
  const records=[...store.rows.values()];
  assert.ok(records.some(x=>/^[a-f0-9]{128}$/.test(x.value.hash??'')));
  assert.doesNotMatch(JSON.stringify(records),/Test fixture password/);

  const second=await b('POST',{action:'login',id:'DEMO-RESEARCH',password:synthetic},null,{'x-vercel-forwarded-for':'192.0.2.12'});
  assert.equal(second.status,200);
  const note='긴급만 관찰\n실주문 하지 않음';
  const changed=await b('POST',{action:'guide-save',accountId:'demo-research',text:note,revision:second.body.revision},token(second));
  assert.equal(changed.status,200);
  const onFirst=await a('GET',null,token(signup));
  assert.equal(onFirst.body.text,note);
  assert.equal(onFirst.body.revision,changed.body.revision);
  const conflict=await a('POST',{action:'guide-save',accountId:'demo-research',text:'이전 초안',revision:signup.body.revision},token(signup));
  assert.equal(conflict.status,409);
  assert.equal((await a('GET',null,token(signup))).body.text,note);

  const unrelated=await a('POST',{action:'signup',id:'normal-person',password:synthetic});
  assert.equal(unrelated.status,201);
  assert.equal((await b('GET',null,token(unrelated))).body.text,'');
  assert.equal((await b('GET')).body.status,'signed-out');
  assert.equal((await a('POST',{action:'logout'},token(signup))).body.status,'signed-out');
});
test('no consent origin or invalid session can write; existing operator name stays reserved',async()=>{
  const store=memory(),a=server(store);
  assert.equal((await a('POST',{action:'signup',id:'waldo',password:synthetic})).status,400);
  assert.equal((await a('POST',{action:'signup',id:'another',password:synthetic},null,{origin:'https://unrelated.test'})).status,403);
  assert.equal((await a('POST',{action:'guide-save',accountId:'another',text:'private',revision:'fake'},'__Host-md-member=forged')).status,401);
  assert.equal((await a('GET',null,'__Host-md-member=forged')).body.status,'signed-out');
  assert.deepEqual([...store.rows.keys()],[]);
  const unset=await server(store,{configured:false})('GET');
  assert.equal(unset.status,503);
  assert.deepEqual(unset.body,{error:'not-configured'});
});
test('password attempts throttle across instances, and a partial signup cannot overwrite an existing record',async()=>{
  const store=memory(),a=server(store),b=server(store);
  const pair=await Promise.all([a,b].map(fn=>fn('POST',{action:'signup',id:'race-fixture',password:synthetic})));
  assert.deepEqual(pair.map(x=>x.status).sort(),[201,409]);
  for(let i=0;i<6;i++){
    const wrong=await (i%2?a:b)('POST',{action:'login',id:'race-fixture',password:'Clearly incorrect pass'});
    assert.equal(wrong.status,401);
  }
  assert.equal((await b('POST',{action:'login',id:'race-fixture',password:synthetic})).status,429);
  assert.equal((await b('POST',{action:'login',id:'race-fixture',password:synthetic},null,{'x-vercel-forwarded-for':'2001:db8::12'})).status,200);
});

test('signing-key rotation expires prior sessions without stranding the password account',async()=>{
  const store=memory(),a=server(store),b=server(store,{signing:'22'.repeat(32)});
  const old=await a('POST',{action:'signup',id:'rotation-fixture',password:synthetic});
  assert.equal(old.status,201);
  assert.equal((await b('GET',null,token(old))).body.status,'signed-out');
  assert.equal((await b('POST',{action:'login',id:'rotation-fixture',password:synthetic})).status,200);
});

test('a different tab logging in cannot submit a previous account draft even if storage editions match',async()=>{
  const mem=memory(),a=server(mem),b=server(mem);
  const first=await a('POST',{action:'signup',id:'scope-first',password:synthetic});
  const second=await b('POST',{action:'signup',id:'scope-second',password:synthetic});
  // Same opaque revisions may exist across storage objects/providers.
  const target=[...mem.rows.values()].find(r=>r.value.id==='scope-second');
  target.revision=first.body.revision;
  const rejected=await a('POST',{action:'guide-save',accountId:'scope-first',text:'first private guide',
    revision:first.body.revision},token(second));
  assert.equal(rejected.status,409);
  assert.equal(rejected.body.error,'account-changed');
  assert.equal((await b('GET',null,token(second))).body.text,'');
  assert.equal((await a('GET',null,token(first))).body.text,'');
});

test('concurrent device saves pick one writer and retrying the same accepted text is idempotent',async()=>{
  const store=memory(),a=server(store),b=server(store);
  const created=await a('POST',{action:'signup',id:'concurrent-guide',password:synthetic});
  const signed=await b('POST',{action:'login',id:'concurrent-guide',password:synthetic});
  const make=text=>({action:'guide-save',accountId:'concurrent-guide',text,revision:created.body.revision});
  const attempts=await Promise.all([a('POST',make('first device'),token(created)),b('POST',make('second device'),token(signed))]);
  assert.deepEqual(attempts.map(x=>x.status).sort((x,y)=>x-y),[200,409]);
  const saved=attempts.find(attempt=>attempt.status===200);
  const retried=await a('POST',make(saved.body.text),token(created));
  assert.equal(retried.status,200);
  assert.equal(retried.body.revision,saved.body.revision);
  assert.equal((await b('GET',null,token(signed))).body.text,saved.body.text);
});
test('malformed JSON is the caller\'s 400, not a storage outage',async()=>{
  const handler=memberAccountHandler({store:memory(),config:()=>secret});
  const out={};
  const res={status(v){out.status=v;return res;},json(v){out.body=v;return out;},setHeader(){}};
  await handler({method:'POST',get body(){throw Error('Invalid JSON');},headers:browserHeaders},res);
  assert.deepEqual(out,{status:400,body:{error:'invalid'}});
});
