// Pure local close-mark coverage. Original packet bytes and calendar bounds are inputs;
// no filesystem/provider lookup, account data, trade, fee, quantity or P&L here.
import {validateKrxPaperWeekEntryProof} from './krx-paper-week-entry-proof.js';
import {krxReplaySession} from '../public/krx-paper-execution.js';
const halfHour=1800000;
const plain=x=>x!==null&&typeof x==='object'&&[null,Object.prototype].includes(Object.getPrototypeOf(x));
const exact=(x,keys)=>plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const stamp=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const clock=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):(?:00|30)$/.test(s);
const fail=reason=>{throw Error(reason);};
const sameDay=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&stamp(d+'T00:00:00.000Z');
export function validateKrxCoverageDayReceipt(raw,{day,session,deadline,asOf,entryPacketBytes}={}){
  if(!sameDay(day)||[0,6].includes(new Date(day+'T00:00:00Z').getUTCDay())||
      !exact(session,['open','close'])||!clock(session.open)||!clock(session.close)||
      !stamp(deadline)||!(asOf instanceof Date)||!Number.isFinite(+asOf))fail('invalid-coverage-context');
  const date=krxReplaySession(Date.parse(day+'T12:00:00+09:00'),{[day]:session});
  if(!date||Date.parse(deadline)<=date.close)fail('invalid-coverage-context');
  const observed=raw?.window==='observed-session';
  if(!exact(raw,['kind','version','day','recordedAt','snapshots','entryProofs','frames',...(observed?['window']:[])])||
      raw.kind!=='krx-paper-coverage-day'||raw.version!==1||raw.day!==day||!stamp(raw.recordedAt)||
      Date.parse(raw.recordedAt)<date.close||Date.parse(raw.recordedAt)>=Date.parse(deadline)||
      Date.parse(raw.recordedAt)>+asOf)fail('invalid-coverage-envelope');
  const n=raw.snapshots?.length,fullCount=(date.close-date.open)/halfHour;
  if(!Array.isArray(raw.snapshots)||!Number.isInteger(n)||n<1||n>48||
      !Array.isArray(raw.entryProofs)||raw.entryProofs.length!==n||
      !Array.isArray(entryPacketBytes)||entryPacketBytes.length!==n||
      !Array.isArray(raw.frames)||!Number.isInteger(fullCount)||fullCount<1||fullCount>48||raw.frames.length<1||raw.frames.length>fullCount)
    fail('incomplete-coverage-day');
  let totalBytes=0,prior=-1,priorSlot=-1;
  const roster=Array.from({length:n},(_,i)=>{
    const s=raw.snapshots[i],at=stamp(s?.observedAt)?Date.parse(s.observedAt):NaN;
    if(!(at>=date.open&&at<date.close&&at>prior))fail('invalid-coverage-observation-time');
    const checked=raw.entryProofs[i]?.checkedAt,slot=stamp(checked)?Math.floor(Date.parse(checked)/halfHour):NaN;
    if(!Number.isFinite(slot)||slot<=priorSlot)fail('invalid-coverage-scan-slot');
    const bytes=entryPacketBytes[i];
    if(!(bytes instanceof Uint8Array)||bytes.length<2||bytes.length>8*1024*1024||
        (totalBytes+=bytes.length)>64*1024*1024)fail('invalid-coverage-packet');
    const check=validateKrxPaperWeekEntryProof({day,snapshot:s,proof:raw.entryProofs[i],
      packetBytes:bytes,notAfter:new Date(raw.recordedAt)});
    if(check.kind!=='krx-paper-week-entry-check'||check.scope!=='scanner-paper-basket-only')fail('unverified-coverage-basket');
    prior=at;priorSlot=slot;
    return {at,symbols:check.symbols};
  });
  // Authenticate before deriving a boundary. A declaration cannot move the opening
  // past the first known roster or skip an inconvenient subsequent mark.
  const omittedOpeningFrames=observed?Math.floor((roster[0].at-date.open)/halfHour):0;
  const count=fullCount-omittedOpeningFrames,coverageOpen=date.open+omittedOpeningFrames*halfHour;
  if(count<1||raw.frames.length!==count)fail('incomplete-coverage-day');
  let cursor=0,active=null,markCount=0;
  const distinct=new Set();
  for(let i=0;i<count;i++){
    const from=coverageOpen+i*halfHour,to=from+halfHour,f=raw.frames[i];
    if(!exact(f,['at','closeAt','closePrices'])||f.at!==new Date(from).toISOString()||
       f.closeAt!==new Date(to).toISOString()||!plain(f.closePrices))fail('invalid-coverage-frame');
    // Closing marks only. If the roster changes inside a block require marks for
    // both rosters; a snapshot precisely at its beginning replaces the prior roster.
    const names=new Set();
    if(active&&roster[cursor]?.at!==from)for(const s of active)names.add(s);
    while(cursor<n&&roster[cursor].at<to){
      active=roster[cursor++].symbols;for(const s of active)names.add(s);
    }
    if(!names.size)fail('no-independent-market-benchmark');
    if(Object.keys(f.closePrices).length!==names.size)fail('coverage-mark-roster-mismatch');
    for(const s of names){
      if(!Object.hasOwn(f.closePrices,s)||!Number.isSafeInteger(f.closePrices[s])||f.closePrices[s]<=0)fail('invalid-coverage-close-mark');
      distinct.add(s);markCount++;
    }
  }
  return {version:1,kind:'krx-paper-coverage-check',day,state:'coverage-only',
    coverageWindow:observed?'observed-session':'full-session',omittedOpeningFrames,
    checkedSnapshots:n,checkedFrames:count,distinctSymbols:distinct.size,localCloseMarks:markCount,
    scope:'local-closing-marks-and-entry-classification',officialQuoteProvenance:'not-verified',
    providerPermission:'not-verified',marketWideCoverage:false,executionVerified:false,profitLossVerified:false};
}
