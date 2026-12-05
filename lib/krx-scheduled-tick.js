import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parseKrxSchedulerReceipt,scheduleAttemptOk,scheduleOutcomeLabels,scheduleReceiptState,
  schedulerSlotMs as slotMs,schedulerDelayMs as delayMs,schedulerCutoffMs as latestStartMs} from '../public/krx-scheduler-report.js';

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
export async function runKrxScheduledTick({run,now=()=>new Date(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  const started=now(),{slot,elapsed}=times(started);
  if(elapsed<delayMs||elapsed>=latestStartMs) return {state:'outside-window',nextAt:nextKrxScheduledTick(started).toISOString()};
  const record=(attempts)=>({version:1,kind:'krx-scheduler-receipt',market:'KRX',slotAt:iso(slot),
    startedAt:started.toISOString(),finishedAt:now().toISOString(),
    state:scheduleReceiptState(attempts.at(-1)),attempts});
  const invoke=async(mode)=>{
    const start=+now();
    try {
      const attempt=observed(await run(mode),slot,start,+now());
      return {mode,...(mode==='rules-only'&&attempt.state==='watched'?{state:'unverified',ok:false}:attempt)};
    }
    catch { return {mode,state:'unverified',ok:false}; }
  };
  const attempts=[await invoke('normal')];
  const retryStates=new Set(['check-error','rules-error','no-opinion','partial-watch','unverified']);
  const canRetry=()=>+now()>=+started&&+now()<slot+latestStartMs-500;
  if(!attempts[0].ok&&retryStates.has(attempts[0].state)&&canRetry()){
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
