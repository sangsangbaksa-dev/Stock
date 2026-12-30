import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {studyEdge, edgeSignal} from '../desk-app/lib/edge-study.js';
import {edgeStudyOutput} from '../tools/desk-edge-study.mjs';
import {volatilityBps} from '../desk-app/lib/astra.js';
import {decisionCircuit} from '../desk-app/lib/decision-circuit.js';
import {forwardSummary, updateForward} from '../desk-app/lib/forward-review.js';
import {newPaper, paperStep, paperView} from '../desk-app/lib/paper.js';
import {compareHistory, downsideScenarios} from '../desk-app/lib/review.js';
import {LIMITS} from '../desk-app/lib/risk.js';
import {simulate} from '../desk-app/lib/strategy-study.js';

const sessions = [];
for (let t = Date.UTC(2020, 0, 1); sessions.length < 1000; t += 86400000) {
  const d = new Date(t);
  if (![0, 6].includes(d.getUTCDay())) sessions.push(d.toISOString().slice(0, 10));
}
const symbol = '900001';
const fixture = (length = 72) => sessions.slice(0, length).map((date, i) => ({
  date, open: 100000, close: i < 60 ? 99000 : 100000,
  volume: 100000, openVolume: 50000, eligible: true, sector: '가'
}));
const options = {start: sessions[61], before: sessions[72], sessions, audit: true};
const run = (bars, args = {}) => studyEdge({[symbol]: bars}, {...options, ...args});
const fills = (r, key = 'guarded') => r.audit.fills.filter(f => f.rule === key);

test('실제 판단 회로의 추세·충격 판정과 비교용 60bp 강제 조건을 나눠 검산한다', () => {
  const bars = fixture(61).map(b => ({...b, close: 100000}));
  for (const [prices, pass] of [
    [[100000], false], [[100600], false], [[100610], true],
    [[87000, 96000, 107000, 92000, 110000], false]
  ]) {
    const sample = structuredClone(bars);
    prices.forEach((price, i) => { sample[sample.length - prices.length + i].close = price; });
    const signal = edgeSignal(sample);
    assert.equal(signal.vol5Bps, volatilityBps(sample, 5));
    assert.equal(signal.vol20Bps, volatilityBps(sample, 20));
    assert.equal(signal.guarded, pass);
    const decision = decisionCircuit({...signal, newsCount: 0}, {action: 'buy', reason: '가상 검증'});
    const checks = Object.fromEntries(decision.checks.map(c => [c.key, c.state]));
    assert.equal(signal.prior, checks.evidence === 'pass' && checks.risk === 'pass');
    assert.equal(decision.action, 'buy');
    if (signal.prior && !signal.guarded) assert.equal(checks.cost, 'warn');
    assert.equal(signal.guarded, Object.values(checks).every(state => state === 'pass'));
    assert.equal(decision.costBps, 60);
  }
  assert.equal(edgeSignal(bars.slice(1)), null);
  bars[52].volume = 0;
  assert.equal(edgeSignal(bars), null);
});

test('t 종가 신호, 다음 시가 정수주 진입, 다섯 세션 뒤 시가 청산과 원 단위 비용을 검산한다', () => {
  const bars = fixture(), copy = structuredClone(bars), r = run(bars);
  assert.deepEqual(bars, copy);
  assert.deepEqual(fills(r), [
    {date: sessions[61], signalDay: sessions[60], rule: 'guarded', symbol, side: 'buy',
      shares: 9, price: 100000, feeKrw: 900, slippageKrw: 900},
    {date: sessions[66], signalDay: sessions[65], rule: 'guarded', symbol, side: 'sell',
      shares: 9, price: 100000, feeKrw: 2700, slippageKrw: 900}
  ]);
  const a = r.strategies.guarded;
  assert.equal(a.grossBps, 0);
  assert.equal(a.base.netBps, -5.4);
  assert.equal(a.costKrw, 5400);
  assert.equal(a.stress.endingKrw, 10000000 - 10800);
  assert.equal(a.base.endingKrw, 10000000 - 5400);
  assert.equal(a.base.maxDrawdownBps, 5.4);
  assert.equal(a.base.tail5Bps, null);
  assert.equal(a.exitReserveKrw, 0);
  assert.equal(r.strategies.patient.openNames, 1);
  assert.equal(r.strategies.patient.exitReserveKrw, 3600);
  assert.equal(r.strategies.patient.base.endingKrw, a.base.endingKrw);
  assert.equal(r.strategies.cash.base.netBps, 0);
  assert.equal(r.assessment.guarded.status, 'insufficient');
});

test('검증 뒤 자료와 아직 상장하지 않은 종목이 앞선 가상 체결 또는 평가를 바꾸지 않는다', () => {
  const bars = fixture(100);
  const a = run(bars);
  bars[72] = {date: sessions[72], close: -1};
  const future = {'900002': [{date: sessions[80]}]};
  const b = studyEdge({...future, [symbol]: bars}, options);
  assert.deepEqual(a, b);
  const expanded = studyEdge({[symbol]: fixture(100), '900002': fixture(100).slice(73)},
    {...options, before: sessions[100]});
  assert.deepEqual(a.audit.days, expanded.audit.days.slice(0, a.sessions));
  assert.deepEqual(a.audit.fills, expanded.audit.fills.filter(f => f.date < options.before));
});

test('진입일 종가·종일 거래량·업종·적격 여부는 같은 날 시가 주문에 섞이지 않는다', () => {
  const bars = fixture(), a = run(bars);
  Object.assign(bars[61], {close: 67500, volume: 1_000_000_000, sector: '나', eligible: false});
  const b = run(bars);
  const opening = r => r.audit.fills.filter(f => f.date === sessions[61]);
  assert.deepEqual(opening(a), opening(b));
  assert.notEqual(a.audit.days[0].equities.guarded, b.audit.days[0].equities.guarded);
});

test('종목당·총원금·업종에는 시가 갭과 비용 두 배를 포함한 예산을 미리 배정한다', () => {
  const bars = fixture().map((b, i) => ({...b, open: 246000, close: i < 60 ? 190000 : 200001}));
  const series = Object.fromEntries(Array.from({length: 8}, (_, i) => [String(900001 + i), bars]));
  series['900002'] = bars.map(b => ({...b, sector: ' 가 '}));
  const constrained = studyEdge(series, options);
  assert.deepEqual(fills(constrained).filter(f => f.side === 'buy').map(f => f.shares), [4, 4, 2]);
  const debit = f => f.price * f.shares + 2 * (f.feeKrw + f.slippageKrw);
  const total = list => list.reduce((s, f) => s + debit(f), 0);
  assert.ok(total(fills(constrained).filter(f => f.side === 'buy')) <= 2500000);
  for (const key of Object.keys(series)) series[key] = bars.map(b => ({...b, sector: key}));
  const unconstrained = studyEdge(series, options);
  const buys = fills(unconstrained).filter(f => f.side === 'buy');
  assert.equal(buys.length, 8);
  assert.ok(buys.every(f => debit(f) <= 1000000));
  assert.ok(total(buys) <= 8000000);
  assert.equal(unconstrained.strategies.guarded.entryDays, 1);
  assert.deepEqual(studyEdge(Object.fromEntries(Object.entries(series).reverse()), options), unconstrained);
});

