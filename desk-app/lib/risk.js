// 위험 검사 계산만 한다. 네트워크·주문 함수가 없다. 확인하지 못한 값이 있으면 신규 매수를 막는다.
import {estimateFee, simulatedCost} from './trading-cost.js';
import {isCalendarDay} from './trading-day.js';
export {estimateFee};
export const CANCEL_AFTER_MS = 5 * 60_000;
export const LIMITS = Object.freeze({
  capitalKrw: 10_000_000,
  cashRange: Object.freeze({min:5,max:50}),
  perStockKrw: 1_000_000,
  singleShareKrw: 1_200_000,
  perSectorKrw: 2_500_000,
  // lib/kis-live-cash.js 가 받는 1건 매도 상한.
  sellOrderKrw: 10_000_000,
  loss: Object.freeze({daily: 300_000, weekly: 500_000, cumulative: 1_000_000})
});
export const PERIODS = Object.freeze(['daily', 'weekly', 'cumulative']);
const periodName = {daily: '일일', weekly: '주간', cumulative: '누적'};
const openStatuses = new Set(['sending', 'accepted', 'open', 'partial', 'unconfirmed']);
const closedStatuses = new Set(['cancelled', 'partial-cancelled', 'filled', 'rejected']);

const money = n => Number.isSafeInteger(n) && n >= 0;
export const tickSize = price => price < 2000 ? 1 : price < 5000 ? 5 : price < 20000 ? 10 :
  price < 50000 ? 50 : price < 200000 ? 100 : price < 500000 ? 500 : 1000;

// 현재가를 호가단위에 맞춘다. 매수는 내림, 매도는 올림.
export function alignPrice(price, side) {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const step = tickSize(price);
  return (side === 'sell' ? Math.ceil(price / step) : Math.floor(price / step)) * step;
}

export function mondayOf(day) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}
export const dayGap = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);

export const isOpenOrder = order => openStatuses.has(order.status) && !(order.remaining === 0);
const uncertainOrder = o => closedStatuses.has(o.status) ? o.remaining > 0 :
  !isOpenOrder(o) || !money(o.remaining) || !['buy', 'sell'].includes(o.side);

// 보유분(원가와 평가액 중 큰 값) + 미체결 매수(외부 주문 포함).
export function exposure({holdings, orders, sectorOf}) {
  const bySymbol = new Map(), bySector = new Map(), unknown = new Set();
  let total = 0, reservedBuyKrw = 0;
  const add = (symbol, amount) => {
    total += amount;
    bySymbol.set(symbol, (bySymbol.get(symbol) ?? 0) + amount);
    const sector = sectorOf(symbol);
    if (typeof sector !== 'string' || !sector.trim()) unknown.add('업종을 확인하지 못한 종목이 있습니다 (' + symbol + ')');
    else bySector.set(sector, (bySector.get(sector) ?? 0) + amount);
  };
  for (const h of holdings) {
    if (!money(h.shares)) { unknown.add('보유 수량을 확인하지 못했습니다'); continue; }
    if (!h.shares) continue;
    const cost = Math.ceil(h.shares * h.avgPrice);
    if (!money(h.value) || !Number.isFinite(h.avgPrice) || h.avgPrice < 0 || !money(cost) || !(h.value || cost)) {
      unknown.add('보유 종목 평가액을 확인하지 못했습니다');
      continue;
    }
    add(h.symbol, Math.max(h.value, cost));
  }
  for (const o of orders) {
    if (uncertainOrder(o)) {
      unknown.add('주문 상태와 미체결 수량을 확인하지 못했습니다');
      continue;
    }
    if (!isOpenOrder(o)) continue;
    if (o.side === 'sell') continue;
    if (o.side !== 'buy' || !money(o.remaining) || !money(o.price) || !o.price) {
      unknown.add('미체결 주문 금액을 확인하지 못했습니다');
      continue;
    }
    const amount = o.remaining * o.price;
    const reserve=amount + estimateFee('buy', amount);
    if(!money(reserve)){unknown.add('미체결 주문 금액을 확인하지 못했습니다');continue;}
    reservedBuyKrw+=reserve;
    add(o.symbol, reserve);
  }
  return {total, reservedBuyKrw, bySymbol, bySector, unknown: [...unknown]};
}

