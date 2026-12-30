// docs/desk-edge-results.md의 고정 표본 검산. 표본을 읽기만 하며 계좌·웹·주문 경로가 없다.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {studyEdge} from '../desk-app/lib/edge-study.js';

const digest = '47b0ef06318921ce1caa6ba273ada9b2e84bdc2044dfeca9cb6529170c3057ee';
const throughJune = 'f9ab0106eae466940f9c4fbf15b3fb11e17515f5ecc39c26914fffc2bb5d436c';
const names = ['005930','005380','015760','028260','090430','012330','000660','032830'];
const capital = 10000000, window = 252;

// 원 단위 올림을 부동소수점 계산과 별도로 확인한다. 고정한 연구 비용은 매수 10bp·매도 30bp와 각 10bp다.
const ceiling = (amount, rate) => Number((BigInt(amount) * BigInt(rate) + 999n) / 1000n);
const cost = (side, amount) => ceiling(amount, side === 'buy' ? 1 : 3) + ceiling(amount, 1);
const percentage = ratio => Number((ratio * 100).toFixed(4)) + 0; // 반올림된 음의 0도 0으로 표시

export function riskPath(values) {
  const path = [capital, ...values];
  let peak = capital, drawdown = 0, worst = null, longest = 0, under = 0;
  for (let i = 1; i < path.length; i++) {
    assert.ok(Number.isSafeInteger(path[i]) && path[i] > 0, '평가액 오류');
    peak = Math.max(peak, path[i]);
    drawdown = Math.max(drawdown, 1 - path[i] / peak);
    under = path[i] < peak ? under + 1 : 0;
    longest = Math.max(longest, under);
    if (i >= window) {
      const ret = path[i] / path[i - window] - 1;
      if (worst === null || ret < worst) worst = ret;
    }
  }
  return {netPct: percentage(path.at(-1) / capital - 1), drawdownPct: percentage(drawdown),
    worst252Pct: worst === null ? null : percentage(worst), underwaterSessions: longest};
}

// 최초 배분 40%와 원래의 80%를 동일한 산식으로 검산한다. 원금의 남은 부분에는 이자를 붙이지 않는다.
export function initialHold(series, start, length, cap) {
  const positions = [];
  let cash = capital, paid = 0;
  for (const bars of Object.values(series)) {
    const open = bars[start].open, previous = bars[start - 1].close;
    if (!open || !bars[start - 1].volume) continue;
    const limit = Math.max(open, previous);
    let n = Math.floor(cap / limit);
    while (n > 0 && n * limit + 2 * cost('buy', n * limit) > cap) n--;
    if (!n) continue;
    cash -= n * open;
    paid += cost('buy', n * open);
    positions.push({bars, n});
  }
  assert.ok(cash >= paid * 2);
  let exposure = 0, total = 0;
  const base = [], stress = [];
  for (let i = start; i < start + length; i++) {
    let stock = 0;
    total = paid;
    for (const {bars, n} of positions) {
      const value = bars[i].close * n;
      stock += value;
      total += cost('sell', value);
    }
    exposure += stock / (cash + stock - paid);
    base.push(cash + stock - total);
    stress.push(cash + stock - 2 * total);
  }
  return {base, stress, entries: positions.length, costKrw: total, exposurePct: percentage(exposure / length)};
}

