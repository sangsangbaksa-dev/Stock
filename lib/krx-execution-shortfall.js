// Ex-post paper diagnostic. Never estimates intent from fills or changes positions/P&L.
const MAX_FILLS = 10_000;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const absent = value => value == null;
const record = value => value != null && typeof value === 'object' && !Array.isArray(value);
const natural = (value, min) => Number.isSafeInteger(value) && value >= min;
const malformed = (value, min) => !absent(value) && !natural(value, min);
const safeWon = value => value === null || (value >= -MAX_SAFE && value <= MAX_SAFE);
function timestamp(value) {
  // Match the canonical UTC shape emitted by this repository's ledgers. Reject normalized dates.
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) && new Date(at).toISOString() === value ? at : null;
}

const blank = () => ({
  hypothetical: true,
  intendedQuantity: null,
  filledQuantity: null,
  unfilledQuantity: null,
  executionPriceShortfallWon: null,
  feesWon: null,
  filledShortfallWon: null,
  missedQuantityPenaltyWon: null,
  implementationShortfallWon: null
});
const invalid = reason => ({ status: 'invalid', ...blank(), reason });

/**
 * One simulated, single-symbol decision and the complete set of its fills as of one later mark.
 * Buy/sell direction is explicit. Positive shortfall is unfavorable; negative is favorable.
 * Never fill in missing inputs or infer gross notional from future prices.
 */
export function measureKrxExecutionShortfall(input) {
  if (!record(input)) return invalid('input');
  const { side, decision, evaluation, fills } = input;
  if (side !== 'buy' && side !== 'sell') return invalid('side');
  if ((!absent(decision) && !record(decision)) || (!absent(evaluation) && !record(evaluation))) return invalid('observation');
  const decisionAt = timestamp(decision?.at);
  const evaluationAt = timestamp(evaluation?.at);
  if ((!absent(decision?.at) && decisionAt === null) || (!absent(evaluation?.at) && evaluationAt === null) ||
      (decisionAt !== null && evaluationAt !== null && evaluationAt <= decisionAt)) return invalid('observation-time');
  const planned = decision?.quantity;
  const reference = decision?.priceWon;
  const mark = evaluation?.markPriceWon;
  if (malformed(planned, 1) || malformed(reference, 1) || malformed(mark, 1)) return invalid('observation-value');
  if (!absent(fills) && (!Array.isArray(fills) || fills.length > MAX_FILLS)) return invalid('fills');

  const direction = side === 'buy' ? 1n : -1n;
  let filled = 0n;
  let priceDrag = 0n;
  let fees = 0n;
  let feeMissing = false;
  // Imported simulated executions can carry stable local IDs. Do not silently
  // count a replay or discard a genuine same-price fill. Legacy pre-deduped
  // samples may omit IDs for every row, but never mix the two contracts.
  const hasExecutionId = value => record(value) && Object.hasOwn(value, 'executionId');
  const identified = Array.isArray(fills) && fills.some(hasExecutionId);
  const executionIds = new Set();
  if (Array.isArray(fills)) for (const fill of fills) {
    if (!record(fill) || !natural(fill.quantity, 1) || !natural(fill.priceWon, 1) || malformed(fill.feeWon, 0)) {
      return invalid('fill-value');
    }
    if (identified) {
      const id = fill.executionId;
      if (!hasExecutionId(fill) || typeof id !== 'string' ||
          !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(id) || executionIds.has(id)) {
        return invalid('fill-identity');
      }
      executionIds.add(id);
    }
    const at = timestamp(fill.at);
    if (at === null || (decisionAt !== null && at < decisionAt) || (evaluationAt !== null && at > evaluationAt)) return invalid('fill-time');
    const quantity = BigInt(fill.quantity);
    filled += quantity;
    if (filled > MAX_SAFE || (!absent(planned) && filled > BigInt(planned))) return invalid('fill-quantity');
    if (!absent(reference)) priceDrag += direction * (BigInt(fill.priceWon) - BigInt(reference)) * quantity;
    if (absent(fill.feeWon)) feeMissing = true;
    else fees += BigInt(fill.feeWon);
  }

  const missing = [];
  if (decisionAt === null) missing.push('decision.at');
  if (absent(planned)) missing.push('decision.quantity');
  if (absent(reference)) missing.push('decision.priceWon');
  if (evaluationAt === null) missing.push('evaluation.at');
  if (absent(fills)) missing.push('fills');
  if (feeMissing) missing.push('fills.feeWon');
  const report = { ...blank(), intendedQuantity: planned ?? null };

  // Do not describe fills as 'as of' an undeclared window. Unknown count is not zero.
  if (decisionAt !== null && evaluationAt !== null && Array.isArray(fills)) {
    const remaining = absent(planned) ? null : BigInt(planned) - filled;
    if (remaining !== null && remaining > 0n && absent(mark)) missing.push('evaluation.markPriceWon');
    const priceCost = absent(reference) || absent(planned) ? null : priceDrag;
    const knownFees = feeMissing ? null : fees;
    const filledCost = priceCost === null || knownFees === null ? null : priceCost + knownFees;
    const missedCost = remaining === 0n ? 0n
      : remaining === null || absent(reference) || absent(mark) ? null
        : direction * (BigInt(mark) - BigInt(reference)) * remaining;
    const total = filledCost === null || missedCost === null ? null : filledCost + missedCost;
    if (![priceCost, knownFees, filledCost, missedCost, total].every(safeWon)) return invalid('won-overflow');
    const won = value => value === null ? null : Number(value);
    Object.assign(report, {
      filledQuantity: Number(filled),
      unfilledQuantity: won(remaining),
      executionPriceShortfallWon: won(priceCost),
      feesWon: won(knownFees),
      filledShortfallWon: won(filledCost),
      missedQuantityPenaltyWon: won(missedCost),
      implementationShortfallWon: won(total)
    });
  }
  return { status: report.implementationShortfallWon === null ? 'incomplete' : 'measured', ...report, missing };
}
