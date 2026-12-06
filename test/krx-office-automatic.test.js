import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {EventEmitter} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {runKrxAutomatic} from '../lib/krx-auto.js';
import {seoulDay} from '../lib/krx-universe.js';
import {readOfficeState} from '../lib/krx-office-events.js';
import {subscriptionClient} from '../lib/claude-subscription.js';

const now=new Date('2026-12-03T09:32:00.000+09:00'), symbol='005930';
const validReply=[{symbol,thesis:'제한된 모의 관찰',risk:'대안 신호',invalidation:'가격 기준'}];
function officeToggle(t,enabled){
  const prior=process.env.MARKET_DESK_OFFICE_ENABLED;
  if(enabled===undefined)delete process.env.MARKET_DESK_OFFICE_ENABLED;
  else process.env.MARKET_DESK_OFFICE_ENABLED=enabled?'true':'false';
  t.after(()=>{if(prior===undefined)delete process.env.MARKET_DESK_OFFICE_ENABLED;else process.env.MARKET_DESK_OFFICE_ENABLED=prior;});
}
async function setup(t,urgent=false){
  const folder=await mkdtemp(join(tmpdir(),'krx-office-scheduled-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=join(folder,'point-in-time.json'),out=join(folder,'office-events');
  const packet={mode:urgent?'urgent':'full',reviewPolicy:4,budgetPolicy:'subscription-local-v4',
    portfolioBaseline:{version:1,source:'paper',symbols:[symbol]},paperBasket:{holdings:[{symbol}]},
    review:[symbol],roundTripCostBps:{[symbol]:30},facts:[{symbol,fresh:true}],daily:[{symbol,sessions:22}],
    draft:{market:'KRX',version:1,reviewPolicy:4,state:'complete',checkedAt:now.toISOString(),
      rows:[{symbol,currentBps:0,route:urgent?'urgent':'skip',quoteAt:new Date(+now-2*60000).toISOString(),
        ...(urgent?{trigger:'price'}:{})}]}};
  await writeFile(file,JSON.stringify(packet));
  await writeFile(join(folder,seoulDay(now)+'-usage.json'),JSON.stringify({
    checkedAt:now.toISOString(),sessionPct:10,weeklyPct:20,fableWeeklyPct:30,usedToday:0,
  }));
  const end=new Date(+now+10_000);
  return {exec:(clientFactory,options={})=>runKrxAutomatic(folder,file,{now,clientFactory,...options}),
    state:()=>readOfficeState(out,end),folder};
}

test('opted-in ordinary dispatch publishes once on actual spawn, only later ends, and is not duplicated by the same slot',async t=>{
  officeToggle(t,true);
  const {exec,state}=await setup(t),ready=new EventEmitter();
  let calls=0,resolveReply,invoked;
  const started=once(ready,'actual-lifecycle-fixture');
  const factory=()=>({verify(){},ask(model,prompt,onSpawn){
    calls++;invoked=model;
    assert.equal(typeof onSpawn,'function');
    assert.match(prompt.task,/paper watchlist/);
    onSpawn();onSpawn(); // idempotent even if the adapter reports twice.
    ready.emit('actual-lifecycle-fixture');
    return new Promise(resolve=>{resolveReply=resolve;});
  }});
  const run=exec(factory);
  await Promise.race([started,run.then(()=>{throw Error('fixture never launched');})]);
  let first;
  for(let i=0;i<25;i++){
    first=await state();if(first.events.length)break;await wait(10);
  }
  assert.deepEqual(first.events.map(e=>[e.role,e.kind]),[['scheduled-normal','start']]);
  resolveReply(validReply);
  assert.equal((await run).mode,'watched');
  assert.equal(invoked,'claude-sonnet-5-5');
  const complete=(await state()).events;
  assert.deepEqual(complete.map(e=>[e.role,e.kind]),[['scheduled-normal','start'],['scheduled-normal','end']]);
  assert.equal(complete[0].run,complete[1].run);
  assert.doesNotMatch(JSON.stringify(complete),/005930|대안 신호|가격 기준|point-in-time|claude-sonnet/);
  assert.equal((await exec(factory)).mode,'observe');
  assert.equal(calls,1);assert.deepEqual((await state()).events,complete);
});

test('no schedule intent, auth probe, disabled opt-in, or rejected spawn creates activity',async t=>{
  officeToggle(t,undefined);
  const disabled=await setup(t),denied=await setup(t),missing=await setup(t);
  assert.equal((await disabled.exec(()=>({verify(){},ask(model,prompt,onSpawn){
    assert.equal(onSpawn,undefined);return validReply;
  }}))).mode,'watched');
  assert.deepEqual((await disabled.state()).events,[]);
  process.env.MARKET_DESK_OFFICE_ENABLED='true';
  assert.equal((await denied.exec(()=>({verify(){},ask(){assert.fail('permission denial must block dispatch');}}),
    {authorizeDispatch:()=>false})).mode,'observe');
  assert.deepEqual((await denied.state()).events,[]);
  assert.equal((await missing.exec(()=>({verify(){},ask(){throw Error('could not spawn');}}))).failureKind,'dispatch-uncertain');
  assert.deepEqual((await missing.state()).events,[]);
});

test('opted-in urgent CLI process with an invalid response is labeled an error without payload',async t=>{
  officeToggle(t,true);
  const {exec,state}=await setup(t,true);
  const result=await exec(()=>({verify(){},ask(model,_prompt,onSpawn){
    assert.equal(model,'claude-opus-5-5');onSpawn();
    return {unexpected:'raw response field cannot appear'};
  }}));
  assert.equal(result.failureKind,'response-error');
  const {events}=await state();
  assert.deepEqual(events.map(e=>[e.role,e.kind]),[['scheduled-urgent','start'],['scheduled-urgent','error']]);
  assert.equal(events[0].run,events[1].run);
  assert.doesNotMatch(JSON.stringify(events),/unexpected|raw response|claude-opus/);
});

test('process adapter signals OS spawn separately from successful Claude response',async t=>{
  const {folder}=await setup(t);
  let actualSpawned=0,missingSpawned=0;
  await assert.rejects(subscriptionClient({binary:process.execPath}).ask('claude-sonnet-5-5',{},()=>actualSpawned++));
  await assert.rejects(subscriptionClient({binary:join(folder,process.platform==='win32'?'absent.exe':'absent')})
    .ask('claude-sonnet-5-5',{},()=>missingSpawned++));
  assert.deepEqual([actualSpawned,missingSpawned],[1,0]);
});

test('the latest approved remote memo reaches only the restricted paper prompt', async t=>{
  const {exec,folder}=await setup(t);
  const memo='모의 검토에서 새 공시를 먼저 표시';
  let reads=0;
  const result=await exec(()=>({verify(){},ask(_model,prompt){
    assert.equal(reads,2);
    assert.equal(prompt.operatorMemo,memo);
    assert.match(prompt.task,/Do not call tools, place orders/);
    return validReply;
  }}),{readSharedInstruction:async()=>({authority:'verified',mode:'normal',revision:'web-'+(++reads),note:reads===1?'이전 웹 대신':memo})});
  assert.equal(result.mode,'watched');
  assert.deepEqual(result.sharedInstruction,{revision:'web-2',state:'included-in-request',memoIncluded:true,localResponseSaved:true});
  assert.doesNotMatch(JSON.stringify(result),/새 공시/);
  const {readKrxLatestSharedResponse}=await import('../lib/krx-shared-response.js');
  const stored=await readKrxLatestSharedResponse(folder,new Date(+now+1000));
  assert.equal(stored.state,'stored-response');
  assert.equal(stored.record.revision,'web-2');
  assert.equal(stored.record.responseCount,1);
});

test('newly unavailable or restrictive shared instructions keep the round rules-only', async t=>{
  const initiallyBlocked=await setup(t),changed=await setup(t);
  const localOnly={authority:'verified',mode:'observe-only',revision:'web-2',note:''};
  const allowed={authority:'verified',mode:'normal',revision:'web-1',note:''};
  let reads=0,verifies=0;
  const fail=()=>({verify(){verifies++},ask(){assert.fail('unexpected model use')}});
  assert.equal((await initiallyBlocked.exec(fail,{readSharedInstruction:async()=>({authority:'unavailable'})})).mode,'observe');
  assert.equal(verifies,0);
  assert.equal((await changed.exec(fail,{readSharedInstruction:async()=>++reads===1?allowed:localOnly})).mode,'observe');
  assert.equal(reads,2);
  assert.equal(verifies,1);
});

test('passkey owner save and reader intake use the same revision, including updates during admission',async t=>{
  const {createKrxInstructionReader}=await import('../lib/krx-shared-instructions.js');
  const {commandOrigin,commandSyncHandler,digest}=await import('../lib/command-sync.js');
  const {sealPasskeySession,ownerHandle,loginLifetime,passkeySession}=await import('../lib/owner-passkey-session.js');
  const reader='md_reader_'+('a'.repeat(43)), signing='ab'.repeat(32);
  const cookie=passkeySession+'='+sealPasskeySession('owner',{sub:ownerHandle.toString('base64url')},signing,now,loginLifetime);
  let latest=null,serial=0;
  const handle=commandSyncHandler({clock:()=>now,config:()=>({storage:true,reader:digest(reader),passkeySecret:signing}),
    store:{
      async read(){return latest},
      async write(newRecord,revision){
        if((latest?.revision??'empty')!==revision)return null;
        latest={...newRecord,revision:'"rev-'+(++serial)+'"'};
        return latest;
      }
    }
  });
  async function invoke(method,headers,body){
    const out={};
    const res={setHeader(){},status(code){out.code=code;return res},json(payload){out.payload=payload;return res}};
    await handle({method,headers,body},res);
    return out;
  }
  const approved=note=>({version:1,mode:'normal',untilDate:null,note});
  async function save(command){
    const r=await invoke('PUT',{cookie,origin:commandOrigin,'content-type':'application/json','if-match':latest?.revision??'empty'},command);
    assert.equal(r.code,200);
    return r.payload.revision;
  }
  const webMemo='다른 기기에서 저장한 모의 검토 초점';
  const env={KRX_SHARED_COMMAND_ENABLED:'true',MARKET_DESK_COMMAND_READER_TOKEN:reader};
  let reads=0,deny=false;
  const readSharedInstruction=createKrxInstructionReader({env,fetcher:async(url,request)=>{
    assert.equal(url,commandOrigin+'/api/operator-command');
    assert.equal(request.method,'GET');
    assert.equal(request.headers.Authorization,'Bearer '+reader);
    reads++;
    const out=await invoke('GET',{authorization:request.headers.Authorization});
    if(deny)return Response.json({error:'unavailable'},{status:503});
    return Response.json(out.payload,{status:out.code});
  }});
  await save(approved('이전 공유본'));
  const first=await setup(t);
  let requested;
  const result=await first.exec(()=>({
    async verify(){await save(approved(webMemo));},
    ask(_model,prompt){requested=prompt.operatorMemo;return validReply;},
  }),{readSharedInstruction});
  assert.equal(reads,2);
  assert.equal(requested,webMemo);
  assert.equal(result.mode,'watched');
  assert.deepEqual(result.sharedInstruction,{revision:'"rev-2"',memoIncluded:true,state:'included-in-request',localResponseSaved:true});
  deny=true;
  const second=await setup(t);
  const blocked=await second.exec(()=>{assert.fail('shared failure must precede Claude preflight');},{readSharedInstruction});
  assert.equal(blocked.mode,'observe');
  assert.match(blocked.reason,/최신본을 확인하지 못해 로컬 규칙만/);
});

test('permission withdrawn during a shared-command network check still blocks Claude',async t=>{
  const {exec}=await setup(t);
  let reads=0,consent=true;
  const result=await exec(()=>({verify(){},ask(){assert.fail('stale external permission')}}),{
    authorizeDispatch:()=>consent,
    readSharedInstruction:async()=>{
      if(++reads===2)consent=false;
      return {authority:'verified',mode:'normal',revision:'rev-1',note:'모의 점검'};
    },
  });
  assert.equal(reads,2);
  assert.equal(result.mode,'observe');
  assert.match(result.reason,/외부 모델 처리 허가 미확인 또는 변경/);
});

test('valid zero-opinion and invalid responses are not the same local shared receipt',async t=>{
  const {readKrxLatestSharedResponse}=await import('../lib/krx-shared-response.js');
  const setupRead={readSharedInstruction:async()=>({authority:'verified',revision:'news-1',mode:'normal',note:'모의 검토'})};
  const none=await setup(t),bad=await setup(t);
  const zero=await none.exec(()=>({verify(){},ask(){return [];}}),setupRead);
  assert.equal(zero.mode,'no-opinion');
  assert.equal(zero.sharedInstruction.localResponseSaved,true);
  assert.equal((await readKrxLatestSharedResponse(none.folder,new Date(+now+1000))).record.responseCount,0);
  const wrong=await bad.exec(()=>({verify(){},ask(){return {invalid:true};}}),setupRead);
  assert.equal(wrong.failureKind,'response-error');
  assert.equal((await readKrxLatestSharedResponse(bad.folder,new Date(+now+1000))).state,'none-recent');
});
