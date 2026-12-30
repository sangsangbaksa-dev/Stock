import test from 'node:test';
import assert from 'node:assert/strict';
import {createIndices} from '../desk-app/lib/indices.js';

// 외부 네트워크 없이 두 시장의 기준일과 등락률을 각각 재현한다.
const at = Date.parse('2026-12-29T16:10:00+09:00');
const row = (localTradedAt, closePrice, fluctuationsRatio = '0.00') =>
  ({localTradedAt, closePrice, fluctuationsRatio});
const quotes = {
  kospi: [row('2026-12-29', '2,025.00', '1.25'), row('2026-12-28', '2,000.00')],
  nasdaq: [row('2026-12-28', '9,750.00', '-2.50'), row('2026-12-24', '10,000.00')]
};
const reply = rows => ({ok:true, json:async () => structuredClone(rows)});
const byId = (result, id) => result.indices.find(index => index.id === id);

function harness(respond = id => reply(quotes[id]), demo = false) {
  let now = at;
  const calls = [];
  const read = createIndices({demo, now:() => now, fetcher:async (url, options) => {
    const target = new URL(url);
    const id = target.pathname.includes('KOSPI') ? 'kospi' : 'nasdaq';
    calls.push({target, options, id});
    return respond(id, Number(target.searchParams.get('page')));
  }});
  return {read, calls, advance:ms => { now += ms; }};
}

test('두 지수는 서로 다른 기준일을 유지하며 과거순 종가와 전일 대비 등락률을 반환한다', async () => {
  const {read, calls} = harness();
  const result = await read();
  assert.equal(result.indices.length, 2);
  assert.equal(Date.parse(result.asOf), at);
  for (const [id, name, pct] of [['kospi','코스피',1.25], ['nasdaq','나스닥',-2.5]]) {
    const item = byId(result, id);
    assert.equal(item.name, name);
    assert.equal(item.stale, false);
    assert.deepEqual(item.points, quotes[id].map(r => ({
      day:r.localTradedAt, value:Number(r.closePrice.replaceAll(',', ''))
    })).reverse());
    assert.ok(Math.abs(item.changePct - pct) < 1e-8);
  }
  assert.equal(calls.length, 2);
  for (const {target, options, id} of calls) {
    assert.equal(target.origin + target.pathname, id === 'kospi'
      ? 'https://m.stock.naver.com/api/index/KOSPI/price'
      : 'https://api.stock.naver.com/index/.IXIC/price');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(target.searchParams.get('pageSize'), '30');
    assert.equal(target.searchParams.get('page'), '1');
  }
});

test('여러 창이 동시에 열려도 한 번만 조회하고 5분이 지나면 새로 받는다', async () => {
  const {read, calls, advance} = harness();
  const results = await Promise.all(Array.from({length:12}, () => read()));
  for (const sample of results) assert.deepEqual(sample, results[0]);
  assert.equal(calls.length, 2);
  advance(299999);
  await read();
  assert.equal(calls.length, 2);
  advance(2);
  await read();
  assert.equal(calls.length, 4);
});

test('한 시장의 오류는 다른 시장에 전파하지 않고 이전 종가를 오래된 값으로 구분한다', async () => {
  let failure = false;
  const {read, advance} = harness(id => {
    if (failure && id === 'nasdaq') throw new Error('offline');
    return reply(quotes[id]);
  });
  const first = await read();
  failure = true;
  advance(300001);
  const next = await read();
  assert.equal(byId(next, 'kospi').stale, false);
  assert.equal(byId(next, 'nasdaq').stale, true);
  assert.deepEqual(byId(next, 'nasdaq').points, byId(first, 'nasdaq').points);
  failure = false;
  advance(300001);
  assert.equal(byId(await read(), 'nasdaq').stale, false);
});

for (const [label, response] of [
  ['HTTP 실패', () => ({...reply(quotes.kospi), ok:false, status:503})],
  ['JSON 해석 실패', () => ({ok:true, json:async () => { throw new SyntaxError(); }})],
  ['잘못된 본문', () => reply({rows:quotes.kospi})],
  ['없는 날짜·미래 날짜·잘못된 종가', () => reply([
    row('2026-02-30','7'), row('2027-01-01','20'), row('2026-12-27','0'),
    row('2026-12-24','-100'), row('2026-12-23','Infinity'), row('2026-12-22','N/A')
  ])]
]) test('처음 조회 실패 시 지수나 등락률을 0으로 만들지 않는다 · ' + label, async () => {
  const {read} = harness(response);
  const {indices} = await read();
  assert.equal(indices.length, 2);
  for (const index of indices) {
    assert.deepEqual(index.points, []);
    assert.equal(index.changePct, null);
    assert.equal(index.stale, true);
  }
});

test('하루만 조회되면 전일 대비 등락률이 없다', async () => {
  const {read} = harness(id => reply(quotes[id].slice(0,1)));
  for (const index of (await read()).indices) {
    assert.equal(index.points.length, 1);
    assert.equal(index.changePct, null);
    assert.equal(index.stale, true);
  }
});