test('손실을 이어 간 경로와 원금을 다시 넣은 경로의 차이는 비용 2배 현금에서 검산한다', () => {
  const closes = [80000, 64000, 51000, 41000, 33000, 30000];
  const bars = fixture(92);
  for (let i = 61; i < bars.length; i++) {
    bars[i].close = closes[i - 61] ?? (i < 87 ? 30000 : 31000);
    bars[i].open = i === 61 ? 100000 : bars[i].close;
  }
  const series = Object.fromEntries(Array.from({length: 8}, (_, j) =>
    [String(900001 + j), bars.map(b => ({...b, sector: String(Math.floor(j / 2))}))]));
  const path = (start, before) => studyEdge(series, {...options, start: sessions[start], before: sessions[before]});
  const early = path(61, 65), full = path(61, 92), reset = path(88, 92);
  assert.equal(full.quality.largeMoves, 0);
  assert.equal(early.strategies.guarded.openNames, 8);
  assert.deepEqual(early.audit.days, full.audit.days.slice(0, early.sessions));
  assert.deepEqual(early.audit.fills, full.audit.fills.filter(f => f.date < sessions[65]));
  assert.deepEqual(fills(full).filter(f => f.side === 'sell').map(f => [f.date, f.shares]),
    Array(8).fill([sessions[66], 9]));
  // 8종목 9주씩 10만 원에 진입하고 3만 원에 청산한다. 두 경로의 주문 수량은 동일하다.
  const gross = 10_000_000 - 8 * 9 * 70000, fees = 8 * (1800 + 1080);
  const sold = full.audit.days.find(d => d.date === sessions[66]);
  assert.equal(sold.equities.guarded, gross - fees);
  assert.equal(sold.stressEquities.guarded, gross - 2 * fees);
  const room = gross - 2 * fees - 2_000_000;
  assert.equal(room, 2_913_920);
  const debit = n => n * 31000 + 4 * Math.ceil(n * 31000 / 1000);
  assert.ok(debit(29) <= room - 2_000_000 && debit(30) > room - 2_000_000);
  assert.ok(debit(30) <= room + fees - 2_000_000); // 기본 비용만 쓰면 한 주가 더 들어간다.
  const entries = r => fills(r).filter(f => f.date === sessions[88]).map(f => f.shares);
  assert.deepEqual(entries(full), [32, 32, 29]);
  assert.deepEqual(entries(reset), Array(8).fill(32));
});

test('기존 보유분이 올라 총예산을 넘으면 현금이 있어도 추가 매수는 매도 다음날까지 기다린다', () => {
  const path = mark => {
    const series = {};
    for (let j = 0; j < 8; j++) {
      const bars = fixture().map(b => ({...b, sector: String(j)}));
      if (j === 7) bars[60].eligible = false;
      for (let i = 61; i < bars.length; i++) {
        bars[i].close = j === 7 ? 100000 + 1000 * (i - 60) : mark;
        if (i > 61) bars[i].open = bars[i - 1].close;
      }
      series[String(900001 + j)] = bars;
    }
    return fills(studyEdge(series, options));
  };
  const flat = path(100000), risen = path(130000);
  assert.equal(flat.find(f => f.symbol === '900008').date, sessions[62]);
  assert.equal(risen.filter(f => f.date === sessions[61]).length, 7);
  assert.ok(7 * 9 * 130000 > 8_000_000);
  assert.equal(risen.filter(f => f.date === sessions[66] && f.side === 'sell').length, 7);
  assert.equal(risen.find(f => f.symbol === '900008').date, sessions[67]);
});

test('큰 갭은 수량을 줄이고 하락 갭은 직전 종가로 정한 주문을 늘리지 않는다', () => {
  const bars = fixture();
  bars[61].open = 125000;
  const r = run(bars);
  assert.equal(fills(r)[0].shares, 7);
  assert.deepEqual(r.audit.shortfalls.find(s => s.rule === 'guarded').reasons, ['gap-budget']);
  bars[61].open = 75000;
  assert.equal(fills(run(bars))[0].shares, 9);
  bars[61].open = 1200000;
  assert.deepEqual(fills(run(bars)).filter(f => f.date === sessions[61]), []);
});

test('시가 경매 물량 부족·정지·미청산을 가짜 전량체결로 처리하지 않는다', () => {
  const bars = fixture();
  bars[66].openVolume = 300;
  Object.assign(bars[67], {open: 0, openVolume: 0, volume: 0});
  const a = run(bars, {before: sessions[68]});
  assert.deepEqual(fills(a).map(f => f.shares), [9, 3]);
  assert.equal(a.strategies.guarded.delayedSells, 2);
  assert.equal(a.strategies.guarded.pendingExits, 1);
  assert.equal(a.strategies.guarded.exitReserveKrw, 2400);
  assert.equal(a.quality.noOpen, 1);
  assert.deepEqual(a.audit.shortfalls.filter(s => s.rule === 'guarded').map(
    s => [s.requested, s.filled, s.reasons]), [[9, 3, ['open-volume']], [6, 0, ['no-open']]]);
  const b = run(bars);
  assert.deepEqual(fills(b).map(f => [f.date, f.shares]), [
    [sessions[61], 9], [sessions[66], 3], [sessions[68], 6]
  ]);
  assert.equal(fills(b).at(-1).signalDay, sessions[65]);
  assert.equal(b.strategies.guarded.pendingExits, 0);
  assert.deepEqual(b.audit.days.slice(0, a.sessions), a.audit.days);
});

test('정지일 매수 주문을 이월하지 않고 재개 뒤 거래량이 있는 21개 완료 봉을 다시 확인한다', () => {
  const bars = fixture(88);
  Object.assign(bars[61], {open: 0, volume: 0, openVolume: 0});
  for (let i = 62; i < bars.length; i++) {
    bars[i].open = bars[i - 1].close;
    bars[i].close = bars[i].open + 500;
  }
  const r = run(bars, {before: sessions[88]});
  assert.equal(r.strategies.guarded.skippedOpens, 1);
  assert.equal(r.audit.shortfalls.find(s => s.rule === 'guarded').date, sessions[61]);
  assert.equal(edgeSignal(bars.slice(0, 82)), null);
  assert.equal(edgeSignal(bars.slice(0, 83)).guarded, true);
  assert.deepEqual(fills(r).map(f => [f.signalDay, f.date]), [[sessions[82], sessions[83]]]);
});

