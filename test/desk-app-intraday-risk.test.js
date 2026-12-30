// 실제 주문·인증 없이 합성 증권사 원장과 위험 계산만 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {intradaySellLimit, orderBlocks} from '../desk-app/lib/risk.js';
import {orderRow} from '../desk-app/lib/kis.js';

const symbol = '100001', today = '2026-12-30';
const row = (orderNo, side, filled, extra = {}) => ({
  orderNo, symbol, day: today, side, shares: filled, filled, remaining: 0,
  cancelled: 0, rejected: 0, status: 'filled', filledAmount: filled * 100000, ...extra,
});
const buy = Object.freeze(row('0000000123', 'buy', 5));
const sell = Object.freeze(row('0000000124', 'sell', 2));
const limit = orders => intradaySellLimit(orders, symbol, today);
const balance = {holdings: [{symbol, shares: 8, sellable: 8, avgPrice: 100000, value: 800000}],
  stockValueKrw: 800000, d2DepositKrw: 200000};
const loss = Object.fromEntries(['daily', 'weekly', 'cumulative'].map(k => [k, {stopped: false, lossKrw: 0}]));
const blocks = (extra = {}) => orderBlocks({
  today, symbol, price: 100000, shares: 1, side: 'sell', orders: [buy], balance, sector: '기계',
  sectorOf: () => '기계', buyable: {shares: 2, amountKrw: 200000}, loss, ...extra,
});

test('오늘 같은 종목의 확정 매수에서 매도 체결분을 빼고 보유 잔고는 더하지 않는다', () => {
  const more = row('125', 'buy', 4);
  const orders = Object.freeze([sell, more, buy]);
  assert.equal(limit(orders), 7);
  assert.equal(limit([buy, sell, more]), 7);
  assert.equal(limit([sell]), 0);
  assert.equal(limit([buy, row('126', 'sell', 5)]), 0);
  assert.equal(limit([buy, row('127', 'sell', 6)]), 0);
  assert.equal(limit([buy, {...sell, day: '2026-12-29'}, {...buy, symbol: '100002'}]), 5);
  assert.equal(limit([{...buy, day: '2026-12-29'}]), 0);
});

test('부분 체결 후 취소는 체결 수량만, 미체결 취소·거절은 0주로 계산한다', () => {
  const partial = row('11', 'buy', 6, {status: 'partial-cancelled', shares: 10, cancelled: 4});
  const partSell = row('12', 'sell', 2, {status: 'partial-cancelled', shares: 3, cancelled: 1});
  const child = row('13', 'buy', 0, {status: 'cancelled', shares: 4, cancelled: 4, originalNo: '11'});
  const rejected = row('14', 'buy', 0, {status: 'rejected', shares: 2, rejected: 2});
  assert.equal(limit([partial, partSell, child, rejected]), 4);
  assert.equal(limit([child, rejected]), 0);
  assert.equal(limit([partial, {...partSell, cancelled: 0}]), 0);
});

test('KIS 주문 응답 파서에서 나온 수량과 문자열 주문번호를 그대로 집계한다', () => {
  const raw = {ord_dt: '20261230', odno: '463', orgn_odno: '', ord_tmd: '101001', pdno: symbol,
    sll_buy_dvsn_cd: '02', ord_qty: '5', ord_unpr: '100000', tot_ccld_qty: '5',
    tot_ccld_amt: '500000', rmn_qty: '0', cnc_cfrm_qty: '0', rjct_qty: '0', cncl_yn: 'N'};
  const purchase = orderRow(raw, today);
  const sale = orderRow({...raw, odno: '464', sll_buy_dvsn_cd: '01', tot_ccld_qty: '2',
    tot_ccld_amt: '200000', cnc_cfrm_qty: '3'}, today);
  assert.equal(limit([purchase, sale]), 3);
  assert.deepEqual(blocks({intraday: true, orders: [purchase, sale], shares: 3}), []);
  assert.match(blocks({intraday: true, orders: [purchase, sale], shares: 4}).join(), /한도/);
});

test('당일 동일 종목의 미확인·부분 미체결·전송 중 주문이 하나라도 있으면 한도는 0이다', () => {
  for (const status of ['sending', 'accepted', 'open', 'partial', 'unconfirmed', 'unknown', undefined]) {
    for (const remaining of [0, 1]) {
      const orders = [buy, {...sell, status, remaining, shares: sell.filled + remaining}];
      assert.equal(limit(orders), 0, status);
      assert.ok(blocks({orders, intraday: true}).length > 0);
    }
  }
});

