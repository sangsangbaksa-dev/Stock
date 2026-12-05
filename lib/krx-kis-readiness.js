// Local-only diagnostics. No credential/token/account/attempt database is read.
// No files are created, no provider contact, no grant recording/activation.
import {lstat,opendir,open} from 'node:fs/promises';
import {join} from 'node:path';
import {canCaptureKisQuote} from './krx-kis-readonly-capture.js';
import {inspectKisMinuteCapture} from './krx-kis-capture.js';
const filesystem={lstat,opendir,open};
const isDate=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&
  new Date(Date.parse(d+'T00:00:00Z')).toISOString().slice(0,10)===d;
const kstDay=ms=>new Date(ms+9*3600000).toISOString().slice(0,10);
const privateMode=s=>process.platform==='win32'||(s.mode&0o077)===0;
const scopePath=(root)=>join(root,'kis-quotes');
async function onlyDir(path,fs){
  const s=await fs.lstat(path);if(!s.isDirectory()||!privateMode(s))throw Error('private-directory-required');
}
async function readLimited(path,cap,meter,fs){
  const s=await fs.lstat(path);
  if(!s.isFile()||s.nlink!==1||!privateMode(s)||s.size<2||s.size>cap)throw Error('invalid-file');
  if(meter.bytes+s.size>32*1024*1024)throw Error('scan-limit');
  const file=await fs.open(path,'r');
  try{
    const info=await file.stat();
    if(!info.isFile()||info.nlink!==1||info.ino!==s.ino||info.dev!==s.dev||info.size!==s.size||!privateMode(info))throw Error('invalid-file');
    meter.bytes+=info.size;
    const b=Buffer.alloc(info.size+1);let n=0;
    while(n<b.length){const {bytesRead}=await file.read(b,n,b.length-n,null);if(!bytesRead)break;n+=bytesRead;}
    if(n!==info.size)throw Error('invalid-file');
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,n)));
  }finally{await file.close();}
}
export function describeKisLocalQuoteScope(record,now=new Date()){
  if(!(now instanceof Date)||!Number.isFinite(+now))throw Error('invalid-diagnostic-clock');
  if(!isDate(record?.validFrom)||!isDate(record?.validThrough)||!Array.isArray(record?.symbols)||!record.symbols.length||
      !canCaptureKisQuote(record,{symbol:record.symbols[0],day:record.validFrom},new Date(record.validFrom+'T12:00:00+09:00')))
    return {state:'invalid'};
  const today=kstDay(+now);
  return {state:today<record.validFrom?'not-yet-effective':today>record.validThrough?'expired':'record-current',
    validFrom:record.validFrom,validThrough:record.validThrough,allowedSymbols:record.symbols.length};
}
async function inspectStoredRanges(root,record,day,clock,fs){
  const store=join(scopePath(root),'captures'),daily=join(store,day),notRead=state=>({day,state,fullTradingDayProven:false});
  try{await onlyDir(store,fs);await onlyDir(daily,fs);}catch(e){return notRead(e.code==='ENOENT'?'no-local-capture-folder':'unreadable');}
  const candidates=[];let scanned=0,ignored=0;
  try{
    const dir=await fs.opendir(daily);
    for await(const entry of dir){
      if(++scanned>520)return notRead('inventory-limit');
      const found=/^([0-9A-Z]{6})-((?:09|1[0-5])(?:00|30))\.json$/.exec(entry.name);
      if(!found||found[2]>'1500'||!record.symbols.includes(found[1])){ignored++;continue;}
      candidates.push({name:entry.name,symbol:found[1],label:found[2].slice(0,2)+':'+found[2].slice(2)});
      if(candidates.length>260)return notRead('inventory-limit');
    }
  }catch{return notRead('unreadable');}
  const meter={bytes:0},counts={checkedFiles:0,completeRanges:0,partialRanges:0,noTradeRanges:0,
    invalidFiles:0,receivedMinuteLabels:0,missingLabelsWithinFiles:0,distinctSymbolsWithValidFiles:0};
  const symbols=new Set();
  const current=async symbol=>{
    try{
      const latest=await readLimited(join(scopePath(root),'authorization.json'),8192,{bytes:0},fs);
      return canCaptureKisQuote(latest,{symbol,day},clock())&&latest.authorizationRef===record.authorizationRef&&
        latest.validFrom===record.validFrom&&latest.validThrough===record.validThrough&&
        latest.symbols.length===record.symbols.length&&latest.symbols.every(s=>record.symbols.includes(s));
    }catch{return false;}
  };
  for(const {name,symbol,label} of candidates){
    if(!await current(symbol))return notRead('authorization-changed');
    try{
      const raw=await readLimited(join(daily,name),512*1024,meter,fs),r=inspectKisMinuteCapture(raw,{now:clock()});
      if(r.source!=='operator-export'||r.day!==day||r.symbol!==symbol||r.fromLabel!==label)throw Error('file-capture-mismatch');
      symbols.add(symbol);counts.receivedMinuteLabels+=r.receivedLabels;counts.missingLabelsWithinFiles+=r.missingLabels.length;
      if(r.status==='complete-label-range')counts.completeRanges++;else if(r.status==='incomplete')counts.partialRanges++;else counts.noTradeRanges++;
    }catch(e){if(e.message==='scan-limit')return notRead('inventory-limit');counts.invalidFiles++;}
    counts.checkedFiles++;
  }
  // Do not publish prior counts after the reference or allowed symbol set was revoked.
  for(const s of symbols.size?symbols:[record.symbols[0]])if(!await current(s))return notRead('authorization-changed');
  counts.distinctSymbolsWithValidFiles=symbols.size;
  return {day,state:counts.invalidFiles?'contains-invalid-files':'inspected',ignoredEntries:ignored,...counts,fullTradingDayProven:false};
}
export async function readKisQuoteReadiness(privateRoot,{day=null,now:fixedTime,fs=filesystem}={}){
  const clock=fixedTime===undefined?()=>new Date():()=>fixedTime,now=clock();
  if(!(now instanceof Date)||!Number.isFinite(+now)||(day!==null&&!isDate(day)))throw Error('invalid-diagnostic-date');
  const report={version:1,kind:'local-kis-quote-readiness',asOf:now.toISOString(),scope:null,networkRequests:0,
    actualProviderPermission:'not-verified',credentialOrToken:'not-inspected',activation:'explicit-local-command-only',
    modelSharing:false,orders:false};
  let grant;
  try{
    await onlyDir(privateRoot,fs);await onlyDir(scopePath(privateRoot),fs);
    grant=await readLimited(join(scopePath(privateRoot),'authorization.json'),8192,{bytes:0},fs);
    report.scope=describeKisLocalQuoteScope(grant,now);
  }catch(e){report.scope={state:e.code==='ENOENT'?'missing':e.code==='EACCES'||e.code==='EPERM'?'unreadable':'invalid-or-unreadable'};}
  if(day!==null){
    if(report.scope.state!=='record-current'||day<report.scope.validFrom||day>report.scope.validThrough||day>kstDay(+now)){
      report.inventory={day,state:'not-inspected-outside-current-scope',fullTradingDayProven:false};
    }else{
      report.inventory=await inspectStoredRanges(privateRoot,grant,day,clock,fs);
      if(report.inventory.state==='authorization-changed')report.scope={state:'changed-during-check'};
    }
  }
  return report;
}
