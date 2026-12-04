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
