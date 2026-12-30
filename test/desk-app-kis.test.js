// 가짜 fetcher와 가짜 WebSocket만 쓴다. KIS 서버 접속도, 실제 키 파일 읽기도 없다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createKisClient,paths,streamUrl} from '../desk-app/lib/kis.js';
import {createFakeKis,fakeStocks} from '../desk-app/lib/kis-fake.js';
import {submitCash} from '../lib/kis-live-cash.js';
import {reconcile} from '../lib/kis-cash-fills.js';

const config={mode:'real',appKey:'FAKEAPPKEY0000000001',appSecret:'FAKESECRET/abc+def=000002',account:'12345678',product:'01'};
const issued='FAKE.ACCESS.TOKEN.0001';
const secrets=[config.appKey,config.appSecret,config.account,issued];
const start=Date.parse('2026-12-28T01:00:00Z'); // 월요일 10:00 KST
const ids={CANO:config.account,ACNT_PRDT_CD:'01'};
const orderParams={...ids,PDNO:'005930',ORD_DVSN:'00',ORD_QTY:'2',ORD_UNPR:'70000',EXCG_ID_DVSN_CD:'KRX',SLL_TYPE:'',CNDT_PRIC:''};
const orderRequest={method:'POST',path:paths.order,tr:'TTTC0012U',params:orderParams};
const buyableRequest={method:'GET',path:paths.buyable,tr:'TTTC8908R',params:{...ids,PDNO:'005930'}};

const reply=(body,{status=200,tr,cont=''}={})=>new Response(JSON.stringify(body),
  {status,headers:{'content-type':'application/json; charset=utf-8',...(tr?{tr_id:tr}:{}),tr_cont:cont}});
const tokenReply=()=>reply({access_token:issued,token_type:'Bearer',expires_in:86400});

// handler(call) → Response 또는 [본문, 옵션]. 토큰·접속키는 기본 응답을 준다.
function harness(handler=()=>[{rt_cd:'0',output:{}}],options={}){
  const time={now:start},calls=[],pauses=[];
  const fetcher=async(url,init)=>{
    const call={url,path:url.pathname,params:Object.fromEntries(url.searchParams),headers:init.headers,
      method:init.method,body:init.body?JSON.parse(init.body):undefined,init};
    calls.push(call);
    if(call.path==='/oauth2/tokenP'&&!options.ownToken)return tokenReply();
    if(call.path==='/oauth2/Approval')return reply({approval_key:'FAKE-APPROVAL'});
    const result=await handler(call,calls);
    if(result instanceof Error)throw result;
    if(result instanceof Response)return result;
    const [body,extra={}]=result;
    return reply(body,{tr:call.headers.tr_id,...extra});
  };
  const client=createKisClient({config,fetcher,clock:()=>new Date(time.now),
    pause:async ms=>{pauses.push(ms);time.now+=ms;},...options.client});
  const api=()=>calls.filter(c=>!c.path.startsWith('/oauth2/'));
  return {client,calls,api,pauses,time,fetcher};
}
function noSecrets(error){
  const all=String(error.message)+' '+String(error.stack)+' '+JSON.stringify(error);
  for(const secret of secrets)assert.ok(!all.includes(secret),'비밀값이 오류에 섞였습니다');
}

test('실전 상품코드 01 설정만 받는다',()=>{
  for(const patch of [{mode:'paper'},{product:'22'},{account:'1234'},{appKey:''},{appSecret:undefined}])
    assert.throws(()=>createKisClient({config:{...config,...patch}}),{code:'KIS_CONFIG'});
  assert.deepEqual(createKisClient({config}).account,{cano:config.account,product:'01'});
});

test('토큰은 한 번만 발급해 쓰고 파일 캐시를 다시 쓴다',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'desk-kis-'));
  const tokenCache=join(folder,'token.json');
  try{
    const first=harness(undefined,{client:{tokenCache}});
    await Promise.all([first.client.request(buyableRequest),first.client.request(buyableRequest)]);
    assert.equal(first.calls.filter(c=>c.path==='/oauth2/tokenP').length,1);
    assert.equal(first.api()[0].headers.authorization,'Bearer '+issued);
    assert.equal(first.api()[0].init.redirect,'error');
    assert.ok(first.api()[0].init.signal);
    const saved=await readFile(tokenCache,'utf8');
    assert.ok(!saved.includes(config.appSecret)&&!saved.includes(config.appKey)&&!saved.includes(config.account));
    const second=harness(undefined,{client:{tokenCache}});
    await second.client.request(buyableRequest);
    assert.equal(second.calls.filter(c=>c.path==='/oauth2/tokenP').length,0);
  }finally{await rm(folder,{recursive:true,force:true});}
});

test('토큰 발급 실패 뒤 1분 안에는 다시 두드리지 않는다 (재시작해도)',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'desk-kis-'));
  const tokenCache=join(folder,'token.json');
  try{
    let ok=false;
    const handler=call=>call.path==='/oauth2/tokenP'?
      (ok?tokenReply():reply({error_code:'EGW00133',error_description:config.appSecret},{status:403})):
      [{rt_cd:'0',output:{}}];
    const h=harness(handler,{ownToken:true,client:{tokenCache}});
    await assert.rejects(h.client.request(buyableRequest),error=>{
      noSecrets(error);assert.equal(error.code,'KIS_AUTH');assert.match(error.message,/EGW00133/);return true;
    });
    await assert.rejects(h.client.request(buyableRequest),{code:'KIS_TOKEN_WAIT'});
    const restarted=harness(handler,{ownToken:true,client:{tokenCache}});
    await assert.rejects(restarted.client.request(buyableRequest),{code:'KIS_TOKEN_WAIT'});
    assert.equal(h.calls.length,1);
    assert.equal(restarted.calls.length,0);
    ok=true;h.time.now+=62000;
    await h.client.request(buyableRequest);
    assert.equal(h.calls.filter(c=>c.path==='/oauth2/tokenP').length,2);
  }finally{await rm(folder,{recursive:true,force:true});}
});

