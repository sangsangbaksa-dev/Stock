// 판단 기억과 연속 손실 안전 모드.
// kr:audit의 rounds만 읽는다. 채점(scored)된 판단만 세고, 대기·미채점은 성적에 넣지 않는다.
// 안전 모드는 표시와 권고다. 원장이나 검토권, kr:validate 판정을 바꾸지 않는다.

import {krxPaperTime,krxPaperDay} from './krx-paper-execution.js';
import {krxSymbol} from './krx-result.js';
import {knownKrxHorizonClose,isKrxSession,krxLateOpen,krxEvidenceSession} from './krx-sessions.js';
import {validKrxCost} from './trade-case.js';

export const STRIKE_LIMIT=3;
const finite=Number.isFinite;
const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const round1=value=>Math.round(value*10)/10;
const weight=value=>Number.isSafeInteger(value)&&value>=0&&value<=10000;
const price=value=>finite(value)&&value>0&&value<=100000000;
const near=(a,b)=>finite(a)&&finite(b)&&Math.abs(a-b)<=Math.max(1e-8,32*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b)));
const economicsRowKeys=['currentBps','comparisonBps','horizonSessions','roundTripCostBps'];
const economicsScoreKeys=['entryPrice','exitPrice','portfolioBps','alternativeNetBps'];
export const hasAuditEconomics=(row,score)=>economicsRowKeys.some(k=>Object.hasOwn(row,k))||economicsScoreKeys.some(k=>Object.hasOwn(score,k));
function auditEconomics(row,s,required){
  if(!required&&!hasAuditEconomics(row,s))return {legacy:true};
  const {currentBps,comparisonBps,horizonSessions,roundTripCostBps}=row;
  const {entryPrice,exitPrice,portfolioBps,alternativeNetBps}=s;
  const delta=comparisonBps-currentBps;
  if(!weight(currentBps)||!weight(comparisonBps)||!delta||!Number.isSafeInteger(horizonSessions)||horizonSessions<1||horizonSessions>20||
     !validKrxCost(roundTripCostBps)||!price(entryPrice)||!price(exitPrice))return null;
  const alternative=Math.sign(delta)*(exitPrice/entryPrice-1)*10000-roundTripCostBps;
  const keeping=row.decision!=='change',expected=keeping?-alternative:alternative;
  if(!near(s.netBps,expected)||!near(portfolioBps,expected*Math.abs(delta)/10000)||
     (keeping?!near(alternativeNetBps,alternative):Object.hasOwn(s,'alternativeNetBps')))return null;
  return {legacy:false,signature:[currentBps,comparisonBps,horizonSessions,roundTripCostBps,entryPrice,exitPrice,portfolioBps,keeping?alternativeNetBps:null]};
}

function canonicalSessionDates(decisionAt,decisionDay,s,row,basis,entryAt){
 if(![decisionDay,s.entryDay,s.exitDay].every(isKrxSession))return false;
 const next=basis==='nextSessionOpen';
 const first=knownKrxHorizonClose(decisionAt,1,{next}),last=knownKrxHorizonClose(decisionAt,row.horizonSessions,{next});
 if(first!==null&&krxPaperDay(first)!==s.entryDay||last!==null&&krxPaperDay(last)!==s.exitDay)return false;
 // Only enforce an independently confirmed special opening here. Ordinary
 // weekday hours can differ in an explicitly documented exceptional session.
 if(finite(entryAt)&&Object.hasOwn(krxLateOpen,s.entryDay)){
   const known=krxEvidenceSession(s.entryDay);
   if(!known||(next?entryAt!==known.open:entryAt<known.open))return false;
 }
 return true;
}
const archivedPlan=row=>weight(row.currentBps)&&weight(row.comparisonBps)&&row.currentBps!==row.comparisonBps&&Number.isSafeInteger(row.horizonSessions)&&row.horizonSessions>=1&&row.horizonSessions<=20&&validKrxCost(row.roundTripCostBps);
const reasonCode=s=>typeof s.code==='string'&&/^[a-z0-9-]{1,80}$/.test(s.code)?s.code:'unverified-outcome';

