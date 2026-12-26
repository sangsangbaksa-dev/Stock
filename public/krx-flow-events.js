// 거래량 급증일의 투자자별 순매수 사건연구.
// 출발점: Kang(2025) arXiv:2512.14134. 거래량이 직전 20거래일 평균의 5배 이상인 날을 사건으로 보고,
// 순매수를 시가총액으로 나눈 강도가 가장 큰 투자자 유형으로 분류한다. 논문이 보고한 수치를
// 옮기지 않고, 사용자가 가진 국내 자료에서 같은 가설이 비용 차감 후에도 남는지만 다시 확인한다.
// 투자자별 수급은 장 마감 뒤 확정되므로 진입은 항상 사건 다음 거래일 시가다.

import {krxSymbol} from './krx-result.js';
import {isKrxSession,krxKnown,assertKnownSpecialOpen} from './krx-sessions.js';
import {krxReplaySession} from './krx-paper-execution.js';
import {centered,centeredSd} from './krx-quant-stats.js';

const TYPES=['institution','foreign','retail'];
const DEFAULT_HORIZONS=[5,20,50];
const LOOKBACK=20;

const plain=value=>!!value&&typeof value==='object'&&!Array.isArray(value)&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null);
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const isDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const validCost=v=>finite(v)&&v>=0&&v<=2000;
const positive=v=>finite(v)&&v>0;
// A historical claim cannot treat an absent halt/action field as verified
// false. Legacy and explicitly synthetic fixtures keep their descriptive
// convention, but real historical input requires both observations.
const flagged=(row,key,strict=false)=>(strict||Object.hasOwn(row,key))&&row[key]!==false;
const blocked=(row,strict=false)=>!row||flagged(row,'halted',strict)||flagged(row,'corporateAction',strict);
function validateCosts(costs){
  if(costs==null)return; // legacy, no-event reports can still say no sample
  if(finite(costs)){if(!validCost(costs))throw Error('왕복 비용(bp)은 0~2000이어야 합니다.');return;}
  if(!costs||typeof costs!=='object'||Array.isArray(costs)||
     (Object.hasOwn(costs,'default')&&!validCost(costs.default))||
     (Object.hasOwn(costs,'symbols')&&(!costs.symbols||typeof costs.symbols!=='object'||Array.isArray(costs.symbols)||Object.values(costs.symbols).some(v=>!validCost(v)))))throw Error('왕복 비용(bp)은 0~2000이어야 합니다.');
}

const costValue=(costs,symbol)=>finite(costs)?costs:costs?.symbols?.[symbol]??costs?.default;
function costFor(costs,symbol) {
  const value=costValue(costs,symbol);
  if (!validCost(value)) throw Error(`${symbol}의 왕복 비용(bp)을 확인하세요.`);
  return value;
}

