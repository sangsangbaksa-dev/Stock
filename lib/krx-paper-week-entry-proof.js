// A byte digest binds a snapshot to an existing scanner archive. Neither that
// digest nor this parser is a provider attestation, permission, or execution price.
import {createHash} from 'node:crypto';
import {lstat,open} from 'node:fs/promises';
import {join} from 'node:path';
import {krxEntryStatus,markets,seoulDay} from './krx-universe.js';
import {krxSymbol} from '../public/krx-result.js';
import {cleanIndustryLabel,groupKrxSectors} from '../public/krx-industry.js';
import {krxBarMs,krxReviewPolicy} from '../public/trade-case.js';

const limit=8*1024*1024;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const iso=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x)&&
  Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const dayOk=x=>typeof x==='string'&&/^20\d\d-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&
  new Date(Date.parse(x+'T00:00:00Z')).toISOString().slice(0,10)===x;
const sector=x=>cleanIndustryLabel(x)?.toLowerCase();
const fail=kind=>{throw Error(kind);};
function archiveSlot(day,{proof}){
  if(!dayOk(day)||!exact(proof,['version','kind','checkedAt','packetSha256'])||proof.version!==1||
      proof.kind!=='krx-paper-week-entry-proof'||!iso(proof.checkedAt)||seoulDay(new Date(proof.checkedAt))!==day||
      typeof proof.packetSha256!=='string'||!/^[a-f0-9]{64}$/.test(proof.packetSha256))fail('invalid-entry-proof');
  return Math.floor(Date.parse(proof.checkedAt)/krxBarMs)*krxBarMs;
}
function basketRows(rows,{strict=false}={}){
  if(!Array.isArray(rows)||rows.length>10)fail('invalid-entry-basket');
  const seen=new Set(),bySector=new Map();
  return rows.map(r=>{
    if(!object(r)||(strict&&!exact(r,['symbol','sector','paperBps']))||!krxSymbol(r.symbol)||seen.has(r.symbol)||
        r.paperBps!==800||typeof r.sector!=='string'||!r.sector||r.sector.length>100||
        r.sector.normalize('NFKC').trim().toLowerCase()!==r.sector||/[\u0000-\u001f\u007f]/u.test(r.sector))
      fail('invalid-entry-basket');
    // Normalize for the concentration test, not for the archived snapshot comparison.
    const key=sector(r.sector);
    if(!key) fail('invalid-entry-basket');
    seen.add(r.symbol);bySector.set(key,(bySector.get(key)||0)+1);
    if(bySector.get(key)>3)fail('invalid-entry-basket');
    return [r.symbol,r.sector,r.paperBps];
  });
}
function compareBasket(a,b){
  return a.length===b.length&&a.every((row,i)=>row.every((val,j)=>val===b[i][j]));
}
function getPacket(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<2||bytes.byteLength>limit)fail('invalid-entry-packet-bytes');
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{fail('invalid-entry-packet-bytes');}
}
const digest=b=>createHash('sha256').update(b).digest('hex');