// One imported audit sample is one checked instant plus one KRX symbol.
// Deduplicate equal records and quarantine conflicting evidence, rather than
// choosing whichever copy happens to arrive last.
export function normaliseAuditDecisions(rounds,{basis='nextSessionOpen',evidenceAsOf=null,now=Date.now()}={}) {
  if(!Array.isArray(rounds)) throw Error('kr:audit 결과의 rounds 배열이 필요합니다.');
  const asOf=evidenceAsOf==null?null:krxPaperTime(evidenceAsOf);
  const nowMs=Number(now);
  let invalid=!finite(nowMs)||asOf!==null&&(!finite(asOf)||asOf>nowMs)?1:0,duplicates=0;
  const selected=new Map(),conflicts=new Set();
  for(const round of rounds){
    if(!Array.isArray(round?.rows)){invalid++;continue;}
    const at=krxPaperTime(round.checkedAt),hasRecorded=Object.hasOwn(round,'recordedAt');
    const recordedAt=hasRecorded?krxPaperTime(round.recordedAt):null;
    for(const row of round.rows){
      const planFields=!!row&&economicsRowKeys.some(k=>Object.hasOwn(row,k));
      const s=row?.[basis]??(planFields?{state:'unscored',code:'basis-not-present'}:null);
      if(!s)continue; // old exports without an archived plan may not contain this basis
      if(!finite(nowMs)||!finite(at)||at>nowMs||!krxSymbol(row.symbol)||!['change','hold','skip'].includes(row.decision)||
        !['scored','pending','unscored'].includes(s.state)||s.code==='conflicting-decision-records'||s.reason==='conflicting-decision-records'){invalid++;continue;}
      const checkedAt=new Date(at).toISOString(),key=checkedAt+':'+row.symbol;
      let record=null,timing=null,economics=null,unresolved=null;
      if(s.state==='scored'){
        // The initial scanner time is not the final archived decision time.
        // Canonical evidence must price strictly after the decision was recorded.
        if(hasRecorded&&(!finite(recordedAt)||recordedAt<at||recordedAt-at>=30*60*1000||recordedAt>nowMs||
          (asOf!==null&&(!finite(asOf)||recordedAt>asOf)))){invalid++;continue;}
        const decisionAt=hasRecorded?recordedAt:at,decisionDay=krxPaperDay(decisionAt);
        const timestamps=hasRecorded||s.entryAt!=null||s.exitAt!=null;
        const entryAt=timestamps?krxPaperTime(s.entryAt):null,exitAt=timestamps?krxPaperTime(s.exitAt):null;
        if(!finite(s.netBps)||!day(s.entryDay)||!day(s.exitDay)||s.exitDay<s.entryDay||s.entryDay<decisionDay||s.exitDay>krxPaperDay(nowMs)||
          (basis==='nextSessionOpen'&&s.entryDay<=decisionDay)||(basis==='afterDecision'&&s.entryDay!==decisionDay)||
          (asOf!==null&&(!finite(asOf)||s.exitDay>krxPaperDay(asOf)))||
          (timestamps&&(!finite(entryAt)||!finite(exitAt)||entryAt<=decisionAt||exitAt<=entryAt||exitAt>nowMs||
            (asOf!==null&&exitAt>asOf)||krxPaperDay(entryAt)!==s.entryDay||krxPaperDay(exitAt)!==s.exitDay))){invalid++;continue;}
        const checkedEconomics=auditEconomics(row,s,hasRecorded);
        if(!checkedEconomics){invalid++;continue;}
        // An archived 20-session plan cannot be scored on its first day,
        // even if all price/cost arithmetic is internally consistent.
        // Without a calendar in the report, enforce the minimum possible
        // interval, and a one-session outcome must close on its entry day.
        if(!checkedEconomics.legacy){
          const elapsed=(Date.parse(s.exitDay+'T00:00:00Z')-Date.parse(s.entryDay+'T00:00:00Z'))/86400000;
          if((row.horizonSessions===1?elapsed!==0:elapsed<row.horizonSessions-1)||!canonicalSessionDates(decisionAt,decisionDay,s,row,basis,entryAt)){invalid++;continue;}
        }
        economics=checkedEconomics.signature??null;
        record={symbol:row.symbol,decision:row.decision,checkedAt,entryDay:s.entryDay,exitDay:s.exitDay,netBps:s.netBps,...(checkedEconomics.legacy?{unverifiedEconomics:true}:{}),...(finite(exitAt)?{exitAt:new Date(exitAt).toISOString()}: {})};
        timing=[hasRecorded?recordedAt:null,entryAt,exitAt];
      } else if(planFields){
        if(!archivedPlan(row)||hasRecorded&&(!finite(recordedAt)||recordedAt<at||recordedAt-at>=30*60*1000||recordedAt>nowMs||(asOf!==null&&(!finite(asOf)||recordedAt>asOf)))){invalid++;continue;}
        timing=[hasRecorded?recordedAt:null];economics=economicsRowKeys.map(k=>row[k]);
        const horizonClose=asOf!==null?knownKrxHorizonClose(hasRecorded?recordedAt:at,row.horizonSessions,{next:basis==='nextSessionOpen'}):null;
        const overdue=s.state==='pending'&&horizonClose!==null&&horizonClose<=asOf;
        if(s.state==='unscored'||overdue)unresolved={symbol:row.symbol,decision:row.decision,checkedAt,reason:overdue?'calendar-coverage-unverified':reasonCode(s)};
      }
      const signature=JSON.stringify([row.decision,s.state,record,timing,economics,unresolved]);
      const prior=selected.get(key);
      if(prior){
        if(prior.signature!==signature){conflicts.add(key);}
        else duplicates++;
      } else selected.set(key,{signature,record,economics,unresolved});
    }
  }
  const unique=[...selected.entries()].filter(([key])=>!conflicts.has(key)).map(([,v])=>v);
  const accepted=unique.filter(v=>v.record),unresolved=unique.filter(v=>v.unresolved).map(v=>v.unresolved).sort((a,b)=>a.checkedAt.localeCompare(b.checkedAt)||a.symbol.localeCompare(b.symbol));
  const unverifiedEconomics=accepted.filter(v=>!v.economics).length;
  const list=accepted.map(v=>v.record);
  list.sort((a,b)=>a.exitDay.localeCompare(b.exitDay)||(a.exitAt??'').localeCompare(b.exitAt??'')||a.entryDay.localeCompare(b.entryDay)||a.symbol.localeCompare(b.symbol)||a.checkedAt.localeCompare(b.checkedAt));
  return {list,invalid,conflicts:conflicts.size,duplicates,unverifiedEconomics,unresolved};
}
export function scoredDecisions(rounds,options){return normaliseAuditDecisions(rounds,options).list;}