test('허용 목록 밖의 요청은 아무것도 보내지 않는다',async()=>{
  const h=harness();
  const bad=[
    {...orderRequest,path:'/uapi/domestic-stock/v1/trading/order-credit'},
    {...orderRequest,tr:'TTTC0013U'},
    {...orderRequest,method:'GET'},
    {...buyableRequest,method:'POST'},
    {...buyableRequest,tr:'VTTC8908R'},
    {...buyableRequest,params:{...buyableRequest.params,CANO:'99999999'}},
    {...orderRequest,params:{...orderParams,ORD_DVSN:'01'}},
    {...orderRequest,params:{...orderParams,EXCG_ID_DVSN_CD:'SOR'}},
    {...orderRequest,params:{...orderParams,ORD_QTY:'0'}},
    {...orderRequest,params:{...orderParams,SLL_TYPE:'05'}},
    {...orderRequest,params:{...orderParams,EXTRA:'1'}},
    {...orderRequest,tr_cont:'N'},
    {...orderRequest,params:undefined}
  ];
  for(const options of bad)await assert.rejects(h.client.request(options),error=>{
    noSecrets(error);return error.code==='KIS_BLOCKED'&&error.sent===false;
  });
  assert.equal(h.calls.length,0);
});

test('POST는 어떤 오류에도 다시 보내지 않고 비밀값을 오류에 넣지 않는다',async()=>{
  const leak='계좌 '+config.account+' 키 '+config.appKey+' 토큰 '+issued+' 시크릿 '+config.appSecret;
  const failures=[
    [()=>Error(leak),'KIS_NETWORK'],
    [()=>[{rt_cd:'1',msg_cd:'EGW00201',msg1:leak},{status:500}],'KIS_HTTP'],
    [()=>[{rt_cd:'1',msg_cd:'EGW00123',msg1:leak},{status:500}],'KIS_HTTP'],
    [()=>[{rt_cd:'1',msg_cd:'APBK0919',msg1:leak}],'KIS_REJECTED'],
    [()=>[{rt_cd:'0',output:{ODNO:'1'}},{tr:'TTTC0011U'}],'KIS_INVALID'],
    [()=>new Response('<html>'+leak,{status:502,headers:{'content-type':'text/html'}}),'KIS_NETWORK']
  ];
  for(const [result,code] of failures){
    const h=harness(result);
    await assert.rejects(h.client.request(orderRequest),error=>{
      noSecrets(error);assert.equal(error.code,code);assert.equal(error.sent,true);return true;
    });
    assert.equal(h.api().length,1);
  }
});

test('주문 응답의 거래 ID가 달라도 접수증이 온전할 때만 접수로 본다',async()=>{
  const ok=[['TTTC0802U',{ODNO:'0000000123'}],['OTHER0001U',{ODNO:'0000000123'}]];
  for(const [tr,output] of ok){
    const h=harness(()=>[{rt_cd:'0',output},{tr}]);
    assert.equal((await h.client.request(orderRequest)).output.ODNO,'0000000123');
    assert.equal(h.api().length,1);
  }
  const bad=[['TTTC0801U',{rt_cd:'0',output:{ODNO:'123'}}],['TTTC0803U',{rt_cd:'0',output:{ODNO:'123'}}],
    ['TTTC0802U',{rt_cd:'0',output:{}}],['TTTC0802U',{rt_cd:'0',output:{ODNO:'0'}}],
    ['TTTC0802U',{rt_cd:'0',output:{ODNO:'123',odno:'124'}}],['TTTC0802U',{rt_cd:'0',output:[]}],
    ['TTTC0802U',{rt_cd:'1',msg_cd:'APBK0919',output:{ODNO:'123'}}],
    ['TTTC0802U',{rt_cd:'0',error_code:'EGW00001',output:{ODNO:'123'}}]];
  for(const [tr,body] of bad){
    const h=harness(()=>[body,{tr}]);
    await assert.rejects(h.client.request(orderRequest),error=>{
      noSecrets(error);assert.ok(error.why);return error.code==='KIS_INVALID'&&error.sent===true;});
    assert.equal(h.api().length,1);
  }
  const read=harness(()=>[{rt_cd:'0',output:{ODNO:'123'}},{tr:'OTHER0001U'}]);
  await assert.rejects(read.client.request(buyableRequest),{code:'KIS_INVALID'});
});

test('조회만 초당 제한에 한 번 더 시도하고 호출 간격을 둔다',async()=>{
  let limited=true;
  const h=harness(()=>{
    if(limited){limited=false;return [{rt_cd:'1',msg_cd:'EGW00201'},{status:500}];}
    return [{rt_cd:'0',output:{}}];
  });
  await h.client.request(buyableRequest);
  assert.equal(h.api().length,2);
  assert.ok(h.pauses.includes(1500));
  h.pauses.length=0;
  await Promise.all([h.client.request(buyableRequest),h.client.request(buyableRequest)]);
  assert.deepEqual(h.pauses,[1100,1100]);
});

const fillRow={ord_dt:'20261228',odno:'0000000123',orgn_odno:'',ord_tmd:'100001',pdno:'005930',prdt_name:'삼성전자',
  sll_buy_dvsn_cd:'02',ord_dvsn_cd:'00',ord_qty:'2',ord_unpr:'70000',tot_ccld_qty:'2',tot_ccld_amt:'139900',
  rmn_qty:'0',cnc_cfrm_qty:'0',rjct_qty:'0',cncl_yn:'N',excg_id_dvsn_cd:'KRX'};

test('submitCash와 reconcile이 client.request·client.account로 동작한다',async()=>{
  const h=harness(call=>{
    if(call.path===paths.buyable)return [{rt_cd:'0',output:{nrcvb_buy_amt:'1000000',nrcvb_buy_qty:'14'}}];
    if(call.path===paths.order)return [{rt_cd:'0',output:{KRX_FWDG_ORD_ORGNO:'00950',ODNO:'0000000123',ORD_TMD:'100000'}}];
    return [{rt_cd:'0',output1:[fillRow],output2:{tot_ord_qty:'2',tot_ccld_qty:'2',tot_ccld_amt:'139900'},
      ctx_area_fk100:' ',ctx_area_nk100:' '},{cont:'D'}];
  });
  const {request,account}=h.client;
  const receipt=await submitCash({request,account,side:'buy',symbol:'005930',shares:2,price:70000});
  assert.deepEqual(receipt,{orderNo:'0000000123'});
  const post=h.api().find(c=>c.method==='POST');
  assert.deepEqual(post.body,orderParams);
  assert.equal(post.headers.tr_id,'TTTC0012U');
  assert.equal(post.url.origin,'https://openapi.koreainvestment.com:9443');
  assert.deepEqual(await reconcile({request,account,now:new Date(start),
    order:{day:'2026-12-28',orderNo:receipt.orderNo,side:'buy',symbol:'005930',shares:2,price:70000}}),
    {filled:2,amount:139900});
});

