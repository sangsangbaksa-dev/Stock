// 합성 주문과 이벤트만 사용한다. 결과 표시는 과거의 경고와 주문 원장을 바꾸지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {orderResolution} from '../desk-app/lib/order-resolution.js';

const id = '11b78d5c-786e-42d9-9707-49660a181001';
const otherId = '1757a94c-8a14-4b92-b726-53be45cf2002';
const warning = Object.freeze({
  stage: 'order', level: 'block', at: '2026-12-28T23:21:34.990Z',
  message: '현대차 주문 결과를 확인하지 못했습니다. 재전송하지 않습니다.',
});
const order = Object.freeze({
  id, day: '2026-12-29', time: '08:21:34', symbol: '005380', name: '현대차',
  side: 'buy', shares: 17, price: 200000, source: 'app', route: 'SOR',
  orderNo: '0000001234', status: 'filled', filled: 17, filledAmount: 3400000,
  createdAt: '2026-12-28T23:21:34.005Z', updatedAt: '2026-12-28T23:22:11.000Z',
});
const cancelled = {...order, id: otherId, orderNo: '0000005678', status: 'cancelled', filled: 0, filledAmount: 0};
const current = {
  ...warning, orderId: id, at: '2026-12-28T23:22:05.000Z',
  message: '현대차 · 응답 수신 실패 · 증권사 내역 확인 전 재전송 금지',
};

test('이전 경고의 UTC 일자를 한국 날짜와 시분초로 바꿔 체결 결과를 표시한다', () => {
  const rows = Object.freeze([order]);
  const result = orderResolution(warning, rows);
  assert.match(result, /체결/);
  assert.match(result, /17\s*주/);
  assert.equal(orderResolution({...warning, at: '2026-12-29T08:21:34.000+09:00'}, rows), result);
  assert.equal(orderResolution(warning, rows), result);
});

test('전량 취소와 일부 체결 뒤 취소를 구분해 해당 수량을 표시한다', () => {
  const all = orderResolution(warning, [cancelled]);
  assert.match(all, /취소/);
  assert.match(all, /17\s*주/);
  const part = orderResolution(warning, [
    {...order, status: 'partial-cancelled', filled: 5, filledAmount: 1000000},
  ]);
  assert.match(part, /체결/);
  assert.match(part, /취소/);
  assert.match(part, /5\s*주/);
  assert.match(part, /12\s*주/);
});

test('1초 미만 차이도 시분초 경계를 넘으면 이전 경고에 연결하지 않는다', () => {
  const following = {...order, time: '08:21:35', createdAt: '2026-12-28T23:21:35.001Z'};
  assert.equal(orderResolution(warning, [following]), null);
  const earlier = {...warning, at: '2026-12-28T23:21:33.999Z'};
  assert.equal(orderResolution(earlier, [order]), null);
});

test('다른 날짜와 이름, 비슷한 우선주 이름은 이전 경고의 같은 주문으로 취급하지 않는다', () => {
  const otherDay = {...order, day: '2026-12-28', createdAt: '2026-12-27T23:21:34.005Z'};
  const preferred = {...order, name: '현대차우', symbol: '005385'};
  assert.equal(orderResolution(warning, [otherDay, preferred]), null);
  assert.equal(orderResolution({...warning, message: warning.message.replace('현대차', '현대차우')}, [order]), null);
  assert.match(orderResolution(warning, [otherDay, preferred, order]), /체결/);
});

test('같은 초·같은 이름의 후보가 둘이면 한 주문만 확정됐어도 추정하지 않는다', () => {
  for (const second of [cancelled, {...cancelled, orderNo: null, status: 'unconfirmed'}]) {
    assert.equal(orderResolution(warning, [order, second]), null);
    assert.equal(orderResolution(warning, [second, order]), null);
  }
});

test('명시된 주문 ID로 같은 초에 들어간 같은 종목의 두 주문을 구분한다', () => {
  const first = orderResolution({...warning, orderId: id}, [cancelled, order]);
  const second = orderResolution({...warning, orderId: otherId}, [order, cancelled]);
  assert.match(first, /체결/);
  assert.match(second, /취소/);
  assert.notEqual(first, second);
});

test('새 경고는 응답이 늦어도 고유 ID와 같은 한국 거래일·종목명이 맞으면 원장과 연결한다', () => {
  assert.match(orderResolution(current, [cancelled, order]), /17\s*주.*체결/);
  const {orderId, ...noId} = current;
  assert.equal(orderResolution(noId, [order]), null);
  assert.equal(orderResolution(current, [order, {...cancelled, id: orderId}]), null);
  assert.equal(orderResolution({...current, at: '2026-12-29T15:00:00.000Z'}, [order]), null);
  assert.equal(orderResolution(current, [{...order, name: '현대차우'}]), null);
  assert.equal(orderResolution({...current, message: '현대차 주문을 접수했습니다.'}, [order]), null);
});

