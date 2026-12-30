// 주문 조건과 분리한 참고 지표. 이미 끝난 일봉으로만 비교한다.
import {SIMULATED_COSTS, simulatedCost} from './trading-cost.js';
import {alignPrice, tickSize} from './risk.js';
import {isCalendarDay} from './trading-day.js';

// 같은 수량을 한 번에 사고파는 가정이다. 검토 화면에서만 쓰며 매도 주문을 만들지 않는다.
function roundTrip(price, shares) {
  if (![price, shares].every(n => Number.isSafeInteger(n) && n > 0) || price % tickSize(price)) return null;
  const amount = price * shares;
  const paid = amount + simulatedCost('buy', amount);
  if (!Number.isSafeInteger(paid * 10000)) return null;
  return {paid,received:p => p * shares - simulatedCost('sell', p * shares)};
}

export function breakEvenSell(price, shares) {
  const trip = roundTrip(price, shares);
  if (!trip) return null;
  const {paid, received} = trip;
  // 수수료와 체결 차이를 원 단위로 올리기 전의 하한부터 다음 유효 호가를 확인한다.
  const minimum = Math.ceil(paid * 10000 / ((10000 - SIMULATED_COSTS.sellBps) * shares));
  let candidate = alignPrice(minimum, 'sell');
  while (received(candidate) < paid) candidate += tickSize(candidate);
  return {price: candidate, moveBps: Math.round((candidate / price - 1) * 10000),
    flatLossKrw: paid - received(price)};
}

// 제안한 수량만 놓고 매수 뒤 하락을 가정한다. 내림한 호가는 가정한 하락폭보다 손실이 커질 수 있다.
export function downsideScenarios(price, shares) {
  const trip = roundTrip(price, shares);
  if (!trip) return null;
  const result = [];
  for (const dropBps of [100,300,500]) {
    const mark = alignPrice(Math.floor(price * (10000 - dropBps) / 10000), 'buy');
    if (!mark) return null;
    result.push({dropBps, price:mark, lossKrw:trip.paid - trip.received(mark)});
  }
  return result;
}

export function compareHistory(bars, day, side) {
  const empty = {samples: 0, positive: 0, averageBps: null};
  if (!Array.isArray(bars) || !isCalendarDay(day) || bars.some(b => !isCalendarDay(b?.date))) return empty;
  const past = bars.filter(b => b.date < day);
  if (!['buy', 'sell'].includes(side) || past.some((b, i) =>
    (i && past[i - 1].date >= b.date) || (b.volume !== undefined && (!Number.isSafeInteger(b.volume) || b.volume < 0)) ||
    !Number.isSafeInteger(b.close) || b.close <= 0)) return empty;

  // t일 종가에서 5일·20일 수익률이 둘 다 같은 방향일 때만 표본으로 삼는다.
  // 매도 판단도 주식 보유 시의 수익률을 보여 준다. 공매도를 가정하지 않는다.
  const sign = side === 'buy' ? 1 : -1;
  const returns = [];
  for (let i = 20; i + 5 < past.length; i++) {
    if (![5, 20].every(n => (past[i].close - past[i - n].close) * sign > 0)) continue;
    const open = past[i + 1].open, close = past[i + 5].close;
    if (!Number.isSafeInteger(open) || open <= 0 || [i, i + 1, i + 5].some(j => past[j].volume === 0)) continue;
    const entry = open + simulatedCost('buy', open);
    returns.push((close - simulatedCost('sell', close)) / entry - 1);
    i += 4; // 다음 신호는 이 표본의 마지막 종가부터. 보유 기간은 겹치지 않는다.
  }
  return returns.length ? {samples: returns.length, positive: returns.filter(r => r > 0).length,
    averageBps: Math.round(returns.reduce((sum, r) => sum + r, 0) * 10000 / returns.length)} : empty;
}

export function reviewProposal(row, bars, day, side, terms) {
  const sign = side === 'buy' ? 1 : -1;
  const series = [['당일', row.dayBps], ['5일', row.weekBps], ['20일', row.monthBps]]
    .filter(([, value]) => Number.isFinite(value));
  const describe = ([label, value]) => label + ' ' + (value > 0 ? '+' : '') + (value / 100).toFixed(2) + '%';
  return {
    costs: SIMULATED_COSTS,
    breakEven: side === 'buy' ? breakEvenSell(terms?.limitPrice, terms?.shares) : null,
    downside: side === 'buy' ? downsideScenarios(terms?.limitPrice, terms?.shares) : null,
    support: series.filter(([, v]) => v * sign > 0).map(describe),
    counter: series.filter(([, v]) => v * sign < 0).map(describe),
    fromHighBps: row.fromHighBps, volumeRatioPct: row.volumeRatioPct,
    history: compareHistory(bars, day, side)
  };
}
