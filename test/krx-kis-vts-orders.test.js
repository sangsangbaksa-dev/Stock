import test from 'node:test';
import assert from 'node:assert/strict';
import {createVtsOrderClient} from '../lib/krx-kis-vts-orders.js';
import {syntheticKisTransport} from '../lib/krx-kis-demo.js';

const env=Object.freeze({KIS_MODE:'paper',KIS_ACCOUNT_PRODUCT:'01',KIS_ACCOUNT_NO:'00000000',
  KIS_APP_KEY:'fixture-key',KIS_APP_SECRET:'fixture-secret'});
const start=Date.parse('2026-12-04T02:04:00Z'),stamp=n=>new Date(n).toISOString();
const kst=n=>stamp(n+9*3600000).slice(11,19).replaceAll(':','');
const buy={checkedAt:stamp(start-120000),symbol:'005930',side:'buy',shares:4,limitKrw:70000,initialShares:0};
const sell={...buy,side:'sell',initialShares:4};
const ref={branchNo:'12345',orderNo:'0000000101',orderedAt:stamp(start)};
const ok=(value,tr,cont='D')=>Response.json({rt_cd:'0',...value},{headers:{tr_id:tr,tr_cont:cont}});
const ack=(ms=start,no=ref.orderNo)=>({KRX_FWDG_ORD_ORGNO:ref.branchNo,ODNO:no,ORD_TMD:kst(ms)});
const account={CANO:env.KIS_ACCOUNT_NO,ACNT_PRDT_CD:'01'};
function row(fields={}){
  return {ord_dt:'20261204',ord_gno_brno:ref.branchNo,odno:ref.orderNo,orgn_odno:'',ord_dvsn_cd:'00',
    sll_buy_dvsn_cd:'02',pdno:'005930',ord_qty:'4',ord_unpr:'70000',ord_tmd:'110400',
    tot_ccld_qty:'1',tot_ccld_amt:'70000',cncl_cfrm_qty:'0',rmn_qty:'3',rjct_qty:'0',cncl_yn:'',loan_dt:'',
    excg_id_dvsn_cd:'KRX',...fields};
}
const inquiry=(r=row(),extra={})=>({output1:[r],
  output2:{tot_ord_qty:r.ord_qty,tot_ccld_qty:r.tot_ccld_qty,tot_ccld_amt:r.tot_ccld_amt},...extra});
function fixture(opts={}){
  const m={ms:start,delays:[],kinds:[],calls:[],reply:null};
  const spec={env,token:'fixture-token',now:()=>new Date(m.ms),pause:async ms=>{m.delays.push(ms);m.ms+=ms;},
    beforeRequest:async kind=>m.kinds.push(kind),
    fetcher:async (url,request)=>{
      const tr=request.headers.tr_id;
      m.calls.push({url,request,tr,at:m.ms});
      if(m.reply)return m.reply(tr);
      if(tr==='VTTC0081R')return ok(inquiry(),tr);
      if(tr==='VTTC8434R')return syntheticKisTransport('sell').fetcher(url,request);
      return ok({output:ack(m.ms,tr==='VTTC0013U'?'102':ref.orderNo)},tr);
    },...opts};
  m.client=createVtsOrderClient(spec);
  return m;
}
const fails=stage=>err=>{
  assert.equal(err.code,'KIS_VTS_ORDER_UNVERIFIED');
  assert.equal(err.stage,stage);
  assert.equal(err.cause,undefined);
  assert.doesNotMatch(err.stack+JSON.stringify(err),/fixture-|00000000|0000000101|12345|untrusted|provider-secret/);
  return true;
};

