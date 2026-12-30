import test from 'node:test';
import assert from 'node:assert/strict';
import {inquireKisVtsSnapshot} from '../lib/krx-kis-vts.js';

const symbol='005930',other='00AB12',start=Date.parse('2026-12-23T01:05:30Z');
const env={KIS_MODE:'paper',KIS_APP_KEY:'invented-key',KIS_APP_SECRET:'invented-secret',KIS_ACCOUNT_NO:'12345678',
  KIS_ACCOUNT_PRODUCT:'01',KIS_URL:'https://untrusted.invalid/'};
const secrets=/12345678|invented-|never-return|0000012301|https?:\/\//;
const held=(pdno=symbol)=>({pdno,hldg_qty:'4',ord_psbl_qty:'3',prpr:'70000',evlu_amt:'280000',trad_dvsn_name:'현금',
  loan_amt:'0',stln_slng_chgs:'0',prdt_name:'never-return'});
const order=(fields={})=>({ord_dt:'20261223',ord_gno_brno:'12345',odno:'0000012301',pdno:symbol,
  sll_buy_dvsn_cd:'02',ord_qty:'4',tot_ccld_qty:'1',rmn_qty:'3',cncl_cfrm_qty:'0',rjct_qty:'0',
  ctac_tlno:'never-return',excg_id_dvsn_cd:'KRX',...fields});
const ok=extra=>({rt_cd:'0',msg1:'never-return',...extra});
const series=hour=>({stck_bsop_date:'20261223',stck_cntg_hour:hour,stck_prpr:'70000',cntg_vol:'0'});
const cash=(amt,qty)=>ok({output:{nrcvb_buy_amt:amt,nrcvb_buy_qty:qty,max_buy_amt:'999999999',max_buy_qty:'99999'}});
const iso=ms=>new Date(ms).toISOString();

function fixture(){
  const auth={body:{access_token:'invented-token',token_type:'Bearer',expires_in:86400,
    access_token_token_expired:'2026-12-24 10:05:30'}};
  const balance={body:ok({output1:[held()],output2:[{tot_evlu_amt:'1280000',dnca_tot_amt:'1000000',
    nxdy_excc_amt:'950000',prvs_rcdl_excc_amt:'1000000',evlu_amt_smtl_amt:'280000',
    tot_loan_amt:'0',tot_stln_slng_chgs:'0'}]})};
  const orders={body:ok({output1:[],output2:{tot_ord_qty:'0',tot_ccld_qty:'0'}})};
  const price={body:ok({output:{stck_shrn_iscd:symbol,stck_prpr:'70000',stck_llam:'50000',stck_mxpr:'90000',
    aspr_unit:'100',hts_deal_qty_unit_val:'1',iscd_stat_cls_code:'55',temp_stop_yn:'N',vi_cls_code:'N',
    invt_caful_yn:'N',mrkt_warn_cls_code:'00',short_over_yn:'N',sltr_yn:'N',mang_issu_cls_code:'N'}})};
  const session={body:ok({output1:{new_mkop_cls_code:'20',aspr_acpt_hour:'100525'},
    output2:{stck_shrn_iscd:symbol,stck_prpr:'70000',vi_cls_code:'N'}})};
  const minute={body:ok({output1:{stck_prpr:'70000'},output2:[series('100400'),series('100500')]})};
  const limit={body:cash('920000','11')},market={body:cash('900000','12')};
  const queue=[auth,balance,orders,price,session,minute,limit,market];
  const mock={auth,balance,orders,price,session,minute,limit,market,queue,ms:start,calls:[],pauses:[]};
  const opts={now:()=>new Date(mock.ms),pause:async ms=>{mock.ms+=ms;mock.pauses.push(ms);},
    fetcher:async(url,request)=>{
      const item=queue[mock.calls.length],tr=request.headers.tr_id;
      mock.ms+=item?.elapsed??10;
      mock.calls.push({url,request,receivedAt:iso(mock.ms)});
      if(item.response)return item.response();
      const headers={...(tr?{tr_id:tr,tr_cont:'D'}:{}),...item.headers};
      return Response.json(item.body,{headers});
    }};
  mock.run=(spec={symbol},credentials=env,options={})=>inquireKisVtsSnapshot(credentials,spec,{...opts,...options});
  return mock;
}

