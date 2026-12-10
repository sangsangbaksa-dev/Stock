import {crc32,inflateRawSync} from 'node:zlib';

import {exchangeBoards} from '../public/market-scope.js';
import {krxPostEventLabel,krxPostEventStatus} from '../public/krx-event-guard.js';
import {krxDilutionLabel} from '../public/krx-dilution-guard.js';

export const markets=exchangeBoards;
// v2's clear record did not check the independent abnormal-run-up field.
export const krxEntryPolicy=3;
export const seoulDay=date=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',dateStyle:'short'}).format(date);
const equityGroups=new Set(['ST','FS','DR','RT','IF','MF']);
const isDirectEquity=(market,group)=>group==='ST'||market==='KONEX'&&group==='KN';
const decoder=new TextDecoder('euc-kr',{fatal:true});
const maxMasterBytes=8*1024*1024;
// Allow deflate framing/inefficiency and ZIP metadata above the existing
// uncompressed cap; reject the download before buffering a larger response body.
const maxMasterArchiveBytes=maxMasterBytes+64*1024;
// Byte offsets in KIS stocks_info/kis_{kospi,kosdaq,konex}_code_mst.py, after the 61-byte identity block.
const format={
  // shares: 상장주식수(15자리). KIS kis_kospi_code_mst.py '상장주수', kis_kosdaq_code_mst.py '상장 주수(천)'.
  // 단위가 시장마다 다를 수 있어 같은 종목의 날짜별 비율로만 쓴다 (public/krx-dilution-guard.js).
  // cap: 전일 기준 시가총액(억원, 9자리). KIS kis_kospi_code_mst.py '시가총액', kis_kosdaq_code_mst.py '전일기준 시가총액 (억)'.
  KOSPI:{length:288,price:41,halt:60,volume:81,runUp:160,spac:29,etp:22,overheat:32,cap:212,shares:113},
  KOSDAQ:{length:282,price:36,halt:55,volume:76,runUp:155,spac:24,caution:30,etp:18,overheat:27,cap:206,shares:108},
  KONEX:{length:245,price:2,halt:21,volume:42,runUp:121}
};

