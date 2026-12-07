import {readKrxAutoBytes,decodeKrxAutoBytes,krxAutoPacketLimit,krxAutoReceiptLimit} from './krx-auto-file.js';
import {createHash} from 'node:crypto';
import {readdir} from 'node:fs/promises';
import {dirname,join,resolve,basename} from 'node:path';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';
import {krxBudgetId,krxBudgetCaps} from '../public/krx-budget.js';
import {desktopState} from '../public/desktop.js';
import {krxObservationResponseSymbols,normaliseKrxModelReview} from '../public/krx-watch-status.js';
import {normaliseKrxDispatchRecord} from '../public/krx-dispatch-record.js';
import {krxSymbol} from '../public/krx-result.js';
import {krxWatchPacketProof} from './krx-dispatch-provenance.js';
import {seoulDay} from './krx-universe.js';

const read=async(path,limit=krxAutoReceiptLimit)=>decodeKrxAutoBytes(await readKrxAutoBytes(path,limit));
const successful=(snapshot,checkedAt,type)=>{
  if(snapshot?.version!==1||snapshot?.market!=='KRX'||snapshot?.reviewPolicy!==krxReviewPolicy||
    snapshot.checkedAt!==checkedAt||snapshot.state!=='complete'||snapshot.observationOnly!==true)return false;
  if(type==='rules'&&snapshot.engine!=='local-rules'||type==='watch'&&snapshot.engine==='local-rules')return false;
  try{desktopState(snapshot);return true;}catch{return false;}
};
const coversUnanswered=(raw,draft,symbols,now)=>{
  try{
    if(!raw)return false;
    const record=JSON.parse(raw),report=record.ruleReport;
    const checked=Date.parse(draft.checkedAt),at=Date.parse(report?.generatedAt);
    if(!successful(record,draft.checkedAt,'rules')||report?.scope!=='unanswered-model-symbols'||
      report.mode!=='observe'||report.counts?.fresh!==symbols.length||
      !(checked<=at&&at<=+now&&at-checked<krxBarMs)||
      !exact(record.rows.map(row=>row.symbol),symbols))return false;
    // Evaluate at write time, not restart time. A formerly valid price need not
    // still be current for recovery to recognize an honestly completed slot.
    const quotes=new Map(draft.rows.map(row=>[row.symbol,row.quoteAt]));
    return record.rows.every(row=>{
      const quoted=Date.parse(row.quoteAt);
      return row.quoteAt===quotes.get(row.symbol)&&quoted<=checked&&at-quoted<krxBarMs;
    });
  }catch{return false;}
};
const listed=(list,length)=>Array.isArray(list)&&list.length===length&&new Set(list).size===length&&list.every(krxSymbol);
const exact=(a,b)=>listed(a,b.length)&&a.every(symbol=>b.includes(symbol));
const missing=()=>({action:'skip'});
const blocked=()=>({action:'blocked'});
const rules=()=>({action:'rules-only',reason:'이전 자동 호출 여부를 확정할 수 없어 이 회차는 재호출하지 않고 규칙으로 확인합니다.'});