test('현재가: 부호·거래정지·VI를 읽는다',async()=>{
  const output={stck_shrn_iscd:'005930',stck_prpr:'70000',prdy_vrss:'500',prdy_vrss_sign:'5',prdy_ctrt:'0.71',
    stck_oprc:'70500',stck_hgpr:'70900',stck_lwpr:'69800',acml_vol:'1234567',bstp_kor_isnm:'전기·전자 ',
    temp_stop_yn:'N',vi_cls_code:'N'};
  let current=output;
  const h=harness(()=>[{rt_cd:'0',output:current}]);
  const q=await h.client.quote('005930');
  assert.deepEqual({...q,at:undefined},{symbol:'005930',price:70000,change:-500,changeRate:-0.71,open:70500,
    high:70900,low:69800,volume:1234567,sector:'전기·전자',halted:false,vi:false,at:undefined});
  current={...output,temp_stop_yn:'Y',vi_cls_code:'Y',prdy_vrss:'-500',prdy_vrss_sign:'5'};
  const stopped=await h.client.quote('005930');
  assert.deepEqual([stopped.halted,stopped.vi,stopped.change],[true,true,-500]);
  current={...output,stck_shrn_iscd:'000660'};
  await assert.rejects(h.client.quote('005930'),{code:'KIS_INVALID'});
  await assert.rejects(h.client.quote('AAPL'),{code:'KIS_INPUT'});
});

test('일봉은 오름차순 최근 n개이며 부족하면 앞 구간을 더 읽는다',async()=>{
  const bar=date=>({stck_bsop_date:date,stck_oprc:'10',stck_hgpr:'12',stck_lwpr:'9',stck_clpr:'11',acml_vol:'100'});
  const h=harness((call,calls)=>{
    const n=calls.filter(c=>c.path===paths.daily).length;
    return [{rt_cd:'0',output1:{},output2:n===1?[bar('20261224'),bar('20261223'),{}]:n===2?[bar('20261222'),bar('20261221')]:[]}];
  });
  const bars=await h.client.dailyBars('005930',3);
  assert.deepEqual(bars.map(b=>b.date),['2026-12-22','2026-12-23','2026-12-24']);
  assert.deepEqual(bars[0],{date:'2026-12-22',open:10,high:12,low:9,close:11,volume:100});
  assert.equal(h.api()[0].params.FID_INPUT_DATE_2,'20261228');
  assert.equal(h.api()[1].params.FID_INPUT_DATE_2,'20261222');
  assert.equal(h.api()[0].params.FID_ORG_ADJ_PRC,'0');
});

test('실제 달력에 없는 일봉 날짜로 이전 구간을 조회하거나 잘못된 봉을 반환하지 않는다',async()=>{
  const h=harness(()=>[{rt_cd:'0',output2:[{stck_bsop_date:'20260229',stck_oprc:'10',
    stck_hgpr:'12',stck_lwpr:'9',stck_clpr:'11',acml_vol:'100'}]}]);
  await assert.rejects(h.client.dailyBars('005930',3),{code:'KIS_INVALID'});
  assert.equal(h.api().length,1);
});

const holding={pdno:'005930',prdt_name:'삼성전자',hldg_qty:'5',ord_psbl_qty:'3',pchs_avg_pric:'69999.8000',prpr:'71000',
  evlu_amt:'355000',evlu_pfls_amt:'5001',evlu_pfls_rt:'1.43'};
const totals={dnca_tot_amt:'9000000',prvs_rcdl_excc_amt:'8900000',tot_evlu_amt:'9255000',scts_evlu_amt:'355000',
  pchs_amt_smtl_amt:'349999',evlu_pfls_smtl_amt:'5001',bfdy_tot_asst_evlu_amt:'9250000'};

test('잔고: 연속조회를 끝까지 읽고 필드를 옮긴다',async()=>{
  const h=harness(call=>call.params.CTX_AREA_NK100===''?
    [{rt_cd:'0',output1:[holding,{...holding,pdno:'000660',hldg_qty:'0',ord_psbl_qty:'0'}],output2:[totals],
      ctx_area_fk100:'F1 ',ctx_area_nk100:'N1 '},{cont:'M'}]:
    [{rt_cd:'0',output1:[{...holding,pdno:'105560'}],output2:[totals]},{cont:'E'}]);
  const balance=await h.client.balance();
  assert.equal(h.api().length,2);
  assert.equal(h.api()[1].headers.tr_cont,'N');
  assert.equal(h.api()[1].params.CTX_AREA_NK100,'N1');
  assert.equal(h.api()[0].params.INQR_DVSN,'02');
  assert.deepEqual(balance.holdings.map(x=>x.symbol),['005930','105560']);
  assert.deepEqual(balance.holdings[0],{symbol:'005930',name:'삼성전자',shares:5,sellable:3,avgPrice:69999.8,
    price:71000,value:355000,pnl:5001,pnlRate:1.43});
  assert.deepEqual([balance.depositKrw,balance.d2DepositKrw,balance.totalAssetKrw,balance.stockValueKrw,
    balance.purchaseKrw,balance.evalPnlKrw,balance.prevTotalAssetKrw],
    [9000000,8900000,9255000,355000,349999,5001,9250000]);
});

test('잔고: 잘린 연속조회나 빠진 합계는 일부만 돌려주지 않고 실패한다',async()=>{
  for(const result of [
    [{rt_cd:'0',output1:[holding],output2:[totals]},{cont:'M'}], // 연속 키 없음
    [{rt_cd:'0',output1:[holding],output2:[]}],
    [{rt_cd:'0',output1:[{...holding,hldg_qty:'x'}],output2:[totals]}],
    [{rt_cd:'0',output1:[holding],output2:[{...totals,tot_evlu_amt:undefined}]}]
  ]){
    const h=harness(()=>result);
    await assert.rejects(h.client.balance(),error=>{noSecrets(error);return error.code==='KIS_INVALID';});
  }
});

