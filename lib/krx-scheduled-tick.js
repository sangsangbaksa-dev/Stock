import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parseKrxSchedulerReceipt,scheduleAttemptOk,scheduleCanRetryAttempt,scheduleOutcomeLabels,scheduleReceiptState,
  schedulerSlotMs as slotMs,schedulerDelayMs as delayMs,schedulerCutoffMs as latestStartMs} from '../public/krx-scheduler-report.js';

import {normaliseKrxModelReview} from '../public/krx-watch-status.js';
import {krxSymbol} from '../public/krx-result.js';

const minute=60000;
const iso=n=>new Date(n).toISOString();
const times=now=>{
  const slot=Math.floor(+now/slotMs)*slotMs;
  return {slot,elapsed:+now-slot};
};
export function nextKrxScheduledTick(now=new Date()) {
  const {slot,elapsed}=times(now);
  return new Date(slot+delayMs+(elapsed>=delayMs?slotMs:0));
}
export function krxSchedulerFreshness(receipt,now=new Date()) {
  const {slot,elapsed}=times(now);
  const due=slot+delayMs-(elapsed<delayMs?slotMs:0);
  const last=Date.parse(receipt?.slotAt);
  // Allow time for the in-flight check and for a bounded same-slot retry.
  const state=last===due-delayMs?'recorded':+now<due+13*minute?'pending':'missing';
  return {state,expectedSlotAt:iso(due-delayMs),nextAt:nextKrxScheduledTick(now).toISOString()};
}
function observed(attempt,slot,start,finish){
  const result=attempt?.result, h=result?.health;
  const started=Date.parse(h?.startedAt),finished=Date.parse(h?.finishedAt);
  if(!(start<=started&&started<slot+slotMs&&started<=finished&&finished<=finish)||h?.version!==1||h.kind!=='krx-auto-health'||h.market!=='KRX'||h.source!=='scheduled'||!scheduleOutcomeLabels.has(h.state)||
    result.statusSaved!==true||typeof attempt.exitCode!=='number') return {state:'unverified',ok:false};
  return {state:h.state,ok:scheduleAttemptOk(h.state,attempt.exitCode)};
}
// A rules-only retry may complete the omitted symbols of a saved model
// response. It must not attribute a new model response to this attempt.
function isScopedRulesRecovery(result,state) {
  const review=normaliseKrxModelReview(result?.modelReview,state);
  const reported=normaliseKrxModelReview(result?.health?.modelReview,state);
  const symbols=result?.symbols, missing=result?.unansweredSymbols;
  const valid=(list,n)=>Array.isArray(list)&&list.length===n&&new Set(list).size===n&&list.every(krxSymbol);
  return result?.recovered==='scoped-rules'&&result.mode===state&&review&&reported&&
    reported.requested===review.requested&&reported.responded===review.responded&&
    valid(symbols,review.requested)&&valid(missing,review.requested-review.responded)&&missing.every(s=>symbols.includes(s))&&
    result.fallback?.mode==='observe'&&result.fallback?.scope==='unanswered-model-symbols';
}
export async function runKrxScheduledTick({run,now=()=>new Date(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  const started=now(),{slot,elapsed}=times(started);
  if(elapsed<delayMs||elapsed>=latestStartMs) return {state:'outside-window',nextAt:nextKrxScheduledTick(started).toISOString()};
  const record=(attempts)=>({version:1,kind:'krx-scheduler-receipt',market:'KRX',slotAt:iso(slot),
    startedAt:started.toISOString(),finishedAt:now().toISOString(),
    state:scheduleReceiptState(attempts.at(-1)),attempts});
  const invoke=async(mode)=>{
    const start=+now();
    try {
      const response=await run(mode);
      const attempt=observed(response,slot,start,+now());
      const unboundRetry=mode==='rules-only'&&(attempt.state==='watched'||
        ['partial-watch','no-opinion'].includes(attempt.state)&&!isScopedRulesRecovery(response?.result,attempt.state));
      return {mode,...(unboundRetry?{state:'unverified',ok:false}:attempt)};
    }
    catch { return {mode,state:'unverified',ok:false}; }
  };
  const attempts=[await invoke('normal')];
  const canRetry=()=>+now()>=+started&&+now()<slot+latestStartMs-500;
  if(scheduleCanRetryAttempt(attempts[0])&&canRetry()){
    await sleep(20000);
    if(canRetry()){
      // Any recovery of this scheduler invocation is rules-only. A process may
      // have sent a prompt before timing out or before failing to save its receipt.
      attempts.push(await invoke('rules-only'));
    }
  }
  return record(attempts);
}

const receiptFile=root=>join(root,'scheduler-status.json');
export async function readKrxSchedulerReceipt(root,path=receiptFile(root)){
  try {
    return parseKrxSchedulerReceipt(JSON.parse(await readFile(path,'utf8')));
  } catch(error) { if(error.code==='ENOENT')return null; throw error; }
}
export async function saveKrxSchedulerReceipt(root,data,path=receiptFile(root)){
  return saveKrxSchedulerData(root,parseKrxSchedulerReceipt(data),path);
}
export async function saveKrxSchedulerData(root,data,path){
  await mkdir(root,{recursive:true,mode:0o700});
  const temporary=path+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(temporary,JSON.stringify(data)+'\n',{mode:0o600,flag:'wx'});
    await rename(temporary,path);
  } finally {await rm(temporary,{force:true});}
}