test('VTS cash submits are confined to the paper origin, regular KRX limits and one checked side',async()=>{
  const m=fixture(),origin='https://openapivts.koreainvestment.com:29443';
  const first=await m.client.submit({...buy,ORD_DVSN:'01',EXCG_ID_DVSN_CD:'NXT',url:'https://untrusted.invalid/'});
  assert.deepEqual(first,{...ref,orderedAt:stamp(start+1000)});
  await assert.rejects(m.client.submit({...buy,shares:1}),fails('submit'));
  m.reply=tr=>ok({output:ack(m.ms,'102')},tr);
  assert.deepEqual(await m.client.submit(sell),{...ref,orderNo:'0000000102',orderedAt:stamp(start+2000)});
  assert.deepEqual(m.kinds,['submit','submit']);
  assert.deepEqual(m.delays,[1100,1100]);
  assert.deepEqual(m.calls.map(c=>c.tr),['VTTC0012U','VTTC0011U']);
  for(const {url,request,tr} of m.calls){
    assert.equal(url.href,origin+'/uapi/domestic-stock/v1/trading/order-cash');
    assert.equal(request.method,'POST');
    assert.equal(request.redirect,'error');assert.equal(request.cache,'no-store');assert.equal(request.credentials,'omit');
    assert.ok(request.signal instanceof AbortSignal);
    assert.deepEqual(request.headers,{'content-type':'application/json; charset=utf-8',appkey:'fixture-key',
      appsecret:'fixture-secret',authorization:'Bearer fixture-token',custtype:'P',tr_id:tr,tr_cont:''});
    assert.deepEqual(JSON.parse(request.body),{...account,PDNO:'005930',ORD_QTY:'4',ORD_UNPR:'70000',
      EXCG_ID_DVSN_CD:'KRX',ORD_DVSN:'00',SLL_TYPE:tr==='VTTC0011U'?'01':'',CNDT_PRIC:''});
  }
});

test('missing guards and any real, partial or unsupported credentials fail before any request',()=>{
  assert.throws(()=>createVtsOrderClient(),fails('config'));
  for(const change of [{KIS_MODE:'real'},{KIS_MODE:undefined},{KIS_ACCOUNT_PRODUCT:'03'},{KIS_ACCOUNT_NO:'123'},
    {KIS_APP_KEY:''},{KIS_APP_SECRET:'provider-secret\n'}]){
    assert.throws(()=>fixture({env:{...env,...change}}),fails('config'));
  }
  for(const bad of [{token:'bad token'},{fetcher:null},{now:null},{pause:null},{beforeRequest:undefined}]){
    assert.throws(()=>fixture(bad),fails('config'));
  }
});

test('invalid quantity, time, price, side and overselling never enter the transport',async()=>{
  const m=fixture();
  for(const change of [{side:'open'},{shares:-1},{shares:0},{shares:11},{shares:8},{shares:1.5},
    {limitKrw:70001},{limitKrw:'70000'},{symbol:'005930&x'},{side:'sell',initialShares:3},{initialShares:undefined},
    {checkedAt:stamp(start-1800000)},{checkedAt:stamp(start+600000)}]){
    await assert.rejects(m.client.submit({...buy,...change}),fails('submit'));
  }
  assert.equal(m.calls.length,0);
});