// Historical row order is not evidence that every real session is present.
// The built-in table is bounded; outside it require a declared weekday verdict.
function validateFlowCalendar(input){
  if(input.inputKind!=='historical-unverified')return 'input-sequence';
  const {sessions,calendar}=input,first=sessions[0].date,last=sessions.at(-1).date,dayMs=86400000,
    from=Date.parse(first+'T00:00:00Z'),through=Date.parse(last+'T00:00:00Z');
  if(through-from>6000*dayMs)throw Error('거래일 표의 날짜 범위가 너무 넓습니다.');
  if(calendar!==undefined&&(!calendar||typeof calendar!=='object'||Array.isArray(calendar)||Object.keys(calendar).length>6001||Object.keys(calendar).some(d=>!isDate(d))))
    throw Error('거래일 표의 날짜와 개장·휴장 상태를 확인하세요.');
  const dates=new Set(sessions.map(s=>s.date));
  let declared=false;
  for(let at=from;at<=through;at+=dayMs){
    const date=new Date(at).toISOString().slice(0,10),known=date>=krxKnown.from&&date<=krxKnown.to,
      weekend=[0,6].includes(new Date(at).getUTCDay()),present=calendar!==undefined&&Object.hasOwn(calendar,date);
    let open;
    if(known||weekend){
      open=!weekend&&isKrxSession(date);
      if(present&&(calendar[date]!==null)!==open)throw Error(date+' 거래일 표가 확인된 개장·휴장일과 다릅니다.');
    }else{
      if(!present)throw Error(date+' 거래일 표가 누락되었습니다. 확인 기간 밖의 평일은 개장 시간 또는 null(휴장)을 명시하세요.');
      declared=true;open=calendar[date]!==null;
    }
    if(present&&open)assertKnownSpecialOpen(date,calendar[date]);
    if(present&&open&&!krxReplaySession(at,calendar))throw Error(date+' 거래일 개장·마감 시간을 확인하세요.');
    if(open&&!dates.has(date))throw Error(date+' 거래일 자료가 누락되었습니다.');
    if(!open&&dates.has(date))throw Error(date+' 휴장일 자료를 거래일로 입력할 수 없습니다.');
  }
  const end=krxReplaySession(through,calendar!==undefined&&Object.hasOwn(calendar,last)?calendar:undefined);
  if(!end||end.close>Date.now())throw Error('과거 자료는 한국시간 기준 장 마감이 지난 거래일까지 입력하세요.');
  return declared?'declared-calendar':'known-krx-calendar';
}
export const flowCalendarNotice=basis=>basis==='known-krx-calendar'?'확인된 KRX 거래일 표와 입력 날짜가 일치합니다.':
  basis==='declared-calendar'?'확인 기간 밖은 입력자가 제공한 개장·휴장 표와 대조했습니다. 거래일 표 자체는 미검증입니다.':
  '가상·출처 미확인 자료의 입력 행 기준입니다. 실제 연속 거래일을 확인하지 않았습니다.';
function validate(input) {
  if (!input||typeof input!=='object') throw Error('사건연구 입력 JSON이 필요합니다.');
  const {sessions,holdoutStart}=input;
  if (!Array.isArray(sessions)||sessions.length<LOOKBACK+2) throw Error(`거래일은 최소 ${LOOKBACK+2}개가 필요합니다.`);
  if (!isDate(holdoutStart)) throw Error('holdoutStart(YYYY-MM-DD)를 결과를 보기 전에 정해 입력하세요.');
  for (let i=0;i<sessions.length;i+=1) {
    const s=sessions[i];
    if (!isDate(s?.date)) throw Error(`${i+1}번째 거래일 날짜가 없습니다.`);
    if (i&&s.date<=sessions[i-1].date) throw Error('거래일은 중복 없이 오름차순이어야 합니다.');
    if (!finite(s.marketClose)||s.marketClose<=0) throw Error(`${s.date}의 시장 지수 종가(marketClose)가 필요합니다.`);
    if (!plain(s.symbols)||Object.values(s.symbols).some(row=>row!==null&&!plain(row))) throw Error(s.date+'의 종목 자료 형식을 확인하세요.');
    if(input.inputKind==='historical-unverified'&&Object.keys(s.symbols).some(symbol=>!krxSymbol(symbol)))
      throw Error(s.date+' 종목코드는 표준 6자리 국내 종목코드로 입력하세요. 별칭·접두사·접미사는 지원하지 않습니다.');
  }
  const calendarBasis=validateFlowCalendar(input);
  const horizons=input.horizons??DEFAULT_HORIZONS;
  if (!Array.isArray(horizons)||!horizons.length||horizons.some(h=>!Number.isInteger(h)||h<1||h>120))
    throw Error('horizons는 1~120 거래일 정수 목록이어야 합니다.');
  const costs=input.costBps??input.costs;
  validateCosts(costs);
  if(input.inputKind==='historical-unverified'&&costs?.symbols&&Object.keys(costs.symbols).some(symbol=>!krxSymbol(symbol)))
    throw Error('종목별 비용의 종목코드도 표준 6자리 국내 종목코드로 입력하세요.');
  return {horizons:[...new Set(horizons)].sort((a,b)=>a-b),calendarBasis};
}

