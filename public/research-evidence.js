import {krxSymbol} from './krx-result.js';
import {isKrxSession,krxKnown,krxEvidenceSession,knownKrxObservationHorizonClose} from './krx-sessions.js';
import {classifyDisclosure} from './krx-disclosure-classify.js';
import {readJsonText} from './file-json-text.js';
import {krxPaperDay,krxPaperTime} from './krx-paper-execution.js';
const el=(doc,tag,text)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;return n;};
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
const bp=x=>finite(x)?(x>0?'+':'')+x.toFixed(1).replace('-','−')+'bp':'—';

export function renderTickerWindows(host,result){
  if(!host||result?.kind!=='paper-ticker-window-coverage')return;
  const doc=host.ownerDocument;
  const label=el(doc,'label','종목코드 검색 '),input=el(doc,'input');
  input.type='search';input.inputMode='text';input.autocapitalize='characters';input.placeholder='예: 005930, 00A001';input.maxLength=6;label.append(input);
  const view=el(doc,'div');view.className='research-month-scroll';view.tabIndex=0;view.setAttribute('role','region');view.setAttribute('aria-label','종목별 검증 결과 표');
  const report=el(doc,'p');
  const heading=el(doc,'summary','종목당 100회 목표 · '+result.scheduled+' / 100거래일 확보');
  host.replaceChildren(heading,
    el(doc,'p','평가 구간에서 가장 최근 최대 100거래일을 먼저 고정합니다. 다음 거래일 시가→당일 종가의 가격 변동을 같은 날짜로 확인하고, 누락을 다른 거래일로 대체하지 않습니다.'),
    el(doc,'p','100회 충족 '+result.reachedTarget+' / '+result.tickerCount+'종목 · 평가 기간 자체가 부족한 회차 '+result.shortfall+'일. 숫자는 전략 성과나 체결 기록이 아닙니다.'),
    el(doc,'p','기본·2배 비용은 세금·수수료·슬리피지 값이 알려진 날짜에만 적용한 가정입니다. 시장 충격과 배당은 포함하지 않습니다.'),
    label,report,view);
  function render(){
    const search=input.value.normalize('NFKC').trim().toUpperCase();
    const rows=result.rows.filter(value=>value.symbol.includes(search));
    report.textContent=rows.length?rows.length+'종목 중 최대 25종목 표시':'해당 종목이 없습니다.';
    view.replaceChildren();
    if(!rows.length)return;
    const table=el(doc,'table'),thead=el(doc,'thead'),tr=el(doc,'tr');
    table.append(thead);thead.append(tr);
    for(const title of ['종목','확인 / 목표','미확인·부적격','비용 확인','가격 변동 평균','기본 비용 후','2배 비용 후']){
      const th=el(doc,'th',title);th.scope='col';tr.append(th);
    }
    const tbody=el(doc,'tbody');table.append(tbody);
    for(const row of rows.slice(0,25)){
      const line=el(doc,'tr');tbody.append(line);
      for(const value of [row.symbol,row.measured+' / '+result.target,row.missing,row.costKnown??'—',bp(row.meanGrossBps),bp(row.meanNetBps),bp(row.meanNet2xBps)])
        line.append(el(doc,'td',String(value)));
    }
    view.append(table);
  }
  input.addEventListener('input',render);render();
}

