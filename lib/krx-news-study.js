import {classifyDisclosure} from './krx-disclosures.js';
import {krxSymbol} from '../public/krx-result.js';
import {isKrxSession,krxKnown,assertKnownSpecialOpen,knownKrxObservationHorizonClose} from '../public/krx-sessions.js';
import {restoreKrxResearch,krxResearchMaxDates} from '../public/krx-research-format.js';
import {krxPaperDay,krxPaperObject as object,krxPaperPrice,krxPaperTime,krxReplaySession} from '../public/krx-paper-execution.js';

const HORIZONS=Object.freeze([1,5,20]);
const DAY_MS=86400000;
const RECEIPT=/^\d{14}$/;
const CORP=/^\d{8}$/;
const DISCLOSURE_HOST='https://dart.fss.or.kr/dsaf001/main.do?rcpNo=';
const MAX_ALERTS=8000;
const text=(value,max)=>typeof value==='string'&&value.length<=max&&value.trim()===value&&value.length>0&&
  !/[\u0000-\u001f\u007f]/.test(value);
const dayTime=day=>typeof day==='string'?krxPaperTime(day+'T00:00:00+09:00'):NaN;
const validDay=day=>Number.isFinite(dayTime(day));
const inDay=(at,day)=>Number.isFinite(at)&&krxPaperDay(at)===day;

function parseAlert(row,day,checkedAt){
  if(!object(row)||typeof row.filingId!=='string'||!RECEIPT.test(row.filingId)||
    !row.filingId.startsWith(day.replaceAll('-',''))||row.publishedDate!==day||
    typeof row.corpCode!=='string'||!CORP.test(row.corpCode)||!krxSymbol(row.symbol)||
    !text(row.title,500)||row.url!==DISCLOSURE_HOST+row.filingId||
    row.priceStatus!=='unconfirmed'||row.modelEligible!==false||
    !row.category||row.category!==classifyDisclosure(row.title)) return null;
  const seen=krxPaperTime(row.firstSeenAt);
  if(!inDay(seen,day)||seen>checkedAt) return null;
  return {filingId:row.filingId,corpCode:row.corpCode,symbol:row.symbol,category:row.category,
    title:row.title,url:row.url,firstSeenAt:new Date(seen).toISOString(),observationDay:day};
}

function readDiary(diary,asOf){
  if(!object(diary)||diary.version!==1||diary.source!=='OpenDART'||
    diary.scope!=='domestic-listed-official-filings-only'||diary.complete!==true||diary.hasPublicationTime!==false||
    !validDay(diary.day)||!Array.isArray(diary.alerts)||diary.alerts.length>MAX_ALERTS)
    throw Error('OpenDART의 검증된 로컬 일별 공시 알림 파일을 지정하세요.');
  const checked=krxPaperTime(diary.checkedAt);
  if(!inDay(checked,diary.day)||checked>asOf)throw Error('공시 파일의 확인 시각을 확인하세요.');
  const byReceipt=new Map(),quarantine=[],blocked=new Set(),fingerprints=new Set();
  const receiptRows=new Map();
  const count=id=>receiptRows.set(id,(receiptRows.get(id)||0)+1);
  let exactDuplicates=0;
  for(const raw of diary.alerts){
    const row=parseAlert(raw,diary.day,checked);
    const id=typeof raw?.filingId==='string'&&RECEIPT.test(raw.filingId)?raw.filingId:null;
    if(!row){if(id){blocked.add(id);count(id);}else quarantine.push({filingId:null,reason:'invalid-alert',rowCount:1});continue;}
    const fingerprint=JSON.stringify(row);
    if(fingerprints.has(fingerprint)){exactDuplicates++;continue;}
    fingerprints.add(fingerprint);count(id);
    if(!byReceipt.has(id))byReceipt.set(id,row);
    else blocked.add(id);
  }
  for(const id of [...blocked].sort())quarantine.push({filingId:id,reason:byReceipt.has(id)?'conflicting-receipt':'invalid-alert',rowCount:receiptRows.get(id)});
  const candidates=[...byReceipt.values()].filter(row=>!blocked.has(row.filingId));
  const owners=new Map(),symbols=new Map();
  for(const row of candidates){
    if(!owners.has(row.symbol))owners.set(row.symbol,new Set());
    if(!symbols.has(row.corpCode))symbols.set(row.corpCode,new Set());
    owners.get(row.symbol).add(row.corpCode);
    symbols.get(row.corpCode).add(row.symbol);
  }
  // The scanner's observed ticker conflicts are also grounds not to study
  // old alerts for those tickers. They are never re-mapped by issuer name.
  const previouslyConflicting=new Set(Array.isArray(diary.conflicts)?diary.conflicts.filter(krxSymbol):[]);
  const rows=candidates.filter(row=>{
    if(previouslyConflicting.has(row.symbol)||owners.get(row.symbol).size>1||symbols.get(row.corpCode).size>1){
      quarantine.push({filingId:row.filingId,reason:'conflicting-issuer',rowCount:receiptRows.get(row.filingId)});
      return false;
    }
    return true;
  }).sort((a,b)=>a.firstSeenAt.localeCompare(b.firstSeenAt)||a.filingId.localeCompare(b.filingId));
  quarantine.sort((a,b)=>(a.filingId??'').localeCompare(b.filingId??'')||a.reason.localeCompare(b.reason));
  return {rows,quarantine,exactDuplicates};
}