function parseMaster(market,archive) {
  const filename=market.toLowerCase()+'_code.mst';
  const nameEnd=30+archive.readUInt16LE(26);
  if (archive.readUInt32LE(0)!==0x04034b50 || archive.readUInt16LE(8)!==8 ||
      archive.subarray(30,nameEnd).toString()!==filename) throw Error(market+' 마스터 ZIP 형식 오류');
  const start=nameEnd+archive.readUInt16LE(28);
  const bytes=inflateRawSync(archive.subarray(start,start+archive.readUInt32LE(18)),{maxOutputLength:maxMasterBytes});
  if (bytes.length!==archive.readUInt32LE(22) || crc32(bytes)!==archive.readUInt32LE(14)) throw Error(market+' 마스터 손상');
  const dosDate=archive.readUInt16LE(12);
  const date=[1980+(dosDate>>9),dosDate>>5&15,dosDate&31].map(n=>String(n).padStart(2,'0')).join('-');
  const spec=format[market];
  const listings=[],shortIds=new Set();
  let cursor=0,duplicate=false;
  while (cursor<bytes.length) {
    const newline=bytes.indexOf(10,cursor);
    const end=newline===-1?bytes.length:newline;
    const row=bytes.subarray(cursor,bytes[end-1]===13?end-1:end);
    cursor=end+1;
    if (row.length!==spec.length) throw Error(market+' 마스터 필드 규격 변경');
    const fields=row.subarray(61).toString('ascii');
    const group=fields.slice(0,2),listedGroup=equityGroups.has(group)||isDirectEquity(market,group);
    const symbol=row.subarray(0,9).toString('ascii').trim();
    const canonical=/^[0-9A-Z]{6}$/.test(symbol);
    // A canonical identity can contradict another row even if this product type
    // is deliberately excluded from the stock choices. Longer non-stock IDs
    // are not converted or truncated to six characters.
    if(canonical){
      if(shortIds.has(symbol))duplicate=true;
      shortIds.add(symbol);
    }
    if(!listedGroup)continue;
    const name=decoder.decode(row.subarray(21,61)).trim();
    if(!canonical||!name)throw Error(market+' 종목 식별자 오류');
    const price=fields.slice(spec.price,spec.price+9),volume=fields.slice(spec.volume,spec.volume+12);
    if (!/^\d+$/.test(price) || !/^\d+$/.test(volume)) throw Error(market+' 기준가·거래량 형식 오류');
    const status=fields.slice(spec.halt,spec.halt+3);
    const blocked=status[0]==='Y'?'거래정지':status[1]==='Y'?'정리매매':status[2]==='Y'?'관리종목':
      market!=='KONEX' && fields[16]==='Y'?'저유동성':Number(price)*Number(volume)===0?'기준가 또는 전일 거래량 없음':null;
    // KIS master: market warning 00=none; 01/02/03 are progressively restrictive.
    // Warning codes and risk flags must be known. For board ST rows the
    // provider sends the non-ETP field as space (observed) or 0 (documented).
    const alarm=fields.slice(spec.halt+3,spec.halt+5);
    const flags=status+fields.slice(spec.halt+5,spec.halt+7)+
      (spec.spac==null?'':fields[spec.spac])+(spec.caution==null?'':fields[spec.caution])+
      (market==='KONEX'?'':fields[16]);
    const etp=spec.etp==null?'0':fields[spec.etp];
    const overheat=spec.overheat==null?'0':fields[spec.overheat];
    // KIS 이상급등(종목여부): separate from market warning, short-sale heat and
    // short-term overheating. For KONEX the official parser indexes row[-63:-62].
    const runUp=fields[spec.runUp];
    const entryBlock=blocked||(!isDirectEquity(market,group)?'직접 주권 대상 아님':
      ['1','2','3','4'].includes(etp)?'상장지수상품 제외':
      ['1','2','3'].includes(overheat)?'단기과열 또는 지정예고':
      ['01','02','03'].includes(alarm)?'시장경보 지정':
      fields[spec.spac]==='Y'?'기업인수목적회사':
      fields[spec.caution]==='Y'?'투자주의 환기':
      fields[spec.halt+5]==='Y'?'시장경보 예고':
      fields[spec.halt+6]==='Y'?'불성실공시':
      runUp==='Y'?'이상급등 지정':runUp!=='N'?'당일 이상급등 상태 미확인':
      alarm!=='00'||!/^[NY]+$/.test(flags)||!['0',' '].includes(etp)||overheat!=='0'?'당일 상품 또는 위험 상태 미확인':null);
    const listing={market,symbol,name,blocked,group,entryBlock,basePrice:Number(price),previousVolume:Number(volume)};
    if(spec.cap!=null){
      // Optional: a blank or malformed cap only drops this row back to turnover order.
      const cap=fields.slice(spec.cap,spec.cap+9).trim();
      listing.marketCapEok=/^\d+$/.test(cap)&&Number(cap)>0?Number(cap):null;
    }
    if(spec.shares!=null){
      const shares=fields.slice(spec.shares,spec.shares+15).trim();
      listing.listedShares=/^\d+$/.test(shares)&&Number.isSafeInteger(Number(shares))&&Number(shares)>0?Number(shares):null;
    }
    listings.push(listing);
  }
  return {date,listings,shortIds,duplicate};
}

function assertBoard(market,file) {
  if(file.duplicate)throw Error(market+' 마스터 종목코드 중복');
  if(!file.listings.length)throw Error(market+' 주식 목록 없음');
}
export function readMaster(market,archive) {
  const parsed=parseMaster(market,archive);
  assertBoard(market,parsed);
  const {date,listings}=parsed;
  return {date,listings};
}

