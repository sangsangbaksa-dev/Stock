// 합성 시각·계좌·모델·패스키만 사용한다. 승인기의 전송 대기 여부까지만 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createEngine} from '../desk-app/lib/engine.js';
import {createFakeKis} from '../desk-app/lib/kis-fake.js';
import {approvals} from '../lib/stock-desk-auth.js';
import {risingBars} from './fixtures/desk-app-signals.js';

const tonight = '2026-12-29', tomorrow = '2026-12-30';
const at = (day, time) => Date.parse(day + 'T' + time + '+09:00');
const response = {id: 'demo-passkey'};

async function setup(t, {day = tonight, time = '21:00:00'} = {}) {
  const home = await mkdtemp(join(tmpdir(), 'desk-next-day-'));
  const root = join(home, 'state'), folder = join(home, 'kr');
  let now = at(day, time), engine, requests = 0;
  const clock = () => new Date(now);
  const flags = {watcher: true, offline: false, holiday: false, verifications: 0, reads: [], days: []};
  const fake = createFakeKis({clock});
  const kis = {
    ...fake, dailyBars: risingBars(fake.dailyBars),
    async balance() {
      flags.reads.push(now);
      const duringRead = flags.duringRead;
      delete flags.duringRead;
      await duringRead?.();
      if (flags.offline) throw Error('가상 계좌 조회 중단');
      return fake.balance();
    },
    async isTradingDay(date, {refresh = false} = {}) {
      flags.days.push({date, refresh, at: now});
      if (flags.calendarOffline) throw Error('가상 거래일 조회 중단');
      return !flags.holiday && fake.isTradingDay(date);
    },
    async request() { requests++; throw Error('주문 전송 금지'); },
  };
  const options = async () => ({challenge: 'demo-challenge'});
  const adapter = {
    generateRegistrationOptions: options, generateAuthenticationOptions: options,
    verifyRegistrationResponse: async () => ({verified: true, registrationInfo: {
      credential: {id: response.id, publicKey: Buffer.from('demo'), counter: 0}}}),
    async verifyAuthenticationResponse({credential}) {
      flags.verifications++;
      await flags.duringVerify?.();
      return {verified: true, authenticationInfo: {newCounter: credential.counter + 1}};
    },
  };
  const open = () => createEngine({
    root, folder, kis, demo: true, clock, universe: fake.universe, monotonic: () => now,
    approvals: approvals(adapter, () => now), watcherConnected: () => flags.watcher,
    astra: async rows => {
      const pick = rows.find(r => !r.held && r.eligible);
      return rows.map(r => ({action: r === pick ? 'buy' : 'hold', reason: '가상 후보'}));
    },
  });
  t.after(async () => {
    await engine?.close();
    await rm(home, {recursive: true, force: true, maxRetries: 5});
    assert.equal(requests, 0);
    assert.equal(fake.posts, 0);
  });
  await mkdir(folder);
  engine = await open();
  const run = (name, data) => engine.action(name, data);
  const snap = () => engine.snapshot();
  const set = (time, date = tomorrow) => { now = at(date, time); };
  const step = async (time, date) => { set(time, date); await engine.tick(); return snap(); };
  const reserve = async () => {
    const {id} = await run('daily.options', {day: tomorrow});
    await run('daily.verify', {id, response});
    assert.equal(snap().daily.next?.reserved, true);
    assert.equal(snap().daily.active, false);
    assert.equal(engine.autoSnapshot().daily.next?.reserved, true);
    assert.equal(engine.autoSnapshot().daily.ready, false);
  };
  const restart = async () => { await engine.close(); engine = await open(); };
  await run('refresh');
  await run('enroll.options');
  await run('enroll.verify', {response});
  await run('auto', {paper: true, prepare: true, intervalMin: 15});
  return {run, snap, flags, folder, set, step, reserve, restart, auto: () => engine.autoSnapshot()};
}

test('20시부터 명시한 내일 하루만 승인 가능하며 오늘은 허용하지 않는다', async t => {
  const {run, snap, set, reserve, flags} = await setup(t, {time: '19:59:59'});
  assert.ok(!snap().daily.next?.canStart);
  await assert.rejects(run('daily.options', {day: tomorrow}), {code: 'blocked'});
  set('20:00:00', tonight);
  const next = snap().daily.next;
  assert.equal(next.day, tomorrow);
  assert.equal(next.until, new Date(at(tomorrow, '20:00:00')).toISOString());
  assert.equal(next.canStart, true);
  assert.equal(next.reserved, false);
  for (const data of [{}, {day: tonight}, {day: '2026-12-31'}, {day: '20261230'}])
    await assert.rejects(run('daily.options', data), {code: 'blocked'});
  await reserve();
  assert.equal(snap().daily.next.canStart, false);
  await assert.rejects(run('daily.options', {day: tomorrow}), {code: 'blocked'});
  assert.equal(flags.verifications, 1);
});