// 첫 매도 체결 이후 매수 여력만 조정한다. 결제 예정 현금과 평가액 기준 중 작은 쪽을 사용한다.
const validTarget = n => Number.isInteger(n) && n>=LIMITS.cashRange.min && n<=LIMITS.cashRange.max;
// 국내 전일 대비 등락률(%)의 중앙값과 상승·하락 종목 수 차이를 중심으로 판단한다.
export function cashTarget(changes, expected, nasdaq, previous=null) {
  const valid=changes.filter(Number.isFinite).sort((a,b)=>a-b);
  const n=valid.length;
  if (!Number.isInteger(expected) || expected<10 || n<expected*0.8 || !Number.isFinite(nasdaq)) return null;
  const breadth=valid.reduce((sum,v)=>sum+Math.sign(v),0)/n;
  const median=(valid[Math.floor((n-1)/2)]+valid[Math.floor(n/2)])/2;
  const clip=(v,max)=>Math.min(max,Math.max(-max,v));
  const raw=20-10*breadth-5*clip(median,3)-2*clip(nasdaq,2.5);
  const target=Math.round(Math.min(LIMITS.cashRange.max,Math.max(LIMITS.cashRange.min,raw)));
  // 위험 확대 시 즉시 보수적으로 조정하고, 매수 여력은 회차당 5%p까지만 늘린다.
  return validTarget(previous)?Math.max(target,previous-5):target;
}

export function cashPlan(balance, percent, held) {
  if (!validTarget(percent)) return {percent:null,targetKrw:null,availableKrw:0};
  const {totalAssetKrw:total, stockValueKrw:stock, d2DepositKrw:cash} = balance ?? {};
  if (![total, stock, cash, held?.reservedBuyKrw].every(money) || !total || held.unknown.length)
    return {percent, targetKrw:null, availableKrw:0};
  const targetKrw = Math.ceil(total * percent / 100);
  const availableKrw = Math.max(0, Math.min(cash, total-stock) - held.reservedBuyKrw - targetKrw);
  return {percent, targetKrw, availableKrw};
}

// 고가주 신규 1주는 지정가가 기준이다. 예상 비용은 현금·업종·총원금에서 계속 차감한다.
function stockRoom(held, symbol, price, fee = estimateFee) {
  const used = held.bySymbol.get(symbol) ?? 0;
  if (!held.bySymbol.has(symbol) && price >= LIMITS.perStockKrw && price <= LIMITS.singleShareKrw)
    return price + fee('buy', price);
  return LIMITS.perStockKrw - used;
}

// 한도 안에서 살 수 있는 최대 수량. 확인 못 하면 0.
export function maxShares({symbol, sector, price, held, cashKrw, paper = false}) {
  if (!sector || !money(price) || !price || !money(cashKrw) || held.unknown.length) return 0;
  const fee = paper ? simulatedCost : estimateFee;
  const room = Math.min(
    stockRoom(held, symbol, price, fee),
    LIMITS.perSectorKrw - (held.bySector.get(sector) ?? 0),
    LIMITS.capitalKrw - held.total,
    cashKrw);
  let shares = Math.floor(room / price);
  while (shares > 0 && shares * price + fee('buy', shares * price) > room) shares--;
  return Math.max(0, shares);
}

// 오늘 체결 수량보다 잔고가 적으면 잔고가 아직 따라오지 않은 것이다.
function inconsistent(holdings, orders, today) {
  const net = new Map();
  for (const o of orders) {
    if (o.day !== today || !o.filled) continue;
    net.set(o.symbol, (net.get(o.symbol) ?? 0) + (o.side === 'buy' ? o.filled : -o.filled));
  }
  return [...net].some(([symbol, n]) => n > 0 && n > (holdings.find(h => h.symbol === symbol)?.shares ?? 0));
}

