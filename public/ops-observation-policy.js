import {dailyUsage,krxBudgetCaps,krxSlotCaps} from './krx-budget.js';

// This is policy copy, not the counts or readiness of an imported run.
export function renderKrxObservationPolicy(doc) {
  const scheduled=doc.getElementById('budget');
  const automaticDay=doc.getElementById('budget-auto-daily-policy');
  const claims=doc.getElementById('budget-claim-policy');
  const day=doc.getElementById('budget-daily-policy');
  if(scheduled)scheduled.textContent='예약 자동: 30분당 일반·긴급 합계 최대 1회';
  if(automaticDay)automaticDay.textContent='거래일(KST) 예약 자동 상한: 일반 '+krxBudgetCaps.full+'회 · 긴급 '+krxBudgetCaps.urgent+'회';
  if(claims)claims.textContent='30분 검토권 상한 (자동+수동): 일반 '+krxSlotCaps.full+'회 · 긴급 '+krxSlotCaps.urgent+'회';
  if(day)day.textContent='거래일 보호 기준: 계정 주간 한도의 '+dailyUsage.cap/100+'% (로컬 기록 기준)';
}