test('자정을 넘긴 인증 중에는 어제 선택한 날짜로 새 승인을 만들 수 없다', async t => {
  const {run, set, snap} = await setup(t, {time: '23:59:50'});
  const {id} = await run('daily.options', {day: tomorrow});
  set('00:00:01');
  await assert.rejects(run('daily.verify', {id, response}), {code: 'changed'});
  assert.ok(!snap().daily.next?.reserved);
  assert.equal(snap().daily.active, false);
});

test('금요일 밤에 주말 또는 다음 월요일로 예약을 넘기지 않는다', async t => {
  const {run, snap} = await setup(t, {day: '2026-12-18'});
  assert.ok(!snap().daily.next?.canStart);
  for (const day of ['2026-12-19', '2026-12-21'])
    await assert.rejects(run('daily.options', {day}), {code: 'blocked'});
});

test('승인기 미연결이면 예약을 시작하거나 인증을 완료할 수 없다', async t => {
  const {run, snap, flags} = await setup(t);
  flags.watcher = false;
  assert.equal(snap().daily.next.canStart, false);
  assert.ok(snap().daily.next.reason);
  await assert.rejects(run('daily.options', {day: tomorrow}), {code: 'blocked'});
  flags.watcher = true;
  const {id} = await run('daily.options', {day: tomorrow});
  flags.duringVerify = () => { flags.watcher = false; };
  await assert.rejects(run('daily.verify', {id, response}), {code: 'changed'});
  flags.watcher = true;
  await assert.rejects(run('daily.verify', {id, response}), {code: 'auth'});
  assert.equal(snap().daily.next.reserved, false);
  assert.equal(snap().daily.active, false);
});

test('승인기 연결이 07:59:59에 돌아오면 당일 잔고를 다시 확인한 후에만 활성화한다', async t => {
  const {reserve, step, flags, auto} = await setup(t);
  await reserve();
  flags.watcher = false;
  await step('07:30:00');
  assert.equal(auto().daily.active, false);
  assert.equal(auto().daily.next?.reserved, true);
  flags.watcher = true;
  const start = await step('07:59:59');
  assert.ok(flags.reads.includes(at(tomorrow, '07:59:59')));
  assert.equal(start.daily.active, true);
  assert.equal(start.daily.ready, false);
  assert.equal(flags.verifications, 1);
});

test('아침 잔고 조회가 한 차례 실패해도 08시 전 재확인 성공 시 활성화한다', async t => {
  const {reserve, step, flags, auto} = await setup(t);
  await reserve();
  flags.offline = true;
  const failure = await step('07:30:00');
  assert.equal(failure.daily.active, false);
  assert.equal(failure.daily.next?.reserved, true);
  flags.offline = false;
  const recovered = await step('07:31:00');
  assert.ok(flags.reads.includes(at(tomorrow, '07:31:00')));
  assert.equal(recovered.daily.active, true);
  assert.equal(auto().daily.ready, false);
  assert.equal(flags.verifications, 1);
});

test('07:29 개장 응답이 있어도 07:30 휴장 응답을 반영해 사전 예약과 당일 승인을 모두 차단한다', async t => {
  const {reserve, step, flags, run} = await setup(t);
  await reserve();
  await step('07:29:00');
  assert.ok(flags.days.some(x => x.date === tomorrow && !x.refresh));
  flags.holiday = true;
  const s = await step('07:30:00');
  assert.ok(flags.days.some(x => x.date === tomorrow && x.refresh && x.at >= at(tomorrow, '07:30:00')));
  assert.equal(s.daily.active, false);
  assert.equal(s.daily.canStart, false);
  assert.equal(s.market.phase, 'holiday');
  await assert.rejects(run('daily.options'), {code: 'blocked'});
  assert.ok(!s.daily.next?.reserved);
  flags.holiday = false;
  assert.equal((await step('07:45:00')).daily.active, false);
});

test('자정 개장 응답만으로 활성화하지 않고 아침 거래일 재조회 성공을 기다린다', async t => {
  const {reserve, step, flags} = await setup(t);
  await reserve();
  await step('00:00:01');
  flags.calendarOffline = true;
  const s = await step('07:30:00');
  assert.equal(s.daily.active, false);
  assert.equal(s.daily.next?.reserved, true);
  flags.calendarOffline = false;
  const recovered = await step('07:31:00');
  assert.ok(flags.days.some(x => x.date === tomorrow && x.refresh && x.at === at(tomorrow, '07:31:00')));
  assert.equal(recovered.daily.active, true);
  assert.equal(recovered.daily.ready, false);
});