export function auditRule(rule, report, sessionIndex, series) {
  const fills = report.audit.fills.filter(f => f.rule === rule);
  const strategy = rule === 'prior' ? report.sensitivity.prior : report.strategies[rule];
  const portfolio = new Map(), base = [], stress = [];
  const contribution = new Map();
  let cash = capital, paid = 0, cursor = 0;
  for (const day of report.audit.days) {
    const i = sessionIndex.get(day.date), traded = new Set();
    while (fills[cursor]?.date === day.date) {
      const f = fills[cursor++], s = f.symbol;
      assert.ok(f.price > 0 && f.price === series[s][i].open, '시가 불일치');
      assert.ok(f.signalDay < f.date && sessionIndex.has(f.signalDay), '체결 전 판단일 누락');
      assert.ok(Number.isSafeInteger(f.shares) && f.shares > 0);
      assert.ok(!traded.has(s), '당일 재거래');
      traded.add(s);
      const amount = f.shares * f.price, fees = cost(f.side, amount);
      assert.equal(f.feeKrw, ceiling(amount, f.side === 'buy' ? 1 : 3));
      assert.equal(f.slippageKrw, ceiling(amount, 1));
      paid += fees;
      contribution.set(s, (contribution.get(s) ?? 0) + (f.side === 'buy' ? -amount : amount) - fees);
      if (f.side === 'sell') {
        assert.equal(portfolio.get(s)?.shares, f.shares);
        if (['prior','guarded','trend','patient'].includes(rule)) assert.ok(i - portfolio.get(s).day >= 5);
        cash += amount;
        portfolio.delete(s);
      } else {
        assert.equal(f.side, 'buy');
        assert.ok(!portfolio.has(s) && amount + 2 * fees <= 1000000);
        cash -= amount;
        portfolio.set(s, {shares:f.shares, day:i});
      }
      assert.ok(cash - 2 * paid >= 2000000, '비용 2배 기준 현금 한도 이탈');
    }
    let equity = cash, expense = paid;
    for (const [s, p] of portfolio) {
      const mark = p.shares * series[s][i].close;
      equity += mark;
      expense += cost('sell', mark);
    }
    assert.equal(equity - expense, day.equities[rule]);
    assert.equal(equity - 2 * expense, day.stressEquities[rule]);
    base.push(equity - expense);
    stress.push(equity - 2 * expense);
  }
  assert.equal(cursor, fills.length);
  assert.equal(base.at(-1) - stress.at(-1), strategy.costKrw);
  for (const [symbol, held] of portfolio) {
    const value = held.shares * series[symbol][sessionIndex.get(report.audit.days.at(-1).date)].close;
    contribution.set(symbol, contribution.get(symbol) + value - cost('sell', value));
  }
  const pnl = [...contribution.values()], gains = pnl.filter(x => x > 0);
  assert.equal(pnl.reduce((sum, v) => sum + v, capital), base.at(-1), '종목별 손익 합계 불일치');
  const attribution = {positive:gains.length, negative:pnl.filter(x => x < 0).length,
    largestShareOfGainsPct:gains.length ? percentage(Math.max(...gains) / gains.reduce((a,b) => a + b)) : null};
  for (const [key, path] of [['base',base],['stress',stress]]) {
    assert.equal(path.at(-1), strategy[key].endingKrw);
    assert.ok(Math.abs(riskPath(path).drawdownPct - strategy[key].maxDrawdownBps / 100) < .000051);
  }
  if (rule === 'passive') {
    const held = initialHold(series, sessionIndex.get(report.first), base.length, 1000000);
    assert.deepEqual(held.base, base);
    assert.deepEqual(held.stress, stress);
  }
  return {...riskPath(base), stressNetPct: riskPath(stress).netPct, endingKrw:base.at(-1), stressEndingKrw:stress.at(-1),
    fills:cursor, entries:strategy.entries,
    costKrw:strategy.costKrw, exposurePct:percentage(strategy.meanExposureBps / 10000), attribution};
}

// 연속 경로에서 전반 잔고와 매매 이력을 재확인하고 후반의 추가 손익을 별도 시작 계좌와 비교한다.
export function auditContinuation(early, late, whole) {
  const split = late.days[0].date;
  assert.ok(isDeepStrictEqual(early.days, whole.days.filter(r => r.date < split)) &&
    isDeepStrictEqual(early.fills, whole.fills.filter(r => r.date < split)), '전반 원장 불일치');
  assert.ok(isDeepStrictEqual(late.days.map(d => d.date), whole.days.slice(early.days.length).map(d => d.date)),
    '후반 거래일 불일치');
  const result = {};
  for (const rule of ['prior','guarded']) {
    const total = part => part.days.at(-1).equities[rule];
    const buys = part => part.fills.filter(f => f.rule === rule && f.side === 'buy' && f.date >= split).length;
    const openingKrw = total(early);
    result[rule] = {openingKrw, continuedPnlKrw:total(whole) - openingKrw, continuedBuys:buys(whole),
      restartPnlKrw:total(late) - capital, restartBuys:buys(late)};
  }
  return result;
}