test('주문내역: 상태를 구분하고 연속조회를 처리한다',async()=>{
  const row=(odno,patch)=>({...fillRow,odno,tot_ccld_qty:'0',tot_ccld_amt:'0',rmn_qty:'2',...patch});
  const rows=[
    row('1'),
    row('2',{tot_ccld_qty:'1',tot_ccld_amt:'70000',rmn_qty:'1'}),
    row('3',{tot_ccld_qty:'2',tot_ccld_amt:'140000',rmn_qty:'0'}),
    row('4',{rmn_qty:'0',cnc_cfrm_qty:'2',cncl_yn:'Y'}),
    row('5',{rmn_qty:'0',tot_ccld_qty:'1',tot_ccld_amt:'70000',cnc_cfrm_qty:'1',cncl_yn:'Y'}),
    row('6',{rmn_qty:'0',rjct_qty:'2'}),
    row('7',{ord_dt:'20261224'}),
    row('8',{orgn_odno:'0000000004',rmn_qty:'0',cncl_yn:'Y',sll_buy_dvsn_cd:'01'})
  ];
  const h=harness(call=>call.params.CTX_AREA_NK100===''?
    [{rt_cd:'0',output1:rows.slice(0,4),output2:{},ctx_area_fk100:'F',ctx_area_nk100:'N'},{cont:'F'}]:
    [{rt_cd:'0',output1:rows.slice(4),output2:{}},{cont:'D'}]);
  const orders=await h.client.orders({from:'2026-12-24',to:'2026-12-28'});
  assert.deepEqual(orders.map(o=>o.status),
    ['open','partial','filled','cancelled','partial-cancelled','rejected','cancelled','cancelled']);
  assert.deepEqual(orders[0],{day:'2026-12-28',orderNo:'0000000001',originalNo:'',time:'10:00:01',symbol:'005930',
    name:'삼성전자',side:'buy',shares:2,price:70000,filled:0,filledAmount:0,remaining:2,cancelled:0,rejected:0,status:'open'});
  assert.equal(orders[7].originalNo,'0000000004');
  assert.equal(orders[7].side,'sell');
  const {params}=h.api()[0];
  assert.deepEqual([params.INQR_STRT_DT,params.INQR_END_DT,params.SLL_BUY_DVSN_CD,params.CCLD_DVSN,params.EXCG_ID_DVSN_CD],
    ['20261224','20261228','00','00','ALL']);
  await assert.rejects(h.client.orders({from:'2026-01-01'}),{code:'KIS_INPUT'});
});

test('실현손익과 휴장일 조회',async()=>{
  const h=harness(call=>call.path===paths.profit?
    [{rt_cd:'0',output1:[{}],output2:{tot_rlzt_pfls:'-12000',tot_fee:'150',tot_tltx:'900'}},{cont:'D'}]:
    [{rt_cd:'0',output:[{bass_dt:'20261228',opnd_yn:'Y'},{bass_dt:'20261231',opnd_yn:'N'}]}]);
  assert.deepEqual(await h.client.realizedPnl({from:'2026-12-28',to:'2026-12-28'}),{realizedKrw:-12000,feeTaxKrw:1050});
  assert.equal(h.api()[0].headers.tr_id,'TTTC8715R');
  assert.equal(await h.client.isTradingDay('2026-12-28'),true);
  assert.equal(await h.client.isTradingDay('2026-12-31'),false);
  assert.equal(h.api().filter(c=>c.path===paths.holiday).length,1,'하루 한 번만 조회한다');
  await assert.rejects(h.client.isTradingDay('2027-03-01'),{code:'KIS_INVALID'});
  const broken=harness(()=>Error('down'));
  await assert.rejects(broken.client.isTradingDay('2026-12-28'),{code:'KIS_NETWORK'});
});

class FakeSocket{
  static all=[];
  constructor(url){this.url=url;this.readyState=0;this.sent=[];FakeSocket.all.push(this);}
  send(data){this.sent.push(data);}
  close(){if(this.readyState===3)return;this.readyState=3;this.onclose?.({});}
  open(){this.readyState=1;this.onopen?.({});}
  message(data){this.onmessage?.({data});}
}
const settled=async()=>{for(let i=0;i<20;i++)await new Promise(resolve=>setImmediate(resolve));};
function record(symbol,patch={}){
  const fields=Array(47).fill('0');
  Object.assign(fields,{0:symbol,1:'100005',2:'71000',3:'2',4:'500',5:'0.71',13:'12345',33:'20261228',35:'N',...patch});
  return fields.join('^');
}

test('재구독·응답 오류 뒤 이전 체결 재생으로 전송 검사가 다시 열리지 않는다',async()=>{
  FakeSocket.all=[];
  const h=harness(undefined,{client:{WebSocketImpl:FakeSocket}});
  const stream=h.client.stream(['005930','000660']);
  try{
    await settled();
    const [ws]=FakeSocket.all;ws.open();
    const tick=(volume,symbol='005930')=>ws.message('0|H0STCNT0|001|'+record(symbol,{1:'100000',2:'70000',13:String(volume)}));
    tick(10);
    assert.equal(stream.renew(),true);
    tick(10);tick(11,'000660');
    await assert.rejects(h.client.request(orderRequest),{code:'KIS_BLOCKED'});
    assert.equal(h.api().length,0,'재구독 뒤에는 해당 종목의 새 체결 필요');
    tick(11);
    ws.message(JSON.stringify({body:{rt_cd:'1',msg1:'일시적인 가상 구독 오류'}}));
    tick(11);
    await assert.rejects(h.client.request(orderRequest),{code:'KIS_BLOCKED'});
    assert.equal(h.api().length,0);
    tick(12);
    await h.client.request(orderRequest);
    assert.equal(h.api().length,1);
  }finally{stream.close();}
});

test('역순 가격과 수신 때 이미 미래였던 체결은 대기 후에도 전송 근거가 되지 않는다',async()=>{
  FakeSocket.all=[];
  const h=harness(undefined,{client:{WebSocketImpl:FakeSocket}});
  const stream=h.client.stream(['005930']);
  try{
    await settled();
    const [ws]=FakeSocket.all;ws.open();
    const tick=(at,price,volume)=>ws.message('0|H0STCNT0|001|'+record('005930',{1:at,2:String(price),13:String(volume)}));
    tick('100000',76000,110);
    tick('095959',70000,109);
    await assert.rejects(h.client.request(orderRequest),{code:'KIS_BLOCKED'});
    tick('100000',70000,110);
    await assert.rejects(h.client.request(orderRequest),{code:'KIS_BLOCKED'});
    tick('100010',70000,111);
    h.time.now+=10000;
    await assert.rejects(h.client.request(orderRequest),{code:'KIS_BLOCKED'});
    assert.equal(h.api().length,0);
    tick('100010',70000,112);
    await h.client.request(orderRequest);
    assert.equal(h.api().length,1);
  }finally{stream.close();}
});

