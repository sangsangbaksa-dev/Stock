import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {linkSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {reserveKisIntent as reserve,recordKisOutcome as outcome,reconcileKisIntent as reconcile,
  inspectKisJournal as inspect} from '../lib/krx-kis-journal.js';

const now=new Date('2026-12-23T00:32:00Z'),tomorrow=new Date('2026-12-24T00:32:00Z');
const intent={checkedAt:'2026-12-23T00:31:00.000Z',symbol:'00001A',side:'buy',shares:4,limitKrw:3000,initialShares:0};
const next={...intent,symbol:'00002A',side:'sell',initialShares:4};
const ack={state:'accepted',orderNo:'0000071234',branchNo:'12345',orderedAt:now.toISOString()};
const proof={...intent,...ack,orderNo:'71234',state:'filled',filledShares:4};
const blocked=fn=>assert.throws(fn,error=>error.code==='KIS_JOURNAL_BLOCKED'&&!error.message.includes('private-sentinel'));
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'kis-synthetic-journal-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return {root,path:join(root,'kis-synthetic-journal','events.sqlite')};
}

test('one canonical decision and symbol survive quantity, price, side, UTC offset and day changes',t=>{
  const {root,path}=fixture(t);
  assert.deepEqual(inspect(root,now),{count:0,dayCount:0,dayNotionalKrw:0,unresolved:null});
  assert.deepEqual(readdirSync(root),[]);
  const extra={account:'private-sentinel',headers:{appsecret:'private-sentinel'},msg1:'private-sentinel'};
  const {state,id}=reserve(root,{...intent,...extra},now);
  assert.equal(state,'reserved');
  const changed={...intent,checkedAt:'2026-12-23T09:31:00+09:00',side:'sell',shares:7,limitKrw:5000,initialShares:7};
  assert.deepEqual(reserve(root,changed,now),{state:'duplicate',id});
  assert.deepEqual(outcome(root,id,{...ack,...extra},now),{state:'accepted',id,filledShares:0});
  assert.deepEqual(inspect(root,now),{count:1,dayCount:1,dayNotionalKrw:12000,
    unresolved:{...intent,reservedAt:now.toISOString(),state:'accepted',id,filledShares:0}});
  assert.deepEqual(reserve(root,next,tomorrow),{state:'unresolved',id});
  assert.deepEqual(reconcile(root,id,{...proof,...extra},tomorrow),{state:'filled',id,filledShares:4,addedShares:4});
  assert.deepEqual(reserve(root,changed,tomorrow),{state:'duplicate',id});
  assert.deepEqual(inspect(root,tomorrow),{count:1,dayCount:0,dayNotionalKrw:0,unresolved:null});
  assert.equal(readFileSync(path).includes('private-sentinel'),false);
  blocked(()=>reconcile(root,id,proof,tomorrow));
});

test('a timeout before acknowledgement needs positive reconciliation against all original fields',t=>{
  const {root}=fixture(t),{id}=reserve(root,intent,now);
  assert.deepEqual(outcome(root,id,{state:'unknown'},now),{state:'unknown',id,filledShares:0});
  for(const response of [ack,{state:'rejected'},{state:'unknown'},{state:'filled',filledShares:4}]){
    blocked(()=>outcome(root,id,response,now));
  }
  for(const mismatch of [{checkedAt:'2026-12-23T00:31:01Z'},{symbol:'00002A'},{side:'sell'},
    {shares:3,filledShares:3},{limitKrw:5000},{initialShares:1},{orderNo:null},{orderNo:'0000000000'},
    {branchNo:'00000'},{branchNo:undefined},{orderedAt:undefined},{orderedAt:tomorrow.toISOString()},
    {orderedAt:new Date(+now-1000).toISOString()},{orderedAt:new Date(+now+1).toISOString()},
    {orderNo:'private-sentinel'},{state:'missing',filledShares:0},{state:'unknown',filledShares:0}]){
    blocked(()=>reconcile(root,id,{...proof,...mismatch},now));
  }
  blocked(()=>reconcile(root,'private-sentinel',proof,now));
  assert.deepEqual(reserve(root,next,tomorrow),{state:'unresolved',id});
  assert.equal(reconcile(root,id,{...proof,state:'accepted',filledShares:0},tomorrow).state,'accepted');
  assert.equal(reconcile(root,id,proof,tomorrow).state,'filled');
  assert.equal(reserve(root,next,tomorrow).state,'reserved');
});

