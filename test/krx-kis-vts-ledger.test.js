import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {copyFileSync,existsSync,linkSync,mkdtempSync,readFileSync,renameSync,rmSync,truncateSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {openVtsLedger} from '../lib/krx-kis-vts-ledger.js';

const binding='a'.repeat(64),moduleURL=new URL('../lib/krx-kis-vts-ledger.js',import.meta.url).href;
const at=new Date('2026-12-04T02:04:00Z'),later=new Date(+at+1_800_000),nextDay=new Date(+at+86_400_000);
const buy={symbol:'005930',side:'buy',shares:4,limitKrw:70000,initialShares:0,checkedAt:at.toISOString()};
const sell={...buy,side:'sell',initialShares:4,checkedAt:later.toISOString()};
const ref={branchNo:'12345',orderNo:'1',orderedAt:at.toISOString()};
const ref2={...ref,orderNo:'2',orderedAt:later.toISOString()};
const counts=(f,c=0,r=0,a=f*70000)=>({filledShares:f,cancelledShares:c,rejectedShares:r,remainingShares:4-f-c-r,filledAmountKrw:a});
const blocked=(action,code='ledger-invalid')=>assert.throws(action,error=>error.code===code&&
  !/005930|12345|secret|sqlite|ledger-test|[a-f0-9]{32}/i.test(error.message));

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'ledger-test-')),db=join(dir,'vts-ledger','entries.sqlite'),
    anchor=join(dir,'vts-ledger.identity'),handles=[];
  t.after(()=>{
    for(const handle of handles)handle.close();
    rmSync(dir,{recursive:true,force:true});
  });
  const open=()=>{
    const book=openVtsLedger(dir,binding);
    handles.push(book);
    return book;
  };
  return {open,dir,db,anchor,ledger:open()};
}

test('VTS ledger pins one sender and one reference; submission without an acknowledgement remains unresolved across days',t=>{
  const {ledger,open,dir}=fixture(t);
  assert.deepEqual(ledger.inspect(at),{pending:null,dayCount:0,dayNotionalKrw:0});
  const pending=ledger.reserve(buy,at);
  assert.equal(pending.day,'2026-12-04');assert.equal(pending.ref,null);
  blocked(()=>ledger.observe(pending.id,counts(4),at));
  blocked(()=>ledger.finish(pending.id,4,at));
  blocked(()=>ledger.reserve({...buy,checkedAt:'2026-12-04T11:04:00+09:00'},at),'duplicate');
  blocked(()=>ledger.reserve({...buy,symbol:'000660'},at),'unresolved');
  const watch=open();
  blocked(()=>watch.accept(pending.id,ref,at));
  ledger.close();ledger.close();
  blocked(()=>ledger.inspect(at));
  blocked(()=>openVtsLedger(dir,'b'.repeat(64)));
  blocked(()=>openVtsLedger(dir,'secret'));
  const after=open();
  assert.deepEqual(after.inspect(nextDay),{pending,dayCount:0,dayNotionalKrw:0});
  blocked(()=>after.reserve({...buy,checkedAt:nextDay.toISOString()},nextDay),'unresolved');
  blocked(()=>after.claimCancel(pending.id,nextDay));
});

test('VTS fills, post-cancel race and actual quantity confirmation survive a close and reopen',t=>{
  const {ledger,open}=fixture(t);
  const {id}=ledger.reserve(buy,at);
  blocked(()=>ledger.accept(id,{...ref,orderNo:'0'},at));
  blocked(()=>ledger.accept(id,{...ref,branchNo:'123456'},at));
  blocked(()=>ledger.accept(id,{...ref,branchNo:'00000'},at));
  blocked(()=>ledger.accept(id,{...ref,orderedAt:'2026-12-04T02:04:00.100Z'},later));
  blocked(()=>ledger.accept(id,{...ref,orderedAt:'2026-12-04T02:03:59Z'},at));
  blocked(()=>ledger.accept(id,ref2,at));
  const accepted=ledger.accept(id,ref,at);
  assert.deepEqual(accepted.ref,ref);assert.equal(accepted.counts,null);
  blocked(()=>ledger.accept(id,ref,at));
  blocked(()=>ledger.claimCancel(id,at));
  const observed=ledger.observe(id,counts(1,0,0,69000),at);
  observed.counts.filledShares=4;
  assert.equal(ledger.inspect(at).pending.counts.filledShares,1);
  assert.equal(ledger.claimCancel(id,at).cancelClaimed,true);
  ledger.close();
  const again=open();
  blocked(()=>again.claimCancel(id,at),'duplicate');
  blocked(()=>again.finish(id,1,at));
  const settled=again.observe(id,counts(2,2,0,139000),at);
  assert.equal(settled.counts.remainingShares,0);
  blocked(()=>again.finish(id,1,at));blocked(()=>again.finish(id,4,at));
  assert.deepEqual(again.finish(id,2,at),settled);
  blocked(()=>again.reserve({...buy,limitKrw:60000},later),'duplicate');
  blocked(()=>again.reserve(sell,later));
  assert.deepEqual(again.inspect(at),{pending:null,dayCount:1,dayNotionalKrw:280000});
});