function readPrices(raw,asOf){
  const input=restoreKrxResearch(raw);
  const {calendar,sessions,source,inputKind}=input??{};
  if(!['synthetic','historical-unverified'].includes(inputKind)||!text(source,160)||
    !object(calendar)||!Object.keys(calendar).length||Object.keys(calendar).length>4000||
    !Array.isArray(sessions)||!sessions.length||sessions.length>krxResearchMaxDates)
    throw Error('출처·자료 종류·거래일 표·일별 시세가 있는 로컬 연구 입력 파일을 지정하세요.');
  for(const [day,session] of Object.entries(calendar)){
    if(!validDay(day)||session!==null&&!krxReplaySession(dayTime(day),calendar))
      throw Error('공식 거래일 표의 날짜와 장 시간 또는 휴장(null)을 확인하세요.');
    if(inputKind==='historical-unverified'){
      assertKnownSpecialOpen(day,session);
      const known=day>=krxKnown.from&&day<=krxKnown.to,weekend=[0,6].includes(new Date(day+'T00:00:00Z').getUTCDay());
      // Explicit closure declarations may not move the next-session basis
      // when the bounded exchange calendar already knows the day.
      if((known||weekend)&&(session!==null)!==isKrxSession(day))
        throw Error(day+' 거래일 표가 확인된 개장·휴장일과 다릅니다.');
    }
  }
  const quotes=new Map(),rosters=new Map();
  let previous='',hasRoster=false;
  for(const row of sessions){
    if(!object(row)||!validDay(row.date)||row.date<=previous||!object(row.quotes)||
      !krxReplaySession(dayTime(row.date),calendar))
      throw Error('시세 기록은 확인된 거래일별로 중복 없이 시간순이어야 합니다.');
    const session=krxReplaySession(dayTime(row.date),calendar);
    if(inputKind==='historical-unverified'&&session.close>asOf)
      throw Error('과거 시세 입력에 한국시간 장 마감이 지나지 않은 기록이 있습니다.');
    if(Object.hasOwn(row,'universe')){
      if(!object(row.universe))throw Error('일별 종목 명단의 형식을 확인하세요.');
      hasRoster=true;rosters.set(row.date,row.universe);
    }
    quotes.set(row.date,row.quotes);
    previous=row.date;
  }
  return {calendar,quotes,rosters,hasRoster,source,inputKind,lastDay:Object.keys(calendar).sort().at(-1)};
}

function studyDates(observationDay,prices){
  const dates=[];
  for(let t=dayTime(observationDay)+DAY_MS,end=dayTime(prices.lastDay);t<=end&&dates.length<HORIZONS.at(-1);t+=DAY_MS){
    const day=krxPaperDay(t);
    // Missing calendar days are not silently filled as weekends or trading days.
    if(!Object.hasOwn(prices.calendar,day))return {dates,reason:'calendar-gap'};
    if(prices.calendar[day]!==null)dates.push(day);
  }
  return {dates,reason:'calendar-ends'};
}

function outcome(status,reason,entryDay=null,exitDay=null,grossBps=null){
  return {status,entryDay,exitDay,grossBps,reason};
}