test('partial execution is cumulative and a lost response never unlocks the remaining shares',t=>{
  const {root}=fixture(t),{id}=reserve(root,intent,now);
  for(const response of [{state:'accepted'},{...ack,branchNo:null},{...ack,orderedAt:undefined},
    {...ack,orderNo:123},{...ack,filledShares:1},{state:'rejected',filledShares:1}]){
    blocked(()=>outcome(root,id,response,now));
  }
  outcome(root,id,ack,now);
  for(const bad of [{state:'partial',filledShares:0},{state:'partial',filledShares:4},
    {state:'filled',filledShares:3},{state:'cancelled',filledShares:4},{state:'rejected',filledShares:1},
    {state:'accepted',filledShares:1},{filledShares:'4'},{filledShares:5},{orderNo:'71235'}]){
    blocked(()=>reconcile(root,id,{...proof,...bad},now));
  }
  const partial={...proof,state:'partial',filledShares:2};
  assert.equal(reconcile(root,id,partial,now).state,'partial');
  assert.deepEqual(outcome(root,id,{state:'unknown'},now),{state:'unknown',id,filledShares:2});
  blocked(()=>reconcile(root,id,{...partial,filledShares:1},now));
  blocked(()=>reconcile(root,id,{...partial,state:'rejected',filledShares:0},now));
  blocked(()=>reconcile(root,id,{...partial,state:'cancelled',orderNo:'7'},now));
  assert.deepEqual(reserve(root,next,now),{state:'unresolved',id});
  assert.deepEqual(reconcile(root,id,{...partial,state:'cancelled',filledShares:3},now),
    {state:'cancelled',id,filledShares:3,addedShares:1});
  assert.equal(inspect(root,now).unresolved,null);
  assert.deepEqual(reserve(root,intent,now),{state:'duplicate',id});
});

test('a timeout after acceptance retains the order number and a rejection still requires matching proof',t=>{
  const {root}=fixture(t),{id}=reserve(root,intent,now);
  outcome(root,id,ack,now);
  outcome(root,id,{state:'unknown'},now);
  const rejected={...proof,state:'rejected',filledShares:0};
  blocked(()=>reconcile(root,id,{...rejected,orderNo:'9'},now));
  blocked(()=>outcome(root,id,{state:'rejected'},now));
  assert.equal(reserve(root,next,now).state,'unresolved');
  assert.deepEqual(reconcile(root,id,rejected,now),{id,state:'rejected',filledShares:0,addedShares:0});
  assert.deepEqual(reserve(root,next,now,{maxDailyKrw:12000}),{state:'daily-limit'});
});

test('KST reservation day limits count gross amounts on both sides, including rejections and cancellations',t=>{
  const {root}=fixture(t),limits={maxOrdersPerDay:2,maxDailyKrw:24000};
  const late=new Date('2026-12-23T14:59:59Z'),midnight=new Date('2026-12-23T15:00:00Z');
  assert.deepEqual(reserve(root,intent,late,{maxOrdersPerDay:0}),{state:'daily-limit'});
  const first=reserve(root,intent,late,limits);
  outcome(root,first.id,{state:'rejected'},late);
  assert.deepEqual(reserve(root,next,late,{maxDailyKrw:23999}),{state:'daily-limit'});
  const second=reserve(root,next,late,limits);
  reconcile(root,second.id,{...proof,...next,orderedAt:late.toISOString(),state:'cancelled',filledShares:1},late);
  assert.deepEqual(inspect(root,late),{count:2,dayCount:2,dayNotionalKrw:24000,unresolved:null});
  const third={...intent,symbol:'00003A'};
  assert.deepEqual(reserve(root,third,late,{maxOrdersPerDay:2}),{state:'daily-limit'});
  assert.deepEqual(reserve(root,third,late,{maxDailyKrw:35999}),{state:'daily-limit'});
  const {id}=reserve(root,third,midnight,limits);
  const midnightAck={...ack,orderedAt:midnight.toISOString()};
  outcome(root,id,midnightAck,midnight); // The same broker number can occur on another KST day.
  assert.equal(inspect(root,midnight).dayNotionalKrw,12000);
  blocked(()=>inspect(root,late));
  reconcile(root,id,{...proof,...third,orderedAt:midnight.toISOString()},midnight);
  const fourth=reserve(root,{...intent,symbol:'00004A'},midnight,limits);
  blocked(()=>outcome(root,fourth.id,midnightAck,midnight));
  assert.equal(inspect(root,midnight).unresolved.state,'reserved');
});

