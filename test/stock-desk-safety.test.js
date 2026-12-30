import test from 'node:test';
import assert from 'node:assert/strict';
import {projectReview} from '../lib/astra-review-card.js';
import {candidate,evaluate,sendOnce,settle} from '../lib/stock-live-desk.js';
import {localBroker} from '../lib/stock-desk-broker.js';

const plan={version:1,state:'plan-only',liveOrdersEnabled:false,market:'KRX-cash-stocks-only',
  capitalKrw:10000000,perStockKrw:1000000,perSectorKrw:2500000,
  stopNewPurchasesKrw:{daily:100000,weekly:500000,cumulative:1000000}};
const date=(time='09:42:00',day='2026-12-28')=>new Date(day+'T'+time+'+09:00');
const account={cano:'00000000',product:'01'};
const offer={name:'가상 종목',symbol:'900001',phase:'candidate',side:'buy',price:100000,shares:8};
function decision(at=date(),now=at,fields={}){
  const view=projectReview({kind:'astra-simulation',model:'gpt-6.3-astra',at:at.toISOString(),rows:[{...offer,...fields}]});
  const eligible={[offer.symbol]:{market:'KOSDAQ',sector:'A'}};
  return candidate({view,eligible},view.rows[0].id,now);
}
const row=decision();
const book=(...orders)=>({orders,equity:plan.capitalKrw,limits:{}});
const quote=async()=>({price:offer.price,sector:'A'});
const trade=(symbol,filled,side='buy')=>({symbol,shares:filled,side,fill:{filled,amount:filled*offer.price}});

test('desk validates Seoul opening, cutoff, weekdays, start date and exact decision lifetime',()=>{
  assert.equal(decision(date('09:00:00')).day,'2026-12-28');
  assert.equal(decision(date('15:09:59')).side,'buy');
  for(const d of [date('08:59:59'),date('15:10:00'),date('09:42:00','2026-12-24'),
    date('09:42:00','2027-01-02'),date('09:42:00','2027-01-03')])assert.throws(()=>decision(d));
  assert.equal(decision(date(),new Date(+date()+299999)).id,row.id);
  for(const ms of [-1,300000])assert.throws(()=>decision(date(),new Date(+date()+ms)));
  for(const fields of [{phase:'simulated'},{phase:'blocked',shares:0},{phase:'hold',side:'hold',shares:0}])
    assert.throws(()=>decision(date(),date(),fields));
});

test('desk blocks excessive drift, changed sectors, inconsistent ledgers and unfinished orders',async()=>{
  for(const price of [98999,101001])await assert.rejects(evaluate(book(),plan,row,async()=>({price,sector:'A'})));
  await assert.rejects(evaluate(book(),plan,row,async()=>({price:row.price,sector:'B'})));
  for(const history of [[{orderNo:'1'}],[trade(row.symbol,1,'sell')],[{...trade('900005',2),shares:1}],
    [{...trade('900005',1),id:row.id}],[{...trade('900005',1),fill:{filled:1,amount:-1}}]]){
    let queries=0;
    await assert.rejects(evaluate(book(...history),plan,row,async()=>{queries++;return quote();}));
    assert.equal(queries,0);
  }
});

test('desk requires cash for costs, rejects double purchases and enforces aggregate sector exposure',async()=>{
  const previous=[trade('900002',10),trade('900003',8)];
  assert.equal(await evaluate(book(...previous),plan,row,quote),false);
  assert.equal(await evaluate(book(...previous),plan,{...row,shares:7},quote),true);
  assert.equal(await evaluate(book(trade(row.symbol,1)),plan,row,quote),false);
  const small={...plan,capitalKrw:1000000,perSectorKrw:1000000};
  assert.equal(await evaluate({orders:[],limits:{},equity:small.capitalKrw},small,{...row,shares:10},quote),false);
});

test('sales after a loss stop are limited to net confirmed fills in this desk',async()=>{
  const partial={...trade(row.symbol,5),shares:8};
  const state=book(partial,trade(row.symbol,2,'sell'));
  const sell=decision(date(),date(),{side:'sell',shares:3});
  await evaluate(state,plan,sell,quote);
  state.limits.cumulative.stop=true;
  assert.equal(await evaluate(state,plan,sell,quote),true);
  assert.equal(await evaluate(state,plan,{...sell,shares:4},quote),false);
  assert.equal(await evaluate(state,plan,{...sell,symbol:'900002'},quote),false);
  assert.equal(await evaluate(state,plan,{...row,symbol:'900002'},quote),false);
});

test('daily and weekly stops reset separately on Seoul boundaries, cumulative stop survives',async()=>{
  const state=book();
  await evaluate(state,plan,row,quote);
  for(const h of Object.values(state.limits))h.stop=true;
  const next=decision(date('09:42:00','2026-12-29'));
  assert.equal(await evaluate(state,plan,next,quote),false);
  assert.equal(state.limits.daily.stop,false);
  assert.equal(state.limits.weekly.stop,true);
  const monday=decision(date('09:42:00','2027-01-04'));
  assert.equal(await evaluate(state,plan,monday,quote),false);
  assert.equal(state.limits.weekly.stop,false);
  assert.equal(state.limits.cumulative.stop,true);
});

