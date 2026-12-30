import test from 'node:test';
import assert from 'node:assert/strict';
import {createFakeKis} from '../desk-app/lib/kis-fake.js';
import {studyEdge} from '../desk-app/lib/edge-study.js';
import {portfolioStudy} from '../desk-app/lib/portfolio-study.js';
import {runPortfolioStudy} from '../desk-app/lib/portfolio-worker.js';

const today = '2026-12-29', symbol = '900001';
const dates = [];
for (let t = Date.parse(today) - 86400000; dates.length < 401; t -= 86400000) {
  const d = new Date(t);
  if (![0, 6].includes(d.getUTCDay())) dates.unshift(d.toISOString().slice(0, 10));
}
const flat = (n = 313) => dates.slice(-n).map(date => ({date, open: 100000, close: 100000, volume: 50000}));
const single = (bars, changes) => portfolioStudy({series: {[symbol]: bars}, today, ...changes});

test('데모 일봉의 요약은 독립 검증 원장과 별도 작업 스레드 양쪽에서 같은 252일 6개 규칙이다', async () => {
  const kis = createFakeKis({clock: () => new Date(today + 'T10:00:00+09:00')});
  const symbols = (await kis.universe()).map(s => s.symbol);
  const series = Object.fromEntries(await Promise.all(symbols.map(async s => [s, await kis.dailyBars(s, 400)])));
  const original = structuredClone(series);
  const r = portfolioStudy({series, today, synthetic: true});
  assert.equal(r.status, 'ok');
  assert.equal(r.synthetic, true);
  assert.equal(r.symbols, 12);
  assert.equal(r.sessions, 252);
  assert.equal(r.capitalKrw, 10_000_000);
  assert.equal(r.costBps, 60);
  assert.equal(r.first, series[symbols[0]].at(-252).date);
  assert.equal(r.last, series[symbols[0]].at(-1).date);
  assert.deepEqual(r.rows.map(s => s.key), ['cash','passive','trend','prior','guarded','patient']);
  const study = studyEdge(series, {start: r.first, before: today, sensitivity: true, synthetic: true});
  for (const row of r.rows) {
    const item = row.key === 'prior' ? study.sensitivity.prior : study.strategies[row.key];
    assert.equal(row.netBps, item.base.netBps);
    assert.equal(row.stressBps, item.stress.netBps);
    assert.equal(row.drawdownBps, item.base.maxDrawdownBps);
    assert.equal(row.entries, item.entries);
    assert.ok(row.netBps >= row.stressBps && row.drawdownBps >= 0);
  }
  const {netGapBps, savedCostKrw, meanInterval95Bps} = study.sensitivity.comparison;
  assert.deepEqual(r.effect, {netGapBps, savedCostKrw, meanInterval95Bps});
  const worker = await runPortfolioStudy({archive: new Map(Object.entries(series)), symbols, today, synthetic: true});
  assert.deepEqual(worker, r);
  assert.deepEqual(series, original);
  assert.equal(kis.posts, 0);
  assert.match(r.limitations.join(), /표본 편향.*거래일.*시가 체결량.*적격/);
  assert.ok(!JSON.stringify(r).includes('"symbol"'));
  for (const s of symbols) assert.ok(!JSON.stringify(r).includes('"' + s + '"'));
});

test('현재와 미래 봉, 필요 없는 과거 가격·추가 필드는 결과에 영향을 주지 않는다', () => {
  const past = flat(400);
  past[0].close = 0;
  past.at(-2).name = '비공개 원문';
  const a = single(past.slice(-313));
  const b = single([...past, {date: today, close: 1}, {date: '2027-01-01', close: 0}]);
  assert.deepEqual(b, a);
  assert.equal(a.status, 'ok');
  assert.equal(a.synthetic, false);
  assert.equal(a.effect.netGapBps, 0);
  assert.equal(a.effect.savedCostKrw, 0);
  assert.equal(a.effect.meanInterval95Bps, null);
  assert.match(a.limitations.join(), /재표집/);
  assert.match(a.limitations.join(), /0건.*전액 현금/);
  assert.doesNotMatch(JSON.stringify(a), /비공개 원문/);
});

test('한도에 비용까지 포함하면 한 주도 못 사는 경우 0%를 거래 성과로 표현하지 않는다', () => {
  const bars = flat().map((b, i) => ({...b, open: 1_000_000, close: i < 60 ? 990_000 : 1_000_000}));
  const r = single(bars);
  assert.equal(r.status, 'ok');
  assert.ok(r.rows.every(s => !s.entries && !s.netBps && !s.stressBps && !s.drawdownBps));
  assert.match(r.limitations.join(), /0건.*전액 현금/);
  assert.match(r.limitations.join(), /재표집/);
});

test('값비싼 종목과 첫날 정지 종목을 사지 못하면 초기 보유 종목 수와 평균 비중을 구별한다', async () => {
  const expensive = flat().map(b => ({...b, open: 1_000_000, close: 1_000_000}));
  const halted = flat();
  Object.assign(halted[61], {open: 0, volume: 0});
  const series = {'900001': flat(), '900002': expensive, '900003': halted};
  const r = portfolioStudy({series, today, synthetic: true});
  assert.equal(r.rows.find(s => s.key === 'passive').entries, 1);
  assert.match(r.limitations.join(), /3종목 중 1종목만 편입.*평균 주식 비중은 9\.00%/);
  const worker = await runPortfolioStudy({archive: new Map(Object.entries(series)),
    symbols: Object.keys(series), today, synthetic: true});
  assert.deepEqual(worker, r);
  assert.doesNotMatch(single(flat()).limitations.join(), /종목만 편입/);
});