test('체결가 일부 항목이 깨져도 확인된 거래정지 신호는 유지하고 닫힌 소켓에서는 아무것도 받지 않는다',async()=>{
  FakeSocket.all=[];
  const h=harness(undefined,{client:{WebSocketImpl:FakeSocket}});
  const ticks=[];
  const stream=h.client.stream(['005930'],{onTick:t=>ticks.push(t)});
  try{
    await settled();
    const [ws]=FakeSocket.all;
    const tick=patch=>ws.message('0|H0STCNT0|001|'+record('005930',{1:'100000',2:'70000',...patch}));
    tick({});
    assert.equal(ticks.length,0);
    ws.open();
    tick({35:'Y',2:'',13:''});
    assert.deepEqual(ticks,[{symbol:'005930',halted:true}]);
    ws.readyState=2;
    tick({});
    assert.equal(ticks.length,1);
    await assert.rejects(h.client.request(orderRequest),{code:'KIS_BLOCKED'});
    assert.equal(h.api().length,0);
  }finally{stream.close();}
});

test('실시간: 접속키, 구독·해제, 다건 체결, PINGPONG, 재연결, 종료',async()=>{
  FakeSocket.all=[];
  const h=harness(undefined,{client:{WebSocketImpl:FakeSocket}});
  const delays=[];
  const waiting=createKisClient({config,fetcher:h.fetcher,clock:()=>new Date(start),WebSocketImpl:FakeSocket,
    pause:ms=>ms>=1000?new Promise(resolve=>delays.push({ms,resolve})):Promise.resolve()});
  const ticks=[],statuses=[];
  const stream=waiting.stream(['005930','000660'],{onTick:t=>ticks.push(t),onStatus:s=>statuses.push(s)});
  await settled();
  const [first]=FakeSocket.all;
  assert.equal(first.url,streamUrl);
  const approval=h.calls.find(c=>c.path==='/oauth2/Approval');
  assert.deepEqual(approval.body,{grant_type:'client_credentials',appkey:config.appKey,secretkey:config.appSecret});
  first.open();
  const sent=()=>first.sent.map(JSON.parse).map(m=>[m.header.tr_type,m.body.input.tr_id,m.body.input.tr_key]);
  assert.deepEqual(sent(),[['1','H0STCNT0','005930'],['1','H0STCNT0','000660']]);
  assert.equal(JSON.parse(first.sent[0]).header.approval_key,'FAKE-APPROVAL');
  assert.ok(!first.sent.join('').includes(config.appSecret));

  first.message('0|H0STCNT0|002|'+record('005930')+'^'+record('000660',{2:'180000',3:'5',4:'-1000',5:'-0.55'}));
  first.message('0|H0STCNT0|001|'+record('035420')); // 구독하지 않은 종목
  first.message('0|H0STCNT0|001|short^data');
  first.message('not json');
  assert.equal(ticks.length,2);
  assert.deepEqual(ticks[0],{symbol:'005930',price:71000,change:500,changeRate:0.71,volume:12345,
    tradeDay:'2026-12-28',tradeTime:'10:00:05',at:new Date(start).toISOString(),halted:false});
  assert.deepEqual([ticks[1].price,ticks[1].change,ticks[1].changeRate],[180000,-1000,-0.55]);

  const ping=JSON.stringify({header:{tr_id:'PINGPONG',datetime:'20261228100000'}});
  first.message(ping);
  assert.equal(first.sent.at(-1),ping);

  first.sent.length=0;
  stream.update(['000660','035420']);
  assert.deepEqual(sent(),[['2','H0STCNT0','005930'],['1','H0STCNT0','035420']]);

  first.sent.length=0;
  const calls=h.calls.length;
  assert.equal(stream.renew(),true);
  assert.deepEqual(sent(),[['1','H0STCNT0','000660'],['1','H0STCNT0','035420']]);
  const send=first.send;
  first.send=()=>{throw Error('시세 구독 실패');};
  assert.equal(stream.renew(),false);
  assert.equal(first.readyState,1);
  assert.equal(h.calls.length,calls,'시세 재구독은 다른 요청이나 새 접속키를 만들지 않는다');
  first.send=send;

  first.close();
  assert.equal(stream.renew(),false);
  assert.deepEqual(statuses,['open','closed']);
  assert.equal(delays.at(-1).ms,1000);
  delays.at(-1).resolve();await settled();
  assert.equal(FakeSocket.all.length,2);
  FakeSocket.all[1].onerror({});
  assert.equal(delays.at(-1).ms,2000,'지연이 늘어난다');
  delays.at(-1).resolve();await settled();
  const third=FakeSocket.all[2];
  third.open();
  assert.deepEqual(third.sent.map(m=>JSON.parse(m).body.input.tr_key),['000660','035420']);
  assert.equal(h.calls.filter(c=>c.path==='/oauth2/Approval').length,1,'접속키를 다시 쓴다');
  stream.close();
  assert.equal(stream.renew(),false);
  assert.equal(third.readyState,3);
  assert.equal(statuses.at(-1),'closed');
  await settled();
  assert.equal(FakeSocket.all.length,3,'닫은 뒤에는 다시 붙지 않는다');
  assert.throws(()=>waiting.stream(Array.from({length:41},(_,i)=>String(100000+i))),{code:'KIS_INPUT'});
});

// ---- 가짜 KIS ----
function fake(options={}){
  const time={now:start};
  const kis=createFakeKis({clock:()=>new Date(time.now),...options});
  return {kis,time};
}
const buy=(kis,patch={})=>submitCash({request:kis.request,account:kis.account,side:'buy',symbol:'055550',shares:4,price:52400,...patch});

test('가짜: 12종목 시세·일봉·잔고가 실제 클라이언트와 같은 모양이다',async()=>{
  const {kis,time}=fake();
  assert.equal(fakeStocks.length,12);
  assert.equal((await kis.universe()).length,12);
  const first=await kis.quote('005930');
  assert.deepEqual(Object.keys(first),
    ['symbol','price','change','changeRate','open','high','low','volume','sector','halted','vi','at']);
  const seen=new Set();
  for(let i=0;i<10;i++){time.now+=13000;seen.add((await kis.quote('005930')).price);}
  assert.ok(seen.size>1,'가격이 움직인다');
  const bars=await kis.dailyBars('005930',60);
  assert.equal(bars.length,60);
  assert.ok(bars.every((b,i)=>b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)&&(!i||bars[i-1].date<b.date)));
  assert.deepEqual(await kis.dailyBars('005930',60),bars);
  const balance=await kis.balance();
  assert.equal(balance.totalAssetKrw,balance.depositKrw+balance.stockValueKrw);
  assert.ok(balance.holdings.length&&balance.holdings.every(h=>h.sellable<=h.shares));
});