function failure(stage){
  return e=>{
    assert.equal(e.code,'KIS_VTS_INVALID');
    assert.equal(e.stage,stage);
    assert.doesNotMatch(e.message+JSON.stringify(e),secrets);
    assert.equal(e.cause,undefined);
    return true;
  };
}

test('VTS uses one token, fixed sequential GETs and a minimal read-only snapshot',async()=>{
  const m=fixture(),snapshot=await m.run({symbol,limitKrw:70100});
  const {calls}=m;
  assert.deepEqual(m.pauses,Array(7).fill(1100));
  const root='/uapi/domestic-stock/v1/';
  assert.deepEqual(calls.map(({url,request})=>[request.method,url.pathname,request.headers.tr_id]),[
    ['POST','/oauth2/tokenP',undefined],['GET',root+'trading/inquire-balance','VTTC8434R'],
    ['GET',root+'trading/inquire-daily-ccld','VTTC0081R'],['GET',root+'quotations/inquire-price','FHKST01010100'],
    ['GET',root+'quotations/inquire-asking-price-exp-ccn','FHKST01010200'],
    ['GET',root+'quotations/inquire-time-itemchartprice','FHKST03010200'],
    ...Array(2).fill(['GET',root+'trading/inquire-psbl-order','VTTC8908R'])
  ]);
  for(const {url,request:r} of calls){
    assert.equal(url.origin,'https://openapivts.koreainvestment.com:29443');
    assert.equal(r.redirect,'error');
    assert.equal(r.cache,'no-store');
    assert.equal(r.credentials,'omit');
    assert.ok(r.signal instanceof AbortSignal);
    if(r.method==='POST'){
      assert.deepEqual(JSON.parse(r.body),{grant_type:'client_credentials',appkey:env.KIS_APP_KEY,appsecret:env.KIS_APP_SECRET});
      assert.equal(url.search,'');
      continue;
    }
    assert.equal(r.body,undefined);
    assert.equal(r.headers.authorization,'Bearer invented-token');
    assert.equal(r.headers.tr_cont,'');
    assert.equal(r.headers.custtype,'P');
    if(url.pathname.includes('/quotations/')){
      assert.equal(url.searchParams.get('FID_INPUT_ISCD'),symbol);
      assert.equal(url.searchParams.get('FID_COND_MRKT_DIV_CODE'),'J');
      assert.doesNotMatch(url.href,/12345678|CANO|ACNT_PRDT_CD/);
    }else{
      assert.equal(url.searchParams.get('CANO'),env.KIS_ACCOUNT_NO);
      assert.equal(url.searchParams.get('ACNT_PRDT_CD'),'01');
    }
  }
  const query=i=>Object.fromEntries(calls[i].url.searchParams);
  assert.equal(query(1).INQR_DVSN,'01');
  assert.deepEqual(query(2),{CANO:env.KIS_ACCOUNT_NO,ACNT_PRDT_CD:'01',INQR_STRT_DT:'20261223',INQR_END_DT:'20261223',
    SLL_BUY_DVSN_CD:'00',PDNO:'',CCLD_DVSN:'00',INQR_DVSN:'00',INQR_DVSN_3:'00',ORD_GNO_BRNO:'',ODNO:'',
    INQR_DVSN_1:'',EXCG_ID_DVSN_CD:'KRX',CTX_AREA_FK100:'',CTX_AREA_NK100:''});
  assert.deepEqual(query(5),{FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:symbol,FID_INPUT_HOUR_1:'100500',
    FID_PW_DATA_INCU_YN:'N',FID_ETC_CLS_CODE:''});
  const common={CANO:env.KIS_ACCOUNT_NO,ACNT_PRDT_CD:'01',PDNO:symbol,CMA_EVLU_AMT_ICLD_YN:'N',OVRS_ICLD_YN:'N'};
  assert.deepEqual(query(6),{...common,ORD_DVSN:'00',ORD_UNPR:'70100'});
  assert.deepEqual(query(7),{...common,ORD_DVSN:'01',ORD_UNPR:''});
  assert.deepEqual(snapshot,{mode:'paper',readOnly:true,submission:false,startedAt:iso(start),queriedAt:iso(m.ms),
    day:'2026-12-23',holdings:[{symbol,shares:4,sellableShares:3,closingRefKrw:70000}],
    totals:{depositKrw:1000000,nextDayDepositKrw:950000,settlementDepositKrw:1000000,
      securitiesKrw:280000,accountValuationKrw:1280000},orders:{totalCount:0,openCount:0,symbolCount:0,symbolOpenCount:0},
    quote:{symbol,venue:'KRX',businessDay:'2026-12-23',lastKrw:70000,upperKrw:90000,lowerKrw:50000,tickKrw:100,
      receivedAt:calls[3].receivedAt,minuteAt:'2026-12-23T01:05:00.000Z',bookAt:'2026-12-23T01:05:25.000Z',
      regularSession:true,halted:false,riskFlagged:false},
    buyingPower:{limitKrw:70100,cashKrw:900000,shares:11}});
  assert.doesNotMatch(JSON.stringify(snapshot),secrets);
});

