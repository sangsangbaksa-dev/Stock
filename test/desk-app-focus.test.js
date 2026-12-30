// 합성 종목과 가짜 시계로 관심 종목 순환과 실시간 구독의 일관성을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createFocusSelector, WATCH_LIMIT} from '../desk-app/lib/focus.js';
import {createEngine} from '../desk-app/lib/engine.js';
import {createFakeKis} from '../desk-app/lib/kis-fake.js';
import {flatMinutes} from './fixtures/desk-app-signals.js';

const universe = Array.from({length: 150}, (_, i) => String(800000 + i));
const base = Date.parse('2026-12-29T07:30:00+09:00');
const options = (round, symbols = universe) => ({
  symbols, universeSize: symbols.length, time: base + round * 900000,
  refreshed: new Set(symbols), priority: [], turnover: s => Number(s),
});

test('150개 중 상위 28개를 유지하고 나머지 12개를 순환하면 11회에 모두 포함한다', () => {
  assert.equal(WATCH_LIMIT, 150);
  const select = createFocusSelector(40);
  const top = [...universe].reverse().slice(0, 28);
  const seen = new Set();
  for (let i = 0; i < 11; i++) {
    const selected = select(options(i));
    assert.deepEqual(selected.slice(0, 28), top);
    assert.equal(selected.length, 40);
    assert.equal(new Set(selected).size, 40);
    for (const s of selected) seen.add(s);
  }
  assert.deepEqual(seen, new Set(universe));
});

test('같은 시세 회차에서는 15분 경계나 거래대금 재계산으로 구독이 바뀌지 않는다', () => {
  const select = createFocusSelector(40);
  const request = options(0);
  const first = select(request);
  assert.deepEqual(select({...request, time: base + 900001, turnover: () => 0}), first);
  assert.deepEqual(select({...options(0), time: base + 899999}), first);
  const next = select(options(1));
  assert.deepEqual(next.slice(0, 28), first.slice(0, 28));
  assert.equal(next.filter(s => !first.includes(s)).length, 12);
  assert.deepEqual(select({...options(0), time: base + 86400000}), first);
});

test('보유·미체결은 중복 없이 먼저 배정하고 실패 종목은 일반 후보에 넣지 않는다', () => {
  const select = createFocusSelector(40);
  const request = options(1);
  request.refreshed.delete(universe[0]);
  request.refreshed.delete(universe.at(-1));
  const priority = [universe[0], universe[1], universe[0], universe[2]];
  const chosen = select({...request, priority});
  assert.deepEqual(chosen.slice(0, 3), universe.slice(0, 3));
  assert.equal(chosen.includes(universe.at(-1)), false);
  assert.equal(new Set(chosen).size, 40);
  const more = select({...request, priority: universe.slice(0, 37)});
  assert.deepEqual(more.slice(0, 37), universe.slice(0, 37));
  assert.equal(more.length, 40);
  assert.deepEqual(select({...request, priority: universe.slice(0, 45)}), universe.slice(0, 40));
});

test('100개 이하는 기존 정렬을 유지하며 101개부터 순환한다', () => {
  const select = createFocusSelector(40);
  for (const n of [12, 40, 41, 100]) {
    const symbols = universe.slice(0, n);
    const expected = n <= 40 ? symbols : [...symbols].reverse().slice(0, 40);
    assert.deepEqual(select(options(0, symbols)), expected);
    assert.deepEqual(select(options(1, symbols)), expected);
  }
  const expanded = universe.slice(0, 101);
  assert.notDeepEqual(select(options(0, expanded)), select(options(1, expanded)));
});

test('조회 성공 종목이 모자라면 자리를 채우려고 이전 시세나 중복 종목을 넣지 않는다', () => {
  const select = createFocusSelector(40);
  const input = options(22);
  const priority = universe.slice(0, 2);
  assert.deepEqual(select({...input, priority, refreshed: new Set()}), priority);
  const refreshed = new Set(universe.slice(0, 9));
  const selected = select({...input, priority, refreshed});
  assert.equal(selected.length, 9);
  assert.deepEqual(new Set(selected), refreshed);
});

