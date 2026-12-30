import test from 'node:test';
import assert from 'node:assert/strict';
import {newPaper, paperStep, paperView, validPaper} from '../desk-app/lib/paper.js';
import {alignPrice, exposure, maxShares, tickSize} from '../desk-app/lib/risk.js';
import {breakEvenSell, downsideScenarios, reviewProposal} from '../desk-app/lib/review.js';
import {ROUND_TRIP_BPS, estimateFee, simulatedCost} from '../desk-app/lib/trading-cost.js';

const stock = {name: '모의', symbol: '000010', price: 100000, sector: 'A'};
const step = (book, day, action, price = stock.price) => paperStep(book, {
  at: day + 'T01:00:00Z', day, decisions: [{...stock, action, price}]
});

test('매수 제안의 하락 예시는 유효 호가로 내림하고 양쪽 비용을 반영하며 자동 매도 조건을 만들지 않는다', () => {
  const example = [
    {dropBps:100,price:99000,lossKrw:14364},
    {dropBps:300,price:97000,lossKrw:32292},
    {dropBps:500,price:95000,lossKrw:50220}
  ];
  const terms=Object.freeze({limitPrice:100000,shares:9});
  assert.deepEqual(downsideScenarios(100000,9),example);
  assert.deepEqual(reviewProposal({},[],'2026-12-28','buy',terms).downside,example);
  assert.equal(reviewProposal({},[],'2026-12-28','sell',terms).downside,null);
  const held = step(newPaper(),'2026-12-28','buy');
  for (const sample of example) {
    const sold = step(held,'2026-12-29','sell',sample.price);
    assert.equal(10000000 - sold.cash,sample.lossKrw);
  }
  for (const [price,shares] of [[1,1],[100000,0],[100100,NaN],[2001,3],[1.1,1],[1e12,2000]])
    assert.equal(downsideScenarios(price,shares),null);
});

test('호가 구간이 바뀌어도 가정한 가격보다 높은 가격에 판 것으로 계산하지 않는다', () => {
  const cost = (amount, rate) => Number((BigInt(amount)*BigInt(rate)+999n)/1000n);
  for (const price of [1999,2000,2010,4995,5000,19990,20000,49950,50000,199900,200000,499500,500000,1199000]) {
    for(const shares of [1,3,9]) {
      const paid=price*shares+2*cost(price*shares,1);
      const samples=downsideScenarios(price,shares);
      for (const row of samples) {
        assert.equal(row.price%tickSize(row.price),0);
        assert.ok(row.price*10000 <= price*(10000-row.dropBps));
        assert.ok((row.price+tickSize(row.price))*10000 > price*(10000-row.dropBps));
        const value=row.price*shares;
        assert.equal(row.lossKrw,paid-value+cost(value,3)+cost(value,1));
      }
    }
  }
});

test('추정 비용 회수 매도가는 수량·호가·원 단위 올림을 반영한다', () => {
  assert.deepEqual(breakEvenSell(100000, 1), {price: 100700, moveBps: 70, flatLossKrw: 600});
  assert.deepEqual(breakEvenSell(100000, 9), {price: 100700, moveBps: 70, flatLossKrw: 5400});
  for (const bad of [NaN, Infinity, null, undefined, -1, 0, 0.1, Number.MAX_SAFE_INTEGER]) {
    assert.equal(breakEvenSell(bad, 1), null);
    assert.equal(breakEvenSell(1000, bad), null);
  }
  assert.equal(breakEvenSell(100001, 1), null);
  for (const base of [1, 100, 1999, 2000, 4995, 5000, 19990, 20000, 49950, 50000,
    199900, 200000, 499500, 500000, 1200000]) {
    for (const q of [1, 2, 3, 7, 99]) {
      const {price, flatLossKrw} = breakEvenSell(base, q);
      assert.equal(alignPrice(price, 'sell'), price);
      const entry = base * q + simulatedCost('buy', base * q);
      const exit = p => p * q - simulatedCost('sell', p * q);
      assert.equal(flatLossKrw, entry - exit(base));
      assert.ok(exit(price) >= entry);
      for (let p = base; p < price; p += tickSize(p)) assert.ok(exit(p) < entry);
    }
  }
});

