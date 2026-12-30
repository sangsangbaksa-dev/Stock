import {time as marketTime} from '../public/comparison.js';
import {krxSymbol} from '../public/krx-result.js';
import {isKrxSession,krxKnown,krxLateOpen,knownKrxHorizonClose} from '../public/krx-sessions.js';
import {krxBarMs,priceOrigin,validKrxCost} from '../public/trade-case.js';
import {seoulDay} from './krx-universe.js';

const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const boundedText=(value,max)=>typeof value==='string'&&!!value.trim()&&value.length<=max;
const weight=value=>Number.isSafeInteger(value)&&value>=0&&value<=10000;
const horizon=value=>Number.isSafeInteger(value)&&value>=1&&value<=20;
const price=value=>Number.isFinite(value)&&value>0&&value<=100000000;
const volume=value=>Number.isSafeInteger(value)&&value>=0;
const iso=value=>new Date(value).toISOString();
const day=value=>seoulDay(new Date(value));
const date=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const stamp=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(stamp)&&iso(stamp).slice(0,10)===value;
};
const time=value=>typeof value==='string'&&/^(?:\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value)&&
  date(value.slice(0,10))?marketTime(value):NaN;
const clock=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):(?:00|30)$/.test(value);
const waiting=(state,code)=>({state,code});
const changed=row=>Object.hasOwn(row,'targetBps')&&row.targetBps!==row.currentBps;
const alternativeKeys=['targetBps','horizonSessions','roundTripCostBps','reason','origin'];
const planShape=plan=>isObject(plan)&&horizon(plan.horizonSessions)&&validKrxCost(plan.roundTripCostBps);
function alternativeShape(row,alt) {
  return planShape(alt)&&Object.keys(alt).length===alternativeKeys.length&&
    alternativeKeys.every(key=>Object.hasOwn(alt,key))&&!changed(row)&&weight(row.currentBps)&&
    weight(alt.targetBps)&&alt.targetBps!==row.currentBps&&
    (alt.targetBps<=3000||alt.targetBps<row.currentBps)&&boundedText(alt.reason,600)&&alt.origin===priceOrigin(row.symbol);
}

// The alternative is pre-recorded evidence for a hypothetical comparison, never an approved change.
export function validateAuditAlternatives(result,packet,claim) {
  const freeze=time(result.checkedAt);
  for(const row of result.rows.filter(row=>Object.hasOwn(row,'auditAlternative'))) {
    const alt=row.auditAlternative;
    const quote=time(row.quoteAt);
    const input=packet?.draft?.rows?.find(item=>item.symbol===row.symbol);
    if(!krxSymbol(row.symbol)||!alternativeShape(row,alt)||!Array.isArray(claim?.symbols)||
        claim.automatic||!claim.symbols.includes(row.symbol)||
        !(claim.role==='urgent'?row.route==='urgent':claim.role==='full'&&['skip','debate'].includes(row.route))||
        !input||input.quoteAt!==row.quoteAt||input.currentBps!==row.currentBps||
        !(freeze>=quote&&freeze-quote<krxBarMs)||alt.origin!==packet?.priceEvidenceIds?.[row.symbol]||
        alt.roundTripCostBps!==packet?.roundTripCostBps?.[row.symbol]||
        !packet?.facts?.some(item=>item.symbol===row.symbol&&item.fresh===true)||
        !packet?.daily?.some(item=>item.symbol===row.symbol&&Number.isSafeInteger(item.sessions)&&item.sessions>=20)||
        packet?.issues?.some(item=>item.symbol===row.symbol)) {
      throw Error('유지·보류의 비교 대안은 같은 검토권과 점검의 최신 시세 ID·비용·평가 기간을 근거로 미리 기록하세요.');
    }
  }
}

function checkedPair(row,key) {
  return row?.halted===false&&row?.corporateAction===false&&price(row[key]);
}

