import test from 'node:test';
import assert from 'node:assert/strict';
import {trackPeaks,exitReview,applyPeakExit,holdingStage} from '../desk-app/lib/exit-review.js';
import {buildPrompt} from '../desk-app/lib/astra.js';
import {overnightSpikes,reviewSummary} from '../desk-app/web/dashboard.js';

test('최근 장중 판단은 보유 자료 확인과 손실 잠금을 구분하고 다른 날짜 또는 모순된 집계는 숨긴다',()=>{
 const at='2026-12-30T07:47:36.000Z';
 const review={at,day:'2026-12-30',held:12,checked:11,buy:1,sell:2,peak:1,hold:37};
 const s={now:at,diagnostics:{review},limits:{daily:{stopped:true}}};
 assert.match(reviewSummary(s),/16:47 · 보유 11\/12종목 검토 · 매수 1 · 매도 2 \(고점 기준 1\) · 관망 37 · 일일 손실 기준으로 신규 매수 중단/);
 assert.equal(reviewSummary({...s,now:'2026-12-30T15:01:00.000Z'}),'');
 review.checked=13;
 assert.equal(reviewSummary(s),'');
 review.checked=12;review.peak=3;
 assert.equal(reviewSummary(s),'');
});

test('단타 승인 범위, 보유 구간과 국내 현물 제약만 전달하고 체결 시각과 종목은 보내지 않는다',()=>{
 const row={id:1,held:true,holdingStage:0,symbol:'private-symbol',fillObservedAt:'private-time'};
 const old=buildPrompt([row]);
 assert.match(old,/No day trading/);
 const next=buildPrompt([{...row,shortAllowed:true,intradayExit:true}]);
 assert.doesNotMatch(next,/No day trading|private-symbol|private-time/);
 assert.match(next,/Korean listed cash shares, long only/);
 assert.match(next,/No leverage,.*futures/);
 assert.match(next,/5 hours to 2 weeks/);
 assert.match(next,/never authorize re-entry/);
 assert.match(next,/Never sell solely because of age/);
 assert.equal(JSON.parse(next.split('\n').at(-1))[0].holdingStage,0);
});
test('보유 시간은 체결 확인부터 5시간과 2주 경계를 구분한다. 시간만으로 팔지 않는다',()=>{
 const now=Date.parse('2026-12-10T09:00:00+09:00');
 const pos={avg:100,peak:101,fillObservedAt:new Date(now).toISOString()};
 assert.equal(holdingStage({},now),null);
 assert.equal(holdingStage(pos,now-1),null);
 for(const [ms,stage] of [[0,0],[18000000-1,0],[18000000,1],[14*86400000,1],[14*86400000+1,2]]){
   assert.equal(holdingStage(pos,now+ms),stage);
   const held={held:true,holdingStage:stage},answer={modelAction:'hold',action:'hold',checks:[]};
   assert.equal(applyPeakExit(held,answer,pos,100),answer);
 }
});
test('당일 반대 거래·심사 보류·비보유·수익 반납 주의는 고점 매도로 바뀌지 않는다',()=>{
 const position={avg:100,peak:110},hold={modelAction:'hold',action:'hold',checks:[]};
 for(const row of [{held:true,sameDayLocked:true},{held:true,intradayExit:true},{held:false}])
   assert.equal(applyPeakExit(row,hold,position,106),hold);
 const veto={...hold,checks:[{state:'hold'}]};
 assert.equal(applyPeakExit({held:true},veto,position,106),veto);
 assert.equal(applyPeakExit({held:true},hold,position,100),hold);
 assert.equal(applyPeakExit({held:true},hold,position,106).action,'sell');
 assert.equal(hold.action,'hold');
});

test('자정 직후 반복 급등은 전날 금액으로 복귀한 뒤에만 구분하고 입금·장중 변동·원본은 유지한다',()=>{
 const rows=[10086140,...Array(7).fill(19545600),10086140].map((v,i)=>({
   t:new Date(Date.parse('2026-12-29T23:58:00+09:00')+600000*i).toISOString(),v}));
 const raw=structuredClone(rows);
 assert.equal(overnightSpikes(rows).size,7);
 assert.deepEqual(rows,raw);
 assert.equal(overnightSpikes(rows.slice(0,-1)).size,0);
 assert.equal(overnightSpikes(rows.map(p=>({...p,t:new Date(Date.parse(p.t)+36000000).toISOString()}))).size,0);
 rows.at(-1).v+=10000;
 assert.equal(overnightSpikes(rows).size,0);
});
test('종목별 최고점 유지, 부분 매도와 재진입 구분',()=>{
 const h={symbol:'005930',shares:2,avgPrice:100,price:110};
 const entry={id:'a',symbol:h.symbol,side:'buy',filled:2};
 const a=trackPeaks({},[h],[entry],'t1');
 const b=trackPeaks(a,[{...h,shares:1,price:106}],[entry],'t2');
 assert.equal(exitReview(b[h.symbol],106).dropBps,400);
 assert.equal(exitReview(b[h.symbol],106).signal,'익절 검토');
 assert.equal(exitReview(b[h.symbol],99).signal,'손절 검토');
 assert.equal(exitReview(b[h.symbol],109).signal,'관찰');
 assert.deepEqual(trackPeaks(b,[],[entry],'t3'),{});
 const c=trackPeaks(b,[{...h,price:101}],[entry,{...entry,id:'b'}],'t4');
 assert.equal(c[h.symbol].peak,101);
 assert.equal(exitReview(c[h.symbol],96).signal,'손절 검토');
});
