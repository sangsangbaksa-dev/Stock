import test from 'node:test';
import assert from 'node:assert/strict';
import {createRepair} from '../desk-app/lib/repair.js';

const base = Date.parse('2026-12-29T09:00:00+09:00');
const at = ms => new Date(base + ms).toISOString();
const flags = {open: true, active: true, streamOpen: true, stopped: false, locked: false,
  uncertain: false, authWait: false, busy: false, accountError: false, analysisError: false};
const sample = (ms, patch) => ({...flags, now: base + ms, lastStreamAt: 0, ...patch});
function fixture() {
  const agent = createRepair();
  const step = (ms, patch) => agent.inspect(sample(ms, patch));
  const observe = (ms, patch) => {
    assert.deepEqual(step(ms, patch), {action: null});
    return agent.view();
  };
  const issue = (ms, patch) => {
    const cmd = step(ms, patch);
    assert.equal(cmd.action, 'resubscribe');
    assert.equal(agent.view().state, 'repairing');
    assert.equal(agent.view().lastAttemptAt, at(ms));
    return cmd.id;
  };
  return {...agent, step, observe, issue};
}

test('수리 기사는 열린 구독에서 무수신 1분을 관측하고 한 번만 조치를 요청한다', () => {
  const r = fixture();
  assert.equal(r.view().checkedAt, null);
  assert.equal(r.view().state, 'idle');
  assert.equal(r.observe(0).nextAt, at(60_000));
  assert.equal(r.observe(59_999).attempts, 0);
  const id = r.issue(60_000);
  assert.equal(r.observe(60_000).attempts, 1);
  assert.equal(r.complete(id + 1, true), false);
  assert.equal(r.complete(id, true), true);
  assert.equal(r.complete(id, false), false);
  assert.equal(r.view().state, 'verifying');
  assert.equal(r.view().nextAt, at(80_000));
  // 재구독 시각과 같은 체결이나 폴링 시각만으로는 복구로 분류하지 않는다.
  const stale = {lastStreamAt: base + 60_000, lastQuoteAt: base + 79_999};
  assert.equal(r.observe(79_999, stale).state, 'verifying');
  assert.equal(r.observe(80_000, stale).nextAt, at(180_000));
  assert.equal(r.view().recoveredAt, null);
  assert.equal(r.observe(179_999, stale).code, 'backoff');
  const next = r.issue(180_000, stale);
  assert.notEqual(id, next);
  assert.equal(r.complete(id, true), false);
  assert.equal(r.complete(next, false), true);
  assert.equal(r.view().code, 'failed');
  assert.equal(r.view().nextAt, at(420_000));
});

test('연속 무수신을 한 시간 재생해도 1·2·4분 간격의 세 번을 초과하지 않는다', () => {
  for (const ok of [true, false]) {
    const r = fixture(), attempts = [];
    for (let ms = 0; ms <= 3_600_000; ms += 1000) {
      const {action, id} = r.step(ms);
      if (action) {
        assert.equal(action, 'resubscribe');
        attempts.push(ms);
        r.complete(id, ok);
      }
    }
    assert.deepEqual(attempts, [60_000, 180_000, 420_000]);
    assert.equal(r.view().attempts, r.view().maxAttempts);
    assert.equal(r.view().state, 'manual');
    assert.equal(r.view().code, 'exhausted');
    assert.equal(r.view().nextAt, null);
    assert.equal(r.observe(3_601_000, {open: false}).state, 'idle');
    assert.equal(r.observe(3_602_000).code, 'exhausted');
    assert.equal(r.observe(3_603_000, {lastStreamAt: base + 3_603_000}).state, 'recovered');
  }
});