// A common positive market cap cannot break a tie in net buying.
// Neither a tied maximum nor non-positive flows identify a unique buyer.
function flowClassification(row) {
  const cap=row?.marketCapKrw;
  if(!finite(cap)||cap<=0||!row.netBuyKrw)return {flow:null,tied:false,missing:true};
  const values=TYPES.map(type=>row.netBuyKrw[type]);
  if(values.some(v=>!finite(v)))return {flow:null,tied:false,missing:true};
  const maximum=Math.max(...values);
  if(maximum<=0)return {flow:null,tied:false};
  const winners=TYPES.filter((_,i)=>values[i]===maximum);
  if(winners.length!==1)return {flow:null,tied:true};
  const intensity=maximum/cap;
  return {flow:positive(intensity)?{type:winners[0],intensity}:null,tied:false,missing:!positive(intensity)};
}
export function dominantFlow(row) { return flowClassification(row).flow; }

function detectEvents(sessions,ratio,coverage={tiedFlow:0,missingFlow:[],missingVolume:[]},strict=false) {
  const events=[],confirmedBlocked=row=>row?.halted===true||row?.corporateAction===true;
  const symbols=new Set(sessions.flatMap(s=>Object.keys(s.symbols)));
  for(const symbol of symbols){
    const first=sessions.findIndex(s=>s.symbols[symbol]!=null);if(first<0)continue;
    let last=sessions.length-1;while(last>first&&sessions[last].symbols[symbol]==null)last--;
    // Listing warmup has no complete 20-session baseline by design.
    for(let t=Math.max(LOOKBACK,first+LOOKBACK);t<sessions.length;t++){
      const row=sessions[t].symbols[symbol];
      // An interior missing historical observation is not evidence of an inactive ticker.
      // Do not infer a listing before first evidence or beyond last evidence unless
      // the source explicitly marked that day unknown (null).
      if(!row&&(!strict||t>last&&!Object.hasOwn(sessions[t].symbols,symbol))||confirmedBlocked(row)||row?.volume===0)continue;
      let sum=0,unknown=blocked(row,strict),excluded=false;
      for(let k=t-LOOKBACK;k<t;k++){
        const prior=sessions[k].symbols[symbol],v=prior?.volume;
        // A verified halt/event or explicit zero is outside the original
        // positive, tradable lookback rule, not an unobserved signal.
        if(confirmedBlocked(prior)||v===0){excluded=true;break;}
        if(blocked(prior,strict)||!positive(v))unknown=true;
        if(positive(v))sum+=v;
      }
      if(excluded)continue;
      const {flow,tied,missing}=flowClassification(row);
      const currentKnown=positive(row?.volume),lowerBound=sum/LOOKBACK;
      // Nonnegative missing prior volumes cannot make a spike if the
      // current volume is already below the known-volume lower threshold.
      if(currentKnown&&finite(lowerBound)&&row.volume<lowerBound*ratio)continue;
      if(unknown||!currentKnown||!positive(lowerBound)){
        if(flow||missing)coverage.missingVolume.push({symbol,index:t,date:sessions[t].date});
        continue;
      }
      if(tied)coverage.tiedFlow++;
      if(missing)coverage.missingFlow.push({symbol,index:t,date:sessions[t].date});
      if(flow)events.push({symbol,index:t,date:sessions[t].date,...flow,volumeRatio:row.volume/lowerBound});
    }
  }
  return events.sort((a,b)=>a.index-b.index||a.symbol.localeCompare(b.symbol));
}