test('no ambient fetch, implicit mode, non-stock account, route overrides or ambiguous quantity input',async t=>{
  const network=t.mock.method(globalThis,'fetch',async()=>{throw Error('forbidden network');});
  await assert.rejects(inquireKisVtsSnapshot(env,{symbol}),failure('config'));
  const m=fixture();
  for(const change of [{KIS_MODE:undefined},{KIS_MODE:'real'},{KIS_ACCOUNT_PRODUCT:'08'},{KIS_ACCOUNT_PRODUCT:undefined},{KIS_ACCOUNT_NO:12345678},
    {KIS_ACCOUNT_NO:'000'},{KIS_APP_KEY:'bad\nvalue'},{KIS_APP_SECRET:''}]){
    await assert.rejects(m.run({symbol},{...env,...change}),failure('config'));
  }
  for(const spec of [{symbol:5930},{symbol:'abc123'},{symbol:'ABCDEF'},{symbol,mode:'real'},{symbol,limitKrw:0},
    {symbol,limitKrw:0.5},{symbol,limitKrw:'70000'},{symbol,limitKrw:Number.MAX_SAFE_INTEGER+1}]){
    await assert.rejects(m.run(spec),failure('config'));
  }
  assert.equal(m.calls.length,0);
  assert.equal(network.mock.callCount(),0);
});

test('balance and daily orders follow independent cursors, aggregate all symbols and hide identifiers',async()=>{
  const m=fixture();
  function next(item,last){
    item.headers={tr_cont:item===m.balance?'F':'M'};
    Object.assign(item.body,{ctx_area_fk100:'  A + B ',ctx_area_nk100:'cursor'});
    m.queue.splice(m.queue.indexOf(item)+1,0,{body:ok(last),headers:{tr_cont:'E'}});
  }
  next(m.balance,{output1:[{...held(other),hldg_qty:'0',ord_psbl_qty:'0',evlu_amt:'0'}],output2:[]});
  const output2={tot_ord_qty:'16',tot_ccld_qty:'6'};
  m.orders.body=ok({output1:[order(),order({odno:'12302',pdno:other,sll_buy_dvsn_cd:'01'})],output2});
  next(m.orders,{output1:[order({odno:'12303',rmn_qty:'0',tot_ccld_qty:'4'}),
    order({odno:'12304',pdno:other,rmn_qty:'0',tot_ccld_qty:'0',rjct_qty:'4'})],output2});
  const s=await m.run();
  assert.deepEqual(s.orders,{totalCount:4,openCount:2,symbolCount:2,symbolOpenCount:1});
  assert.equal(s.holdings.length,1);
  assert.doesNotMatch(JSON.stringify(s),secrets);
  for(const i of [2,4]){
    assert.equal(m.calls[i].request.headers.tr_cont,'N');
    assert.equal(m.calls[i].url.searchParams.get('CTX_AREA_FK100'),'  A + B ');
    assert.equal(m.calls[i].url.searchParams.get('CTX_AREA_NK100'),'cursor');
    assert.equal(m.calls[i+1].request.headers.tr_cont,'');
  }
});

