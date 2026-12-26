import {krxSymbol} from './krx-result.js';
import {isKrxSession,krxKnown,assertKnownSpecialOpen} from './krx-sessions.js';
import {cleanIndustryLabel} from './krx-industry.js';
import {krxPaperPrice as price,krxPaperRate as rate,krxPaperObject as object,
  krxPaperCanMark,usableKrxOpen,krxReplaySession,rebalanceKrxPaper,reconcileKrxPaper} from './krx-paper-execution.js';
import {robustnessGate,researchTearSheets} from './krx-quant-stats.js';
import {krxTickerWindowCoverage} from './krx-ticker-window-coverage.js';
import {krxFactorCheck,researchSignalCloses} from './krx-factor-check.js';
import {restoreKrxResearch,compactValidatedKrxResearch,krxResearchMaxRows,krxResearchMaxDates} from './krx-research-format.js';

const SOURCES=Object.freeze({
  costs:'https://www.reddit.com/r/algotrading/comments/1x2owmo/i_backtested_100_retail_trading_strategies_700/',
  filter:'https://www.reddit.com/r/algotrading/comments/1v42762/regime_filters_matter_more_than_your_entry_rule/',
  counterpoint:'https://www.reddit.com/r/algotrading/comments/1skdizm/most_regime_filters_dont_improve_trading/',
  paper:'https://www.nber.org/papers/w22208',
  korea:'https://www.e-kjfs.org/upload/pdf/KJFS-2020-08-49-4-589.pdf',
});
export const krxResearchSources=SOURCES;
const MAX_COST=500, LOOKBACK=63, MIN_HOLDOUT=40;
const dayStamp=s=>{
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
  const t=Date.parse(s+'T00:00:00Z');
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?t:NaN;
};
const weekId=s=>{
  const t=dayStamp(s),dow=new Date(t).getUTCDay();
  return t-(dow+6)%7*86400000;
};
const mean=a=>a.reduce((sum,x)=>sum+x,0)/a.length;
const ordered=(a,b)=>a<b?-1:a>b?1:0;
const validCost=n=>rate(n)&&n<=MAX_COST;
const modes=['fixed','momentum','matched','filtered'];

