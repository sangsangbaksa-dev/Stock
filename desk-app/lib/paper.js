// 가상계좌. 증권사 객체나 주문 함수를 받지 않는다. 관측가에 바로 체결했다고 가정한다.
import {LIMITS, exposure, maxShares, mondayOf, updateLoss} from './risk.js';
import {SIMULATED_COSTS, estimateFee, estimateSlippage, simulatedCost} from './trading-cost.js';
import {isCalendarDay as dayOK, isRecordedAt} from './trading-day.js';

// 과거 체결의 수수료를 다시 계산하지 않는다. 구버전에는 체결 차이 필드가 없다.
function addFill(total, fill) {
  total.realizedKrw += (fill.realizedKrw ?? 0) - fill.feeKrw - (fill.slippageKrw ?? 0);
  total.feeTaxKrw += fill.feeKrw;
  return total;
}

const zero = () => ({realizedKrw: 0, feeTaxKrw: 0});
const costOf = (side, amount) => ({feeKrw: estimateFee(side, amount), slippageKrw: estimateSlippage(amount)});

export function newPaper() {
  const capital = LIMITS.capitalKrw;
  return {version: 1, cash: capital, positions: {}, fills: [], equity: [], day: null,
    dayOpenKrw: capital, lastKrw: capital, loss: {inception: {day: null, totalKrw: capital, evalKrw: 0}}};
}

// 읽지 못한 원장을 빈 계좌로 덮지 않는다. 구버전의 체결 차이·보관 합계 누락은 허용한다.
export function validPaper(book) {
  const amount = n => Number.isSafeInteger(n) && n >= 0;
  const positive = n => amount(n) && n > 0;
  const symbol = s => typeof s === 'string' && /^\d{6}$/.test(s);
  if (book?.version !== 1 || !amount(book.cash) || !amount(book.dayOpenKrw) || !amount(book.lastKrw) ||
      !book.positions || typeof book.positions !== 'object' || Array.isArray(book.positions) ||
      !Array.isArray(book.fills) || !Array.isArray(book.equity) || !(book.day === null || dayOK(book.day)) ||
      !amount(book.loss?.inception?.totalKrw) || !Number.isSafeInteger(book.loss.inception.evalKrw)) return false;
  let total = book.cash;
  for (const [code,p] of Object.entries(book.positions)) {
    if (!symbol(code) || !positive(p?.shares) || !positive(p.price) || !positive(p.avgPrice) ||
        typeof p.sector !== 'string' || !p.sector.trim() || typeof p.name !== 'string' || Object.hasOwn(p,'symbol')) return false;
    total += p.price * p.shares;
  }
  if (total !== book.lastKrw || !book.equity.every(v => isRecordedAt(v?.at) && amount(v.totalKrw)) ||
      (book.equity.length && book.equity.at(-1).totalKrw !== total)) return false;
  if (!book.fills.every(f => dayOK(f?.day) && isRecordedAt(f.at) && symbol(f.symbol) && positive(f.price) &&
      positive(f.shares) && amount(f.feeKrw) && (f.slippageKrw === undefined || amount(f.slippageKrw)) &&
      (f.side === 'buy' || f.side === 'sell' && Number.isSafeInteger(f.realizedKrw)))) return false;
  const past = book.archived;
  return past === undefined || dayOK(past?.day) && dayOK(past.monday) &&
    [past.daily,past.weekly,past.cumulative].every(v => Number.isSafeInteger(v?.realizedKrw) && amount(v.feeTaxKrw));
}

const list = book => Object.entries(book.positions).map(([symbol, p]) => ({symbol, ...p}));

export function paperValue(book, prices = {}) {
  let stock = 0, evalPnl = 0;
  const holdings = list(book).map(p => {
    const price = prices[p.symbol] > 0 ? prices[p.symbol] : p.price;
    const pnlKrw = Math.round((price - p.avgPrice) * p.shares);
    stock += price * p.shares;
    evalPnl += pnlKrw;
    return {symbol: p.symbol, name: p.name, sector: p.sector, shares: p.shares, avgPrice: p.avgPrice, price,
      value: price * p.shares, pnlKrw};
  });
  return {holdings, equityKrw: book.cash + stock, evalPnlKrw: evalPnl};
}

function lossNow(book, day, prices) {
  const value = paperValue(book, prices);
  const monday = mondayOf(day);
  const since = (from, prior) => book.fills.filter(f => f.day >= from).reduce(addFill, prior ? {...prior} : zero());
  const past = book.archived;
  return updateLoss(book.loss, {day,
    balance: {totalAssetKrw: value.equityKrw, evalPnlKrw: value.evalPnlKrw, prevTotalAssetKrw: book.dayOpenKrw},
    realized: {daily: since(day, past?.day === day ? past.daily : null),
      weekly: since(monday, past?.monday === monday ? past.weekly : null),
      cumulative: since('', past?.cumulative)}});
}