const cancelMasterBody=body=>{
  // Cancel rather than draining an unexpected response. Native fetch also
  // carries the same deadline through body reads.
  if(typeof body?.cancel==='function')void body.cancel().catch(()=>{});
};
async function readMasterBody(market,url,response){
  const limitError=()=>Error(market+' 마스터 압축 파일 전송 크기 제한 초과');
  if(!response.ok||response.redirected||(response.url&&response.url!==url)||!response.body?.getReader){
    cancelMasterBody(response.body);
    throw Error(market+' 마스터 조회 실패 ('+response.status+')');
  }
  const length=response.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>maxMasterArchiveBytes)){
    cancelMasterBody(response.body);throw limitError();
  }
  const reader=response.body.getReader();
  // A geometrically grown buffer bounds allocations even when many tiny chunks
  // arrive. A smaller declared length is only a capacity hint, not a trusted cap.
  let used=0,out=Buffer.allocUnsafe(Math.max(32,Math.min(64*1024,length===null?64*1024:Number(length))));
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if(!(value instanceof Uint8Array))throw Error(market+' 마스터 전송 형식 오류');
      const end=used+value.byteLength;
      if(end>maxMasterArchiveBytes)throw limitError();
      if(end>out.length){
        const grown=Buffer.allocUnsafe(Math.min(maxMasterArchiveBytes,Math.max(end,2*out.length)));
        out.copy(grown,0,0,used);out=grown;
      }
      out.set(value,used);used=end;
    }
    if(used<30)throw Error(market+' 마스터 ZIP 형식 오류');
    return out.subarray(0,used);
  }catch(error){cancelMasterBody(reader);throw error;}
  finally{reader.releaseLock();}
}
async function fetchBoard(market,get=globalThis.fetch) {
  const url='https://new.real.download.dws.co.kr/common/master/'+market.toLowerCase()+'_code.mst.zip';
  let response;
  try{response=await get(url,{signal:AbortSignal.timeout(12000),redirect:'error'});}
  catch{throw Error(market+' 마스터 조회 실패');}
  return parseMaster(market,await readMasterBody(market,url,response));
}

function crossBoardConflicts(entries) {
  const owner=new Map(),conflicted=new Set();
  for(const [market,file] of entries)for(const symbol of file.shortIds){
    const previous=owner.get(symbol);
    if(previous!==undefined){conflicted.add(previous);conflicted.add(market);}
    else owner.set(symbol,market);
  }
  return conflicted;
}
function assembleBoards(entries) {
  for(const [market,file] of entries)assertBoard(market,file);
  if(crossBoardConflicts(entries).size)throw Error('목록 공급처 종목코드 중복');
  const dates=Object.fromEntries(entries.map(([market,file])=>[market,file.date]));
  const listings=entries.flatMap(([,file])=>file.listings);
  return {dates,listings};
}

// Automation requires every current master. A partial result is search-only.
export async function fetchUniverse(get=globalThis.fetch) {
  return assembleBoards(await Promise.all(markets.map(async market=>[market,await fetchBoard(market,get)])));
}

export async function fetchSearchUniverse(get=globalThis.fetch) {
  const files=await Promise.allSettled(markets.map(async market=>[market,await fetchBoard(market,get)]));
  const available=files.filter(file=>file.status==='fulfilled').map(file=>file.value);
  // An internal duplicate or an excluded-only board is not searchable, but its
  // parsed identities still invalidate any cross-board ambiguity.
  const conflicted=crossBoardConflicts(available);
  const independent=available.filter(([market,file])=>!conflicted.has(market)&&!file.duplicate&&file.listings.length);
  if(!independent.length) throw Error('국내 상장 종목 목록 조회 실패');
  return assembleBoards(independent);
}

const calendarDayMs=86400000;
const halfHourMs=1800000;
const mondayEpoch=Date.UTC(1970,0,5);
const defaultSessionSlots=13;

export function candidateRotation({day,slot,session}) {
  const serial=(Date.parse(day+'T00:00:00Z')-mondayEpoch)/calendarDayMs;
  const daysInWeek=serial%7;
  const offset=(slot-session?.start)/halfHourMs-1;
  if(!Number.isSafeInteger(serial)||serial<0||daysInWeek>=5||
      !Number.isSafeInteger(offset)||offset<0) throw Error('국내 주식 순환 조회의 거래일·슬롯이 유효하지 않습니다.');
  // Consume no candidate slots on weekends. A repeating weekly gap can otherwise
  // permanently exclude some symbols when the pool size divides the weekly stride.
  const weekdays=Math.floor(serial/7)*5+daysInWeek;
  return weekdays*defaultSessionSlots+offset;
}