test('mocked KIS quotes reject suspended, VI, mismatched or malformed instruments',async()=>{
  const config={mode:'real',account:account.cano,product:'01',appKey:'dummy',appSecret:'dummy'};
  for(const change of [{temp_stop_yn:'Y'},{vi_cls_code:'Y'},{stck_shrn_iscd:'900002'},{stck_prpr:'0'}]){
    const calls=[];
    const broker=localBroker(config,async(url,opts)=>{
      calls.push(new URL(url).pathname);
      if(calls.length===1)return Response.json({access_token:'fake'});
      const output={stck_shrn_iscd:row.symbol,stck_prpr:'100000',bstp_kor_isnm:'A',temp_stop_yn:'N',vi_cls_code:'N',...change};
      return Response.json({rt_cd:'0',output},{headers:{tr_id:opts.headers.tr_id}});
    });
    await assert.rejects(broker.quote(row.symbol));
    assert.deepEqual(calls,['/oauth2/tokenP','/uapi/domestic-stock/v1/quotations/inquire-price']);
  }
});

test('preflight, reservation failure or expiry at either guard prevents all order POSTs',async()=>{
  for(const fail of ['cash','first','save','second']){
    let checks=0,writes=0,posts=0;
    const state=book();
    const broker={account,request:async req=>{
      if(req.method!=='GET'){posts++;throw Error('unexpected order');}
      return {rt_cd:'0',output:{nrcvb_buy_amt:fail==='cash'?'799999':'800000',nrcvb_buy_qty:'8'}};
    }};
    const guard=async()=>{if((++checks===1?'first':'second')===fail)throw Error('expired');};
    const save=async()=>{writes++;if(fail==='save')throw Error('disk unavailable');};
    await assert.rejects(sendOnce({state,row,broker,guard,save}));
    assert.equal(posts,0);
    assert.equal(writes,['save','second'].includes(fail)?1:0);
    assert.equal(checks,{cash:0,first:1,save:1,second:2}[fail]);
  }
});

test('an unconfirmed receipt cannot settle or start another order, closed trades are not fetched again',async()=>{
  let calls=0;
  const broker={account,request:async()=>{calls++;throw Error('unexpected');}};
  const state=book({...row});
  await assert.rejects(settle(state,broker,date()));
  await assert.rejects(sendOnce({state,broker,row:{...row,id:'different'},save:async()=>{},guard:async()=>{}}));
  await settle(book(trade(row.symbol,3)),broker,date());
  assert.equal(calls,0);
});

test('confirmed sell reservation survives a lost receipt write without reopening the order',async()=>{
  const sell=decision(date(),date(),{side:'sell',shares:2});
  const state=book(trade(row.symbol,2));
  assert.equal(await evaluate(state,plan,sell,quote),true);
  const calls=[];
  let disk;
  const broker={account,request:async req=>{
    calls.push(req.tr);
    if(req.method==='GET')return {rt_cd:'0',output:{pdno:sell.symbol,cblc_qty:'2',ord_psbl_qty:'2'}};
    return {rt_cd:'0',output:{ODNO:'456'}};
  }};
  const save=async value=>{
    if(disk)throw Error('receipt write failed');
    disk=structuredClone(value);
  };
  const args={state,row:sell,broker,save,guard:async()=>{}};
  await assert.rejects(sendOnce(args),/receipt write failed/);
  assert.equal(disk.orders.at(-1).id,sell.id);
  assert.equal(disk.orders.at(-1).orderNo,undefined);
  await assert.rejects(sendOnce({...args,state:disk}));
  assert.deepEqual(calls,['TTTC8408R','TTTC0011U']);
});

test('outstanding or paginated fills leave the order unresolved until one conclusive reconciliation',async()=>{
  const order={...row,orderNo:'0000000123'};
  const state=book(order);
  const outcome={ord_dt:'20261228',odno:order.orderNo,orgn_odno:'0',pdno:order.symbol,sll_buy_dvsn_cd:'02',
    ord_dvsn_cd:'00',ord_qty:'8',ord_unpr:'100000',excg_id_dvsn_cd:'KRX',tot_ccld_qty:'3',
    tot_ccld_amt:'300000',rmn_qty:'5',cnc_cfrm_qty:'0',rjct_qty:'0',cncl_yn:'N'};
  const result={rt_cd:'0',tr_cont:'D',output1:[outcome],output2:{tot_ord_qty:'8',tot_ccld_qty:'3',tot_ccld_amt:'300000'}};
  const broker={account,request:async({method,tr})=>{
    assert.equal(method,'GET');assert.equal(tr,'TTTC0081R');return result;
  }};
  await assert.rejects(settle(state,broker,date()));
  assert.equal(order.fill,undefined);
  Object.assign(outcome,{rmn_qty:'0',cnc_cfrm_qty:'5',cncl_yn:'Y'});
  result.tr_cont='M';
  await assert.rejects(settle(state,broker,date()));
  assert.equal(order.fill,undefined);
  result.tr_cont='E';
  await settle(state,broker,date());
  assert.deepEqual(order.fill,{filled:3,amount:300000});
});
