import {edgeBufferBps,validKrxCost} from './trade-case.js';

// 비용 문턱: 변경안의 예상 이점이 왕복 비용과 안전 여유를 얼마나 넘었는지 보여 준다.
// 표시 전용이다. 통과 여부 판정은 validateTradeCase가 이미 했고, 여기서는 다시 승인하지 않는다.
export function tradeHurdle(plan) {
  if (!plan || !Number.isSafeInteger(plan.horizonSessions) || plan.horizonSessions<1 || plan.horizonSessions>20) return null;
  if (!validKrxCost(plan.roundTripCostBps) || !Number.isSafeInteger(plan.grossEdgeBps)) return null;
  const cost=plan.roundTripCostBps, buffer=edgeBufferBps(cost), gross=plan.grossEdgeBps;
  const threshold=cost+buffer, margin=gross-threshold;
  // 막대 길이는 문턱과 예상 이점 중 큰 쪽을 기준으로 맞춘다. 작은 값도 눈에 보이게 1%는 남긴다.
  const scale=Math.max(threshold,gross,1);
  const share=value=>Math.max(1,Math.round(value/scale*1000)/10);
  return Object.freeze({
    horizon:plan.horizonSessions,cost,buffer,gross,threshold,margin,
    clears:margin>=0,
    perSession:Math.round(margin/plan.horizonSessions*10)/10,
    costPct:share(cost),bufferPct:share(buffer),grossPct:share(Math.max(gross,0)),
    basis:typeof plan.basis==='string'?plan.basis.trim().slice(0,600):'',
  });
}

export function hurdleLedger(routing) {
  if (!Array.isArray(routing)) return [];
  return routing.filter(row=>row?.verdict&&row.hurdle).map(row=>({
    symbol:row.symbol,name:row.name||'',route:row.route,action:row.verdict.action,
    currentBps:row.currentBps,targetBps:row.targetBps,hurdle:row.hurdle,
  })).sort((a,b)=>b.hurdle.margin-a.hurdle.margin);
}