// Completeness, the source and adjustment basis are attestations from the local data provider.
// This CLI does not manufacture these fields from public OHLCV or fetch intraday data by guess.
export function prepareKrxAuditEvidence(input,now=new Date()) {
  if(input==null) return null;
  const {version,market,asOf,calendar,participationBps,stocks}=input;
  const captured=time(asOf);
  if(version!==1||market!=='KRX'||!Number.isFinite(captured)||captured>+now||
      !Number.isSafeInteger(participationBps)||participationBps<1||participationBps>1000||
      !isObject(calendar)||calendar.complete!==true||!boundedText(calendar.source,200)||
      !date(calendar.from)||!date(calendar.through)||calendar.from>calendar.through||
      calendar.through>day(captured)||!isObject(calendar.sessions)||!isObject(stocks)||
      Object.keys(calendar.sessions).length>4000||Object.keys(stocks).length>5000) {
    throw Error('한국장 감사 근거에는 출처가 있는 거래일 달력, 확인 시각, 시가 참여율과 종목 자료가 필요합니다.');
  }
  const from=Date.parse(calendar.from+'T00:00:00Z'),through=Date.parse(calendar.through+'T00:00:00Z');
  if(through-from>4000*86400000) throw Error('거래일 달력 기간을 확인하세요.');
  for(let t=from;t<=through;t+=86400000) {
    const weekday=new Date(t).getUTCDay();
    if(weekday!==0&&weekday!==6&&!Object.hasOwn(calendar.sessions,iso(t).slice(0,10))) {
      throw Error('평일은 거래일 또는 휴장(null)으로 빠짐없이 명시하세요.');
    }
  }
  const sessions=new Map();
  for(const [dateKey,value] of Object.entries(calendar.sessions)) {
    if(!date(dateKey)||dateKey<calendar.from||dateKey>calendar.through) throw Error('거래일 달력 범위를 확인하세요.');
    if(value!==null&&[0,6].includes(new Date(dateKey+'T00:00:00Z').getUTCDay()))throw Error('주말은 한국 정규장 거래일로 지정할 수 없습니다.');
    const known=dateKey>=krxKnown.from&&dateKey<=krxKnown.to;
    if(known&&(value!==null)!==isKrxSession(dateKey))throw Error(dateKey+' 거래일 표가 확인된 개장·휴장일과 다릅니다.');
    if(value===null) continue;
    if(Object.hasOwn(krxLateOpen,dateKey)&&value?.open!==krxLateOpen[dateKey])throw Error(dateKey+' 확인된 개장 시각과 다릅니다.');
    if(!clock(value?.open)||!clock(value?.close)||value.open>=value.close) throw Error('검증된 개·폐장 시각을 입력하세요.');
    const start=time(dateKey+'T'+value.open+':00+09:00'),end=time(dateKey+'T'+value.close+':00+09:00');
    if(end-start>8*3600000) throw Error('정규장 시각을 확인하세요.');
    sessions.set(dateKey,{start,end});
  }
  const checkedStocks=new Map();
  for(const [symbol,item] of Object.entries(stocks)) {
    if(!krxSymbol(symbol)||!isObject(item)||!boundedText(item.source,200)||!Array.isArray(item.intraday)||
        !Array.isArray(item.daily)||item.intraday.length>50000||item.daily.length>4000) throw Error('종목 감사 시세 형식을 확인하세요.');
    const {basis}=item;
    const supported=isObject(basis)&&['raw','adjusted'].includes(basis.kind)&&boundedText(basis.id,120)&&
        (basis.kind==='raw'||basis.adjustment==='split-adjusted')&&isObject(basis.actions)&&
        basis.actions.complete===true&&boundedText(basis.actions.source,200)&&date(basis.actions.from)&&date(basis.actions.through)&&
        basis.actions.from<=basis.actions.through&&Array.isArray(basis.actions.events)&&basis.actions.events.length<=4000&&
        basis.actions.events.every(event=>date(event?.day)&&event.day>=basis.actions.from&&event.day<=basis.actions.through&&
          ['split','reverse-split','other'].includes(event.type));
    const intraday=new Map(), daily=new Map();
    for(const row of item.intraday) {
      const start=time(row?.at),end=time(row?.closeAt);
      const window=Number.isFinite(start)&&sessions.get(day(start));
      if(!window||start<window.start||end>window.end||end>captured||end-start!==krxBarMs||
          (start-window.start)%krxBarMs!==0||intraday.has(start)) throw Error('장중 감사 봉의 정규장·중복·완결 시각을 확인하세요.');
      intraday.set(start,row);
    }
    for(const row of item.daily) {
      if(!date(row?.day)||!sessions.has(row.day)||sessions.get(row.day).end>captured||daily.has(row.day)) {
        throw Error('감사 일봉의 거래일·중복·완결 시각을 확인하세요.');
      }
      daily.set(row.day,row);
    }
    checkedStocks.set(symbol,{source:item.source,intraday,daily,basis:supported?basis:null});
  }
  return {captured,sessions,calendar,participationBps,stocks:checkedStocks,dates:[...sessions.keys()].sort()};
}