test('VTS cumulative shares and won obey the limit on every new fill, including price improvement and stale responses',t=>{
  const {ledger,anchor}=fixture(t);
  const {id}=ledger.reserve(buy,at);ledger.accept(id,ref,at);
  for(const bad of [counts(5),counts(-1),counts(1,0,0,0),counts(0,0,0,1),counts(1,0,0,70001),
    {...counts(1),remainingShares:2},{...counts(1),cancelledShares:1},{...counts(1),filledAmountKrw:NaN}])
    blocked(()=>ledger.observe(id,bad,at));
  const scan=counts(1,0,0,68000);
  ledger.observe(id,scan,at);
  const size=readFileSync(anchor).length;
  ledger.observe(id,scan,at);
  assert.equal(readFileSync(anchor).length,size);
  for(const stale of [counts(0),counts(1),counts(2,0,0,139000),counts(2,0,0,68000)])
    blocked(()=>ledger.observe(id,stale,at));
  ledger.observe(id,counts(4,0,0,278000),at);
  blocked(()=>ledger.claimCancel(id,at));
  ledger.finish(id,4,at);
  const sale=ledger.reserve(sell,later);
  blocked(()=>ledger.accept(sale.id,{...ref2,orderNo:'0000000001'},later));
  ledger.accept(sale.id,ref2,later);
  blocked(()=>ledger.observe(sale.id,counts(2,0,0,139999),later));
  ledger.observe(sale.id,counts(2,1,0,140100),later);
  blocked(()=>ledger.claimCancel(sale.id,later,1));
  blocked(()=>ledger.observe(sale.id,counts(2,0,0,140100),later));
  ledger.observe(sale.id,counts(3,1,0,210100),later);
  ledger.finish(sale.id,1,later);
  assert.deepEqual(ledger.inspect(later),{pending:null,dayCount:2,dayNotionalKrw:560000});
  blocked(()=>ledger.inspect(at));
  blocked(()=>ledger.reserve({...buy,symbol:'000660',checkedAt:later.toISOString()},later),'daily-limit');
  assert.equal(ledger.inspect(nextDay).dayCount,0);
});

test('VTS cancellation compares the exact expected remainder inside the ownership transaction',t=>{
  const {ledger,open}=fixture(t),watcher=open();
  const {id}=ledger.reserve(buy,at);
  ledger.accept(id,ref,at);
  const before=ledger.observe(id,counts(1),at);
  watcher.observe(id,counts(2),at);
  blocked(()=>ledger.claimCancel(id,at,before.counts.remainingShares));
  assert.equal(watcher.inspect(at).pending.cancelClaimed,false);
  assert.equal(watcher.claimCancel(id,at,2).cancelClaimed,true);
  blocked(()=>ledger.claimCancel(id,at,2),'duplicate');
});

test('VTS order ceilings include rejected and cancelled orders; new KST date resets only the budget',t=>{
  const {ledger,open}=fixture(t);
  for(const change of [{symbol:'invalid'},{side:'short'},{side:'sell'},{limitKrw:0},{shares:0},{shares:11},
    {limitKrw:125001},{limitKrw:70001},{initialShares:-1},{checkedAt:later.toISOString()},{checkedAt:'2026-12-03T02:04:00Z'}])
    blocked(()=>ledger.reserve({...buy,...change},at));
  const {id}=ledger.reserve({...buy,limitKrw:125000},at);
  ledger.accept(id,ref,at);ledger.observe(id,counts(0,0,4),at);ledger.finish(id,0,at);
  const again=open(),second={...buy,checkedAt:later.toISOString()};
  blocked(()=>again.reserve(second,later),'daily-limit');
  const more=again.reserve({...second,limitKrw:50000},later);
  again.accept(more.id,ref2,later);again.observe(more.id,counts(0),later);
  blocked(()=>again.claimCancel(more.id,nextDay));
  again.observe(more.id,counts(0,4),nextDay);again.finish(more.id,0,nextDay);
  assert.equal(again.reserve({...buy,checkedAt:nextDay.toISOString()},nextDay).day,'2026-12-05');
});

test('KST midnight clears spent amounts but never releases an unmatched or partly filled order',t=>{
  const {ledger,open}=fixture(t);
  const before=new Date('2026-12-04T14:59:59.000Z'),after=new Date('2026-12-04T15:00:00.000Z');
  const {id}=ledger.reserve({...buy,checkedAt:before.toISOString()},before);
  ledger.accept(id,{...ref,orderedAt:before.toISOString()},before);
  ledger.observe(id,counts(1),before);
  assert.equal(ledger.inspect(before).dayNotionalKrw,280000);
  ledger.close();
  const again=open(),state=again.inspect(after);
  assert.equal(state.dayCount,0);assert.equal(state.dayNotionalKrw,0);
  assert.equal(state.pending.day,'2026-12-04');assert.equal(state.pending.counts.filledShares,1);
  blocked(()=>again.claimCancel(id,after));
  blocked(()=>again.reserve({...buy,checkedAt:after.toISOString()},after),'unresolved');
  again.observe(id,counts(1,3),after);again.finish(id,1,after);
  assert.equal(again.inspect(after).pending,null);
});

