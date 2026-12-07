import test from 'node:test';
import assert from 'node:assert/strict';
import { idleFrame, idlePose, officeAmbienceLabel } from '../public/office-ambience.js';

const base = {
  key: 'session', floor: 1, enabled: true, visible: true,
  renderable: true, at: 600, mode: 'waiting',
};
const off = { pose: null, nextAt: null };
const frame = (patch) => idleFrame({ ...base, ...patch });

test('opt-in cosmetic display is off by default and explicitly not a work record', () => {
  assert.equal(officeAmbienceLabel, '휴식 연출 · 업무 기록 아님');
  assert.deepEqual(idleFrame(), off);
  const { enabled, ...notOptedIn } = base;
  assert.deepEqual(idleFrame(notOptedIn), off);
  for (const patch of [
    { enabled: false }, { enabled: 'true' }, { visible: false },
    { renderable: false }, { paused: true }, { reduced: true },
    { blocked: true }, { error: true },
  ]) assert.deepEqual(frame(patch), off);
  assert.equal(frame({}).pose.cosmetic, true);
});

test('waiting without data never pretends to carry operational signals', () => {
  for (const mode of ['demo', 'replay', 'file', 'import', 'unknown', undefined]) {
    assert.deepEqual(frame({ mode }), off);
  }
  for (const status of ['working', 'stopped', 'walking', 'talking', 'stale', 'error']) {
    assert.deepEqual(frame({ status }), off);
    assert.deepEqual(frame({ mode: 'live', status, atSignal: 420 }), off);
  }
  assert.deepEqual(frame({ atSignal: 100, status: 'idle' }), off);
});

test('live needs an explicitly idle recent heartbeat and wakes at an active expiry', () => {
  const mode = 'live', status = 'idle';
  for (const atSignal of [null, undefined, NaN, -1, 601, '500']) {
    assert.deepEqual(frame({ mode, status, atSignal }), off);
  }
  assert.deepEqual(frame({ mode, atSignal: 420 }), off);
  assert.ok(frame({ mode, status, atSignal: 500 }).pose);
  assert.deepEqual(frame({ mode, status, at: 240_000, atSignal: 120_000 }), off);
  const at = 168_641, atSignal = at - 119_980;
  const f = frame({ mode, status, at, atSignal });
  assert.ok(f.pose);
  assert.equal(f.nextAt, at + 20);
  assert.deepEqual(frame({ mode, status, at: f.nextAt, atSignal }), off);
  assert.deepEqual(frame({ mode, status, at: 168_101, atSignal: 48_110, key: 'scheduled-urgent' }), off);
});

test('only one known seat per floor can animate, staggered and strictly stationary', () => {
  const floorRoles = [
    ['session', 'scheduled-normal', 'scheduled-urgent', 'krx-urgent-risk'],
    ['debate-triage', 'krx-debate-pro', 'krx-debate-con', 'krx-review-coordinator'],
    ['evidence-juror', 'risk-juror', 'countercase-juror', 'final-judge', 'closing-reporter'],
  ];
  const seen = new Set();
  for (let at = 0; at < 145_000; at += 100) {
    for (let i = 0; i < floorRoles.length; i++) {
      const poses = floorRoles[i].map(key => idlePose({ ...base, floor: i + 1, key, at })).filter(Boolean);
      assert.ok(poses.length <= 1);
      for (const pose of poses) {
        seen.add(pose.kind);
        assert.equal(pose.xOffset, 0);
        assert.equal(pose.zOffset, 0);
        assert.ok(Math.abs(pose.headYaw) <= .30);
        assert.ok(pose.liftY <= .12 && pose.stretch <= .13);
      }
    }
  }
  assert.deepEqual(seen, new Set(['look', 'rise', 'stretch']));
  assert.deepEqual(frame({ key: 'session', floor: 2 }), off);
  assert.deepEqual(frame({ key: 'unregistered-role' }), off);
});

test('100ms pose ticks and efficient wakes, with no movement on slot boundaries', () => {
  assert.deepEqual(idlePose(base), idlePose({ ...base, at: 699 }));
  assert.equal(frame({ at: 699 }).nextAt, 700);
  const start = frame({ at: 0 }).pose;
  const end = frame({ at: 2700 }).pose;
  assert.deepEqual(start, end);
  assert.equal(start.headYaw, 0);
  assert.deepEqual(frame({ at: 2800 }), { pose: null, nextAt: 33_600 });
  assert.deepEqual(frame({ at: 3100, key: 'scheduled-normal' }), { pose: null, nextAt: 8400 });
  assert.ok(frame({ at: 8400, key: 'scheduled-normal' }).pose);
  for (const at of [-1, NaN, Infinity, 600.01, '600']) assert.deepEqual(frame({ at }), off);
});
