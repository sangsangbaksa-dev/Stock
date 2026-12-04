import {validKrxCost} from './trade-case.js';

// All daily figures below are basis points of the account's weekly allowance.
// Reservations are local guardrails, not measured Anthropic request costs.
export const krxBudgetId='subscription-local-v4';
export const usageMaxAgeMs=20*60000;
export const krxBudgetCaps=Object.freeze({full:4,urgent:2,fullSymbols:6,urgentSymbols:1,maxDebates:2});
export const dailyUsage=Object.freeze({cap:450,meterBuffer:100,full:80,reduced:40,urgent:100,manualFull:180,manualUrgent:140});
const percent=n=>Number.isFinite(n) && n>=0 && n<=100;

// Raw meter values may round. Use integer arithmetic and round positive deltas up.
export function observedUsage(previous,weeklyPct) {
  const carried=Number.isInteger(previous?.observedBps)?previous.observedBps:
    percent(previous?.usedToday)?Math.ceil(previous.usedToday*100):0;
  const increase=percent(previous?.weeklyPct)?Math.max(0,Math.ceil((weeklyPct-previous.weeklyPct)*100-1e-8)):0;
  return Math.min(10000,carried+increase);
}

export function budgetTier(usage,now,{reservedBps=0,lastClaimAt=null,protectedUrgentBps=dailyUsage.urgent}={}) {
  const checked=Date.parse(usage?.checkedAt), age=now-checked;
  const observed=Number.isInteger(usage?.observedBps)&&usage.observedBps>=0&&usage.observedBps<=10000
    ? usage.observedBps : percent(usage?.usedToday)?Math.ceil(usage.usedToday*100):null;
  const usedBps=observed===null?null:Math.max(observed,reservedBps);
  const roomBps=usedBps===null?null:Math.max(0,dailyUsage.cap-dailyUsage.meterBuffer-usedBps);
  const status=(tier,reason)=>({tier,reason,usedBps,roomBps,dailyCapBps:dailyUsage.cap});
  if (!(age>=0 && age<=usageMaxAgeMs) ||
      ![usage?.sessionPct,usage?.weeklyPct,usage?.fableWeeklyPct].every(percent) || observed===null) {
    return status('observe','20분 이내 세션·주간·Fable 사용률 기록 필요');
  }
  if (lastClaimAt && !(checked>=Date.parse(lastClaimAt)+2*60000)) return status('observe','직전 검토가 끝난 뒤 /usage 갱신 필요');
  const {sessionPct:s,weeklyPct:w,fableWeeklyPct:f}=usage;
  if (s>=85 || w>=85 || f>=80) return status('observe','구독 여유 확보를 위해 모델 검토 중지');
  if (roomBps<Math.min(dailyUsage.urgent,dailyUsage.reduced+protectedUrgentBps)) {
    return status('observe','거래일 사용량 4.5% 보호 한도 · 규칙 관찰만');
  }
  if (s>=65 || w>=70 || f>=60 || roomBps<dailyUsage.reduced+protectedUrgentBps) {
    return roomBps>=dailyUsage.urgent
      ? status('urgent','거래일 사용량 여유 부족 · 확인된 긴급 신호만 검토')
      : status('observe','거래일 사용량 4.5% 보호 한도 · 규칙 관찰만');
  }
  return roomBps<dailyUsage.full+protectedUrgentBps
    ? status('reduced','긴급 여유를 남기기 위해 일반 분석 1종목으로 축소')
    : status('normal','일반 또는 긴급 검토 가능');
}

export function budgetPlan(packet,usage,now,role,options={}) {
  const status=budgetTier(usage,now,options);
  const none={...status,symbols:[]};
  if (!['full','urgent'].includes(role) || status.tier==='observe' ||
      role==='full' && (packet.mode!=='full' || !['normal','reduced'].includes(status.tier)) ||
      role==='urgent' && !['full','urgent'].includes(packet.mode)) return none;
  const guard=role==='full'?(options.protectedUrgentBps??dailyUsage.urgent):0;
  const future=packet?.remainingOrdinaryWindows;
  const futureCompactBps=role==='full'&&options.automatic&&Number.isInteger(future)&&future>=0&&future<=3
    ? future*dailyUsage.reduced : 0;
  const requiredForLater=guard+futureCompactBps;
  const compact=role==='urgent'||status.tier==='reduced'||role==='full'&&options.automatic
    && (status.roomBps<dailyUsage.full+requiredForLater);
  const reserveBps=role==='urgent'?(options.automatic?dailyUsage.urgent:dailyUsage.manualUrgent)
    : (options.automatic?compact?dailyUsage.reduced:dailyUsage.full:dailyUsage.manualFull);
  if (reserveBps+requiredForLater>status.roomBps || !options.automatic && role==='full' && status.tier==='reduced') {
    return {...none,reason:'뒤 구간 또는 긴급에 쓸 예산을 남겨야 해 Claude를 부르지 않습니다.',symbols:[],
      futureCompactBps,protectedUrgentBps:guard};
  }
  const fresh=new Set((packet.facts || []).filter(f=>f.fresh).map(f=>f.symbol));
  const daily=new Set((packet.daily || []).filter(f=>f.sessions>=20).map(f=>f.symbol));
  const issues=new Set((packet.issues || []).map(f=>f.symbol));
  const rows=(packet.draft?.rows || []).filter(row=>packet.review?.includes(row.symbol) && fresh.has(row.symbol)
    && daily.has(row.symbol) && !issues.has(row.symbol) && Number.isInteger(row.currentBps)
    && validKrxCost(packet.roundTripCostBps?.[row.symbol]));
  const urgent=rows.filter(row=>row.route==='urgent' && ['news','price'].includes(row.trigger)).slice(0,krxBudgetCaps.urgentSymbols);
  const ordinary=rows.filter(row=>row.route!=='urgent').sort((a,b)=>(b.currentBps>0)-(a.currentBps>0));
  const selected=role==='urgent'?urgent:ordinary.slice(0,compact?1:krxBudgetCaps.fullSymbols);
  return {...status,
    reason:!selected.length?'최신 시세·일봉·비용을 충족한 검토 종목이 없습니다.':
      role==='full'&&compact?'뒤 구간과 긴급 여유를 남기기 위해 1종목만 검토':status.reason,
    profile:compact?'compact':'standard',reserveBps,futureCompactBps,protectedUrgentBps:guard,symbols:selected.map(row=>row.symbol)};
}