test('가짜: submitCash 통과 뒤 open → partial → filled, reconcile까지',async()=>{
  const {kis,time}=fake();
  const before=await kis.balance();
  const {orderNo}=await buy(kis);
  assert.equal(kis.posts,1);
  const status=async()=>(await kis.orders({from:'2026-12-28',to:'2026-12-28'}))[0];
  assert.equal((await status()).status,'open');
  assert.ok((await kis.buyable('055550',52400)).amountKrw<before.depositKrw);
  time.now+=2500;
  assert.deepEqual([(await status()).status,(await status()).filled],['partial',2]);
  time.now+=3000;
  const done=await status();
  assert.deepEqual([done.status,done.filled,done.filledAmount,done.orderNo],['filled',4,209600,orderNo]);
  assert.deepEqual(await reconcile({request:kis.request,account:kis.account,now:new Date(time.now),
    order:{day:'2026-12-28',orderNo,side:'buy',symbol:'055550',shares:4,price:52400}}),{filled:4,amount:209600});
  const after=await kis.balance();
  assert.equal(after.holdings.find(h=>h.symbol==='055550').shares,4);
  assert.ok(after.depositKrw<before.depositKrw);
  await buy(kis,{side:'sell',shares:4});
  time.now+=6000;
  assert.equal((await kis.orders())[0].status,'filled');
  assert.ok(!(await kis.balance()).holdings.some(h=>h.symbol==='055550'));
  assert.equal(kis.posts,2);
  assert.ok((await kis.realizedPnl()).feeTaxKrw>0);
});

test('가짜: 응답 유실은 UNCONFIRMED이고 POST는 한 번뿐',async()=>{
  const lost=fake({scenario:'lostAck'});
  await assert.rejects(buy(lost.kis),{message:'KIS_CASH_UNCONFIRMED'});
  assert.equal(lost.kis.posts,1);
  assert.equal((await lost.kis.orders()).length,1,'증권사에는 접수돼 있다');
  const dropped=fake({scenario:['dropped']});
  await assert.rejects(buy(dropped.kis),{message:'KIS_CASH_UNCONFIRMED'});
  assert.equal(dropped.kis.posts,1);
  assert.equal((await dropped.kis.orders()).length,0);
});

test('가짜: 거래정지·VI·손실 초과·휴장·잔액 부족·조회 실패',async()=>{
  const halted=fake({scenario:{halted:'055550'}});
  assert.equal((await halted.kis.quote('055550')).halted,true);
  assert.equal((await halted.kis.quote('005930')).halted,false);
  await assert.rejects(buy(halted.kis),{message:'KIS_CASH_UNCONFIRMED'});
  assert.equal((await halted.kis.orders()).length,0);

  const {kis}=fake();
  const normal=await kis.balance();
  Object.assign(kis.scenario,{loss:true,vi:true});
  const lost=await kis.balance();
  assert.ok(normal.totalAssetKrw-lost.totalAssetKrw>=1000000);
  assert.ok(lost.prevTotalAssetKrw-lost.totalAssetKrw>=1000000);
  assert.ok((await kis.realizedPnl()).realizedKrw<=-1000000);
  assert.equal((await kis.quote('005930')).vi,true);

  assert.equal(await fake().kis.isTradingDay('2026-12-28'),true);
  assert.equal(await fake().kis.isTradingDay('2026-12-31'),false);
  assert.equal(await fake().kis.isTradingDay('2026-12-27'),false);
  assert.equal(await fake({scenario:'holiday'}).kis.isTradingDay('2026-12-28'),false);

  const poor=fake({scenario:'noCash'});
  await assert.rejects(buy(poor.kis),{message:'KIS_CASH_BLOCKED'});
  assert.equal(poor.kis.posts,0);

  const down=fake({scenario:'offline'});
  await assert.rejects(down.kis.balance(),{code:'KIS_NETWORK'});

  const stuck=fake({scenario:'partialOnly'});
  await buy(stuck.kis);stuck.time.now+=60000;
  assert.equal((await stuck.kis.orders())[0].status,'partial');
});

test('가짜: stream이 시세를 보내고 close 뒤 멈춘다',async()=>{
  const {kis}=fake({tickMs:5});
  const ticks=[],statuses=[];
  let stream;
  await new Promise(resolve=>{
    stream=kis.stream(['005930','000660'],{onStatus:s=>statuses.push(s),
      onTick:t=>{ticks.push(t);if(ticks.length>=4)resolve();}});
  });
  stream.update(['035420']);
  stream.close();
  const count=ticks.length;
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(ticks.length,count);
  assert.deepEqual(statuses,['open','closed']);
  assert.equal(ticks[0].tradeDay,'2026-12-28');
  assert.equal(ticks[0].tradeTime,'10:00:00');
});

test('SOR 통합 시세와 연장장 호가 확인 뒤에만 SOR 지정가 전송',async()=>{
  FakeSocket.all=[];
  const h=harness(call=>{
    if(call.path===paths.daily)return [{rt_cd:'0',output2:[]}];
    if(call.path===paths.quote)return [{rt_cd:'0',output:{stck_shrn_iscd:'005930',stck_prpr:'70000',prdy_vrss:'0',
      prdy_vrss_sign:'3',prdy_ctrt:'0',stck_oprc:'70000',stck_hgpr:'70000',stck_lwpr:'70000',acml_vol:'10'}}];
    return [{rt_cd:'0',output:{}}];
  },{client:{route:'SOR',WebSocketImpl:FakeSocket}});
  h.time.now=start-5400000;
  await h.client.quote('005930');
  await h.client.dailyBars('005930');
  assert.deepEqual(h.api().map(c=>c.params.FID_COND_MRKT_DIV_CODE),['UN','UN']);
  const stream=h.client.stream(['005930'],{onTick:()=>{},onStatus:()=>{}});
  try{
    await settled();
    const ws=FakeSocket.all[0];ws.open();
    assert.equal(JSON.parse(ws.sent[0]).body.input.tr_id,'H0UNCNT0');
    const request={...orderRequest,params:{...orderParams,EXCG_ID_DVSN_CD:'SOR'}};
    const sendTick=ask=>ws.message('0|H0UNCNT0|001|'+record('005930',{1:'083000',2:'70000',10:ask,11:'69900'}));
    sendTick('71000');
    await assert.rejects(h.client.request(request),{code:'KIS_BLOCKED'});
    sendTick('70000');
    await h.client.request(request);
    assert.deepEqual(h.api().filter(c=>c.method==='POST').map(c=>c.body.EXCG_ID_DVSN_CD),['SOR']);
  }finally{stream.close();}
});