test('비용 가정은 실전 주문의 기존 수수료 추정과 분리하며 각 항목은 원 단위 올림', () => {
  assert.equal(ROUND_TRIP_BPS, 60);
  for (const amount of [0, 1, 997, 1000, 1001, 990030, 1200000, 9999999, 10000000]) {
    assert.equal(estimateFee('buy', amount), Math.ceil(amount / 1000));
    assert.equal(estimateFee('sell', amount), Math.ceil(amount * 3 / 1000));
    assert.equal(simulatedCost('buy', amount), Math.ceil(amount / 1000) * 2);
    assert.equal(simulatedCost('sell', amount), Math.ceil(amount * 3 / 1000) + Math.ceil(amount / 1000));
  }
});

test('제자리 가격도 왕복 비용만큼 손실, 체결 차이는 한 번만 차감', () => {
  const buy = step(newPaper(), '2026-12-28', 'buy');
  assert.equal(buy.fills[0].shares, 9);
  assert.equal(buy.fills[0].feeKrw, 900);
  assert.equal(buy.fills[0].slippageKrw, 900);
  assert.equal(buy.loss.daily.lossKrw, 1800);
  assert.equal(buy.cash, 9098200);
  const sell = step(buy, '2026-12-29', 'sell');
  assert.equal(sell.fills[1].feeKrw, 2700);
  assert.equal(sell.fills[1].slippageKrw, 900);
  assert.equal(sell.cash, 9994600);
  assert.equal(sell.loss.daily.lossKrw, 3600);
  assert.equal(sell.loss.cumulative.lossKrw, 5400);
  const view = paperView(sell);
  assert.deepEqual(view.costs, {buyBps: 20, sellBps: 40, slippageBps: 10});
  assert.equal(view.returnRate, -0.00054);
  assert.equal(view.fills[0].slippageKrw, 900);
  assert.equal(buy.fills.length, 1);
});

test('모의 전량 매도 추정은 매수 비용을 중복 차감하지 않고 다음 날 동일 가격 체결과 일치한다', () => {
  const buy = step(newPaper(), '2026-12-28', 'buy');
  const before = structuredClone(buy);
  const view = paperView(buy);
  assert.deepEqual(view.liquidation, {equityKrw:9994600, pnlKrw:-5400, returnRate:-0.00054, exitCostKrw:3600});
  assert.equal(view.equityKrw, 9998200);
  assert.deepEqual(buy, before);
  for (const p of [98400, 100000, 100700, 108800]) {
    const estimated = paperView(buy, {[stock.symbol]:p}).liquidation;
    const filled = step(buy, '2026-12-29', 'sell', p);
    assert.equal(estimated.equityKrw, filled.cash);
    assert.equal(estimated.pnlKrw, filled.cash - 10000000);
    assert.equal(paperView(filled).liquidation.exitCostKrw, 0);
  }
});

test('전량 매도 비용은 종목별로 올리며 잘못된 평가액은 0원으로 대체하지 않는다', () => {
  const book = newPaper();
  book.positions = {'000020':{shares:1, price:1001, avgPrice:1001}, '000030':{shares:1, price:1001, avgPrice:1001}};
  assert.equal(paperView(book).liquidation.exitCostKrw, 12);
  assert.notEqual(paperView(book).liquidation.exitCostKrw, simulatedCost('sell', 2002));
  book.positions['000020'].price = 0;
  assert.equal(paperView(book).liquidation, null);
});