test('5일째 종가 청산과 그다음 날 거래정지에 따른 이월·미확인을 구분한다', () => {
  const bars = fixture();
  bars[65].close = 102000;
  Object.assign(bars[66], {open: 0, volume: 0, openVolume: 0});
  bars[67].open = 98000;
  assert.deepEqual(compareHistory(bars, options.before, 'buy'), {samples: 1, positive: 1, averageBps: 139});
  const portfolio = run(bars);
  assert.deepEqual(fills(portfolio).map(f => [f.side, f.date, f.shares]), [
    ['buy', sessions[61], 9], ['sell', sessions[67], 9]
  ]);
  assert.equal(portfolio.strategies.guarded.delayedSells, 1);
  assert.equal(portfolio.strategies.guarded.base.endingKrw, 10_000_000 + 9 * (97608 - 100200));
  const stock = simulate(bars, options.before, new Map()).results[0];
  assert.equal(stock.trades, 1);
  assert.equal(stock.net, Math.round((97608 / 100200 - 1) * 10000));
  const initial = updateForward([], {today: sessions[60], rows: [
    {symbol, reference: false, modelAction: 'buy', action: 'buy'}
  ]});
  const observed = updateForward(initial, {today: options.before, series: new Map([[symbol, bars]]), sessions});
  const summary = forwardSummary(observed, options.before);
  assert.equal(summary.missing, 1);
  assert.equal(summary.groups.all.samples, 0);
  assert.equal(summary.effect.excludedDays, 1);
  assert.equal(summary.effect.gapBps, null);
});

test('열린 포지션의 손실과 청산 비용을 마지막 평가액에 포함하며 말일 강제 체결은 없다', () => {
  const bars = fixture();
  bars[62].close = 68000;
  const r = run(bars, {before: sessions[63]});
  assert.equal(fills(r).length, 1);
  const s = r.strategies.guarded;
  assert.equal(s.openNames, 1);
  assert.equal(s.exitReserveKrw, 2448);
  assert.equal(s.base.endingKrw, 10000000 - 900000 - 1800 + 9 * 68000 - 2448);
  assert.equal(s.base.endingKrw - s.stress.endingKrw, s.costKrw);
  assert.ok(s.base.maxDrawdownBps > 290);
});

test('두 종목 동시 하락의 손실 예시를 세 쌍으로 합산하면 일일 신규 매수 중단 기준을 넘을 수 있다', () => {
  const examples = downsideScenarios(100000, 9);
  for (const [i, price] of [99000, 97000, 95000].entries()) {
    const bars = fixture(63);
    bars[61].close = bars[62].open = bars[62].close = price;
    const report = studyEdge({[symbol]: bars, '900002': bars}, {...options, before: sessions[63], synthetic: true});
    const loss = report.assumptions.capitalKrw - report.strategies.guarded.base.endingKrw;
    assert.deepEqual(fills(report).map(f => [f.side, f.shares]), [['buy', 9], ['buy', 9]]);
    assert.equal(loss, [28728, 64584, 100440][i]);
    assert.equal(loss, examples[i].lossKrw * 2);
    assert.equal(loss > LIMITS.loss.daily, false);
    assert.equal(loss * 3 > LIMITS.loss.daily, i === 2);
  }
});

test('최악일과 최대낙폭의 가격 손실을 수수료·체결 차이·기존 매도 비용 준비금 해제와 나눈다', () => {
  const bars = fixture();
  [108000, 110000, 102000, 101000, 100000].forEach((close, i) => { bars[61 + i].close = close; });
  bars[66].open = 90000;
  const r = run(bars, {before: sessions[67]});
  const {guarded, passive, cash} = r.audit.attribution;
  assert.deepEqual(guarded.overall, {
    from: null, to: sessions[66], startKrw: 10_000_000, endKrw: 9_904_960,
    bySymbol: [{symbol, grossKrw: -90000, feesKrw: 3330, slippageKrw: 1710, reserveDeltaKrw: 0, netKrw: -95040}]
  });
  assert.deepEqual(guarded.drawdown, {
    from: sessions[62], to: sessions[66], startKrw: 10_084_240, endKrw: 9_904_960,
    bySymbol: [{symbol, grossKrw: -180000, feesKrw: 2430, slippageKrw: 810, reserveDeltaKrw: -3960, netKrw: -179280}]
  });
  assert.equal(guarded.worstDay.from, sessions[65]);
  assert.equal(guarded.worstDay.to, sessions[66]);
  assert.equal(guarded.worstDay.bySymbol[0].netKrw, -89640);
  assert.equal(passive.overall.bySymbol[0].reserveDeltaKrw, 3600);
  assert.equal(cash.drawdown, null);
});

test('명목상 왕복 60bp만큼 상승해도 매도기준 금액과 원 단위 올림 때문에 소액 손실이 남는다', () => {
  const bars = fixture();
  bars[61].openVolume = 100;
  bars[66].open = 100600;
  const r = run(bars), [buy, sell] = fills(r);
  assert.equal(buy.shares, 1);
  assert.equal(buy.price + buy.feeKrw + buy.slippageKrw, 100200);
  assert.equal(sell.price - sell.feeKrw - sell.slippageKrw, 100197);
  assert.equal(r.strategies.guarded.base.endingKrw, 9999997);
});

test('상장 종료 순회수액이 0이어도 보유분 손실을 남기고, 조용히 사라진 종목은 거부한다', () => {
  const bars = fixture(65);
  assert.throws(() => run(bars), /끊겼습니다/);
  bars.push({date: sessions[65], settlementKrw: 0});
  const a = run(bars), r = a.strategies.guarded;
  assert.equal(r.base.endingKrw, 10000000 - 900000 - 1800);
  assert.equal(r.exitReserveKrw, 0);
  assert.equal(r.settlements, 1);
  assert.equal(r.openNames, 0);
  assert.equal(a.audit.attribution.guarded.overall.bySymbol[0].grossKrw, -900000);
  assert.equal(a.audit.attribution.guarded.worstDay.bySymbol[0].reserveDeltaKrw, -3600);
  assert.equal(fills(a).at(-1).side, 'settlement');
  bars.at(-1).settlementKrw = 40000;
  assert.equal(run(bars).strategies.guarded.base.endingKrw, r.base.endingKrw + 360000);
  bars.push(fixture()[66]);
  assert.throws(() => run(bars), /상장 종료 후/);
});

test('상장 종료와 일반 거래 정보가 섞인 행은 순회수액이 있어도 그대로 사용하지 않는다', () => {
  const rows = fixture(66), last = {date: sessions[66], settlementKrw: 34000};
  for (const mixed of [{open: 10000}, {close: 34000}, {volume: 1}, {openVolume: 7}, {eligible: true}])
    assert.throws(() => run([...rows, {...last, ...mixed}]), /상장 종료일/);
  const r = run([...rows, {...last, volume: 0, openVolume: 0, eligible: false}]);
  assert.equal(fills(r).at(-1).side, 'settlement');
  assert.equal(r.strategies.guarded.delayedSells, 0);
  assert.equal(r.strategies.guarded.sells, 0);
  assert.deepEqual(r.audit.shortfalls.find(s => s.rule === 'guarded').reasons, ['settlement']);
});

