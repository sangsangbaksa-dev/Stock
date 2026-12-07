import test from 'node:test';
import assert from 'node:assert/strict';
import { measureKrxExecutionShortfall as measure } from '../lib/krx-execution-shortfall.js';

const decisionAt = '2026-12-07T00:00:00.000Z';
const evaluationAt = '2026-12-07T06:30:00.000Z';
const decision = { at: decisionAt, priceWon: 10_000, quantity: 100 };
const evaluation = { at: evaluationAt, markPriceWon: 10_500 };
const fill = { at: '2026-12-07T01:00:00.000Z', priceWon: 10_200, quantity: 40, feeWon: 150 };
const sample = { side: 'buy', decision, evaluation, fills: [fill] };

test('partially filled buy: separate fill price, fees, opportunity and all-in won exactly', () => {
  assert.deepEqual(measure(sample), {
    status: 'measured', hypothetical: true, intendedQuantity: 100,
    filledQuantity: 40, unfilledQuantity: 60, executionPriceShortfallWon: 8000,
    feesWon: 150, filledShortfallWon: 8150, missedQuantityPenaltyWon: 30000,
    implementationShortfallWon: 38150, missing: []
  });
});

test('sell flips only signed price terms; a better side price or favorable miss can be negative', () => {
  const favorable = measure({ ...sample, side: 'sell' });
  assert.equal(favorable.executionPriceShortfallWon, -8000);
  assert.equal(favorable.feesWon, 150);
  assert.equal(favorable.filledShortfallWon, -7850);
  assert.equal(favorable.missedQuantityPenaltyWon, -30000);
  assert.equal(favorable.implementationShortfallWon, -37850);
  const adverse = measure({ ...sample, side: 'sell', evaluation: { ...evaluation, markPriceWon: 9500 },
    fills: [{ ...fill, priceWon: 9800 }] });
  assert.equal(adverse.implementationShortfallWon, 38150);
});

test('fully filled at both allowed boundaries; unequal fills/zero amount need no evaluation price', () => {
  const scored = measure({ ...sample, evaluation: { at: evaluationAt }, fills: [
    { ...fill, at: evaluationAt }, { at: decisionAt, quantity: 60, priceWon: 9800, feeWon: 0 }
  ] });
  assert.equal(scored.status, 'measured');
  assert.equal(scored.unfilledQuantity, 0);
  assert.equal(scored.missedQuantityPenaltyWon, 0);
  assert.equal(scored.executionPriceShortfallWon, -4000);
  assert.equal(scored.implementationShortfallWon, -3850);
  const flat = measure({ ...sample, fills: [{ ...fill, priceWon: decision.priceWon, feeWon: 0, quantity: 100 }] });
  assert.equal(flat.implementationShortfallWon, 0);
  assert.ok(!Object.is(flat.implementationShortfallWon, -0));
});

test('confirmed no fills at a later mark versus unavailable fill record', () => {
  const unfilled = measure({ ...sample, fills: [] });
  assert.equal(unfilled.status, 'measured');
  assert.equal(unfilled.filledQuantity, 0);
  assert.equal(unfilled.filledShortfallWon, 0);
  assert.equal(unfilled.missedQuantityPenaltyWon, 50000);
  assert.equal(unfilled.implementationShortfallWon, 50000);
  for (const fills of [undefined, null]) {
    const unknown = measure({ ...sample, fills });
    assert.equal(unknown.status, 'incomplete');
    assert.equal(unknown.filledQuantity, null);
    assert.equal(unknown.missedQuantityPenaltyWon, null);
    assert.equal(unknown.implementationShortfallWon, null);
    assert.deepEqual(unknown.missing, ['fills']);
  }
});

test('missing mark/reference/intended quantity or fee stays unknown, never imputes future sizing or zero fee', () => {
  const unmarked = measure({ ...sample, evaluation: { at: evaluationAt } });
  assert.equal(unmarked.status, 'incomplete');
  assert.equal(unmarked.filledShortfallWon, 8150);
  assert.equal(unmarked.missedQuantityPenaltyWon, null);
  assert.equal(unmarked.implementationShortfallWon, null);
  assert.deepEqual(unmarked.missing, ['evaluation.markPriceWon']);
  const noReference = measure({ ...sample, decision: { ...decision, priceWon: null } });
  assert.equal(noReference.feesWon, 150);
  assert.equal(noReference.executionPriceShortfallWon, null);
  assert.equal(noReference.missedQuantityPenaltyWon, null);
  assert.equal(noReference.implementationShortfallWon, null);
  const noIntent = measure({ ...sample, decision: { ...decision, quantity: null } });
  assert.equal(noIntent.filledQuantity, 40);
  assert.equal(noIntent.unfilledQuantity, null);
  assert.equal(noIntent.filledShortfallWon, null);
  assert.equal(noIntent.implementationShortfallWon, null);
  const noFee = measure({ ...sample, fills: [{ ...fill, feeWon: null }] });
  assert.equal(noFee.feesWon, null);
  assert.equal(noFee.executionPriceShortfallWon, 8000);
  assert.equal(noFee.filledShortfallWon, null);
  assert.equal(noFee.missedQuantityPenaltyWon, 30000);
  assert.equal(noFee.implementationShortfallWon, null);
  const noWindow = measure({ ...sample, evaluation: { markPriceWon: evaluation.markPriceWon }, fills: [] });
  assert.equal(noWindow.filledQuantity, null);
  assert.equal(noWindow.implementationShortfallWon, null);
  assert.deepEqual(noWindow.missing, ['evaluation.at']);
});