// 같은 시각에 확정된 손익의 앞뒤는 종목 코드로 만들 수 없습니다.
// 시간이 없는 과거 기록과 같은 날의 결과도 한 묶음으로 봅니다.
// 손실이 포함된 동시 묶음은 손실 건수만 더하고, 그 뒤의 손실 없는 묶음만 연속 손실을 끊습니다.
function lossCohorts(list) {
  const dayOnly=new Set(list.filter(r=>!r.exitAt).map(r=>r.exitDay));
  const groups=new Map();
  for(const r of list){
    const key=dayOnly.has(r.exitDay)?r.exitDay:r.exitDay+' '+r.exitAt;
    const group=groups.get(key)??{loss:0,nonloss:0};
    if(r.netBps<0)group.loss++;else group.nonloss++;
    groups.set(key,group);
  }
  let streak=0,mixedCohorts=0;
  for(const [,g] of [...groups].sort(([a],[b])=>a.localeCompare(b))){
    if(g.loss){streak+=g.loss;if(g.nonloss)mixedCohorts++;}
    else streak=0;
  }
  return {streak,mixedCohorts};
}
function trailingLosses(list){return lossCohorts(list).streak;}

export function threeStrike(rounds,{basis='nextSessionOpen',limit=STRIKE_LIMIT,...options}={}) {
  const {list,invalid,conflicts,unverifiedEconomics,unresolved}=normaliseAuditDecisions(rounds,{basis,...options});
  const cohorts=lossCohorts(list);
  const streak=invalid||conflicts?null:cohorts.streak;
  const state=invalid||conflicts?'unreadable':!list.length?'no-data':streak>=limit?'safety':streak===limit-1?'watch':'normal';
  const advice={
    unreadable:'중복 판단의 결과가 충돌하거나 검증할 수 없는 감사 기록이 있습니다. 기록을 다시 확인하기 전 확대 검토를 보류합니다.',
    'no-data':'채점이 끝난 판단이 아직 없습니다. 평가 기간이 지나고 kr:audit에 시세 근거를 넣으면 계산됩니다.',
    safety:`비용 차감 후 ${streak}건 연속 손실입니다. 다음 변경안은 유지를 먼저 검토하고, 새 근거가 없으면 바꾸지 않습니다. 더 늦게 확정된 묶음의 손익이 모두 0bp 이상이면 풀립니다.`,
    watch:`비용 차감 후 ${streak}건 연속 손실입니다. 한 건 더 손실이면 안전 모드로 들어갑니다.`,
    normal:'연속 손실이 기준 아래입니다.',
  }[state];
  return {basis,limit,state,streak,scored:list.length,unverifiedEconomics,unresolvedOutcomes:unresolved.length,mixedCohorts:cohorts.mixedCohorts,
    recent:list.slice(-limit-2).reverse(),advice,
    note:'NOFX 글의 "연속 3번 틀리면 안전 모드"를 비용 차감 후 판단 성적에 옮긴 권고입니다. 같은 시각(과거 날짜만 있는 자료는 같은 날)의 수익이 손실을 지우지는 않으며, 나중의 손실 없는 묶음이 연속을 끊습니다. 원장·검토권·kr:validate는 바꾸지 않습니다.'};
}

