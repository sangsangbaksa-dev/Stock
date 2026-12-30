// 일봉 진입 규칙의 기여만 비교한다. 모델 실행·계좌·실제 주문·파일 입출력이 없다.
import {LIMITS, dayGap} from './risk.js';
import {isCalendarDay as dateOK} from './trading-day.js';
import {estimateFee, estimateSlippage as slip, simulatedCost as cost,
  ROUND_TRIP_BPS as roundTripBps, SIMULATED_COSTS} from './trading-cost.js';
import {returnsFromMarks, signFlipPValue, tearSheet} from '../../public/krx-quant-stats.js';

const capital = LIMITS.capitalKrw;
const budget = Math.floor(capital * .8);
const warmup = 61;
const longWindow = 200;
const rules = ['cash', 'passive', 'trend', 'guarded', 'patient'];
const comparisons = [
  ['guarded', 'cash'], ['guarded', 'passive'], ['guarded', 'trend'],
  ['patient', 'cash'], ['patient', 'passive'], ['patient', 'trend'], ['patient', 'guarded']
];
const block = 10, draws = 4000, seed = 20261229;
const round = n => Math.round(n * 10000) / 10000;
const bps = ratio => round(ratio * 10000);
const sum = xs => xs.reduce((s, x) => s + x, 0);
const money = n => Number.isSafeInteger(n) && n >= 0;
const settled = bar => bar?.settlementKrw !== undefined;
const largeChange = (price, prev) => price / prev > 1.35 || price / prev < .65;

function checkDates(list, before, getDay = d => d) {
  if (!Array.isArray(list)) throw Error('일자별 자료가 필요합니다.');
  let previous = '';
  const past = [];
  for (const row of list) {
    const day = getDay(row);
    if (!dateOK(day)) throw Error('거래일은 실제 YYYY-MM-DD 날짜여야 합니다.');
    if (day >= before) continue;
    if (day <= previous) throw Error('거래일 중복 또는 순서 오류입니다.');
    previous = day;
    past.push(row);
  }
  return past;
}

function validateBar(bar) {
  if (settled(bar)) {
    if (!money(bar.settlementKrw) || bar.close != null || bar.open != null ||
        (bar.volume != null && bar.volume !== 0) || (bar.openVolume != null && bar.openVolume !== 0) ||
        (bar.eligible != null && bar.eligible !== false))
      throw Error('상장 종료일은 주당 순회수액만 표시하세요.');
    return;
  }
  if (!money(bar.close) || !bar.close || !money(bar.volume) ||
      !(bar.open === null || money(bar.open)) ||
      (bar.open && !bar.volume) ||
      (bar.openVolume !== undefined && (!money(bar.openVolume) || bar.openVolume > bar.volume ||
        (!bar.open && bar.openVolume))) ||
      (bar.eligible !== undefined && typeof bar.eligible !== 'boolean') ||
      (bar.sector !== undefined && (typeof bar.sector !== 'string' || !bar.sector.trim())))
    throw Error('시가·종가·거래량 또는 당시 적격·업종 자료를 확인하세요.');
}