export function sameDayReverse(orders,symbol,side,today){
  return orders.some(o=>o.symbol===symbol&&(!o.day||o.day===today)&&o.side!==side&&o.filled>0);
}

// 증권사 당일 주문 내역만 집계한다. 앱 주문 사본이나 보유 잔고를 더하면 중복 매도가 가능해진다.
export function intradaySellLimit(orders, symbol, today) {
  if (!Array.isArray(orders) || typeof symbol !== 'string' || !/^\d{6}$/.test(symbol) ||
      !isCalendarDay(today)) return 0;
  const seen = new Set();
  let bought = 0, sold = 0;
  for (const o of orders) {
    if (!o || typeof o.symbol !== 'string' || !o.symbol) return 0;
    if (o.symbol !== symbol) continue;
    if (!isCalendarDay(o.day) || o.day > today) return 0;
    if (o.day !== today) continue;
    if (o.source === 'app' || !['buy', 'sell'].includes(o.side) ||
        !closedStatuses.has(o.status) || o.remaining !== 0 ||
        typeof o.orderNo !== 'string' || !/^\d{1,10}$/.test(o.orderNo)) return 0;
    const number = Number(o.orderNo);
    if (!number || seen.has(number)) return 0;
    seen.add(number);

    const {shares, filled, cancelled = 0, rejected = 0} = o;
    if (!money(shares) || !shares || !money(filled) || !money(cancelled) || !money(rejected) ||
        filled + cancelled + rejected !== shares ||
        (o.filledAmount !== undefined && (!money(o.filledAmount) || (o.filledAmount > 0) !== (filled > 0)))) return 0;
    if (o.status === 'filled' && filled !== shares ||
        o.status === 'partial-cancelled' && !(filled > 0 && filled < shares) ||
        o.status === 'cancelled' && (filled || !cancelled) ||
        o.status === 'rejected' && (filled || !rejected)) return 0;
    // 원주문과 정정·취소행의 중복 체결 가능성이 있으면 예외를 허용하지 않는다.
    if (o.originalNo && filled) return 0;
    if (o.side === 'buy') bought += filled;
    else sold += filled;
    if (!money(bought) || !money(sold)) return 0;
  }
  return Math.max(0, bought - sold);
}

