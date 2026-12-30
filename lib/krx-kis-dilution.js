// A scanner packet predates its review. Reapply the same increase-only rule to
// the local archive as it exists now, including alerts and later backfills.
import {lstat,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {KRX_DILUTION_GUARD,krxDilutionStatus} from '../public/krx-dilution-guard.js';
import {krxSymbol} from '../public/krx-result.js';
import {decodeKrxAutoBytes,krxAutoPacketLimit,readKrxAutoBytes} from './krx-auto-file.js';
import {krxDilutionBackfillFile} from './krx-disclosures.js';
import {parseKisJson} from './krx-kis-input.js';
import {seoulDay} from './krx-universe.js';

const validDay=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&
  new Date(s).toISOString().slice(0,10)===s;
function check(value){if(!value)throw Error('Invalid local archive');}
async function index(folder,day,kind){
  const path=join(folder,kind);
  let info;
  try{info=await lstat(path);}catch(error){if(error.code==='ENOENT')return [];throw error;}
  check(info.isDirectory());
  const names=await readdir(path);
  if(kind==='disclosures')check(!names.includes('.poll')&&!names.includes('.backfill'));
  const days=names.filter(x=>/^\d{4}-\d\d-\d\d\.json$/.test(x)&&x.slice(0,10)<=day).sort();
  const from=Date.parse(day)-KRX_DILUTION_GUARD.lookbackDays*86400000;
  const wanted=kind==='shares'?days.slice(-KRX_DILUTION_GUARD.lookbackSessions-1):
    days.filter(x=>Date.parse(x.slice(0,10))>=from);
  if(kind==='disclosures'&&names.includes(krxDilutionBackfillFile))wanted.push(krxDilutionBackfillFile);
  return Promise.all(wanted.map(async name=>{
    const file=join(path,name),st=await lstat(file,{bigint:true});
    check(st.isFile()&&st.nlink===1n&&st.size>0n&&st.size<=BigInt(krxAutoPacketLimit));
    const date=name===krxDilutionBackfillFile?null:name.slice(0,10);
    check(date===null||validDay(date));
    return {kind,file,date,stamp:[st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs]};
  }));
}

function collectFilings(data,date,day,symbol,now,filings){
  check(data.source==='OpenDART'&&data.complete===true&&typeof data.checkedAt==='string'&&Date.parse(data.checkedAt)<=+now&&
    (!Object.hasOwn(data,'conflicts')||Array.isArray(data.conflicts)&&!data.conflicts.includes(symbol)));
  let rows;
  if(date){
    check(data.day===date&&seoulDay(new Date(data.checkedAt))===date&&Array.isArray(data.currentMaterial)&&
      (!Object.hasOwn(data,'alerts')||Array.isArray(data.alerts)));
    rows=data.currentMaterial.concat(data.alerts??[]);
  }else{
    check(data.scope==='dilutive-filings-only'&&validDay(data.from)&&validDay(data.to)&&data.from<=data.to&&data.to<=day&&
      Array.isArray(data.filings)&&data.count===data.filings.length);
    rows=data.filings;
  }
  for(const row of rows){
    check(krxSymbol(row?.symbol)&&typeof row.title==='string'&&row.title.trim()&&validDay(row.publishedDate)&&
      (date?row.publishedDate===date:row.publishedDate>=data.from&&row.publishedDate<=data.to));
    if(row.symbol===symbol)filings.push({publishedDate:row.publishedDate,title:row.title});
  }
}

// Hold the index only in memory for this one attempt. Any replacement, addition
// or deletion during a read invalidates the entire attempt. Missing historical
// days remain unknown, just as in the scanner. They do not prove a clean record.
export async function verifyKisDilution(folder,day,symbol,now,initial){
  try{
    const files=[...await index(folder,day,'disclosures'),...await index(folder,day,'shares')];
    if(initial)return isDeepStrictEqual(initial,files)?{files}:{reason:'inputs-changed'};
    const history=[],filings=[];
    for(const {kind,file,date} of files){
      const data=parseKisJson(decodeKrxAutoBytes(await readKrxAutoBytes(file,krxAutoPacketLimit)));
      check(data.version===1&&!Object.hasOwn(data,'synthetic'));
      if(kind==='disclosures'){
        collectFilings(data,date,day,symbol,now,filings);
      }else{
        check(data.source==='한국투자증권 종목 마스터'&&data.day===date&&data.shares&&typeof data.shares==='object'&&!Array.isArray(data.shares));
        if(!Object.hasOwn(data.shares,symbol))continue;
        const shares=data.shares[symbol];
        check(Number.isSafeInteger(shares)&&shares>0);
        history.push({day:date,shares});
      }
    }
    return krxDilutionStatus({history,filings,day}).status==='dilution'?{reason:'dilution'}:{files};
  }catch{return {reason:'dilution-unverified'};}
}