// 신호 준비 기간과 검증 구간만 읽는다. 신규 상장은 첫 관측일 이후부터 포함한다.
function prepare(series, {start, before, sessions, monthly}) {
  if (!dateOK(start) || !dateOK(before) || start >= before)
    throw Error('검증 시작일과 제외 종료일을 순서대로 지정하세요.');
  if (!series || typeof series !== 'object' || Array.isArray(series))
    throw Error('종목코드별 일봉이 필요합니다.');
  const lists = [], dates = new Set();
  for (const symbol of Object.keys(series).sort()) {
    if (!/^\d{6}$/.test(symbol)) throw Error('6자리 종목코드가 필요합니다.');
    const rows = checkDates(series[symbol], before, row => row?.date);
    if (!rows.length) continue;
    lists.push({symbol, rows});
    for (const [i, bar] of rows.entries()) {
      if (settled(bar) && i !== rows.length - 1) throw Error('상장 종료 후 자료가 있습니다.');
      dates.add(bar.date);
    }
  }
  const all = sessions === undefined ? [...dates].sort() : checkDates(sessions, before);
  const first = all.findIndex(d => d >= start);
  if (first < warmup || all.length - first < 2)
    throw Error('검증 전에 61거래일, 검증 중에 최소 2거래일이 필요합니다.');
  const firstIndex = monthly ? Math.min(first, longWindow) : warmup;
  const days = all.slice(first - firstIndex);
  const index = new Map(days.map((d, i) => [d, i]));
  const quality = {calendarSupplied: sessions !== undefined,
    weekendDates: days.filter(d => [0, 6].includes(new Date(d).getUTCDay())).length,
    longGaps: days.filter((d, i) => i && dayGap(days[i - 1], d) > 14).length,
    endGapDays: dayGap(days.at(-1), before), unknownOpenVolume: 0,
    unknownEligibility: 0, unknownSector: 0, noOpen: 0, largeMoves: 0};
  const assets = [];
  for (const {symbol, rows} of lists) {
    const bars = rows.filter(b => b.date >= days[0]);
    if (!bars.length) {
      if (!settled(rows.at(-1))) throw Error('종목이 준비 기간 전에 끊겼습니다. 상장 종료 여부를 확인하세요.');
      validateBar(rows.at(-1));
      continue;
    }
    const from = index.get(bars[0].date);
    // 준비 기간 전부터 관측한 종목은 첫날 누락도 새 상장과 구분한다.
    if (from !== 0 && bars.length < rows.length) throw Error('준비 기간 시작일의 거래일 누락입니다.');
    for (let j = 0; j < bars.length; j++) {
      const bar = bars[j], i = from + j;
      if (bar.date !== days[i]) throw Error('거래일 누락 또는 달력 불일치입니다.');
      validateBar(bar);
      if (settled(bar)) continue;
      if (i >= firstIndex - 1 && i < days.length - 1) {
        if (bar.eligible === undefined) quality.unknownEligibility++;
        if (bar.sector === undefined) quality.unknownSector++;
      }
      if (i >= firstIndex) {
        if (!bar.open || bar.openVolume === 0) quality.noOpen++;
        else if (bar.openVolume === undefined) quality.unknownOpenVolume++;
      }
      // 수정 누락이나 기업행사 가능성은 기록한다. 결과를 보고 행을 버리지는 않는다.
      const prev = bars[j - 1]?.close;
      if (prev && (largeChange(bar.close, prev) || (bar.open && largeChange(bar.open, prev)))) quality.largeMoves++;
    }
    if (bars.at(-1).date !== days.at(-1) && !settled(bars.at(-1)))
      throw Error('종목이 도중에 끊겼습니다. 누락된 종가 또는 상장 종료 순회수액이 필요합니다.');
    assets.push({symbol, bars, from});
  }
  if (!assets.length) throw Error('검증할 일봉이 없습니다.');
  return {days, assets, quality, firstIndex};
}

function volatility(prices, n) {
  const tail = prices.slice(-n - 1);
  const changes = tail.slice(1).map((v, i) => v / tail[i] - 1);
  const mean = sum(changes) / n;
  return Math.round(10000 * Math.sqrt(sum(changes.map(v => (v - mean) ** 2)) / (n - 1)));
}

// 앱과 같이 완료 일봉 기준 bp로 반올림한다. 과거 등락폭은 미래 수익의 추정치가 아니다.
export function edgeSignal(past) {
  if (!Array.isArray(past) || past.length < warmup) return null;
  const bars = past.slice(-warmup);
  if (bars.some(b => !money(b?.close) || !b.close) ||
      bars.slice(-21).some(b => !money(b.volume) || !b.volume)) return null;
  const prices = bars.map(b => b.close);
  const move = n => Math.round((prices.at(-1) / prices.at(-n - 1) - 1) * 10000);
  const trend5 = move(5), trend20 = move(20);
  const vol5Bps = volatility(prices, 5), vol20Bps = volatility(prices, 20);
  const shock = vol5Bps >= 300 && vol5Bps >= 1.5 * vol20Bps;
  const trend = trend5 > 0 && trend20 > 0;
  // guarded는 과거 상승폭에 비용 문턱을 강제하는 실험이다. 앱의 주의 표시와 구별한다.
  return {trend5, trend20, vol5Bps, vol20Bps, shock, trend, prior: trend && !shock,
    guarded: trend5 > roundTripBps && trend20 > roundTripBps && !shock};
}