test('missing, unknown or repeating continuation markers and oversized pages cannot yield partial snapshots',async()=>{
  for(const stage of ['balance','orders']){
    for(const cont of ['','X','F','M']){
      const m=fixture();
      m[stage].headers={tr_cont:cont};
      await assert.rejects(m.run(),failure(stage));
    }
    const m=fixture(),item=m[stage];
    item.headers={tr_cont:'M'};
    if(stage==='orders')item.body=ok({output1:[order()],output2:{tot_ord_qty:'4',tot_ccld_qty:'1'}});
    Object.assign(item.body,{ctx_area_fk100:'cursor',ctx_area_nk100:''});
    m.queue.splice(m.queue.indexOf(item)+1,0,item);
    await assert.rejects(m.run(),failure(stage));
    assert.equal(m.calls.length,stage==='balance'?3:4);
    const oversized=fixture();
    oversized[stage].body.output1=Array.from({length:stage==='balance'?21:16},(_,i)=>stage==='balance'?
      held(String(100000+i)):order({odno:String(100000+i)}));
    await assert.rejects(oversized.run(),failure(stage));
  }
});

test('unterminated pagination and a changing balance summary never become a completed read',async()=>{
  const m=fixture();
  const pages=Array.from({length:10},(_,i)=>({headers:{tr_cont:'M'},
    body:ok({ctx_area_fk100:String(i),ctx_area_nk100:'',output1:[held(String(100000+i))],output2:m.balance.body.output2})}));
  m.queue.splice(1,1,...pages);
  await assert.rejects(m.run(),failure('balance'));
  assert.equal(m.calls.length,11);
  const d=fixture();
  d.balance.headers={tr_cont:'F'};
  Object.assign(d.balance.body,{ctx_area_fk100:'x',ctx_area_nk100:'y'});
  const changed={...d.balance.body.output2[0],dnca_tot_amt:'1'};
  d.queue.splice(2,0,{body:ok({output1:[held(other)],output2:[changed]})});
  await assert.rejects(d.run(),failure('balance'));
});

test('reject ambiguous, duplicate, leveraged or incompletely described balances',async()=>{
  for(const change of [{loan_amt:'1'},{loan_dt:'20261111'},{stln_slng_chgs:'5'},{trad_dvsn_name:'자기융자'},
    {hldg_qty:'-1'},{hldg_qty:4},{hldg_qty:'9007199254740992'},{ord_psbl_qty:'5'},{prpr:'0'},{pdno:'12345'}]){
    const m=fixture();
    Object.assign(m.balance.body.output1[0],change);
    await assert.rejects(m.run(),failure('balance'));
  }
  for(const change of [{dnca_tot_amt:'-1'},{tot_loan_amt:'1'},{tot_stln_slng_chgs:'1'},{tot_evlu_amt:undefined}]){
    const m=fixture();
    Object.assign(m.balance.body.output2[0],change);
    await assert.rejects(m.run(),failure('balance'));
  }
  const n=fixture(),d=fixture();
  n.balance.body.output2=[];
  d.balance.body.output1.unshift({...held(),hldg_qty:'0',ord_psbl_qty:'0',evlu_amt:'0'});
  await assert.rejects(n.run(),failure('balance'));
  await assert.rejects(d.run(),failure('balance'));
});

test('reconcile every security, D+1 and D+2 cash and account totals across all balance pages',async()=>{
  for(const change of [{nxdy_excc_amt:'-1'},{nxdy_excc_amt:undefined},{prvs_rcdl_excc_amt:'-1'},
    {prvs_rcdl_excc_amt:'999999'},{evlu_amt_smtl_amt:'0'},{tot_evlu_amt:'1280001'}]){
    const m=fixture();
    Object.assign(m.balance.body.output2[0],change);
    await assert.rejects(m.run(),failure('balance'));
    assert.equal(m.calls.length,2);
  }
  for(const rows of [[],[{...held(),evlu_amt:'280001'}],[held(),held(other)]]){
    const m=fixture();
    m.balance.body.output1=rows;
    await assert.rejects(m.run(),failure('balance'));
  }
  const m=fixture();
  m.balance.headers={tr_cont:'F'};
  Object.assign(m.balance.body,{ctx_area_fk100:'holdings',ctx_area_nk100:'page2'});
  Object.assign(m.balance.body.output2[0],{tot_evlu_amt:'1560000',evlu_amt_smtl_amt:'560000'});
  m.queue.splice(2,0,{body:ok({output1:[held(other)],output2:[]}),headers:{tr_cont:'E'}});
  assert.equal((await m.run()).totals.securitiesKrw,560000);
});