function validate(input,asOf) {
  const {initialKrw,feeBps,slippageBps,participationBps,sessions,calendar,holdoutStart,source,inputKind}=input??{};
  if(!Number.isSafeInteger(initialKrw)||initialKrw<10000||initialKrw>1e12||
    !validCost(feeBps)||!validCost(slippageBps)||feeBps+slippageBps===0||
    !rate(participationBps)||participationBps<1) throw Error('원화 원금, 0이 아닌 거래비용과 시가 체결량 참여율을 확인하세요.');
  if(!['synthetic','historical-unverified'].includes(inputKind)||typeof source!=='string'||!source.trim()||source.length>160)
    throw Error('자료 출처와 synthetic 또는 historical-unverified 구분을 입력하세요.');
  if(!Array.isArray(sessions)||sessions.length>krxResearchMaxDates||sessions.length<LOOKBACK+MIN_HOLDOUT||
    !object(calendar)) throw Error('공식 거래일 표와 63회 사전 기록, 최소 40회 평가 기록이 필요합니다.');
  const first=sessions[0]?.date,last=sessions.at(-1)?.date;
  if(!Number.isFinite(dayStamp(first))||!Number.isFinite(dayStamp(last))) throw Error('거래일 형식은 YYYY-MM-DD입니다.');
  const calendarDates=Object.keys(calendar);
  if(calendarDates.length>4000||calendarDates.some(date=>!Number.isFinite(dayStamp(date)))) throw Error('거래일 표의 날짜를 확인하세요.');
  if(inputKind==='historical-unverified')for(const date of calendarDates)assertKnownSpecialOpen(date,calendar[date]);
  const openDates=calendarDates.filter(d=>d>=first&&d<=last&&calendar[d]!==null).sort();
  if(openDates.length!==sessions.length||openDates.some((d,i)=>sessions[i]?.date!==d))
    throw Error('기록이 공식 거래일 표와 시간순으로 한 줄씩 일치해야 합니다.');
  const cutoff=openDates.indexOf(holdoutStart);
  if(cutoff<LOOKBACK||sessions.length-cutoff<MIN_HOLDOUT)
    throw Error('평가 시작일 전 63거래일, 이후 최소 40거래일을 지정하세요.');
  // Historical input cannot contain a session whose KST close is still ahead.
  // A local clock is a sanity check, not proof of exchange data provenance.
  const finalSession=krxReplaySession(dayStamp(last),calendar);
  if(inputKind==='historical-unverified'&&finalSession&&
    (!Number.isFinite(asOf)||finalSession.close>asOf))
    throw Error('과거 자료는 한국시간 기준 장 마감이 지난 거래일까지 입력하세요.');
  if(inputKind==='historical-unverified'){
    // A calendar and data set can agree while both omit a real open day.
    // Require an explicit weekday verdict outside the known exchange table;
    // within that table do not compress any known open session into a gap.
    const from=dayStamp(first),through=dayStamp(last),oneDay=86400000;
    if(through-from>6000*oneDay)throw Error('거래일 표의 날짜 범위가 너무 넓습니다.');
    for(let at=from;at<=through;at+=oneDay){
      const date=new Date(at).toISOString().slice(0,10),weekend=[0,6].includes(new Date(at).getUTCDay()),present=Object.hasOwn(calendar,date);
      const known=date>=krxKnown.from&&date<=krxKnown.to,open=present&&calendar[date]!==null;
      if(weekend&&open||known&&open&&!isKrxSession(date))throw Error(date+' 휴장일을 거래일로 입력할 수 없습니다.');
      if(known&&isKrxSession(date)&&!open||!known&&!weekend&&!present)
        throw Error(date+' 거래일 표가 누락되었습니다. 확인된 거래일 자료 또는 명시적인 휴장일을 포함하세요.');
    }
  }
  let quoteRows=0,rosterRows=0;
  for(const row of sessions){
    if(!krxReplaySession(dayStamp(row.date),calendar)||!object(row.quotes)||!object(row.universe))
      throw Error('거래 시간, 시세와 당시 확인된 종목 목록이 필요합니다.');
    for(const [s,u] of Object.entries(row.universe)){
      if(!krxSymbol(s)||!object(u)||!['eligible','excluded'].includes(u.state)||
        !cleanIndustryLabel(u.sector)||!validCost(u.sellTaxBps))
        throw Error('종목코드, 업종, 당시 적격 여부와 날짜별 매도비용을 확인하세요.');
      if(++rosterRows>krxResearchMaxRows) throw Error('종목 목록 행이 너무 많습니다.');
    }
    for(const [s,q] of Object.entries(row.quotes)){
      if(object(q)&&Object.hasOwn(q,'cashDividendPerShareKrw'))
        throw Error('현금배당 금액 입력은 지원하지 않습니다. 배당·예수금 이자를 포함한 총수익률을 평가할 수 없습니다.');
      if(!krxSymbol(s)||!object(q)||q.open!=null&&!price(q.open)||q.close!=null&&!price(q.close)||
        q.signalClose!=null&&!price(q.signalClose)||q.openVolume!=null&&(!Number.isSafeInteger(q.openVolume)||q.openVolume<0)||
        typeof q.halted!=='boolean'||typeof q.corporateAction!=='boolean')
        throw Error('시가·종가·신호용 가격, 실제 시가 체결량, 거래정지·기업행사 표기를 확인하세요.');
      if(++quoteRows>krxResearchMaxRows) throw Error('자료 행이 너무 많습니다.');
    }
  }
  return {initialKrw,feeBps,slippageBps,participationBps,sessions,calendar,cutoff,source,inputKind};
}

export function readKrxResearchInput(input,{asOf=Date.now()}={}) {
  return validate(restoreKrxResearch(input),asOf);
}

