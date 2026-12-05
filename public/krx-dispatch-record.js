import {krxBudgetCaps} from './krx-budget.js';

export const requestedKrxModels=Object.freeze(['claude-opus-5-5','claude-sonnet-5-5']);
const v1Keys=['version','kind','requestedModel','startedAt','finishedAt','elapsedMs','responseCount','promptSha256','replySha256'];
const v2Keys=[...v1Keys,'dispatchId'];
const isIso=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

export function normaliseKrxDispatchRecord(value) {
  const keys=value?.version===1?v1Keys:value?.version===2?v2Keys:null;
  if(!keys||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||
     !keys.every(key=>Object.hasOwn(value,key))||value.kind!=='krx-auto-dispatch'||
     (value.version===2&&(typeof value.dispatchId!=='string'||!/^[a-f0-9]{32}$/.test(value.dispatchId)))||
     !requestedKrxModels.includes(value.requestedModel)||!isIso(value.startedAt)||!isIso(value.finishedAt)||
     !Number.isSafeInteger(value.elapsedMs)||value.elapsedMs<0||value.elapsedMs>86400000||
     !Number.isInteger(value.responseCount)||value.responseCount<0||value.responseCount>(value.requestedModel===requestedKrxModels[0]?krxBudgetCaps.urgentSymbols:krxBudgetCaps.fullSymbols)||
     ![value.promptSha256,value.replySha256].every(hash=>typeof hash==='string'&&/^[0-9a-f]{64}$/.test(hash))) return null;
  // Wall-clock adjustments do not invalidate the monotonic elapsed measurement.
  return Object.fromEntries(keys.map(key=>[key,value[key]]));
}