function oneOut(series, options) {
  const cases = names.map(omit => {
    const reduced = {...series};
    delete reduced[omit];
    const {strategies:s, sensitivity:{prior, comparison}} = studyEdge(reduced, {...options, audit:false});
    return {omit, gapPct:comparison.netGapBps / 100,
      worseDrawdown:s.guarded.base.maxDrawdownBps > prior.base.maxDrawdownBps,
      passivePct:s.passive.base.netBps / 100, monthlyPct:s.monthly.base.netBps / 100};
  });
  const range = key => {
    const values = cases.map(c => c[key]);
    return [Math.min(...values), Math.max(...values)];
  };
  return {improved:cases.filter(c => c.gapPct > 0).length, worseDrawdown:cases.filter(c => c.worseDrawdown).length,
    gapPct:range('gapPct'), passivePct:range('passivePct'), monthlyPct:range('monthlyPct'),
    monthlyBetter:cases.filter(c => c.monthlyPct > c.passivePct).length};
}

function fixedSample(input, expected = digest) {
  assert.ok(Array.isArray(input?.sessions) && names.every(s => Array.isArray(input?.series?.[s])) &&
    Object.keys(input.series).length === names.length, '고정 표본의 종목 및 거래일 목록이 필요합니다.');
  const {sessions} = input;
  const series = Object.fromEntries(names.map(s => [s, input.series[s].map(({date, open, close, volume}) =>
    ({date, open, close, volume}))]));
  const sha256 = createHash('sha256').update(JSON.stringify({sessions, series})).digest('hex');
  assert.ok(sha256 === expected, '문서에 기록된 연구 표본과 일치하지 않습니다.');
  const sessionIndex = new Map(sessions.map((s, i) => [s,i]));
  return {sessions, series, sha256, sessionIndex};
}

// 평가 기간의 시작월과 끝 다음 달은 사전에 고정한다. 첫 달부터 빠짐없이 한 달씩 옮긴다.
export function rollingPeriods(months) {
  if (![12,36].includes(months)) throw Error('시작 시점 비교는 12개월과 36개월로 고정합니다.');
  const month = i => new Date(Date.UTC(2017,i,1)).toISOString().slice(0,10);
  return Array.from({length:109 - months}, (_,i) => ({start:month(i),before:month(i + months)}));
}

export function summarizeStarts(cases) {
  assert.ok(cases.length && cases.every(c => [c.endingKrw,c.stressEndingKrw].every(Number.isSafeInteger) &&
    Number.isFinite(c.drawdownPct)));
  const ordered = [...cases].sort((a,b) => a.endingKrw - b.endingKrw);
  const at = Math.floor(cases.length / 2);
  const midpoint = (ordered[at].endingKrw + ordered[Math.floor((cases.length - 1) / 2)].endingKrw) / 2;
  return {losses:cases.filter(c => c.endingKrw < capital).length,
    stressLosses:cases.filter(c => c.stressEndingKrw < capital).length,
    medianPct:percentage(midpoint / capital - 1), worstPct:percentage(ordered[0].endingKrw / capital - 1),
    worstStart:ordered[0].start.slice(0,7),
    maxDrawdownPct:Math.max(...cases.map(c => c.drawdownPct))};
}

