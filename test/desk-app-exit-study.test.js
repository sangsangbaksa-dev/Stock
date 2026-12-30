import assert from 'node:assert/strict';
import test from 'node:test';
import {exitInputs,exitPath,studyExits,exitRules} from '../desk-app/lib/exit-study.js';
import {simulatedCost} from '../desk-app/lib/trading-cost.js';

const fixture=()=>{
  const bars=[];
  for(let day=Date.UTC(2019,0,2);bars.length<110;day+=86400000){
    const d=new Date(day);
    if([0,6].includes(d.getUTCDay()))continue;
    const price=93900+bars.length*100;
    bars.push({date:d.toISOString().slice(0,10),open:price,close:price,volume:4000});
  }
  return bars;
};
const arrange=(bars,p)=>{
  for(const [k,value] of p.entries())Object.assign(bars[61+k],{open:value,close:value});
  const rules=exitInputs(bars);
  // 개별 청산 시나리오는 진입 규칙 변동의 영향을 받지 않게 고정한다.
  return rules.map(s=>({...s,down:false,ma5:107000}));
};
test('이전 종가까지의 진입 판단과 다음 시가 매도에는 체결 당일 종가·거래량·미래 가격을 넣지 않는다',()=>{
  const bars=fixture(),signals=arrange(bars,[100000,110000,106000,105000,99000]);
  const trade=exitPath(bars,signals,61,5,'trail');
  assert.deepEqual(trade.sales,[{date:bars[64].date,shares:9,price:105000,kind:'profit'}]);
  const before=exitInputs(bars)[63];
  for(const b of bars.slice(64)){b.close=300000;b.volume=0;}
  assert.deepEqual(before,exitInputs(bars)[63]);
  assert.deepEqual(exitPath(bars,signals,61,5,'trail'),trade);
  const cost=simulatedCost('buy',900000)+simulatedCost('sell',945000);
  assert.equal(trade.net,(45000-cost)*10000/900000);
  assert.equal(trade.stress,(45000-2*cost)*10000/900000);
});
test('시가 재확인 실험은 조건이 풀리면 매도하지 않고, 유지되면 다음 종가에만 체결한다',()=>{
  const bars=fixture(),signals=arrange(bars,[100000,110000,106000,109000,112000,110000]);
  const rebound=exitPath(bars,signals,61,5,'trail',true);
  assert.equal(rebound.declined,1);
  assert.equal(rebound.early,false);
  bars[64].open=105000;
  bars[64].close=101000;
  assert.equal(exitPath(bars,signals,61,5,'trail',true).sales[0].price,101000);
});
test('분할 익절은 한 번만 하고 잔량의 손절과 거래비용을 함께 계산한다',()=>{
  const bars=fixture(),signals=arrange(bars,[100000,110000,106000,105000,104000,98000,96000,100000]);
  const r=exitPath(bars,signals,61,7,'partial');
  assert.deepEqual(r.sales.map(s=>[s.shares,s.kind]),[[5,'partial'],[4,'stop']]);
  assert.equal(r.days,(3*5+6*4)/9);
  assert.equal(r.shares,9);
  const cost=simulatedCost('buy',900000)+simulatedCost('sell',525000)+simulatedCost('sell',384000);
  assert.equal(r.net,(9000-cost)*10000/900000);
});
test('거래정지 시가에서는 매매하지 않고 만기 평가를 미체결로 따로 센다',()=>{
  const bars=fixture(),signals=arrange(bars,[100000,110000,106000,105000,99000]);
  for(const b of [bars[64],bars[65]])Object.assign(b,{open:0,volume:0});
  const r=exitPath(bars,signals,61,4,'trail');
  assert.equal(r.skipped,1);
  assert.equal(r.unfilled,9);
  assert.equal(r.sales[0].kind,'mark');
  assert.equal(exitPath(bars,signals,64,4,'trail'),null);
});
test('같은 진입만 비교하고 기준일보다 늦은 일봉은 결과에 영향을 주지 않는다',()=>{
  const bars=fixture(),input={sessions:bars.map(b=>b.date),series:{'005930':bars}};
  const options={start:bars[61].date,before:bars[90].date,horizon:10};
  const out=studyExits(input,options);
  assert.equal(out.paths,19);
  for(const k of exitRules)assert.equal(out.summary[k].n,out.paths);
  bars[90].close=100;
  assert.deepEqual(studyExits(input,options),out);
  bars[80].date=bars[79].date;
  assert.throws(()=>studyExits(input,options),/일봉/);
});