test('reject look-ahead, fills outside the declared window, malformed time and overfill', () => {
  const invalid = [
    [{ ...sample, evaluation: { ...evaluation, at: decisionAt } }, 'observation-time'],
    [{ ...sample, decision: { ...decision, at: '2026-02-30T00:00:00.000Z' } }, 'observation-time'],
    [{ ...sample, fills: [{ ...fill, at: '2026-12-07T06:30:00.001Z' }] }, 'fill-time'],
    [{ ...sample, fills: [{ ...fill, at: '2026-12-06T23:59:59.999Z' }] }, 'fill-time'],
    [{ ...sample, fills: [{ ...fill, at: null }] }, 'fill-time'],
    [{ ...sample, fills: [{ ...fill, quantity: 60 }, { ...fill, quantity: 41 }] }, 'fill-quantity']
  ];
  for (const [input, reason] of invalid) {
    const scored = measure(input);
    assert.equal(scored.status, 'invalid');
    assert.equal(scored.reason, reason);
    assert.equal(scored.implementationShortfallWon, null);
  }
});

test('no input coercion, fractional won, negative fees, or oversized fill export', () => {
  for (const patch of [
    { side: 'BUY' }, { decision: { ...decision, quantity: 0 } }, { decision: { ...decision, priceWon: '10000' } },
    { evaluation: { ...evaluation, markPriceWon: Infinity } }, { fills: [null] }, { fills: new Array(10_001) },
    { fills: [{ ...fill, priceWon: 10000.5 }] }, { fills: [{ ...fill, feeWon: -1 }] }, { fills: [{ ...fill, quantity: 1.5 }] }
  ]) assert.equal(measure({ ...sample, ...patch }).status, 'invalid');
});

test('BigInt intermediates preserve exact cancellation and reject unrepresentable won results', () => {
  const max = Number.MAX_SAFE_INTEGER;
  const midpoint = (max + 1) / 2;
  const neutral = { ...sample, decision: { ...decision, priceWon: midpoint, quantity: 7 } };
  const exact = measure({ ...neutral, fills: [
    { ...fill, quantity: 3, priceWon: max, feeWon: 0 },
    { ...fill, quantity: 1, priceWon: midpoint + 1, feeWon: 0 },
    { ...fill, quantity: 3, priceWon: 1, feeWon: 0 }
  ] });
  assert.equal(exact.implementationShortfallWon, 1);
  const overflow = measure({ ...sample, decision: { ...decision, priceWon: 1, quantity: 2 },
    fills: [{ ...fill, quantity: 2, priceWon: max, feeWon: 0 }] });
  assert.equal(overflow.status, 'invalid');
  assert.equal(overflow.reason, 'won-overflow');
  assert.equal(overflow.implementationShortfallWon, null);
  const edge = measure({ ...sample, side: 'sell', decision: { ...decision, priceWon: 1, quantity: 1 },
    fills: [{ ...fill, quantity: 1, priceWon: max, feeWon: 0 }] });
  assert.equal(edge.implementationShortfallWon, -(max - 1));
});

test('matches hypothetical undragged minus simulated realized payoff when all inputs are known', () => {
  for (const side of ['buy', 'sell']) {
    const direction = side === 'buy' ? 1 : -1;
    for (const quantity of [0, 1, 40, 100]) {
      for (const markPriceWon of [9800, 10000, 10500]) {
        const fills = quantity ? [{ ...fill, quantity }] : [];
        const hypotheticalPayoff = direction * decision.quantity * (markPriceWon - decision.priceWon);
        const simulatedPayoff = quantity ? direction * quantity * (markPriceWon - fill.priceWon) - fill.feeWon : 0;
        assert.equal(measure({ ...sample, side, evaluation: { ...evaluation, markPriceWon }, fills })
          .implementationShortfallWon, hypotheticalPayoff - simulatedPayoff + 0);
      }
    }
  }
});

test('stable local execution IDs prevent duplicate/replayed fills without collapsing genuine identical trades', () => {
  const first = { ...fill, executionId: 'sim:session-01' };
  const second = { ...fill, executionId: 'sim:session-02' };
  const genuine = measure({ ...sample, fills: [first, second] });
  assert.equal(genuine.filledQuantity, 80);
  assert.equal(genuine.implementationShortfallWon, 26_300);
  for (const fills of [[first, { ...first }], [first, { ...first, priceWon: 10100 }],
    [first, fill], [first, { ...second, executionId: null }], [{ ...first, executionId: ' x' }],
    [{ ...first, executionId: 'x'.repeat(65) }]]) {
    const rejected = measure({ ...sample, fills });
    assert.equal(rejected.status, 'invalid');
    assert.equal(rejected.reason, 'fill-identity');
    assert.equal(rejected.implementationShortfallWon, null);
  }
  assert.equal(measure(sample).implementationShortfallWon, 38150);
});
