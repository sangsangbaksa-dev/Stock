import {krxBudgetCaps} from './krx-budget.js';

export function normaliseKrxModelReview(value,state) {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
      Object.keys(value).length!==2 || !Object.hasOwn(value,'requested') || !Object.hasOwn(value,'responded')) return null;
  const {requested,responded}=value;
  if (!Number.isInteger(requested)||requested<1||requested>krxBudgetCaps.fullSymbols||
      !Number.isInteger(responded)||responded<0||responded>requested) return null;
  const consistent=state==='watched'?responded===requested:state==='partial-watch'?responded>0&&responded<requested:
    ['no-opinion','rules-error'].includes(state)&&responded===0;
  return consistent?{requested,responded}:null;
}

const unansweredRulesLabels=new Map([
  ['complete','미응답 종목 규칙 관찰 완료'],
  ['recovered','미응답 종목 규칙 관찰 복구 완료'],
  ['stale','미응답 종목의 최신 시세 부족 · 규칙 관찰 미완료'],
  ['error','미응답 종목 규칙 관찰 실패'],
]);
const isPartial=state=>state==='partial-watch'||state==='no-opinion';

export function normaliseKrxUnansweredRules(value,state) {
  return isPartial(state)&&unansweredRulesLabels.has(value)?value:null;
}

export function krxUnansweredRulesLabel(value,state) {
  return isPartial(state)?unansweredRulesLabels.get(value)??'미응답 종목 규칙 관찰 여부 미확인':'';
}

const hasText=value=>typeof value==='string'&&!!value.trim();
export function krxObservationResponseSymbols(rows) {
  return new Set(rows.filter(row=>hasText(row.reason)&&hasText(row.invalidate)&&
    Array.isArray(row.arguments)&&row.arguments.some(item=>
      item?.side==='자동 관찰의 반대 근거'&&hasText(item.note))).map(row=>row.symbol));
}