export function selectCoverage(listings,positions,rotation=null) {
  // An OTC/search-only row must never reach the automated quote or allocation pipeline.
  const listed=listings.filter(row=>markets.includes(row.market));
  const holdings=Object.keys(positions || {}).filter(symbol=>positions[symbol]>0);
  if (holdings.some(symbol=>!listed.some(row=>row.symbol===symbol))) throw Error('보유 종목과 현재 KRX 상장 목록을 대조하세요. 장외 종목은 자동 분석에서 제외됩니다.');
  const held=new Set(holdings);
  // Fixed slots go to the largest companies by previous-day market cap. In a 2013-2026 KRX
  // replay the turnover-ranked top ten lost money with a deep drawdown while the cap-ranked
  // ten traded a quarter as often (docs/krx-event-guard.md). Rows without a cap keep turnover order after them.
  const turnover=row=>row.basePrice*row.previousVolume;
  const cap=row=>Number.isFinite(row.marketCapEok)&&row.marketCapEok>0?row.marketCapEok:null;
  const candidates=listed.filter(row=>!row.blocked && row.entryBlock===null && isDirectEquity(row.market,row.group) && !held.has(row.symbol))
    .sort((a,b)=>(cap(a)===null)-(cap(b)===null) || (cap(b)??0)-(cap(a)??0) || turnover(b)-turnover(a) || a.symbol.localeCompare(b.symbol));
  const selected=candidates.slice(0,rotation===null?10:7);
  if (Number.isSafeInteger(rotation) && rotation>=0) {
    // One rotating pool across every eligible domestic listing; no source-board quota.
    const pool=candidates.slice(7).sort((a,b)=>a.symbol.localeCompare(b.symbol));
    const take=Math.min(3,pool.length);
    const start=take?(rotation%pool.length)*take%pool.length:0;
    for(let i=0;i<take;i++) selected.push(pool[(start+i)%pool.length]);
  }
  return [...listed.filter(row=>held.has(row.symbol)),...selected];
}

// Missing or inconsistent evidence is unknown; a nonempty block is an observed exclusion.
export function krxEntryStatus(packet,row) {
  const at=new Date(packet?.draft?.checkedAt), evidence=packet?.entryEligibility?.[row?.symbol];
  if(!Number.isFinite(+at)||evidence?.policy!==krxEntryPolicy||!markets.includes(evidence.market)||
    evidence.market!==row.listingMarket||!isDirectEquity(evidence.market,evidence.group)) return {status:'unknown'};
  const day=seoulDay(at);
  if(evidence.day!==day||packet.universe?.dates?.[evidence.market]!==day) return {status:'unknown'};
  if(evidence.block===null) return {status:'clear'};
  return typeof evidence.block==='string'&&evidence.block.trim()&&evidence.block.length<=64
    ?{status:'blocked',reason:evidence.block}:{status:'unknown'};
}

// Validate against the local original packet (its bytes are bound to the claim), not a model result.
export function validateKrxEntryEligibility(packet,result) {
  for (const row of result.rows) {
    if (!Number.isInteger(row.currentBps)||!Number.isInteger(row.targetBps)||row.targetBps<=row.currentBps) continue;
    const original=packet.draft.rows.find(item=>item.symbol===row.symbol);
    if (!original||row.currentBps!==original.currentBps||krxEntryStatus(packet,original).status!=='clear')
      throw Error(row.symbol+' 신규 편입·비중 확대에는 당일 직접 주권과 위험 상태 확인이 필요합니다.');
    const daily=Array.isArray(packet.daily)?packet.daily.find(item=>item?.symbol===row.symbol):null;
    const event=krxPostEventStatus(daily?.bars);
    if (event.status!=='clear')
      throw Error(row.symbol+' 최근 급등락·거래량 급증 뒤에는 모의 확대를 하지 않습니다 ('+krxPostEventLabel(event)+').');
    // 확인된 신주 상장·희석 공시만 막는다. 기록이 짧거나 없는 상태는 차단 근거로 쓰지 않는다.
    const dilution=packet.dilution?.[row.symbol];
    if (dilution?.status==='dilution')
      throw Error(row.symbol+' 최근 신주 상장·희석 공시 뒤에는 모의 확대를 하지 않습니다 ('+krxDilutionLabel(dilution)+').');
  }
}
