import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {commandOrigin,commandSyncHandler,digest} from '../lib/command-sync.js';
import {commandApplyHandler} from '../lib/command-apply-receipt.js';
import {commandApplyLifetime,commandDigest} from '../lib/command-apply-format.js';
import {ownerHandle,passkeySession,sealPasskeySession} from '../lib/owner-passkey-session.js';
import {applyTerminalCommand} from '../lib/terminal-command-apply.js';

const fixed=Date.parse('2026-12-04T09:00:00+09:00'), secret='42'.repeat(32), reader='md_reader_'+'z'.repeat(43);
const choice={version:1,mode:'urgent-only',untilDate:'2026-12-04',note:'모의 검토 메모'};
const cookie=(now=new Date(fixed))=>passkeySession+'='+sealPasskeySession('owner',{sub:ownerHandle.toString('base64url')},secret,now,43200);
async function request(handler,{method='GET',origin,session,body}={}){
  const result={headers:{}}, res={setHeader(key,value){result.headers[key]=value;},
    status(code){result.status=code;return this;},json(data){result.data=data;return result;}};
  await handler({method,headers:{origin,cookie:session,'content-type':'application/json'},body},res);
  return result;
}
function fixture(){
  let now=fixed, item={command:choice,revision:'"op-1"'}, saved, serial=0;
  const clock=()=>new Date(now);
  const config=()=>({passkeySecret:secret,storage:true,reader:digest(reader)});
  const commandStore={read:async()=>item};
  const receiptStore={read:async()=>saved,
    async write(record,etag){
      if(etag!==(saved?.etag??null))return false;
      saved={...record,etag:String(++serial)};
      return true;
    }};
  const handler=commandApplyHandler({commandStore,receiptStore,config,clock});
  const exportFile=revision=>request(handler,{method:'POST',origin:commandOrigin,session:cookie(clock()),
    body:{action:'export',revision:revision??item.revision}});
  const confirm=(file,checksum=commandDigest(choice))=>request(handler,{method:'POST',
    body:{action:'confirm',commandDigest:checksum,token:file.receiptToken}});
  return {clock,config,commandStore,receiptStore,handler,exportFile,confirm,
    set:itemValue=>{item=itemValue;},move:ms=>{now+=ms;}};
}
async function isolated(t){
  const folder=await mkdtemp(join(tmpdir(),'market-desk-command-receipt-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  return folder;
}

test('only authorized owner web session can see receipts or export a revision-bound file',async()=>{
  const f=fixture(), unlocked=await request(commandSyncHandler({store:f.commandStore,config:f.config,clock:f.clock}),
    {method:'POST',body:{token:reader},origin:commandOrigin});
  assert.equal(unlocked.status,200);
  const readerCookie=unlocked.headers['Set-Cookie'][0].split(';')[0];
  for(const session of [undefined,readerCookie]){
    assert.equal((await request(f.handler,{session})).status,401);
    assert.equal((await request(f.handler,{method:'POST',body:{action:'export',revision:'"op-1"'},origin:commandOrigin,session})).status,401);
  }
  const attacked=await request(f.handler,{method:'POST',body:{action:'export',revision:'"op-1"'},
    origin:'https://external.invalid',session:cookie()});
  assert.equal(attacked.status,403);
  assert.equal((await request(f.handler,{method:'POST',body:{action:'export',revision:'"op-1"'},session:cookie()})).status,403);
  assert.equal((await f.exportFile('"old"')).status,409);
  const status=await request(f.handler,{session:cookie()});
  assert.equal(status.headers['Cache-Control'],'private, no-store');
  assert.deepEqual(status.data,{currentRevision:'"op-1"',lastApplied:null,verifiedCurrent:false});
  const exported=await f.exportFile();
  assert.equal(exported.status,200);
  assert.equal(exported.data.command.note,choice.note);
  assert.equal(typeof exported.data.receiptToken,'string');
  assert.equal(await f.receiptStore.read(),undefined);
});

test('terminal verifies the shared receipt before writing and confirms only after writing',async t=>{
  const f=fixture(),folder=await isolated(t),file=(await f.exportFile()).data;
  const actions=[];
  const send=async(url,options)=>{
    assert.equal(url,commandOrigin+'/api/operator-command-receipt');
    assert.equal(options.redirect,'error');
    const requestBody=JSON.parse(options.body);
    actions.push(requestBody.action);
    if(requestBody.action==='validate'){
      await assert.rejects(readFile(join(folder,'operator-command.json'),'utf8'),{code:'ENOENT'});
      assert.equal(await f.receiptStore.read(),undefined);
    }else assert.deepEqual(JSON.parse(await readFile(join(folder,'operator-command.json'),'utf8')),choice);
    assert.deepEqual(Object.keys(requestBody).sort(),['action','commandDigest','token']);
    assert.ok(!options.body.includes(choice.note));
    const result=await request(f.handler,{method:'POST',body:requestBody});
    return Response.json(result.data,{status:result.status});
  };
  const installed=await applyTerminalCommand(folder,JSON.stringify(file),{clock:f.clock,send});
  assert.deepEqual(actions,['validate','confirm']);
  assert.deepEqual(installed,{state:'confirmed',revision:'"op-1"',receivedAt:f.clock().toISOString()});
  const status=(await request(f.handler,{session:cookie()})).data;
  assert.deepEqual(status,{currentRevision:'"op-1"',lastApplied:{revision:'"op-1"',receivedAt:f.clock().toISOString()},verifiedCurrent:true});
  f.set({command:{...choice,note:'new'},revision:'"op-2"'});
  assert.deepEqual((await request(f.handler,{session:cookie()})).data,{...status,currentRevision:'"op-2"',verifiedCurrent:false});
  assert.equal((await f.confirm(file)).status,409);
});

test('tampering, expired exports, old revisions, and repeat receipts cannot create a false latest timestamp',async t=>{
  const f=fixture(),folder=await isolated(t),first=(await f.exportFile()).data;
  assert.equal((await f.confirm(first,'a'.repeat(64))).status,401);
  const [encoded,mac]=first.receiptToken.split('.');
  const signedTamper={...first,receiptToken:encoded+'.'+(mac[0]==='a'?'b':'a')+mac.slice(1)};
  assert.equal((await f.confirm(signedTamper)).status,401);
  let sent=0;
  await assert.rejects(applyTerminalCommand(folder,JSON.stringify({...first,command:{...choice,note:'반대'}}),
    {clock:f.clock,send:async()=>{sent++;}}),/바뀌었거나/);
  assert.equal(sent,0);
  await assert.rejects(readFile(join(folder,'operator-command.json'),'utf8'),/ENOENT/);
  const initial=await f.confirm(first);
  assert.equal(initial.status,200);
  f.move(1000);
  assert.deepEqual((await f.confirm(first)).data,initial.data);
  const next=(await f.exportFile()).data;
  f.move(1000);
  assert.equal((await f.confirm(next)).data.receivedAt,f.clock().toISOString());
  assert.equal((await f.confirm(first)).status,409);
  f.move(commandApplyLifetime*1000);
  assert.equal((await f.confirm(next)).status,401);
  await assert.rejects(applyTerminalCommand(folder,JSON.stringify(next),{clock:f.clock,send:async()=>{sent++;}}),/만료/);
  assert.equal(sent,0);
});

test('ordinary JSON is offline; terminal failure does not claim a receipt or discard the installed command',async t=>{
  const f=fixture(),folder=await isolated(t),first=(await f.exportFile()).data;
  assert.deepEqual(await applyTerminalCommand(folder,JSON.stringify(choice),{clock:f.clock,
    send:async()=>{assert.fail('ordinary JSON must never connect');}}),{state:'offline'});
  await assert.rejects(applyTerminalCommand(folder,JSON.stringify(first),{clock:f.clock,
    send:async()=>{throw Error(first.receiptToken);}}),error=>/기존 로컬 명령을 유지/.test(error.message)&&!error.message.includes(first.receiptToken));
  const disconnected=await applyTerminalCommand(folder,JSON.stringify(first),{clock:f.clock,send:async(_url,options)=>{
    const body=JSON.parse(options.body);
    if(body.action==='confirm')throw Error(first.receiptToken);
    const result=await request(f.handler,{method:'POST',body});
    return Response.json(result.data,{status:result.status});
  }});
  assert.equal(disconnected.state,'unconfirmed');
  assert.ok(!disconnected.reason.includes(first.receiptToken));
  assert.deepEqual(JSON.parse(await readFile(join(folder,'operator-command.json'),'utf8')),choice);
  assert.equal(await f.receiptStore.read(),undefined);
  const cannotInstall=join(folder,'regular-file');
  await writeFile(cannotInstall,'not a directory');
  let contacted=0;
  await assert.rejects(applyTerminalCommand(cannotInstall,JSON.stringify(first),{clock:f.clock,send:async()=>{contacted++;}}));
  assert.equal(contacted,0);
});

test('server rejection or expiry during verification leaves the existing local command unchanged',async t=>{
  const f=fixture(),folder=await isolated(t),file=(await f.exportFile()).data;
  const original={...choice,mode:'observe-only'};
  await applyTerminalCommand(folder,JSON.stringify(original),{clock:f.clock});
  const send=async(_url,options)=>{
    const body=JSON.parse(options.body);
    assert.equal(body.action,'validate');
    const result=await request(f.handler,{method:'POST',body});
    return Response.json(result.data,{status:result.status});
  };
  f.set({command:{...choice,note:'new'},revision:'"op-2"'});
  await assert.rejects(applyTerminalCommand(folder,JSON.stringify(file),{clock:f.clock,send}),/기존 로컬 명령을 유지/);
  f.set({command:choice,revision:'"op-1"'});
  await assert.rejects(applyTerminalCommand(folder,JSON.stringify(file),{clock:f.clock,send:async(...args)=>{
    const verified=await send(...args);
    f.move(commandApplyLifetime*1000);
    return verified;
  }}),/만료/);
  assert.deepEqual(JSON.parse(await readFile(join(folder,'operator-command.json'),'utf8')),original);
  assert.equal(await f.receiptStore.read(),undefined);
});
