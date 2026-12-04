import {createHash} from 'node:crypto';
import {lstat,readFile,readdir} from 'node:fs/promises';
import {dirname,join,resolve,basename} from 'node:path';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {desktopState} from '../public/desktop.js';
import {normaliseKrxModelReview} from '../public/krx-watch-status.js';
import {normaliseKrxDispatchRecord} from '../public/krx-dispatch-record.js';
import {krxSymbol} from '../public/krx-result.js';
import {seoulDay} from './krx-universe.js';

const read=async path=>{
  try{
    const info=await lstat(path);
    if(!info.isFile()||info.size<1||info.size>1024*1024)return null;
    return await readFile(path,'utf8');
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
};
const successful=(snapshot,checkedAt,type)=>{
  if(snapshot?.version!==1||snapshot?.market!=='KRX'||snapshot?.reviewPolicy!==krxReviewPolicy||
    snapshot.checkedAt!==checkedAt||snapshot.state!=='complete'||snapshot.observationOnly!==true)return false;
  if(type==='rules'&&snapshot.engine!=='local-rules'||type==='watch'&&snapshot.engine==='local-rules')return false;
  try{desktopState(snapshot);return true;}catch{return false;}
};
const coversUnanswered=(raw,stamp,symbols)=>{
  try{
    if(!raw)return false;
    const record=JSON.parse(raw);
    if(!successful(record,stamp,'rules')||record.ruleReport?.scope!=='unanswered-model-symbols')return false;
    const actual=new Set(record.rows.map(row=>row.symbol));
    return record.rows.length===symbols.length&&actual.size===symbols.length&&symbols.every(symbol=>actual.has(symbol));
  }catch{return false;}
};
const missing=()=>({action:'skip'});
const rules=()=>({action:'rules-only',reason:'이전 자동 호출 여부를 확정할 수 없어 이 회차는 재호출하지 않고 규칙으로 확인합니다.'});

export async function recoverKrxSlot(root,file,now=new Date()){
  if(typeof file!=='string'||!Number.isFinite(+now))return missing();
  const path=resolve(file),day=seoulDay(now);
  if(dirname(path)!==resolve(root,day)||!/^\d{4}Z\.json$/.test(basename(path)))return missing();
  const raw=await read(path);
  if(!raw)return missing();
  let packet;
  try{packet=JSON.parse(raw);}catch{return missing();}
  const stamp=packet.draft?.checkedAt,time=Date.parse(stamp),slot=Math.floor(time/krxBarMs);
  if(packet.reviewPolicy!==krxReviewPolicy||packet.budgetPolicy!==krxBudgetId||packet.draft?.market!=='KRX'||packet.draft?.state!=='complete'||
    !(time<=+now&&+now-time<krxBarMs)||Math.floor(+now/krxBarMs)!==slot)return missing();
  const expected=new Date(slot*krxBarMs).toISOString().slice(11,16).replace(':','')+'Z.json';
  if(basename(path)!==expected)return missing();
  const dir=dirname(path);
  const claims=join(dir,'claims');
  let entries;
  try{entries=await readdir(claims,{withFileTypes:true});}catch(error){
    if(error.code!=='ENOENT')throw error;
    entries=[];
  }
  const sameSlotEntries=entries.filter(e=>e.name===slot+'.json'||new RegExp('^'+slot+'-\\d+\\.json$').test(e.name));
  const sameSlot=[];
  let uncertain=entries.some(e=>e.name==='.automatic-follow-through');
  for(const e of sameSlotEntries){
    if(!e.isFile()){uncertain=true;continue;}
    const receipt=await read(join(claims,e.name));
    try{
      const record=receipt&&JSON.parse(receipt);
      if(record?.automatic===true)sameSlot.push(record);
      else if(record?.automatic!==false)uncertain=true;
    }catch{uncertain=true;}
  }
  const watch=await read(join(dir,slot+'.watch.json'));
  const scopedPath=path.replace(/\.json$/,'.unanswered.rules.json');
  const existingFull=await read(path.replace(/\.json$/,'.rules.json'));
  const fullComplete=(()=>{
    try{return !!existingFull&&successful(JSON.parse(existingFull),stamp,'rules');}catch{return false;}
  })();
  const fallback=()=>fullComplete?{action:'complete'}:rules();
  if(watch){
    let saved;
    try{saved=JSON.parse(watch);}catch{return fallback();}
    if(!successful(saved,stamp,'watch'))return fallback();
    const modelReview=normaliseKrxModelReview(saved.modelReview,'partial-watch');
    if(!modelReview)return {action:'complete'};
    const {symbols,unansweredSymbols,packetHash}=saved.reviewScope||{};
    const hash=createHash('sha256').update(raw).digest('hex');
    const distinct=(list,length)=>Array.isArray(list)&&list.length===length&&new Set(list).size===length&&list.every(krxSymbol);
    if(packetHash!==hash||!distinct(symbols,modelReview.requested)||
      !distinct(unansweredSymbols,modelReview.requested-modelReview.responded)||
      !unansweredSymbols.every(symbol=>symbols.includes(symbol))||
      !sameSlot.some(receipt=>receipt.packetHash===hash&&receipt.checkedAt===stamp&&
        distinct(receipt.symbols,modelReview.requested)&&symbols.every(symbol=>receipt.symbols.includes(symbol)))) {
      // Never infer an omitted symbol set from a legacy or mismatched partial file.
      return {action:'complete'};
    }
    const scoped=await read(scopedPath);
    if(coversUnanswered(scoped,stamp,unansweredSymbols))return {action:'complete'};
    return {action:'scoped-rules',modelReview,symbols,unansweredSymbols};
  }
  if(fullComplete)return {action:'complete'};
  const scoped=await read(scopedPath);
  // A dispatch always persists its claim before ask. A running marker or unreadable
  // same-slot receipt is uncertain; recover the local rules but never send again.
  const rawTrace=await read(join(dir,slot+'.dispatch.json'));
  if(rawTrace) {
    try{
      const trace=normaliseKrxDispatchRecord(JSON.parse(rawTrace));
      const hash=createHash('sha256').update(raw).digest('hex');
      const tracking=sameSlot.filter(x=>x.packetHash===hash&&x.checkedAt===stamp&&x.slot===slot&&
        Array.isArray(x.symbols)&&x.symbols.length>0&&x.symbols.length<=6&&new Set(x.symbols).size===x.symbols.length&&
        x.symbols.every(krxSymbol));
      if(trace?.responseCount===0&&trace.requestedModel===(tracking[0]?.role==='urgent'?'claude-opus-5-5':'claude-sonnet-5-5')&&
        (tracking.length===1&&Date.parse(trace.startedAt)>=time&&Date.parse(trace.finishedAt)<=+now)) {
        const {symbols}=tracking[0];
        if(coversUnanswered(scoped,stamp,symbols))return {action:'complete'};
        return {action:'scoped-rules',mode:'no-opinion',modelReview:{requested:symbols.length,responded:0},symbols,unansweredSymbols:symbols};
      }
    }catch{}
    return rules();
  }
  // An orphaned scoped artifact is not proof of completion or permission to send again.
  if(scoped||uncertain||sameSlot.length)return rules();
  return {action:'retry'};
}