// 종목별로 지난 판단을 줄여 둔 기억. 손익 합이 나쁜 종목부터.
export function decisionMemory(rounds,{basis='nextSessionOpen',limit=STRIKE_LIMIT,...options}={}) {
  const bySymbol=new Map();
  for(const d of scoredDecisions(rounds,{basis,...options})) {
    if(!bySymbol.has(d.symbol)) bySymbol.set(d.symbol,[]);
    bySymbol.get(d.symbol).push(d);
  }
  const rows=[...bySymbol].map(([symbol,list])=>{
    const sum=list.reduce((a,d)=>a+d.netBps,0),changes=list.filter(d=>d.decision==='change');
    const losingChanges=changes.filter(d=>d.netBps<0).length,last=list.at(-1);
    const streak=trailingLosses(list);
    const lesson=streak>=limit?'이 종목에서만 연속 손실 '+streak+'건. 새 근거 없이는 유지.':
      losingChanges>=2&&losingChanges*2>changes.length?'변경이 손실로 끝난 적이 더 많음. 예상 이점 근거를 더 엄격히.':
      changes.length&&changes.every(d=>d.netBps>0)?'변경이 모두 비용을 넘음. 표본이 적으면 우연일 수 있음.':
      !changes.length&&sum<0?'유지가 대안보다 나빴음. 유지 이유도 다시 확인.':'';
    return {symbol,n:list.length,changes:changes.length,wins:list.filter(d=>d.netBps>0).length,
      losses:list.filter(d=>d.netBps<0).length,sumBps:round1(sum),meanBps:round1(sum/list.length),
      streak,last:{decision:last.decision,exitDay:last.exitDay,netBps:last.netBps},lesson};
  });
  return rows.sort((a,b)=>a.sumBps-b.sumBps||a.symbol.localeCompare(b.symbol));
}