test('order dates, exchanges, quantities, duplicates, and empty response totals must reconcile',async()=>{
  for(const change of [{ord_dt:'20261222'},{pdno:'XXXXXX'},{excg_id_dvsn_cd:'NXT'},{sll_buy_dvsn_cd:'00'},
    {odno:'0'},{ord_gno_brno:''},{rmn_qty:null},{rmn_qty:'0'},{cncl_cfrm_qty:'1'},{tot_ccld_qty:'5'}]){
    const m=fixture();
    m.orders.body=ok({output1:[order(change)],output2:{tot_ord_qty:'4',tot_ccld_qty:'1'}});
    await assert.rejects(m.run(),failure('orders'));
  }
  for(const output1 of [[],[order()],[order(),order({odno:'12301'})]]){
    const m=fixture();
    m.orders.body=ok({output1,output2:{tot_ord_qty:'8',tot_ccld_qty:'2'}});
    await assert.rejects(m.run(),failure('orders'));
  }
});

test('current price, KRX session and provider risk flags stay separate from a successful read',async()=>{
  for(const key of ['temp_stop_yn','vi_cls_code','invt_caful_yn','short_over_yn','sltr_yn','mang_issu_cls_code']){
    const m=fixture();
    m.price.body.output[key]='Y';
    const {quote}=await m.run();
    assert.equal(quote.riskFlagged,true);
    assert.equal(quote.halted,key==='temp_stop_yn');
  }
  for(const change of [{iscd_stat_cls_code:'58'},{iscd_stat_cls_code:'99'},{mrkt_warn_cls_code:'01'}]){
    const m=fixture();
    Object.assign(m.price.body.output,change);
    const {quote}=await m.run();
    assert.equal(quote.riskFlagged,true);
    assert.equal(quote.halted,change.iscd_stat_cls_code==='58');
  }
  const m=fixture();
  m.session.body.output1.new_mkop_cls_code='00';
  m.session.body.output2.vi_cls_code='Y';
  const {quote}=await m.run();
  assert.equal(quote.regularSession,false);
  assert.equal(quote.riskFlagged,true);
});

test('mismatched symbols, malformed flags, stale or future quotes and conflicting day/minute labels fail closed',async()=>{
  const changed=fixture();
  changed.minute.body.output1.stck_prpr='78000';
  await assert.rejects(changed.run(),failure('minute'));
  assert.equal(changed.calls.length,6);
  const historical=fixture();
  historical.minute.body.output2[0].stck_prpr='69500';
  assert.equal((await historical.run()).quote.lastKrw,70000);
  for(const change of [{stck_shrn_iscd:other},{aspr_unit:'0'},{stck_prpr:'70001'},{stck_mxpr:'60000'},
    {stck_llam:'0'},{hts_deal_qty_unit_val:'10'},{mang_issu_cls_code:undefined},{vi_cls_code:''}]){
    const m=fixture();
    Object.assign(m.price.body.output,change);
    await assert.rejects(m.run(),failure('price'));
  }
  for(const change of [{aspr_acpt_hour:'100610'},{aspr_acpt_hour:'100300'},{new_mkop_cls_code:null}]){
    const m=fixture();
    Object.assign(m.session.body.output1,change);
    await assert.rejects(m.run(),failure('session'));
  }
  for(const change of [{stck_shrn_iscd:other},{stck_prpr:'78000'},{stck_prpr:undefined}]){
    const s=fixture();
    Object.assign(s.session.body.output2,change);
    await assert.rejects(s.run(),failure('session'));
    assert.equal(s.calls.length,5);
  }
  for(const rows of [[],[series('100300')],[series('100501')],[series('100600')],[series('100500'),series('100500')],
    [{...series('100500'),stck_prpr:'99999'}],
    [series('100500'),{...series('100400'),stck_bsop_date:'20261222'}]]){
    const m=fixture();
    m.minute.body.output2=rows;
    await assert.rejects(m.run(),failure('minute'));
  }
});

