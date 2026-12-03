import {validKrxCost} from './trade-case.js';

// Local operating buffers, not an Anthropic quota or a cost estimate.
export const krxBudgetId='subscription-local-v2';
export const usageMaxAgeMs=20*60000;
export const krxBudgetCaps=Object.freeze({full:5,urgent:2,fullSymbols:6,urgentSymbols:2,maxDebates:2});
const percent=n=>Number.isFinite(n) && n>=0 && n<=100;
export function budgetTier(usage,now,{automatic=false}={}) {
  const age=now-Date.parse(usage?.checkedAt);
  if (!(age>=0 && age<=(automatic?4*60*60000:usageMaxAgeMs)) ||
      ![usage?.sessionPct,usage?.weeklyPct,usage?.usedToday].every(percent) ||
      !percent(usage?.fableWeeklyPct)) return {tier:'observe',reason:(automatic?'4시간':'20분')+' 이내 세션·주간·Fable 사용률 기록 필요'};
  const {sessionPct:s,weeklyPct:w,fableWeeklyPct:f,usedToday:d}=usage;
  if (s>=85 || w>=85 || f>=80 || d>=15) return {tier:'observe',reason:'구독 여유 확보를 위해 모델 검토 중지'};
  if (s>=65 || w>=70 || f>=60 || d>=10) return {tier:'urgent',reason:'사용량 여유가 적어 새 긴급 신호만 검토'};
  return {tier:'normal',reason:'일반 또는 긴급 검토 가능'};
}
export function budgetPlan(packet,usage,now,role,options={}) {
  const status=budgetTier(usage,now,options);
  if (!['full','urgent'].includes(role) || status.tier==='observe' ||
      role==='full' && (packet.mode!=='full' || status.tier!=='normal') ||
      role==='urgent' && !['full','urgent'].includes(packet.mode)) return {...status,symbols:[]};
  const fresh=new Set((packet.facts || []).filter(f=>f.fresh).map(f=>f.symbol));
  const daily=new Set((packet.daily || []).filter(f=>f.sessions>=20).map(f=>f.symbol));
  const issues=new Set((packet.issues || []).map(f=>f.symbol));
  const rows=(packet.draft?.rows || []).filter(row=>packet.review?.includes(row.symbol) && fresh.has(row.symbol)
    && daily.has(row.symbol) && !issues.has(row.symbol) && Number.isInteger(row.currentBps)
    && validKrxCost(packet.roundTripCostBps?.[row.symbol]));
  const urgent=rows.filter(row=>row.route==='urgent').slice(0,krxBudgetCaps.urgentSymbols);
  const ordinary=rows.filter(row=>row.route!=='urgent').sort((a,b)=>(b.currentBps>0)-(a.currentBps>0));
  const selected=role==='urgent'?urgent:[...(options.automatic?[]:urgent),...ordinary].slice(0,krxBudgetCaps.fullSymbols);
  return {...status,symbols:selected.map(row=>row.symbol)};
}
