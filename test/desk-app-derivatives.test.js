import test from 'node:test';
import assert from 'node:assert/strict';
import {parseContracts,readBoard,riskInputs,createDerivatives} from '../desk-app/lib/derivatives.js';
import {buildPrompt} from '../desk-app/lib/astra.js';
import {paths} from '../desk-app/lib/kis.js';

const day='2026-12-29',at=Date.parse(day+'T10:00:00+09:00');
const lines=[
 '1|A01703|ABC|F 202703| |00000.00|1|2001|KOSPI200',
 '1|A01706|ABC|F 202706| |00000.00|2|2001|KOSPI200',
 '5|B01701A01|ABC|C 202701 1,000.0|3|01000.00| |2001|KOSPI200',
 '5|B01701800|ABC|C 202701 800.0|3|00800.00| |2001|KOSPI200',
 '6|C01701800|ABC|P 202701 800.0|2|00800.00| |2001|KOSPI200',
 'L|B01701801|ABC|C 202701 801.0|1|00801.00| |2001|KOSPI200'];
const list=parseContracts(lines.join('\n'),day);
function mock(overrides={},calls=[]){
  return async ({method,path,tr,params})=>{
    assert.equal(method,'GET');assert.equal(path,paths.derivativeQuote);assert.equal(tr,'FHMIF10000000');
    const code=params.FID_INPUT_ISCD;calls.push(code);
    const kind=code[0]==='A'?'F':code[0]==='B'?'C':'P',f=kind==='F';
    assert.deepEqual(params,{FID_INPUT_ISCD:code,FID_COND_MRKT_DIV_CODE:f?'F':'O'});
    return {output3:{hts_kor_isnm:'KOSPI200',bstp_nmix_prpr:'801.00'},
      output1:{hts_kor_isnm:f?'F 202703':kind+' 202701 800.0',futs_prpr:f?'803.00':'15.50',
        acml_vol:'500',futs_prdy_ctrt:'1.20',mrkt_basis:'2.00',hts_ints_vltl:'31.45',acpr:'800.00',
        futs_last_tr_date:f?'20270311':'20270114',...overrides[kind]}};
  };
}
test('지수선물 최근월과 같은 월물·행사가의 콜풋만 GET으로 읽는다',async()=>{
  const calls=[],board=await readBoard(list,mock({},calls),day);
  assert.deepEqual(calls,['A01703','B01701800','C01701800']);
  assert.deepEqual(riskInputs({...board,at},at),{futureChangeBps:120,basisBps:25,callIvBps:3145,putIvBps:3145});
  assert.throws(()=>parseContracts([...lines,lines[0]].join('\n'),day));
});
test('만기·행사가·상품명 불일치, 거래량 없음, 옵션 한쪽 누락은 추정하지 않는다',async()=>{
  for(const bad of [{acpr:'805'},{futs_last_tr_date:'20270113'},{hts_kor_isnm:'C 202701 800.0'},{acml_vol:'0'},{hts_ints_vltl:'NaN'}]){
    const board=await readBoard(list,mock({P:bad}),day);
    assert.ok(board.future);assert.equal(board.call,undefined);assert.equal(board.put,undefined);
  }
  await assert.rejects(readBoard(list,mock({F:{mrkt_basis:'20'}}),day));
  assert.equal((await readBoard({...list,options:list.options.slice(0,2)},mock(),day)).call,undefined);
});
test('조회 지연, 장외, 미래, 만기일은 판단에서 제외하고 모델에 계좌·원문을 노출하지 않는다',async()=>{
  const b={...await readBoard(list,mock(),day),at};
  for(const now of [at-1,at+300000,at+86400000])assert.deepEqual(riskInputs(b,now),{});
  const night=at+12*3600000;
  assert.deepEqual(riskInputs({...b,at:night},night),{});
  const rows=[{id:0}],base=buildPrompt(rows);
  assert.equal(buildPrompt(rows,{basisBps:'unsafe',futureChangeBps:10}),base);
  const prompt=buildPrompt(rows,{...riskInputs(b,at),account:'unsafe'});
  assert.match(prompt,/3145/);assert.doesNotMatch(prompt,/unsafe|B01701/);
  assert.deepEqual(riskInputs({...b,future:{...b.future,date:day}},at),{});
});
test('마스터 장애는 주문 경로에 전달하지 않고 중복 호출도 제한한다',async()=>{
  let count=0;
  const svc=createDerivatives(()=>assert.fail(),{now:()=>at,fetcher:async()=>{count++;throw Error('offline');}});
  assert.deepEqual(await Promise.all([svc.refresh(),svc.refresh()]),[{},{}]);
  assert.equal(count,1);assert.equal(svc.peek(),null);
});
