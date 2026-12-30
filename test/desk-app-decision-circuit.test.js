import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionCircuit, reviewDecision} from '../desk-app/lib/decision-circuit.js';
import {buildPrompt, validateAnswer} from '../desk-app/lib/astra.js';

const base = Object.freeze({
  id: 0, held: false, eligible: true, trend5: 100, trend20: 200,
  vol5Bps: 150, vol20Bps: 200, newsCount: 0, highRisk: 0, conflict: false
});
const draft = Object.freeze({action: 'buy', reason: '완료 일봉의 상승 흐름이 이어졌습니다.'});
const run = change => decisionCircuit({...base, ...change}, draft);

test('세 검토자가 같은 초안을 읽고 모두 응답한다. 주의가 있어도 Astra의 매수를 유지한다', () => {
  const review = decisionCircuit(base, draft);
  assert.equal(review.modelAction, 'buy');
  assert.equal(review.modelReason, draft.reason);
  assert.equal(review.action, 'buy');
  assert.equal(review.reason, draft.reason);
  assert.deepEqual(review.checks.map(c => c.key), ['evidence', 'cost', 'risk']);
  assert.deepEqual(review.checks.map(c => c.state), ['pass', 'pass', 'pass']);
  assert.equal(reviewDecision(base, draft), draft);
  const warned = run({newsCount: null, trend5: 10, conflict: true});
  assert.equal(warned.action, 'buy');
  assert.equal(warned.reason, draft.reason);
  assert.deepEqual(warned.checks.map(c => c.state), ['warn', 'warn', 'warn']);
  assert.match(warned.checks[0].detail, /제목/);
  assert.match(warned.checks[1].detail, /60bp/);
  assert.match(warned.checks[2].detail, /상충/);
});

test('일봉 수익률이 없거나 잘못되면 보류하고, 추세·변동성·뉴스는 주의로만 남긴다', () => {
  for (const value of [null, undefined, NaN, Infinity, '20', -1, 0.1, Number.MAX_SAFE_INTEGER + 1]) {
    // 하락 수익률은 올바른 입력이다. 나머지는 읽을 수 없는 값이다.
    if (value !== -1) for (const key of ['trend5', 'trend20'])
      assert.equal(run({[key]: value}).action, 'hold', key + '=' + String(value));
    for (const [key, check] of [['vol5Bps', 2], ['vol20Bps', 2], ['newsCount', 0]]) {
      const review = run({[key]: value});
      assert.equal(review.action, 'buy', key + '=' + String(value));
      assert.equal(review.checks[check].state, 'warn', key + '=' + String(value));
    }
  }
  assert.equal(run({trend5: 61, trend20: 61}).action, 'buy');
  for (const key of ['trend5', 'trend20']) {
    assert.equal(run({[key]: 60}).checks[1].state, 'warn');
    assert.equal(run({[key]: 59}).action, 'buy');
    for (const value of [0, -1, -500]) {
      assert.equal(run({[key]: value}).action, 'buy');
      assert.equal(run({[key]: value}).checks[0].state, 'warn');
    }
  }
  assert.equal(run({historyGap: true}).action, 'hold');
  const risk = change => { const r = run(change); assert.equal(r.action, 'buy'); return r.checks[2].state; };
  assert.equal(risk({vol5Bps: 300}), 'warn');
  assert.equal(risk({vol5Bps: 299}), 'pass');
  assert.equal(risk({vol5Bps: 300, vol20Bps: 201}), 'pass');
  assert.equal(risk({highRisk: 1}), 'warn');
  assert.equal(risk({conflict: true}), 'warn');
  assert.equal(run({sameDayLocked: true}).action, 'hold');
});

test('초안 방향을 변경하지 않고 당일 반대매매만 양쪽 모두 차단한다', () => {
  let cases = 0;
  for (const action of ['hold', 'buy', 'sell']) for (const sameDayLocked of [true, false])
    for (const trend5 of [-100, 0, 60, 120, null]) for (const trend20 of [-100, 0, 60, 120, null])
      for (const vol5Bps of [0, 100, 300, null]) for (const highRisk of [0, 1]) {
        const row = {...base, trend5, trend20, vol5Bps, highRisk, sameDayLocked,
          held: action === 'sell', eligible: action === 'buy'};
        const d = {...draft, action};
        const checked = decisionCircuit(row, d);
        assert.ok(checked.action === action || checked.action === 'hold');
        assert.equal(checked.checks.length, 3);
        if (sameDayLocked) assert.equal(checked.action, 'hold');
        else if (action !== 'buy') assert.equal(checked.action, action);
        else assert.equal(checked.action, trend5 === null || trend20 === null ? 'hold' : 'buy');
        if (checked.action === 'buy') assert.ok(checked.checks.every(c => ['pass', 'warn'].includes(c.state)));
        assert.equal(reviewDecision(row, d).action, checked.action);
        cases++;
      }
  assert.equal(cases, 1200);
});

test('모델로 전달하는 지표와 회로 공개 필드에 식별 정보와 제목 원문을 섞지 않는다', () => {
  const row = {...base, title: '투자 원문', symbol: '999990', name: '가상회사', account: '가상계좌',
    trend60: {raw: '비공개 맥락'}, newsSources: '가상매체', cashKrw: 987654321};
  const prompt = buildPrompt([row]);
  assert.match(prompt, /60bp/);
  assert.match(prompt, /not expected returns/);
  for (const text of [prompt, JSON.stringify(decisionCircuit(row, draft))])
    assert.doesNotMatch(text, /투자 원문|999990|가상회사|가상계좌|비공개 맥락|가상매체|987654321/);
  assert.throws(() => buildPrompt([row, row]), /식별자/);
  assert.throws(() => buildPrompt([{...row, id: 12345678}]), /식별자/);
  assert.throws(() => validateAnswer([row], [{id: 1, ...draft}]), /규칙/);
});