/** 주문 1건의 차단 사유(한국어). 빈 배열이면 통과. 매도는 손실 기준과 무관하다. */
export function orderBlocks({side, symbol, shares, price, sector, balance, orders, sectorOf, buyable, loss, today,
  reserveCash = false, cashPercent = null, intraday = false}) {
  if (!balance || !Array.isArray(balance.holdings) || !Array.isArray(orders))
    return ['계좌 잔고와 주문 내역을 확인하지 못했습니다'];
  if (!/^\d{6}$/.test(symbol)) return ['국내 현물 6자리 종목만 주문할 수 있습니다'];
  const amount = shares * price;
  if (!money(shares) || !shares || !money(price) || !price || price % tickSize(price) || !money(amount))
    return ['주문 수량 또는 지정가가 올바르지 않습니다'];
  const blocks = [];
  if (balance.holdings.some(h => !h) || orders.some(o => !o))
    return ['잔고 또는 주문 내역에 누락된 항목이 있습니다'];
  if (new Set(balance.holdings.map(h => h.symbol)).size !== balance.holdings.length)
    blocks.push('잔고에 중복된 종목이 있습니다');
  if (orders.some(o => o.symbol === symbol && (isOpenOrder(o) || uncertainOrder(o))))
    blocks.push('같은 종목에 미체결 또는 미확인 주문이 있습니다');
  // 제안이 단타 예외를 사용했다면 전송 직전 원장에서 당일 체결이 사라져도
  // 일반 보유분 매도로 전환하지 않는다.
  if (intraday === true && side === 'sell') {
    if (shares > intradaySellLimit(orders, symbol, today))
      blocks.push('단타 매도 한도 초과 · 당일 순매수 체결 수량을 확인하세요');
  } else if (sameDayReverse(orders, symbol, side, today))
    blocks.push('당일 반대매매 금지 · 매수 후 당일 매도 및 매도 후 당일 재매수 불가');
  if (side === 'sell') {
    const holding = balance.holdings.find(h => h.symbol === symbol);
    if (!holding || !money(holding.shares) || !money(holding.sellable) ||
        holding.sellable < shares || holding.sellable > holding.shares)
      blocks.push('매도 가능 수량이 부족합니다');
    if (amount > LIMITS.sellOrderKrw) blocks.push('1건 매도 금액 상한을 넘습니다');
    return blocks;
  }
  if (side !== 'buy') return ['현금 매수·매도만 할 수 있습니다'];
  const held = exposure({holdings: balance.holdings, orders, sectorOf});
  blocks.push(...held.unknown);
  const needed = amount + estimateFee('buy', amount);
  if (reserveCash) {
    const plan = cashPlan(balance, cashPercent, held);
    if (needed > plan.availableKrw) blocks.push(plan.percent===null?'현금 비중 판단 시세 미확인':'현금 목표 '+plan.percent+'% 확보 후 매수 여력이 부족합니다');
  }
  if (inconsistent(balance.holdings, orders, today)) blocks.push('잔고와 체결 내역이 아직 일치하지 않습니다');
  if (typeof sector !== 'string' || !sector.trim() || sector !== sectorOf(symbol)) blocks.push('업종을 확인하지 못했습니다');
  // 잔고가 일부만 조회되었거나 서로 다른 시점의 합계가 섞이면 위험 한도를 확정할 수 없다.
  if ('stockValueKrw' in balance && (!money(balance.stockValueKrw) ||
      balance.holdings.reduce((sum, h) => sum + h.value, 0) !== balance.stockValueKrw))
    blocks.push('보유 종목과 계좌 평가액이 일치하지 않습니다');
  if ('d2DepositKrw' in balance && (!money(balance.d2DepositKrw) || needed > balance.d2DepositKrw))
    blocks.push('예상 비용을 포함한 금액이 결제 예정 예수금을 넘습니다');
  if (needed > stockRoom(held, symbol, price)) blocks.push('종목당 한도 100만 원 초과 · 신규 고가주만 120만 원까지 1주 허용');
  if (sector && (held.bySector.get(sector) ?? 0) + needed > LIMITS.perSectorKrw) blocks.push('업종당 한도 250만 원을 넘습니다');
  if (held.total + needed > LIMITS.capitalKrw) blocks.push('투자 원금 1,000만 원을 넘습니다');
  if (!buyable || !money(buyable.amountKrw) || !money(buyable.shares)) blocks.push('주문 가능 금액을 확인하지 못했습니다');
  else if (shares > buyable.shares || needed > buyable.amountKrw) blocks.push('미수 없는 주문 가능 금액을 넘습니다');
  for (const period of PERIODS) {
    const view = loss?.[period];
    const limit = LIMITS.loss[period];
    if (view?.stopped || view?.lossKrw >= limit) blocks.push(periodName[period] + ' 손실 기준에 도달해 신규 매수를 중단했습니다');
    else if (view?.stopped !== false || !money(view.lossKrw)) blocks.push(periodName[period] + ' 손실을 확인하지 못했습니다');
    else if (view.lossKrw + estimateFee('buy', amount) >= limit)
      blocks.push('예상 비용을 포함하면 ' + periodName[period] + ' 손실 기준에 도달합니다');
  }
  return blocks;
}

/**
 * 손실 기준 갱신. 총자산 감소와 (비용 포함 실현손익 + 평가손익 변화)의 손실 가운데 큰 값을 쓴다.
 * 한 번 걸린 기간은 그 기간이 끝날 때까지 잠긴다.
 */
