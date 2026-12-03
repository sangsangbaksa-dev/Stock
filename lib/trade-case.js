// All basis points are relative to the proposed trade value, including for reductions.
export function validateTradeCase(row) {
  const plan=row.tradeCase;
  if (!Number.isSafeInteger(plan?.horizonSessions) || plan.horizonSessions<1 ||
      typeof plan.basis!=='string' || !plan.basis.trim()) {
    throw Error('일반 비중 변경에는 평가 기간과 추정 근거가 필요합니다.');
  }
  if (!Number.isFinite(plan.roundTripCostBps) || plan.roundTripCostBps<=0 ||
      !Number.isFinite(plan.grossEdgeBps) || plan.grossEdgeBps<=plan.roundTripCostBps) {
    throw Error('기존 비중 유지 대비 예상 이점이 왕복 거래비용을 넘어야 합니다.');
  }
}