test('준비 기간 첫날의 누락을 신규 상장으로 오인하거나 도중에 사라진 종목을 버리지 않는다', () => {
  const full = fixture(76), later = {...options, start: sessions[70], before: sessions[76]};
  const paired = other => studyEdge({[symbol]: full, '900002': other}, later);
  const ended = [...full.slice(0, 8), {date: sessions[8], settlementKrw: 0}];
  assert.throws(() => paired(full.filter((_, i) => i !== 9)), /누락/);
  assert.throws(() => paired(full.slice(0, 9)), /끊겼습니다/);
  assert.throws(() => paired([...ended, ...full.slice(9)]), /상장 종료 후/);
  assert.throws(() => run(ended, later), /검증할 일봉이 없습니다/);
  assert.deepEqual(paired(ended), run(full, later));
  assert.equal(paired(full.slice(10)).symbols, 2);
});

test('가격 단절 경고는 직전 종가에서 양방향으로 정확히 35%를 넘은 경우에만 표시한다', () => {
  for (const [open, expected] of [[135000, 0], [65000, 0], [135001, 1], [64999, 1]]) {
    const bars = fixture();
    bars[61].open = open;
    assert.equal(run(bars).quality.largeMoves, expected);
  }
});

test('달력과 표본에 똑같이 긴 공백이 있으면 가격을 채우지 않고 날짜 확인을 남긴다', () => {
  const bars = fixture(85).filter((_, i) => i < 64 || i >= 77);
  const observed = bars.map(b => b.date);
  const r = run(bars, {sessions: observed, before: sessions[85]});
  assert.equal(r.quality.longGaps, 1);
  assert.equal(r.quality.calendarSupplied, true);
  assert.match(r.assessment.guarded.gaps.join(), /14일.*공백/);
  assert.deepEqual(r.audit.days.map(d => d.date), observed.slice(61));
});

test('예전 일봉 형식도 진단하되 달력·업종·시가 물량의 한계를 분리한다', () => {
  const bars = fixture().map(({date, open, close, volume}) => ({date, open, close, volume}));
  const r = run(bars, {sessions: undefined, audit: false});
  assert.equal(r.strategies.guarded.entries, 1);
  assert.equal('audit' in r, false);
  assert.equal(r.quality.unknownOpenVolume, r.sessions);
  assert.equal(r.quality.unknownSector, r.sessions);
  assert.equal(r.quality.unknownEligibility, r.sessions);
  assert.equal(r.quality.calendarSupplied, false);
  assert.match(r.assessment.guarded.gaps.join(), /시가 체결량/);
  assert.equal(r.assessment.guarded.status, 'insufficient');
});

test('자료 누락·잘못된 날짜·거래량·가격·시작일 오류가 평가를 중단한다', () => {
  const bars = fixture();
  for (const patch of [
    {date: '2020-02-30'}, {date: sessions[61]}, {date: null}, {open: undefined}, {open: -1},
    {volume: 0}, {openVolume: 200000}, {openVolume: -1}, {open: null, openVolume: 100},
    {close: 0}, {close: 1.5}, {close: Infinity}, {eligible: 'false'}, {sector: ''}, {settlementKrw: -1}
  ]) {
    const bad = structuredClone(bars);
    Object.assign(bad[62], patch);
    assert.throws(() => run(bad));
  }
  assert.throws(() => run(bars.filter((_, i) => i !== 61)), /누락/);
  assert.throws(() => run(bars, {start: sessions[60]}), /61거래일/);
  assert.throws(() => run(bars, {before: sessions[61]}), /종료일/);
  assert.throws(() => run(bars, {before: '2020-06-31'}), /종료일/);
  for (const option of ['synthetic', 'audit', 'monthly', 'sensitivity'])
    assert.throws(() => run(bars, {[option]: 'false'}), /true.*false/);
  assert.throws(() => studyEdge(null, options), /종목코드별/);
  assert.throws(() => run({}), /일자별/);
  assert.throws(() => studyEdge({bad: bars}, options), /6자리/);
  assert.throws(() => run(bars, {sessions: [...sessions.slice(0, 62), ...sessions.slice(63)]}), /달력/);
});

test('가격 한 건이 정수여도 합계나 보유 수량과의 곱이 정확한 정수 범위를 넘으면 중단한다', () => {
  const bars = fixture(300);
  const ended = [...bars.slice(0, 62), {date: sessions[62], settlementKrw: Number.MAX_SAFE_INTEGER}];
  assert.throws(() => run(ended), /원화 계산 범위/);
  const large = bars.map(b => ({...b, open: null, openVolume: 0, close: Number.MAX_SAFE_INTEGER}));
  assert.throws(() => run(large, {start: sessions[200], before: sessions[300], monthly: true}), /200일 가격 계산/);
});

test('월말 200일선은 검증 중 첫 월말부터 다음달 시가에만 매매하고 가격 일치 시 유지한다', () => {
  const bars = fixture(400).map(b => ({...b, close: 100000}));
  const set = (day, p) => { bars.find(b => b.date === day).close = p; };
  set('2020-12-31', 103000); // 검증 전 월말은 사용하지 않는다.
  set('2021-01-29', 101000);
  set('2021-02-15', 96000); // 다음 월말까지 200일 합을 원상 복구한다.
  set('2021-03-31', 90000);
  const args = {start: '2021-01-01', before: '2021-05-01'};
  const a = run(bars, args), b = run(bars, {...args, monthly: true});
  assert.equal(a.strategies.monthly, undefined);
  for (const key of Object.keys(a.strategies)) assert.deepEqual(a.strategies[key], b.strategies[key]);
  assert.deepEqual(fills(b, 'monthly').map(f => [f.side, f.signalDay, f.date]), [
    ['buy', '2021-01-29', '2021-02-01'], ['sell', '2021-03-31', '2021-04-01']
  ]);
  assert.equal(b.exploratory.monthEnds, 3);
  assert.equal(b.exploratory.firstSignal, '2021-01-29');
  assert.equal(b.exploratory.notReady, 0);
  assert.equal(b.assessment.monthly.status, 'exploratory');
  assert.equal(b.comparisons.length, 12);
  assert.equal(a.comparisons.length, 7);
  const short = run(bars, {...args, before: '2021-04-01', monthly: true});
  assert.deepEqual(fills(short, 'monthly'), fills(b, 'monthly').slice(0, 1));
  assert.equal(short.strategies.monthly.openNames, 1);
});

