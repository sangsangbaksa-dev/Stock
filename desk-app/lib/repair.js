// 실행 중인 엔진의 시세 구독만 진단한다. 네트워크·파일·주문 함수는 받지 않는다.
const QUIET_MS = 20_000, STABLE_MS = 60_000, DISCONNECT_MS = 120_000, GAP_MS = 300_000;
const DELAYS = [60_000, 120_000, 240_000];
const FLAGS = ['open', 'active', 'streamOpen', 'stopped', 'locked', 'uncertain',
  'authWait', 'busy', 'accountError', 'analysisError'];
const NONE = Object.freeze({action: null});
const validTime = t => Number.isSafeInteger(t) && t >= 0 && t <= 8.64e15 - GAP_MS;
const iso = t => t === null ? null : new Date(t).toISOString();

export function createRepair() {
  let report = {state: 'idle', code: 'starting', detail: '첫 점검을 기다립니다.', nextAt: null};
  let checkedAt = null, lastAttemptAt = null, recoveredAt = null;
  let watching = null, disconnected = null, tickFloor = 0, lastTick = 0, stableFrom = null;
  let attempts = 0, serial = 0, pending = null, outcome = null;

  function view() {
    return {...report, attempts, maxAttempts: DELAYS.length, checkedAt: iso(checkedAt),
      lastAttemptAt: iso(lastAttemptAt), recoveredAt: iso(recoveredAt)};
  }

  function show(state, code, detail, next = null) {
    report = {state, code, detail, nextAt: iso(next)};
    return NONE;
  }

  // 정지·장 전환·절전 복귀를 수신 장애 시간에 합산하지 않는다.
  // 조치 결과가 돌아오지 않았으면 새 체결로 확인할 때까지 중복 조치를 금한다.
  function interrupt() {
    watching = stableFrom = disconnected = null;
    tickFloor = checkedAt ?? 0;
    lastTick = 0;
    if (pending !== null) {
      pending = null;
      outcome = 'unknown';
    } else if (outcome === 'sent') outcome = null;
  }

  function block(code, detail) {
    interrupt();
    return show('blocked', code, detail);
  }

  function nextAttempt() {
    const observed = Math.max(watching, lastTick) + DELAYS[0];
    return attempts ? Math.max(observed, lastAttemptAt + DELAYS[attempts]) : observed;
  }

  function waiting() {
    if (outcome === 'unknown')
      return show('manual', 'unknown', '재구독 결과가 불명확합니다. 추가 요청 없이 새 시세를 기다립니다.');
    if (attempts >= DELAYS.length)
      return show('manual', 'exhausted', '재구독 한도에 도달했습니다. 거래 여부와 시세 연결을 확인하세요.');
    const next = nextAttempt();
    if (outcome === 'failed')
      return show('waiting', 'failed', '재구독 요청이 실패했습니다. 다음 점검을 기다립니다.', next);
    return show('waiting', attempts ? 'backoff' : 'observing',
      attempts ? '새 체결이 없어 재구독 간격을 두고 있습니다.' : '실시간 체결을 기다립니다. 거래가 뜸할 수도 있습니다.', next);
  }

  // 요청을 보냈다는 사실과 실제 시세 수신을 구분한다. 같은 요청은 한 번만 처리한다.
  function complete(id, ok) {
    if (pending === null || id !== pending) return false;
    pending = null;
    outcome = ok === true ? 'sent' : ok === false ? 'failed' : 'unknown';
    if (outcome === 'sent')
      show('verifying', 'verifying', '재구독을 요청했습니다. 새 체결 수신을 확인합니다.', lastAttemptAt + QUIET_MS);
    else waiting();
    return true;
  }

  function inspect(sample) {
    if (!validTime(sample?.now) || checkedAt !== null && sample.now < checkedAt)
      return block('clock', '점검 시각을 확인할 수 없습니다. 시스템 시간을 확인하세요.');
    const {now, lastStreamAt: tick} = sample;
    const gap = checkedAt !== null && now - checkedAt > GAP_MS;
    checkedAt = now;
    if (gap) interrupt();
    if (FLAGS.some(k => !Object.hasOwn(sample, k) || typeof sample[k] !== 'boolean'))
      return block('input', '점검 정보가 부족해 자동 수리를 보류합니다.');
    if (sample.stopped) return block('stopped', '긴급 정지 중입니다. 자동 수리를 중단합니다.');
    if (sample.locked) return block('locked', '앱 잠금 원인을 확인하세요. 잠금은 그대로 유지합니다.');
    if (sample.uncertain) return block('uncertain', '미확인 주문이 있습니다. 증권사 내역과 대조하세요.');
    if (sample.authWait) return block('auth', '증권사 인증 대기 중입니다. 자동으로 인증하지 않습니다.');
    if (sample.accountError) return block('account', '계좌 조회 오류를 확인하세요. 자동 수리를 보류합니다.');
    if (sample.analysisError) return block('analysis', '분석 오류를 확인하세요. 분석을 다시 실행하지 않습니다.');
    if (!sample.open || !sample.active) {
      interrupt();
      return sample.open ? show('idle', 'inactive', '시세 구독 시작을 기다립니다.') :
        show('idle', 'closed', '연속매매 시간에 시세 구독을 점검합니다.');
    }
    if (!sample.streamOpen) {
      const since = disconnected ?? now;
      interrupt();
      disconnected = since;
      return now - since < DISCONNECT_MS ?
        show('waiting', 'reconnect', '기존 시세 연결의 재접속을 기다립니다.', since + DISCONNECT_MS) :
        show('manual', 'disconnected', '시세 연결이 돌아오지 않았습니다. 네트워크와 증권사 상태를 확인하세요.');
    }
    disconnected = null;
    if (!validTime(tick) || tick > now || tick < lastTick)
      return block('tickTime', '체결 수신 시각을 확인할 수 없어 자동 수리를 보류합니다.');
    watching ??= now;
    // REST 조회 성공, 끊기기 전 체결, 같은 체결의 반복은 복구 증거가 아니다.
    const fresh = tick > Math.max(tickFloor, lastAttemptAt ?? 0) && now - tick < QUIET_MS;
    if (fresh && attempts && (stableFrom === null || tick - lastTick >= QUIET_MS))
      stableFrom = recoveredAt = tick;
    lastTick = tick;
    if (fresh) {
      pending = outcome = null;
      if (attempts && tick - stableFrom < STABLE_MS)
        return show('recovered', 'receiving', '새 체결을 받았습니다. 1분간 안정적인 수신을 확인합니다.');
      attempts = 0;
      return show('healthy', 'stream', '실시간 시세를 수신하고 있습니다.');
    }
    stableFrom = null;
    if (pending !== null && now - lastAttemptAt >= QUIET_MS) {
      pending = null;
      outcome = 'unknown';
    }
    if (pending !== null || outcome === 'sent' && now - lastAttemptAt < QUIET_MS) return NONE;
    if (outcome === 'unknown' || attempts >= DELAYS.length) return waiting();
    if (sample.busy) return show('waiting', 'busy', '다른 작업이 끝날 때까지 구독을 유지합니다.');
    if (now < nextAttempt()) return waiting();

    pending = ++serial;
    attempts++;
    lastAttemptAt = now;
    show('repairing', 'resubscribe', '열린 연결에서 시세 구독을 갱신합니다.', now + QUIET_MS);
    return {action: 'resubscribe', id: pending};
  }

  return Object.freeze({inspect, complete, view});
}