test('20일 평균 거래대금 자료가 없는 일반 종목은 건너뛰고 보유 종목은 구독을 유지한다', () => {
  const select = createFocusSelector(40);
  const missing = new Set(universe.slice(0, 60));
  const turnover = s => missing.has(s) ? undefined : Number(s);
  const seen = new Set();
  for (let i = 0; i < 11; i++) {
    const selected = select({...options(i), priority: [universe[0]], turnover});
    assert.equal(selected[0], universe[0]);
    assert.equal(selected.length, 40);
    assert.ok(selected.slice(1).every(s => !missing.has(s)));
    for (const s of selected) seen.add(s);
  }
  assert.equal(seen.size, 91);
});

test('150종목 엔진에서 시세 수집·분봉·구독·실제 판단이 같은 회차의 40종목을 따른다', async t => {
  let time = Date.parse('2026-12-29T09:14:59+09:00');
  const clock = () => new Date(time);
  const fake = createFakeKis({clock});
  const held = (await fake.balance()).holdings.map(h => h.symbol);
  const symbols = [...universe.slice(0, 150 - held.length), ...held];
  const pending = symbols.at(-held.length - 1);
  const rows = symbols.map((symbol, i) => ({symbol, name: '가상 ' + i, market: 'KOSPI'}));
  const history = await fake.dailyBars('005930', 62);
  const bars = new Map(symbols.map((s, i) => [s, history.map(b => ({...b, volume: 10000 - i}))]));
  const active = Promise.withResolvers(), subscriptions = [], model = [];
  let cross = true, posted = 0, closed = 0, opened = 0;
  const minutes = new Set();
  const subscribe = list => {
    subscriptions.push([...list]);
    if (list.length === 40) active.resolve();
  };
  const kis = {
    ...fake,
    orders: async () => [{symbol: pending, name: '가상 미체결', day: '2026-12-29', time: '09:01:00',
      orderNo: '0000001290', status: 'open', side: 'buy', price: 70000, shares: 1, remaining: 1, filled: 0}],
    quote: async symbol => ({...await fake.quote('005930'), symbol}),
    dailyBars: async symbol => bars.get(symbol),
    minuteBars: async (symbol, ...args) => {
      minutes.add(symbol);
      if (cross) { time += 2000; cross = false; }
      return flatMinutes(symbol, ...args);
    },
    headlines: async () => [],
    stream(list, handlers) {
      opened++;
      subscribe(list);
      handlers.onStatus('open');
      return {update: subscribe, close() { closed++; }};
    },
    async request() { posted++; throw Error('시세 시험 중 주문 금지'); },
  };
  const root = await mkdtemp(join(tmpdir(), 'desk-focus-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const engine = await createEngine({
    root, folder: join(root, 'kr'), kis, demo: true, clock, universe: async () => rows,
    astra: async input => {
      model.push(input);
      return input.map(() => ({action: 'hold', reason: '가상 판단'}));
    },
  });
  try {
    await engine.start();
    await active.promise;
    const judged = [];
    for (let i = 0; i < 2; i++) {
      minutes.clear();
      await engine.action('analyze');
      const snap = engine.snapshot(), list = snap.circuit.rows.map(r => r.symbol);
      assert.equal(snap.watchCount, 150);
      assert.equal(snap.analysis.refreshed, 150);
      assert.equal(snap.analysis.judged, 40);
      assert.equal(model[i].length, 40);
      assert.deepEqual(list.slice(0, held.length + 1), [...held, pending]);
      assert.deepEqual(subscriptions.at(-1), list);
      assert.deepEqual(minutes, new Set(list));
      assert.equal(snap.daily.active, false);
      assert.equal(snap.batch, null);
      judged.push(list);
    }
    assert.equal(cross, false);
    assert.equal(new Set(judged.flat()).size, 52);
    assert.ok(subscriptions.every(list => list.length <= 40 && new Set(list).size === list.length));
    assert.equal(opened, 1);
    assert.equal(posted, 0);
    assert.equal(fake.posts, 0);
  } finally { await engine.close(); }
  assert.equal(closed, 1);
});