export function disclosureStudySummary(report,{now=Date.now()}={}){
  if(report?.kind!=='krx-disclosure-study-v1'||(report.rosterBasis!=null&&!['session-roster','price-only-unverified'].includes(report.rosterBasis))||!calendarDay(report.observationDay)||!['synthetic','historical-unverified'].includes(report.inputKind)||
    !Array.isArray(report.events)||report.events.length>10000||!report.counts||!report.coverage)return null;
  const fields=['input','exactDuplicates','quarantined','events'];
  if(!fields.every(x=>integer(report.counts[x]))||report.counts.events!==report.events.length||report.counts.input>10000||report.counts.input!==report.counts.events+report.counts.exactDuplicates+report.counts.quarantined)return null;
  const canonical=report.events.some(item=>item&&['filingId','corpCode','firstSeenAt','observationDay','publishedDate','status','url'].some(k=>Object.hasOwn(item,k)));
  const blockedIds=new Set();
  // New producers retain one diagnostic per blocked receipt but count
  // each quarantined nonduplicate input row. Legacy one-row diagnostics
  // remain readable when the declared totals agree.
  if(report.quarantine!=null){
    if(!Array.isArray(report.quarantine)||report.quarantine.length>report.counts.input)return null;
    let quarantined=0;
    for(const q of report.quarantine){
      const rows=q?.rowCount??1;
      if(!q||!['invalid-alert','conflicting-receipt','conflicting-issuer'].includes(q.reason)||
         q.filingId!=null&&(typeof q.filingId!=='string'||!/^\d{14}$/.test(q.filingId))||!integer(rows)||rows<1)return null;
      if(q.filingId!=null){if(canonical&&blockedIds.has(q.filingId))return null;blockedIds.add(q.filingId);}
      quarantined+=rows;
    }
    if(quarantined!==report.counts.quarantined)return null;
  }
  const coverage=[1,5,20].map(h=>{
    const c=report.coverage[h];
    if(!c||!['events','scored','pending','unavailable','excluded'].every(k=>integer(c[k]))||
      c.events!==report.events.length||c.events!==c.scored+c.pending+c.unavailable+c.excluded)return null;
    return {h,scored:c.scored,pending:c.pending,unavailable:c.unavailable,excluded:c.excluded};
  });
  if(coverage.some(x=>!x))return null;
  const horizons=[1,5,20],statuses=['scored','pending','unavailable','excluded'];
  const empty=()=>Object.fromEntries(horizons.map(h=>[h,{events:0,scored:0,pending:0,unavailable:0,excluded:0}]));
  const actual=empty(),groups=new Map(),events=[];
  const receipts=new Set(),issuerBySymbol=new Map(),symbolByIssuer=new Map(),issuerCategories=new Set(),canonicalWindows=new Map(),symbolOutcomes=new Map();
  const daysBetween=(from,to)=>(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000;
  const historical=report.inputKind==='historical-unverified',known=day=>day>=krxKnown.from&&day<=krxKnown.to;
  const declared=report.evaluatedAt==null?null:krxPaperTime(report.evaluatedAt);
  if(historical&&(!Number.isFinite(now)||declared!==null&&(!Number.isFinite(declared)||declared>now)))return null;
  const limit=historical?(declared??now):null,limitDay=historical?krxPaperDay(limit):null;
  if(historical&&report.observationDay>limitDay)return null;
  // A legacy report carries no closing timestamp. On the current day it
  // can use the bounded known session; an unknown session needs explicit proof.
  const scoredBy=(outcome,exit)=>{
    if(exit>limitDay)return false;
    const proof=outcome.exitCloseAt==null?null:krxPaperTime(outcome.exitCloseAt);
    if(proof!==null&&(!Number.isFinite(proof)||krxPaperDay(proof)!==exit||proof>limit))return false;
    if(exit<limitDay)return true;
    const session=known(exit)?krxEvidenceSession(exit):null;
    return (session!==null||proof!==null)&&(!session||session.close<=limit);
  };
  // Historical report exports may predate the stricter producer. Within
  // the bounded exchange calendar a claimed entry/exit can be checked
  // without reconstructing prices. Leave missing evidence and outside dates alone.
  const knownDays=[];
  if(historical&&known(report.observationDay))for(let at=Date.parse(report.observationDay+'T00:00:00Z')+86400000;knownDays.length<20;at+=86400000){
    const d=new Date(at).toISOString().slice(0,10);if(!known(d))break;if(isKrxSession(d))knownDays.push(d);
  }
  const impossibleSession=d=>d&&([0,6].includes(new Date(d+'T00:00:00Z').getUTCDay())||known(d)&&!isKrxSession(d));
  let lastKey='';
  if(canonical&&report.counts.quarantined>0&&!Array.isArray(report.quarantine))return null;
  for(const item of report.events){
    if(!item||!krxSymbol(item.symbol)||typeof item.category!=='string'||!item.category.trim()||typeof item.title!=='string')return null;
    if(canonical){
      const observed=krxPaperTime(item.firstSeenAt);
      if(typeof item.filingId!=='string'||!/^\d{14}$/.test(item.filingId)||!item.filingId.startsWith(report.observationDay.replaceAll('-',''))||
         receipts.has(item.filingId)||blockedIds.has(item.filingId)||typeof item.corpCode!=='string'||!/^\d{8}$/.test(item.corpCode)||
         item.observationDay!==report.observationDay||Object.hasOwn(item,'publishedDate')&&item.publishedDate!==report.observationDay||
         !Number.isFinite(observed)||krxPaperDay(observed)!==report.observationDay||historical&&observed>limit||
         item.url!=='https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+item.filingId||
         item.category!==classifyDisclosure(item.title)||
         (issuerBySymbol.has(item.symbol)&&issuerBySymbol.get(item.symbol)!==item.corpCode)||
         (symbolByIssuer.has(item.corpCode)&&symbolByIssuer.get(item.corpCode)!==item.symbol))return null;
      const order=new Date(observed).toISOString()+':'+item.filingId;
      if(order<lastKey)return null;
      lastKey=order;receipts.add(item.filingId);issuerBySymbol.set(item.symbol,item.corpCode);symbolByIssuer.set(item.corpCode,item.symbol);
      const identity=item.corpCode+':'+item.category,revision=/정정|철회|취소/.test(item.title);
      const expected=revision?'revision':issuerCategories.has(identity)?'same-issuer-category':'study';
      if(item.status!==expected)return null;
      if(expected==='study')issuerCategories.add(identity);
    }
    const group=groups.get(item.category)??empty();groups.set(item.category,group);
    let commonEntry=null,priorExit=null,priorH=0,nonScored=false,missingExit=false;
    for(const h of horizons){
      const v=item.outcomes?.[h];
      if(!v||!statuses.includes(v.status))return null;
      if(canonical&&((item.status==='study'&&v.status==='excluded')||
         (item.status!=='study'&&(v.status!=='excluded'||v.reason!==item.status||v.entryDay!=null||v.exitDay!=null))))return null;
      const entry=calendarDay(v.entryDay)&&v.entryDay>report.observationDay?v.entryDay:null;
      const exit=calendarDay(v.exitDay)&&v.exitDay>report.observationDay?v.exitDay:null;
      if(v.entryDay!=null&&!entry||v.exitDay!=null&&!exit||exit&&!entry||entry&&exit&&(h===1?exit!==entry:exit<=entry))return null;
      if(historical&&(impossibleSession(entry)||impossibleSession(exit)||entry&&knownDays[0]&&entry!==knownDays[0]||exit&&knownDays[h-1]&&exit!==knownDays[h-1]))return null;
      if(v.status==='scored'&&(!entry||!exit||!finite(v.grossBps)||v.grossBps< -10000)||
         v.status!=='scored'&&v.grossBps!=null)return null;
      if(historical&&v.status==='scored'&&!scoredBy(v,exit))return null;
      // Compare against the report's actual capture, not the import time:
      // a genuine older pending snapshot may still be pending at capture.
      if(canonical&&historical&&declared!==null&&v.status==='pending'){
        const knownClose=knownKrxObservationHorizonClose(report.observationDay,h);
        if(knownClose!==null&&knownClose<=declared)return null;
      }
      // These are nested windows starting on the same first trading day.
      // A one-day horizon cannot be skipped in a scored five- or twenty-day
      // prefix, and even an unknown calendar has at most one session per day.
      if(entry&&commonEntry!==null&&entry!==commonEntry||entry&&exit&&daysBetween(entry,exit)<h-1||
         exit&&(missingExit||priorExit&&daysBetween(priorExit,exit)<h-priorH)||
         v.status==='scored'&&nonScored)return null;
      if(entry)commonEntry=entry;
      if(exit){priorExit=exit;priorH=h;}else missingExit=true;
      if(v.status!=='scored')nonScored=true;
      if(canonical&&item.status==='study'){
        // All receipts in this report use the same observation-day calendar,
        // whether or not the price or membership evidence exists for a ticker.
        const window=JSON.stringify([entry,exit]);
        if(canonicalWindows.has(h)&&canonicalWindows.get(h)!==window)return null;
        canonicalWindows.set(h,window);
        if(h!==1&&canonicalWindows.get(1)&&JSON.parse(canonicalWindows.get(1))[0]!==entry)return null;
        // Categories can differ for two legitimate filings, but the price
        // outcome is measured on the same symbol and horizon from one input.
        const proof=v.exitCloseAt==null?null:krxPaperTime(v.exitCloseAt);
        if(proof!==null&&(!Number.isFinite(proof)||!exit||krxPaperDay(proof)!==exit)||v.reason!=null&&typeof v.reason!=='string')return null;
        const outcomeKey=item.symbol+':'+h,signature=JSON.stringify([v.status,entry,exit,v.status==='scored'?v.grossBps:null,v.reason??null,proof]);
        if(symbolOutcomes.has(outcomeKey)&&symbolOutcomes.get(outcomeKey)!==signature)return null;
        symbolOutcomes.set(outcomeKey,signature);
      }
      for(const totals of [actual[h],group[h]]){totals.events++;totals[v.status]++;}
      if(h===1&&events.length<25)events.push({symbol:item.symbol,category:item.category.slice(0,45),title:item.title.slice(0,120),
        entryDay:entry,grossBps:v.status==='scored'?v.grossBps:null});
    }
  }
  const agrees=(claimed,observed)=>claimed&&['events',...statuses].every(k=>claimed[k]===observed[k]);
  if(horizons.some(h=>!agrees(report.coverage[h],actual[h])))return null;
  if(report.byCategory!=null){
    if(typeof report.byCategory!=='object'||Array.isArray(report.byCategory)||Object.keys(report.byCategory).length!==groups.size)return null;
    for(const [name,counts] of groups)if(!Object.hasOwn(report.byCategory,name)||horizons.some(h=>!agrees(report.byCategory[name]?.[h],counts[h])))return null;
  }
  const categories=[...groups].sort(([a],[b])=>a.localeCompare(b)).slice(0,20).map(([name,c])=>({name:name.slice(0,60),events:c[1].events,scored:c[1].scored}));
  return {observationDay:report.observationDay,evaluatedAt:Number.isFinite(declared)?new Date(declared).toISOString():null,counts:report.counts,coverage,categories,events,identityBound:canonical,rosterBasis:report.rosterBasis??'price-only-unverified',synthetic:report.inputKind==='synthetic'};
}

export function mountDisclosureStudyReport(input,status,host){
  if(!input||!status||!host)return;
  const d=host.ownerDocument;
  let version=0;
  input.addEventListener('change',async()=>{
    const serial=++version,file=input.files?.[0];host.replaceChildren();
    status.textContent='가져온 공시 검증 결과가 없습니다.';
    if(!file)return;
    try{
      if(file.size>4*1024*1024)throw Error('size');
      const view=disclosureStudySummary(JSON.parse(await readJsonText(file)));
      if(serial!==version)return;
      if(!view)throw Error('shape');
      status.textContent=(view.synthetic?'가상 가격 자료 · 실적 아님':'로컬 보고서 · 원본 독립 미검증')+' · 관측일 '+view.observationDay+(view.evaluatedAt?' · 평가 기준 '+new Date(Date.parse(view.evaluatedAt)+9*3600000).toISOString().slice(0,16).replace('T',' ')+' KST':' · 평가 기준 시각 미기재');
      host.append(el(d,'p',(view.identityBound?'접수번호가 구분된 사건 ':'접수번호 확인 불가 · 참고 사건 ')+view.counts.events+'건 · 중복 '+view.counts.exactDuplicates+'건 · 검증 제외 입력 '+view.counts.quarantined+'건.'));
      host.append(el(d,'p',view.rosterBasis==='session-roster'?'일별 종목 명단이 있는 날짜만 평가하는 자료입니다. 원본은 독립 검증하지 않았습니다.':'시세 전용 또는 이전 형식 · 일별 종목 명단은 확인하지 못했습니다.'));
      if(!view.identityBound)host.append(el(d,'p','이전 형식은 접수번호·발행 주체의 중복을 확인할 수 없어 독립 사건 근거로 사용할 수 없습니다.'));
      const outcomes=el(d,'ul');
      for(const x of view.coverage)outcomes.append(el(d,'li',x.h+'거래일: 평가 '+x.scored+'건 · 대기 '+x.pending+'건 · 자료 부족 '+x.unavailable+'건 · 제외 '+x.excluded+'건'));
      host.append(outcomes,el(d,'p','가격 변동은 거래비용 전이며, 사건의 인과 효과나 매수 신호가 아닙니다.'));
      if(view.categories.length){
        const types=el(d,'ul');
        for(const x of view.categories)types.append(el(d,'li',x.name+' · '+x.scored+' / '+x.events+'건'));
        host.append(el(d,'p','공시 유형별 1거래일 검증 범위'),types);
      }
      const examples=el(d,'ul');
      for(const x of view.events)examples.append(el(d,'li',x.symbol+' · '+x.category+' · '+x.title+' · '+(x.entryDay??'평가일 미확인')+' · '+bp(x.grossBps)));
      if(view.events.length)host.append(el(d,'p','사건 일부 · 1거래일 참고 변동'),examples);
    }catch{if(serial===version)status.textContent='지원하는 공시 분석 JSON(최대 4 MB)을 확인하세요.';}
  });
}

// Display only known fields of a local report. Structural checks cannot attest its provenance.
const calendarDay=x=>day(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const fraction=x=>finite(x)&&x>=0&&x<=1;
const approx=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
export function portfolioBenchmarkSummary(data,{now=Date.now()}={}){
  if(data?.kind!=='krx-quant-benchmark-v1'||!['synthetic','historical-unverified'].includes(data.inputKind)||
    typeof data.source!=='string'||!data.source.trim()||data.source.length>160||
    !calendarDay(data.trainingEnd)||!calendarDay(data.holdoutStart)||data.trainingEnd>=data.holdoutStart||
    !Number.isInteger(data.chosenCount)||data.chosenCount<3||data.chosenCount>10||
    !integer(data.feasibleBaskets)||data.feasibleBaskets<1||!fraction(data.cashFraction)||!fraction(data.sectorCap)||!approx(data.cashFraction,.20)||!approx(data.sectorCap,.30))return null;
  const historical=data.inputKind==='historical-unverified',hasEnd=data.holdoutEnd!=null;
  if(hasEnd&&(!calendarDay(data.holdoutEnd)||data.holdoutEnd<data.holdoutStart))return null;
  if(!hasEnd&&data.holdoutCloseAt!=null)return null;
  let capacity=Infinity,exactSpan=false,end=data.holdoutEnd??null;
  if(historical){
    if(!Number.isFinite(now))return null;
    const today=krxPaperDay(now),known=d=>d>=krxKnown.from&&d<=krxKnown.to;
    const possible=d=>![0,6].includes(new Date(d+'T00:00:00Z').getUTCDay())&&(!known(d)||isKrxSession(d));
    const completed=(d,proof=null)=>possible(d)&&d<=today&&
      (d<today||(known(d)?krxEvidenceSession(d)?.close<=now:proof!==null))&&
      (proof===null||Number.isFinite(proof)&&krxPaperDay(proof)===d&&proof<=now);
    if(!completed(data.trainingEnd)||!possible(data.holdoutStart)||data.holdoutStart>today)return null;
    const proof=data.holdoutCloseAt==null?null:krxPaperTime(data.holdoutCloseAt);
    if(end&&!completed(end,proof))return null;
    const through=end??today,from=Date.parse(data.holdoutStart+'T00:00:00Z'),to=Date.parse(through+'T00:00:00Z');
    if(hasEnd&&(to-from)/86400000>6000)return null;
    capacity=0;
    exactSpan=hasEnd&&known(data.holdoutStart)&&known(through);
    // Outside the bounded calendar weekdays are only an upper bound, not
    // proven open days. A legacy report may end anywhere before today.
    for(let t=from;t<=to&&capacity<=1500;t+=86400000){
      const d=new Date(t).toISOString().slice(0,10);
      if(possible(d)&&(d<today||completed(d,d===end?proof:null)))capacity++;
    }
    for(const row of [data.greedy,data.exact])if(row?.holdout===null&&
      (!calendarDay(row.missingDate)||row.missingDate>through||!completed(row.missingDate,row.missingDate===end?proof:null)))return null;
  }
  const entries=[];
  for(const [key,name] of [['greedy','single-name-rank'],['exact','exact-covariance-search']]){
    const row=data[key];
    if(row?.name!==name||!Array.isArray(row.basket)||row.basket.length!==data.chosenCount||
      !row.basket.every(krxSymbol)||new Set(row.basket).size!==data.chosenCount||
      !finite(row.trainingScore))return null;
    const h=row.holdout;
    if(h===null){
      if(!calendarDay(row.missingDate)||row.missingDate<data.holdoutStart||hasEnd&&row.missingDate>data.holdoutEnd)return null;
      entries.push({key,basket:row.basket,missingDate:row.missingDate,holdout:null});continue;
    }
    if(!h||!integer(h.days)||h.days<1||h.days>1500||h.days>capacity||exactSpan&&h.days!==capacity||!finite(h.endValueMultiple)||h.endValueMultiple<0||!fraction(h.maxDrawdown))return null;
    // The producer holds fixed nonnegative cash and strictly positive
    // stock prices; its high-water mark starts at 1. Thus the terminal
    // value cannot fall below cash, and the final loss bounds drawdown.
    const minimumDrawdown=Math.max(0,1-h.endValueMultiple);
    if(h.endValueMultiple<data.cashFraction&&!approx(h.endValueMultiple,data.cashFraction)||
       h.maxDrawdown<minimumDrawdown&&!approx(h.maxDrawdown,minimumDrawdown)||
       h.days===1&&!approx(h.maxDrawdown,minimumDrawdown))return null;
    entries.push({key,basket:row.basket,holdout:{days:h.days,endValueMultiple:h.endValueMultiple,maxDrawdown:h.maxDrawdown}});
  }
  const comparable=entries.every(e=>e.holdout!==null);
  const [greedy,exact]=entries;
  // Both strategies choose from the producer's single roster of at most 18.
  // A report need not include that roster, but cannot claim impossible counts.
  const sameBasket=greedy.basket.every(code=>exact.basket.includes(code));
  let maxFeasible=1;
  for(let i=1;i<=data.chosenCount;i++)maxFeasible=maxFeasible*(19-i)/i;
  if(new Set([...greedy.basket,...exact.basket]).size>18||
    data.feasibleBaskets>Math.round(maxFeasible)||(!sameBasket&&data.feasibleBaskets<2))return null;
  if(data.exact.trainingScore<data.greedy.trainingScore&&!approx(data.exact.trainingScore,data.greedy.trainingScore))return null;
  if(sameBasket&&
    (!approx(data.exact.trainingScore,data.greedy.trainingScore)||
      Boolean(greedy.holdout)!==Boolean(exact.holdout)||
      (comparable?(!approx(greedy.holdout.endValueMultiple,exact.holdout.endValueMultiple)||
        !approx(greedy.holdout.maxDrawdown,exact.holdout.maxDrawdown)):greedy.missingDate!==exact.missingDate)))return null;
  if(comparable!==data.comparable||comparable&&entries[0].holdout.days!==entries[1].holdout.days)return null;
  return {synthetic:data.inputKind==='synthetic',source:data.source,trainingEnd:data.trainingEnd,holdoutStart:data.holdoutStart,holdoutEnd:end,chosenCount:data.chosenCount,feasible:data.feasibleBaskets,cash:data.cashFraction,sector:data.sectorCap,comparable,entries};
}
export function mountPortfolioBenchmark(input,status,host){
  if(!input||!host||!status)return;
  const d=host.ownerDocument;let version=0;
  input.addEventListener('change',async()=>{
    const serial=++version,file=input.files?.[0];host.replaceChildren();input.value='';
    status.textContent='아직 불러온 결과가 없습니다.';
    if(!file)return;
    try{
      if(file.size>128*1024)throw Error('size');
      const r=portfolioBenchmarkSummary(JSON.parse(await readJsonText(file)));
      if(serial!==version)return;
      if(!r)throw Error('shape');
      status.textContent=(r.synthetic?'가상 자료 · 실적 아님':'로컬 과거 결과 · 원본 독립 미검증')+' · '+(r.comparable?'공통 기간 비교 가능':'비교 보류 · 확인되지 않은 시세');
      host.append(el(d,'p','출처(파일 기재): '+r.source),
        el(d,'p','학습 종료 '+r.trainingEnd+' · 평가 시작 '+r.holdoutStart+(r.holdoutEnd?'~'+r.holdoutEnd:'')+' · '+r.chosenCount+'종목 · 조건을 충족한 '+r.feasible.toLocaleString('ko-KR')+'개 조합 · 시작 현금 '+(r.cash*100).toFixed(0)+'% · 최초 업종 상한 '+(r.sector*100).toFixed(0)+'%.'));
      const cards=el(d,'div');cards.className='benchmark-pair';
      for(const entry of r.entries){
        const card=el(d,'article');
        card.append(el(d,'h4',entry.key==='greedy'?'고정 랭킹':'전체 조합 탐색'));
        const h=entry.holdout;
        card.append(el(d,'p',h?'평가 '+h.days+'거래일 · 시작값 대비 '+h.endValueMultiple.toFixed(3)+'배 · 종가 기준 최대 낙폭 '+(h.maxDrawdown*100).toFixed(2)+'%':'평가 보류 · 자료 누락일 '+entry.missingDate));
        const basket=el(d,'p',entry.basket.join(' · '));basket.className='basket-list';card.append(basket);
        cards.append(card);
      }
      host.append(cards,el(d,'p','조정 종가로 표시한 값입니다. 수수료·세금·슬리피지·배당과 실제 체결을 반영한 수익률이 아닙니다.'));
    }catch{
      if(serial===version){host.replaceChildren();status.textContent='불러오지 못했습니다. 128 KiB 이하의 지원하는 바스켓 비교 결과 JSON인지 확인하세요.';}
    }
  });
}