function candidates(sessions,i) {
  const row=sessions[i], eligible=Object.entries(row.universe).filter(([,u])=>u.state==='eligible');
  const ranked=[];
  for(const [symbol,info] of eligible){
    const closes=researchSignalCloses(sessions,i,symbol);
    if(!closes)continue;
    const last=closes.at(-1);
    const momentum=last/closes[0]-1;
    const up=last>mean(closes.slice(-20));
    const moves=closes.slice(-21).slice(1).map((c,j)=>c/closes.at(-21+j)-1);
    const avg=mean(moves), vol=Math.sqrt(mean(moves.map(r=>(r-avg)**2))*252);
    ranked.push({symbol,sector:cleanIndustryLabel(info.sector).toLowerCase(),momentum,up,vol});
  }
  // Every basket shares the signal-period rank and deterministic tie-break.
  ranked.sort((a,b)=>b.momentum-a.momentum||ordered(a.symbol,b.symbol));
  const breadth=ranked.length?ranked.filter(x=>x.up).length/ranked.length:null;
  const completeness=eligible.length?ranked.length/eligible.length:0;
  return {ranked,breadth,completeness,eligible:eligible.length};
}

// Average ranks keep tied score groups neutral; ticker ordering must not break ties.
function centeredRanks(values) {
  const order=values.map((value,i)=>({value,i})).sort((a,b)=>a.value-b.value);
  const ranks=new Array(values.length);
  for(let i=0;i<order.length;){
    let end=i+1;
    while(end<order.length&&order[end].value===order[i].value) end++;
    const centered=(i+end-order.length)/2;
    for(let j=i;j<end;j++) ranks[order[j].i]=centered;
    i=end;
  }
  return ranks;
}

// Observational only: no part of this statistic feeds the selection or execution path.
// Membership and momentum are frozen before the outcome session. Never silently drop
// unavailable outcomes: doing so would condition the result on surviving names.
function weeklyRankObservation(data,signalDate,row) {
  const signals=[],moves=[];
  for(const {symbol,momentum} of data.ranked){
    const q=row.quotes[symbol];
    if(!Object.hasOwn(row.universe,symbol)||!usableKrxOpen(q)||!price(q.close)) continue;
    signals.push(momentum);moves.push(q.close/q.open-1);
  }
  const scorable=data.ranked.length, observed=moves.length;
  const reasons=[];
  if(scorable<3) reasons.push('small-cohort');
  if(data.completeness<0.9) reasons.push('signal-coverage');
  if(observed!==scorable) reasons.push('outcome-coverage');
  let ic=null;
  if(!reasons.length){
    const x=centeredRanks(signals),y=centeredRanks(moves);
    let xx=0,yy=0,xy=0;
    for(let i=0;i<x.length;i++){xx+=x[i]*x[i];yy+=y[i]*y[i];xy+=x[i]*y[i];}
    if(!xx||!yy) reasons.push('constant-ranks');
    else ic=Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy)));
  }
  return {signalDate,outcomeDate:row.date,eligible:data.eligible,scorable,observed,ic,reasons};
}

// Give each weekly snapshot equal weight. Missing weeks remain
// visible rather than counting as zero IC or disappearing from the denominator.
export function summarizeWeeklyRankIC(rows){
  const values=rows.map(row=>row.ic).filter(x=>Number.isFinite(x)).sort((a,b)=>a-b);
  const n=values.length,positive=values.filter(x=>x>1e-12).length,negative=values.filter(x=>x< -1e-12).length;
  const mid=Math.floor(n/2);
  return {scheduled:rows.length,observed:n,omitted:rows.length-n,positive,negative,
    neutral:n-positive-negative,median:n?(n%2?values[mid]:(values[mid-1]+values[mid])/2):null};
}

function basket(candidates,filtered,targetBps,limit=10){
  const weights=new Map(), counts=new Map();
  if(limit===0) return weights;
  for(const x of candidates){
    if(filtered&&(!x.up||x.vol>0.45||x.momentum<=0)) continue;
    const used=counts.get(x.sector)||0;
    if(used>=3) continue;
    counts.set(x.sector,used+1);
    weights.set(x.symbol,targetBps);
    if(weights.size===limit) break;
  }
  return weights;
}

const createBook=initial=>({cash:initial,positions:new Map(),marks:new Map(),cost:0,notional:0,fills:[],
  current:initial,peak:initial,drawdown:0,blocked:0,partial:0,unmarked:0,paused:false,markedAt:null,
  stockWeightSum:0,zeroStockCloses:0});