test('새 체결을 받은 뒤 끊김 없이 1분간 체결이 이어져야 시도 한도가 복원된다', () => {
  const r = fixture();
  r.observe(0);
  r.complete(r.issue(60_000), true);
  const receive = ms => r.observe(ms, {lastStreamAt: base + ms});
  assert.equal(receive(61_000).state, 'recovered');
  assert.equal(r.view().recoveredAt, at(61_000));
  assert.equal(r.observe(80_999, {lastStreamAt: base + 61_000}).attempts, 1);
  assert.equal(r.observe(81_000, {lastStreamAt: base + 61_000}).code, 'backoff');
  for (let ms = 100_000; ms < 160_000; ms += 10_000)
    assert.equal(receive(ms).state, 'recovered');
  assert.equal(r.view().attempts, 1);
  assert.equal(receive(160_000).state, 'healthy');
  assert.equal(r.view().attempts, 0);
  assert.equal(r.view().recoveredAt, at(100_000));
  assert.equal(r.observe(219_999, {lastStreamAt: base + 160_000}).nextAt, at(220_000));
  r.issue(220_000, {lastStreamAt: base + 160_000});
});

test('점검 사이 수신이 뜸한 경우 한두 번의 새 체결로 시도 횟수를 초기화하지 않는다', () => {
  const r = fixture();
  r.observe(0);
  r.complete(r.issue(60_000), false);
  for (const ms of [61_000, 81_000, 121_000, 181_000]) {
    assert.equal(r.observe(ms, {lastStreamAt: base + ms}).state, 'recovered');
    assert.equal(r.view().attempts, 1);
  }
  r.issue(241_000, {lastStreamAt: base + 181_000});
  assert.equal(r.view().attempts, 2);
});

test('정지·잠금·주문 대조·인증·계좌·분석 장애는 무수신보다 우선하며 해소 후 새로 관측한다', () => {
  for (const [field, code] of [['stopped', 'stopped'], ['locked', 'locked'], ['uncertain', 'uncertain'],
    ['authWait', 'auth'], ['accountError', 'account'], ['analysisError', 'analysis']]) {
    const r = fixture();
    r.observe(0);
    const blocked = r.observe(60_000, {[field]: true});
    assert.equal(blocked.code, code);
    assert.equal(blocked.state, 'blocked');
    assert.equal(blocked.nextAt, null);
    assert.equal(r.observe(61_000).nextAt, at(121_000));
    r.issue(121_000);
  }
  const r = fixture();
  assert.equal(r.observe(0, {stopped: true, locked: true, accountError: true, busy: true}).code, 'stopped');
  assert.equal(r.observe(1, {uncertain: true, authWait: true, analysisError: true}).code, 'uncertain');
  assert.equal(r.observe(2, {locked: true, streamOpen: false}).code, 'locked');
});

test('장외·구독 전에는 쉬고 바쁜 동안 시도 횟수를 쓰지 않는다', () => {
  const r = fixture();
  assert.equal(r.observe(0, {open: false}).code, 'closed');
  assert.equal(r.observe(90_000, {active: false}).code, 'inactive');
  assert.equal(r.observe(120_000).nextAt, at(180_000));
  assert.equal(r.observe(180_000, {busy: true}).code, 'busy');
  assert.equal(r.observe(300_000, {busy: true}).attempts, 0);
  r.issue(300_001);
});

test('닫힌 연결은 기존 재접속에 맡기고 재접속 직전의 과거 체결을 새 수신으로 오인하지 않는다', () => {
  const r = fixture();
  const down = {streamOpen: false};
  assert.equal(r.observe(0, down).code, 'reconnect');
  assert.equal(r.observe(119_999, down).nextAt, at(120_000));
  assert.equal(r.observe(120_000, down).code, 'disconnected');
  assert.equal(r.view().state, 'manual');
  assert.equal(r.observe(120_001, {lastStreamAt: base + 119_999}).state, 'waiting');
  assert.equal(r.observe(120_002, {lastStreamAt: base + 120_002}).state, 'healthy');
  assert.equal(r.view().attempts, 0);
});

