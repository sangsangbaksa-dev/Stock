// Fixture-only contract for a paper replay's FRAME INPUTS. The repository
// has no vetted raw-provider adapter for these three data streams. Never treat
// a local hash/file, quoted book size or minute/bar volume as executable size.
import {createHash} from 'node:crypto';
import {krxSymbol} from '../public/krx-result.js';
import {krxPaperPrice} from '../public/krx-paper-execution.js';

const fail=code=>{throw Error(code);};
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>object(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const sha=b=>createHash('sha256').update(b).digest('hex');
const stamp=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)&&
  Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const kstDay=v=>new Date(Date.parse(v)+9*3600000).toISOString().slice(0,10);
const allowed=(source)=>{
  if(source==='authorized-local-capture')fail('unsupported-real-execution-evidence');
  if(source!=='synthetic')fail('invalid-execution-source');
};
const fields=['trades','halts','actions'];
const names={trades:'synthetic-frame-print-and-mark',halts:'synthetic-frame-halt-intervals',actions:'synthetic-session-corporate-actions'};
function bytesFor(raw,k){
  const v=raw?.[k];
  if(!(v instanceof Uint8Array)||v.byteLength<2||v.byteLength>256*1024)fail('invalid-execution-evidence-bytes');
  return Buffer.from(v);
}
function rowsBySymbol(data,symbols){
  if(!Array.isArray(data)||data.length!==symbols.length)fail('execution-evidence-symbol-mismatch');
  const indexed=new Map();
  for(const r of data){
    if(!r||!symbols.includes(r.symbol)||indexed.has(r.symbol))fail('execution-evidence-symbol-mismatch');
    indexed.set(r.symbol,r);
  }
  return indexed;
}
function readSource(k,raw,expected,frame,day,deadline,symbols){
  const b=bytesFor(raw,k);
  if(!/^[a-f0-9]{64}$/.test(expected??'')||sha(b)!==expected)fail('execution-evidence-digest-mismatch');
  let x;
  try{x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));}catch{fail('invalid-execution-evidence-bytes');}
  const keys=k==='actions'?['kind','version','day','capturedAt','rows']:['kind','version','day','at','closeAt','capturedAt','rows'];
  if(!exact(x,keys)||x.version!==1||x.kind!==names[k]||x.day!==day||!stamp(x.capturedAt)||
      Date.parse(x.capturedAt)<Date.parse(frame.closeAt)||Date.parse(x.capturedAt)>deadline||
      (k!=='actions'&&(x.at!==frame.at||x.closeAt!==frame.closeAt)))fail('execution-evidence-coverage-mismatch');
  return rowsBySymbol(x.rows,symbols);
}
const id=s=>typeof s==='string'&&/^[A-Za-z0-9:._-]{1,96}$/.test(s);
function checkTrades(q,r,frame,events){
  if(!exact(r,['symbol','open','close']))fail('invalid-synthetic-event');
  const a=r.open,c=r.close;
  const event=e=>{if(!id(e.eventId)||events.has(e.eventId))fail('duplicate-or-invalid-event');events.add(e.eventId);};
  let hasOpenPrint=false;
  if(exact(a,['kind','at','eventId','price','shares'])&&a.kind==='single-matched-print'){
    if(a.at!==frame.at||!krxPaperPrice(a.price)||!Number.isSafeInteger(a.shares)||a.shares<1||
        q.open!==a.price||q.openVolume!==a.shares)fail('frame-open-print-mismatch');
    event(a);hasOpenPrint=true;
  }else if(!exact(a,['kind','at'])||a.kind!=='confirmed-no-open-print'||a.at!==frame.at||q.open!==null||q.openVolume!==0)
    fail('frame-open-print-mismatch');
  if(exact(c,['kind','at','eventId','price'])&&c.kind==='frame-close-mark'){
    if(c.at!==frame.closeAt||!krxPaperPrice(c.price)||q.close!==c.price)fail('frame-close-mark-mismatch');
    event(c);
  }else if(!exact(c,['kind','at'])||c.kind!=='explicit-no-mark'||c.at!==frame.closeAt||q.close!==null)
    fail('frame-close-mark-mismatch');
  return hasOpenPrint;
}
function checkHalt(r,frame){
  if(!exact(r,['symbol','intervals'])||!Array.isArray(r.intervals)||r.intervals.length<1||r.intervals.length>60)
    fail('halt-coverage-incomplete');
  let cursor=frame.at,halted=false;
  for(const row of r.intervals){
    if(!exact(row,['from','to','state'])||row.from!==cursor||!stamp(row.to)||row.to<=cursor||
        row.to>frame.closeAt||!['trading','halted'].includes(row.state))fail('halt-coverage-incomplete');
    halted||=row.state==='halted';cursor=row.to;
  }
  if(cursor!==frame.closeAt)fail('halt-coverage-incomplete');
  return halted;
}
export function validateKrxPaperWeekExecutionProof({source,day,frame,expectedSymbols,proof,artifacts,notAfter=new Date()}){
  allowed(source);
  if(!(notAfter instanceof Date)||!Number.isFinite(+notAfter)||!exact(frame,['at','closeAt','quotes'])||
     !stamp(frame.at)||!stamp(frame.closeAt)||Date.parse(frame.closeAt)-Date.parse(frame.at)!==1800000||
     Date.parse(frame.at)%1800000||kstDay(frame.at)!==day||kstDay(frame.closeAt)!==day||!object(frame.quotes))
    fail('invalid-execution-frame');
  if(!Array.isArray(expectedSymbols)||!expectedSymbols.length||expectedSymbols.length>20||
      !expectedSymbols.every(krxSymbol)||new Set(expectedSymbols).size!==expectedSymbols.length||
      Object.keys(frame.quotes).length!==expectedSymbols.length||!expectedSymbols.every(s=>Object.hasOwn(frame.quotes,s)))
    fail('execution-evidence-symbol-mismatch');
  if(!exact(proof,['kind','version','at','closeAt','digests'])||proof.version!==1||proof.kind!=='krx-paper-week-execution-proof'||
     proof.at!==frame.at||proof.closeAt!==frame.closeAt||!exact(proof.digests,fields)||!exact(artifacts,fields))
    fail('invalid-execution-proof');
  const data=Object.fromEntries(fields.map(k=>[k,readSource(k,artifacts,proof.digests[k],frame,day,+notAfter,expectedSymbols)]));
  const events=new Set(),paperOpenSymbols=[];
  for(const s of expectedSymbols){
    const q=frame.quotes[s],action=data.actions.get(s);
    if(!exact(q,['open','openVolume','close','halted','corporateAction']))fail('invalid-execution-quote');
    const hasOpenPrint=checkTrades(q,data.trades.get(s),frame,events),halted=checkHalt(data.halts.get(s),frame);
    if(!exact(action,['symbol','sessionState'])||!['confirmed-no-action','confirmed-action'].includes(action.sessionState))
      fail('corporate-action-unverified');
    const corporateAction=action.sessionState==='confirmed-action';
    if(q.halted!==halted||q.corporateAction!==corporateAction)fail('execution-status-mismatch');
    if(hasOpenPrint&&!halted&&!corporateAction)paperOpenSymbols.push(s);
  }
  return {kind:'krx-paper-week-execution-check',version:1,source:'synthetic',scope:'synthetic-frame-inputs-only',permitsActualCapture:false,at:frame.at,
    checkedSymbols:[...expectedSymbols],paperOpenSymbols,accountLiquidityVerified:false,actualFillsVerified:false};
}
export function makeKrxPaperWeekExecutionProof(args){
  allowed(args.source);
  const digests=Object.fromEntries(fields.map(k=>[k,sha(bytesFor(args.artifacts,k))]));
  const proof={kind:'krx-paper-week-execution-proof',version:1,at:args.frame?.at,closeAt:args.frame?.closeAt,digests};
  validateKrxPaperWeekExecutionProof({...args,proof});
  return proof;
}