function action(book,weights,session,row,config,signalDate,stress) {
  if(book.paused) return;
  const relevant=[...new Set([...book.positions.keys(),...weights.keys()])];
  // An unresolved action on a held name can break valuation. An action on
  // an unowned buy candidate prevents that round's fills, not all future marks.
  if([...book.positions.keys()].some(s=>row.quotes[s]?.corporateAction)) {book.paused=true;return;}
  if(relevant.some(s=>row.quotes[s]?.corporateAction)) {book.blocked++;return;}
  // The sell-rate is observed for the execution day, even for a name removed from the roster.
  if(relevant.some(s=>!row.universe[s]||weights.has(s)&&row.universe[s].state!=='eligible')) {book.blocked++;return;}
  const multiplier=stress?2:1;
  const result=rebalanceKrxPaper(book,weights,{open:session.open,quotes:row.quotes},{
    ...config,feeBps:config.feeBps*multiplier,slippageBps:config.slippageBps*multiplier,
    sellTaxBps:Object.fromEntries(relevant.map(s=>[s,row.universe[s].sellTaxBps*multiplier])),
    // The target basket is already frozen at the previous close. Apply the
    // opening roster only as an entry constraint, including to surviving holdings.
    sectors:new Map(relevant.map(s=>[s,cleanIndustryLabel(row.universe[s].sector).toLowerCase()])),
  },{reason:'decision',decisionAt:krxReplaySession(dayStamp(signalDate),config.calendar).close});
  if(result==='missing'||result==='unfilled') book.blocked++;
  if(result==='partial') book.partial++;
}

function metrics(book,initialKrw,simDate,commonFrames) {
  return {markedAt:book.markedAt,returnPct:commonFrames===0?null:100*(book.current/initialKrw-1),
    maxDrawdownPct:commonFrames<2?null:book.drawdown*100,fills:book.fills.length,costKrw:book.cost,
    turnoverPct:100*book.notional/initialKrw,
    meanStockWeightPct:commonFrames===0?null:100*book.stockWeightSum/commonFrames,
    zeroStockCloses:book.zeroStockCloses,blockedRounds:book.blocked,partialRounds:book.partial,
    unmarked:book.unmarked,paused:book.paused,latestCommon:book.markedAt===simDate,
    reconciled:reconcileKrxPaper(book,initialKrw)};
}

// Pre-specified pair: same planned entry count and weight, same clock and
// cost assumptions. This is a diagnostic gap, never factor-adjusted alpha.
export function compareKrxResearchPair(variants,{sessions,commonFrames,evaluated,skipped}) {
  const commonIssues=[];
  if(!sessions||commonFrames!==sessions)commonIssues.push('incomplete-common-closes');
  if(!evaluated||skipped)commonIssues.push('incomplete-selection');
  const comparableRows=[1,2].map(multiplier=>{
    const left=variants['filtered-'+multiplier],right=variants['matched-'+multiplier];
    const reasons=[...commonIssues];
    if(!left||!right||[left,right].some(v=>v.paused||v.blockedRounds||v.partialRounds||!v.latestCommon||!v.reconciled))
      reasons.push('execution-unverified');
    if(!left?.fills||!right?.fills)reasons.push('no-observed-fills');
    const finite=[left?.returnPct,right?.returnPct,left?.meanStockWeightPct,right?.meanStockWeightPct,left?.costKrw,right?.costKrw].every(Number.isFinite);
    if(!finite&&!reasons.length)reasons.push('comparison-value-missing');
    const values=!reasons.length&&finite?{
      netGapPp:left.returnPct-right.returnPct,
      stockExposureGapPp:left.meanStockWeightPct-right.meanStockWeightPct,
      costGapKrw:left.costKrw-right.costKrw,
    }:null;
    return {multiplier,reasons,values};
  });
  let costAgreement='insufficient';
  if(comparableRows.every(row=>row.values)){
    const sign=value=>Math.abs(value)<0.005?0:Math.sign(value);
    const [base,stress]=comparableRows.map(row=>sign(row.values.netGapPp));
    costAgreement=base===0&&stress===0?'both-near-zero':!base||!stress?'one-near-zero':base===stress?'same-direction':'direction-changes';
  }
  return {benchmark:'matched',variant:'filtered',costAgreement,rows:comparableRows};
}