test('월말 매도량이 다음 월말까지 남아도 원래 청산 신호를 유지하며 재개 당일 재매수하지 않는다', () => {
  const bars = fixture(400).map(b => ({...b, close: 100000}));
  bars.find(b => b.date === '2021-01-29').close = 103000;
  bars.find(b => b.date === '2021-02-26').close = 93000;
  const blocked = bars.filter(b => b.date.startsWith('2021-03'));
  // 시가 경매에서는 살 수 없지만 장중 거래와 종가는 있어 3월말의 200일선은 다시 상승한다.
  for (const b of blocked) Object.assign(b, {open: null, openVolume: 0, close: 104000});
  for (const b of bars.filter(b => b.date >= '2021-04-01')) b.close = 104000;
  const args = {start: '2021-01-01', before: '2021-05-10', monthly: true};
  const full = run(bars, args), stopped = run(bars, {...args, before: '2021-04-01'});
  assert.equal(stopped.strategies.monthly.pendingExits, 1);
  assert.equal(stopped.strategies.monthly.delayedSells, blocked.length);
  assert.deepEqual(stopped.audit.days, full.audit.days.slice(0, stopped.sessions));
  assert.deepEqual(fills(full, 'monthly').map(f => [f.side, f.signalDay, f.date]), [
    ['buy', '2021-01-29', '2021-02-01'],
    ['sell', '2021-02-26', '2021-04-01'],
    ['buy', '2021-04-30', '2021-05-03']
  ]);
  const restarted = run(bars, {...args, start: '2021-04-01'});
  assert.deepEqual(fills(restarted, 'monthly').map(f => f.date), ['2021-05-03']);
});

test('200일 준비 기간에 신호를 만들지 않는다', () => {
  const bars = fixture(155);
  const a = run(bars, {monthly: true, before: sessions[155]});
  assert.ok(a.exploratory.notReady > 0);
  assert.equal(a.exploratory.firstSignal, null);
  assert.deepEqual(fills(a, 'monthly'), []);
  assert.match(a.assessment.monthly.gaps.join(), /200일선/);
});

test('월말 규칙을 월별 그룹·정수 이동합·독립 현금 장부로 다시 계산한다', () => {
  const closeAt = i => 100000 + Math.round(Math.sin(i / 29) * 15000);
  const bars = fixture(860).map((bar, i) => ({...bar, close: closeAt(i),
    open: closeAt(i - 1) + (i % 11 - 5) * 140}));
  Object.assign(bars[218], {open: 0, openVolume: 0, volume: 0}); // 첫 매수 불발
  Object.assign(bars[283], {openVolume: 200}); // 2주 매도 후 잔량
  Object.assign(bars[284], {open: 0, openVolume: 0, volume: 0});
  bars[368].eligible = false;
  const first = 90;
  const result = run(bars, {start: sessions[first], before: sessions[860], monthly: true});
  const months = Map.groupBy(bars.slice(first), b => {
    const d = new Date(b.date);
    return d.getUTCFullYear() * 12 + d.getUTCMonth();
  });
  const openings = new Set([...months.values()].slice(1).map(group => group[0].date));
  const limit = price => {
    let n = Math.floor(1_000_000 / price);
    while (n * price + 4 * Math.ceil(n * price / 1000) > 1_000_000) n--;
    return n;
  };
  let total = 0n, cash = 10_000_000, held = 0, expense = 0, exitDay = null;
  const expected = [];
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1], bar = bars[i];
    total += BigInt(prev.close);
    if (i > 200) total -= BigInt(bars[i - 201].close);
    if (i < first) continue;
    const signal = i >= 200 && openings.has(bar.date) ? BigInt(prev.close) * 200n - total : 0n;
    if (held && signal < 0n) exitDay ??= prev.date;
    const buying = !held && signal > 0n && prev.eligible && prev.volume > 0;
    if ((buying || exitDay) && bar.open) {
      const shares = Math.min(Math.floor(bar.openVolume / 100), buying ? limit(prev.close) : held,
        buying ? limit(bar.open) : held);
      const amount = shares * bar.open;
      const feeKrw = Math.ceil(amount * (buying ? 1 : 3) / 1000), slippageKrw = Math.ceil(amount / 1000);
      expected.push({rule: 'monthly', symbol, date: bar.date, signalDay: exitDay ?? prev.date,
        side: buying ? 'buy' : 'sell', price: bar.open, shares, feeKrw, slippageKrw});
      held += buying ? shares : -shares;
      cash += buying ? -amount : amount;
      expense += feeKrw + slippageKrw;
      if (!held) exitDay = null;
    }
    const stock = held * bar.close;
    const costs = expense + Math.ceil(3 * stock / 1000) + Math.ceil(stock / 1000);
    const ledger = result.audit.days[i - first];
    assert.equal(ledger.equities.monthly, cash + stock - costs);
    assert.equal(ledger.stressEquities.monthly, cash + stock - 2 * costs);
  }
  assert.deepEqual(fills(result, 'monthly'), expected);
  assert.deepEqual(expected.slice(0, 3).map(f => f.date), [sessions[239], sessions[283], sessions[285]]);
  assert.equal(result.exploratory.notReady, 5);
  assert.equal(result.exploratory.monthEnds, months.size - 1);
  assert.equal(result.strategies.monthly.delayedSells, 2);
});

test('사후 민감도 표는 변동성 충격 검사를 같게 유지하고 추세 문턱만 바꾼다', () => {
  const bars = fixture().map((b, i) => ({...b, close: i < 60 ? 100000 : 100600}));
  const original = run(bars), changed = run(bars, {sensitivity: true});
  assert.equal(original.sensitivity, undefined);
  assert.deepEqual(original.strategies, changed.strategies);
  assert.equal(changed.sensitivity.prior.entries, 1);
  assert.equal(changed.sensitivity.status, 'exploratory');
  assert.equal(changed.sensitivity.comparison.benchmark, 'prior');
  assert.equal(changed.strategies.guarded.entries, 0);
  assert.equal(changed.assumptions.trials, 8);
  const shock = fixture();
  [87000, 96000, 107000, 92000, 110000].forEach((v, i) => { shock[56 + i].close = v; });
  const r = run(shock, {sensitivity: true, monthly: true, before: sessions[63]});
  assert.equal(r.strategies.trend.entries, 1);
  assert.equal(r.strategies.guarded.entries, 0);
  assert.equal(r.sensitivity.prior.entries, 0);
  assert.equal(r.assumptions.trials, 13);
});

test('종가가 있어도 마지막 거래 정지와 벤치마크 청산 지연은 근거 부족으로 표시한다', () => {
  const bars = fixture();
  Object.assign(bars[66], {open: null, openVolume: 0, volume: 0});
  const r = run(bars, {before: sessions[67]});
  assert.equal(r.strategies.guarded.staleFinalNames, 1);
  assert.equal(r.strategies.guarded.pendingExits, 1);
  assert.match(r.assessment.guarded.gaps.join(), /거래량이 없는/);
  assert.match(r.assessment.guarded.gaps.join(), /passive 마지막 날/);
});

