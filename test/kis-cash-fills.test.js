import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcile} from '../lib/kis-cash-fills.js';

const account={cano:'00000000',product:'01'},now=new Date('2026-12-28T01:00:00Z');
const order={day:'2026-12-28',orderNo:'0000000123',side:'buy',symbol:'900001',shares:3,price:1000};
function read(row={},body={},intent=order){
  const result={ord_dt:'20261228',odno:order.orderNo,orgn_odno:'0000000000',pdno:order.symbol,
    sll_buy_dvsn_cd:'02',ord_dvsn_cd:'00',ord_qty:'3',ord_unpr:'1000',excg_id_dvsn_cd:'KRX',
    tot_ccld_qty:'3',tot_ccld_amt:'2999',rmn_qty:'0',cnc_cfrm_qty:'0',rjct_qty:'0',cncl_yn:'N',...row};
  return reconcile({account,order:intent,now,request:async({method,path,tr,params})=>{
    assert.equal(method,'GET');
    assert.equal(tr,'TTTC0081R');
    assert.equal(path,'/uapi/domestic-stock/v1/trading/inquire-daily-ccld');
    assert.equal(params.EXCG_ID_DVSN_CD,'KRX');
    assert.equal(params.INQR_DVSN_3,'01');
    assert.equal(params.ODNO,order.orderNo);
    assert.equal(params.SLL_BUY_DVSN_CD,intent.side==='buy'?'02':'01');
    const output2={tot_ord_qty:'3',tot_ccld_qty:result.tot_ccld_qty,tot_ccld_amt:result.tot_ccld_amt};
    return {rt_cd:'0',output1:[result],output2,...body};
  }});
}
test('cash reconciliation returns only confirmed execution totals',async()=>{
  assert.deepEqual(await read(),{filled:3,amount:2999});
  assert.deepEqual(await read({odno:'123'}),{filled:3,amount:2999});
  assert.deepEqual(await read({}, {}, {...order,orderNo:'123'}),{filled:3,amount:2999});
  assert.deepEqual(await read({sll_buy_dvsn_cd:'01',tot_ccld_amt:'3001'},{},{...order,side:'sell'}),{filled:3,amount:3001});
  assert.deepEqual(await read({tot_ccld_qty:'1',tot_ccld_amt:'999',cnc_cfrm_qty:'2',cncl_yn:'Y'}),{filled:1,amount:999});
  assert.deepEqual(await read({tot_ccld_qty:'0',tot_ccld_amt:'0',cnc_cfrm_qty:'3',cncl_yn:'Y'}),{filled:0,amount:0});
});
test('cash reconciliation rejects wrong identities, outstanding orders and inconsistent fills',async()=>{
  for(const row of [{ord_dt:'20261227'},{odno:'0000000124'},{pdno:'900002'},{sll_buy_dvsn_cd:'01'},
    {odno:'123.0'},{odno:'00000000123'},{odno:123},{ord_dvsn_cd:'01'},{ord_unpr:'999'},{ord_qty:'4'},{orgn_odno:'1'},{loan_dt:'20261228'},
    {excg_id_dvsn_cd:'NXT'},{tot_ccld_qty:'2',tot_ccld_amt:'2000',rmn_qty:'1'},
    {tot_ccld_qty:'2',tot_ccld_amt:'2000',cnc_cfrm_qty:'1'},{rjct_qty:'1'},{tot_ccld_amt:'3001'},
    {tot_ccld_amt:'0'},{cncl_cfrm_qty:'1'},{tot_ccld_qty:'3.0'}])await assert.rejects(read(row),/unconfirmed/);
});
test('cash reconciliation rejects stale dates, pages, missing or conflicting results',async()=>{
  for(const body of [{rt_cd:'1'},{tr_cont:'F'},{ctx_area_nk100:'next'},{output1:[]},{output1:[{},{}]},
    {output2:null},{output2:{tot_ord_qty:'3',tot_ccld_qty:'3',tot_ccld_amt:'3000'}}])
    await assert.rejects(read({},body),/unconfirmed/);
  for(const day of ['2026-12-29','2026-01-01','2026-11-31'])await assert.rejects(read({},{},{...order,day}),/unconfirmed/);
});
