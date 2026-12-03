export const krxReviewPolicy=4;
export const krxBarMs=30*60*1000;
export const priceOrigin=symbol=>'krx:price:'+symbol.toLowerCase();
export const juryRoles=['증거','위험','반론'];
export const validKrxCost=value=>Number.isSafeInteger(value) && value>=1 && value<=1000;
export const edgeBufferBps=cost=>Math.max(10,Math.ceil(cost/4));

// All basis points are relative to the proposed trade value, including for reductions.
// This margin is a fixed guardrail, not evidence of predictive skill.
export function validateTradeCase(row) {
  const plan=row.tradeCase;
  if (!Number.isSafeInteger(plan?.horizonSessions) || plan.horizonSessions<1 || plan.horizonSessions>20 ||
      typeof plan.basis!=='string' || !plan.basis.trim() || plan.basis.length>600) {
    throw Error('비중 변경에는 1~20 거래일의 평가 기간과 추정 근거가 필요합니다.');
  }
  if (!validKrxCost(plan.roundTripCostBps) || !Number.isSafeInteger(plan.grossEdgeBps)
      || plan.grossEdgeBps>10000 || plan.grossEdgeBps<plan.roundTripCostBps+edgeBufferBps(plan.roundTripCostBps)) {
    throw Error('예상 이점이 왕복 거래비용과 안전 여유(최소 10bp 또는 비용의 25%)를 충족해야 합니다.');
  }
}
