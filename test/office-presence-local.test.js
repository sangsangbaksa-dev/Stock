import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createOfficePresence,readOfficePresenceReceipt} from '../lib/office-presence.js';
import {createOfficeServer} from '../scripts/krx-office.mjs';
import {makeOfficeDesktopConnector} from '../scripts/krx-office-desktop.mjs';

const first=Date.parse('2026-12-07T00:55:00.000Z');
const stockFixture=async t=>{
  const root=await mkdtemp(join(tmpdir(),'market-desk-arrival-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
};
async function api(t,root,presence){
  const server=createOfficeServer({folder:join(root,'fake-events'),publicDir:root,presence});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const origin='http://127.0.0.1:'+server.address().port;
  const get=add=>fetch(origin+'/office-presence',add);
  const send=(object={event:'lobby-enter'},headers={})=>get({method:'POST',
    headers:{'content-type':'application/json',origin,...headers},body:JSON.stringify(object)});
  return {origin,get,send};
}
test('local arrival is capability-gated, origin-bound and accepts the exact event shape only',async t=>{
  const root=await stockFixture(t),folder=join(root,'presence');
  let invoked=0;
  const opts={folder,clock:()=>first,requestGreeting:async()=>{invoked++;return {status:'ok',greeting:'테스트 응답'};}};
  const off=await api(t,root,createOfficePresence(opts));
  assert.deepEqual(await (await off.get()).json(),{enabled:false});
  assert.deepEqual(await (await off.send()).json(),{state:'disabled'});
  assert.deepEqual(await readdir(root),[]);
  const on=await api(t,root,createOfficePresence({...opts,mode:'local'}));
  assert.deepEqual(await (await on.get()).json(),{enabled:true});
  assert.equal((await on.send({event:'lobby-enter'},{origin:'https://public.test'})).status,403);
  assert.equal((await on.send({event:'idle-walk'})).status,400);
  assert.equal((await on.send({event:'lobby-enter',name:'private'})).status,400);
  assert.equal((await on.send({event:'lobby-enter',name:'x'.repeat(200)})).status,413);
  assert.equal((await on.send({event:'lobby-enter'},{'content-type':'text/plain'})).status,415);
  assert.equal((await fetch(on.origin+'/office-state',{method:'POST',headers:{origin:on.origin}})).status,405);
  assert.equal((await (await on.send()).json()).state,'local');
  assert.equal((await (await on.send()).json()).state,'cooldown');
  const record=await readOfficePresenceReceipt(folder);
  assert.deepEqual(Object.keys(record),['schema','kind','at','source','message']);
  assert.equal(record.source,'local');
  assert.equal(invoked,0);
});
test('a failed local receipt does not start cooldown or reserve a greeting; a committed retry does',async t=>{
  const folder=await stockFixture(t),destination=join(folder,'last-arrival.json');
  let time=first,attempts=0;
  const opts={folder,clock:()=>time,mode:'haiku',apiKey:'synthetic-not-a-real-key',
    requestGreeting:async()=>{attempts++;return {status:'ok',greeting:'합성 인사'};}};
  const office=createOfficePresence(opts);
  // A directory at the receipt destination makes the atomic rename fail before any dispatch.
  await mkdir(destination);
  assert.deepEqual(await office.arrive(),{state:'disabled'});
  assert.equal(await readOfficePresenceReceipt(folder),null);
  assert.deepEqual(await readdir(folder),['last-arrival.json']);
  assert.equal(attempts,0);
  await rm(destination,{recursive:true});
  time+=1000;
  const acceptedAt=new Date(time).toISOString();
  assert.deepEqual(await Promise.all([office.arrive(),office.arrive()]),
    [{state:'greeted',message:'합성 인사'},{state:'cooldown'}]);
  assert.equal((await readOfficePresenceReceipt(folder)).at,acceptedAt);
  const restarted=createOfficePresence(opts);
  time+=299999;
  assert.deepEqual(await restarted.arrive(),{state:'cooldown'});
  time+=1;
  assert.equal((await restarted.arrive()).state,'local');
  assert.equal(attempts,1);
});
test('Haiku attempts are at most once per KST day across restarts, including ambiguous API failures',async t=>{
  const root=await stockFixture(t),folder=join(root,'presence');
  let time=first,attempts=0;
  const opts={folder,clock:()=>time,mode:'haiku',apiKey:'synthetic-not-a-real-key',
    requestGreeting:async opts=>{attempts++;assert.equal(opts.enabled,true);
      assert.equal((await readOfficePresenceReceipt(folder)).source,'local');
      throw Error('unconfirmed mock');}};
  const firstApi=await api(t,root,createOfficePresence(opts));
  assert.deepEqual(await (await firstApi.get()).json(),{enabled:true});
  assert.equal(attempts,0);
  assert.equal((await (await firstApi.send()).json()).state,'local');
  const restarted=await api(t,root,createOfficePresence(opts));
  assert.equal((await (await restarted.send()).json()).state,'cooldown');
  time+=6*60*1000;
  assert.equal((await (await restarted.send()).json()).state,'local');
  assert.equal(attempts,1);
  // At midnight Seoul time, a new day can reserve another attempt.
  time=Date.parse('2026-12-07T15:00:00.000Z');
  const greet=await api(t,root,createOfficePresence({...opts,requestGreeting:async()=>{attempts++;return {status:'ok',greeting:'새 사무실 인사'};}}));
  assert.deepEqual(await (await greet.send()).json(),{state:'greeted',message:'새 사무실 인사'});
  assert.equal(attempts,2);
  const listed=(await readdir(folder)).sort();
  assert.deepEqual(listed,['2026-12-07-haiku-attempt','2026-12-08-haiku-attempt','last-arrival.json']);
});
test('Claude Desktop connector exposes only sanitized arrival metadata and optional resource updates',async t=>{
  const root=await stockFixture(t),folder=join(root,'presence');
  const notifications=[], connector=makeOfficeDesktopConnector({readLatest:()=>readOfficePresenceReceipt(folder),
    notify:value=>notifications.push(value)});
  let id=0;
  const call=(method,params)=>connector.message({jsonrpc:'2.0',id:++id,method,params});
  assert.equal((await call('tools/list')).error.code,-32000);
  assert.equal((await call('initialize',{protocolVersion:'2025-06-18'})).result.protocolVersion,'2025-06-18');
  await connector.message({jsonrpc:'2.0',method:'notifications/initialized'});
  const [tool]=(await call('tools/list')).result.tools;assert.equal(tool.annotations.readOnlyHint,true);
  const uri=(await call('resources/list')).result.resources[0].uri;
  await call('resources/subscribe',{uri});await connector.refresh();assert.equal(notifications.length,0);
  await createOfficePresence({folder,mode:'local',clock:()=>first}).arrive();
  await connector.refresh();await connector.refresh();
  assert.deepEqual(notifications,[{jsonrpc:'2.0',method:'notifications/resources/updated',params:{uri}}]);
  const response=await call('tools/call',{name:tool.name,arguments:{}});
  assert.deepEqual(JSON.parse(response.result.content[0].text),{recorded:true,at:new Date(first).toISOString()});
  assert.equal((await call('tools/call',{name:tool.name,arguments:{path:'bad'}})).error.code,-32602);
  assert.equal((await call('sampling/createMessage',{})).error.code,-32601);
  await call('resources/unsubscribe',{uri});
  await writeFile(join(folder,'last-arrival.json'),'{"kind":"private invalid data"}');
  await connector.refresh();assert.equal(notifications.length,1);
  assert.match((await call('resources/read',{uri})).result.contents[0].text,/^\{"recorded":false\}$/);
});

test('the actual stdio entrypoint negotiates MCP and does not publish a configured secret',async t=>{
  const {spawn}=await import('node:child_process');
  const root=await stockFixture(t);
  const bin=process.execPath,script=new URL('../scripts/krx-office-desktop.mjs',import.meta.url);
  const {fileURLToPath}=await import('node:url');
  const child=spawn(bin,[fileURLToPath(script)],{env:{...process.env,MARKET_DESK_DIR:root,
    MARKET_DESK_OFFICE_HAIKU_API_KEY:'local-never-disclosed'},stdio:['pipe','pipe','pipe']});
  const chunks=[];child.stdout.on('data',c=>chunks.push(c));
  const commands=[
    {id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'fixture',version:'1'}}},
    {method:'notifications/initialized'},
    {id:2,method:'tools/list'},
    {id:3,method:'tools/call',params:{name:'office_latest_arrival',arguments:{}}},
  ];
  child.stdin.end(commands.map(m=>JSON.stringify({...m,jsonrpc:'2.0'})).join('\n')+'\n');
  const [exit]=await once(child,'close');
  assert.equal(exit,0);
  const text=Buffer.concat(chunks).toString('utf8');
  assert.doesNotMatch(text,/local-never-disclosed|market-desk-arrival-/);
  const messages=text.trim().split('\n').map(x=>JSON.parse(x));
  assert.deepEqual(messages.map(m=>m.id),[1,2,3]);
  assert.equal(JSON.parse(messages[2].result.content[0].text).recorded,false);
});