test('one validated remainder can be cancelled once and only a subsequent inquiry confirms cancellation',async()=>{
  const m=fixture();
  await assert.rejects(m.client.cancel(buy,ref,3),fails('cancel'));
  assert.deepEqual(await m.client.inquire(buy,ref),
    {filledShares:1,filledAmountKrw:70000,cancelledShares:0,rejectedShares:0,remainingShares:3});
  const [first]=m.calls;
  assert.equal(first.request.method,'GET');assert.equal(first.request.body,undefined);
  assert.equal(first.url.origin,'https://openapivts.koreainvestment.com:29443');
  assert.equal(first.url.pathname,'/uapi/domestic-stock/v1/trading/inquire-daily-ccld');
  assert.deepEqual(Object.fromEntries(first.url.searchParams),{...account,INQR_STRT_DT:'20261204',INQR_END_DT:'20261204',
    SLL_BUY_DVSN_CD:'02',PDNO:'005930',ORD_GNO_BRNO:'12345',ODNO:ref.orderNo,CCLD_DVSN:'00',INQR_DVSN:'00',
    INQR_DVSN_1:'',INQR_DVSN_3:'01',EXCG_ID_DVSN_CD:'KRX',CTX_AREA_FK100:'',CTX_AREA_NK100:''});
  for(const [intent,id,n] of [[buy,ref,4],[sell,ref,3],[buy,{...ref,orderNo:'102'},3],[buy,ref,0]]){
    await assert.rejects(m.client.cancel(intent,id,n),fails('cancel'));
  }
  m.reply=tr=>ok({output:{krx_fwdg_ord_orgno:'12345',odno:'102',ord_tmd:kst(m.ms)}},tr);
  const cancel=await m.client.cancel(buy,ref,3);
  assert.deepEqual(cancel,{branchNo:'12345',orderNo:'0000000102',orderedAt:stamp(start+2000)});
  const [,posted]=m.calls;
  assert.equal(posted.url.href,'https://openapivts.koreainvestment.com:29443/uapi/domestic-stock/v1/trading/order-rvsecncl');
  assert.equal(posted.request.method,'POST');assert.equal(posted.tr,'VTTC0013U');
  assert.deepEqual(JSON.parse(posted.request.body),{...account,KRX_FWDG_ORD_ORGNO:'12345',ORGN_ODNO:ref.orderNo,
    ORD_DVSN:'00',RVSE_CNCL_DVSN_CD:'02',ORD_QTY:'3',ORD_UNPR:'70000',QTY_ALL_ORD_YN:'Y',EXCG_ID_DVSN_CD:'KRX'});
  m.reply=tr=>ok(inquiry(),tr);
  assert.equal((await m.client.inquire(buy,ref)).remainingShares,3);
  await assert.rejects(m.client.cancel(buy,ref,3),fails('cancel'));
  m.reply=tr=>ok(inquiry(row({cncl_yn:'Y',cncl_cfrm_qty:'3',rmn_qty:'0'})),tr);
  assert.deepEqual(await m.client.inquire(buy,ref),
    {filledShares:1,filledAmountKrw:70000,cancelledShares:3,rejectedShares:0,remainingShares:0});
  assert.deepEqual(m.kinds,['inquire','cancel','inquire','inquire']);
});

test('a stale, invalidated or already terminal inquiry cannot be used to cancel',async()=>{
  for(const mode of ['stale','failure','terminal','previous-day']){
    const m=fixture();
    await m.client.inquire(buy,ref);
    if(mode==='stale')m.ms+=14000;
    if(mode==='previous-day'){m.ms+=86400000;await m.client.inquire(buy,ref);}
    if(mode==='failure'){
      m.reply=()=>{throw Error('provider-secret');};
      await assert.rejects(m.client.inquire(buy,ref),fails('inquire'));
    }
    if(mode==='terminal'){
      m.reply=tr=>ok(inquiry(row({tot_ccld_qty:'4',tot_ccld_amt:'279800',rmn_qty:'0'})),tr);
      assert.equal((await m.client.inquire(buy,ref)).filledShares,4);
    }
    await assert.rejects(m.client.cancel(buy,ref,3),fails('cancel'));
    assert.ok(m.calls.every(c=>c.tr==='VTTC0081R'));
  }
});

test('a cancellation response lost after dispatch never enables resubmission',async()=>{
  const m=fixture();
  await m.client.inquire(buy,ref);
  m.reply=()=>{throw Error('provider-secret');};
  await assert.rejects(m.client.cancel(buy,ref,3),fails('cancel'));
  m.reply=null;
  await m.client.inquire(buy,ref);
  await assert.rejects(m.client.cancel(buy,ref,3),fails('cancel'));
  assert.equal(m.calls.filter(c=>c.tr==='VTTC0013U').length,1);
});

