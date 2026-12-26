import {maxKrxDebates,planKrxPortfolio} from './krx-sweep.js';

// All daily figures below are basis points of the account's weekly allowance.
// Reservations are local guardrails, not measured Anthropic request costs.
export const krxBudgetId='subscription-local-v4';
export const usageMaxAgeMs=20*60000;
export const usageRemeasureWaitMs=2*60000;
export const krxSlotCaps=Object.freeze({full:5,urgent:2});
export const krxBudgetCaps=Object.freeze({full:4,urgent:2,fullSymbols:6,urgentSymbols:1,maxDebates:maxKrxDebates});
export const dailyUsage=Object.freeze({cap:450,meterBuffer:100,full:80,reduced:40,urgent:100,manualFull:180,manualUrgent:140});
const percent=n=>Number.isFinite(n) && n>=0 && n<=100;
const kstDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',dateStyle:'short'});

// Raw meter values may round. Use integer arithmetic and round positive deltas up.
export function observedUsage(previous,weeklyPct) {
  const carried=Number.isInteger(previous?.observedBps)?previous.observedBps:
    percent(previous?.usedToday)?Math.ceil(previous.usedToday*100):0;
  const increase=percent(previous?.weeklyPct)?Math.max(0,Math.ceil((weeklyPct-previous.weeklyPct)*100-1e-8)):0;
  return Math.min(10000,carried+increase);
}

export function budgetTier(usage,now,{reservedBps=0,lastClaimAt=null,protectedUrgentBps=dailyUsage.urgent}={}) {
  const checked=Date.parse(usage?.checkedAt), age=now-checked;
  // The daily filename is only a locator. Copied/restored data from another KST
  // date cannot provide today's meter or be represented as today's used amount.
  const sameDay=Number.isFinite(checked)&&Number.isFinite(+new Date(+now))&&kstDate.format(checked)===kstDate.format(+now);
  const observed=!sameDay?null:Number.isInteger(usage?.observedBps)&&usage.observedBps>=0&&usage.observedBps<=10000
    ? usage.observedBps : percent(usage?.usedToday)?Math.ceil(usage.usedToday*100):null;
  const usedBps=observed===null?null:Math.max(observed,reservedBps);
  const roomBps=usedBps===null?null:Math.max(0,dailyUsage.cap-dailyUsage.meterBuffer-usedBps);
  const {sessionPct:s,weeklyPct:w,fableWeeklyPct:f} = usage??{};
  const fableState= !percent(f) ? 'unverified' : f>=80 ? 'limited' : 'available';
  const status=(tier,reason)=>({tier,reason,usedBps,roomBps,dailyCapBps:dailyUsage.cap,
    fableStage:{allowed:tier!=='observe'&&fableState==='available',
      state:tier==='observe'?'blocked-by-global-guard':fableState},
  });
  if (!(age>=0 && age<=usageMaxAgeMs) ||
      ![s,w].every(percent) || observed===null) {
    return status('observe','같은 한국 날짜의 20분 이내 세션·주간 사용률 기록 필요');
  }
  if (lastClaimAt && !(checked>=Date.parse(lastClaimAt)+usageRemeasureWaitMs)) return status('observe','직전 검토가 끝난 뒤 /usage 갱신 필요');
  if (s>=85 || w>=85) return status('observe','구독 여유 확보를 위해 모델 검토 중지');
  if (roomBps<Math.min(dailyUsage.urgent,dailyUsage.reduced+protectedUrgentBps)) {
    return status('observe','거래일 사용량 4.5% 보호 한도 · 규칙 관찰만');
  }
  if (s>=65 || w>=70 || roomBps<dailyUsage.reduced+protectedUrgentBps) {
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
  if (options.requireFable&&!status.fableStage.allowed) {
    return {...none,reason:'Fable 사용량 여유를 확인할 수 없어 심층 검토권을 발급하지 않습니다.'};
  }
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
  const routing=planKrxPortfolio(packet,now);
  if (!routing.sweep.complete) return {...none,reason:routing.sweep.reason};
  const shortlisted=role==='urgent'?routing.urgent:options.automatic?routing.ordinary:routing.debate;
  const excluded=new Set(options.excludedSymbols??[]);
  const available=shortlisted.filter(symbol=>!excluded.has(symbol));
  // An ordinary manual claim freezes the complete screening pool. Actual debate remains
  // separately capped to five in the durable claim, not by a price-ranked input cut-off.
  const selected=role==='full'&&!options.automatic ? available :
    available.slice(0,role==='urgent'?krxBudgetCaps.urgentSymbols:compact?1:krxBudgetCaps.fullSymbols);
  return {...status,
    reason:!selected.length?(role==='full'&&!options.automatic?'일반 토론 기준을 충족한 종목이 없어 유지합니다.':
      '최신 시세·일봉·비용을 충족한 검토 종목이 없습니다.'):
      role==='full'&&compact?'뒤 구간과 긴급 여유를 남기기 위해 1종목만 검토':status.reason,
    profile:compact?'compact':'standard',reserveBps,futureCompactBps,protectedUrgentBps:guard,symbols:selected};
}