// 화면용 체결 목록이 잘려도 비용과 실현손익은 계속 손실 한도에 반영한다.
function archiveFills(book) {
  if (book.fills.length <= 1000) return;
  const past = book.archived ??= {cumulative: zero()};
  for (const fill of book.fills.splice(0, book.fills.length - 1000)) {
    const monday = mondayOf(fill.day);
    if (past.day !== fill.day) { past.day = fill.day; past.daily = zero(); }
    if (past.monday !== monday) { past.monday = monday; past.weekly = zero(); }
    for (const total of [past.daily, past.weekly, past.cumulative]) addFill(total, fill);
  }
}

/** decisions: [{symbol,name,sector,price,action}] — 매도를 먼저, 그다음 매수. */
export function paperStep(previous, {decisions, prices = {}, at, day}) {
  const book = structuredClone(previous);
  if (book.day !== day) {
    book.dayOpenKrw = book.lastKrw;
    book.day = day;
  }
  for (const d of decisions) if (d.price > 0) prices = {...prices, [d.symbol]: d.price};
  for (const [symbol, p] of Object.entries(book.positions)) if (prices[symbol] > 0) {
    p.peak=Math.max(p.peak??p.price,p.avgPrice,prices[symbol]);
    p.price=prices[symbol];
  }
  book.loss = lossNow(book, day, prices).state;
  for (const d of decisions) {
    const position = book.positions[d.symbol];
    if (book.fills.some(f=>f.day===day&&f.symbol===d.symbol&&f.side==='buy')) continue;
    if (d.action !== 'sell' || !position || !(d.price > 0)) continue;
    const amount = d.price * position.shares, costs = costOf('sell', amount);
    book.cash += amount - costs.feeKrw - costs.slippageKrw;
    book.fills.push({at, day, symbol: d.symbol, name: position.name, side: 'sell', shares: position.shares,
      price: d.price, ...costs, realizedKrw: Math.round((d.price - position.avgPrice) * position.shares)});
    delete book.positions[d.symbol];
  }
  for (const d of decisions) {
    if (book.fills.some(f=>f.day===day&&f.symbol===d.symbol&&f.side==='sell')) continue;
    if (d.action !== 'buy' || book.positions[d.symbol] || !d.sector || !(d.price > 0)) continue;
    const {state, view} = lossNow(book, day, prices);
    book.loss = state;
    if (Object.values(view).some(v => v.stopped)) break;
    const value = paperValue(book, prices);
    const held = exposure({holdings: value.holdings, orders: [],
      sectorOf: symbol => book.positions[symbol]?.sector});
    const shares = maxShares({symbol: d.symbol, sector: d.sector, price: d.price, held, cashKrw: book.cash, paper: true});
    if (!shares) continue;
    const amount = shares * d.price, costs = costOf('buy', amount);
    const fee = costs.feeKrw + costs.slippageKrw;
    // 비용까지 넣으면 손실 기준에 닿는 매수는 하지 않는다.
    if (Object.values(view).some(v => v.lossKrw === null || v.lossKrw + fee >= v.limitKrw)) continue;
    book.cash -= amount + fee;
    book.positions[d.symbol] = {name: d.name, sector: d.sector, shares, avgPrice: d.price, price: d.price};
    book.fills.push({at, day, symbol: d.symbol, name: d.name, side: 'buy', shares, price: d.price, ...costs});
  }
  book.loss = lossNow(book, day, prices).state;
  book.lastKrw = paperValue(book, prices).equityKrw;
  book.equity.push({at, totalKrw: book.lastKrw});
  book.equity = book.equity.slice(-2000);
  archiveFills(book);
  return book;
}

// 현재 보유분마다 한 번씩 매도한다고 가정한 조회용 수치. 이미 낸 매수 비용을 다시 빼지 않는다.
function liquidationValue({holdings, equityKrw}) {
  if (!Number.isSafeInteger(equityKrw) ||
      holdings.some(h => !Number.isSafeInteger(h.value) || h.value <= 0)) return null;
  const exitCostKrw = holdings.reduce((sum, h) => sum + simulatedCost('sell', h.value), 0);
  const net = equityKrw - exitCostKrw, pnlKrw = net - LIMITS.capitalKrw;
  return {equityKrw: net, pnlKrw, returnRate: pnlKrw / LIMITS.capitalKrw, exitCostKrw};
}

export function paperView(book, prices = {}) {
  const value = paperValue(book, prices);
  return {equityKrw: value.equityKrw, cashKrw: book.cash, costs: SIMULATED_COSTS, liquidation: liquidationValue(value),
    // 비율(0.01 = 1%). 화면의 pct() 가 100 을 곱한다.
    returnRate: Math.round((value.equityKrw / LIMITS.capitalKrw - 1) * 1e6) / 1e6,
    holdings: value.holdings.map(({symbol, name, shares, avgPrice, price, pnlKrw}) =>
      ({symbol, name, shares, avgPrice, price, pnlKrw})),
    fills: book.fills.slice(-100).reverse().map(({at, symbol, name, side, shares, price, feeKrw, slippageKrw}) =>
      ({at, symbol, name, side, shares, price, feeKrw, slippageKrw: slippageKrw ?? 0})),
    equity: book.equity.slice(-500)};
}