// Known spike with missing net-buy classification and possibly eligible
// spike with missing volume are separate sources of incomplete evidence.
const periodCounts=(rows,holdoutStart)=>{
  const discovery=rows.filter(e=>e.date<holdoutStart).length;return {discovery,holdout:rows.length-discovery};
};
const missingSignals=(coverage,holdoutStart)=>periodCounts(coverage.missingFlow,holdoutStart);
const missingVolumes=(coverage,holdoutStart)=>periodCounts(coverage.missingVolume,holdoutStart);
export const flowSignalReason=counts=>`거래량 급증 사건의 수급 분류 근거 누락(탐색 ${counts.discovery}건, 평가 ${counts.holdout}건). 투자자 유형·사분위를 확인할 수 없어 판정을 보류합니다.`;
export const flowVolumeReason=counts=>`거래량 급증 자격 근거 누락(탐색 ${counts.discovery}건, 평가 ${counts.holdout}건). 누락된 사건을 제외한 관측 성과만으로 판정하지 않습니다.`;

// 진입: t+1 시가. 청산: 진입일을 1일째로 센 h번째 거래일 종가.
// 시장 조정: 같은 구간의 지수 수익률(t 종가→청산일 종가)을 뺀다. 지수 시가가 없어 하루 밤사이 차이가 남는다.
function outcome(sessions,event,h,cost,strict=false) {
  const entry=sessions[event.index+1];
  const exit=sessions[event.index+h];
  if (!entry||!exit) return {state:'pending'};
  const open=entry.symbols[event.symbol]?.open;
  if (!finite(open)||open<=0||entry.symbols[event.symbol]?.halted) return {state:'missing',reason:'진입 시가 없음'};
  for (let k=event.index+1;k<=event.index+h;k+=1) {
    const row=sessions[k].symbols[event.symbol];
    if (!row||!positive(row.close)) return {state:'missing',reason:'시세 누락'};
    if (flagged(row,'halted',strict)) return {state:'missing',reason:'거래정지 또는 거래 상태 미확인'};
    if (flagged(row,'corporateAction',strict)) return {state:'missing',reason:'기업행사 또는 행사 상태 미확인'};
  }
  const close=exit.symbols[event.symbol]?.close;
  if (!finite(close)||close<=0) return {state:'missing',reason:'청산 종가 없음'};
  const stockBps=(close-open)/open*10000;
  const marketBps=(exit.marketClose-sessions[event.index].marketClose)/sessions[event.index].marketClose*10000;
  const grossBps=stockBps-marketBps,netBps=grossBps-cost;
  if(!finite(grossBps)||!finite(netBps))return {state:'missing',reason:'수익률 계산 범위 초과'};
  return {state:'scored',grossBps,netBps};
}

// 탐색 사건이라도 청산일이 평가 구간에 들어가면 평가 가격을 미리 본 셈이다. 그런 사건은 탐색에서 뺀다.
const crossesHoldout=(sessions,event,h,holdoutStart)=>{
  const exit=sessions[event.index+h];
  return !!exit&&exit.date>=holdoutStart;
};

export function summarizeFlowWindows(events,h) {
  const values=events.map(e=>e.netBps),n=values.length;
  if(!n)return {n:0,meanBps:null,windows:0,windowMeanBps:null,tStat:null,hitRate:null};
  const avg=centered(values).average,mean=finite(avg)?avg:null;
  // Multiple names exposed to the same (including transitively overlapping)
  // forward holding period share market outcomes. Give each distinct window
  // equal inferential weight, retaining the per-name descriptive mean.
  const blocks=[];
  for(const e of [...events].sort((a,b)=>a.index-b.index)){
    const entry=e.index+1,exit=e.index+h,last=blocks.at(-1);
    if(last&&entry<=last.end){last.end=Math.max(last.end,exit);last.offset+=e.netBps-last.anchor;last.n++;}
    else blocks.push({end:exit,anchor:e.netBps,offset:0,n:1});
  }
  const means=blocks.map(g=>g.anchor+g.offset/g.n),sample=centered(means),windowMeanBps=finite(sample.average)?sample.average:null,s=centeredSd(sample);
  const t=windowMeanBps!==null&&finite(s)&&s>0?windowMeanBps/(s/Math.sqrt(means.length)):null;
  return {n,meanBps:mean,windows:means.length,windowMeanBps,tStat:finite(t)?t:null,hitRate:values.filter(v=>v>0).length/n};
}