export async function recoverKrxSlot(root,file,now=new Date()){
  if(typeof file!=='string'||!Number.isFinite(+now))return missing();
  const path=resolve(file),day=seoulDay(now);
  if(dirname(path)!==resolve(root,day)||!/^\d{4}Z\.json$/.test(basename(path)))return missing();
  const currentSlot=Math.floor(+now/krxBarMs);
  const expected=new Date(currentSlot*krxBarMs).toISOString().slice(11,16).replace(':','')+'Z.json';
  if(basename(path)!==expected)return missing();
  const raw=await read(path,krxAutoPacketLimit);
  if(!raw)return blocked();
  let packet;
  try{packet=JSON.parse(raw);}catch{return blocked();}
  const stamp=packet?.draft?.checkedAt,time=Date.parse(stamp),slot=Math.floor(time/krxBarMs);
  if(packet?.reviewPolicy!==krxReviewPolicy||packet.budgetPolicy!==krxBudgetId||packet.draft?.market!=='KRX'||packet.draft?.state!=='complete'||
    !(time<=+now&&+now-time<krxBarMs)||currentSlot!==slot)return blocked();
  const draftSymbols=Array.isArray(packet.draft.rows)?packet.draft.rows.map(row=>row?.symbol):[];
  if(!draftSymbols.length||!listed(draftSymbols,draftSymbols.length))return blocked();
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
    try{
      if(!existingFull)return false;
      const row=JSON.parse(existingFull),report=row.ruleReport,at=Date.parse(report?.generatedAt);
      // A header and matching roster alone do not establish that rules ran.
      return successful(row,stamp,'rules')&&report?.mode==='observe'&&report.scope==null&&
        time<=at&&at<=+now&&at-time<krxBarMs&&exact(row.rows.map(r=>r.symbol),draftSymbols);
    }catch{return false;}
  })();
  const fallback=()=>fullComplete?{action:'complete'}:rules();
  if(watch!==undefined){
    let saved;
    try{saved=JSON.parse(watch);}catch{return fallback();}
    if(!successful(saved,stamp,'watch')||!exact(saved.rows.map(r=>r.symbol),draftSymbols))return fallback();
    const actual=krxObservationResponseSymbols(saved.rows);
    const full=normaliseKrxModelReview(saved.modelReview,'watched');
    const modelReview=full??normaliseKrxModelReview(saved.modelReview,'partial-watch');
    if(!modelReview||modelReview.responded!==actual.size)return fallback();

    // An attached modern receipt is not corroborated by a matching clock/roster alone.
    // Reject malformed versions and recognizable new full scopes, never downgrade them.
    const hasTrace=Object.hasOwn(saved,'dispatchTrace');
    const trace=hasTrace?normaliseKrxDispatchRecord(saved.dispatchTrace):null;
    const scope=saved.reviewScope;
    const hasProof=scope!=null&&Object.hasOwn(scope,'packetProof');
    const bound=Object.hasOwn(saved,'dispatchId')||(hasTrace&&trace?.version!==1)||hasProof||
      (full&&Object.hasOwn(saved,'reviewScope'));
    if(full&&!bound)return {action:'complete'}; // Historical unbound watch, prior file semantics only.

    const {symbols,unansweredSymbols,packetHash,packetProof}=scope||{};
    const hash=createHash('sha256').update(raw).digest('hex');
    if(!listed(symbols,modelReview.requested)||
      !exact(unansweredSymbols,symbols.filter(symbol=>!actual.has(symbol)))||
      ![...actual].every(symbol=>symbols.includes(symbol))||
      !symbols.every(symbol=>draftSymbols.includes(symbol)))return fallback();
    if(bound){
      const claim=sameSlot[0],urgent=claim?.role==='urgent';
      const start=Date.parse(trace?.startedAt),finish=Date.parse(trace?.finishedAt),reserved=Date.parse(claim?.claimedAt);
      if(uncertain||sameSlot.length!==1||trace?.version!==2||saved.dispatchId!==trace.dispatchId||
        !hasProof||Object.hasOwn(scope,'packetHash')||packetProof!==krxWatchPacketProof(trace.dispatchId,hash)||
        trace.responseCount!==modelReview.responded||!['urgent','full'].includes(claim.role)||
        trace.requestedModel!==(urgent?'claude-opus-5-5':'claude-sonnet-5-5')||
        claim.slot!==slot||claim.checkedAt!==stamp||claim.packetHash!==hash||!exact(claim.symbols,symbols)||
        symbols.length>(urgent?krxBudgetCaps.urgentSymbols:krxBudgetCaps.fullSymbols)||
        !(time<=reserved&&reserved<=start&&start<=finish&&finish<=+now&&Math.floor(start/krxBarMs)===slot)||
        !symbols.every(symbol=>{
          const route=packet.draft.rows.find(row=>row.symbol===symbol).route;
          return (urgent?route==='urgent':['skip','debate'].includes(route))&&
            saved.rows.find(row=>row.symbol===symbol).route===route;
        }))return fallback();
    }else if(packetHash!==hash||!sameSlot.some(receipt=>receipt.packetHash===hash&&receipt.checkedAt===stamp&&exact(receipt.symbols,symbols)))return fallback();
    if(full)return {action:'complete'};
    const scoped=await read(scopedPath);
    if(coversUnanswered(scoped,packet.draft,unansweredSymbols,now))return {action:'complete'};
    return {action:'scoped-rules',modelReview,symbols,unansweredSymbols};
  }
  if(fullComplete)return {action:'complete'};
  const scoped=await read(scopedPath);
  // A dispatch always persists its claim before ask. A running marker or unreadable
  // same-slot receipt is uncertain; recover the local rules but never send again.
  const rawTrace=await read(join(dir,slot+'.dispatch.json'));
  if(rawTrace!==undefined) {
    try{
      const trace=normaliseKrxDispatchRecord(JSON.parse(rawTrace));
      const hash=createHash('sha256').update(raw).digest('hex');
      // A standalone zero-response trace names no symbols and predates packet
      // binding. Do not discard competing/undecodable claims and attribute the
      // trace to the one remaining match. Ambiguity only permits full local rules.
      const [claim]=sameSlot,urgent=claim?.role==='urgent';
      const start=Date.parse(trace?.startedAt),end=Date.parse(trace?.finishedAt);
      const reserved=claim?.claimedAt===undefined?time:Date.parse(claim.claimedAt);
      if(!uncertain&&sameSlot.length===1&&trace?.responseCount===0&&
        trace.requestedModel===(urgent?'claude-opus-5-5':'claude-sonnet-5-5')&&
        ['urgent','full'].includes(claim.role)&&claim.packetHash===hash&&claim.checkedAt===stamp&&claim.slot===slot&&
        Array.isArray(claim.symbols)&&claim.symbols.length>0&&listed(claim.symbols,claim.symbols.length)&&
        claim.symbols.length<=(urgent?krxBudgetCaps.urgentSymbols:krxBudgetCaps.fullSymbols)&&
        claim.symbols.every(symbol=>draftSymbols.includes(symbol))&&
        time<=reserved&&reserved<=start&&start<=end&&end<=+now&&Math.floor(start/krxBarMs)===slot) {
        const {symbols}=claim;
        if(coversUnanswered(scoped,packet.draft,symbols,now))return {action:'complete'};
        return {action:'scoped-rules',mode:'no-opinion',modelReview:{requested:symbols.length,responded:0},symbols,unansweredSymbols:symbols};
      }
    }catch{}
    return rules();
  }
  // An orphaned scoped artifact is not proof of completion or permission to send again.
  if(scoped!==undefined||existingFull!==undefined||uncertain||sameSlot.length)return rules();
  return {action:'retry'};
}
