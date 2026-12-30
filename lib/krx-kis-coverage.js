// Count the current master locally. No quote, account, position or order data is read.
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {krxSymbol} from '../public/krx-result.js';
import {krxBarMs} from '../public/trade-case.js';
import {decodeKrxAutoBytes,krxAutoPacketLimit,readKrxAutoBytes} from './krx-auto-file.js';
import {krxSessionBounds} from './krx-feed.js';
import {parseKisJson} from './krx-kis-input.js';
import {candidateRotation,markets,seoulDay,selectCoverage} from './krx-universe.js';

const amount=value=>Number.isSafeInteger(value)&&value>=0;
const block=value=>value===null||typeof value==='string'&&value.length<=64&&!!value.trim();
const supports=r=>['KOSPI','KOSDAQ'].includes(r.market)&&r.group==='ST';

async function readMaster(folder,day){
  const reject=reason=>({reason});
  try{
    const bytes=await readKrxAutoBytes(join(folder,'universe.json'),krxAutoPacketLimit);
    if(bytes===undefined)return reject('master-missing');
    const master=parseKisJson(decodeKrxAutoBytes(bytes)),{source,dates,counts,listings}=master;
    if(Object.hasOwn(master,'synthetic')||source!=='한국투자증권 종목 마스터'||!Array.isArray(listings)||listings.length>20_000||
        !markets.every(m=>Number.isSafeInteger(counts?.[m])&&counts[m]>0))return reject('master-invalid');
    if(!markets.every(m=>dates?.[m]===day))return reject('master-date-mismatch');
    const boards=Object.fromEntries(markets.map(m=>[m,{listed:0,screenedIn:0,previewScope:0}]));
    const ids=new Set();
    let screenedIn=0,previewScope=0;
    for(const r of listings){
      if(!markets.includes(r?.market)||Object.hasOwn(r,'synthetic')||!krxSymbol(r.symbol)||ids.has(r.symbol)||typeof r.name!=='string'||!r.name.trim()||
        !amount(r.basePrice)||!amount(r.previousVolume)||!block(r.blocked)||!block(r.entryBlock)||
        typeof r.group!=='string'||r.marketCapEok!=null&&!amount(r.marketCapEok))return reject('master-invalid');
      ids.add(r.symbol);
      const board=boards[r.market];
      board.listed++;
      if(r.entryBlock!==null)continue;
      if(r.blocked!==null||!r.basePrice||!r.previousVolume||
        !(r.group==='ST'||r.market==='KONEX'&&r.group==='KN'))return reject('master-conflict');
      board.screenedIn++;screenedIn++;
      if(supports(r)){board.previewScope++;previewScope++;}
    }
    if(markets.some(m=>boards[m].listed!==counts[m]))return reject('master-count-mismatch');
    return {listings,boards,screenedIn,previewScope,digest:createHash('sha256').update(bytes).digest('hex')};
  }catch{return reject('master-invalid');}
}

// The scanner packet is a past observation. A later master can halt a symbol
// while its packet is still fresh. Bind every VTS read to the current local copy.
export async function verifyKisMaster(folder,day,decision,cycleSymbol){
  const {listings,digest,reason}=await readMaster(folder,day);
  if(reason)return {reason};
  if(cycleSymbol!==undefined){
    const r=listings.find(item=>item.symbol===cycleSymbol);
    if(!r||!supports(r)||r.entryBlock!==null)return {reason:'master-ineligible'};
  }
  if(decision){
    const rows=new Map(listings.map(r=>[r.symbol,r]));
    for(const item of decision.portfolio){
      if(item.symbol!==decision.symbol&&!item.currentBps)continue;
      const r=rows.get(item.symbol);
      if(!r||r.market!==item.listingMarket||!supports(r)||r.entryBlock!==null)return {reason:'master-ineligible'};
    }
  }
  return {digest};
}

export async function inspectKisUniverse(folder,now=new Date()){
  const day=seoulDay(now),report={version:1,kind:'kis-master-coverage',day,
    networkRequests:0,credentialRead:false,submission:false,liveTrading:false};
  const reject=reason=>({...report,state:'blocked',reason});
  try{
    const {listings,boards,screenedIn,previewScope,reason}=await readMaster(folder,day);
    if(reason)return reject(reason);
    // A what-if for the regular slots before 15:30, not proof the scanner was
    // active or the exchange was open. Never use users' holdings for this metric.
    const session=krxSessionBounds(day);
    if(!session)return reject('non-weekday-master');
    const unique=new Set(),eligible=new Set();
    let slots=0;
    for(let slot=session.start+krxBarMs;slot<session.end;slot+=krxBarMs){
      slots++;
      for(const r of selectCoverage(listings,{},candidateRotation({day,slot,session}))){
        unique.add(r.symbol);
        if(supports(r))eligible.add(r.symbol);
      }
    }
    return {...report,state:'counted',boards,listed:listings.length,screenedIn,excluded:listings.length-screenedIn,previewScope,
      hypothetical:{session:'09:00-15:30 KST',holdings:0,slots,uniqueSelections:unique.size,inPreviewScope:eligible.size},
      note:'로컬 마스터의 분류와 정규장 가정입니다. 시세 수신, 거래 가능 여부, 실제 감시 범위는 확인하지 않습니다.'};
  }catch{return reject('master-invalid');}
}