test('a restarted local server will not replace an unreadable arrival or dispatch a greeting before recovery',async t=>{
  const root=await stockFixture(t),folder=join(root,'presence'),file=join(folder,'last-arrival.json');
  const start=await api(t,root,createOfficePresence({folder,mode:'local',clock:()=>first}));
  assert.equal((await (await start.send()).json()).state,'local');
  const saved=await readFile(file);
  await writeFile(file,'{"schema":1,'); // Incomplete receipt: unknown, not proof of no previous arrival.
  let now=first+1000,attempts=0;
  const restart=await api(t,root,createOfficePresence({folder,mode:'haiku',apiKey:'synthetic-fixture',clock:()=>now,
    requestGreeting:async()=>{attempts++;return {status:'ok',greeting:'테스트 인사'};}}));
  assert.deepEqual(await (await restart.send()).json(),{state:'disabled'});
  assert.equal(await readFile(file,'utf8'),'{"schema":1,');
  assert.deepEqual(await readdir(folder),['last-arrival.json']);
  assert.equal(attempts,0);
  await writeFile(file,saved);
  assert.deepEqual(await (await restart.send()).json(),{state:'cooldown'});
  now=first+300000;
  assert.equal((await (await restart.send()).json()).state,'greeted');
  assert.equal(attempts,1);
});
