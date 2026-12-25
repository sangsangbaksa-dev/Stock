// Read existing scan packets only. This does not establish entitlements, trade
// eligibility, executable liquidity or that the unattended scheduler actually ran.
import {krxSymbol} from '../public/krx-result.js';
import {krxReviewPolicy,krxBarMs as width} from '../public/trade-case.js';
import {pinKrxIndependentEvidence} from './krx-manual-proof.js';
import {krxSessionBounds} from './krx-feed.js';

const dayMs=86400000,kstOffset=9*3600000,iso=n=>new Date(n).toISOString();
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const dateOk=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&
  Number.isFinite(Date.parse(s+'T00:00:00Z'))&&iso(Date.parse(s+'T00:00:00Z')).slice(0,10)===s;
const timestamp=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)&&
  Number.isFinite(Date.parse(s))&&iso(Date.parse(s))===s;
const clock=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):(?:00|30)$/.test(s);
const nextDay=s=>iso(Date.parse(s+'T00:00:00Z')+dayMs).slice(0,10);
const compact=s=>s.replaceAll('-','');
const rosterOk=s=>Array.isArray(s)&&s.length<=10&&s.every(krxSymbol)&&new Set(s).size===s.length;
const list=(v,max)=>Array.isArray(v)&&v.length<=max;
const ohlcv=b=>object(b)&&[b.o,b.h,b.l,b.c,b.v].every(n=>Number.isSafeInteger(n)&&n>0)&&
  b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c)&&b.h>=b.l;
const exactlyOne=(list,key,value)=>{const rows=list.filter(r=>r?.[key]===value);return rows.length===1?rows[0]:null;};

function planCalendar(calendar,firstDay){
  if(!object(calendar)||!dateOk(firstDay))throw Error('검토 기간의 명시적 거래소 달력이 필요합니다.');
  const dates=Object.keys(calendar).sort();
  if(dates.length<25||dates.length>120||dates.some((d,i)=>!dateOk(d)||(i&&nextDay(dates[i-1])!==d)))
    throw Error('이전 20거래일과 점검할 5거래일 사이의 모든 날짜를 달력에 채우세요.');
  const openDays=[];
  for(const day of dates){
    const x=calendar[day];
    if(x===null)continue;
    if(!object(x)||Object.keys(x).length!==2||!clock(x.open)||!clock(x.close)||x.close<=x.open||!krxSessionBounds(day,calendar))
      throw Error('개장·폐장 시각 또는 휴장 표시가 잘못됐습니다.');
    openDays.push(day);
  }
  const i=openDays.indexOf(firstDay);
  if(i<20||openDays.length<i+5)throw Error('첫날 이전 20거래일과 이후 연속 5거래일이 필요합니다.');
  return openDays.slice(i,i+5).map((day,j)=>({day,session:krxSessionBounds(day,calendar),prior:openDays.slice(i+j-20,i+j)}));
}

