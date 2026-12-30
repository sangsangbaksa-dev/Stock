import test from 'node:test';
import assert from 'node:assert/strict';
import {breadth,simulate,evidence,feedback,investorFlow,compare} from '../desk-app/lib/strategy-study.js';

const day='2026-12-29', symbol='005930';
const bars=Array.from({length:400},(_,i)=>({date:new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10),open:100000+i,close:100000+i,volume:50}));
test('거래정지 일봉은 날짜·평가만 남기고 진입과 청산 체결을 만들지 않는다', () => {
  const sample = bars.slice(0,67);
  assert.equal(simulate(sample,day,new Map()).results[0].trades,1);
  for (const index of [60,61,66]) {
    const stopped = sample.with(index,{...sample[index],open:0,volume:0});
    const market = breadth(Array(12).fill(stopped),day);
    assert.equal(market.has(sample[index].date),false);
    const result = simulate(stopped,day,market).results[0];
    assert.equal(result.trades,0);
    assert.equal(result.open,index===66);
    if(index===66)assert.equal(simulate([...stopped,bars[67]],day,market).results[0].trades,1);
  }
  assert.throws(()=>simulate(sample.with(61,{...sample[61],open:0}),day,new Map()),/형식/);
});
test('과거 완료봉만 사용, 비용 차감, 약세장 진입 보류',()=>{
  const market=breadth(Array(12).fill(bars),day);
  const a=simulate(bars,day,market);
  assert.equal(a.market.regime,'강세');
  assert.ok(a.results[0].trades>0 && a.results[0].net<0 && a.results[0].drawdown<0);
  assert.deepEqual(a,simulate([...bars,{date:day,close:1}],day,market));
  const down=bars.map(b=>({...b,close:200000-b.close}));
  const b=simulate(bars,day,breadth(Array(12).fill(down),day));
  assert.equal(b.market.regime,'약세');
  assert.equal(b.results[1].trades,0);
  assert.equal(b.results[1].net,null);
  assert.throws(()=>simulate([...bars,bars.at(-1)],day,market));
});
test('본문 중복·미래·부인·정정 분리',()=>{
  const now=new Date('2026-12-29T07:30:00+09:00');
  const d={symbol,kind:'filing',body:'정정 공시. 횡령 의혹은 사실무근이라고 부인했습니다. 공급계약 체결을 공시했습니다.',publishedAt:now.toISOString()};
  assert.deepEqual(evidence([d,d,{...d,symbol:'000660'},{...d,body:d.body+' 유상증자',publishedAt:new Date(+now+10).toISOString()}],symbol,now),
    {news:0,filing:1,risk:0,positive:1,uncertain:1,correction:1});
});
test('5영업일 수급 부호와 결측',()=>{
  const rows=Array.from({length:5},(_,i)=>({stck_bsop_date:'2026122'+i,frgn_ntby_qty:'-10',orgn_ntby_qty:'+5'}));
  assert.deepEqual(investorFlow(rows,'2026-12-24'),{foreign:-50,institution:25,date:'2026-12-24'});
  assert.equal(investorFlow(rows,'2026-12-25'),null);
  assert.equal(investorFlow([...rows,rows.at(-1)],'2026-12-24'),null);
});
test('연구 자료의 달력 일자·5거래일 정렬과 안전한 정수 합계를 확인한다',()=>{
  const now=new Date('2026-03-02T10:00:00+09:00'),news={symbol,kind:'news',body:'가상 기업의 영업이익 증가 사실을 공시했습니다.'};
  const dated=publishedAt=>({...news,publishedAt});
  const none={news:0,filing:0,risk:0,positive:0,uncertain:0,correction:0};
  assert.deepEqual(evidence([dated('2026-02-30T09:00:00+09:00'),dated('2026-03-02T09:00:00'),
    dated('2026-03-02T24:00:00+09:00'),dated({toString:null})],symbol,now),none);
  assert.deepEqual(evidence([dated('2026-03-02T00:00:00Z')],symbol,now),{...none,news:1,positive:1});
  const dates=['2026-12-18','2026-12-21','2026-12-22','2026-12-23','2026-12-24'];
  const rows=dates.map(stck_bsop_date=>({stck_bsop_date,frgn_ntby_qty:'4',orgn_ntby_qty:'-2'}));
  assert.equal(investorFlow(null,dates.at(-1)),null);
  assert.equal(investorFlow([null,...rows],dates.at(-1),dates)?.foreign,20);
  assert.equal(investorFlow(rows,dates.at(-1),dates.slice(1)),null);
  assert.equal(investorFlow(rows,dates.at(-1),dates.with(0,'2026-12-17')),null);
  assert.equal(investorFlow(rows.with(0,{...rows[0],frgn_ntby_qty:String(Number.MAX_SAFE_INTEGER)}),dates.at(-1),dates),null);
});

test('체결 매칭·미매칭·실제 손실 피드백',()=>{
  const row={symbol,side:'buy',filled:2,filledAmount:20000};
  const fills=feedback([row,{...row,source:'external'},{...row,side:'sell',filled:3,filledAmount:27000}],symbol);
  assert.equal(fills.net,-2074);assert.equal(fills.unmatched,1);
  const study=simulate(bars,day,new Map());
  assert.match(compare({study,fills},'buy').reasons.join(),/진입 기준 재검토/);
});
