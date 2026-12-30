import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHandler} from '../lib/astra-review-handler.js';
import {makeReview,publishReview} from '../lib/astra-review-card.js';
import {newSimulation,simulate} from '../lib/stock-astra-paper.js';
import {model} from '../lib/stock-astra-review.js';

const plan={version:1,state:'plan-only',liveOrdersEnabled:false,market:'KRX-cash-stocks-only',
  capitalKrw:10000000,perStockKrw:1000000,perSectorKrw:2500000,
  stopNewPurchasesKrw:{daily:100000,weekly:500000,cumulative:1000000}};
const quotes={'900001':{name:'가상',sector:'test',price:100000,bars:Array(20).fill({c:90000})}};
const time=Date.parse('2026-12-28T00:42:00Z');
const tick=(book,n,side)=>simulate(book,plan,quotes,{'900001':800},{model,decisions:{'900001':side}},new Date(time+n*1800000).toISOString());
const buy=tick(newSimulation(plan),0,'buy');
const card=makeReview(buy,quotes);
const ack={action:'acknowledge-simulation',id:card.rows[0].id};
test('buy, fill, sell, fill and hold projections',()=>{
  assert.equal(card.rows[0].phase,'candidate');
  const bought=tick(buy,1,'buy'),sell=tick(bought,48,'sell'),sold=tick(sell,49,'sell');
  assert.equal(makeReview(tick(bought,2,'sell'),quotes).rows[0].phase,'blocked');
  assert.equal(makeReview(bought,quotes).rows[0].phase,'simulated');
  assert.equal(makeReview(sell,quotes).rows[0].phase,'candidate');
  assert.equal(makeReview(sold,quotes).rows[0].side,'sell');
  assert.equal(makeReview(tick(sold,50,'hold'),quotes).rows[0].phase,'hold');
  assert.throws(()=>makeReview({...buy,simulation:false},quotes));
});
function fixture(age=0){
  let record=null,rev=0;
  const blob={read:async()=>record,write:async(_,value,etag)=>{
    if(etag!==(record?.etag??null))return null;
    record={value,etag:++rev};return rev;
  }};
  const handler=reviewHandler({owner:c=>c==='owner',origin:'https://desk',blob,now:()=>time+age});
  const request=async(body,headers={})=>{
    let status;
    return handler({method:body?'POST':'GET',body,headers:{origin:'https://desk',cookie:'owner','content-type':'application/json',...headers}},
      {setHeader(){},status(n){status=n;return this;},json(v){assert.equal(v.submission,false);return {status,...v};}});
  };
  return {blob,request};
}
test('owner only, same origin, exact payload',async()=>{
  const {blob,request}=fixture();
  assert.equal((await request()).state,'waiting');
  await publishReview(blob,{...card,secret:'omit'});
  assert.equal((await request()).data.secret,undefined);
  assert.equal((await request(null,{cookie:''})).status,401);
  assert.equal((await request(ack,{cookie:''})).status,401);
  assert.equal((await request(ack,{origin:'https://else'})).status,403);
  assert.equal((await request({...ack,shares:100})).status,400);
  assert.equal((await request({...ack,id:'other'})).status,409);
});
test('parallel and replay ack cannot duplicate or reset',async()=>{
  const {blob,request}=fixture();
  await publishReview(blob,card);
  assert.deepEqual((await Promise.all([request(ack),request(ack)])).map(x=>x.status).sort(),[200,409]);
  await publishReview(blob,card);
  assert.deepEqual((await request()).reviewed,[ack.id]);
  assert.equal((await request(ack)).status,409);
});
test('future and expired timestamps fail closed',async()=>{
  for(const age of [-1,300000]){
    const {blob,request}=fixture(age);
    await publishReview(blob,card);
    assert.equal((await request(ack)).status,409);
  }
});

test('simulated UI displays candidate, acknowledges once and clears on hide',async t=>{
  const {blob,request}=fixture();
  await publishReview(blob,card);
  class Element {
    children=[];
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    setAttribute(key,value){this[key]=value;}
  }
  const panel=new Element(),status=new Element(),events={},posts=[];
  function mock(key,value){
    const saved=Object.getOwnPropertyDescriptor(globalThis,key);
    globalThis[key]=value;
    t.after(()=>{if(saved)Object.defineProperty(globalThis,key,saved);else delete globalThis[key];});
  }
  mock('window',{addEventListener:(name,fn)=>{events[name]=fn;}});
  mock('document',{...window,createElement:()=>new Element(),querySelector:s=>s==='#astra-content'?panel:status});
  mock('setInterval',()=>{});
  mock('fetch',async(url,options)=>{
    assert.equal(url,'/api/astra-review');
    const body=options.body&&JSON.parse(options.body);
    if(body)posts.push(body);
    const result=await request(body);
    return Response.json(result,{status:result.status});
  });
  await import('../public/astra-review.js');
  await new Promise(resolve=>setImmediate(resolve));
  const last=()=>panel.children[0].children.at(-1);
  assert.equal(last().textContent,'GO!');
  await last().onclick();
  assert.deepEqual(posts,[ack]);
  assert.equal(last().textContent,'검토 완료');
  events.pagehide();
  assert.equal(panel.children.length,0);
});