test('같은 수량과 가격으로 매수·매도하면 가상계좌 비용과 일봉 검증 원장이 일치한다', () => {
  const bars = fixture();
  bars[61].close = 101300;
  const r = run(bars);
  let paper = newPaper();
  for (const f of fills(r)) {
    paper = paperStep(paper, {at: f.date + 'T09:00:00+09:00', day: f.date, decisions: [
      {symbol, name: '가상', sector: '가', action: f.side, price: f.price}
    ]});
    const last = paper.fills.at(-1);
    for (const key of ['symbol', 'side', 'price', 'shares', 'feeKrw', 'slippageKrw']) assert.equal(f[key], last[key]);
    const close = bars.find(b => b.date === f.date).close;
    const view = paperView(paper, {[symbol]: close});
    assert.equal(view.liquidation.equityKrw, r.audit.days.find(d => d.date === f.date).equities.guarded);
    assert.equal(view.equityKrw - view.liquidation.equityKrw, view.liquidation.exitCostKrw);
    assert.equal(view.liquidation.exitCostKrw > 0, f.side === 'buy');
  }
  assert.equal(paper.cash, r.strategies.guarded.base.endingKrw);
});

test('실제 비용 주의로 통과한 1주 가상 표본은 사후 점검과 기존 문턱 검증에서 같은 금액으로 평가한다', () => {
  const bars = fixture().map((b, i) => ({...b, open: i === 66 ? 620000 : 600000,
    close: i < 60 ? 600000 : 603600}));
  const signal = edgeSignal(bars.slice(0, 61));
  const decision = decisionCircuit({...signal, newsCount: 0}, {action: 'buy', reason: '가상 검증'});
  assert.equal(decision.action, 'buy');
  assert.equal(decision.checks.find(c => c.key === 'cost').state, 'warn');
  const rows = [{symbol, reference: false, ...decision}];
  const pending = updateForward([], {today: sessions[60], rows});
  const scored = updateForward(pending, {today: sessions[67], series: new Map([[symbol, bars]]), sessions});
  const {groups} = forwardSummary(scored, sessions[67]);
  assert.equal(groups.all.samples, 1);
  assert.equal(groups.costWatch.samples, 1);
  assert.equal(groups.passed.samples, 1);
  const r = run(bars, {sensitivity: true});
  assert.deepEqual(fills(r, 'prior').map(f => [f.side, f.shares, f.date]),
    [['buy', 1, sessions[61]], ['sell', 1, sessions[66]]]);
  assert.equal(r.strategies.guarded.entries, 0);
  const netKrw = r.sensitivity.prior.base.endingKrw - r.assumptions.capitalKrw;
  assert.equal(netKrw, 16320);
  assert.equal(groups.costWatch.meanBps, Math.round(netKrw / 601200 * 10000));
});

test('가상 체결을 별도 현금 원장에 다시 적어 매일의 양쪽 평가액과 하방 지표를 검산한다', () => {
  const series = {};
  for (let j = 0; j < 10; j++) {
    const bars = fixture(380).map((b, i) => {
      const open = Math.round(20000 + 700 * j + 2500 * Math.sin((i + 5 * j) / 15));
      const close = open + Math.round(Math.cos((i * 3 + j) / 8) * 500);
      const openVolume = (i + j) % 41 === 0 ? 0 : (i + j) % 11 === 0 ? 1000 : 20000;
      return {...b, open: openVolume ? open : 0, openVolume, close,
        eligible: (i + j) % 37 !== 0, sector: String(j % 4)};
    });
    if (j === 8) bars.splice(0, 105);
    if (j === 9) bars.splice(299, 81, {date: sessions[299], settlementKrw: 15000});
    series[String(900001 + j)] = bars;
  }
  const r = studyEdge(series, {...options, before: sessions[380], monthly: true, sensitivity: true});
  const results = {...r.strategies, prior: r.sensitivity.prior};
  const byDay = Object.groupBy(r.audit.fills, f => f.date);
  const market = Object.fromEntries(Object.entries(series).map(([s, bars]) => [s, Object.groupBy(bars, b => b.date)]));
  for (const [rule, stats] of Object.entries(results)) {
    const held = new Map(), returns = [];
    let cash = 10000000, paid = 0, peak = cash, last = cash, maxDrawdown = 0, exposure = 0, investedDays = 0;
    for (const {date, equities, stressEquities} of r.audit.days) {
      const day = (byDay[date] ?? []).filter(f => f.rule === rule);
      assert.equal(new Set(day.map(f => f.symbol)).size, day.length);
      for (const f of day) {
        const bar = market[f.symbol][date][0], amount = f.shares * f.price;
        if (f.side === 'settlement') {
          assert.equal(held.get(f.symbol), f.shares);
          assert.equal(f.price, bar.settlementKrw);
        } else {
          assert.ok(f.signalDay < date);
          assert.equal(f.price, bar.open);
          assert.ok(f.shares <= Math.floor(bar.openVolume / 100));
          assert.equal(f.feeKrw, Math.ceil((f.side === 'buy' ? 1 : 3) * amount / 1000));
          assert.equal(f.slippageKrw, Math.ceil(amount / 1000));
          paid += f.feeKrw + f.slippageKrw;
        }
        if (f.side === 'buy') {
          assert.equal(held.has(f.symbol), false);
          held.set(f.symbol, f.shares);
          cash -= amount;
        } else {
          const remaining = held.get(f.symbol) - f.shares;
          assert.ok(remaining >= 0);
          if (remaining) held.set(f.symbol, remaining);
          else held.delete(f.symbol);
          cash += amount;
        }
        assert.ok(cash - 2 * paid >= 2000000);
      }
      let stock = 0, reserve = 0;
      for (const [s, qty] of held) {
        const value = qty * market[s][date][0].close;
        stock += value;
        reserve += Math.ceil(3 * value / 1000) + Math.ceil(value / 1000);
      }
      const net = cash + stock - paid - reserve;
      assert.equal(equities[rule], net);
      assert.equal(stressEquities[rule], net - paid - reserve);
      exposure += stock / (cash + stock - paid);
      if (stock) investedDays++;
      peak = Math.max(peak, net);
      maxDrawdown = Math.max(maxDrawdown, 1 - net / peak);
      returns.push(net / last - 1);
      last = net;
    }
    const tail = returns.sort((a, b) => a - b).slice(0, Math.ceil(r.sessions * .05));
    const bp = n => Math.round(n * 1e8) / 1e4;
    assert.equal(stats.base.endingKrw, last);
    assert.equal(stats.base.maxDrawdownBps, bp(maxDrawdown));
    assert.equal(stats.base.tail5Bps, bp(tail.reduce((s, v) => s + v, 0) / tail.length));
    assert.equal(stats.meanExposureBps, bp(exposure / r.sessions));
    assert.equal(stats.investedDays, investedDays);
    const {overall, worstDay, drawdown} = r.audit.attribution[rule];
    for (const period of [overall, worstDay, drawdown].filter(Boolean)) {
      assert.deepEqual(period.bySymbol.map(row => row.symbol), Object.keys(series));
      let total = 0;
      for (const row of period.bySymbol) {
        total += row.netKrw;
        assert.equal(row.netKrw, row.grossKrw - row.feesKrw - row.slippageKrw - row.reserveDeltaKrw);
      }
      assert.equal(total, period.endKrw - period.startKrw);
    }
    assert.equal(overall.endKrw, last);
    const sum = key => overall.bySymbol.reduce((s, item) => s + item[key], 0);
    assert.equal(sum('feesKrw'), stats.feesKrw);
    assert.equal(sum('slippageKrw'), stats.slippageKrw);
    assert.equal(sum('reserveDeltaKrw'), stats.exitReserveKrw);
    assert.equal(bp(sum('grossKrw') / 10000000), stats.grossBps);
    assert.equal(bp(worstDay.endKrw / worstDay.startKrw - 1), stats.base.worstDayBps);
    assert.equal(drawdown ? bp(1 - drawdown.endKrw / drawdown.startKrw) : 0, stats.base.maxDrawdownBps);
  }
  for (const item of [...r.comparisons, r.sensitivity.comparison]) {
    assert.ok(Math.abs(item.netGapBps - item.grossGapBps - item.savedCostBps) < 1e-8);
    assert.equal(item.savedCostKrw, results[item.benchmark].costKrw - results[item.candidate].costKrw);
    if (item.pValue !== null) assert.equal(item.adjustedP, Math.min(1, item.pValue * 13));
  }
});