// 탐색 구간에서만 사분위 경계를 정해 동결하고 평가 구간에 그대로 적용한다.
function quartileDefinition(values) {
  if(values.length<8)return {cuts:null,status:'insufficient-discovery'};
  const sorted=[...values].sort((a,b)=>a-b),indices=[.25,.5,.75].map(p=>Math.floor(p*sorted.length));
  // Moving all ties into the higher bucket can turn identical intensities
  // into a fictitious strongest quartile. Keep the group unclassified.
  if(indices.some(i=>sorted[i-1]>=sorted[i]))return {cuts:null,status:'tied-quartile-boundary'};
  return {cuts:indices.map(i=>sorted[i]),status:'ready'};
}
export const flowQuartileReason=status=>status==='tied-quartile-boundary'?'탐색 구간 수급 강도 동점이 사분위 경계를 가로질러 분리할 수 없음':'탐색 구간 사건이 8건 미만이라 사분위를 정하지 않음';
const quartileOf=(value,cuts)=>1+cuts.filter(c=>value>=c).length;
const quartileCoverage=()=>Object.fromEntries([1,2,3,4].map(q=>['Q'+q,{scored:0,missing:0,pending:0,purged:0}]));
const typeCoverage=()=>Object.fromEntries(TYPES.map(type=>[type,quartileCoverage()]));

// These labels are claims from the input only, not independently verified market provenance.
export function flowInputProvenance(input) {
  const inputKind=['synthetic','historical-unverified'].includes(input?.inputKind)?input.inputKind:'unknown-unverified';
  const inputSource=typeof input?.source==='string'?Array.from(input.source.replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim()).slice(0,160).join(''):'';
  const provenanceNotice=inputKind==='synthetic'?'가상 자료입니다. 실제 시장 성과나 실전 매매 근거가 아닙니다.':
    inputKind==='historical-unverified'?'과거 자료로 표시된 입력입니다. 출처·시점·이용 권한과 실제 시장 성과는 독립적으로 확인하지 않았습니다.':
    '입력 출처·자료 종류가 확인되지 않았습니다. 실제 시장 성과로 해석할 수 없습니다.';
  return {inputKind,inputSource,provenanceNotice};
}