export function packKrxResearch(input,{asOf=Date.now()}={}) {
  const restored=restoreKrxResearch(input);
  validate(restored,asOf);
  return compactValidatedKrxResearch(restored);
}

function annualSharpe(initial,marks,key){
  let previous=initial;
  const returns=[];
  for(const day of marks){
    const current=day.equities?.[key];
    if(!Number.isFinite(current)||previous<=0)return null;
    returns.push(current/previous-1);
    previous=current;
  }
  const average=mean(returns);
  const variance=returns.reduce((sum,value)=>sum+(value-average)**2,0)/(returns.length-1);
  return variance>(1e-12*average)**2?average/Math.sqrt(variance)*Math.sqrt(252):null;
}

export function compareKrxResearch(input,{asOf=Date.now(),targetBps=800}={}) {
  if(![400,800].includes(targetBps))throw Error('종목당 목표 비중은 4% 또는 8%를 선택하세요.');
  const config=validate(restoreKrxResearch(input),asOf),{sessions,cutoff,calendar,initialKrw}=config;
  const books=Object.fromEntries([1,2].flatMap(n=>modes.map(m=>[m+'-'+n,createBook(initialKrw)])));
  let lastWeek=null, commonFrames=0, skipped=0, weakBreadth=0, weakCoverage=0, totalRounds=0;
  let simDate=null, period=null, previousShared=null;
  const months=[],weeklyRankIC=[],dailyMarks=[];
  const bookEntries=Object.entries(books);
  for(let i=cutoff;i<sessions.length;i++){
    const row=sessions[i], signal=sessions[i-1], week=weekId(row.date);
    const session=krxReplaySession(dayStamp(row.date),calendar);
    simDate=row.date;
    const month=row.date.slice(0,7);
    if(period?.month!==month){
      period={month,firstDate:row.date,lastDate:row.date,sessions:0,commonFrames:0,
        anchor:previousShared,previousSession:i===cutoff?null:sessions[i-1].date,ending:null};
      months.push(period);
    }
    period.sessions++;period.lastDate=row.date;
    if(week!==lastWeek){
      lastWeek=week;
      const data=candidates(sessions,i-1);
      weeklyRankIC.push(weeklyRankObservation(data,signal.date,row));
      if(data.completeness<0.9||data.ranked.length<10){weakCoverage++;skipped++;}
      else {
        totalRounds++;
        const momentum=basket(data.ranked,false,targetBps);
        if(data.breadth<0.55) weakBreadth++;
        const filtered=data.breadth>=0.55?basket(data.ranked,true,targetBps):new Map();
        // Match the ex-ante count and 8% target weights, not future fills/exposure.
        const matched=basket(data.ranked,false,targetBps,filtered.size);
        for(const n of [1,2]){
          const base=books['fixed-'+n];
          if(totalRounds===1) action(base,momentum,session,row,config,signal.date,n===2);
          action(books['momentum-'+n],momentum,session,row,config,signal.date,n===2);
          action(books['matched-'+n],matched,session,row,config,signal.date,n===2);
          action(books['filtered-'+n],filtered,session,row,config,signal.date,n===2);
        }
      }
    }
    const all=Object.values(books);
    const valid=all.map(book=>{
      if([...book.positions.keys()].some(s=>row.quotes[s]?.corporateAction)) book.paused=true;
      // A close is only attributable to a held security if its ticker was
      // confirmed in that date's roster. Known excluded securities may still
      // be marked (eligibility governs entry); orphan quote rows may not.
      if(book.paused||[...book.positions.keys()].some(s=>!Object.hasOwn(row.universe,s))||!krxPaperCanMark(book,row.quotes)) {book.unmarked++;return false;}
      return true;
    });
    if(!valid.every(Boolean)){
      dailyMarks.push({date:row.date,equities:null});
      continue;
    }
    commonFrames++;
    const equities={};
    for(const [id,book] of bookEntries){
      let equity=book.cash;
      for(const [s,n] of book.positions) equity+=n*row.quotes[s].close;
      if(!Number.isSafeInteger(equity)) throw Error('원화 평가액 범위를 확인하세요.');
      book.current=equity; book.peak=Math.max(book.peak,equity);
      book.drawdown=Math.max(book.drawdown,1-equity/book.peak); book.markedAt=row.date;
      book.stockWeightSum+=equity===0?0:(equity-book.cash)/equity;
      if(book.positions.size===0) book.zeroStockCloses++;
      equities[id]=equity;
    }
    dailyMarks.push({date:row.date,equities});
    period.commonFrames++;
    previousShared={date:row.date,equities};
    period.ending=previousShared;
  }
  const holdoutSessions=sessions.length-cutoff;
  const onlySynthetic=config.inputKind==='synthetic';
  const status=onlySynthetic?'synthetic-only':commonFrames<holdoutSessions||weakCoverage||!totalRounds||
    Object.values(books).some(b=>b.paused||b.blocked||b.partial)||books['fixed-1'].fills.length===0||books['fixed-2'].fills.length===0?'incomplete':'historical-unverified';
  const holdout={start:sessions[cutoff].date,end:simDate,sessions:holdoutSessions,commonFrames};
  const rounds={evaluated:totalRounds,skipped,weakBreadth,weakCoverage};
  const variants=Object.fromEntries(bookEntries.map(([id,book])=>[id,{...metrics(book,initialKrw,simDate,commonFrames),
    annualSharpe:annualSharpe(initialKrw,dailyMarks,id)}]));
  return {kind:'paper-research',status,source:config.source,returnBasis:'net-price-excluding-dividends-and-cash-interest',
    holdout,rounds,variants,weeklyRankIC,weeklyRankSummary:summarizeWeeklyRankIC(weeklyRankIC),initialKrw,targetBps,dailyMarks,
    paired:compareKrxResearchPair(variants,{...holdout,...rounds}),
    tearSheets:researchTearSheets(dailyMarks,initialKrw,Object.keys(variants)),
    robustness:robustnessGate(dailyMarks,initialKrw,{execution:{variants,evaluated:totalRounds,skipped}}),
    factorCheck:krxFactorCheck(config),tickerWindowCoverage:krxTickerWindowCoverage(config),
    monthly:months.map(({anchor,ending,previousSession,...period})=>{
      const complete=period.commonFrames===period.sessions&&ending?.date===period.lastDate&&
        (previousSession===null||anchor?.date===previousSession);
      return {...period,complete,returnPct:Object.fromEntries(bookEntries.map(([id])=>{
        const start=anchor?.equities[id]??initialKrw;
        return [id,complete&&start>0?100*(ending.equities[id]/start-1):null];
      }))};
    }),
    limitations:['실주문 없음. 성과 우위나 원금 보전을 판정하지 않습니다.',
      '선행 63거래일은 신호에만 쓰고 평가 수익률에는 넣지 않습니다.',
      '시가 체결량이 없거나 기업행사를 확인할 수 없으면 체결하지 않습니다.',
      '수량은 입력 시가를 본 뒤 산출하는 모의 가정입니다. 같은 시가 단일가에 미리 그 수량을 냈거나 결제됐다는 증거가 아닙니다.',
      '수익률은 거래비용을 차감한 가격 수익률입니다. 배당과 예수금 이자는 포함하지 않습니다.',
      '모든 전략의 보유 종목이 해당 날짜 목록에 확인되고 가격도 검증된 공통 종가만 평가합니다. 진입 제외 종목도 보유 중이면 확인된 가격으로 평가할 수 있지만 장중 저점은 포함하지 않습니다.',
      '편입 수 대조군은 선별 당시 목표 비중만 맞춥니다. 실제 체결량과 보유 비중은 달라질 수 있습니다.',
      '월별 수익률은 공통 종가가 모두 있고 직전 거래일 기준값이 있을 때만 표시합니다.',
      '원본 거래일·적격 종목·상장폐지·가격 조정·세율의 완전성은 이 도구가 인증하지 않습니다.']};
}
