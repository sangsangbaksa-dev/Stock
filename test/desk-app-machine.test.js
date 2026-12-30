import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {machineState} from '../desk-app/web/machine.js';
import {data, parts, stationAngles} from '../desk-app/web/machine-model.js';

const snap = (over = {}) => ({mode: 'live', connection: {quotes: 'stream'}, market: {phase: 'open', day: '2026-12-30'}, analysis: {running: false},
  stop: {active: false}, pipeline: [{key: 'quotes', state: 'ok'}], portfolio: {holdings: []}, ...over});

test('시세가 확인될 때만 고리가 돈다', () => {
  assert.ok(machineState(snap()).ring > machineState(snap({connection: {quotes: 'poll'}})).ring);
  assert.ok(machineState(snap({connection: {quotes: 'poll'}})).ring > 0);
  for (const quotes of ['stale', 'off', undefined]) assert.equal(machineState(snap({connection: {quotes}})).ring, 0);
  assert.equal(machineState(snap(), 'offline').ring, 0);
  assert.equal(machineState(null).ring, 0);
});

test('긴급 정지와 연결 끊김에는 고리와 분석 빛을 모두 멈춘다', () => {
  const running = {analysis: {running: true}};
  assert.equal(machineState(snap(running)).thinking, true);
  const stopped = machineState(snap({...running, stop: {active: true}}));
  assert.deepEqual([stopped.ring, stopped.thinking], [0, false]);
  assert.match(stopped.text, /긴급 정지 중/);
  assert.equal(machineState(snap(running), 'offline').thinking, false);
  assert.deepEqual(new Set(machineState(snap(), 'offline').lamps), new Set(['idle']));
});

test('구슬은 보유 종목을 평가액순으로 12개까지 보여 준다', () => {
  const holdings = Array.from({length: 14}, (_, i) => ({symbol: String(i), name: '종목' + i, valueKrw: 1000 * i, pnlKrw: 100, avgPrice: 1000, shares: 1}));
  const beads = machineState(snap({portfolio: {holdings}})).holdings;
  assert.equal(beads.length, 12);
  assert.equal(beads[0].symbol, '13');
  assert.equal(beads[0].pnlRate, .1);
});

test('모형 데이터의 모든 구간과 색인이 범위 안에 있다', () => {
  const raw = Buffer.from(data, 'base64');
  assert.equal(stationAngles.length, 6);
  for (const [name, m] of Object.entries(parts)) {
    assert.ok(m.p % 2 === 0 && m.i % 2 === 0 && m.p + m.v * 6 <= m.a && m.a + m.v * 4 <= m.i && m.i + m.n * 2 <= raw.length, name);
    for (let i = 0; i < m.n; i++) if (raw.readUInt16LE(m.i + i * 2) >= m.v) assert.fail(name + ' 색인 초과');
  }
});

test('혼천의는 주문 동작을 부르지 않고 실패해도 화면 오류로 번지지 않는다', async () => {
  const [machine, dashboard] = await Promise.all(['machine.js', 'dashboard.js'].map(f => readFile(new URL('../desk-app/web/' + f, import.meta.url), 'utf8')));
  assert.doesNotMatch(machine, /ctx\.run|fetch\(|EventSource/);
  assert.match(dashboard, /try\{machine\?\.render\(snap\);\}catch\{machineOff\(\);\}/);
});