for (const [label, interrupt] of [
  ['예약 취소', c => c.run('daily.cancel', {})],
  ['긴급 정지', c => c.run('stop')],
  ['승인기 연결 해제', c => { c.flags.watcher = false; }],
  ['08시 도달', c => c.set('08:00:00')],
]) test('아침 계좌 조회 중 조건이 바뀌면 활성화하지 않는다 · ' + label, async t => {
  const c = await setup(t);
  await c.reserve();
  // 조회 요청은 출발했지만 응답이 오기 전인 상태에서만 중간 동작을 수행한다.
  const started = Promise.withResolvers(), reply = Promise.withResolvers();
  c.flags.duringRead = () => { started.resolve(true); return reply.promise; };
  const pending = c.step('07:59:59');
  try {
    assert.equal(await Promise.race([started.promise, pending.then(() => false)]), true);
    assert.equal(c.auto().daily.active, false);
    await interrupt(c);
  } finally {
    reply.resolve();
    await pending;
  }
  assert.ok(c.flags.reads.includes(at(tomorrow, '07:59:59')));
  assert.equal(c.auto().daily.active, false);
  assert.equal(c.auto().daily.ready, false);
  assert.ok(!(await c.step('08:00:05')).daily.next?.reserved);
  assert.equal(c.auto().daily.active, false);
});

test('밤의 인증 1회만 사용하고 당일 계좌와 거래일 확인을 거친 새 정기 회차만 대기한다', async t => {
  const {run, step, flags, reserve, auto} = await setup(t);
  await reserve();
  for (const time of ['00:00:01', '07:29:59']) {
    const s = await step(time);
    assert.equal(s.daily.next?.reserved, true);
    assert.equal(s.daily.active, false);
    assert.equal(auto().daily.ready, false);
  }
  await step('07:30:00');
  const morning = await step('07:30:05');
  assert.ok(flags.days.some(x => x.date === tomorrow && x.refresh && x.at >= at(tomorrow, '07:30:00')));
  assert.ok(flags.reads.some(ms => ms >= at(tomorrow, '07:30:00')));
  assert.equal(morning.daily.active, true);
  assert.ok(!morning.daily.next?.reserved);
  assert.equal(morning.daily.until, new Date(at(tomorrow, '20:00:00')).toISOString());
  assert.equal(morning.daily.ready, false);
  assert.equal((await step('07:45:00')).analysis.reference, true);
  const s = await step('09:00:00');
  assert.equal(s.daily.ready, true);
  assert.deepEqual(auto().batch, s.batch);
  assert.equal(s.batch.day, tomorrow);
  assert.equal(s.batch.at, s.analysis.at);
  await run('analyze');
  assert.equal(auto().daily.ready, false);
  assert.equal((await step('09:15:00')).daily.ready, true);
  assert.equal((await step('20:00:00')).daily.active, false);
  assert.equal(auto().daily.ready, false);
  assert.equal(flags.verifications, 1);
});

for (const [label, change] of [
  ['취소', c => c.run('daily.cancel', {})],
  ['엔진 재시작', c => c.restart()],
  ['긴급 정지', c => c.run('stop')],
  ['운용 간격 변경', c => c.run('auto', {intervalMin: 30})],
  ['주문서 준비 해제', c => c.run('auto', {prepare: false})],
  ['정지 파일', async c => {
    await writeFile(join(c.folder, 'KIS.STOP'), 'test');
    await c.step('21:05:00', tonight);
  }],
]) test('사전 승인 폐기 · ' + label, async t => {
  const c = await setup(t);
  await c.reserve();
  await change(c);
  assert.ok(!c.snap().daily.next?.reserved);
  await c.step('07:30:00');
  assert.equal((await c.step('07:45:00')).daily.active, false);
  assert.equal(c.auto().daily.ready, false);
});

for (const [label, block] of [
  ['승인기 미연결', flags => { flags.watcher = false; }],
  ['계좌 조회 실패', flags => { flags.offline = true; }],
  ['휴장', flags => { flags.holiday = true; }],
]) test('아침 확인 실패 시 08시 이후 뒤늦게 활성화하지 않는다 · ' + label, async t => {
  const {reserve, step, flags, auto} = await setup(t);
  await reserve();
  block(flags);
  for (const time of ['07:30:00', '07:45:00', '07:59:59']) {
    assert.equal((await step(time)).daily.active, false);
    assert.equal(auto().daily.ready, false);
  }
  Object.assign(flags, {watcher: true, offline: false, holiday: false});
  const cutoff = await step('08:00:00');
  assert.ok(!cutoff.daily.next?.reserved);
  assert.equal(cutoff.daily.active, false);
  assert.equal((await step('09:00:00')).daily.active, false);
  assert.equal(auto().daily.ready, false);
});
