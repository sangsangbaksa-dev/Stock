import assert from 'node:assert/strict';
import test from 'node:test';
import {privateHistoryConfig,privateInputHistory} from '../lib/private-input-history.js';

const origin='https://stock-market-desk-phi.vercel.app',supabase='https://abcdefghijklmnopqrst.supabase.co';
const config=()=>({origin:supabase,key:'server-only'});
const sender=async(method='GET',opts={},rows=[],settings=config)=>{
  const upstream=[];
  const handler=privateInputHistory({config:settings,fetcher:async(url,init)=>{
    upstream.push({url,init});return Response.json(rows.shift()??[]);
  }});
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(v){this.code=v;return this;},json(v){this.body=v;return this;}};
  await handler({method,url:'/api/input-history',...opts,headers:{host:new URL(origin).host,origin,
    'content-type':'application/json','sec-fetch-site':'same-origin',...opts.headers}},res);
  return {res,upstream};
};
const token='6147ff98-c47f-4d5a-8aeb-b2f176f6d081',data={id:3,kind:'human-guide',body:'긴급 관찰만',created_at:'2026-12-08T07:20:00Z'};
test('configuration is closed outside the authorized production switch',()=>{
  assert.equal(privateHistoryConfig({}),null);
  const env={VERCEL_ENV:'production',MARKET_DESK_HISTORY_ENABLED:'true',MARKET_DESK_SUPABASE_URL:supabase,MARKET_DESK_SUPABASE_SECRET:'sb_secret_placeholder-only'};
  assert.ok(privateHistoryConfig(env));
  assert.equal(privateHistoryConfig({...env,VERCEL_ENV:'preview'}),null);
  assert.equal(privateHistoryConfig({...env,MARKET_DESK_SUPABASE_URL:supabase+'.example.com'}),null);
  assert.equal(privateHistoryConfig({...env,MARKET_DESK_SUPABASE_SECRET:'sb_publishable_example'}),null);
});
test('restricts canonical host and cross-site writes; disabled API does not attempt a fetch',async()=>{
  for(const [method,opts,expected] of [
    ['GET',{headers:{host:'unverified.example.com'}},404],
    ['POST',{headers:{origin:'https://outside.test'}},403],
    ['DELETE',{headers:{'sec-fetch-site':'cross-site'}},403],
    ['GET',{url:'/api/input-history?before=1%2Cor(id.gt.0)'},400],
    ['POST',{body:{body:'hidden\u0000',requestId:token}},400],
  ]){
    const {res,upstream}=await sender(method,opts);
    assert.equal(res.code,expected);assert.equal(upstream.length,0);
  }
  const disabled=await sender('GET',{},[],()=>null);assert.equal(disabled.res.code,503);assert.equal(disabled.upstream.length,0);
});
test('append, retry, page and delete use only the human-guide namespace',async()=>{
  const fresh=await sender('POST',{body:{body:data.body,requestId:token}},[[data]]);
  assert.equal(fresh.res.code,201);assert.deepEqual(fresh.res.body.record,{id:'3',body:data.body,createdAt:data.created_at});
  assert.equal(fresh.res.headers['Cache-Control'],'private, no-store');
  assert.equal(fresh.upstream[0].init.headers.apikey,'server-only');
  assert.equal(JSON.parse(fresh.upstream[0].init.body).kind,'human-guide');
  const retry=await sender('POST',{body:{body:data.body,requestId:token}},[[],[data]]);
  assert.equal(retry.res.code,200);
  assert.equal(retry.upstream[1].url.searchParams.get('request_id'),'eq.'+token);
  const different=await sender('POST',{body:{body:'new text',requestId:token}},[[],[data]]);
  assert.equal(different.res.code,409);
  const page=await sender('GET',{url:'/api/input-history?before=30'},[Array.from({length:26},(_,i)=>({...data,id:29-i}))]);
  assert.equal(page.res.body.records.length,25);assert.equal(page.res.body.before,'5');
  assert.equal(page.upstream[0].url.searchParams.get('id'),'lt.30');
  const del=await sender('DELETE',{body:{id:'3'}},[[{id:3}]]);
  assert.deepEqual(del.res.body,{deleted:true});
  assert.equal(del.upstream[0].url.searchParams.get('kind'),'eq.human-guide');
  assert.equal(del.upstream[0].url.searchParams.get('id'),'eq.3');
});