const ratioSuspicious=(last,first)=>price(last)&&price(first)&&(last/first<.65||last/first>1.35);
function confirmBasis(evidence,stock,dates,entry,exit) {
  const {basis}=stock;
  if(!basis||dates[0]<basis.actions.from||dates.at(-1)>basis.actions.through) return 'corporate-basis-unverified';
  if(basis.actions.events.some(event=>event.day>=dates[0]&&event.day<=dates.at(-1)&&
      (basis.kind!=='adjusted'||event.type==='other'))) return 'corporate-action';
  let prev=null;
  for(const [index,dateKey] of dates.entries()) {
    const q=stock.daily.get(dateKey);
    if(!q) return 'missing-daily-bar';
    if(q.basisId!==basis.id || q.halted!==false) return 'corporate-basis-unverified';
    if(q.corporateAction!==false && !(q.corporateAction===true&&basis.kind==='adjusted'&&
        basis.actions.events.some(event=>event.day===dateKey&&['split','reverse-split'].includes(event.type)))) {
      return q.corporateAction===true?'corporate-action':'corporate-basis-unverified';
    }
    if(!price(q.open)||!price(q.close)) return 'missing-daily-bar';
    // When this source supplies both the verified daily and session-boundary
    // 30-minute prices on the same basis, they must agree. Partial intraday
    // coverage is allowed; a missing boundary bar is not fabricated.
    const window=evidence.sessions.get(dateKey),firstBar=stock.intraday.get(window.start),lastBar=stock.intraday.get(window.end-krxBarMs);
    const verifiedBar=b=>b&&b.basisId===basis.id&&b.halted===false&&b.corporateAction===q.corporateAction;
    const disagrees=(a,b)=>price(a)&&price(b)&&Math.abs(a-b)>Math.max(a,b)*1e-9;
    if(verifiedBar(firstBar)&&disagrees(q.open,firstBar.open)||verifiedBar(lastBar)&&disagrees(q.close,lastBar.close))return 'daily-intraday-price-conflict';
    if(ratioSuspicious(index===0?entry.open:q.open,prev?.close)||ratioSuspicious(q.close,q.open)) return 'suspected-discontinuity';
    prev=q;
  }
  if(entry.basisId!==basis.id||exit.basisId!==basis.id) return 'corporate-basis-unverified';
  if(ratioSuspicious(entry.open,stock.daily.get(dates[0]).open)) return 'suspected-discontinuity';
  const priorDate=evidence.dates[evidence.dates.indexOf(dates[0])-1];
  const prior=priorDate&&stock.daily.get(priorDate),first=stock.daily.get(dates[0]);
  // A missing pre-entry close bars both estimates: the apparent opening price may straddle a split.
  if(!prior||prior.basisId!==basis.id||!price(prior.close)) return 'prior-close-unverified';
  if(ratioSuspicious(first.open,prior.close)) return 'suspected-discontinuity';
  return null;
}

function metrics(row,plan,entry,exit,extra,keeping) {
  const delta=plan.targetBps-row.currentBps;
  const alternativeNetBps=Math.sign(delta)*(exit.close/entry.open-1)*10000-plan.roundTripCostBps;
  const netBps=keeping?-alternativeNetBps:alternativeNetBps;
  return {state:'scored',...extra,netBps,portfolioBps:netBps*Math.abs(delta)/10000,
    ...(keeping?{alternativeNetBps}:{}),entryPrice:entry.open,exitPrice:exit.close};
}