test('나스닥 시차 포함 체결 시각은 UTC로 자정이 넘어도 현지 거래일을 유지한다', async () => {
  const {read} = harness(id => reply(id === 'kospi' ? quotes.kospi : [
    row('2026-12-24T20:30:00-05:00','10,000'),
    row('2026-12-28T17:15:59-05:00','9,750.00','-2.50'),
    row('2026-12-27T63:99:00-05:00','99'),
    row('2026-12-28T17:15:59-05:00','9,750.00')
  ]));
  const item = byId(await read(), 'nasdaq');
  assert.deepEqual(item.points, [
    {day:'2026-12-24', value:10000}, {day:'2026-12-28', value:9750}
  ]);
  assert.ok(Math.abs(item.changePct + 2.5) < 1e-8);
  assert.equal(item.stale, false);
});

test('서울 자정 이후에도 뉴욕 현지 날짜보다 미래인 종가는 제외하고 5일 경계를 시장별로 판단한다', async () => {
  const {read, advance} = harness(() => reply([
    row('2026-12-29','101'), row('2026-12-24','100'), row('2026-12-23','99')
  ]));
  advance(-15 * 3600000); // 서울 29일 01:10, 뉴욕 28일 11:10
  const first = await read();
  assert.equal(byId(first, 'kospi').points.at(-1).day, '2026-12-29');
  assert.equal(byId(first, 'nasdaq').points.at(-1).day, '2026-12-24');
  assert.equal(byId(first, 'nasdaq').stale, false);
  const old = harness(() => reply([row('2026-12-24','100'), row('2026-12-23','99')]));
  old.advance(-15 * 3600000);
  const second = await old.read();
  assert.equal(byId(second, 'kospi').stale, true);
  assert.equal(byId(second, 'nasdaq').stale, false);
});

test('화면 쪽 수정과 뒤늦게 돌아온 과거 자료가 최근 성공한 종가를 덮어쓰지 않는다', async () => {
  let behind = false;
  const {read, advance} = harness(id => reply(behind ? quotes[id].slice(1) : quotes[id]));
  const first = await read();
  const original = structuredClone(first);
  first.indices[0].points.length = 0;
  assert.deepEqual(await read(), original);
  behind = true;
  advance(300000);
  for (const index of (await read()).indices) {
    assert.deepEqual(index.points, byId(original, index.id).points);
    assert.equal(index.stale, true);
  }
});

test('한 시장의 응답이 멈춰도 제한 시간 뒤 해당 요청만 중단하고 다른 시장의 결과를 반환한다', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {read, calls} = harness(id => id === 'kospi' ? new Promise(() => {}) : reply(quotes[id]));
  const pending = read();
  // 다른 시장의 정상 응답 처리를 마친 뒤 가상 시계를 진행한다.
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(5000);
  const result = await pending;
  assert.equal(calls.find(c => c.id === 'kospi').options.signal.aborted, true);
  assert.equal(calls.find(c => c.id === 'nasdaq').options.signal.aborted, false);
  assert.equal(byId(result, 'kospi').stale, true);
  assert.deepEqual(byId(result, 'kospi').points, []);
  assert.equal(byId(result, 'nasdaq').stale, false);
});

test('세 페이지의 겹치는 날짜는 한 번만 쓰고 최신 65개 거래일과 오래된 기준일을 표시한다', async () => {
  const rows = [];
  for (let t = Date.UTC(2026,9,30); rows.length < 85; t -= 86400000) {
    const d = new Date(t);
    if (![0,6].includes(d.getUTCDay())) rows.push(row(d.toISOString().slice(0,10), '3,000.50'));
  }
  const {read, calls} = harness((id, page) => {
    const first = (page-1) * 29;
    return reply(rows.slice(first, first+30));
  });
  for (const index of (await read()).indices) {
    assert.equal(index.points.length, 65);
    assert.deepEqual(index.points.map(p => p.day), rows.slice(0,65).map(r => r.localTradedAt).reverse());
    assert.equal(index.changePct, 0);
    assert.equal(index.stale, true);
  }
  for (const id of ['kospi','nasdaq']) {
    const pages = calls.filter(c => c.id === id).map(c => c.target.searchParams.get('page'));
    assert.deepEqual(pages, ['1','2','3']);
  }
});

test('두 번째 페이지가 끊기면 이미 받은 65일 자료를 짧은 그래프로 바꾸지 않는다', async () => {
  const data = await harness(undefined, true).read();
  let broken = false;
  const {read, advance} = harness((id, page) => {
    if (broken && page === 2) throw new Error('offline');
    const days = byId(data, id).points.slice().reverse().slice((page-1)*30, page*30);
    return reply(days.map(p => row(p.day, p.value)));
  });
  const initial = await read();
  broken = true;
  advance(300000);
  for (const item of (await read()).indices) {
    assert.equal(item.points.length, 65);
    assert.deepEqual(item.points, byId(initial, item.id).points);
    assert.equal(item.stale, true);
  }
});

test('데모에서는 외부 지수 조회를 시도하지 않는다', async () => {
  const {read, calls} = harness(undefined, true);
  const result = await read();
  assert.equal(calls.length, 0);
  assert.deepEqual(result.indices.map(x => x.id).sort(), ['kospi','nasdaq']);
  for (const index of result.indices) {
    assert.equal(index.points.length, 65);
    assert.ok(index.points.every(p => Number.isFinite(p.value) && p.value > 0));
    assert.ok(index.points.every((p, i, points) => i === 0 || points[i-1].day < p.day));
  }
});
