import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {encodeCBOR} from '@levischuck/tiny-cbor';
import {commandOrigin,commandSyncHandler,digest,legacyCommandOwner} from '../lib/command-sync.js';
import {ownerPasskeyHandler} from '../lib/owner-passkey.js';
import {getPasskeyOwner,ownerHandle,passkeySession} from '../lib/owner-passkey-session.js';

const secret='42'.repeat(32),owner='md_owner_'+'a'.repeat(43),reader='md_reader_'+'b'.repeat(43);
const credentials={owner:digest(owner),reader:digest(reader)};
const note={version:1,mode:'normal',untilDate:null,note:'test'};
const cookie=header=>[].concat(header).map(value=>value.split(';')[0]).join('; ');
async function request(handler,{method='GET',origin=commandOrigin,body,cookie,authorization,revision}={}){
  const result={headers:{}};
  const res={setHeader(name,value){result.headers[name]=value;},status(code){result.status=code;return this;},json(data){result.data=data;return result;}};
  await handler({method,headers:{origin,cookie,authorization,'content-type':'application/json','if-match':revision},body},res);
  return result;
}
function fixture(useMock=true){
  const fixed=new Date('2026-12-04T06:55:00.000Z');
  let now=fixed,items=null,next=0,index=0,command=null;
  const store={async read(){return items;},async save(value,revision){
    if((items?.revision??'empty')!==revision)return false;
    items={...value,revision:'revision-'+(++next)};
    return true;
  }};
  const logged=[];
  const adapter={
    async generateRegistrationOptions(options){logged.push(options);return {challenge:'R-'+(++index)};},
    async generateAuthenticationOptions(options){logged.push(options);return {challenge:'A-'+(++index)};},
    async verifyRegistrationResponse(options){
      logged.push(options);
      return {verified:options.response.id==='mock-passkey',registrationInfo:{credential:{id:'mock-passkey',publicKey:Buffer.from('key'),counter:5,transports:['internal']}}};
    },
    async verifyAuthenticationResponse(options){
      logged.push(options);
      return {verified:options.response.proof==='mock-verified',authenticationInfo:{newCounter:options.credential.counter+1}};
    },
  };
  const handler=ownerPasskeyHandler({store,config:()=>secret,clock:()=>now,adapter:useMock?adapter:undefined,legacyOwner:(header,current)=>legacyCommandOwner(header,credentials,current)});
  const commands=commandSyncHandler({
    store:{async read(){return command;},async write(record){command={...record,revision:'command-1'};return command;}},
    config:()=>({...credentials,passkeySecret:secret,storage:true}),clock:()=>now,
    legacyOwnerActive:async()=>!!items?.activatedAt,
  });
  async function oldSignIn(token){
    const result=await request(commands,{method:'POST',body:{token}});
    assert.equal(result.status,200);
    return cookie(result.headers['Set-Cookie']);
  }
  async function options(action,session){
    const result=await request(handler,{method:'POST',body:{action:action+'-options'},cookie:session});
    if(result.status===200) return [result,[session,cookie(result.headers['Set-Cookie'])].filter(Boolean).join('; ')];
    return [result];
  }
  return {fixed,store,handler,commands,logged,oldSignIn,options,move:ms=>{now=new Date(now.getTime()+ms);}};
}

test('registration requires an old owner session and does not disable the management code',async()=>{
  const f=fixture();
  const readSession=await f.oldSignIn(reader);
  for(const session of [undefined,readSession]){
    const deny=await request(f.handler,{method:'POST',cookie:session,body:{action:'register-options'}});
    assert.equal(deny.status,403);
  }
  const oldOwner=await f.oldSignIn(owner);
  const [can,tx]=await f.options('register',oldOwner);
  assert.equal(can.status,200);
  assert.equal(f.logged[0].authenticatorSelection.userVerification,'required');
  assert.equal(f.logged[0].userName,'Waldo');
  assert.equal(f.logged[0].userDisplayName,'Waldo');
  assert.deepEqual(f.logged[0].userID,ownerHandle);
  const registered=await request(f.handler,{method:'POST',cookie:tx,body:{action:'register-verify',response:{id:'mock-passkey'}}});
  assert.deepEqual(registered.data,{registered:true,active:false});
  assert.equal((await f.store.read()).activatedAt,null);
  assert.equal((await request(f.commands,{cookie:oldOwner})).data.role,'owner');
  assert.equal((await request(f.commands,{authorization:'Bearer '+owner})).data.role,'owner');
  assert.equal((await request(f.handler,{cookie:readSession})).data.canRegister,false);
  assert.equal(f.logged[1].expectedOrigin,commandOrigin);
  assert.equal(f.logged[1].expectedRPID,new URL(commandOrigin).hostname);
  assert.equal(f.logged[1].requireUserVerification,true);
});