test('transport anomalies and invalid acknowledgements never produce an order reference or allow a resend',async()=>{
  for(const reply of [
    ()=>{throw Error('provider-secret');},
    ()=>new Response('provider-secret',{status:429}),
    ()=>Response.redirect('https://untrusted.invalid/'),
    tr=>ok({output:ack(),rt_cd:'1',msg1:'provider-secret'},tr),
    tr=>ok({output:ack(start+1000)},tr,'M'),
    ()=>ok({output:ack(start+1000)},'TTTC0012U'),
    tr=>ok({output:{...ack(start+1000),odno:'102'}},tr),
    tr=>ok({output:{...ack(start+1000),KRX_FWDG_ORD_ORGNO:'00000'}},tr),
    tr=>ok({output:ack(start+1000,'0')},tr),
    tr=>ok({output:ack(start+90000)},tr),
    tr=>ok({output:ack(start-2000)},tr),
    tr=>ok({output:{...ack(),ORD_TMD:'990000'}},tr),
    tr=>new Response('{"rt_cd":"1","rt_cd":"0"}',{headers:{'content-type':'application/json',tr_id:tr}})
  ]){
    const m=fixture();m.reply=reply;
    await assert.rejects(m.client.submit(buy),fails('submit'));
    await assert.rejects(m.client.submit(buy),fails('submit'));
    assert.equal(m.calls.length,1);
  }
});

test('order identity, venue, totals, side, remaining quantity and economic direction must all match',async()=>{
  const unbound=fixture({now:undefined});
  await assert.rejects(unbound.client.inquire(buy),fails('inquire'));
  assert.equal(unbound.calls.length,0);
  const m=fixture();
  for(const change of [{pdno:'000660'},{ord_dt:'20261203'},{ord_tmd:'110401'},{ord_gno_brno:'54321'},{odno:'102'},
    {orgn_odno:'105'},{ord_dvsn_cd:'01'},{sll_buy_dvsn_cd:'01'},{loan_dt:'20261204'},{excg_id_dvsn_cd:'SOR'},
    {excg_id_dvsn_Cd:'NXT'},{ord_qty:'5'},{ord_unpr:'69900'},{tot_ccld_qty:'0'},{tot_ccld_amt:'70001'},
    {tot_ccld_amt:'0'},{tot_ccld_amt:'9007199254740992'},{rmn_qty:'4'},{cncl_yn:'Y'},{cncl_cfrm_qty:'1'},{rjct_qty:'1'}]){
    m.reply=tr=>ok(inquiry(row(change)),tr);
    await assert.rejects(m.client.inquire(buy,ref),fails('inquire'));
  }
  m.reply=tr=>ok(inquiry(row({sll_buy_dvsn_cd:'01',tot_ccld_amt:'69999'})),tr);
  await assert.rejects(m.client.inquire(sell,ref),fails('inquire'));
  m.reply=tr=>ok(inquiry(row({sll_buy_dvsn_cd:'01',tot_ccld_amt:'70100'})),tr);
  assert.equal((await m.client.inquire(sell,ref)).filledAmountKrw,70100);
  m.reply=tr=>ok(inquiry(row(),{output2:{tot_ord_qty:'4',tot_ccld_qty:'1',tot_ccld_amt:'69900'}}),tr);
  await assert.rejects(m.client.inquire(buy,ref),fails('inquire'));
  m.reply=tr=>ok(inquiry(row(),{output1:[]}),tr);
  await assert.rejects(m.client.inquire(buy,ref),fails('inquire'));
  for(const x of [{orderNo:null},{orderedAt:stamp(start+600000)},{orderedAt:stamp(start-86400000)}]){
    await assert.rejects(m.client.inquire(buy,{...ref,...x}),fails('inquire'));
  }
});

test('pagination consumes the last page before permitting a decision and detects duplicate rows',async()=>{
  for(const duplicate of [true,false]){
    const m=fixture();
    m.reply=tr=>m.calls.length===1?
      ok(inquiry(row(),{ctx_area_fk100:'fixture-fk',ctx_area_nk100:'fixture-nk'}),tr,'F'):
      ok(inquiry(row({odno:duplicate?'101':'102'})),tr,'E');
    if(duplicate)await assert.rejects(m.client.inquire(buy,ref),fails('inquire'));
    else assert.equal((await m.client.inquire(buy,ref)).remainingShares,3);
    assert.equal(m.calls[1].request.headers.tr_cont,'N');
    assert.equal(m.calls[1].url.searchParams.get('CTX_AREA_NK100'),'fixture-nk');
    assert.deepEqual(m.kinds,['inquire','inquire']);
  }
});

