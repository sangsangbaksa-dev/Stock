// Optional presentation, never an office event. This module schedules nothing.
export const officeAmbienceLabel = '휴식 연출 · 업무 기록 아님';
const sampleMs = 100;
const slotTicks = 84;
const gestureTicks = 28;
const maxIdleSignalMs = 120_000;
const disabled = Object.freeze({ pose: null, nextAt: null });
const floorRoles = [
  ['session', 'scheduled-normal', 'scheduled-urgent', 'krx-urgent-risk'],
  ['debate-triage', 'krx-debate-pro', 'krx-debate-con', 'krx-review-coordinator'],
  ['evidence-juror', 'risk-juror', 'countercase-juror', 'final-judge', 'closing-reporter'],
];
const seats = new Map(floorRoles.flatMap((roles, i) =>
  roles.map((key, index) => [key, { floor: i + 1, index, count: roles.length }])
));
const gestures = ['look', 'rise', 'stretch'];

const clamp = (n) => Math.max(0, Math.min(1, n));
const smooth = (n) => { const t = clamp(n); return t * t * (3 - 2 * t); };
const envelope = (t, edge) => smooth(t / edge) * smooth((1 - t) / edge);

// Values are adjustments to the seated visual mesh, not work status or pick targets.
// No horizontal path is assumed clear around desks, so the seat anchor is invariant.
function gesture(t, kind, sign) {
  const lift = envelope(t, .33);
  return {
    cosmetic: true, kind, xOffset: 0, zOffset: 0,
    headYaw: kind === 'look' ? sign * .30 * lift : sign * .06 * lift,
    headTilt: kind === 'stretch' ? .08 * lift : 0,
    rise: kind === 'rise' ? lift : 0,
    liftY: kind === 'rise' ? .12 * lift : 0,
    stretch: kind === 'stretch' ? .13 * lift : 0,
  };
}

// Use epoch milliseconds for both `at` and `atSignal` (not RAF time).
// While waiting, absent signals may be decorated only with explicit opt-in.
// Live observations need affirmative, fresh idle data. Imports and stale,
// stopped, or executing states must never pick up an idle animation.
// Caller consumes a single `nextAt` as a one-shot wake and clears it promptly
// on visibility/option/source changes. It must never publish these poses to logs.
export function idleFrame({
  key, floor, at, mode, status, atSignal, enabled, visible, renderable,
  paused = false, reduced = false, blocked = false, error = false,
} = {}) {
  if (enabled !== true || visible !== true || renderable !== true ||
      paused || reduced || blocked || error || !Number.isSafeInteger(at) || at < 0) return disabled;
  const seat = seats.get(key);
  if (!seat || seat.floor !== floor) return disabled;

  let until = Infinity;
  if (mode === 'waiting') {
    if (atSignal != null || (status != null && status !== 'idle')) return disabled;
  } else if (mode === 'live') {
    if (status !== 'idle' || !Number.isSafeInteger(atSignal) ||
        atSignal < 0 || atSignal > at || at - atSignal >= maxIdleSignalMs) return disabled;
    until = atSignal + maxIdleSignalMs;
  } else {
    return disabled;
  }

  const stagger = (floor - 1) * gestureTicks;
  const tick = Math.floor(at / sampleMs);
  const localTick = tick + stagger;
  const slot = Math.floor(localTick / slotTicks);
  const offset = localTick % slotTicks;
  const current = slot % seat.count;
  if (current === seat.index && offset < gestureTicks) {
    const cycle = Math.floor(slot / seat.count);
    const kind = gestures[(cycle + seat.index + floor - 1) % gestures.length];
    const sign = (seat.index + cycle) % 2 ? -1 : 1;
    return {
      pose: gesture(offset / (gestureTicks - 1), kind, sign),
      nextAt: Math.min((tick + 1) * sampleMs, until),
    };
  }

  let waitSlots = (seat.index - current + seat.count) % seat.count;
  if (waitSlots === 0) waitSlots = seat.count;
  const nextAt = (tick + waitSlots * slotTicks - offset) * sampleMs;
  return { pose: null, nextAt: nextAt < until ? nextAt : null };
}

export function idlePose(input) {
  return idleFrame(input).pose;
}