test('failed verification never retires old management access; successful sign-in does, while preserving readers',async()=>{
  const f=fixture();
  const managementCookie=await f.oldSignIn(owner),readCookie=await f.oldSignIn(reader);
  const [,register]=await f.options('register',managementCookie);
  await request(f.handler,{method:'POST',cookie:register,body:{action:'register-verify',response:{id:'mock-passkey'}}});
  const [,bad]=await f.options('login');
  assert.equal((await request(f.handler,{method:'POST',cookie:bad,body:{action:'login-verify',response:{id:'mock-passkey'}}})).status,401);
  assert.equal((await request(f.commands,{cookie:managementCookie})).status,200);
  const [,valid]=await f.options('login');
  const acceptedBody={action:'login-verify',response:{id:'mock-passkey',proof:'mock-verified'}};
  const signedIn=await request(f.handler,{method:'POST',cookie:valid,body:acceptedBody});
  assert.deepEqual(signedIn.data,{loggedIn:true,activated:true});
  const account=signedIn.headers['Set-Cookie'].find(value=>value.startsWith(passkeySession+'='));
  assert.match(account,/Secure; HttpOnly; SameSite=Strict/);
  assert.equal(getPasskeyOwner(cookie(account),secret,f.fixed).name,'Waldo');
  assert.equal((await request(f.commands,{cookie:managementCookie})).status,401);
  assert.equal((await request(f.commands,{authorization:'Bearer '+owner})).status,401);
  assert.equal((await request(f.commands,{method:'POST',body:{token:owner}})).status,401);
  assert.equal((await request(f.commands,{cookie:readCookie})).data.role,'reader');
  assert.equal((await request(f.commands,{method:'PUT',cookie:readCookie,body:note,revision:'empty'})).status,403);
  assert.equal((await request(f.commands,{method:'PUT',cookie:cookie(account),body:note,revision:'empty'})).status,200);
  assert.equal((await request(f.handler,{method:'POST',cookie:valid,body:acceptedBody})).status,409);
  assert.equal((await request(f.handler,{cookie:cookie(account)})).data.count,1);
  assert.match((await request(f.handler,{method:'DELETE'})).headers['Set-Cookie'][0],/Max-Age=0/);
});

test('cross-origin mutations and expired or wrong-kind challenges are refused',async()=>{
  const f=fixture();
  const oldOwner=await f.oldSignIn(owner);
  assert.equal((await request(f.handler,{method:'POST',origin:'https://outside.test',cookie:oldOwner,body:{action:'register-options'}})).status,403);
  const [,tx]=await f.options('register',oldOwner);
  f.move(5*60*1000);
  assert.equal((await request(f.handler,{method:'POST',cookie:tx,body:{action:'register-verify',response:{id:'mock-passkey'}}})).data.error,'expired');
  assert.equal(await f.store.read(),null);
});

test('production WebAuthn verifier accepts a real signed credential and retires access only after proof',async()=>{
  const f=fixture(false);
  const session=await f.oldSignIn(owner);
  const [registration,registrationCookie]=await f.options('register',session);
  assert.equal(registration.status,200);
  const host=new URL(commandOrigin).hostname;
  const hash=value=>createHash('sha256').update(value).digest();
  const base64=value=>Buffer.from(value).toString('base64url');
  const id=randomBytes(32);
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const jwk=publicKey.export({format:'jwk'});
  const coseKey=encodeCBOR(new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(jwk.x,'base64url')],[-3,Buffer.from(jwk.y,'base64url')]]));
  const content=(type,challenge)=>Buffer.from(JSON.stringify({type,challenge,origin:commandOrigin,crossOrigin:false}));
  const prefix=(flags,counter)=>{const n=Buffer.alloc(4);n.writeUInt32BE(counter);return Buffer.concat([hash(host),Buffer.from([flags]),n]);};
  const idLength=Buffer.alloc(2);idLength.writeUInt16BE(id.length);
  const authData=Buffer.concat([prefix(0x45,0),Buffer.alloc(16),idLength,id,coseKey]);
  const data={
    id:base64(id),rawId:base64(id),type:'public-key',clientExtensionResults:{},
    response:{clientDataJSON:base64(content('webauthn.create',registration.data.challenge)),transports:['internal'],
      attestationObject:base64(encodeCBOR(new Map([['fmt','none'],['attStmt',new Map()],['authData',authData]])))},
  };
  const recorded=await request(f.handler,{method:'POST',cookie:registrationCookie,body:{action:'register-verify',response:data}});
  assert.deepEqual(recorded.data,{registered:true,active:false});
  assert.equal((await request(f.commands,{cookie:session})).status,200);

  const [login,loginCookie]=await f.options('login');
  const client=content('webauthn.get',login.data.challenge);
  const signedData=prefix(0x05,1);
  const invalidProof={...data,response:{clientDataJSON:base64(client),authenticatorData:base64(signedData),
    userHandle:base64(ownerHandle),signature:base64(Buffer.from('not a valid signature'))}};
  assert.equal((await request(f.handler,{method:'POST',cookie:loginCookie,body:{action:'login-verify',response:invalidProof}})).status,401);
  assert.equal((await request(f.commands,{cookie:session})).status,200);
  const validProof={...invalidProof,response:{...invalidProof.response,
    signature:base64(sign('sha256',Buffer.concat([signedData,hash(client)]),privateKey))}};
  const complete=await request(f.handler,{method:'POST',cookie:loginCookie,body:{action:'login-verify',response:validProof}});
  assert.deepEqual(complete.data,{loggedIn:true,activated:true});
  assert.equal((await request(f.commands,{cookie:session})).status,401);
  assert.equal((await request(f.commands,{cookie:cookie(complete.headers['Set-Cookie'])})).data.role,'owner');
});