test('the same aggregate across pages must cover every row, including rejected shares',async()=>{
  for(const valid of [true,false]){
    const m=fixture();
    const output2={tot_ord_qty:'8',tot_ccld_qty:'1',tot_ccld_amt:valid?'70000':'69900'};
    const rejected=row({tot_ccld_qty:'0',tot_ccld_amt:'0',rmn_qty:'0',rjct_qty:'4',orgn_odno:'0000000000'});
    m.reply=tr=>m.calls.length===1?
      ok(inquiry(row({odno:'102'}),{output2,ctx_area_fk100:'fk',ctx_area_nk100:'nk'}),tr,'F'):
      ok(inquiry(rejected,{output2}),tr,'E');
    if(valid)assert.deepEqual(await m.client.inquire(buy,ref),
      {filledShares:0,filledAmountKrw:0,cancelledShares:0,rejectedShares:4,remainingShares:0});
    else await assert.rejects(m.client.inquire(buy,ref),fails('inquire'));
    await assert.rejects(m.client.cancel(buy,ref,4),fails('cancel'));
    assert.deepEqual(m.kinds,['inquire','inquire']);
  }
});

test('later pages cannot extend the freshness of the matched order for cancellation',async()=>{
  const m=fixture();
  m.reply=tr=>{
    const i=m.calls.length;
    if(i>1)m.ms+=8000;
    return ok(inquiry(row({odno:String(100+i)}),{ctx_area_fk100:'next',ctx_area_nk100:String(i)}),tr,i<3?'M':'E');
  };
  await assert.rejects(m.client.inquire(buy,ref),fails('inquire'));
  await assert.rejects(m.client.cancel(buy,ref,3),fails('cancel'));
  assert.deepEqual(m.kinds,['inquire','inquire','inquire']);
});

test('a stuck write times out even if the transport ignores abort, and cannot be repeated',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const m=fixture(),started=Promise.withResolvers();
  m.reply=()=>{started.resolve();return new Promise(()=>{});};
  const attempt=assert.rejects(m.client.submit(buy),fails('submit'));
  await started.promise;
  t.mock.timers.tick(11999);
  assert.equal(m.calls[0].request.signal.aborted,false);
  t.mock.timers.tick(1);
  await attempt;
  assert.equal(m.calls[0].request.signal.aborted,true);
  await assert.rejects(m.client.submit(buy),fails('submit'));
  assert.equal(m.calls.length,1);
});

test('post-fill balances use the cash-only paged reader and expose only the requested quantity',async()=>{
  const m=fixture();
  assert.deepEqual(await m.client.balance('005930'),{shares:4,sellableShares:4});
  assert.deepEqual(await m.client.balance('000660'),{shares:0,sellableShares:0});
  await assert.rejects(m.client.balance('005930 '),fails('balance'));
  m.reply=tr=>ok({output1:[],output2:[]},tr);
  await assert.rejects(m.client.balance('005930'),fails('balance'));
  assert.deepEqual(m.kinds,['balance','balance','balance']);
});

test('a revoked guard, concurrent invocation or reversed clock cannot bypass serialization',async()=>{
  let allowed=false;
  const m=fixture({beforeRequest:async()=>allowed});
  await assert.rejects(m.client.submit(buy),fails('submit'));
  assert.equal(m.calls.length,0);
  allowed=true;
  const pending=m.client.submit(buy);
  await assert.rejects(m.client.submit(sell),fails('submit'));
  await pending;
  m.ms-=5000;
  await assert.rejects(m.client.inquire(buy,ref),fails('inquire'));
  assert.equal(m.calls.length,1);
});