export function validateKrxPaperWeekEntryProof({day,snapshot,proof,packetBytes,notAfter=new Date()}){
  const slot=archiveSlot(day,{proof});
  if(!(packetBytes instanceof Uint8Array)||packetBytes.byteLength<2||packetBytes.byteLength>limit||
      digest(packetBytes)!==proof.packetSha256)fail('entry-packet-digest-mismatch');
  const p=getPacket(packetBytes),draft=p?.draft,source=p?.paperReplaySnapshot;
  if(draft?.version!==1||draft.market!=='KRX'||draft.state!=='complete'||draft.checkedAt!==proof.checkedAt||
      draft.reviewPolicy!==krxReviewPolicy||p.reviewPolicy!==krxReviewPolicy||!Array.isArray(draft.rows)||draft.rows.length>20||
      draft.rows.some(r=>!krxSymbol(r?.symbol))||new Set(draft.rows.map(r=>r.symbol)).size!==draft.rows.length||
      !object(p.entryEligibility)||!Array.isArray(p.issues)||p.issues.length>20||p.issues.some(r=>!krxSymbol(r?.symbol))||
      !object(p.universe?.dates)||!markets.every(m=>p.universe.dates[m]===day))fail('unverified-entry-packet');
  const snapshotKeys=['observedAt','universeAsOf','holdings'];
  if(!exact(snapshot,snapshotKeys)||!exact(source,snapshotKeys)||!iso(snapshot.observedAt)||!iso(snapshot.universeAsOf)||
      snapshot.observedAt!==source.observedAt||snapshot.universeAsOf!==source.universeAsOf||
      !(notAfter instanceof Date)||!Number.isFinite(+notAfter))fail('entry-snapshot-mismatch');
  const captured=Date.parse(source.universeAsOf),observed=Date.parse(source.observedAt);
  // Scanner records scan start, then the current listing capture, then its frozen reference basket.
  if(!(Date.parse(proof.checkedAt)<=captured&&captured<=observed&&observed<=+notAfter&&observed<slot+krxBarMs))
    fail('entry-snapshot-time');
  const rows=basketRows(snapshot.holdings,{strict:true});
  if(!compareBasket(rows,basketRows(source.holdings,{strict:true}))||p.paperBasket?.type!=='equal-weight-paper-reference'||
      p.paperBasket.targetHoldings!==10||p.paperBasket.cashBps!==10000-rows.length*800||
      !compareBasket(rows,basketRows(p.paperBasket.holdings)))fail('entry-snapshot-mismatch');
  if(!rows.length){
    const baseline=p.portfolioBaseline;
    // No holdings inferred from a missing account or unfilled reference basket.
    if(baseline?.version!==1||baseline.source!=='configured'||!Array.isArray(baseline.symbols)||baseline.symbols.length!==0||
        !draft.rows.length||draft.rows.some(r=>r.currentBps!==0))fail('unverified-explicit-cash');
  }
  const groups=groupKrxSectors(draft.rows),counts=new Map();
  for(const [symbol,industry] of rows){
    const index=draft.rows.findIndex(x=>x.symbol===symbol),row=draft.rows[index],group=groups[index];
    if(!row||sector(row.sector)!==sector(industry)||row.quoteAt!==new Date(slot).toISOString()||
        p.issues.some(x=>x.symbol===symbol)||!Object.hasOwn(p.entryEligibility,symbol)||
        krxEntryStatus(p,row).status!=='clear')fail('unverified-direct-equity-entry');
    if(!group)fail('invalid-entry-basket');
    counts.set(group,(counts.get(group)||0)+1);
    if(counts.get(group)>3)fail('invalid-entry-basket');
  }
  return {kind:'krx-paper-week-entry-check',version:1,day,checkedAt:proof.checkedAt,
    packetSha256:proof.packetSha256,symbols:rows.map(r=>r[0]),scope:'scanner-paper-basket-only'};
}

// Helpers for the collector and reader; an untrusted bundle cannot choose the path.
export function makeKrxPaperWeekEntryProof({day,snapshot,packetBytes,notAfter=new Date()}){
  const p=getPacket(packetBytes),proof={version:1,kind:'krx-paper-week-entry-proof',checkedAt:p?.draft?.checkedAt,packetSha256:digest(packetBytes)};
  validateKrxPaperWeekEntryProof({day,snapshot,proof,packetBytes,notAfter});
  return proof;
}
export async function readKrxPaperWeekEntryBytes(root,{day,proof,maxBytes=limit,beforeRead=()=>{}}){
  if(!Number.isSafeInteger(maxBytes)||maxBytes<2||maxBytes>limit)fail('invalid-entry-archive');
  const slot=archiveSlot(day,{proof}),dir=join(root,day);
  const name=new Date(slot).toISOString().slice(11,16).replace(':','')+'Z.json';
  beforeRead();
  if(!(await lstat(dir)).isDirectory())fail('invalid-entry-archive');
  beforeRead();
  const path=join(dir,name),info=await lstat(path);
  if(!info.isFile()||info.nlink!==1||info.size<2||info.size>maxBytes)fail('invalid-entry-archive');
  beforeRead();
  const file=await open(path,'r');
  try{
    beforeRead();
    const stat=await file.stat();
    if(!stat.isFile()||stat.nlink!==1||stat.dev!==info.dev||stat.ino!==info.ino||stat.size!==info.size)fail('invalid-entry-archive');
    const bytes=Buffer.alloc(info.size+1);let n=0;
    while(n<bytes.length){
      beforeRead();
      const {bytesRead}=await file.read(bytes,n,bytes.length-n,null);if(!bytesRead)break;n+=bytesRead;
    }
    beforeRead();
    if(n!==info.size)fail('invalid-entry-archive');
    return bytes.subarray(0,n);
  }finally{await file.close();}
}

export async function readKrxPaperWeekEntryProof(root,{day,snapshot,proof,notAfter=new Date(),beforeRead}){
  const packetBytes=await readKrxPaperWeekEntryBytes(root,{day,proof,beforeRead});
  return validateKrxPaperWeekEntryProof({day,snapshot,proof,packetBytes,notAfter});
}
