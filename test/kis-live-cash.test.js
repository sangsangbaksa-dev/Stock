import test from 'node:test';
import assert from 'node:assert/strict';
import {submitCash} from '../lib/kis-live-cash.js';

const account={cano:'12345678',product:'01'};
const order={account,side:'buy',symbol:'005930',price:70000,shares:2};
const cash={nrcvb_buy_amt:'140000',nrcvb_buy_qty:'2'};
const stock={pdno:'005930',ord_psbl_qty:'2',cblc_qty:'2'};
const path='/uapi/domestic-stock/v1/trading/';
const ok=output=>({rt_cd:'0',output});
function mock(get,post=ok({ODNO:'0000000123'})){
  const calls=[];
  return {calls,request:async options=>{
    calls.push(options);
    const result=options.method==='GET'?get:post;
    if(result instanceof Error)throw result;
    return result;
  }};
}
for(const side of ['buy','sell'])test('single KRX limit '+side+' after cash or holdings check',async()=>{
  const buy=side==='buy';
  const {calls,request}=mock(ok(buy?cash:[stock]));
  assert.deepEqual(await submitCash({...order,side,request}),{orderNo:'0000000123'});
  const common={CANO:account.cano,ACNT_PRDT_CD:'01',PDNO:order.symbol};
  assert.deepEqual(calls,[
    {method:'GET',tr:buy?'TTTC8908R':'TTTC8408R',path:path+(buy?'inquire-psbl-order':'inquire-psbl-sell'),
      params:buy?{...common,ORD_DVSN:'01',ORD_UNPR:'70000',OVRS_ICLD_YN:'N',CMA_EVLU_AMT_ICLD_YN:'N'}:common},
    {method:'POST',tr:buy?'TTTC0012U':'TTTC0011U',path:path+'order-cash',
      params:{...common,ORD_DVSN:'00',ORD_UNPR:'70000',ORD_QTY:'2',EXCG_ID_DVSN_CD:'KRX',
        SLL_TYPE:buy?'':'01',CNDT_PRIC:''}}
  ]);
});
test('invalid intent never sends a request',async()=>{
  const {calls,request}=mock(ok(cash));
  for(const patch of [{price:70001},{price:0},{shares:1.5},{shares:15},{shares:-1},{symbol:'AAPL'},
    {side:'short'},{account:{...account,product:'03'}},{account:null}]){
    await assert.rejects(submitCash({...order,...patch,request}),/KIS_CASH_BLOCKED/);
  }
  assert.equal(calls.length,0);
});
test('no purchase using credit, ambiguous records or partial data',async()=>{
  for(const get of [ok({...cash,nrcvb_buy_amt:'139999',max_buy_amt:'999999'}),
    ok({...cash,nrcvb_buy_qty:'1',max_buy_qty:'10'}),ok([cash,cash]),ok({}),ok({...cash,nrcvb_buy_qty:'2.5'}),
    {...ok(cash),tr_cont:'F'},ok({...cash,pdno:'000660'}),{rt_cd:'1',output:cash},new Error('sensitive')]){
    const {calls,request}=mock(get);
    await assert.rejects(submitCash({...order,request}),{message:'KIS_CASH_BLOCKED'});
    assert.deepEqual(calls.map(x=>x.method),['GET']);
  }
});
test('no sale of mismatched, unavailable or insufficient holdings',async()=>{
  for(const patch of [{pdno:'000660'},{ord_psbl_qty:'1'},{cblc_qty:'1'},{ord_psbl_qty:null}]){
    const {calls,request}=mock(ok({...stock,...patch}));
    await assert.rejects(submitCash({...order,side:'sell',request}),/KIS_CASH_BLOCKED/);
    assert.equal(calls.length,1);
  }
});
test('lost, failed or ambiguous acknowledgements never retry or leak details',async()=>{
  for(const post of [new Error('sensitive'),null,ok({ODNO:'0'}),ok({ODNO:'1',odno:'2'}),
    {rt_cd:'1',output:{ODNO:'1'}}]){
    const {calls,request}=mock(ok(cash),post);
    await assert.rejects(submitCash({...order,request}),{message:'KIS_CASH_UNCONFIRMED'});
    assert.deepEqual(calls.map(x=>x.method),['GET','POST']);
  }
});

test('SOR 단일 고가주 매수 상한은 120만원이고 복수 수량에는 기본 한도를 유지한다',async()=>{
  const {request,calls}=mock(ok({nrcvb_buy_amt:'2000000',nrcvb_buy_qty:'2'}));
  const buy={...order,route:'SOR',shares:1,price:1200000,request};
  await submitCash(buy);
  await assert.rejects(submitCash({...buy,price:1201000}),/KIS_CASH_BLOCKED/);
  await assert.rejects(submitCash({...buy,shares:2,price:600000}),/KIS_CASH_BLOCKED/);
  assert.equal(calls.length,2);
});