export function updateLoss(previous, {day, balance, realized, reauthorizedDay}) {
  const state = structuredClone(previous ?? {});
  const total = balance?.totalAssetKrw, evalNow = balance?.evalPnlKrw, prevTotal = balance?.prevTotalAssetKrw;
  const valid = money(total) && Number.isSafeInteger(evalNow);
  const view = {};
  if (valid) state.inception ??= {day, totalKrw: total, evalKrw: evalNow};
  const keys = {daily: day, weekly: mondayOf(day), cumulative: 'inception'};
  // 직전 거래일에 마지막으로 본 평가손익이 이번 기간의 시작값이다.
  const last = state.last && state.last.day < day && dayGap(state.last.day, day) <= 12 ? state.last : null;
  for (const period of PERIODS) {
    let h = state[period];
    if (valid && h?.key !== keys[period]) {
      const inception = period === 'cumulative';
      // 월요일 첫 조회 전에 발생한 평가손실도 주간 한도에 포함한다.
      const weekOpen = period === 'weekly' && day === keys.weekly && money(prevTotal) && prevTotal > 0;
      h = state[period] = {key: keys[period],
        baseKrw: inception ? state.inception.totalKrw : weekOpen ? prevTotal :
          // 자정 직후 잔고는 결제 전 매수 대금이 겹쳐 부풀 수 있어 전날 마지막 총자산을 먼저 쓴다.
          period === 'daily' && money(last?.totalKrw) && last.totalKrw > 0 ? last.totalKrw : total,
        evalBaseKrw: inception ? state.inception.evalKrw : last ? last.evalKrw : evalNow,
        stopped: false, lossKrw: null};
    }
    const current = h?.key === keys[period] ? h : null;
    let lossKrw = null;
    if (valid && current) {
      let base = current.baseKrw;
      if (period === 'daily') {
        // 전일 총자산이 없거나 0 이면 앱이 저장한 당일 첫 관측값을 기준으로 쓴다.
        base = money(prevTotal) && prevTotal > 0 ? prevTotal : current.baseKrw;
      }
      const pnl = realized?.[period];
      const known = pnl && Number.isSafeInteger(pnl.realizedKrw) && money(pnl.feeTaxKrw);
      const decline = money(base) ? base - total : null;
      const trading = known ? current.evalBaseKrw - evalNow - pnl.realizedKrw : null;
      const worst = Math.max(0, decline ?? 0, trading ?? 0);
      current.lossKrw = decline === null || trading === null ? null : worst;
      lossKrw = current.lossKrw;
      // 이전 버전은 일일 10만 원 잠금에 기준액을 기록하지 않았다.
      // 새 기준에 닿으면 회복 후에도 당일 재인증으로 잠금을 풀 수 없다.
      if (period === 'daily' && current.stopped && current.stoppedAtLimitKrw === undefined)
        current.stoppedAtLimitKrw = 100_000;
      if (worst >= LIMITS.loss[period]) {
        if (!current.stopped || current.stoppedAtLimitKrw !== LIMITS.loss[period])
          current.hitKrw = worst;
        current.stopped = true;
        current.stoppedAtLimitKrw = LIMITS.loss[period];
      } else if (period === 'daily' && current.stopped && current.stoppedAtLimitKrw === 100_000 &&
          LIMITS.loss.daily === 300_000 && reauthorizedDay === day && money(lossKrw)) {
        current.stopped = false;
        delete current.stoppedAtLimitKrw;
        delete current.hitKrw;
      }
    }
    view[period] = {limitKrw: LIMITS.loss[period], lossKrw, stopped: !!current?.stopped};
    if (current?.stopped && money(current.hitKrw)) view[period].hitKrw = current.hitKrw;
    if (period === 'daily' && current?.stopped && current.stoppedAtLimitKrw === 100_000)
      view.daily.previousLimitKrw = current.stoppedAtLimitKrw;
  }
  if (valid) state.last = {day, totalKrw: total, evalKrw: evalNow};
  return {state, view};
}

// 계좌를 아직 읽지 못했을 때 저장된 잠금만 보여 준다.
export function storedLoss(state, day) {
  const keys = {daily: day, weekly: mondayOf(day), cumulative: 'inception'};
  return Object.fromEntries(PERIODS.map(period => [period, {limitKrw: LIMITS.loss[period], lossKrw: null,
    stopped: state?.[period]?.key === keys[period] && !!state[period].stopped}]));
}