function scoreBasis(evidence,symbol,recorded,row,plan,mode,keeping) {
  if(!evidence) return waiting('unscored','evidence-not-provided');
  const recordDay=day(recorded),firstWindow=evidence.sessions.get(recordDay),stock=evidence.stocks.get(symbol);
  if(!firstWindow||recordDay<evidence.calendar.from||recordDay>evidence.calendar.through) return waiting('unscored','decision-session-unverified');
  if(!stock) return waiting('unscored','symbol-evidence-missing');
  if(!stock.basis) return waiting('unscored','corporate-basis-unverified');
  const dates=evidence.dates.filter(key=>mode==='after-decision'?key>=recordDay:key>recordDay).slice(0,plan.horizonSessions);
  const missingCalendar=code=>{
    const close=knownKrxHorizonClose(recorded,plan.horizonSessions,{next:mode!=='after-decision'});
    // A missing declared calendar is not a future outcome when the independently
    // known horizon closed before capture. Outside the bounded calendar, report
    // a coverage gap if the attested range itself ended before capture day.
    return (close!==null&&close<=evidence.captured||close===null&&evidence.calendar.through<day(evidence.captured))
      ?waiting('unscored','calendar-coverage-unverified'):waiting('pending',code);
  };
  let entry,entryAt,entryDay,capacityShares;
  if(mode==='after-decision') {
    entryDay=recordDay;
    if(stock.basis.actions.from>recordDay||stock.basis.actions.through<recordDay) return waiting('unscored','corporate-basis-unverified');
    if(stock.basis.actions.events.some(event=>event.day===recordDay)) return waiting('unscored','corporate-action');
    for(let at=firstWindow.start;at<firstWindow.end;at+=krxBarMs) {
      if(at<=recorded) continue;
      if(at+krxBarMs>evidence.captured) return waiting('pending','opening-window-not-complete');
      const q=stock.intraday.get(at);
      if(!q||typeof q.halted!=='boolean'||!volume(q.openVolume)) return waiting('unscored','earlier-intraday-capacity-unverified');
      if(q.corporateAction!==false||q.basisId!==stock.basis.id) return waiting('unscored','corporate-basis-unverified');
      if(q.halted||q.openVolume===0) continue;
      if(!checkedPair(q,'open')) return waiting('unscored','entry-price-unverified');
      const capacity=Math.floor(q.openVolume*evidence.participationBps/10000);
      if(capacity<1) continue;
      entry=q; entryAt=at; capacityShares=capacity; break;
    }
    if(!entry) return waiting('unscored','no-demonstrable-same-session-fill');
  } else {
    if(!dates.length) return missingCalendar('next-session-not-complete');
    entryDay=dates[0];
    const window=evidence.sessions.get(entryDay);
    if(window.end>evidence.captured) return waiting('pending','next-session-not-complete');
    entry=stock.daily.get(entryDay);
    if(!entry||!price(entry.open)||!volume(entry.volume)||entry.volume===0||entry.halted!==false) return waiting('unscored','next-open-unverified');
    entryAt=window.start; // A documented benchmark, not a verified executable fill.
  }
  if(dates.length<plan.horizonSessions) return missingCalendar('holding-horizon-not-complete');
  const exitDay=dates.at(-1),end=evidence.sessions.get(exitDay).end;
  if(end>evidence.captured) return waiting('pending','holding-horizon-not-complete');
  const exit=stock.daily.get(exitDay);
  if(!exit||!price(exit.close)||!volume(exit.volume)||exit.volume===0||exit.halted!==false) return waiting('unscored','exit-price-unverified');
  const blocked=confirmBasis(evidence,stock,dates,entry,exit);
  if(blocked) return waiting('unscored',blocked);
  return metrics(row,plan,entry,exit,{entryAt:iso(entryAt),entryDay,exitAt:iso(end),exitDay,
    priceBasis:stock.basis.kind,priceBasisId:stock.basis.id,quoteSource:stock.source,
    corporateActionSource:stock.basis.actions.source,...(capacityShares===undefined?{}:{capacityShares})},keeping);
}

export function auditDecisionRow(row,record,evidence) {
  const moved=changed(row),kind=moved?'change':row.route==='skip'?'skip':'hold';
  const out={symbol:row.symbol,route:row.route,decision:kind};
  const raw=moved?row.tradeCase:row.auditAlternative;
  const valid=moved?planShape(raw)&&weight(row.currentBps)&&weight(row.targetBps)&&['debate','urgent'].includes(row.route):
    !!record.claimId&&Array.isArray(record.claimedSymbols)&&record.claimedSymbols.includes(row.symbol)&&alternativeShape(row,raw);
  const plan=valid?{...raw,targetBps:moved?row.targetBps:raw.targetBps}:null;
  const recorded=time(record.recordedAt),checked=time(record.result?.checkedAt),recordedValid=recorded>=checked&&recorded-checked<krxBarMs;
  if(!plan||!recordedValid) {
    const reason=!recordedValid?'decision-timestamp-unverified':moved?'trade-plan-not-archived':'alternative-not-archived';
    return {...out,afterDecision:waiting('unscored',reason),nextSessionOpen:waiting('unscored',reason)};
  }
  return {...out,currentBps:row.currentBps,comparisonBps:plan.targetBps,horizonSessions:plan.horizonSessions,
    roundTripCostBps:plan.roundTripCostBps,...(moved?{}:{comparisonReason:plan.reason}),
    afterDecision:scoreBasis(evidence,row.symbol,recorded,row,plan,'after-decision',!moved),
    nextSessionOpen:scoreBasis(evidence,row.symbol,recorded,row,plan,'next-session',!moved)};
}

