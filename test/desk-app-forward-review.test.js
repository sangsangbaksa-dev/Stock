import test from 'node:test';
import assert from 'node:assert/strict';
import {forwardSummary, updateForward} from '../desk-app/lib/forward-review.js';

const days = [7, 8, 9, 10, 11, 14, 15, 16].map(i => '2026-12-' + String(i).padStart(2, '0'));
const buy = {symbol: '123456', modelAction: 'buy', action: 'buy', reference: false};
const hold = {...buy, symbol: '222222', action: 'hold'};
const seriesFor = (end, symbol = buy.symbol) => [symbol, days.map((date, i) => ({
  date, open: i === 6 ? end : 10000, volume: 1000, close: 10000
}))];
const series = new Map([seriesFor(10500), seriesFor(9600, hold.symbol)]);
const observe = (rows = [buy, hold]) => updateForward([], {today: days[0], rows});
const finish = (data, series, today = days[7]) => updateForward(data, {today, series});

test('하루 최초 매수 초안만 남긴다. 장외·관망·매도 및 임의 데이터는 제외', () => {
  const rows = [buy, hold, {...hold, action: 'buy'}, {...buy, reference: true, symbol: '333333'},
    {...buy, symbol: '456789', modelAction: 'hold'}, {...buy, symbol: '567890', modelAction: 'sell'},
    null, {symbol: '111111'}, {...buy, symbol: '문자열'}];
  const items = updateForward(observe(rows), {today: days[0], rows: rows.toReversed()});
  assert.equal(items.length, 2);
  assert.equal(items[1].group, 'deferred');
  assert.deepEqual(Object.keys(items[0]).sort(), ['day','group','status','symbol']);
  const cold = forwardSummary(items, days[0]);
  assert.equal(cold.pending, 2);
  assert.equal(cold.groups.all.samples, 0);
  assert.equal(cold.groups.all.meanBps, null);
  assert.equal(cold.groups.all.worstBps, null);
});

test('확정된 t+1, t+6 시가로만 1주 왕복 비용 계산, 완료 전 숫자와 소급 수정 금지', () => {
  const pending = finish(observe(), series, days[6]);
  assert.ok(pending.every(r => r.status === 'pending'));
  const ready = finish(pending, series);
  const report = forwardSummary(ready, days[7]);
  assert.equal(report.groups.passed.meanBps, Math.round(((10500 - 32 - 11) / 10020 - 1) * 10000));
  assert.equal(report.groups.deferred.meanBps, Math.round(((9600 - 29 - 10) / 10020 - 1) * 10000));
  assert.equal(report.groups.all.samples, 2);
  assert.equal(report.groups.all.days, 1);
  assert.equal(report.groups.all.positive, 1);
  assert.equal(report.groups.all.worstBps, report.groups.deferred.meanBps);
  assert.equal(report.pending + report.missing, 0);
  assert.deepEqual(finish(ready, new Map([seriesFor(1)])), ready);
  assert.doesNotMatch(JSON.stringify(report), /123456|222222/);
});

test('중간 결측은 그 다음 일자로 대체하지 않는다. 대기 한도 이후 미확인으로 집계', () => {
  for (const omit of [0, 1, 3, 6]) {
    const bad = structuredClone(series);
    bad.get(buy.symbol).splice(omit, 1);
    const pending = finish(observe(), bad, '2026-12-17');
    assert.equal(pending[0].status, 'pending');
    assert.equal(pending[1].status, 'scored');
    const expired = finish(pending, bad, '2026-12-28');
    assert.equal(forwardSummary(expired, '2026-12-28').missing, 1);
    assert.equal(finish(expired, series, '2026-12-29')[0].status, 'missing');
  }
  const duplicated = structuredClone(series);
  duplicated.get(buy.symbol).push(duplicated.get(buy.symbol)[1]);
  assert.equal(finish(observe(), duplicated)[0].status, 'pending');
});

test('거래정지·시가 결측은 수익률로 집계하지 않는다. 90일이 지난 표본은 만료', () => {
  for (const day of [1, 6]) for (const key of ['open', 'volume']) {
    const halted = structuredClone(series);
    halted.get(buy.symbol)[day][key] = 0;
    const report = forwardSummary(finish(observe(), halted), days[7]);
    assert.equal(report.missing, 1);
    assert.equal(report.groups.passed.samples, 0);
    assert.equal(report.groups.all.samples, 1);
  }
  const old = finish(observe(), series);
  assert.equal(finish(old, series, '2027-03-06').length, 2);
  assert.equal(finish(old, series, '2027-03-07').length, 0);
  assert.equal(forwardSummary([null, {day:'2026-99-99'}, ...old, ...old], days[7]).groups.all.samples, 2);
});