test('동일 주문번호의 사본과 앱의 자체 기록 또는 정정행으로 매도 한도가 늘지 않는다', () => {
  assert.equal(limit([buy, buy]), 0);
  assert.equal(limit([buy, {...sell, orderNo: '123'}]), 0);
  assert.equal(limit([buy, {...sell, source: 'app'}]), 0);
  assert.equal(limit([buy, {...sell, originalNo: buy.orderNo}]), 0);
  assert.equal(limit([buy, {...buy, day: '2026-12-29'}]), 5);
});

test('누락과 수량 불일치, 비정상 날짜·번호·금액은 단타 예외를 열지 않는다', () => {
  for (const invalid of [
    {day: null}, {day: '2026-02-30'}, {day: '2026-12-31'}, {side: 'unknown'}, {symbol: null},
    {orderNo: null}, {orderNo: '0000000000'}, {orderNo: '1e3'}, {orderNo: '12345678901'},
    {remaining: undefined}, {shares: 1}, {shares: 3}, {filled: -1}, {filled: 1.5}, {filled: '2'},
    {filled: undefined}, {filledAmount: 0}, {filledAmount: -1}, {cancelled: 1}, {rejected: 2},
    {status: 'partial-cancelled'}, {status: 'cancelled'}, {status: 'rejected'},
  ]) assert.equal(limit([buy, {...sell, ...invalid}]), 0, JSON.stringify(invalid));
  assert.equal(limit([buy, null]), 0);
  assert.equal(limit(null), 0);
  assert.equal(limit([]), 0);
  assert.equal(intradaySellLimit([buy], symbol, null), 0);
  assert.equal(intradaySellLimit([buy], 'ABCDEF', today), 0);
  assert.equal(limit([buy, {...buy, orderNo: '124', shares: Number.MAX_SAFE_INTEGER,
    filled: Number.MAX_SAFE_INTEGER}]), 0);
});

test('기본 차단을 유지하며 명시적인 true에만 당일 순매수 체결 잔량까지 매도할 수 있다', () => {
  assert.match(blocks().join(), /당일 반대매매/);
  for (const intraday of [false, undefined, null, 1, 'true', {}])
    assert.match(blocks({intraday}).join(), /당일 반대매매/);
  assert.deepEqual(blocks({intraday: true, shares: 5}), []);
  assert.match(blocks({intraday: true, shares: 6}).join(), /한도/);
  assert.deepEqual(blocks({intraday: true, orders: [buy, sell], shares: 3}), []);
  assert.match(blocks({intraday: true, orders: [buy, sell], shares: 4}).join(), /한도/);
  assert.match(blocks({intraday: true, orders: [buy, sell, row('125', 'sell', 3)]}).join(), /한도/);
});

test('단타를 허용해도 매도 후 같은 날 재매수는 금지한다', () => {
  for (const intraday of [false, true]) {
    assert.match(blocks({intraday, side: 'buy', orders: [sell]}).join(), /당일 반대매매/);
    assert.match(blocks({intraday, side: 'buy', orders: [buy, sell]}).join(), /당일 반대매매/);
  }
});

test('당일 체결분 확인에 실패한 단타 매도는 일반 보유분 매도로 바뀌지 않는다', () => {
  for (const orders of [[], [{...buy, day: '2026-12-29'}], [{...buy, symbol: '100002'}]]) {
    assert.deepEqual(blocks({orders, shares: 8}), []);
    assert.match(blocks({orders, intraday: true, shares: 1}).join(), /한도/);
  }
  assert.match(blocks({orders: [{...buy, filled: undefined}], intraday: true}).join(), /한도/);
});

test('단타 예외는 잔고·매도 가능 수량·주문 금액 한도·호가 검사를 완화하지 않는다', () => {
  const intraday = true;
  assert.match(blocks({intraday, balance: null}).join(), /계좌/);
  assert.match(blocks({intraday, balance: {holdings: [{symbol, shares: 5, sellable: 1}]}, shares: 2}).join(), /매도 가능/);
  assert.deepEqual(blocks({intraday, price: 2000000, shares: 5}), []);
  assert.match(blocks({intraday, price: 2001000, shares: 5}).join(), /상한/);
  assert.match(blocks({intraday, price: 100001}).join(), /지정가/);
  assert.match(blocks({intraday, shares: 0}).join(), /수량/);
});