function measure(event,horizon,window,prices,asOf){
  if(event.status!=='study')return outcome('excluded',event.status);
  const slice=window.dates.slice(0,horizon);
  const first=slice[0]??null, last=slice.length===horizon?slice.at(-1):null;
  if(!last){
    const knownClose=prices.inputKind==='historical-unverified'?knownKrxObservationHorizonClose(event.observationDay,horizon):null;
    // A completed known horizon missing from the supplied calendar is an
    // evidence gap, not a future result; never manufacture the missing dates.
    return outcome(window.reason==='calendar-gap'||knownClose!==null&&knownClose<=asOf?'unavailable':'pending',window.reason,first);
  }
  const closeAt=krxReplaySession(dayTime(last),prices.calendar).close;
  // Synthetic input can contain a deliberately sealed future. A replay clock
  // never grants access to an unclosed mark, regardless of the source label.
  if(closeAt>asOf)return outcome('pending','horizon-not-closed',first,last);
  for(const day of slice){
    if(prices.hasRoster){
      const roster=prices.rosters.get(day);
      if(!roster||!Object.hasOwn(roster,event.symbol)||!object(roster[event.symbol]))
        return outcome('unavailable','missing-session-roster',first,last);
    }
    const q=prices.quotes.get(day)?.[event.symbol];
    if(!object(q)||typeof q.halted!=='boolean'||typeof q.corporateAction!=='boolean'||!krxPaperPrice(q.close))
      return outcome('unavailable','missing-price-or-status',first,last);
    if(q.halted||q.corporateAction)return outcome('unavailable',q.halted?'halted':'corporate-action',first,last);
    if(day===first&&!krxPaperPrice(q.open))return outcome('unavailable','missing-entry-open',first,last);
  }
  const entry=prices.quotes.get(first)[event.symbol].open,exit=prices.quotes.get(last)[event.symbol].close;
  return {...outcome('scored',null,first,last,(exit/entry-1)*10000),exitCloseAt:new Date(closeAt).toISOString()};
}

// One explicitly selected local diary plus eligible local price evidence, not a
// surveillance, sentiment, signal, or trading path. No network/model/broker calls.
export function studyKrxDisclosures(diary,priceInput,{asOf=Date.now()}={}){
  if(!Number.isFinite(asOf))throw Error('연구 확인 기준 시각을 확인하세요.');
  const {rows,quarantine,exactDuplicates}=readDiary(diary,asOf);
  const prices=readPrices(priceInput,asOf),window=studyDates(diary.day,prices);
  const seenGroups=new Set();
  const events=rows.map(row=>{
    const group=row.corpCode+':'+row.category;
    let status='study';
    if(/정정|철회|취소/.test(row.title))status='revision';
    else if(seenGroups.has(group))status='same-issuer-category';
    else seenGroups.add(group);
    const event={...row,status};
    return {...event,outcomes:Object.fromEntries(HORIZONS.map(h=>[h,measure(event,h,window,prices,asOf)]))};
  });
  const summarize=list=>Object.fromEntries(HORIZONS.map(h=>{
    const totals={events:list.length,scored:0,pending:0,unavailable:0,excluded:0};
    for(const e of list)totals[e.outcomes[h].status]++;
    return [h,totals];
  }));
  const coverage=summarize(events);
  const byCategory=Object.fromEntries([...new Set(events.map(e=>e.category))].sort()
    .map(category=>[category,summarize(events.filter(e=>e.category===category))]));
  return {kind:'krx-disclosure-study-v1',observationDay:diary.day,evaluatedAt:new Date(asOf).toISOString(),priceSource:prices.source,inputKind:prices.inputKind,rosterBasis:prices.hasRoster?'session-roster':'price-only-unverified',
    horizons:[...HORIZONS],counts:{input:diary.alerts.length,exactDuplicates,quarantined:quarantine.reduce((n,row)=>n+row.rowCount,0),events:events.length},
    coverage,byCategory,events,quarantine,notes:[
      prices.hasRoster?'일별 종목 명단이 제공된 자료는 해당 거래일의 종목 존재 여부까지 확인합니다. 명단 누락을 시세만으로 채우지 않습니다.':'이전 시세 전용 자료는 일별 종목 명단을 독립적으로 확인하지 못했습니다.',
      '공시 접수일과 로컬 최초 관측 시각을 사용합니다. 발표 시각은 없으므로 발표 직후 반응은 알 수 없습니다.',
      '최초 관측일보다 뒤의 확인된 첫 거래일 시가에서 지정 기간 종가까지의 가격 변화입니다. 거래 수수료·세금·슬리피지·체결량·시장수익률·배당을 반영하지 않아 전략 수익률이나 인과관계가 아닙니다.',
      '제목의 공시 유형만 분류합니다. 정정·철회·취소 및 같은 날 같은 회사와 유형의 후속 공시는 계산에서 제외하고 일지에 남깁니다. 파일에 들어온 공시만 다루며 전체 시장 뉴스의 대표 표본이 아닙니다.',
    ]};
}