test('비용 주의는 통과군의 부분집합이며 전체 표본 수에 중복 합산하지 않는다', () => {
  const checks = [{key: 'cost', state: 'warn'}];
  const data = finish(observe([{...buy, checks}, {...hold, checks}]), series);
  const {groups} = forwardSummary(data, days.at(-1));
  assert.deepEqual(groups.costWatch, groups.passed);
  assert.equal(groups.all.samples, groups.passed.samples + groups.deferred.samples);
  assert.equal(groups.costWatch.samples, 1);
});

test('확인된 거래일의 일봉이 모든 종목에서 사라져도 뒤의 봉으로 메우지 않는다', () => {
  const missing = new Map([...series].map(([symbol, bars]) => [symbol, bars.filter(b => b.date !== days[1])]));
  const entries = updateForward(observe(), {series: missing, today: '2026-12-17', sessions: days});
  assert.ok(entries.every(d => d.status === 'pending'));
});

test('보류 효과는 초안의 비중을 유지하고 보류분은 현금으로 남겨 날짜별로 비교한다', () => {
  const scored = (day, symbol, group, netBps) => ({
    day: days[day], symbol, status:'scored', group, netBps, exitDay:'2026-12-22'
  });
  const sample = [
    // 1일차 200bp와 -400bp를 반씩, 보류로 -100bp에서 +100bp가 된다.
    scored(0, '111111', 'passed', 200), scored(0, '222222', 'deferred', -400),
    // 2일차 +80bp를 포기하고, 3일차 +50bp는 그대로 유지한다.
    scored(1, '222222', 'deferred', 80), scored(2, '333333', 'passed', 50)
  ];
  const {effect, groups} = forwardSummary(sample, '2026-12-23');
  assert.deepEqual(effect, {days:3, changedDays:2, improvedDays:1, worseDays:1, excludedDays:0,
    rawMeanBps:10, reviewedMeanBps:50, gapBps:40});
  assert.notEqual(groups.passed.meanBps, effect.reviewedMeanBps);
  assert.deepEqual(forwardSummary(sample.toReversed(), '2026-12-23').effect, effect);
});

test('날짜 중 일부가 미확인·미완료·기간 불일치면 효과에서 그 날짜 전체를 제외하고 0과 구분한다', () => {
  const ready = finish(observe(), series);
  for (const change of [{status:'pending'}, {status:'missing'}, {exitDay: days[5]}, {netBps:1e300}]) {
    const sample = [ready[0], {...ready[1], ...change}];
    assert.deepEqual(forwardSummary(sample, days[7]).effect, {
      days:0, changedDays:0, improvedDays:0, worseDays:0, excludedDays:1,
      rawMeanBps:null, reviewedMeanBps:null, gapBps:null
    });
  }
  assert.equal(forwardSummary([ready[0]], days[7]).effect.gapBps, 0);
  assert.equal(forwardSummary([ready[1]], days[7]).effect.reviewedMeanBps, 0);
});

test('보류 종목의 순손익이 정확히 상쇄된 날은 이전 계산으로 저장한 값까지 동일로 집계한다', () => {
  const prices = new Map([seriesFor(5350), seriesFor(5340, hold.symbol)]);
  for (const bars of prices.values()) bars[1].open = 5310;
  const ready = finish(observe([{...buy, action:'hold'}, hold]), prices);
  assert.equal(ready[0].netBps, 50000 / 5322);
  assert.equal(ready[1].netBps, -50000 / 5322);
  const effect = () => forwardSummary(ready, days[7]).effect;
  assert.equal(effect().improvedDays + effect().worseDays, 0);
  assert.equal(effect().changedDays, 1);
  ready[0].netBps = (5327 / 5322 - 1) * 10000;
  ready[1].netBps = (5317 / 5322 - 1) * 10000;
  assert.equal(effect().improvedDays + effect().worseDays, 0);
  ready[1].netBps += 1e-7;
  assert.equal(effect().worseDays, 1);
  ready[1].netBps -= 2e-7;
  assert.equal(effect().improvedDays, 1);
});