test('기본 비용에서 이익이 났지만 비용을 두 배로 잡으면 손실인 규칙만 표시한다', () => {
  const bars = flat();
  bars.at(-1).close = 101000;
  const r = single(bars);
  const row = r.rows.find(v => v.key === 'passive');
  assert.equal(row.netBps, 3.564);
  assert.equal(row.stressBps, -1.872);
  assert.deepEqual(r.limitations.filter(line => line.includes('이익이 사라진')),
    ['비용을 두 배로 적용하자 이익이 사라진 규칙은 초기 보유입니다.']);
  bars.at(-1).close = 103000;
  assert.doesNotMatch(single(bars).limitations.join(), /이익이 사라진/);
});

test('한 번의 거래를 피한 이익 차이에 재표집 구간이 있어도 희소한 판단 표본을 경고한다', () => {
  const bars = flat();
  bars[60].close = 100100;
  const r = single(bars);
  assert.equal(r.rows.find(v => v.key === 'prior').entries, 1);
  assert.equal(r.rows.find(v => v.key === 'guarded').entries, 0);
  assert.equal(r.effect.savedCostKrw, 5400);
  assert.equal(r.effect.meanInterval95Bps[0], 0);
  assert.match(r.limitations.join(), /0건.*전액 현금.*20일 미만/);
});

test('앱의 비교는 전달 경로와 관계없이 당시에 확인하지 못한 적격성·업종·경매 물량을 가정하지 않는다', async () => {
  const bars = flat(), source = bars.map(b => ({...b, eligible: false, sector: '가', openVolume: 0}));
  const expected = single(bars);
  assert.deepEqual(single(source), expected);
  const worker = await runPortfolioStudy({archive: new Map([[symbol, source]]), symbols: [symbol], today});
  assert.deepEqual(worker, expected);
  assert.match(expected.limitations.join(), /시가 체결량.*적격.*업종/);
});

test('짧거나 엇갈린 가격 기록을 부분적으로 골라 성과를 만들지 않는다', () => {
  assert.equal(portfolioStudy({today, series: {}}).status, 'insufficient');
  assert.equal(single(flat(312)).status, 'insufficient');
  const a = flat(399), b = flat(400);
  b.splice(321, 1);
  const r = portfolioStudy({series: {'900001': a, '900002': b}, today});
  assert.equal(r.status, 'insufficient');
  assert.match(r.reason, /61일.*252일/);
  assert.deepEqual(Object.keys(r).sort(), ['reason','status']);
});

test('장중 가격이 없거나 거래가 정지된 날과 가격 단절을 경고한다', () => {
  const bars = flat();
  Object.assign(bars.at(-1), {open: 0, volume: 0, close: 50000});
  const r = single(bars, {today: '2027-02-01'});
  assert.equal(r.status, 'ok');
  const reason = r.limitations.join();
  assert.match(reason, /시가.*0인 날/);
  assert.match(reason, /35%/);
  assert.match(reason, /14일/);
  assert.match(reason, /마지막 날/);
});

test('감시 종목에 함께 생긴 장기 공백과 마지막 날 시세 지연을 구분한다', () => {
  const weekends = flat().map((b, i) => ({...b,
    date: new Date(Date.parse(today) - (313 - i) * 86400000).toISOString().slice(0, 10)}));
  assert.match(single(weekends).limitations.join(), /주말.*거래일/);
  const data = flat(330).filter((_, i) => i < 85 || i >= 102);
  const result = portfolioStudy({today, series: {[symbol]: data, '900002': data}});
  assert.equal(result.status, 'ok');
  assert.match(result.limitations.join(), /14일.*공백/);
  assert.doesNotMatch(result.limitations.join(), /마지막 관측일/);
});

test('형식 손상·범위 초과·예외 시 입력과 오류 원문을 감춘 고정 사유만 반환한다', () => {
  const bars = flat();
  const bad = Object.fromEntries(Array.from({length: 13}, (_, i) => [String(900001 + i), bars]));
  const invalid = [
    null, undefined, {}, {today, series: bad}, {today, series: {bad: bars}}, {today, series: {[symbol]: flat(401)}},
    {today: '2026-02-30', series: {[symbol]: bars}}, {today, synthetic: 'yes', series: {[symbol]: bars}},
    {today, series: {[symbol]: [...bars, bars.at(-1)]}}, {today, series: {[symbol]: bars.toReversed()}},
    {get series() { throw Error('비공개 원문'); }}
  ];
  for (const patch of [{date: '2026-02-30'}, {open: -1}, {volume: null}, {close: 0}, {close: '비공개 원문'}]) {
    const list = structuredClone(bars);
    Object.assign(list.at(-1), patch);
    invalid.push({series: {[symbol]: list}, today});
  }
  for (const v of invalid) {
    const result = portfolioStudy(v);
    assert.equal(result.status, 'unavailable');
    assert.deepEqual(Object.keys(result).sort(), ['reason','status']);
    assert.doesNotMatch(result.reason, /비공개 원문|900001|Error/);
  }
});
