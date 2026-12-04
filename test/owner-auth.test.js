import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {commandOrigin,commandSyncHandler,digest} from '../lib/command-sync.js';
import {accountCookieName,getOwnerAccount,githubOwnerConfig,legacyOwnerEnabled,ownerAuthHandler} from '../lib/owner-auth.js';

const env={
  MARKET_DESK_GITHUB_CLIENT_ID:'test_oauth_client',
  MARKET_DESK_GITHUB_CLIENT_SECRET:'x'.repeat(40),
  MARKET_DESK_GITHUB_OWNER_ID:'123456789',
  MARKET_DESK_SESSION_SECRET:'42'.repeat(32),
};
const config=githubOwnerConfig(env);
const owner='md_owner_'+'o'.repeat(43);
const reader='md_reader_'+'r'.repeat(43);
const date=new Date('2026-12-04T06:55:00.000Z');
const sessionPanel='/?view=account&auth=';
const code='validMockCode';
const token='gho_mockAuthTokenForTestsOnly';

async function call(handler,{path='/api/owner-auth',method='GET',cookie,origin,authorization,body,revision}={}) {
  const output={headers:{}};
  const res={
    setHeader(key,value){output.headers[key]=value;},
    status(status){output.status=status;return this;},
    end(){return output;},
    json(data){output.data=data;return output;},
  };
  await handler({method,url:path,headers:{
    'content-type':'application/json',cookie,origin,authorization,'if-match':revision,
  },body},res);
  return output;
}

function fixture({settings=config,profile={id:Number(config.ownerId),login:'sample-owner',type:'User'},tokenResult={access_token:token,scope:''}}={}) {
  const requests=[];
  let now=date;
  const handler=ownerAuthHandler({config:()=>settings,clock:()=>now,fetcher:async(url,options)=>{
    requests.push({url,options});
    return new Response(JSON.stringify(url.endsWith('/access_token')?tokenResult:profile),{status:200});
  }});
  async function start() {
    const r=await call(handler,{path:'/api/owner-auth?action=start'});
    const cookie=r.headers['Set-Cookie']?.split(';')[0];
    const auth=r.headers.Location?.startsWith('https://')?new URL(r.headers.Location):null;
    const state=auth?.searchParams.get('state');
    return {r,cookie,auth,state};
  }
  async function callback(state,cookie) {
    return call(handler,{path:'/api/owner-auth?'+new URLSearchParams({action:'callback',state,code}),cookie});
  }
  return {handler,start,callback,requests,setNow:next=>{now=next;}};
}

test('GitHub owner configuration fails closed; code fallback can be retired separately',()=>{
  assert.equal(config.ownerId,'123456789');
  assert.equal(githubOwnerConfig({...env,MARKET_DESK_SESSION_SECRET:'too-short'}),null);
  assert.equal(githubOwnerConfig({...env,MARKET_DESK_GITHUB_OWNER_ID:'9999999999999999'}),null);
  assert.equal(legacyOwnerEnabled(env),false);
  assert.equal(legacyOwnerEnabled({}),true);
  assert.equal(legacyOwnerEnabled({MARKET_DESK_LEGACY_OWNER_CODE_ENABLED:'false'}),false);
  assert.equal(legacyOwnerEnabled({...env,MARKET_DESK_LEGACY_OWNER_CODE_ENABLED:'true'}),true);
});

test('authenticated GitHub user receives a private local session without exposing provider tokens',async()=>{
  const f=fixture();
  const {r,auth,cookie,state}=await f.start();
  assert.equal(r.status,303);
  assert.equal(r.headers['Referrer-Policy'],'no-referrer');
  assert.match(r.headers['Set-Cookie'],/Max-Age=600; Secure; HttpOnly; SameSite=Lax/);
  assert.equal(auth.origin,'https://github.com');
  assert.equal(auth.searchParams.get('redirect_uri'),commandOrigin+'/api/owner-auth?action=callback');
  assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
  assert.equal(auth.searchParams.get('scope'),'');
  assert.equal(auth.searchParams.get('allow_signup'),'false');
  assert.ok(state);
  const completed=await f.callback(state,cookie);
  assert.equal(completed.headers.Location,sessionPanel+'ok');
  const verifier=f.requests[0].options.body.get('code_verifier');
  const expectedChallenge=createHash('sha256').update(verifier).digest('base64url');
  assert.equal(auth.searchParams.get('code_challenge'),expectedChallenge);
  assert.equal(f.requests[0].options.body.get('client_secret'),config.clientSecret);
  assert.equal(f.requests[1].options.headers.Authorization,'Bearer '+token);
  assert.ok(f.requests.every(req=>req.options.redirect==='error'));
  const allCookies=completed.headers['Set-Cookie'];
  assert.ok(allCookies[0].includes('Max-Age=0'));
  assert.match(allCookies[1],/Max-Age=43200; Secure; HttpOnly; SameSite=Lax/);
  const ownerCookie=allCookies[1].split(';')[0];
  assert.ok(ownerCookie.startsWith(accountCookieName+'='));
  assert.ok(!JSON.stringify(completed).includes(token));
  assert.ok(!JSON.stringify(completed).includes(config.clientSecret));
  const authenticated=await call(f.handler,{cookie:ownerCookie});
  assert.deepEqual(authenticated.data.account,{login:'sample-owner',expiresAt:'2026-12-04T18:55:00.000Z'});
  assert.equal(authenticated.headers['Cache-Control'],'private, no-store');
  const signedOut=await call(f.handler,{method:'DELETE',origin:commandOrigin,cookie:ownerCookie});
  assert.ok(signedOut.headers['Set-Cookie'].every(entry=>entry.includes('Max-Age=0')));
  assert.equal((await call(f.handler,{method:'DELETE',origin:'https://foreign.test'})).status,403);
  f.setNow(new Date('2026-12-04T18:55:00.000Z'));
  assert.equal((await call(f.handler,{cookie:ownerCookie})).data.account,null);
});

