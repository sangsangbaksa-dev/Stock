import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAlerts, missingKey} from '../desk-app/lib/alerts.js';
import {compareHistory, reviewProposal} from '../desk-app/lib/review.js';

const time = s => new Date(Date.parse('2026-12-28T15:17:00+09:00') + s * 1000).toISOString();
const proposal = {symbol:'005930',name:'예시',side:'buy',limitPrice:10000,shares:17,orderNo:'private',
  createdAt:time(0),expiresAt:time(300),status:'ready',blocks:[]};
const base = () => ({mode:'live',now:time(30),market:{phase:'open',approvalUntil:time(180)},stop:{active:false},
  analysis:{at:time(1),reference:false},account:{enrolled:true},proposals:[{...proposal}]});
const alert = snap => buildAlerts(snap, new Set(['005930']));

test('마감 시각·종목별 만료와 공개 범위를 적용하고 계좌·주문 필드를 제외한다', () => {
  const snap = base();
  snap.proposals.push({...proposal,symbol:'000001',name:'비밀',side:'sell',expiresAt:time(100)});
  let data = alert(snap);
  assert.equal(data.status,'review');
  assert.equal(data.candidates.length,2);
  assert.equal(data.expiresAt,time(100));
  assert.equal(data.candidates[0].expiresAt,time(180));
  assert.doesNotMatch(JSON.stringify(data),/비밀|000001|shares|orderNo|private|account|enrolled/);
  snap.now=time(100);
  data=alert(snap);
  assert.equal(data.candidates.length,1);
  assert.equal(data.expiresAt,time(180));
  snap.now=time(180);
  assert.equal(alert(snap).status,'idle');
  snap.market.approvalUntil=time(600);
  snap.proposals[0].expiresAt=time(1000);
  snap.now=time(300);
  assert.equal(alert(snap).status,'idle');
});

test('잠금·정지·실패·장외·데모·미래·소진·차단 제안은 알리지 않는다', () => {
  for(const patch of [{mode:'demo'},{lock:'잠김'},{stop:{active:true}},{now:time(-1)},
    {market:{phase:'closing',approvalUntil:time(180)}},{analysis:{at:time(0),reference:true}},
    {analysis:{at:time(0),error:'실패'}},{proposals:[{...proposal,status:'used'}]},
    {proposals:[{...proposal,status:'blocked',blocks:['차단']}]}]){
    assert.equal(alert({...base(),...patch}).status,'idle');
  }
  const snap=base();
  snap.account.enrolled=false;
  snap.proposals[0]={...proposal,status:'blocked',blocks:[missingKey]};
  assert.equal(alert(snap).registrationRequired,true);
  snap.proposals[0].blocks.push('추가 차단');
  assert.equal(alert(snap).status,'idle');
});

const bars = Array.from({length:36},(_,i)=>({date:new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),
  open:10000,close:10000+i*10}));
test('신호 다음 시가부터 다섯 세션씩, 오늘·미래 배제, 실제 엔진 비용과 같은 올림', () => {
  assert.deepEqual(compareHistory(bars,bars[25].date,'buy'),{samples:0,positive:0,averageBps:null});
  const h = compareHistory(bars,bars[26].date,'buy');
  assert.equal(h.samples,1);
  // 매수 10원·매도 31원에 양쪽 체결 차이 10원·11원을 더한다.
  assert.equal(h.averageBps,Math.round(((10250-31-11)/10020-1)*10000));
  assert.equal(compareHistory(bars,'2026-03-01','buy').samples,3);
  assert.deepEqual(compareHistory([...bars].reverse(),'2026-03-01','buy').samples,0);
  assert.equal(compareHistory(bars.map(b=>({...b,open:0})),'2026-03-01','buy').samples,0);
  assert.equal(compareHistory([...bars,{...bars.at(-1),date:'2026-02-29'}],'2026-03-01','buy').samples,0);
  assert.equal(compareHistory(bars,'2026-02-30','buy').samples,0);
  assert.equal(compareHistory(bars,'2028-02-29','buy').samples,3);
  assert.equal(compareHistory([null,...bars],'2026-03-01','buy').samples,0);
  assert.equal(compareHistory(bars.map(b=>({...b,volume:-1})),'2026-03-01','buy').samples,0);
});
test('매도 시에도 과거 보유 수익을 계산하고 반대 근거를 별도 표시한다', () => {
  const down=bars.map((b,i)=>({...b,close:10000-i*10}));
  const review=reviewProposal({dayBps:50,weekBps:-200,monthBps:0},down,'2026-03-01','sell');
  assert.deepEqual(review.support,['5일 -2.00%']);
  assert.deepEqual(review.counter,['당일 +0.50%']);
  assert.ok(review.history.averageBps<0);
  assert.equal(review.history.positive,0);
});