test('default order and daily ceilings cannot be relaxed by omitting limits or passing a larger value',t=>{
  for(const limits of [undefined,{maxOrdersPerDay:100,maxDailyKrw:50_000_000}]){
    const {root}=fixture(t);
    const first={...intent,shares:10,limitKrw:50000};
    const second={...next,shares:10,limitKrw:20000,initialShares:10};
    const third={...intent,symbol:'00003A'};
    blocked(()=>reserve(root,{...first,shares:11,limitKrw:1000},now,limits));
    blocked(()=>reserve(root,{...first,limitKrw:50100},now,limits));
    const a=reserve(root,first,now,limits);
    outcome(root,a.id,{state:'rejected'},now);
    assert.deepEqual(reserve(root,{...second,limitKrw:20050},now,limits),{state:'daily-limit'});
    const b=reserve(root,second,now,limits);
    outcome(root,b.id,{state:'rejected'},now);
    assert.deepEqual(inspect(root,now),{count:2,dayCount:2,dayNotionalKrw:700000,unresolved:null});
    assert.deepEqual(reserve(root,third,now,limits),{state:'daily-limit'});
    for(const item of [third,{...third,symbol:'00004A'}]){
      const entry=reserve(root,item,tomorrow,limits);
      assert.equal(entry.state,'reserved');
      outcome(root,entry.id,{state:'rejected'},tomorrow);
    }
    assert.equal(inspect(root,tomorrow).dayNotionalKrw,24000);
    assert.deepEqual(reserve(root,{...third,symbol:'00005A'},tomorrow,limits),{state:'daily-limit'});
  }
});

test('invalid time, input, arithmetic and policy are rejected before creating any journal',t=>{
  const {root}=fixture(t);
  for(const bad of [{symbol:'00593'},{symbol:'ABCDEF'},{side:'short'},{shares:0},{shares:1.5},
    {shares:Number.MAX_SAFE_INTEGER},{limitKrw:0},{limitKrw:'3000'},{checkedAt:'2026-02-30T00:00:00Z'},
    {initialShares:undefined},{initialShares:-1},{initialShares:Number.MAX_SAFE_INTEGER},{side:'sell',initialShares:3},
    {checkedAt:'2026-12-23T00:20:00'},{checkedAt:tomorrow.toISOString()}]){
    blocked(()=>reserve(root,{...intent,...bad},now));
  }
  blocked(()=>reserve(root,intent,new Date(NaN)));
  for(const policy of [null,[],{maxDailyKrw:Infinity},{maxOrdersPerDay:-1},{maxOrdersPerDay:1.5},
    {maxDailyKrw:undefined},{maxDailyKRW:1},Object.create({maxDailyKrw:1})]){
    blocked(()=>reserve(root,intent,now,policy));
  }
  blocked(()=>outcome(root,'private-sentinel',ack,now));
  assert.deepEqual(readdirSync(root),[]);
});

test('an occupied SQLite writer blocks new intents and a failed status commit preserves the reservation',t=>{
  const {root,path}=fixture(t);
  reserve(root,intent,now,{maxDailyKrw:0});
  const other=new DatabaseSync(path);
  try{
    other.exec('BEGIN IMMEDIATE');
    blocked(()=>reserve(root,intent,now));
  }finally{other.close();}
  const {id}=reserve(root,intent,now),exec=DatabaseSync.prototype.exec;
  const injected=t.mock.method(DatabaseSync.prototype,'exec',function(sql){
    if(sql==='COMMIT')throw Error('private-sentinel');
    return exec.call(this,sql);
  });
  blocked(()=>outcome(root,id,ack,now));
  injected.mock.restore();
  assert.equal(inspect(root,now).unresolved.state,'reserved');
  assert.deepEqual(reserve(root,next,tomorrow),{state:'unresolved',id});
  assert.equal(reconcile(root,id,proof,tomorrow).state,'filled');
});

