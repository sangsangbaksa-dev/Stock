import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createKisClient,paths} from '../desk-app/lib/kis.js';

const config={mode:'real',appKey:'mock',appSecret:'mock',account:'00000000',product:'01'};
const params={CANO:config.account,ACNT_PRDT_CD:'01',PDNO:'005930',ORD_DVSN:'00',
  ORD_QTY:'2',ORD_UNPR:'70000',EXCG_ID_DVSN_CD:'KRX',SLL_TYPE:'',CNDT_PRIC:''};
const post={method:'POST',path:paths.order,tr:'TTTC0012U',params};
const blocked={code:'KIS_BLOCKED',sent:false};
function setup(reply=()=>Response.json({rt_cd:'0',output:{ODNO:'123'}})){
  let socket,posts=0;
  const fetcher=async(url,init)=>{
    if(url.pathname==='/oauth2/tokenP')return Response.json({access_token:'mock'});
    if(url.pathname==='/oauth2/Approval')return Response.json({approval_key:'mock'});
    if(init.method==='POST')posts++;
    return reply();
  };
  class Socket{
    constructor(){socket=this;this.readyState=1;}
    send(){}
    close(){this.readyState=3;this.onclose?.();}
  }
  const client=createKisClient({config,fetcher,intervalMs:0,WebSocketImpl:Socket,
    clock:()=>new Date('2026-12-28T10:00:00+09:00')});
  const tick=(patch={})=>{
    const f=Array(46).fill('0');
    Object.assign(f,{0:'005930',1:'095959',2:'70000',13:'500',33:'20261228',35:'N',...patch});
    socket.onmessage({data:'0|H0STCNT0|001|'+f.join('^')});
  };
  async function subscribe(){
    const stream=client.stream(['005930']);
    await new Promise(resolve=>setImmediate(resolve));
    socket.onopen();
    return stream;
  }
  return {client,posts:()=>posts,tick,subscribe};
}

test('현금주문은 실시간 구독 중 해당 종목의 최근 정상 체결만 허용한다',async t=>{
  const h=setup(),stream=await h.subscribe();
  t.after(()=>stream.close());
  const send=()=>h.client.request(post);
  let volume=500;
  const nextTick=(patch={})=>h.tick({13:String(++volume),...patch});
  await assert.rejects(send(),blocked);
  for(const patch of [{1:'095900'},{1:'100030'},{1:'246060'},{2:'71000'},{13:'0'},
    {33:'20261227'},{35:'Y'},{35:''}]){
    nextTick();nextTick(patch);
    await assert.rejects(send(),blocked);
  }
  nextTick();stream.update([]);
  await assert.rejects(send(),blocked);
  stream.update(['005930']);
  await assert.rejects(send(),blocked);
  assert.equal(h.posts(),0);
  h.tick({13:String(volume)}); // 재구독 전에 이미 본 체결은 다시 사용할 수 없다.
  await assert.rejects(send(),blocked);
  nextTick();await send();stream.close();
  await assert.rejects(send(),blocked);
  assert.equal(h.posts(),1);
});

test('주문 금액 초과·비숫자·빈 종목·시장가·공매도는 요청 전 차단한다',async()=>{
  const h=setup();
  for(const patch of [{ORD_QTY:'15'},{PDNO:'A00001'},{PDNO:'000000'},{ORD_DVSN:'01'},{SLL_TYPE:'02'}])
    await assert.rejects(h.client.request({...post,params:{...params,...patch}}),blocked);
  assert.equal(h.posts(),0);
});

test('전송 큐에서 대기 중 정지하면 실제 전송 직전 차단한다',async t=>{
  const h=setup(),stream=await h.subscribe();
  t.after(()=>stream.close());
  h.tick();
  let stopped=false;
  const pending=h.client.request({...post,beforeSend(){if(stopped)throw Error('stop');}});
  stopped=true;
  await assert.rejects(pending,blocked);
  assert.equal(h.posts(),0);
  await h.client.request({...post,beforeSend(){}});
  assert.equal(h.posts(),1);
});

test('거래 ID 불일치·거절과 접수 혼재·오류 응답은 거절 확정이나 재전송을 하지 않는다',async()=>{
  for(const reply of [
    ()=>Response.json({rt_cd:'1',msg_cd:'APBK0919'},{headers:{tr_id:'TTTC0011U'}}),
    ()=>Response.json({rt_cd:'1',msg_cd:'APBK0919',output:{ODNO:'123'}}),
    ()=>Response.json({rt_cd:'1',msg_cd:'EGW00201'}),
    ()=>Response.json({rt_cd:'0',error_code:'EGW00123'}),
    ()=>Response.json({rt_cd:''})
  ]){
    const h=setup(reply);
    await assert.rejects(h.client.request(post),{code:'KIS_INVALID',sent:true});
    assert.equal(h.posts(),1);
  }
});

test('불완전하거나 모순된 주문 행이 하나라도 있으면 전체 내역 확인을 중단한다',async()=>{
  const row={ord_dt:'20261228',odno:'123',sll_buy_dvsn_cd:'02',pdno:'005930',ord_qty:'2',
    tot_ccld_qty:'1',tot_ccld_amt:'70000',ord_unpr:'70000',rmn_qty:'1'};
  for(const patch of [{odno:''},{pdno:''},{ord_dt:'20261227'},{tot_ccld_qty:'2'},{tot_ccld_amt:'0'},
    {ord_unpr:'-1'},{cnc_cfrm_qty:'1'},{rjct_qty:'1'}]){
    const h=setup(()=>Response.json({rt_cd:'0',output1:[{...row,odno:'456'},{...row,...patch}]}));
    await assert.rejects(h.client.orders(),{code:'KIS_INVALID'});
    assert.equal(h.posts(),0);
  }
});