export function auditDecisionRecords(records,evidence) {
  const counts={afterDecision:{scored:0,pending:0,unscored:0},nextSessionOpen:{scored:0,pending:0,unscored:0},
    decisions:{change:0,hold:0,skip:0}};
  const selected=new Map(), rounds=[];
  // Multiple claim files can each retain the full roster; prefer the actual/archived claim row
  // and include otherwise skipped rows only once per original check time.
  for(const record of records) {
    const {result}=record;
    if(result?.market!=='KRX'||result.state!=='complete'||result.observationOnly===true||result.ruleBased===true||
        result.engine==='local-rules'||!Array.isArray(result.rows)||!Number.isFinite(time(result.checkedAt))) continue;
    for(const row of result.rows) {
      if(!krxSymbol(row?.symbol)||!['debate','urgent','skip'].includes(row.route)) continue;
      const checkedAt=iso(time(result.checkedAt)),recordedMs=time(record.recordedAt),recordedAt=Number.isFinite(recordedMs)?iso(recordedMs):null;
      const key=checkedAt+':'+row.symbol,priority=changed(row)?3:row.auditAlternative?2:
        record.claimedSymbols?.includes(row.symbol)?1:0;
      const plan=changed(row)?row.tradeCase:row.auditAlternative;
      const signature=JSON.stringify([row.route,row.currentBps,row.targetBps,
        priority>=2?recordedAt:null,plan?.targetBps,plan?.horizonSessions,plan?.basis,plan?.grossEdgeBps,plan?.roundTripCostBps,plan?.reason,plan?.origin]);
      const tie=JSON.stringify([signature,recordedAt,record.claimId??'']);
      const candidate={record,row,priority,signature,tie,checkedAt,recordedAt,conflict:false},prior=selected.get(key);
      if(!prior)selected.set(key,candidate);
      else{
        // A recorded trade and a recorded alternative are both explicit
        // decisions. A higher priority must never erase contradictory
        // archived evidence. Only unclaimed roster filler can be replaced.
        candidate.conflict=prior.conflict||(priority>=2&&prior.priority>=2&&signature!==prior.signature);
        prior.conflict=candidate.conflict;
        if(priority>prior.priority||priority===prior.priority&&tie<prior.tie)selected.set(key,candidate);
      }
    }
  }
  const grouped=new Map();
  for(const {record,row,checkedAt,recordedAt,conflict} of selected.values()) {
    const outcome=conflict?{symbol:row.symbol,route:row.route,decision:changed(row)?'change':row.route==='skip'?'skip':'hold',
      afterDecision:waiting('unscored','conflicting-decision-records'),nextSessionOpen:waiting('unscored','conflicting-decision-records')}:
      auditDecisionRow(row,record,evidence);
    const key=checkedAt+':'+recordedAt+':'+(record.claimId??'');
    if(!grouped.has(key)) grouped.set(key,{checkedAt,recordedAt,
      ...(record.claimId?{claimId:record.claimId}:{}),rows:[]});
    grouped.get(key).rows.push(outcome);
    counts.decisions[outcome.decision]++;
    counts.afterDecision[outcome.afterDecision.state]++;
    counts.nextSessionOpen[outcome.nextSessionOpen.state]++;
  }
  for(const record of grouped.values()) rounds.push(record);
  return {version:2,market:'KRX',counts,rounds,evidenceAsOf:evidence?iso(evidence.captured):null,
    calendarSource:evidence?.calendar.source??null,methods:{
      afterDecision:'원장 기록 뒤 같은 거래일의 첫 검증 가능 개장 공급량 기준. 적어도 1주 가능성만 확인하며 전체 체결을 가정하지 않습니다.',
      nextSessionOpen:'다음 거래일 시가 기준 비교값. 실제 체결이나 시장 유동성 증명이 아닙니다.',
      hold:'유지·보류가 기록한 별도 대안을 이겼으면 양수. 대안·시세 근거가 없으면 점수를 만들지 않습니다.',
      corporateActions:'명시한 일관 가격 기준과 기업행사 확인 범위 밖은 채점하지 않습니다. 설명되지 않은 큰 가격 단절도 보류합니다.',
    }};
}
