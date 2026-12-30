import test from 'node:test';
import assert from 'node:assert/strict';
import {LIMITS, orderBlocks, updateLoss} from '../desk-app/lib/risk.js';

const today = '2026-12-28', symbol = '100001';
const periods = {daily: 300_000, weekly: 500_000, cumulative: 1_000_000};
const calm = Object.fromEntries(Object.keys(periods).map(p => [p, {stopped: false, lossKrw: 0}]));
const holdings = [{symbol, shares: 3, sellable: 3, avgPrice: 100_000, value: 300_000}];
const balance = {holdings, stockValueKrw: 300_000, d2DepositKrw: 100_100};
const order = {today, side: 'buy', symbol, sector: '기계', sectorOf: () => '기계',
  balance, price: 100_000, shares: 1, orders: [], buyable: {shares: 1, amountKrw: 100_100}, loss: calm};
const check = over => orderBlocks({...order, ...over}).join(' ');

test('당일 기존 10만 원 잠금은 새 계좌 손익 확인과 당일 재인증이 모두 있어야 풀린다',()=>{
  const realized=Object.fromEntries(Object.keys(periods).map(k=>[k,{realizedKrw:0,feeTaxKrw:0}]));
  const initial={daily:{key:today,baseKrw:10086140,evalBaseKrw:0,lossKrw:69220,stopped:true}};
  const step=(s,amount,day,values=realized)=>updateLoss(s,{day:today,realized:values,reauthorizedDay:day,
    balance:{totalAssetKrw:10086140-amount,evalPnlKrw:-amount,prevTotalAssetKrw:10086140}});
  const old=step(initial,69220);
  assert.equal(old.view.daily.previousLimitKrw,100000);
  assert.equal(step(old.state,69220,'2026-12-29').view.daily.stopped,true);
  assert.equal(step(old.state,69220,today,{}).view.daily.stopped,true);
  assert.equal(step(old.state,69220,today).view.daily.stopped,false);
  const hit=step(old.state,300000,today);
  assert.equal(hit.view.daily.stopped,true);
  assert.equal(hit.view.daily.hitKrw,300000);
  assert.equal(step(hit.state,69220,today).view.daily.stopped,true);
  const all=step(old.state,1100000,today);
  const recovered=step(all.state,0,today);
  for(const k of Object.keys(periods))assert.equal(recovered.view[k].stopped,true);
});

test('수수료를 포함해 현금과 결제 예정 예수금을 각각 다시 검사한다', () => {
  assert.equal(check({}), '');
  assert.match(check({balance: {...balance, d2DepositKrw: 100_099}}), /예수금/);
  assert.match(check({buyable: {shares: 1, amountKrw: 100_099}}), /미수/);
  assert.match(check({balance: {...balance, stockValueKrw: 310_000}}), /일치하지/);
  assert.match(check({sector: '다른 업종'}), /업종/);
});

for (const [period, limit] of Object.entries(periods)) {
  test(period + ' 손실 금액이 기준에 닿거나 수수료로 도달하면 매수만 막는다', () => {
    assert.equal(LIMITS.loss[period], limit);
    const loss = n => ({...calm, [period]: {lossKrw: n, stopped: false}});
    assert.equal(check({loss: loss(limit - 101)}), '');
    assert.match(check({loss: loss(limit - 100)}), /예상 비용/);
    assert.match(check({loss: loss(limit)}), /손실 기준/);
    assert.equal(check({loss: loss(limit), side: 'sell'}), '');
  });
}

test('실제 보유수량·미체결 잔량이 모순되면 매도하지 않는다', () => {
  const sell = h => check({side: 'sell', balance: {holdings: h}});
  assert.match(sell(holdings.concat(holdings)), /중복/);
  assert.match(sell([{...holdings[0], shares: undefined}]), /매도 가능/);
  assert.match(sell([{...holdings[0], sellable: 4}]), /매도 가능/);
  for (const status of ['open', 'partial', 'unconfirmed', 'unknown']) {
    const orders = [{symbol, status, remaining: 0, side: 'sell'}];
    assert.match(check({orders, side: 'sell'}), /미확인/);
    assert.match(check({orders}), /미확인/);
  }
});