test('자동 재발급 금지 시 캐시 누락·키 불일치·만료에서 네트워크 호출 0회',async()=>{
  const {withCachedMarketData}=await import('../desk-app/lib/kis.js');
  const folder=await mkdtemp(join(tmpdir(),'desk-cache-only-')),file=join(folder,'fake.json');
  try{
    const opts={tokenCache:file,cacheOnly:true};
    const missing=harness(undefined,{client:opts});
    await assert.rejects(missing.client.request(buyableRequest),{code:'KIS_AUTH'});
    assert.equal(missing.calls.length,0);
    const fake=harness(undefined,{client:{tokenCache:file}});
    await fake.client.request(buyableRequest);
    // 같은 프로세스에서 외부 갱신을 인식하고 인증 요청 없이 조회를 재개한다.
    await missing.client.request(buyableRequest);
    assert.deepEqual(missing.calls.map(c=>c.path),[paths.buyable]);
    const read=harness(undefined,{client:opts});
    await read.client.request(buyableRequest);
    assert.equal(read.calls.length,1);
    assert.equal(read.calls[0].path,paths.buyable);
    const meta={file,...config,now:start};
    assert.equal(await withCachedMarketData(meta,t=>t===issued),true);
    await assert.rejects(withCachedMarketData({...meta,appKey:'other'},()=>true));
    read.time.now+=86400000;
    await assert.rejects(read.client.request(buyableRequest),{code:'KIS_AUTH'});
    assert.equal(read.calls.length,1);
    await assert.rejects(withCachedMarketData({...meta,now:read.time.now},()=>true));
    const wrong=harness(undefined,{client:{...opts,config:{...config,appKey:'anotherAppKey00000000'}}});
    await assert.rejects(wrong.client.request(buyableRequest),{code:'KIS_AUTH'});
    assert.equal(wrong.calls.length,0);
  }finally{await rm(folder,{recursive:true,force:true});}
});

test('종목별 분봉과 뉴스는 통합 GET 조회만 하며 다른 날과 미래, 중복 분봉을 제거한다',async()=>{
  const row={stck_bsop_date:'20261228',stck_cntg_hour:'095900',stck_oprc:'71000',stck_prpr:'71200',stck_hgpr:'71300',stck_lwpr:'70900',cntg_vol:'61'};
  const h=harness(c=>[c.path===paths.headlines?{rt_cd:'0',output:[]}:{rt_cd:'0',output2:[
    row,row,{...row,stck_cntg_hour:'100100'},{...row,stck_bsop_date:'20261227'}]}],{client:{route:'SOR'}});
  const bars=await h.client.minuteBars('005930','2026-12-28',600);
  assert.equal(bars.length,1);assert.equal(bars[0].minute,599);assert.equal(bars[0].volume,61);
  assert.deepEqual(await h.client.headlines('005930'),[]);
  assert.deepEqual(h.api().map(c=>[c.method,c.headers.tr_id,c.params.FID_INPUT_ISCD]),
    [['GET','FHKST03010230','005930'],['GET','FHKST01011800','005930']]);
  assert.equal(h.api()[0].params.FID_COND_MRKT_DIV_CODE,'UN');
});

test('연구용 KRX 수급은 종목별 읽기 전용 경로만 사용한다',async()=>{
  const data=[{stck_bsop_date:'20261224',frgn_ntby_qty:'-120',orgn_ntby_qty:'80'}];
  const {client,api}=harness(()=>[{rt_cd:'0',output:data}]);
  assert.deepEqual(await client.investors('005930'),data);
  assert.equal(api().length,1);
  const [call]=api();
  assert.equal(call.method,'GET');
  assert.equal(call.path,'/uapi/domestic-stock/v1/quotations/inquire-investor');
  assert.equal(call.headers.tr_id,'FHKST01010900');
  assert.deepEqual(call.params,{FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:'005930'});
  await assert.rejects(client.investors('invalid'));
  assert.equal(api().length,1);
});

test('원장 초과 시 GET 단계적 복구, 주문은 단 한 번, 다음 호출까지 대기',async()=>{
  const limit=[{rt_cd:'1',msg_cd:'EGW00215'},{status:500}];
  const ok=[{rt_cd:'0',output:{}}];
  const h=harness((c,calls)=>calls.filter(r=>r.path===paths.buyable).length<3||c.method==='POST'?limit:ok);
  await h.client.request(buyableRequest);
  assert.deepEqual(h.pauses,[1500,3000]);
  await assert.rejects(h.client.request(orderRequest),{code:'KIS_HTTP'});
  await h.client.request(buyableRequest);
  assert.equal(h.api().filter(x=>x.method==='POST').length,1);
  assert.deepEqual(h.pauses,[1500,3000,1100,1500]);
  const fail=harness(()=>[{rt_cd:'1',error_code:'EGW00215'},{status:500}]);
  await assert.rejects(fail.client.request(buyableRequest));
  assert.equal(fail.api().length,3);
  await assert.rejects(fail.client.request(orderRequest));
  assert.deepEqual(fail.pauses,[1500,3000,6000]);
});
test('겹치는 시세·계좌 내역 GET만 공유하고 다음 조회는 다시 요청한다',async()=>{
  for(const [path,tr] of [[paths.quote,'FHKST01010100'],[paths.balance,'TTTC8434R'],[paths.ccld,'TTTC0081R']]){
    const h=harness(()=>[{rt_cd:'0',output:[{v:1}]}]);
    const q={method:'GET',path,tr,params:path===paths.quote?{FID_INPUT_ISCD:'005930'}:ids};
    const [a,b]=await Promise.all([h.client.request(q),h.client.request(q)]);
    assert.equal(h.api().length,1);
    a.output[0].v=2;
    assert.equal(b.output[0].v,1);
    await h.client.request(q);
    assert.equal(h.api().length,2);
  }
});