test('use both no-receivable caps and exact integer affordability, never maximum margin or a guessed cash figure',async()=>{
  const m=fixture();
  m.market.body=cash('139999','2');
  assert.deepEqual((await m.run()).buyingPower,{limitKrw:70000,cashKrw:139999,shares:1});
  const none=fixture();
  none.market.body=cash('900000','0');
  assert.equal((await none.run()).buyingPower.shares,0);
  for(const change of [{nrcvb_buy_amt:undefined},{nrcvb_buy_qty:'-1'},{nrcvb_buy_qty:'1.0'},{nrcvb_buy_amt:'9007199254740993'}]){
    const f=fixture();
    Object.assign(f.limit.body.output,change);
    await assert.rejects(f.run(),failure('power'));
    assert.equal(f.calls.length,7);
  }
  for(const limitKrw of [49000,90001,70101]){
    const f=fixture();
    await assert.rejects(f.run({symbol,limitKrw}),failure('power'));
    assert.equal(f.calls.length,6);
  }
});

test('redact failures and stop on bad auth, transport errors, redirects, oversize, non-JSON or wrong TR',async()=>{
  for(const change of [{access_token:'bad\nvalue'},{token_type:'Basic'},{expires_in:15},{expires_in:undefined},
    {access_token_token_expired:undefined},{access_token_token_expired:'2026-12-23 10:05:59'},
    {access_token_token_expired:'2027-02-30 11:11:11'},{error_code:'never-return'}]){
    const m=fixture();
    Object.assign(m.auth.body,change);
    await assert.rejects(m.run(),failure('auth'));
    assert.equal(m.calls.length,1);
  }
  const headers={tr_id:'VTTC8434R',tr_cont:'D','content-type':'application/json'};
  for(const response of [
    ()=>{throw Error('never-return 12345678 invented-secret');},
    ()=>Response.json({rt_cd:'0',msg1:'never-return'},{headers,status:429}),
    ()=>Response.redirect('https://untrusted.invalid/'),
    ()=>Object.defineProperty(Response.json(fixture().balance.body,{headers}),'redirected',{value:true}),
    ()=>new Response(Uint8Array.of(123,125)),
    ()=>new Response('never-return'),
    ()=>new Response('never-return',{headers}),
    ()=>new Response('{"rt_cd":"1",'+JSON.stringify(fixture().balance.body).slice(1),{headers}),
    ()=>new Response(Uint8Array.of(255),{headers}),
    ()=>Response.json({rt_cd:'1',msg1:'never-return'},{headers}),
    ()=>Response.json({text:'x'.repeat(512*1024)},{headers}),
    ()=>Response.json(fixture().balance.body,{headers:{...headers,'content-length':'1048576'}}),
    ()=>Response.json(fixture().balance.body,{headers:{tr_id:'VTTC8434R'}}),
    ()=>Response.json(fixture().balance.body,{headers:{...headers,tr_id:'TTTC8434R'}}),
    ()=>Response.json(fixture().balance.body,{headers:{...headers,tr_cont:'unexpected'}})
  ]){
    const m=fixture();
    m.balance.response=response;
    await assert.rejects(m.run(),failure('balance'));
    assert.equal(m.calls.length,2);
  }
});

test('reject a substituted response URL, cancelling the unread body without surfacing cancellation errors',async()=>{
  let cancelled=false;
  const fetcher=async()=>{
    const body=new ReadableStream({cancel(){cancelled=true;throw Error('never-return');}});
    const response=new Response(body,{headers:{'content-type':'application/json'}});
    return Object.defineProperty(response,'url',{value:'https://untrusted.invalid/never-return'});
  };
  await assert.rejects(inquireKisVtsSnapshot(env,{symbol},{fetcher}),failure('auth'));
  assert.equal(cancelled,true);
});

test('time reversal, KST date rollover, long snapshots and slow final calls fail without retries',async()=>{
  for(const elapsed of [-1,30_000]){
    const m=fixture();
    m.auth.elapsed=elapsed;
    await assert.rejects(m.run(),failure('clock'));
    assert.equal(m.calls.length,1);
  }
  const rollover=fixture(),slow=fixture();
  rollover.ms=Date.parse('2026-12-22T14:59:59.500Z');
  await assert.rejects(rollover.run(),failure('clock'));
  assert.equal(rollover.calls.length,1);
  slow.market.elapsed=11_000;
  await assert.rejects(slow.run(),failure('clock'));
  assert.equal(slow.calls.length,8);
  const aged=fixture();
  aged.session.body.output1.aspr_acpt_hour='100336';
  await assert.rejects(aged.run(),failure('clock'));
});