test('missing VTS scope does not initialize a second ledger when an identity checkpoint exists',t=>{
  const {dir,ledger}=fixture(t);
  ledger.reserve(buy,at);ledger.close();
  const scope=join(dir,'vts-ledger');
  renameSync(scope,join(dir,'displaced-ledger'));
  blocked(()=>openVtsLedger(dir,binding));
  assert.equal(existsSync(scope),false);
});

test('VTS ledger does not persist credentials, raw broker fields or account binding',t=>{
  const {db,anchor,ledger}=fixture(t);
  const extras={appkey:'secret-marker',headers:'secret-marker',providerMessage:'secret-marker'};
  const {id}=ledger.reserve({...buy,...extras},at);
  ledger.accept(id,{...ref,...extras},at);ledger.observe(id,{...counts(4),...extras},at);
  ledger.finish(id,4,at);ledger.close();
  for(const file of [db,anchor]){
    const bytes=readFileSync(file);
    assert.equal(bytes.includes('secret-marker'),false);
    assert.equal(bytes.includes(binding),false);
  }
});

test('VTS missing files, hardlinks, replacement, edited events and matching database rollback all block recovery',t=>{
  for(const mutation of ['missing','truncated','linked','replacement','edited','rolled-back','anchor-missing','anchor-linked','anchor-cut','extra']){
    const {dir,db,anchor,ledger}=fixture(t),copy=join(dir,'copy');
    const original=readFileSync(db);
    ledger.reserve(buy,at);ledger.close();
    if(mutation==='missing')rmSync(db);
    if(mutation==='truncated')truncateSync(db);
    if(mutation==='linked')linkSync(db,copy);
    if(mutation==='replacement'){renameSync(db,copy);copyFileSync(copy,db);}
    if(mutation==='rolled-back')writeFileSync(db,original);
    if(mutation==='edited'){
      const raw=new DatabaseSync(db);
      try{raw.exec("UPDATE events SET payload=replace(payload,'70000','60000')");}finally{raw.close();}
    }
    if(mutation==='anchor-missing')rmSync(anchor);
    if(mutation==='anchor-linked')linkSync(anchor,copy);
    if(mutation==='anchor-cut')truncateSync(anchor,65);
    if(mutation==='extra')writeFileSync(join(dir,'vts-ledger','other'),'unknown');
    blocked(()=>openVtsLedger(dir,binding));
  }
});

const childSource=`
  const [url,dir,mode,id]=process.argv.slice(1);
  const {openVtsLedger}=await import(url);
  const at=new Date('2026-12-04T02:04:00Z');
  try{
    const ledger=openVtsLedger(dir,'a'.repeat(64));
    if(mode==='cancel')ledger.claimCancel(id,at);
    else ledger.reserve({symbol:'005930',side:'buy',shares:4,limitKrw:70000,initialShares:0,checkedAt:at.toISOString()},at);
    process.exit(73);
  }catch(error){process.exit(error.code==='duplicate'?74:75);}
`;
const childArgs=(dir,mode,id='')=>['--input-type=module','-e',childSource,moduleURL,dir,mode,id];
function race(dir,mode,id){
  return Promise.all(Array.from({length:4},()=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,childArgs(dir,mode,id),{windowsHide:true,stdio:'ignore',timeout:15000});
    child.once('error',reject);child.once('exit',resolve);
  })));
}

test('VTS competing processes and abrupt exit authorize at most one reservation or cancellation',async t=>{
  const {dir,ledger}=fixture(t);
  const results=await race(dir,'reserve');
  assert.equal(results.filter(code=>code===73).length,1);
  assert.equal(ledger.inspect(at).dayCount,1);
  assert.equal(ledger.inspect(at).pending.ref,null);
  const retry=spawnSync(process.execPath,childArgs(dir,'reserve'),{windowsHide:true,stdio:'ignore',timeout:15000});
  assert.equal(retry.status,74);
  const second=fixture(t),order=second.ledger.reserve(buy,at);
  second.ledger.accept(order.id,ref,at);second.ledger.observe(order.id,counts(1),at);
  const cancellation=await race(second.dir,'cancel',order.id);
  assert.equal(cancellation.filter(code=>code===73).length,1);
  assert.equal(second.ledger.inspect(at).pending.cancelClaimed,true);
  blocked(()=>second.ledger.claimCancel(order.id,at),'duplicate');
});
