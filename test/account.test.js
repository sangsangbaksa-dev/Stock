import test from 'node:test';
import assert from 'node:assert/strict';
import {startAccountPage} from '../public/account.js';
import {passkeyError,requestOwner} from '../public/owner-passkey-client.js';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
class Node extends EventTarget {
  dataset={};
  textContent='';
  click(){this.dispatchEvent(new Event('click'));}
}
function page({state,reply,credentials,supported=true}={}){
  const nodes=new Map(['register','login','logout','status','details','name','expiry','keys'].map(id=>['account-'+id,new Node()]));
  const panel={hidden:false},doc=new EventTarget(),calls=[],moved=[];
  let heartbeat;
  doc.getElementById=id=>nodes.get(id);
  doc.querySelector=()=>panel;
  doc.visibilityState='visible';
  class Key {
    static parseRequestOptionsFromJSON(value){return value;}
    static parseCreationOptionsFromJSON(value){return value;}
    toJSON(){return {id:'fixture'};}
  }
  const win={
    ...(supported?{PublicKeyCredential:Key}:{}),
    navigator:{credentials:{get:async()=>new Key(),create:async()=>new Key(),...credentials}},
    location:{replace:url=>moved.push(url)},confirm:()=>true,setInterval(fn){heartbeat=fn;},
    async fetch(url,{method,body}){
      const payload=body?JSON.parse(body):null;
      calls.push([method,payload?.action]);
      return reply?.(method,payload)??Response.json(method==='GET'?state:{ok:true});
    },
  };
  startAccountPage(doc,win);
  return {get:id=>nodes.get('account-'+id),calls,moved,doc,tick:()=>heartbeat()};
}

test('an unconfigured deployment names the next step and is not painted as a failure',async()=>{
  const f=page({state:{enabled:false}});
  await turn();
  assert.match(f.get('status').textContent,/Vercel.*MARKET_DESK_SESSION_SECRET.*다시 배포/);
  assert.equal(f.get('status').dataset.error,'false');
  for(const id of ['register','login','logout','details'])assert.equal(f.get(id).hidden,true);
});

test('five registered passkeys do not promise another registration',async()=>{
  const account={name:'Waldo',expiresAt:'2026-12-24T12:00:00.000Z'};
  const full=page({state:{enabled:true,active:true,pending:false,canRegister:false,account,count:5}});
  await turn();
  assert.equal(full.get('register').hidden,true);
  assert.doesNotMatch(full.get('status').textContent,/추가할 수 있습니다/);
  assert.match(full.get('status').textContent,/5개/);
  const room=page({state:{enabled:true,active:true,pending:false,canRegister:true,account,count:1}});
  await turn();
  assert.equal(room.get('register').hidden,false);
  assert.match(room.get('status').textContent,/추가할 수 있습니다/);
});

test('repeated presses start one ceremony, and buttons stay locked while the signed-in page opens',async()=>{
  let release;
  const f=page({state:{enabled:true,active:true,pending:false,canRegister:false,account:null},
    credentials:{get:()=>new Promise(resolve=>{release=()=>resolve({toJSON:()=>({id:'fixture'})});})}});
  await turn();
  f.get('login').click();
  f.get('login').click();
  await turn();
  f.get('login').click();
  release();
  await turn();
  await turn();
  assert.deepEqual(f.calls,[['GET',undefined],['POST','login-options'],['POST','login-verify']]);
  assert.deepEqual(f.moved,['/?view=account']);
  assert.equal(f.get('login').disabled,true);
});

test('cancelled, duplicate, wrong-address and unanswered passkey requests each say what to do',async()=>{
  const dom=name=>new DOMException('fixture',name);
  assert.match(passkeyError(dom('NotAllowedError')),/인증을 완료하지 않았습니다.*다시 누르/);
  assert.match(passkeyError(dom('InvalidStateError')),/이미 등록된 패스키/);
  for(const error of [dom('SecurityError'),Error('origin')])
    assert.match(passkeyError(error),/https:\/\/stock-market-desk-phi\.vercel\.app\//);
  assert.match(passkeyError(Error('not-configured')),/MARKET_DESK_SESSION_SECRET/);
  assert.match(passkeyError(Error('registered')),/이미 등록된 패스키/);
  assert.match(passkeyError(Error('toString')),/처리하지 못했습니다/);
  const failing=fetch=>requestOwner({fetch},'GET').then(()=>assert.fail('must reject'),error=>passkeyError(error));
  assert.match(await failing(async()=>{throw new TypeError('Failed to fetch');}),/인터넷 연결/);
  assert.match(await failing(async()=>{throw dom('TimeoutError');}),/응답이 늦어/);
  assert.match(await failing(async()=>new Response('<html>',{status:504})),/서버가 응답하지 못했습니다/);
});

test('a hung account request is bounded',async()=>{
  let options;
  const signal=AbortSignal.abort();
  await requestOwner({AbortSignal:{timeout(ms){assert.ok(ms<=60000);return signal;}},
    async fetch(_url,value){options=value;return Response.json({enabled:true});}},'GET');
  assert.equal(options.signal,signal);
});

test('a failed status check and an ended session are rechecked without a page reload',async(t)=>{
  let now=Date.parse('2026-12-31T14:59:00.000Z'),down=true;
  t.mock.method(Date,'now',()=>now);
  const account={name:'Waldo',expiresAt:'2026-12-31T15:00:00.000Z'};
  const f=page({reply(){
    if(down)throw new TypeError('Failed to fetch');
    return Response.json({enabled:true,active:true,pending:false,canRegister:now<Date.parse(account.expiresAt),
      account:now<Date.parse(account.expiresAt)?account:null,count:1});
  }});
  await turn();
  assert.match(f.get('status').textContent,/확인하지 못했습니다.*인터넷 연결/);
  down=false;
  f.tick();
  await turn();
  assert.equal(f.get('logout').hidden,false);
  f.tick();
  await turn();
  assert.equal(f.calls.length,2);
  now+=60000;
  f.tick();
  await turn();
  assert.equal(f.get('logout').hidden,true);
  assert.equal(f.get('login').hidden,false);
});