// Cross-check the archived, issuer-linked fact against its original OpenDART snapshot.
// This only proves a packet/image match, never the strength or truth of a thesis.
function evidenceCount(packet,symbol,pins) {
  const stored=packet.independentEvidence?.[symbol];
  if(!list(stored,5))return 0;
  const same=(a,b)=>['id','source','symbol','filingId','publishedDate','observedAt','title','url'].every(k=>a?.[k]===b[k]);
  return (pins[symbol]??[]).filter(ref=>stored.filter(v=>same(v,ref)).length===1).length;
}
function cashRosterNote(packet,symbols){
  const baseline=packet.portfolioBaseline;
  if(!object(baseline)||baseline.version!==1||!Array.isArray(baseline.symbols)||!['configured','paper'].includes(baseline.source))return 'unverified-roster';
  // The expected roster comes independently from the caller. A mismatched baseline
  // cannot be silently replaced with the rotating new-candidate list.
  if(!rosterOk(baseline.symbols)||baseline.symbols.length!==symbols.length||
      symbols.some(s=>!baseline.symbols.includes(s)))return 'roster-mismatch';
  if(baseline.source==='configured'){
    const rows=packet.draft.rows;
    if(rows.some(r=>!krxSymbol(r?.symbol)||!Number.isSafeInteger(r.currentBps)||r.currentBps<0||r.currentBps>10000)||
        new Set(rows.map(r=>r.symbol)).size!==rows.length||rows.reduce((s,r)=>s+r.currentBps,0)>10000)
      return 'unverified-roster';
    const held=rows.filter(r=>r.currentBps>0).map(r=>r.symbol);
    if(held.length!==symbols.length||held.some(s=>!symbols.includes(s)))return 'roster-mismatch';
  }else{
    if(!symbols.length)return 'unverified-cash';
    const b=packet.paperBasket?.holdings;
    if(!Array.isArray(b)||!rosterOk(b.map(x=>x?.symbol))||b.length!==symbols.length||
      b.some(x=>!symbols.includes(x.symbol)||!Number.isSafeInteger(x.paperBps)||x.paperBps<=0||x.paperBps>10000)||
      b.reduce((s,x)=>s+x.paperBps,0)>10000)return 'roster-mismatch';
  }
  return null;
}
function auditPacket(packet,{day,session,prior,slot,symbols,snapshots,calendar}){
  const draft=packet?.draft;
  if(!object(packet)||draft?.version!==1||draft.market!=='KRX'||draft.state!=='complete'||
      draft.reviewPolicy!==krxReviewPolicy||packet.reviewPolicy!==krxReviewPolicy||
      !list(draft.rows,20)||!list(packet.facts,20)||!list(packet.daily,20)||!list(packet.issues,20))
    return {state:'invalid-packet'};
  const checked=draft.checkedAt,at=Date.parse(checked),priorDay=prior.at(-1);
  if(at<slot||at>=slot+width||iso(at+kstOffset).slice(0,10)!==day)return {state:'invalid-packet'};
  const rosterIssue=cashRosterNote(packet,symbols);
  const pins=pinKrxIndependentEvidence(symbols.map(symbol=>({symbol})),snapshots,checked);
  const requiredTimes=Array.from({length:Math.min(8,(slot-session.start)/width)},(_,i)=>iso(slot-(i+1)*width));
  const rows=symbols.map(symbol=>{
    const row=exactlyOne(draft.rows,'symbol',symbol),fact=exactlyOne(packet.facts,'symbol',symbol),history=exactlyOne(packet.daily,'symbol',symbol);
    const issues=[];
    if(!row||!fact)issues.push('missing-or-duplicate-symbol');
    if(row?.quoteAt!==iso(slot)||fact?.fresh!==true)issues.push('slot-quote-unverified');
    const bars=list(fact?.bars,8)?fact.bars:[];
    const validBars=bars.every((b,i)=>{
      if(!ohlcv(b)||!timestamp(b.t))return false;
      const start=Date.parse(b.t);
      if(start%width||start+width>slot||i&&Date.parse(bars[i-1].t)>=start)return false;
      const barDay=iso(start+kstOffset).slice(0,10),bounds=krxSessionBounds(barDay,calendar);
      return !!bounds&&start>=bounds.start&&start+width<=bounds.end;
    });
    const missingBarStarts=requiredTimes.filter(t=>!ohlcv(exactlyOne(bars,'t',t))).reverse();
    if(missingBarStarts.length||!validBars)issues.push('intraday-gap');
    const daily=list(history?.bars,30)?history.bars:[];
    const missingDailyDates=prior.filter(d=>!ohlcv(exactlyOne(daily,'date',compact(d))));
    const historicOrder=daily.every((b,i)=>{
      if(!ohlcv(b)||typeof b.date!=='string'||!/^\d{8}$/.test(b.date)||b.date>=compact(day)||i&&daily[i-1].date>=b.date)return false;
      const date=b.date.slice(0,4)+'-'+b.date.slice(4,6)+'-'+b.date.slice(6);
      if(!dateOk(date)||[0,6].includes(new Date(date+'T00:00:00Z').getUTCDay()))return false;
      return !Object.hasOwn(calendar,date)||!!krxSessionBounds(date,calendar);
    });
    if(missingDailyDates.length||!historicOrder||daily.at(-1)?.date!==compact(priorDay)||
        packet.historyQuality?.previousTradingDay!==priorDay)issues.push('daily-gap');
    if(packet.issues.some(i=>i?.symbol===symbol))issues.push('provider-issue');
    return {symbol,issues,missingBarStarts,missingDailyDates,officialDisclosurePins:evidenceCount(packet,symbol,pins)};
  });
  return {state:rosterIssue||rows.some(r=>r.issues.length)?'degraded':rows.length?'input-covered':'cash-no-symbols',
    ...(rosterIssue?{rosterIssue}:{}),rows};
}