export function runFlowEventStudy(input) {
  const {horizons,calendarBasis}=validate(input);
  const ratio=input.volumeRatio??5;
  if (!finite(ratio)||ratio<1.5) throw Error('volumeRatio는 1.5 이상이어야 합니다.');
  const minEvents=input.minEvents??30;
  if(!Number.isSafeInteger(minEvents)||minEvents<1)throw Error('minEvents는 양의 정수여야 합니다.');
  const sessions=input.sessions;
  const coverage={tiedFlow:0,missingFlow:[],missingVolume:[]},all=detectEvents(sessions,ratio,coverage,input.inputKind==='historical-unverified'),signalCoverage=missingSignals(coverage,input.holdoutStart),volumeCoverage=missingVolumes(coverage,input.holdoutStart);
  const main=horizons.at(-1);
  // 같은 종목의 평가 기간이 겹치면 첫 사건만 쓴다(표본 독립성).
  const lastUsed=new Map();
  const events=all.filter(e=>{
    const prev=lastUsed.get(e.symbol);
    if (prev!==undefined&&e.index<=prev+main) return false;
    lastUsed.set(e.symbol,e.index);
    return true;
  });
  const discovery=events.filter(e=>e.date<input.holdoutStart);
  const cuts={},quartileStatus={};
  for (const type of TYPES) {
    const values=discovery.filter(e=>e.type===type).map(e=>e.intensity);
    const def=quartileDefinition(values);cuts[type]=def.cuts;quartileStatus[type]=def.status;
  }
  const missing={};
  if(volumeCoverage.discovery+volumeCoverage.holdout)missing['거래량 급증 자격 미확인']=volumeCoverage.discovery+volumeCoverage.holdout;
  if(signalCoverage.discovery+signalCoverage.holdout)missing['수급 분류 근거 미확인']=signalCoverage.discovery+signalCoverage.holdout;
  const cells=[];
  for (const period of ['discovery','holdout']) {
    const pool=events.filter(e=>(e.date<input.holdoutStart)===(period==='discovery'));
    for (const type of TYPES) {
      for (const h of horizons) {
        const byQ={1:[],2:[],3:[],4:[]},unclassified=[];
        let pending=0,purged=0;
        const measured=quartileCoverage(),unknown={scored:0,missing:0,pending:0,purged:0};
        for (const e of pool.filter(x=>x.type===type)) {
          const quartile=cuts[type]?quartileOf(e.intensity,cuts[type]):null,cohort=quartile?measured['Q'+quartile]:unknown;
          if (period==='discovery'&&crossesHoldout(sessions,e,h,input.holdoutStart)) {purged+=1;if(cohort)cohort.purged++;continue;}
          if (!sessions[e.index+h]) {pending+=1;if(cohort)cohort.pending++;continue;}
          if(!quartile&&!validCost(costValue(input.costBps??input.costs,e.symbol))){const why='분류 보류 사건 비용 미확인';missing[why]=(missing[why]||0)+1;cohort.missing++;continue;}
          const r=outcome(sessions,e,h,costFor(input.costBps??input.costs,e.symbol),input.inputKind==='historical-unverified');
          if (r.state==='pending') {pending+=1;cohort.pending++;continue;}
          if (r.state==='missing') {missing[r.reason]=(missing[r.reason]||0)+1;cohort.missing++;continue;}
          (quartile?byQ[quartile]:unclassified).push({index:e.index,netBps:r.netBps});cohort.scored++;
        }
        const q={};
        for (const k of [1,2,3,4]) q[`Q${k}`]=summarizeFlowWindows(byQ[k],h);
        const observedSpread=q.Q4.n&&q.Q1.n?q.Q4.meanBps-q.Q1.meanBps:null;
        const spread=volumeCoverage.discovery||period==='holdout'&&volumeCoverage.holdout||signalCoverage.discovery||period==='holdout'&&signalCoverage.holdout||measured.Q4.missing||measured.Q1.missing?null:observedSpread;
        cells.push({period,type,horizon:h,pending,purged,coverage:measured,unclassified:summarizeFlowWindows(unclassified,h),unclassifiedCoverage:unknown,...q,q4MinusQ1Bps:spread,observedQ4MinusQ1Bps:observedSpread});
      }
    }
  }
  const verdicts=TYPES.map(type=>{
    const cell=(period)=>cells.find(c=>c.period===period&&c.type===type&&c.horizon===main);
    const d=cell('discovery'),o=cell('holdout');
    if(volumeCoverage.discovery||volumeCoverage.holdout)return {type,verdict:'insufficient',reason:flowVolumeReason(volumeCoverage),volumeCoverage,holdoutQ4:o.Q4,discoveryQ4:d.Q4};
    if(signalCoverage.discovery||signalCoverage.holdout)return {type,verdict:'insufficient',reason:flowSignalReason(signalCoverage),signalCoverage,holdoutQ4:o.Q4,discoveryQ4:d.Q4};
    if (!cuts[type]) return {type,verdict:'insufficient',reason:flowQuartileReason(quartileStatus[type]),quartileStatus:quartileStatus[type]};
    const dc=d.coverage.Q4,oc=o.coverage.Q4,comparison=o.coverage.Q1;
    if(dc.missing||oc.missing||comparison.missing)return {type,verdict:'insufficient',
      reason:`종료된 사건의 결과 누락(탐색 Q4 ${dc.missing}건, 평가 Q4 ${oc.missing}건, 평가 Q1 ${comparison.missing}건). 관측된 성과만으로 판정하지 않음`,
      holdoutQ4:o.Q4,discoveryQ4:d.Q4,coverage:{discoveryQ4:dc,holdoutQ4:oc,holdoutQ1:comparison}};
    if(o.Q4.n<minEvents||d.Q4.n<minEvents)return {type,verdict:'insufficient',reason:`상위 사분위 표본이 ${minEvents}건 미만`,holdoutQ4:o.Q4,discoveryQ4:d.Q4};
    const minWindows=Math.max(2,minEvents);
    if(o.Q4.windows<minWindows||d.Q4.windows<minWindows)return {type,verdict:'insufficient',
      reason:`겹치지 않는 평가 기간 부족: 탐색 ${d.Q4.windows}개, 평가 ${o.Q4.windows}개 (각 ${minWindows}개 이상 필요)`,holdoutQ4:o.Q4,discoveryQ4:d.Q4};
    const holds=d.Q4.meanBps>0&&o.Q4.meanBps>0&&d.Q4.windowMeanBps>0&&o.Q4.windowMeanBps>0&&o.Q4.tStat!==null&&o.Q4.tStat>=2&&o.q4MinusQ1Bps>0;
    return {type,verdict:holds?'hypothesis-survives':'not-supported',
      reason:holds?'비용 차감 후 평가 구간 상위 사분위가 양수이고 t≥2, Q4>Q1. 매매 승인 아님':'평가 구간에서 비용 차감 후 조건을 충족하지 못함',
      holdoutQ4:o.Q4,discoveryQ4:d.Q4};
  });
  return {
    method:'abnormal-volume investor-flow event study',
    ...flowInputProvenance(input),
    source:'Kang (2025) arXiv:2512.14134 가설을 국내 입력으로 재검증',
    volumeRatio:ratio,lookback:LOOKBACK,horizons,holdoutStart:input.holdoutStart,
    calendarBasis,calendarNotice:flowCalendarNotice(calendarBasis),
    entry:calendarBasis==='input-sequence'?'사건 다음 입력 행 시가 (실제 거래일 미검증)':'사건 다음 거래일 시가',adjustment:'지수 종가 기준 시장 조정, 고정 왕복 비용 차감',
    events:{detected:all.length,tiedFlowExcluded:coverage.tiedFlow,missingFlow:signalCoverage,missingVolume:volumeCoverage,nonOverlapping:events.length,discovery:discovery.length,holdout:events.length-discovery.length},
    quartileCuts:cuts,quartileStatus,signalCoverage,volumeCoverage,missing,cells,verdicts,
    caveats:[
      '사분위 경계는 탐색 구간에서만 계산해 평가 구간에 동결합니다. 경계를 가로지르는 동점은 분리하지 않으며 전체 사건 성과를 별도로 표시합니다.',
      '거래량 급증 여부를 확인하지 못한 잠재 사건은 별도 집계하며 관측 표본만으로 판정하지 않습니다.',
      '판정에 필요한 종료 사건의 시세 누락은 따로 집계하고 결과를 보류합니다. 아직 종료되지 않은 사건은 평가 대기입니다.',
      '청산일이 평가 구간에 걸치는 탐색 사건은 탐색 성과에서 뺐습니다(purged).',
      '투자자별 수급 자료의 확정·공개 시각을 입력자가 확인해야 합니다. 장중 잠정치는 쓰지 마세요.',
      '거래정지·기업행사 표시가 없는 구형 입력은 시세만으로 계산한 연구 자료이며, 실제 거래 가능성을 확인한 것은 아닙니다.',
      '세 유형·여러 기간을 함께 보므로 우연히 하나가 통과할 수 있습니다. 통과해도 실전 신호가 아니라 다음 모의 회차에서 따로 검증할 가설입니다.',
      '같은 날이나 평가 기간이 겹치는 종목 사건은 하나의 연결된 기간으로 묶고, 기간 평균에 같은 비중을 둬 t를 계산합니다. 서로 다른 기간도 독립임을 입증하지는 않습니다.',
    ],
  };
}

