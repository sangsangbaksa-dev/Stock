import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeOfficeDesktopConnector} from '../scripts/krx-office-desktop.mjs';
import {readOfficePresenceReceipt} from '../lib/office-presence.js';

test('a failed refresh does not replay an arrival; confirmed removal does reset the baseline',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'office-refresh-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const path=join(folder,'last-arrival.json'),uri='market-desk://office/latest-arrival';
  const receipt={schema:1,kind:'office-lobby-arrival',at:'2026-01-01T00:00:00.000Z',source:'local',message:'fixture'};
  const put=()=>writeFile(path,JSON.stringify(receipt));
  await put();
  const notices=[];
  let fail=false;
  const c=makeOfficeDesktopConnector({readLatest:async()=>{
    if(fail)throw Object.assign(new Error('fixture'),{code:'EIO'});
    return readOfficePresenceReceipt(folder,{strict:true});
  },notify:x=>notices.push(x.params.uri)});
  await c.message({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25'}});
  await c.message({jsonrpc:'2.0',method:'notifications/initialized'});
  await c.message({jsonrpc:'2.0',id:2,method:'resources/subscribe',params:{uri}});
  fail=true;await c.refresh();fail=false;await c.refresh();
  await writeFile(path,'{}');await c.refresh();await put();await c.refresh();
  assert.deepEqual(notices,[]);
  receipt.at='2026-01-01T01:00:00.000Z';await put();await c.refresh();await c.refresh();
  assert.deepEqual(notices,[uri]);
  await rm(path);await c.refresh();await c.refresh();assert.deepEqual(notices,[uri,uri]);
  await put();await c.refresh();assert.deepEqual(notices,[uri,uri,uri]);
});

test('in-flight poll cannot replay an old receipt after resubscription',async()=>{
  const uri='market-desk://office/latest-arrival',notices=[];
  let read=async()=>({at:'first'});
  const c=makeOfficeDesktopConnector({readLatest:()=>read(),notify:x=>notices.push(x)});
  const msg=(method,params)=>c.message({jsonrpc:'2.0',id:1,method,params});
  await msg('initialize',{protocolVersion:'2025-11-25'});
  await c.message({jsonrpc:'2.0',method:'notifications/initialized'});
  await msg('resources/subscribe',{uri});
  let release;
  read=()=>new Promise(resolve=>{release=resolve;});
  const pending=c.refresh();
  await msg('resources/unsubscribe',{uri});
  read=async()=>({at:'latest'});
  await msg('resources/subscribe',{uri});
  release({at:'first'});await pending;await c.refresh();
  assert.equal(notices.length,0);
  read=async()=>({at:'new'});await c.refresh();assert.equal(notices.length,1);
});