export function auditKrxPaperInputs({calendar,firstDay,rosterByDay,rosterBySlot={},packets,disclosureSnapshots=[],source},{now=new Date()}={}){
  if(!['synthetic','operator-archive'].includes(source)||!(now instanceof Date)||!Number.isFinite(+now)||
      !object(rosterByDay)||!list(packets,240)||!list(disclosureSnapshots,30))
    throw Error('점검할 원본 파일, 출처, 시각 또는 종목 목록 형식이 잘못됐습니다.');
  const plan=planCalendar(calendar,firstDay);
  if(Object.keys(rosterByDay).length!==5||!plan.every(p=>rosterOk(rosterByDay[p.day])))
    throw Error('점검할 5거래일 각각의 지정 보유 목록(전액 현금은 [])이 필요합니다.');
  if(disclosureSnapshots.some(s=>!object(s)||!list(s.currentMaterial,5000)))
    throw Error('원본 공시 묶음의 형식·개수를 확인하세요.');
  const bySlot=new Map(),expected=new Set(plan.flatMap(({session})=>{
    const times=[];for(let t=session.start+width;t<=session.end;t+=width)times.push(t);return times;
  }));
  if(!object(rosterBySlot)||Object.keys(rosterBySlot).length>expected.size||
    Object.entries(rosterBySlot).some(([key,s])=>!timestamp(key)||!expected.has(Date.parse(key))||!rosterOk(s)))
    throw Error('별도 보유 원장의 회차 시각·종목을 확인하세요.');
  // Never silently throw away an off-window archive input or choose the last of two conflicting packets.
  let unassigned=0;
  for(const p of packets){
    const checked=p?.draft?.checkedAt,slot=timestamp(checked)?Math.floor(Date.parse(checked)/width)*width:NaN;
    if(!expected.has(slot)||Date.parse(checked)>+now){unassigned++;continue;}
    bySlot.set(slot,[...(bySlot.get(slot)??[]),p]);
  }
  const sessions=plan.map(({day,session,prior})=>{
    const slots=[];
    for(let slot=session.start+width;slot<=session.end;slot+=width){
      const symbols=rosterBySlot[iso(slot)]??rosterByDay[day];
      const seen=bySlot.get(slot)??[];
      const detail=seen.length>1?{state:'ambiguous-packet'}:seen.length===1?
        auditPacket(seen[0],{day,session,prior,slot,symbols,snapshots:disclosureSnapshots,calendar}):
        {state:+now<slot?'upcoming':+now<slot+width?'pending':'missing-packet'};
      slots.push({slotAt:iso(slot),expectedSymbols:symbols.length,...detail});
    }
    return {day,slots};
  });
  const slots=sessions.flatMap(s=>s.slots);
  const counts={planned:slots.length,covered:0,cashOnly:0,degraded:0,missing:0,invalid:0,pending:0};
  for(const x of slots){
    if(x.state==='input-covered')counts.covered++;else if(x.state==='cash-no-symbols')counts.cashOnly++;else if(x.state==='degraded')counts.degraded++;
    else if(x.state==='missing-packet')counts.missing++;else if(x.state==='upcoming'||x.state==='pending')counts.pending++;
    else counts.invalid++;
  }
  return {kind:'krx-paper-input-audit',version:1,source,scope:'archived-input-coverage-only',generatedAt:now.toISOString(),
    firstDay,lastDay:sessions.at(-1).day,unassignedPackets:unassigned,counts,sessions,
    status:unassigned||counts.degraded||counts.missing||counts.invalid?'incomplete':counts.pending?'in-progress':counts.cashOnly===counts.planned?'cash-no-symbols':'inputs-covered'};
}
