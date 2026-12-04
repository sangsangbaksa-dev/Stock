import {krxBudgetCaps} from './krx-budget.js';

export const requestedKrxModels=Object.freeze(['claude-opus-5-5','claude-sonnet-5-5']);
const keys=['version','kind','requestedModel','startedAt','finishedAt','elapsedMs','responseCount','promptSha256','replySha256'];
const isIso=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

export function normaliseKrxDispatchRecord(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||
     !keys.every(key=>Object.hasOwn(value,key))||value.version!==1||value.kind!=='krx-auto-dispatch'||
     !requestedKrxModels.includes(value.requestedModel)||!isIso(value.startedAt)||!isIso(value.finishedAt)||
     !Number.isSafeInteger(value.elapsedMs)||value.elapsedMs<0||value.elapsedMs>86400000||
     !Number.isInteger(value.responseCount)||value.responseCount<0||value.responseCount>(value.requestedModel===requestedKrxModels[0]?krxBudgetCaps.urgentSymbols:krxBudgetCaps.fullSymbols)||
     ![value.promptSha256,value.replySha256].every(hash=>typeof hash==='string'&&/^[0-9a-f]{64}$/.test(hash))) return null;
  // Wall-clock adjustments do not invalidate the monotonic elapsed measurement.
  return Object.fromEntries(keys.map(key=>[key,value[key]]));
}