function compareStarts(sample, months) {
  const {sessions, series, sessionIndex} = sample, periods = rollingPeriods(months);
  const byRule = {};
  for (const period of periods) {
    const report = studyEdge(series, {...period, sessions, monthly:true, sensitivity:true, audit:true});
    const days = sessions.filter(d => d >= period.start && d < period.before);
    assert.deepEqual(report.audit.days.map(d => d.date),days);
    assert.equal(days[0].slice(0,7),period.start.slice(0,7));
    assert.equal(report.exploratory.monthEnds, months - 1);
    const add = (key, result) => (byRule[key] ??= []).push({start:period.start,...result});
    for (const rule of [...Object.keys(report.strategies),'prior'])
      add(rule,auditRule(rule, report, sessionIndex, series));
    const half = initialHold(series,sessionIndex.get(report.first),report.sessions,500000);
    add('half',{...riskPath(half.base),endingKrw:half.base.at(-1),stressEndingKrw:half.stress.at(-1)});
  }
  return {months, count:periods.length, rules:Object.fromEntries(
    Object.entries(byRule).map(([key,cases]) => [key,summarizeStarts(cases)]))};
}

function auditPeriod({sessions, series, sessionIndex}, start, before, leaveOneOut = false) {
  const options = {start, before, sessions, monthly:true, sensitivity:true, audit:true};
  const report = studyEdge(series, options);
  const rules = {};
  for (const rule of [...Object.keys(report.strategies),'prior'])
    rules[rule] = auditRule(rule, report, sessionIndex, series);
  const {base, stress, ...rest} = initialHold(series, sessionIndex.get(report.first), report.sessions, 500000);
  const stressed = riskPath(stress);
  const half = {...rest, ...riskPath(base), stressNetPct:stressed.netPct, stressDrawdownPct:stressed.drawdownPct};
  const period = {start, before, sessions:report.sessions, fills:report.audit.fills.length, rules, half,
    ...(leaveOneOut ? {oneOut:oneOut(series, options)} : {})};
  return {period, report};
}

// 기존 세 구간과 시작월 검사를 그대로 두고, 다음 반기는 별도 원금으로 한 번만 평가한다.
export function auditFirstHalf2026(input) {
  const sample = fixedSample(input,throughJune);
  const {period, report} = auditPeriod(sample,'2026-01-01','2026-07-01');
  assert.equal(report.sessions,120);
  assert.equal(report.first,'2026-01-02');
  assert.equal(report.last,'2026-06-30');
  return {sha256:sample.sha256, period, quality:report.quality, assessment:report.assessment,
    threshold:report.sensitivity.comparison};
}

export function auditSample(input, leaveOneOut = false, rolling = false) {
  const sample = fixedSample(input);
  const periods = [], ledgers = [];
  for (const [start, before] of [['2017-01-01','2021-01-01'],['2021-01-01','2026-01-01'],['2017-01-01','2026-01-01']]) {
    const {period, report} = auditPeriod(sample,start,before,leaveOneOut);
    ledgers.push(report.audit);
    periods.push(period);
  }
  return {sha256:sample.sha256, periods, continuation:auditContinuation(...ledgers),
    ...(rolling ? {rolling:[12,36].map(months => compareStarts(sample,months))} : {})};
}

if (import.meta.main) {
  const [file, ...options] = process.argv.slice(2);
  const halfYear = options.includes('--h1-2026');
  if (!file || !/\.json$/i.test(file) || /^(?:[a-z]+:\/{2}|[\\/]{2})/i.test(file) ||
      new Set(options).size !== options.length || (halfYear && options.length !== 1) ||
      options.some(o => !['--one-out','--rolling','--h1-2026'].includes(o)))
    throw Error('node tools/desk-edge-audit.mjs <로컬 일봉.json> [--one-out] [--rolling] 또는 [--h1-2026]');
  let input;
  try { input = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
  catch { throw Error('일봉 JSON을 확인하세요.'); }
  const result = halfYear ? auditFirstHalf2026(input) :
    auditSample(input, options.includes('--one-out'), options.includes('--rolling'));
  console.log(JSON.stringify(result, null, 2));
}