test('네 구간을 빠짐없이 분리하며 불확실성·다중 보정·누적 차이를 재현한다', () => {
  const bars = fixture(401).map((b, i) => {
    const price = Math.round(100000 + 2100 * Math.sin(i / 5) + i * 8);
    return {...b, open: price, close: price};
  });
  const args = {before: sessions[401], monthly: true};
  const a = run(bars, args), b = run(bars, args);
  assert.deepEqual(a, b);
  assert.equal(a.assumptions.trials, 12);
  const t = a.comparisons.find(t => t.candidate === 'guarded' && t.benchmark === 'trend');
  assert.ok(t.meanInterval95Bps[0] < t.dailyMeanGapBps);
  assert.ok(t.meanInterval95Bps[1] > t.dailyMeanGapBps);
  assert.equal(t.adjustedP, Math.min(1, t.pValue * 12));
  const covered = t.windows.flatMap(w => sessions.filter(d => d >= w.from && d <= w.to));
  assert.deepEqual(covered, a.audit.days.map(d => d.date));
  const delta = a.strategies.guarded.base.endingKrw - a.strategies.trend.base.endingKrw;
  assert.equal(t.netGapBps, delta / 1000);
  assert.ok(a.strategies.guarded.base.tail5Bps < 0);
});

test('블록 길이로 나누어떨어지지 않는 표본도 일별 차이를 직접 복원 추출한 구간과 일치한다', () => {
  const bars = fixture(114).map((b, i) => ({...b, open: b.open + 90 * i,
    close: b.close + Math.round(1500 * Math.sin(i / 4))}));
  const r = run(bars, {before: sessions[114]});
  const t = r.comparisons.find(v => v.candidate === 'guarded' && v.benchmark === 'passive');
  const values = r.audit.days.map(d => d.equities);
  const gaps = values.map((v, i) => {
    const prev = values[i - 1] ?? {guarded: 10000000, passive: 10000000};
    return v.guarded / prev.guarded - v.passive / prev.passive;
  });
  const means = [];
  let state = r.assumptions.seed;
  for (let k = 0; k < 4000; k++) {
    const draw = [];
    while (draw.length < gaps.length) {
      state = (1664525 * state + 1013904223) % 4294967296;
      const start = Math.floor(gaps.length * state / 4294967296);
      for (let j = 0; j < 10 && draw.length < gaps.length; j++) draw.push(gaps[(start + j) % gaps.length]);
    }
    means.push(Math.round(draw.reduce((s, v) => s + v, 0) / draw.length * 1e8) / 1e4);
  }
  means.sort((a, b) => a - b);
  assert.deepEqual(t.meanInterval95Bps, [means[100], means[3899]]);
});

test('진입 횟수가 충분해도 짧은 관측 기간만으로는 실험의 우위를 판정하지 않는다', () => {
  const bars = fixture(313).map((b, i) => ({...b, open: 100000 + i * 700, close: 100000 + i * 700}));
  for (const length of [114, 115, 120, 251, 252]) {
    const r = run(bars, {before: sessions[61 + length], audit: false});
    const a = r.assessment.guarded;
    assert.equal(r.sessions, length);
    assert.equal(r.strategies.guarded.entryDays, Math.ceil(length / 6));
    assert.equal(a.gaps.some(s => s.includes('252거래일 미만')), length < 252);
    assert.equal(a.gaps.some(s => s.includes('20거래일 미만')), length < 115);
    if (length < 252) assert.equal(a.status, 'insufficient');
    if (length === 120) {
      assert.match(a.gaps.join(), /검증 기간 120일/);
      assert.match(r.assessment.patient.gaps.join(), /진입일 1일/);
    }
  }
});

test('의도적으로 유리하게 만든 계산 예제도 추가 모의관찰까지만 표시한다', () => {
  // 회로 강제 실험의 진입·청산일에만 유리한 시가를 넣어 판정 경계를 확인한다.
  const bars = fixture(841).map((b, i) => {
    const t = i < 60 ? null : (i - 60) % 26;
    const open = t === 1 || t === 8 ? 106000 : t === 3 || t === 6 ? 94000 : 100000;
    return {...b, open, close: t === 0 ? 100100 : t === 2 ? 101000 : 100000};
  });
  const args = {before: sessions[841], audit: false};
  const r = run(bars, args);
  assert.equal(r.strategies.guarded.entryDays, 30);
  assert.equal(r.assessment.guarded.status, 'paper-only');
  assert.equal(run(bars, {...args, synthetic: true}).assessment.guarded.status, 'synthetic');
  assert.equal(run(bars, {...args, sessions: undefined}).assessment.guarded.status, 'insufficient');
  // 달력과 일봉이 같은 날 끊겨도 요청한 기간 끝까지 자료가 있는지 별도로 확인한다.
  const until = n => new Date(Date.parse(bars.at(-1).date) + n * 86400000).toISOString().slice(0, 10);
  const truncated = n => run(bars, {...args, sessions: sessions.slice(0, bars.length), before: until(n)});
  assert.equal(truncated(14).assessment.guarded.status, 'paper-only');
  const stale = truncated(15);
  assert.equal(stale.quality.longGaps, 0);
  assert.equal(stale.quality.endGapDays, 15);
  assert.deepEqual(stale.strategies, r.strategies);
  assert.equal(stale.assessment.guarded.status, 'insufficient');
  assert.match(stale.assessment.guarded.gaps.join(), /마지막 관측일.*14일/);
  const daily = bars.map((b, i) => ({...b, date: new Date(Date.UTC(2020, 0, i + 1)).toISOString().slice(0, 10)}));
  const weekends = run(daily, {start: daily[61].date, before: '2022-04-21', sessions: daily.map(b => b.date)});
  assert.equal(weekends.quality.weekendDates, 240);
  assert.equal(weekends.assessment.guarded.status, 'insufficient');
  assert.match(weekends.assessment.guarded.gaps.join(), /주말/);
  assert.deepEqual(weekends.strategies, r.strategies);
  const flat = run(bars.map(b => ({...b, open: 100000})), args);
  assert.equal(flat.assessment.guarded.status, 'not-supported');
  assert.match(flat.assessment.guarded.failed.join(), /우위 미확인/);
});

