import test from 'node:test';
import assert from 'node:assert/strict';
import {projectReview} from '../lib/astra-review-card.js';
import {grokReport} from '../lib/stock-desk-export.js';
import {approvals} from '../lib/stock-desk-auth.js';
import {candidate,evaluate,sendOnce} from '../lib/stock-live-desk.js';
import {localBroker} from '../lib/stock-desk-broker.js';
const plan={version:1,state:'plan-only',liveOrdersEnabled:false,market:'KRX-cash-stocks-only',
  capitalKrw:10000000,perStockKrw:1000000,perSectorKrw:2500000,
  stopNewPurchasesKrw:{daily:100000,weekly:500000,cumulative:1000000}};
const at='2026-12-28T00:42:00.000Z',now=new Date(at);
const view=projectReview({kind:'astra-simulation',model:'gpt-6.3-astra',at,
  rows:[{symbol:'005930',name:'<script>bad</script>',side:'buy',shares:2,price:70000,phase:'candidate'}]});
const snapshot={view,eligible:{'005930':{market:'KOSPI',sector:'test'}}};
const id=view.rows[0].id,row=candidate(snapshot,id,now);
const fresh=()=>({orders:[],equity:10000000,limits:{}});
const quote=async()=>({price:70000,sector:'test'});
const account={cano:'12345678',product:'01'};
test('paper report cannot carry executable HTML, account or order fields',()=>{
  const html=grokReport({...view,account});
  assert.doesNotMatch(html,/<script|12345678|button|\/desk|orderNo|shares/);
  assert.match(html,/&lt;script&gt;/);
});
test('reject expired, changed, foreign or unconfirmed rows',()=>{
  assert.throws(()=>candidate(snapshot,id,new Date(+now+300000)));
  assert.throws(()=>candidate(snapshot,'wrong',now));
  assert.throws(()=>candidate({...snapshot,eligible:{'005930':{market:'NYSE',sector:'other'}}},id,now));
  const changed=structuredClone(snapshot);
  changed.view.rows[0].price++;
  assert.throws(()=>candidate(changed,id,now));
});
test('passkey bound to key, challenge, account, intent and 30 seconds, single consumption',async()=>{
  let time=0;
  const a=approvals({generateAuthenticationOptions:async()=>({challenge:'one'}),
    verifyAuthenticationResponse:async opts=>{
      assert.equal(opts.requireUserVerification,true);assert.equal(opts.expectedChallenge,'one');
      assert.equal(opts.expectedOrigin,'http://localhost:31847');
      return {verified:true,authenticationInfo:{newCounter:1}};
    }},()=>time);
  const key={id:'abc',publicKey:'AA',counter:0};
  const issue=async()=>{await a.options(key,id,'a');await a.verify(key,id,'a',{id:'abc'});};
  assert.throws(()=>a.consume(id,'a'));
  await issue();assert.throws(()=>a.consume(id,'b'));
  await issue();assert.throws(()=>a.consume('changed','a'));
  await issue();time=30000;assert.throws(()=>a.consume(id,'a'));
  await issue();a.consume(id,'a');assert.throws(()=>a.consume(id,'a'));
  await assert.rejects(a.verify(key,id,'a',{id:'abc'}));
});
test('loss latches, drift, oversized purchases, sales of unrelated holdings block',async()=>{
  for(const [period,loss] of Object.entries(plan.stopNewPurchasesKrw)){
    const s=fresh();
    assert.equal(await evaluate(s,plan,row,quote),true);
    s.limits[period].base+=loss;
    assert.equal(await evaluate(s,plan,row,quote),false);
    s.limits[period].base-=loss;
    assert.equal(await evaluate(s,plan,row,quote),false);
  }
  assert.equal(await evaluate(fresh(),plan,{...row,shares:20},quote),false);
  assert.equal(await evaluate(fresh(),plan,{...row,side:'sell'},quote),false);
  await assert.rejects(evaluate(fresh(),plan,row,async()=>({price:65000,sector:'test'})));
});
test('reserve before transport and never resend after ambiguous reply',async()=>{
  const state=fresh();
  let disk,posts=0;
  const broker={account,request:async req=>{
    if(req.method==='GET')return {rt_cd:'0',output:{nrcvb_buy_amt:'200000',nrcvb_buy_qty:'2'}};
    assert.equal(disk.orders[0].id,id);posts++;throw Error('timeout');
  }};
  const args={row,state,broker,guard:async()=>{},save:async s=>{disk=structuredClone(s);}};
  await assert.rejects(sendOnce(args));await assert.rejects(sendOnce({...args,state:disk}));
  assert.equal(posts,1);
});
test('mocked KIS host, redirects, order side, durable receipt, no retries',async()=>{
  let posts=0;
  const broker=localBroker({mode:'real',account:account.cano,product:'01',appKey:'dummy',appSecret:'dummy'},async(url,opts)=>{
    assert.equal(new URL(url).origin,'https://openapi.koreainvestment.com:9443');
    assert.equal(opts.redirect,'error');
    if(String(url).endsWith('/tokenP'))return Response.json({access_token:'dummy'});
    const headers={tr_id:opts.headers.tr_id};
    if(opts.method==='GET')return Response.json({rt_cd:'0',output:{nrcvb_buy_amt:'200000',nrcvb_buy_qty:'2'}},{headers});
    posts++;assert.equal(headers.tr_id,'TTTC0012U');
    assert.equal(JSON.parse(opts.body).ORD_DVSN,'00');
    return Response.json({rt_cd:'0',output:{ODNO:'123'}},{headers});
  });
  const state=fresh(),args={state,row,broker,guard:async()=>{},save:async()=>{}};
  await sendOnce(args);assert.equal(state.orders[0].orderNo,'0000000123');
  await assert.rejects(sendOnce(args));assert.equal(posts,1);
});