test('기존 체결에는 새 비용을 소급하지 않는다', () => {
  const old = step(newPaper(), '2026-12-28', 'buy');
  delete old.fills[0].slippageKrw;
  old.cash += 900;
  old.lastKrw += 900;
  old.equity.at(-1).totalKrw += 900;
  assert.ok(validPaper(old), '체결 차이 기록 전의 원장 유지');
  const book = step(old, '2026-12-29', 'sell');
  assert.ok(validPaper(book));
  assert.equal(book.loss.cumulative.lossKrw, 4500);
  assert.equal(book.cash, 9995500);
  assert.equal(paperView(book).fills.at(-1).slippageKrw, 0);
});

test('모의 원장 검사는 잘못된 보유·체결·평가·누적값을 수정하지 않고 읽기 실패로 알린다', () => {
  assert.ok(validPaper(newPaper()));
  const sample = step(newPaper(),'2026-12-28','buy');
  sample.fills[0].at='2026-12-28T10:00:00+09:00';
  assert.ok(validPaper(sample));
  for (const alter of [
    b=>{ b.positions=null; }, b=>{ b.positions[stock.symbol].shares=-1; },
    b=>{ b.positions[stock.symbol].sector=null; }, b=>{ b.positions[stock.symbol].symbol='222222'; },
    b=>{ b.positions[stock.symbol].price++; }, b=>{ b.positions[stock.symbol].avgPrice=0; },
    b=>{ b.fills[0].feeKrw=-1; }, b=>{ b.fills[0].slippageKrw=NaN; },
    b=>{ b.fills[0].day='2026-02-29'; }, b=>{ b.fills=[null]; },
    b=>{ b.fills[0].at='2026-02-31T01:00:00Z'; }, b=>{ b.equity[0].at='2026-02-31T01:00:00Z'; },
    b=>{ b.day='2026-02-31'; }, b=>{ b.equity.at(-1).totalKrw--; },
    b=>{ b.loss.inception=null; }, b=>{ b.archived={day:'2026-12-28',monday:'2026-12-28'}; }
  ]) {
    const book = structuredClone(sample);
    alter(book);
    const before = structuredClone(book);
    assert.equal(validPaper(book),false);
    assert.deepEqual(book,before);
  }
});

test('모의 매수 시 당일 한도와 현금·종목 한도에 체결 차이도 반영', () => {
  const held = exposure({holdings: [], orders: [], sectorOf: () => 'A'});
  const input = {...stock, held, cashKrw: 100100};
  assert.equal(maxShares(input), 1);
  assert.equal(maxShares({...input, paper: true}), 0);
  assert.equal(maxShares({...input, paper: true, cashKrw: 100200}), 1);
  assert.equal(maxShares({...input, paper: true, cashKrw: 1e7, price: 998500}), 0);
  assert.equal(maxShares({...input, paper: true, cashKrw: 1e7, price: 1200000}), 1);
  const book = newPaper();
  book.cash -= 298200;
  assert.equal(step(book, '2026-12-28', 'buy').fills.length, 0);
  book.cash += 1;
  assert.equal(step(book, '2026-12-28', 'buy').fills.length, 1);
});

test('체결 목록 1천 건 경계에서 이전 손익을 누락하거나 중복 차감하지 않는다', () => {
  const book = newPaper();
  book.fills = Array.from({length: 1002}, (_, i) => ({
    symbol: '123456', day: i === 0 ? '2026-12-24' : '2026-12-28',
    side: 'sell', feeKrw: 3, slippageKrw: 1, realizedKrw: 1
  }));
  const clipped = step(book, '2026-12-28', 'hold');
  assert.equal(clipped.fills.length, 1000);
  assert.equal(clipped.archived.cumulative.realizedKrw, -6);
  const next = step(clipped, '2026-12-28', 'hold');
  assert.equal(next.loss.cumulative.lossKrw, 3006);
  assert.equal(next.loss.daily.lossKrw, 3003);
  assert.equal(next.loss.weekly.lossKrw, 3003);
  const tomorrow = step(next, '2026-12-29', 'hold');
  assert.equal(tomorrow.loss.daily.lossKrw, 0);
  assert.equal(tomorrow.loss.weekly.lossKrw, 3003);
  assert.equal(tomorrow.loss.cumulative.lossKrw, 3006);
});