test('보유 원가와 다른 종목의 미체결 잔량을 합산해 원금·종목·업종 한도를 검사한다', () => {
  const position = (symbol, value, avgPrice = value) => ({symbol, shares: 1, sellable: 1, value, avgPrice});
  const withRows = rows => ({holdings: rows, stockValueKrw: rows.reduce((sum, h) => sum + h.value, 0)});
  const stock = avg => withRows([position(symbol, 700_000, avg)]);
  assert.equal(check({balance: stock(899_900)}), '');
  assert.match(check({balance: stock(899_901)}), /종목당/);
  const group = withRows([position('200001', 960_000), position('200002', 960_000)]);
  const partial = {symbol: '200003', side: 'buy', status: 'partial', shares: 6, remaining: 5, filled: 1,
    price: 100_000};
  assert.match(check({balance: group, orders: [partial]}), /업종당/);
  const portfolio = withRows(Array.from({length: 10}, (_, i) => position('30000' + i, 990_000)));
  assert.match(check({balance: portfolio, sectorOf: s => s === symbol ? '기계' : s}), /원금/);
});

test('월요일 첫 조회 이전 손실을 전일 총자산에 대조하고 다음 날에도 잠근다', () => {
  const realized = Object.fromEntries(Object.keys(periods).map(p => [p, {realizedKrw: 0, feeTaxKrw: 0}]));
  const monday = updateLoss(null, {day: today, realized,
    balance: {totalAssetKrw: 9_500_000, prevTotalAssetKrw: 10_000_000, evalPnlKrw: -500_000}});
  assert.equal(monday.view.weekly.lossKrw, 500_000);
  assert.equal(monday.view.weekly.stopped, true);
  const tuesday = updateLoss(monday.state, {day: '2026-12-29', realized,
    balance: {totalAssetKrw: 10_000_000, prevTotalAssetKrw: 9_500_000, evalPnlKrw: 0}});
  assert.equal(tuesday.view.weekly.stopped, true);
  assert.equal(tuesday.view.daily.stopped, false);
});

test('같은 날 매수 후 매도·매도 후 재매수 금지, 전날 체결과 미체결 취소 구분',()=>{
  for(const [side,other] of [['sell','buy'],['buy','sell']]){
    const fill={symbol,day:today,side:other,filled:1,remaining:0,status:'filled',shares:1,price:100000};
    assert.match(check({side,orders:[fill]}),/당일 반대매매/);
    assert.doesNotMatch(check({side,orders:[{...fill,day:'2026-12-24'}]}),/당일 반대매매/);
    assert.doesNotMatch(check({side,orders:[{...fill,status:'cancelled',filled:0}]}),/당일 반대매매/);
  }
});

test('자정 직후 총자산이 잘못 부풀어도 전날 마지막 총자산을 일일 기준으로 쓴다', () => {
  const zero = {realizedKrw: 0, feeTaxKrw: 0}, realized = {daily: zero, weekly: zero, cumulative: zero};
  const at = (state, day, totalAssetKrw, evalPnlKrw, prevTotalAssetKrw) =>
    updateLoss(state, {day, realized, balance: {totalAssetKrw, evalPnlKrw, prevTotalAssetKrw}});
  const before = at(null, '2026-12-29', 10_086_140, 99_900, 10_000_000);
  const midnight = at(before.state, '2026-12-30', 19_545_600, 99_900, 0);
  assert.equal(midnight.state.daily.baseKrw, 10_086_140);
  const back = at(midnight.state, '2026-12-30', 10_086_140, 99_900, 0);
  assert.equal(back.view.daily.stopped, false);
  assert.equal(back.view.daily.lossKrw, 0);
  // 진짜 손실은 전날 값 기준으로 그대로 멈춘다.
  assert.equal(at(back.state, '2026-12-30', 9_986_140, -100, 0).view.daily.stopped,false);
  const real = at(back.state, '2026-12-30', 9_786_140, -200100, 0);
  assert.equal(real.view.daily.stopped, true);
  // 기준을 잡기 전에 이미 난 손실도 첫 관측에서 바로 잡는다.
  assert.equal(at(before.state, '2026-12-30', 9_786_140, -200100, 0).view.daily.stopped, true);
});
