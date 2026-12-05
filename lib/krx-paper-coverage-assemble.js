// Experimental memory-only adapter. It has no writer, credential loader, transport or scheduler hook.
import {createHash} from 'node:crypto';
import {krxReplaySession} from '../public/krx-paper-execution.js';
import {makeKrxPaperWeekEntryProof} from './krx-paper-week-entry-proof.js';
import {inspectKisMinuteCapture} from './krx-kis-capture.js';
import {canCaptureKisQuote} from './krx-kis-readonly-capture.js';
import {validateKrxCoverageDayReceipt} from './krx-paper-coverage-day.js';
const half=1800000,offset=9*3600000;
const plain=x=>x!==null&&typeof x==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(x,keys)=>plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const fail=e=>{throw Error(e);};
const decode=(item,max,counter)=>{
 const b=item.bytes;
 if(!(b instanceof Uint8Array)||b.byteLength<2||b.byteLength>max||
    (counter.n+=b.byteLength)>counter.max||typeof item.sha256!=='string'||!/^[0-9a-f]{64}$/.test(item.sha256)||
    createHash('sha256').update(b).digest('hex')!==item.sha256)fail('invalid-assembly-original');
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));}
 catch{fail('invalid-assembly-original');}
};
const label=t=>new Date(t+offset).toISOString().slice(11,16);
export function assembleKrxPaperCoverageDay(input){
 if(!exact(input,['purpose','day','session','deadline','asOf','grant','scannerPackets','captures'])||
      input.purpose!=='offline-kis-close-coverage')fail('explicit-local-experiment-required');
 const {day,session,deadline,asOf,grant,scannerPackets,captures}=input;
 if(!(asOf instanceof Date)||!Number.isFinite(+asOf)||typeof day!=='string'||!/^20\d\d-\d\d-\d\d$/.test(day)||
    !canCaptureKisQuote(grant,{symbol:grant?.symbols?.[0],day},asOf))fail('no-current-local-scope');
 if(!Array.isArray(scannerPackets)||!scannerPackets.length||scannerPackets.length>48||
    !Array.isArray(captures)||!captures.length||captures.length>260)fail('invalid-assembly-input-count');
 const zone=krxReplaySession(Date.parse(day+'T12:00:00+09:00'),{[day]:session});
 if(!zone||+asOf<zone.close||!Number.isFinite(Date.parse(deadline))||+asOf>=Date.parse(deadline))fail('outside-assembly-window');
 const scanCap={n:0,max:64*1024*1024},quoteCap={n:0,max:32*1024*1024};
 const snapshots=[],entryProofs=[],entryPacketBytes=[];
 for(const packet of scannerPackets){
   if(!exact(packet,['sha256','bytes']))fail('invalid-assembly-original');
   const original=decode(packet,8*1024*1024,scanCap),s=original?.paperReplaySnapshot;
   const proof=makeKrxPaperWeekEntryProof({day,snapshot:s,packetBytes:packet.bytes,notAfter:asOf});
   if(!s.holdings.every(r=>canCaptureKisQuote(grant,{symbol:r.symbol,day},asOf)))fail('basket-outside-local-scope');
   snapshots.push(s);entryProofs.push(proof);entryPacketBytes.push(packet.bytes);
 }
 const first=Date.parse(snapshots[0].observedAt);
 if(!Number.isFinite(first)||first<zone.open||first>=zone.close)fail('invalid-assembly-opening');
 const omitted=Math.floor((first-zone.open)/half),from=zone.open+omitted*half;
 const frameCount=(zone.close-from)/half;
 if(!Number.isInteger(frameCount)||frameCount<1||frameCount>48)fail('invalid-assembly-window');
 const frames=Array.from({length:frameCount},(_,i)=>({at:new Date(from+i*half).toISOString(),
      closeAt:new Date(from+(i+1)*half).toISOString(),closePrices:{}}));
 const expectedLabels=new Map(frames.map(f=>[label(Date.parse(f.at)),f]));
 for(const ref of captures){
   if(!exact(ref,['symbol','fromLabel','sha256','bytes'])||!canCaptureKisQuote(grant,{symbol:ref.symbol,day},asOf))
     fail('capture-outside-local-scope');
   const f=expectedLabels.get(ref.fromLabel);
   if(!f||Object.hasOwn(f.closePrices,ref.symbol))fail('unexpected-or-duplicate-capture');
   const source=decode(ref,512*1024,quoteCap);
   if(source?.source!=='operator-export'||source.symbol!==ref.symbol||source.day!==day||source.fromLabel!==ref.fromLabel||
      source.pages?.length!==1)fail('wrong-local-capture');
   // Only the shape saved by the fixed GET collector: one page with its own matching
   // request, finishing at the final minute label. A provenance tag is still not a signature.
   const page=source.pages[0],lastLabel=label(Date.parse(f.closeAt)-60000).replace(':','')+'00';
   if(page?.request?.FID_INPUT_HOUR_1!==lastLabel||
       !canCaptureKisQuote(grant,{symbol:ref.symbol,day},new Date(page?.receivedAt)))fail('capture-outside-local-scope');
   const rowKeys=['stck_bsop_date','stck_cntg_hour','stck_oprc','stck_hgpr','stck_lwpr','stck_prpr','cntg_vol'];
   if(!exact(page?.response,['rt_cd','output2'])||!Array.isArray(page.response.output2)||page.response.output2.length!==30||
      !page.response.output2.every(row=>exact(row,rowKeys)))fail('noncanonical-persisted-capture');
   const verified=inspectKisMinuteCapture(source,{now:asOf});
   if(verified.status!=='complete-label-range'||verified.receivedLabels!==30||verified.duplicateRows!==0||
      page.response.output2.length!==30)fail('incomplete-local-label-range');
   const terminal=page.response.output2.find(r=>r.stck_cntg_hour===lastLabel);
   // Some complete label ranges have no trade at their final label. Do not
   // promote a last-traded mark from earlier in the range to a closing mark.
   if(!terminal||Number(terminal.cntg_vol)<=0||Number(terminal.stck_prpr)!==verified.range.lastClose)
       fail('no-traded-terminal-label');
   f.closePrices[ref.symbol]=verified.range.lastClose;
 }
 const receipt={version:1,kind:'krx-paper-coverage-day',day,recordedAt:asOf.toISOString(),
    ...(omitted?{window:'observed-session'}:{}),snapshots,entryProofs,frames};
 const check=validateKrxCoverageDayReceipt(receipt,{day,session,deadline,asOf,entryPacketBytes});
 return {receipt,check,scope:'experimental-local-kis-minute-labels',networkRequests:0,
   actualProviderPermission:'not-verified',quoteProvenance:'local-digests-only',actualFillsVerified:false};
}