function monthlySide(bars) {
  if (bars.length < longWindow) return null;
  const total = sum(bars.map(b => b.close)), current = bars.at(-1).close * longWindow;
  if (!money(total) || !money(current)) throw Error('200일 가격 계산 범위를 벗어났습니다.');
  return Math.sign(current - total);
}

function newBook(rule) {
  return {rule, grossCash: capital, positions: new Map(), tradedKrw: 0, feesKrw: 0,
    slippageKrw: 0, entries: 0, entryDays: 0, sells: 0, delayedSells: 0,
    skippedOpens: 0, settlements: 0, peakNames: 0, exposureSum: 0, investedDays: 0};
}

const paid = book => book.feesKrw + book.slippageKrw;
const buyDebit = (shares, price) => shares * price + 2 * cost('buy', shares * price);

// 2배 비용으로도 현금을 초과하지 않도록 두 시나리오의 동일 체결 수량을 정한다.
function affordable(room, price) {
  let lo = 0, hi = Math.floor(room / price);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (buyDebit(mid, price) <= room) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// 직전 종가 정보만 이 함수에 전달한다. 미체결 매도를 현금으로 앞당겨 쓰지 않는다.
function plan(book, previous, signalDay, i, firstDay) {
  if (book.rule === 'cash') return [];
  const orders = [], sectors = new Map();
  let used = 0;
  const reserve = (sector, amount) => {
    used += amount;
    if (sector) sectors.set(sector, (sectors.get(sector) ?? 0) + amount);
  };
  for (const [symbol, position] of book.positions) {
    const {bar, signal, eligible, monthlyTrend} = previous.get(symbol);
    reserve(bar.sector?.trim(), buyDebit(position.shares, Math.max(position.entry, bar.close)));
    if (book.rule === 'passive') continue;
    if (book.rule === 'monthly') {
      if (!position.exitDay && monthlyTrend !== -1) continue;
    } else if (i - position.day < 5) continue;
    const extend = book.rule === 'patient' && eligible && signal?.trend20 > 0 && !signal.shock;
    if (extend && !position.exitDay) continue;
    position.exitDay ??= signalDay;
    orders.push({symbol, side: 'sell', shares: position.shares, signalDay: position.exitDay});
  }
  if (book.rule === 'passive' && !firstDay) return orders;
  const members = [...previous.values()].filter(row => row.eligible);
  if (!members.length) return orders;
  const perName = Math.min(LIMITS.perStockKrw, Math.floor(budget / members.length));
  let available = book.grossCash - 2 * paid(book) - (capital - budget);
  for (const {bar, signal, symbol, monthlyTrend} of members) {
    if (book.positions.has(symbol)) continue;
    if (book.rule === 'monthly' && monthlyTrend !== 1) continue;
    if (book.rule === 'trend' && !signal?.trend) continue;
    if (book.rule === 'prior' && !signal?.prior) continue;
    if ((book.rule === 'guarded' || book.rule === 'patient') && !signal?.guarded) continue;
    const sector = bar.sector?.trim();
    const sectorRoom = LIMITS.perSectorKrw - (sectors.get(sector) ?? 0);
    const room = Math.min(perName, available, budget - used, sectorRoom);
    const shares = affordable(room, bar.close);
    if (!shares) continue;
    orders.push({symbol, side: 'buy', shares, room, signalDay});
    // 종가와 다음 시가 사이의 갭을 감안해 주문별 예산 전체를 묶어 둔다.
    reserve(sector, room);
    available -= room;
  }
  return orders;
}

function execute(book, orders, current, i, date, audit) {
  const before = book.entries;
  for (const {symbol, side, shares: requested, room, signalDay} of orders) {
    const bar = current.get(symbol);
    // 시가 경매 체결량만 사용한다. 당일 총거래량은 신호일이 될 때까지 보지 않는다.
    const price = bar.open;
    const capacity = bar.openVolume === undefined ? requested : Math.floor(bar.openVolume / 100);
    const budgetShares = side === 'buy' && price ? affordable(room, price) : requested;
    const shares = price ? Math.min(requested, capacity, budgetShares) : 0;
    if (audit && shares < requested) {
      const reasons = settled(bar) ? ['settlement'] : !price ? ['no-open'] : [];
      if (price && capacity < requested) reasons.push('open-volume');
      if (budgetShares < requested) reasons.push('gap-budget');
      audit.shortfalls.push({rule: book.rule, date, signalDay, symbol, side, requested, filled: shares, reasons});
    }
    if (side === 'sell' && shares < requested && !settled(bar)) book.delayedSells++;
    if (!shares) { book.skippedOpens++; continue; }
    const amount = price * shares, feeKrw = estimateFee(side, amount), slippageKrw = slip(amount);
    book.feesKrw += feeKrw;
    book.slippageKrw += slippageKrw;
    book.tradedKrw += amount;
    if (side === 'buy') {
      book.entries++;
      book.grossCash -= amount;
      book.positions.set(symbol, {entry: price, shares, day: i});
    } else {
      book.sells++;
      book.grossCash += amount;
      const position = book.positions.get(symbol);
      position.shares -= shares;
      if (!position.shares) book.positions.delete(symbol);
    }
    audit?.fills.push({rule: book.rule, date, signalDay, symbol, side, shares, price, feeKrw, slippageKrw});
  }
  if (book.entries > before) book.entryDays++;
  book.peakNames = Math.max(book.peakNames, book.positions.size);
}

function mark(book, current, date, fills) {
  let stock = 0, reserve = 0, stale = 0;
  for (const [symbol, {shares}] of book.positions) {
    const bar = current.get(symbol);
    if (settled(bar)) {
      book.grossCash += shares * bar.settlementKrw;
      book.settlements++;
      book.positions.delete(symbol);
      fills?.push({rule: book.rule, date, symbol, side: 'settlement', shares, price: bar.settlementKrw,
        feeKrw: 0, slippageKrw: 0});
      continue;
    }
    const amount = shares * bar.close;
    if (!bar.volume) stale++;
    stock += amount;
    reserve += cost('sell', amount);
  }
  book.exitReserveKrw = reserve;
  const gross = book.grossCash + stock, totalCost = paid(book) + reserve;
  if (![gross, book.tradedKrw, book.grossCash - 2 * paid(book), gross - 2 * totalCost].every(money))
    throw Error('원화 계산 범위 또는 현금 한도를 벗어났습니다.');
  book.staleFinalNames = stale;
  if (stock) book.investedDays++;
  book.exposureSum += stock / (gross - paid(book));
  return {base: gross - totalCost, stress: gross - 2 * totalCost};
}

function replay({days, assets, firstIndex}, {audit, monthly, sensitivity}) {
  const books = rules.map(newBook);
  if (monthly) books.push(newBook('monthly'));
  if (sensitivity) books.push(newBook('prior'));
  const marks = [], stressed = [], ledger = audit ? {fills: [], shortfalls: []} : null;
  const exploratory = {lookback: longWindow, firstSignal: null, monthEnds: 0, notReady: 0};
  for (let i = firstIndex; i < days.length; i++) {
    const date = days[i], signalDay = days[i - 1];
    // 다음 달 시가가 관측되어야 직전 월말을 처리한다. 검증 전 월말의 신호는 받지 않는다.
    const monthEnd = monthly && i > firstIndex && date.slice(0, 7) !== signalDay.slice(0, 7);
    if (monthEnd) exploratory.monthEnds++;
    const previous = new Map(), current = new Map();
    for (const {symbol, from, bars} of assets) {
      const j = i - from, bar = bars[j - 1];
      if (bars[j]) current.set(symbol, bars[j]);
      if (!bar || settled(bar)) continue;
      const signal = j >= warmup ? edgeSignal(bars.slice(j - warmup, j)) : null;
      const eligible = bar.eligible !== false && bar.volume > 0;
      const monthlyTrend = monthEnd ? monthlySide(bars.slice(Math.max(0, j - longWindow), j)) : null;
      if (monthEnd && eligible) {
        if (monthlyTrend === null) exploratory.notReady++;
        else exploratory.firstSignal ??= signalDay;
      }
      previous.set(symbol, {symbol, bar, signal, eligible, monthlyTrend});
    }
    const equities = {}, stressEquities = {};
    for (const book of books) {
      const orders = plan(book, previous, signalDay, i, i === firstIndex);
      execute(book, orders, current, i, date, ledger);
      const {base, stress} = mark(book, current, date, ledger?.fills);
      equities[book.rule] = base;
      stressEquities[book.rule] = stress;
    }
    marks.push({date, signalDay, equities});
    stressed.push({date, equities: stressEquities});
  }
  return {books, marks, stressed, ledger, exploratory};
}

function performance(series, endingKrw) {
  const sheet = tearSheet(series);
  // 하위 5%에 같은 값이 많아도 그 날짜를 모두 더해 꼬리 손실을 희석하지 않는다.
  const sorted = series.returns.map(row => row.r).sort((a, b) => a - b);
  const tail = sorted.slice(0, Math.ceil(sorted.length * .05));
  return {endingKrw, netBps: bps(endingKrw / capital - 1),
    maxDrawdownBps: bps(sheet.maxDrawdown), worstDayBps: bps(sheet.worstDay),
    tail5Bps: sorted.length >= 20 ? bps(sum(tail) / tail.length) : null};
}

function summarize(book, marks, stressed, baseReturns) {
  const {rule, positions, grossCash, exposureSum, ...counts} = book;
  const base = performance(baseReturns, marks.at(-1).equities[rule]);
  const stress = performance(returnsFromMarks(stressed, rule, capital), stressed.at(-1).equities[rule]);
  const costKrw = paid(book) + book.exitReserveKrw;
  return {...counts, costKrw, grossBps: bps((base.endingKrw + costKrw) / capital - 1),
    meanExposureBps: bps(exposureSum / marks.length),
    openNames: positions.size, pendingExits: [...positions.values()].filter(p => p.exitDay).length,
    base, stress};
}

// 체결 원장으로 기간별 가격 손익과 비용을 다시 합산한다. 분석 결과는 주문 계획에 쓰지 않는다.
function attribution(rule, {assets, firstIndex}, marks, fills) {
  const equity = i => i < 0 ? capital : marks[i].equities[rule];
  const trades = fills.filter(f => f.rule === rule);
  function breakdown(from, to) {
    const startKrw = equity(from), endKrw = equity(to);
    const start = marks[from]?.date ?? null, end = marks[to].date;
    const ledger = new Map(assets.map(({symbol}) => [symbol, {
      initial: 0, held: 0, proceeds: 0, feesKrw: 0, slippageKrw: 0
    }]));
    for (const f of trades) {
      if (f.date > end) break;
      const row = ledger.get(f.symbol), change = f.side === 'buy' ? f.shares : -f.shares;
      row.held += change;
      if (start && f.date <= start) {
        row.initial += change;
        continue;
      }
      row.proceeds -= change * f.price; // 상장 종료는 주당 순회수액 반영
      row.feesKrw += f.feeKrw;
      row.slippageKrw += f.slippageKrw;
    }
    const bySymbol = assets.map(asset => {
      const {symbol, bars} = asset;
      const {initial, held, proceeds, feesKrw, slippageKrw} = ledger.get(symbol);
      const value = (day, shares) => shares ? shares * bars[firstIndex + day - asset.from].close : 0;
      const begin = value(from, initial), finish = value(to, held);
      const grossKrw = proceeds + finish - begin;
      const reserveDeltaKrw = cost('sell', finish) - cost('sell', begin);
      return {symbol, grossKrw, feesKrw, slippageKrw, reserveDeltaKrw,
        netKrw: grossKrw - feesKrw - slippageKrw - reserveDeltaKrw};
    });
    if (sum(bySymbol.map(s => s.netKrw)) !== endKrw - startKrw)
      throw Error('종목별 손익 합계와 평가액 변동이 일치하지 않습니다.');
    return {from: start, to: end, startKrw, endKrw, bySymbol};
  }
  let peak = -1, worst = 0, worstRatio = Infinity, lowRatio = 1, loss = null;
  for (let i = 0; i < marks.length; i++) {
    const ratio = equity(i) / equity(i - 1);
    if (ratio < worstRatio) { worstRatio = ratio; worst = i; }
    if (equity(i) >= equity(peak)) peak = i;
    const relative = equity(i) / equity(peak);
    if (relative < lowRatio) { lowRatio = relative; loss = [peak, i]; }
  }
  return {overall: breakdown(-1, marks.length - 1), worstDay: breakdown(worst - 1, worst),
    drawdown: loss ? breakdown(...loss) : null};
}

function random(initial) {
  let state = initial;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// 같은 날짜의 두 포트폴리오 차이를 묶어 뽑는다. 개별 종목을 독립 표본으로 세지 않는다.
function interval(excess) {
  const n = excess.length;
  if (n < block * 4 || excess.every(x => x === excess[0])) return null;
  const next = random(seed), prefix = [0], means = [];
  for (let i = 0; i < n + block; i++) prefix.push(prefix.at(-1) + excess[i % n]);
  for (let k = 0; k < draws; k++) {
    let total = 0;
    for (let j = 0; j < n; j += block) {
      const first = Math.floor(next() * n);
      total += prefix[first + Math.min(block, n - j)] - prefix[first];
    }
    means.push(total / n);
  }
  means.sort((a, b) => a - b);
  return [bps(means[draws * .025]), bps(means[draws * .975 - 1])];
}

function compare(candidate, benchmark, marks, strategies, series, trials) {
  const base = series[benchmark].returns;
  const excess = series[candidate].returns.map((row, i) => row.r - base[i].r);
  const windows = [];
  if (marks.length >= 20) {
    for (let i = 0; i < 4; i++) {
      const first = Math.floor(i * marks.length / 4), last = Math.floor((i + 1) * marks.length / 4) - 1;
      const growth = key => marks[last].equities[key] / (marks[first - 1]?.equities[key] ?? capital);
      windows.push({from: marks[first].date, to: marks[last].date, gapBps: bps(growth(candidate) - growth(benchmark))});
    }
  }
  const meanInterval95Bps = interval(excess);
  const p = meanInterval95Bps ? signFlipPValue(excess, {block, draws, seed}) : null;
  const gap = kind => bps((strategies[candidate][kind].endingKrw - strategies[benchmark][kind].endingKrw) / capital);
  const savedCostKrw = strategies[benchmark].costKrw - strategies[candidate].costKrw;
  return {candidate, benchmark, netGapBps: gap('base'), stressGapBps: gap('stress'),
    grossGapBps: round(strategies[candidate].grossBps - strategies[benchmark].grossBps),
    savedCostKrw, savedCostBps: bps(savedCostKrw / capital),
    dailyMeanGapBps: bps(sum(excess) / excess.length), meanInterval95Bps, windows,
    pValue: p, adjustedP: p === null ? null : Math.min(1, p * trials)};
}

function assess(report, candidate) {
  const {quality: q, strategies, comparisons: tests} = report;
  const value = strategies[candidate], gaps = [], failed = [];
  if (report.sessions < 252) gaps.push('검증 기간 ' + report.sessions + '일로 252거래일 미만');
  if (value.entryDays < 20) gaps.push('진입일 ' + value.entryDays + '일로 20거래일 미만');
  if (!q.calendarSupplied) gaps.push('별도 거래일 달력 없음');
  if (q.weekendDates) gaps.push('일봉에 주말 날짜가 있어 거래일 확인 필요');
  if (q.longGaps) gaps.push('일봉 사이에 14일 초과 공백');
  if (q.endGapDays > 14) gaps.push('마지막 관측일과 제외 종료일의 차이가 14일 초과');
  if (q.unknownOpenVolume) gaps.push('시가 체결량 미확인');
  if (q.unknownEligibility || q.unknownSector) gaps.push('당시 적격 종목 또는 업종 미확인');
  if (q.largeMoves) gaps.push('35% 초과 등락의 기업행사 확인 필요');
  if (value.pendingExits) gaps.push('마지막 날 매도 잔량 있음');
  if (value.staleFinalNames) gaps.push('마지막 날 거래량이 없는 보유 종목 있음');
  if (candidate === 'monthly' && (!report.exploratory.firstSignal || report.exploratory.notReady))
    gaps.push('200일선 준비 표본 부족');
  if (value.base.maxDrawdownBps > strategies.trend.base.maxDrawdownBps ||
      value.base.tail5Bps < strategies.trend.base.tail5Bps) failed.push('기본 추세 대비 낙폭 또는 하위 5% 악화');
  for (const t of tests.filter(t => t.candidate === candidate)) {
    const base = strategies[t.benchmark];
    if (t.benchmark !== 'cash' && !base.entries) gaps.push(t.benchmark + ' 비교 체결 없음');
    if (base.pendingExits || base.staleFinalNames) gaps.push(t.benchmark + ' 마지막 날 청산 가능 여부 미확인');
    if (!t.meanInterval95Bps) gaps.push(t.benchmark + ' 비교 표본 또는 변동 부족');
    if (t.netGapBps <= 0 || t.stressGapBps <= 0) failed.push(t.benchmark + ' 대비 비용 후 우위 미확인');
    if (t.meanInterval95Bps && (t.meanInterval95Bps[0] <= 0 || t.adjustedP >= .05))
      failed.push(t.benchmark + ' 대비 통계적 불확실성');
    if (t.windows.length && t.windows.filter(w => w.gapBps > 0).length < 3)
      failed.push(t.benchmark + ' 대비 네 구간 중 세 구간 우위 미달');
  }
  const status = report.inputKind === 'synthetic' ? 'synthetic' : candidate === 'monthly' ? 'exploratory' :
    gaps.length ? 'insufficient' : failed.length ? 'not-supported' : 'paper-only';
  return {status, gaps, failed};
}

export function studyEdge(series, {start, before, audit = false, synthetic = false, sessions,
  monthly = false, sensitivity = false} = {}) {
  if ([audit, synthetic, monthly, sensitivity].some(value => typeof value !== 'boolean'))
    throw Error('합성 자료·원장·월말·민감도 옵션은 true 또는 false로 지정하세요.');
  const data = prepare(series, {start, before, sessions, monthly});
  const {books, marks, stressed, ledger, exploratory} = replay(data, {audit, monthly, sensitivity});
  const tests = monthly ? [...comparisons, ...rules.map(key => ['monthly', key])] : comparisons;
  const trials = tests.length + (sensitivity ? 1 : 0);
  const returns = {}, results = {};
  for (const book of books) {
    const key = book.rule;
    returns[key] = returnsFromMarks(marks, key, capital);
    results[key] = summarize(book, marks, stressed, returns[key]);
  }
  const {prior, ...strategies} = results;
  const report = {
    kind: 'desk-edge-study-v1', inputKind: synthetic ? 'synthetic' : 'local', start, before,
    firstSignal: marks[0].signalDay, first: marks[0].date, last: marks.at(-1).date,
    sessions: marks.length, symbols: data.assets.length,
    assumptions: {capitalKrw: capital, budgetKrw: budget, perStockKrw: LIMITS.perStockKrw,
      perSectorKrw: LIMITS.perSectorKrw, roundTripBps, ...SIMULATED_COSTS, stressMultiplier: 2,
      openingParticipationBps: 100, warmup, holdingSessions: 5, block, draws, seed, trials},
    quality: data.quality, strategies,
    comparisons: tests.map(([a, b]) => compare(a, b, marks, strategies, returns, trials)),
    policy: '60bp 강제와 보유 연장은 연구용 실험입니다. 앱은 양수 추세의 비용 주의만으로 매수를 거부하지 않습니다.',
    caveat: '일봉 규칙의 가상 비교입니다. AI·실계좌·주문 체결을 재현하지 않으며 수익을 보장하지 않습니다.'
  };
  report.assessment = {guarded: assess(report, 'guarded'), patient: assess(report, 'patient')};
  if (monthly) {
    report.exploratory = {...exploratory, note: '5일 보유의 비용 부담을 살핀 뒤 추가한 월말 200일선 사후 탐색입니다.'};
    report.assessment.monthly = assess(report, 'monthly');
  }
  if (sensitivity) {
    report.sensitivity = {status: 'exploratory', prior,
      note: '사후 민감도 비교입니다. 양쪽 모두 변동성 급등을 제외하고 추세 문턱만 0bp와 ' + roundTripBps + 'bp로 달리합니다.',
      comparison: compare('guarded', 'prior', marks, results, returns, trials)};
  }
  if (audit) report.audit = {
    days: marks.map((day, i) => ({...day, stressEquities: stressed[i].equities})), ...ledger,
    attribution: Object.fromEntries(books.map(({rule}) => [rule, attribution(rule, data, marks, ledger.fills)]))
  };
  return report;
}
