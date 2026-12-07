import test from 'node:test';
import assert from 'node:assert/strict';
import {makeOfficeDesktopConnector} from '../scripts/krx-office-desktop.mjs';

const uri='market-desk://office/latest-arrival';
const resourceMethods=['resources/read','resources/subscribe','resources/unsubscribe'];

async function fixture(){
  const notifications=[];
  let calls=0,latest=null,id=0;
  const connector=makeOfficeDesktopConnector({
    readLatest:async()=>{calls++;return latest;},
    notify:notification=>notifications.push(notification),
  });
  const request=(method,params)=>connector.message({jsonrpc:'2.0',id:++id,method,params});
  await request('initialize',{protocolVersion:'2025-11-25'});
  await connector.message({jsonrpc:'2.0',method:'notifications/initialized'});
  return {request,notifications,readCount:()=>calls,refresh:connector.refresh,setLatest:value=>{latest=value;}};
}

test('missing valid resource URIs differ from malformed request parameters without reflecting inputs',async()=>{
  const f=await fixture();
  for(const method of resourceMethods){
    for(const bad of [undefined,null,[],{},'not an object',{uri:3},{uri:''},{uri:'/relative'},{uri:'urn:x y'},
      {uri:'urn:x%4H'},{uri:'https://[not-an-ip]/'}]){
      const r=await f.request(method,bad);
      assert.deepEqual(r.error,{code:-32602,message:'Invalid resource URI'});
    }
    for(const unknown of ['market-desk://office/no-such-entry','urn:market-desk:fixture-no-resource',
      'file:///fixture/path-should-not-be-read','https://example.invalid/test%20path#fixture']){
      const r=await f.request(method,{uri:unknown});
      assert.deepEqual(r.error,{code:-32002,message:'Resource not found'});
    }
  }
  await f.refresh();
  assert.equal(f.readCount(),0,'unknown resources never reach the local reader');
  assert.deepEqual(f.notifications,[]);
});

test('an unsuccessful resource request does not interfere with the known subscription',async()=>{
  const f=await fixture();
  assert.deepEqual((await f.request('resources/subscribe',{uri,_meta:{}})).result,{});
  const before=f.readCount();
  assert.equal((await f.request('resources/unsubscribe',{uri:'urn:other:fixture'})).error.code,-32002);
  assert.equal((await f.request('resources/subscribe',{uri:null})).error.code,-32602);
  assert.equal(f.readCount(),before);
  const at='2026-12-07T00:00:55.000Z';
  f.setLatest({at,privateFixture:'not returned'});
  await f.refresh();
  assert.deepEqual(f.notifications,[{jsonrpc:'2.0',method:'notifications/resources/updated',params:{uri}}]);
  assert.deepEqual(JSON.parse((await f.request('resources/read',{uri})).result.contents[0].text),{recorded:true,at});
});
