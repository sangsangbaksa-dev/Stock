// 주문 한도에서 쓰는 기존 추정치와, 모의·비교에서만 더하는 체결 차이를 구분한다.
// 1bp = 0.01%. 실제 수수료 명세나 체결가를 대신하지 않는다.
const feeBps = {buy: 10, sell: 30};
const slippageBps = 10;
export const SIMULATED_COSTS = Object.freeze({
  buyBps: feeBps.buy + slippageBps,
  sellBps: feeBps.sell + slippageBps,
  slippageBps
});
export const ROUND_TRIP_BPS = SIMULATED_COSTS.buyBps + SIMULATED_COSTS.sellBps;

export const estimateFee = (side, amount) => Math.ceil(amount * feeBps[side] / 10000);
export const estimateSlippage = amount => Math.ceil(amount * slippageBps / 10000);
export const simulatedCost = (side, amount) => estimateFee(side, amount) + estimateSlippage(amount);