const cli = fileURLToPath(new URL('../tools/desk-edge-study.mjs', import.meta.url));
const command = (...args) => spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8',
  windowsHide: true, timeout: 15000, maxBuffer: 8000000});
test('로컬 파일 입력은 UTF-8 BOM·기존 일봉·달력 포함 형식을 구분하고 원장 없이 종목을 표시하지 않는다', async () => {
  const series = {[symbol]: fixture()};
  const args = ['검증.json', options.start, options.before];
  const input = value => async (path, encoding) => {
    assert.equal(path, args[0]);
    assert.equal(encoding, 'utf8');
    return '\uFEFF' + JSON.stringify(value);
  };
  const bare = JSON.parse(await edgeStudyOutput([...args, '--json'], input(series)));
  assert.equal(bare.inputKind, 'local');
  assert.equal(bare.quality.calendarSupplied, false);
  assert.equal(bare.audit, undefined);
  const wrapped = {series, synthetic: true, sessions};
  const audit = JSON.parse(await edgeStudyOutput([...args, '--audit'], input(wrapped)));
  assert.equal(audit.inputKind, 'synthetic');
  assert.equal(audit.quality.calendarSupplied, true);
  assert.deepEqual(audit.audit, run(series[symbol]).audit);
  const concise = await edgeStudyOutput([...args, '--monthly', '--sensitivity'], input(series));
  assert.match(concise, /로컬 일봉.*1종목/);
  assert.match(concise, /첫날 편입 1종목 · 비용 전 매수액 900,000원 · 원금의 9\.00%/);
  assert.match(concise, /월말 200일선/);
  assert.match(concise, /보정 p값 미산출/);
  assert.doesNotMatch(concise, /900001|검증\.json/);
  await assert.rejects(edgeStudyOutput(args, input({...wrapped, synthetic: 'false'})), /true.*false/);
});

test('같은 횟수로 더 비싸게 거래한 실험은 작은 비용 증가와 음수 차이를 숨기지 않는다', async () => {
  const bars = fixture(313).map(b => ({...b, close: 100000}));
  // 충격 제외는 먼저, 60bp 실험은 다음 날 더 높은 시가에 9주씩 사고 같은 가격에 판다.
  bars[60].close = 100100;
  bars[61].close = 101000;
  bars[62].open = bars[67].open = 105000;
  const input = async () => JSON.stringify({series: {[symbol]: bars}, sessions, synthetic: true});
  const args = ['비용.json', sessions[61], sessions[313], '--sensitivity'];
  const r = JSON.parse(await edgeStudyOutput([...args, '--json'], input));
  assert.equal(r.sensitivity.prior.entries, 1);
  assert.equal(r.strategies.guarded.entries, 1);
  assert.equal(r.sensitivity.comparison.savedCostKrw, -270);
  const output = await edgeStudyOutput(args, input);
  assert.match(output, /순수익률\s+비용 전\s+비용 2배/);
  assert.match(output, /충격 제외\s+-0\.05%\s+0\.00%\s+-0\.11%/);
  assert.match(output, /60bp 강제\s+-0\.06%\s+0\.00%\s+-0\.11%/);
  assert.match(output, /충격 제외 대비 누적 차이 -0\.00270%p .*비용 증가 0\.00270%p/);
  assert.match(output, /차이 평균 -0\.0002bp/);
});

test('도움말·잘못된 옵션·원격 경로는 파일에 접근하지 않고 오류 원문을 숨긴다', async () => {
  const calls = [];
  const reader = async file => { calls.push(file); throw Error('경로와 비공개 원문'); };
  assert.match(await edgeStudyOutput(['--help'], reader), /--audit/);
  await assert.rejects(edgeStudyOutput(['--unknown'], reader), /--demo/);
  for (const path of ['잘못된.txt', 'https://invalid.example/test.json', '//invalid/share/test.json',
    String.raw`\\invalid\share\test.json`])
    await assert.rejects(edgeStudyOutput([path, options.start, options.before], reader), /로컬 일봉 JSON 파일만/);
  assert.deepEqual(calls, []);
  const local = ['비공개.json', options.start, options.before];
  for (const fn of [reader, async () => '{비공개 원문']) {
    await assert.rejects(edgeStudyOutput(local, fn), error => {
      assert.match(error.message, /읽을 수 없습니다/);
      assert.doesNotMatch(error.message, /비공개/);
      return true;
    });
  }
  assert.deepEqual(calls, [local[0]]);
});

test('로컬 CLI에서 합성 예제와 실제 표본을 구분하고 파일 경로를 오류에 넣지 않는다', () => {
  const demo = command('--demo', '--monthly', '--json');
  assert.equal(demo.status, 0, demo.stderr);
  const r = JSON.parse(demo.stdout);
  assert.equal(r.inputKind, 'synthetic');
  assert.equal(r.symbols, 12);
  assert.equal(r.sessions, 750);
  assert.equal(r.quality.endGapDays, 1);
  assert.ok(Object.values(r.assessment).every(v => v.status === 'synthetic'));
  assert.match(r.exploratory.note, /사후 탐색/);
  assert.equal(r.assumptions.roundTripBps, 60);
  const summary = command('--demo', '--sensitivity');
  assert.equal(summary.status, 0, summary.stderr);
  assert.match(summary.stdout, /충격만 제외한 누적 차이.*별도 검정 없음/);
  assert.match(summary.stdout, /충격 제외 대비 누적 차이.*두 규칙 모두 누적 손실/);
  assert.match(summary.stdout, /차이 평균 .*bp\/일.*95%.*보정 p값 0\.2299/);
  assert.doesNotMatch(summary.stdout, /비용 절감 -|900001/);
  const missing = command('test-no-such-price-file.json', '2020-01-01', '2021-01-01');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /읽을 수 없습니다/);
  assert.doesNotMatch(missing.stderr, /test-no-such-price-file/);
});