test('이벤트에 명시된 주문 ID를 찾지 못하면 이름·시각으로 대체하지 않는다', () => {
  for (const orderId of [otherId, '', null, 12, undefined])
    assert.equal(orderResolution({...warning, orderId}, [order]), null);
});

test('주문번호가 없는 주문과 수동 잠금 해제는 체결·취소 확인으로 표시하지 않는다', () => {
  for (const orderNo of [null, undefined, '', '0000000000', 'abc', '-1', '1.2']) {
    assert.equal(orderResolution(warning, [{...order, orderNo}]), null);
    assert.equal(orderResolution(warning, [{...cancelled, orderNo, released: true}]), null);
  }
});

test('주수와 결과가 모순되면 상태명만 보고 체결 또는 취소로 표시하지 않는다', () => {
  const mismatches = [
    {...order, shares: 0, filled: 0}, {...order, filled: 16}, {...order, filled: 18},
    {...order, filled: 17.1}, {...order, filled: '17'}, {...cancelled, filled: 1},
    {...order, status: 'partial-cancelled'}, {...cancelled, status: 'partial-cancelled'},
    {...order, status: 'partial-cancelled', filled: -1},
  ];
  for (const row of mismatches) assert.equal(orderResolution(warning, [row]), null);
});

test('미확정·진행 중·거절 상태는 주문번호가 있어도 결과를 덧붙이지 않는다', () => {
  for (const status of ['sending', 'unconfirmed', 'accepted', 'open', 'partial', 'rejected', 'unknown']) {
    const row = {...order, status, filled: status === 'partial' ? 5 : 0};
    assert.equal(orderResolution(warning, [row]), null, status);
    assert.equal(orderResolution({...warning, orderId: id}, [row]), null, status);
  }
});

test('관련 없는 단계·일반 알림·잘못된 시각이나 빈 원장에는 결과를 표시하지 않는다', () => {
  for (const event of [
    {...warning, stage: 'analysis'}, {...warning, stage: 'fill'},
    {...warning, message: '현대차 주문을 접수했습니다.'},
    {...warning, message: '현대차 결과 불명 주문을 증권사 내역에서 확인했습니다.'},
    {...warning, at: 'invalid'},
  ]) assert.equal(orderResolution(event, [order]), null);
  assert.equal(orderResolution(warning, []), null);
  assert.equal(orderResolution(null, [order]), null);
  assert.equal(orderResolution(warning, null), null);
  assert.equal(orderResolution(warning, [null]), null);
});

test('엔진이 100번째 경고까지 결과를 표시하되 저장된 경고·주문 원문은 보존한다', async t => {
  const {createEngine} = await import('../desk-app/lib/engine.js');
  const {createFakeKis} = await import('../desk-app/lib/kis-fake.js');
  const root = await mkdtemp(join(tmpdir(), 'desk-order-resolution-'));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 5}));
  const clock = () => new Date('2026-12-29T21:00:00+09:00');
  const kis = createFakeKis({clock});
  const state = {version: 1, accountHash: null, key: null, orders: [order], used: [id],
    stop: {active: false}, auto: {paper: false, prepare: false, intervalMin: 15}};
  const recent = Array.from({length: 98}, (_, i) => ({
    at: clock().toISOString(), stage: 'analysis', level: 'info', message: '가상 회차 ' + i,
  }));
  const history = {judgements: [], equity: [], events: [...recent, current, warning]};
  const ledger = join(root, 'state.json'), log = join(root, 'history.json');
  await writeFile(ledger, JSON.stringify(state));
  await writeFile(log, JSON.stringify(history));
  const engine = await createEngine({root, folder: join(root, 'kr'), demo: true, kis, clock, universe: kis.universe});
  try {
    const {events} = engine.snapshot();
    assert.equal(events.length, 100);
    assert.equal(events[0].resolution, undefined);
    for (const i of [98, 99]) {
      assert.equal(events[i].message, history.events[i].message);
      assert.match(events[i].resolution, /17\s*주.*체결/);
      assert.equal(events[i].orderId, undefined);
    }
  } finally { await engine.close(); }
  assert.deepEqual(JSON.parse(await readFile(log, 'utf8')).events, history.events);
  assert.deepEqual(JSON.parse(await readFile(ledger, 'utf8')), state);
  assert.equal(kis.posts, 0);
});