// 여러 라운드 판정용: 한 변형(거래량 배수·기간)의 사건별 비용 차감 결과를 그대로 돌려준다.
export function collectFlowEvents(input,{volumeRatio=5,horizon=20,costMultiplier=1}={}) {
  const {calendarBasis}=validate({...input,horizons:[horizon]});
  if(!finite(volumeRatio)||volumeRatio<1.5)throw Error('volumeRatio는 1.5 이상이어야 합니다.');
  if(!finite(costMultiplier)||costMultiplier<1||costMultiplier>10)throw Error('비용 배수는 1~10이어야 합니다.');
  const sessions=input.sessions;
  const lastUsed=new Map();
  const coverage={tiedFlow:0,missingFlow:[],missingVolume:[]};
  const events=detectEvents(sessions,volumeRatio,coverage,input.inputKind==='historical-unverified').filter(e=>{
    const prev=lastUsed.get(e.symbol);
    if (prev!==undefined&&e.index<=prev+horizon) return false;
    lastUsed.set(e.symbol,e.index);
    return true;
  });
  const cuts={},quartileStatus={};
  for (const type of TYPES) {
    const values=events.filter(e=>e.date<input.holdoutStart&&e.type===type).map(e=>e.intensity);
    const def=quartileDefinition(values);cuts[type]=def.cuts;quartileStatus[type]=def.status;
  }
  const scored=[],outcomeCoverage={discovery:typeCoverage(),holdout:typeCoverage()},unknownByPeriod=Object.fromEntries(['discovery','holdout'].map(p=>[p,Object.fromEntries(TYPES.map(t=>[t,[]]))])),unclassifiedCoverage=Object.fromEntries(['discovery','holdout'].map(p=>[p,Object.fromEntries(TYPES.map(t=>[t,{scored:0,missing:0,pending:0,purged:0}]))]));
  let pending=0,missing=0,purged=0;
  for (const e of events) {
    const period=e.date<input.holdoutStart?'discovery':'holdout',quartile=cuts[e.type]?quartileOf(e.intensity,cuts[e.type]):null,
      cohort=quartile?outcomeCoverage[period][e.type]['Q'+quartile]:unclassifiedCoverage[period][e.type];
    if (period==='discovery'&&crossesHoldout(sessions,e,horizon,input.holdoutStart)) {purged+=1;if(cohort)cohort.purged++;continue;}
    if (!sessions[e.index+horizon]) {pending+=1;if(cohort)cohort.pending++;continue;}
    if(!quartile&&!validCost(costValue(input.costBps??input.costs,e.symbol))){missing++;cohort.missing++;continue;}
    const r=outcome(sessions,e,horizon,costFor(input.costBps??input.costs,e.symbol)*costMultiplier,input.inputKind==='historical-unverified');
    if (r.state==='pending') {pending+=1;cohort.pending++;continue;}
    if (r.state==='missing') {missing+=1;cohort.missing++;continue;}
    cohort.scored++;
    if(quartile)scored.push({...e,period,quartile,netBps:r.netBps,exitIndex:e.index+horizon});else unknownByPeriod[period][e.type].push({index:e.index,netBps:r.netBps});
  }
  const unclassified=Object.fromEntries(Object.entries(unknownByPeriod).map(([p,types])=>[p,Object.fromEntries(Object.entries(types).map(([t,rows])=>[t,summarizeFlowWindows(rows,horizon)]))]));
  return {cuts,quartileStatus,events:scored,pending,missing,purged,outcomeCoverage,unclassified,unclassifiedCoverage,tiedFlowExcluded:coverage.tiedFlow,signalCoverage:missingSignals(coverage,input.holdoutStart),volumeCoverage:missingVolumes(coverage,input.holdoutStart),calendarBasis};
}