test('an error after COMMIT must not permit another reservation or an underestimated daily total',t=>{
  const {root}=fixture(t),exec=DatabaseSync.prototype.exec;
  const injected=t.mock.method(DatabaseSync.prototype,'exec',function(sql){
    const result=exec.call(this,sql);
    if(sql==='COMMIT')throw Error('private-sentinel');
    return result;
  });
  blocked(()=>reserve(root,intent,now));
  injected.mock.restore();
  const {unresolved,dayNotionalKrw}=inspect(root,now);
  assert.equal(dayNotionalKrw,12000);
  assert.deepEqual(reserve(root,intent,now),{state:'duplicate',id:unresolved.id});
  assert.deepEqual(reserve(root,next,now),{state:'unresolved',id:unresolved.id});
});

test('truncation, missing storage, hardlinks, altered fields and a lost final event never start a new ledger',t=>{
  for(const damage of ['truncate','missing','hardlink','changed','tail']){
    const {root,path}=fixture(t),{id}=reserve(root,intent,now);
    outcome(root,id,ack,now);
    if(damage==='truncate')writeFileSync(path,'');
    else if(damage==='missing')renameSync(path,join(root,'original.sqlite'));
    else if(damage==='hardlink')linkSync(path,join(root,'copy.sqlite'));
    else{
      const db=new DatabaseSync(path);
      try{db.exec(damage==='tail'?'DELETE FROM events WHERE seq=2':"UPDATE events SET payload=replace(payload,'3000','4000')");}
      finally{db.close();}
    }
    blocked(()=>inspect(root,now));
    blocked(()=>reserve(root,next,now));
  }
});

const worker=`
import {reserveKisIntent} from ${JSON.stringify(new URL('../lib/krx-kis-journal.js',import.meta.url).href)};
const [root,symbol,action]=process.argv.slice(1);
try{
  const result=reserveKisIntent(root,{...${JSON.stringify(intent)},symbol},new Date('${now.toISOString()}'));
  if(action==='exit'&&result.state==='reserved')process.exit(86);
  console.log(result.state);
}catch(error){if(error.code!=='KIS_JOURNAL_BLOCKED')throw error;console.log('blocked');}
`;
const args=(root,symbol,action='run')=>['--input-type=module','--eval',worker,'--',root,symbol,action];
const options={encoding:'utf8',windowsHide:true,timeout:20000};

test('abrupt exit after a durable reservation blocks a second simulation after restart',t=>{
  const {root}=fixture(t);
  const exited=spawnSync(process.execPath,args(root,intent.symbol,'exit'),options);
  assert.ifError(exited.error);
  assert.equal(exited.status,86,exited.stderr);
  const {unresolved}=inspect(root,tomorrow);
  assert.equal(unresolved.state,'reserved');
  blocked(()=>outcome(root,unresolved.id,{state:'rejected'},tomorrow));
  blocked(()=>outcome(root,unresolved.id,ack,tomorrow));
  assert.deepEqual(reserve(root,next,tomorrow),{state:'unresolved',id:unresolved.id});
  assert.equal(reconcile(root,unresolved.id,proof,tomorrow).state,'filled');
});

test('independent processes racing for different symbols have at most one outstanding reservation',async t=>{
  const {root}=fixture(t);
  reserve(root,intent,now,{maxOrdersPerDay:0});
  const runs=await Promise.all(['000001','000002','000003','000004'].map(async symbol=>
    (await promisify(execFile)(process.execPath,args(root,symbol),options)).stdout.trim()));
  assert.equal(runs.filter(x=>x==='reserved').length,1);
  assert.ok(runs.every(x=>['reserved','unresolved','blocked'].includes(x)));
  assert.equal(inspect(root,now).count,1);
});