test('미수 없는 금액과 수량만 주문 가능액으로 읽고 누락·오류를 다른 한도로 대체하지 않는다',async()=>{
  const output={nrcvb_buy_amt:'149000',nrcvb_buy_qty:'2',max_buy_amt:'999999',max_buy_qty:'14'};
  for(const [patch,expected] of [[{},{amountKrw:149000,shares:2}],
    [{nrcvb_buy_qty:'0',nrcvb_buy_amt:'0'},{amountKrw:0,shares:0}],
    [{nrcvb_buy_qty:undefined}],[{nrcvb_buy_amt:''}],[{nrcvb_buy_amt:'-1'}],[{nrcvb_buy_qty:'1.5'}],
    [{nrcvb_buy_qty:'2.00000000000000001'}],[{nrcvb_buy_amt:'9007199254740993'}]]){
    const h=harness(()=>[{rt_cd:'0',output:{...output,...patch}}]);
    const run=h.client.buyable('005930',70000);
    if(expected)assert.deepEqual(await run,expected);
    else await assert.rejects(run,{code:'KIS_INVALID'});
    assert.equal(h.api().length,1);
    const [call]=h.api();
    assert.equal(call.method,'GET');
    assert.equal(call.path,paths.buyable);
    assert.deepEqual(call.params,{...ids,PDNO:'005930',ORD_UNPR:'70000',ORD_DVSN:'01',
      CMA_EVLU_AMT_ICLD_YN:'N',OVRS_ICLD_YN:'N'});
  }
  const h=harness();
  for(const [s,p] of [['005930',0],['005930',-70000],['005930',70000.1],['00593',70000]])
    await assert.rejects(h.client.buyable(s,p),{code:'KIS_INPUT'});
  assert.equal(h.calls.length,0);
});

test('취소 가능 잔량은 같은 주문번호 한 건만 인정하고 번호 손상·중복은 0건으로 간주하지 않는다',async()=>{
  const first={odno:'0000000123',psbl_qty:'2'},other={odno:'124',psbl_qty:'5'};
  for(const [rows,expected] of [[[],0],[[other],0],[[other,first],2],[[{...first,odno:'123'}],2],
    [[first,{...first,odno:'123'}]],[[{...first,psbl_qty:'-1'}]],[[{...first,psbl_qty:undefined}]],
    [[{...first,odno:'12x3'}]],[[{...first,odno:'00123.0'}]],[[null]]]){
    const h=harness(()=>[{rt_cd:'0',output:rows}]);
    const run=h.client.remainingFor('0000000123');
    if(expected==null)await assert.rejects(run,{code:'KIS_INVALID'});
    else assert.equal(await run,expected);
    assert.deepEqual(h.api().map(c=>[c.method,c.path]),[['GET',paths.cancellable]]);
  }
});

test('잘못된 주문 날짜와 취소 조회 번호는 요청하기 전에 거절한다',async()=>{
  const h=harness();
  for(const from of ['2026-02-29','2026-13-01','2026-10-99','2026-12-28T00:00:00Z'])
    await assert.rejects(h.client.orders({from}),{code:'KIS_INPUT'});
  for(const no of ['0','',null,'123.0','1x3',true])
    await assert.rejects(h.client.remainingFor(no),{code:'KIS_INPUT'});
  assert.equal(h.calls.length,0);
});

test('SOR 정정취소 가능 수량 및 원주문 확인 후에만 잔량 취소, POST 재전송·직접 호출 금지',async()=>{
  const order={day:'2026-12-28',time:'09:54:59',orderNo:'0000000123',route:'SOR',
    symbol:'005930',side:'buy',shares:3,filled:1,remaining:2,price:70000};
  const row={ord_gno_brno:'00950',odno:order.orderNo,orgn_odno:'0000000000',pdno:order.symbol,ord_tmd:'095459',
    sll_buy_dvsn_cd:'02',ord_qty:'3',ord_unpr:'70000',tot_ccld_qty:'1',psbl_qty:'2',ord_dvsn_cd:'00',excg_id_dvsn_cd:'SOR'};
  for(const changed of [null,{psbl_qty:'1'},{pdno:'000660'},{ord_tmd:'095500'},{ord_gno_brno:''},{sll_buy_dvsn_cd:'01'}]){
    let claimed=0;
    const h=harness(c=>c.method==='GET'?[{rt_cd:'0',output:[{...row,...changed}]}]:[{rt_cd:'0',output:{ODNO:'0000000124'}}],{client:{route:'SOR'}});
    const run=h.client.cancelRemainder(order,async()=>{claimed++;},()=>{});
    if(changed)await assert.rejects(run);else await run;
    assert.equal(claimed,changed?0:1);
    assert.equal(h.api().filter(c=>c.method==='POST').length,claimed);
    if(!changed){
      const post=h.api().at(-1);
      assert.equal(post.headers.tr_id,'TTTC0013U');
      assert.equal(post.body.RVSE_CNCL_DVSN_CD,'02');
      assert.equal(post.body.ORD_QTY,'2');
      assert.equal(post.body.QTY_ALL_ORD_YN,'Y');
      await assert.rejects(h.client.request({method:'POST',path:paths.cancel,tr:'TTTC0013U',params:post.body}),{code:'KIS_BLOCKED'});
    }
  }
});

test('SOR 120만 원 신규 1주는 KIS 전송 검사 통과, 복수 수량 및 가격 초과는 차단',async()=>{
  const h=harness(call=>call.path===paths.buyable?
    [{rt_cd:'0',output:{nrcvb_buy_amt:'2000000',nrcvb_buy_qty:'2'}}]:
    [{rt_cd:'0',output:{ODNO:'0000000123'}}],{client:{route:'SOR'}});
  const {request,account}=h.client;
  await submitCash({request,account,side:'buy',symbol:'005930',shares:1,price:1200000,route:'SOR'});
  for(const [ORD_QTY,ORD_UNPR] of [['1','1201000'],['2','600000']]){
    await assert.rejects(request({...orderRequest,params:{...orderParams,EXCG_ID_DVSN_CD:'SOR',ORD_QTY,ORD_UNPR}}),{code:'KIS_BLOCKED'});
  }
  assert.equal(h.api().filter(c=>c.method==='POST').length,1);
});