test('재구독 실행 결과가 누락되거나 긴급 정지로 중단된 경우 조치 반복과 늦은 응답을 거부한다', () => {
  for (const interrupted of [true, false]) {
    const r = fixture();
    r.observe(0);
    const id = r.issue(60_000);
    if (interrupted) assert.equal(r.observe(60_001, {stopped: true}).state, 'blocked');
    else assert.equal(r.observe(79_999).state, 'repairing');
    assert.equal(r.observe(80_000).code, 'unknown');
    assert.equal(r.complete(id, true), false);
    assert.equal(r.observe(300_000).state, 'manual');
    assert.equal(r.observe(301_000, {lastStreamAt: base + 301_000}).state, 'recovered');
  }
});

test('확인 도중 잠금은 즉시 우선하고 잠금 제거를 복구 증거로 쓰지 않는다', () => {
  const r = fixture();
  r.observe(0);
  r.complete(r.issue(60_000), true);
  assert.equal(r.observe(61_000, {locked: true}).code, 'locked');
  const after = r.observe(62_000, {lastStreamAt: base + 61_000});
  assert.equal(after.code, 'backoff');
  assert.equal(after.recoveredAt, null);
  assert.equal(after.nextAt, at(180_000));
});

test('재구독 요청 결과는 명시적 성공·실패만 받아들이며 알 수 없는 응답은 반복하지 않는다', () => {
  for (const reply of [undefined, null, 1, 'private', new Error('private')]) {
    const r = fixture();
    r.observe(0);
    const id = r.issue(60_000);
    assert.equal(r.complete(id, reply), true);
    assert.equal(r.view().code, 'unknown');
    assert.equal(r.complete(id, true), false);
    assert.equal(r.observe(300_000).state, 'manual');
    assert.doesNotMatch(JSON.stringify(r.view()), /private/);
  }
});

test('시각 역행·미래 체결·잘못된 시각은 차단하고 절전 가능 구간은 재관측한다', () => {
  const r = fixture();
  r.observe(0);
  assert.equal(r.observe(50_000, {lastStreamAt: base + 49_999}).state, 'healthy');
  assert.equal(r.observe(51_000, {lastStreamAt: base + 49_998}).code, 'tickTime');
  assert.equal(r.observe(52_000, {lastStreamAt: base + 52_001}).code, 'tickTime');
  assert.equal(r.observe(50_000).code, 'clock');
  assert.equal(r.observe(53_000).nextAt, at(113_000));
  assert.equal(r.observe(353_001).nextAt, at(413_001));
  for (const broken of [undefined, null, -1, NaN, Infinity, 0.1, Number.MAX_SAFE_INTEGER, at(0)]) {
    assert.equal(r.observe(413_001, {now: broken}).code, 'clock');
    assert.equal(r.observe(413_001, {lastStreamAt: broken}).code, 'tickTime');
  }
  assert.equal(r.view().attempts, 0);
});

test('불완전한 상태 신호에서는 조치하지 않으며 진단에는 고정 문구와 시각만 보낸다', () => {
  const r = fixture();
  for (const input of [undefined, null, {}, 'private']) assert.equal(r.inspect(input).action, null);
  for (const key of Object.keys(flags)) {
    assert.equal(r.observe(60_000, {[key]: undefined}).code, 'input');
    assert.equal(r.observe(60_000, {[key]: 'private'}).code, 'input');
  }
  assert.equal(r.inspect(Object.freeze(sample(60_000, {message: 'private', authWait: true}))).action, null);
  const publicView = r.view();
  assert.deepEqual(Object.keys(publicView).sort(), ['attempts', 'checkedAt', 'code', 'detail',
    'lastAttemptAt', 'maxAttempts', 'nextAt', 'recoveredAt', 'state']);
  assert.doesNotMatch(JSON.stringify(publicView), /private/);
  publicView.state = 'healthy';
  assert.equal(r.view().state, 'blocked');
  assert.equal(createRepair().view().state, 'idle');
});