test('abandoned, expired or mismatched application transactions cannot redeem a GitHub code',async()=>{
  const f=fixture();
  const {cookie,state}=await f.start();
  for(const item of [
    f.callback(state,undefined),f.callback('invalidMockState',cookie),
    call(f.handler,{path:'/api/owner-auth?action=callback&state='+state+'&state='+state+'&code='+code,cookie}),
  ]) assert.equal((await item).headers.Location,sessionPanel+'expired');
  f.setNow(new Date('2026-12-04T07:05:01.000Z'));
  assert.equal((await f.callback(state,cookie)).headers.Location,sessionPanel+'expired');
  assert.equal(f.requests.length,0);
});

test('the provider account ID, not a matching name, determines access; extra OAuth scopes are refused',async()=>{
  for(const opts of [
    {profile:{id:4,login:'sample-owner',type:'User'},out:'forbidden'},
    {tokenResult:{access_token:token,scope:'repo'},out:'failed'},
  ]){
    const f=fixture(opts);
    const {cookie,state}=await f.start();
    const result=await f.callback(state,cookie);
    assert.equal(result.headers.Location,sessionPanel+opts.out);
    assert.match(result.headers['Set-Cookie'],/Max-Age=0/);
    assert.equal(f.requests.length,opts.out==='forbidden'?2:1);
  }
});

test('OAuth is the sole writer after cutover; existing reader codes and sessions remain read-only',async()=>{
  const f=fixture();
  const draft={version:1,mode:'normal',untilDate:null,note:'fixture'};
  let item=null,allowLegacyOwner=true;
  const handler=commandSyncHandler({clock:()=>date,config:()=>({
    storage:true,allowLegacyOwner,ownerAuth:config,owner:digest(owner),reader:digest(reader),
  }),store:{
    async read(){return item;},
    async write(entry){item={...entry,revision:'changed'};return item;},
  }});
  const old=await call(handler,{method:'POST',origin:commandOrigin,body:{token:owner}});
  assert.equal(old.status,200);
  const oldCookie=old.headers['Set-Cookie'].split(';')[0];
  allowLegacyOwner=false;
  assert.equal((await call(handler,{method:'POST',origin:commandOrigin,body:{token:owner}})).status,401);
  assert.equal((await call(handler,{cookie:oldCookie})).status,401);
  assert.equal((await call(handler,{authorization:'Bearer '+owner})).status,401);
  const readerLogin=await call(handler,{method:'POST',origin:commandOrigin,body:{token:reader}});
  const readerCookie=readerLogin.headers['Set-Cookie'].split(';')[0];
  assert.equal((await call(handler,{cookie:readerCookie})).data.role,'reader');
  assert.equal((await call(handler,{method:'PUT',origin:commandOrigin,cookie:readerCookie,body:draft,revision:'empty'})).status,403);
  assert.equal((await call(handler,{authorization:'Bearer '+reader})).data.role,'reader');
  const transaction=await f.start();
  const oauth=await f.callback(transaction.state,transaction.cookie);
  const ownerCookie=oauth.headers['Set-Cookie'][1].split(';')[0];
  assert.equal(getOwnerAccount(ownerCookie,config,date).login,'sample-owner');
  assert.equal((await call(handler,{method:'PUT',origin:commandOrigin,cookie:ownerCookie,body:draft,revision:'empty'})).status,200);
  assert.equal((await call(handler,{cookie:ownerCookie})).data.role,'owner');
  assert.equal((await call(handler,{cookie:readerCookie})).data.command.note,'fixture');
  assert.equal(await getOwnerAccount(ownerCookie,{...config,ownerId:'234'},date),null);
  assert.ok((await call(handler,{method:'DELETE',origin:commandOrigin,cookie:ownerCookie})).headers['Set-Cookie'].some(c=>c.startsWith(accountCookieName+'=')&&c.includes('Max-Age=0')));
});
