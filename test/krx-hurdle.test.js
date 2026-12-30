import test from 'node:test';
import assert from 'node:assert/strict';
import {tradeHurdle,hurdleLedger} from '../public/krx-hurdle.js';

test('비용 문턱은 왕복 비용과 최소 10bp 또는 비용 25% 여유를 더한다', () => {
  const small=tradeHurdle({horizonSessions:5,roundTripCostBps:30,grossEdgeBps:60,basis:' 30분봉 '});
  assert.equal(small.buffer,10);
  assert.equal(small.threshold,40);
  assert.equal(small.margin,20);
  assert.equal(small.clears,true);
  assert.equal(small.perSession,4);
  assert.equal(small.basis,'30분봉');
  const large=tradeHurdle({horizonSessions:10,roundTripCostBps:100,grossEdgeBps:120});
  assert.equal(large.buffer,25);
  assert.equal(large.margin,-5);
  assert.equal(large.clears,false);
});

test('막대 비율은 큰 값 기준이며 0 이하 이점도 깨지지 않는다', () => {
  const h=tradeHurdle({horizonSessions:1,roundTripCostBps:40,grossEdgeBps:-20});
  assert.equal(h.grossPct,1);
  assert.equal(h.costPct,80);
  assert.equal(h.bufferPct,20);
});

test('형식이 맞지 않는 tradeCase는 표시하지 않는다', () => {
  for (const plan of [null,{},{horizonSessions:0,roundTripCostBps:30,grossEdgeBps:50},
    {horizonSessions:21,roundTripCostBps:30,grossEdgeBps:50},{horizonSessions:5,roundTripCostBps:0,grossEdgeBps:50},
    {horizonSessions:5,roundTripCostBps:30,grossEdgeBps:1.5}]) assert.equal(tradeHurdle(plan),null);
});

test('원장에는 변경안만 남고 여유가 큰 순서로 정렬된다', () => {
  const hurdle=margin=>tradeHurdle({horizonSessions:5,roundTripCostBps:30,grossEdgeBps:40+margin});
  const rows=hurdleLedger([
    {symbol:'005930',verdict:null,hurdle:hurdle(5)},
    {symbol:'000660',route:'debate',verdict:{action:'sell'},hurdle:hurdle(3),currentBps:1000,targetBps:800},
    {symbol:'035420',route:'urgent',verdict:{action:'sell'},hurdle:hurdle(12),currentBps:900,targetBps:500},
    {symbol:'051910',verdict:{action:'buy'},hurdle:null},
  ]);
  assert.deepEqual(rows.map(row=>row.symbol),['035420','000660']);
  assert.equal(hurdleLedger(undefined).length,0);
});

test('불러온 한국장 결과의 변경안만 비용 문턱 원장으로 이어진다', async () => {
  const {desktopState}=await import('../public/desktop.js');
  const row={symbol:'0061P0',route:'debate',currentBps:0,targetBps:100,quoteAt:'2026-12-03T09:30:00+09:00',
    sector:'철강',reason:'확인',invalidate:'조건',
    tradeCase:{horizonSessions:5,basis:'사전 추정 근거',roundTripCostBps:30,grossEdgeBps:52},
    votes:['증거','위험','반론'].map(voter=>({voter,action:'buy',origins:['krx:price:0061p0']}))};
  const hold={symbol:'005930',route:'skip',currentBps:500,sector:'반도체'};
  const state=desktopState({version:1,market:'KRX',reviewPolicy:4,state:'complete',checkedAt:'2026-12-03T09:32:00+09:00',rows:[row,hold]});
  const ledger=hurdleLedger(state.snapshot.publication.routing);
  assert.equal(ledger.length,1);
  assert.equal(ledger[0].symbol,'0061P0');
  assert.equal(ledger[0].action,'buy');
  assert.equal(ledger[0].hurdle.margin,12);
  assert.equal(ledger[0].hurdle.basis,'사전 추정 근거');
});
