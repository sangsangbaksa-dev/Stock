import test from 'node:test';
import assert from 'node:assert/strict';
import {localBroker} from '../lib/stock-desk-broker.js';

const config={mode:'real',account:'12345678',product:'01',appKey:'mock',appSecret:'mock'};
const symbol='005930',path='/uapi/domestic-stock/v1/trading/order-cash';
const params={CANO:config.account,ACNT_PRDT_CD:config.product,PDNO:symbol,ORD_DVSN:'00',ORD_QTY:'1',
  ORD_UNPR:'70000',EXCG_ID_DVSN_CD:'KRX',SLL_TYPE:'',CNDT_PRIC:''};
const quote={stck_shrn_iscd:symbol,temp_stop_yn:'N',vi_cls_code:'N',stck_prpr:'70000',bstp_kor_isnm:'test'};
function fixture(reply){
  const calls=[];
  const broker=localBroker(config,async(url,options)=>{
    calls.push({url,options});
    if(String(url).endsWith('/tokenP'))return Response.json({access_token:'mock',token_type:'Bearer'});
    return reply({tr_id:options.headers.tr_id});
  });
  return {broker,calls};
}
test('only the expected transaction, exchange, side and limit type reach KIS',async()=>{
  const {broker,calls}=fixture(headers=>Response.json({rt_cd:'0',output:quote},{headers}));
  assert.deepEqual(await broker.quote(symbol),{price:70000,sector:'test'});
  assert.equal(calls[1].options.headers.tr_id,'FHKST01010100');
  assert.equal(calls[1].options.headers.tr_cont,'');
  const intent={path,method:'POST',tr:'TTTC0012U',params};
  for(const change of [{tr:'VTTC0012U'},{tr:'TTTC0011U'},{tr:'TTTC0081R'},
    {params:{...params,ORD_DVSN:'01'}},{params:{...params,EXCG_ID_DVSN_CD:'NXT'}},
    {params:{...params,CANO:'00000000'}},{params:{...params,SLL_TYPE:'05'}}])
    await assert.rejects(broker.request({...intent,...change}),/blocked/);
  assert.equal(calls.length,2);
});
test('quotes reject repeated JSON fields, wrong transaction and non-decimal prices',async()=>{
  for(const reply of [
    headers=>new Response('{"rt_cd":"1","rt_cd":"0","output":'+JSON.stringify(quote)+'}',
      {headers:{...headers,'content-type':'application/json'}}),
    ()=>Response.json({rt_cd:'0',output:quote},{headers:{tr_id:'TTTC0081R'}}),
    headers=>Response.json({rt_cd:'0',output:{...quote,stck_prpr:'7e4'}},{headers})
  ]){
    const {broker,calls}=fixture(reply);
    await assert.rejects(broker.quote(symbol),/blocked/);
    assert.equal(calls.length,2);
  }
});
