import {krxSymbol} from '../public/krx-result.js';
import {cleanIndustryLabel} from '../public/krx-industry.js';
import {krxPaperTime as time,krxPaperDay as day,krxPaperPrice as price,
  krxPaperFillPriceBasis,krxPaperRate as rate,krxPaperObject as object,krxOrderWindow,krxReplaySession,krxCalendarBasis,krxCanTry,
  krxPaperCanMark,rebalanceKrxPaper,reconcileKrxPaper,assertKrxPaperCalendar} from '../public/krx-paper-execution.js';

const point=t=>Number.isFinite(t);
const chronological=(r,i,list)=>i===0||r.open>=list[i-1].close;

function readInput(input) {
  if (!object(input)) throw Error('비교 입력이 필요합니다.');
  const {initialKrw,feeBps,slippageBps,sellTaxBps,participationBps,snapshots,frames,source,calendar}=input;
  if (!Number.isSafeInteger(initialKrw)||initialKrw<10000||initialKrw>1e12||
      !rate(feeBps)||!rate(slippageBps)||!object(sellTaxBps)||!rate(participationBps)||participationBps<1
      ||typeof source!=='string'||!source.trim()||calendar!==undefined&&!object(calendar)) throw Error('원화 원금, 출처와 비용·시가 참여율을 명시하세요.');
  assertKrxPaperCalendar(calendar);
  if (!Array.isArray(snapshots)||!Array.isArray(frames)||snapshots.length<1||frames.length<1||
      snapshots.length>1500||frames.length>5000) throw Error('시점별 바스켓과 체결용 가격 기록이 필요합니다.');
  const knownSectors=new Map();
  const plans=snapshots.map(row=>{
    const at=time(row?.observedAt), capture=time(row?.universeAsOf);
    if (!point(at)||!point(capture)||capture>at||day(capture)!==day(at)||
        !Array.isArray(row?.holdings)||row.holdings.length>10) throw Error('당시 저장한 종목 목록과 관찰 시각이 필요합니다.');
    const weights=new Map(), sectors=new Map();
    for (const asset of row.holdings) {
      const symbol=asset?.symbol;
      const sector=cleanIndustryLabel(asset?.sector)?.toLowerCase();
      if (!krxSymbol(symbol)||!sector||weights.has(symbol)||asset.paperBps!==800||
          !rate(sellTaxBps[symbol])||(knownSectors.has(symbol)&&knownSectors.get(symbol)!==sector)) {
        throw Error('동일 종목/업종, 각 8%와 종목별 매도비용을 검증하세요.');
      }
      weights.set(symbol,asset.paperBps);
      knownSectors.set(symbol,sector);
      sectors.set(sector,(sectors.get(sector)||0)+1);
      if (sectors.get(sector)>3) throw Error('참고 바스켓에는 같은 업종이 3개까지만 들어갑니다.');
    }
    return {at,weights,window:krxOrderWindow(at,calendar)};
  });
  if (plans.some((row,i)=>i>0&&row.at<=plans[i-1].at)) throw Error('바스켓은 원본 관찰 시간순이 필요합니다.');
  const tape=frames.map(row=>{
    const open=time(row?.at),close=time(row?.closeAt),quotes=row?.quotes;
    if (!point(open)||!point(close)||open>=close||close-open>8*3600000||day(open)!==day(close)||!object(quotes)) {
      throw Error('체결 기록의 시각 또는 형식이 잘못됐습니다.');
    }
    for(const [symbol,q] of Object.entries(quotes)) {
      if (!knownSectors.has(symbol)||!object(q)||
          q.open!=null&&!price(q.open)||q.close!=null&&!price(q.close)||
          q.openVolume!=null&&(!Number.isSafeInteger(q.openVolume)||q.openVolume<0)||
          ['halted','corporateAction'].some(key=>typeof q[key]!=='boolean')) throw Error('체결 기록의 시세·개장 체결량·거래정지·기업행사 값을 확인하세요.');
    }
    return {open,close,quotes};
  });
  if (!tape.every(chronological)) throw Error('겹치지 않는 시간순 가격 기록이 필요합니다.');
  return {initialKrw,feeBps,slippageBps,sellTaxBps,participationBps,source,plans,tape,sectors:knownSectors};
}

export function validateKrxPaperReplayInput(input) {
  readInput(input);
  return true;
}

const newBook=cash=>({cash,positions:new Map(),marks:new Map(),cost:0,notional:0,fills:[],partials:0,
  waited:0,blockedAction:0,expired:0,replaced:0,staleFrames:0,peak:cash,drawdown:0,lastEquity:cash,lastAt:null,paused:null});

function pauseBasis(book,frame){
  if(book.paused)return;
  const held=[...book.positions.keys()];
  if(held.some(s=>frame.quotes[s]?.corporateAction===true))book.paused='개별 기업행사 발생. 조정 자료 없는 이후 성과는 집계하지 않음.';
  else if(held.some(s=>frame.quotes[s]?.corporateAction==null))book.paused='보유 종목 기업행사 근거 미확인. 확인되지 않은 이후 성과는 집계하지 않음.';
}
function mark(book,frame) {
  pauseBasis(book,frame);if(book.paused)return;
  if (!krxPaperCanMark(book,frame.quotes)) {
    book.staleFrames++;
    return;
  }
  let equity=book.cash;
  for(const [s,n] of book.positions){const close=frame.quotes[s].close;book.marks.set(s,close);equity+=n*close;}
  if(!Number.isSafeInteger(equity)) throw Error('모의 평가액이 정수 원화 계산 범위를 벗어났습니다.');
  book.peak=Math.max(book.peak,equity);
  book.drawdown=Math.max(book.drawdown,1-equity/book.peak);
  book.lastEquity=equity;
  book.lastAt=frame.close;
}

function summary(book,capital,activationAt) {
  // Unfilled books may have valid cash-only marks, but they are not evidence
  // of strategy performance. An older pre-activation cash mark is not enough.
  const performance=activationAt!==null&&Number.isFinite(book.lastAt)&&book.lastAt>activationAt;
  return {cashKrw:book.cash,positions:Object.fromEntries(book.positions),
    markedEquityKrw:book.lastEquity,returnPct:performance?(book.lastEquity/capital-1)*100:null,
    maxDrawdownPct:performance?book.drawdown*100:null,
    lastMarkedAt:book.lastAt===null?null:new Date(book.lastAt).toISOString(),costKrw:book.cost,
    notionalKrw:book.notional,fills:book.fills.length,fillRecords:book.fills,reconciled:reconcileKrxPaper(book,capital),partialRounds:book.partials,waitRounds:book.waited,
    blockedActionRounds:book.blockedAction,expiredRounds:book.expired,replacedRounds:book.replaced,unmarkedFrames:book.staleFrames,paused:book.paused};
}

export function replayKrxBasket(input) {
  const config=readInput(input);
  const {plans,tape,initialKrw,source}=config, dynamic=newBook(initialKrw), fixed=newBook(initialKrw);
  let planIndex=0,pending=null,initialised=false,latestAligned=null,activationAt=null,activationStatus='unverified';
  let commonFrames=0,missedCommonFrames=0,firstCommonAt=null,latestEligibleAt=null;
  let dynamicPeak=initialKrw,fixedPeak=initialKrw,dynamicDrawdown=0,fixedDrawdown=0;
  const expire=stamp=>{
    if(pending&&(!pending.window||stamp>=pending.window.expires)){dynamic.expired++;pending=null;}
  };
  for(const frame of tape){
    expire(frame.open);
    const session=krxReplaySession(frame.open,input.calendar);
    if(!session||frame.open<session.open||frame.close>session.close) {expire(frame.close);continue;}
    while(planIndex<plans.length&&plans[planIndex].at<frame.open){
      const next=plans[planIndex++];
      if(!next.window||frame.open>=next.window.expires){dynamic.expired++;continue;}
      if(pending) dynamic.replaced++;
      pending=next;
    }
    // An omitted quote cannot attest that held units still have the same
    // unadjusted basis. Pause before later decisions, not only at closing mark.
    pauseBasis(dynamic,frame);pauseBasis(fixed,frame);
    if(pending&&krxCanTry(frame,pending.window)&&!dynamic.paused){
      const opts={reason:initialised?'decision':'initial',decisionAt:pending.at};
      const played=rebalanceKrxPaper(dynamic,pending.weights,frame,config,opts);
      if (played==='action') {
        // An action in a currently held stock invalidates later unadjusted
        // valuation. Only an unowned candidate blocks this decision round.
        dynamic.blockedAction++;
        if([...dynamic.positions.keys()].some(s=>frame.quotes[s]?.corporateAction)) {
          dynamic.paused='개별 기업행사 발생. 조정 자료 없는 이후 성과는 집계하지 않음.';
        }
        pending=null;
      }
      else if (played==='missing'||played==='unfilled') dynamic.waited++;
      else{
        if(played==='partial') dynamic.partials++;
        if(!initialised){const baseline=rebalanceKrxPaper(fixed,pending.weights,frame,config,opts);
          if(baseline==='partial') fixed.partials++;
          activationAt=frame.open;
          activationStatus=!pending.weights.size?'confirmed-cash':played==='partial'?'stock-partial':'stock-filled';
          initialised=true;
        }
        pending=null;
      }
    }
    expire(frame.close);
    mark(dynamic,frame);mark(fixed,frame);
    if(initialised) {
      latestEligibleAt=new Date(frame.close).toISOString();
      if(dynamic.lastAt===frame.close && fixed.lastAt===frame.close) {
        commonFrames++;
        firstCommonAt??=latestEligibleAt;
        dynamicPeak=Math.max(dynamicPeak,dynamic.lastEquity);
        fixedPeak=Math.max(fixedPeak,fixed.lastEquity);
        dynamicDrawdown=Math.max(dynamicDrawdown,(dynamicPeak-dynamic.lastEquity)/dynamicPeak);
        fixedDrawdown=Math.max(fixedDrawdown,(fixedPeak-fixed.lastEquity)/fixedPeak);
        latestAligned={at:latestEligibleAt,strategyKrw:dynamic.lastEquity,baselineKrw:fixed.lastEquity,
          differenceKrw:dynamic.lastEquity-fixed.lastEquity,
          strategyCostKrw:dynamic.cost,baselineCostKrw:fixed.cost};
      } else missedCommonFrames++;
    }
  }
  const cutoff=tape.at(-1).close;
  while(planIndex<plans.length&&(!plans[planIndex].window||plans[planIndex].window.expires<=cutoff)){
    dynamic.expired++;planIndex++;
  }
  const alignedRisk={
    basis:'shared-frame-close',firstCommonAt,latestEligibleAt,commonFrames,missedCommonFrames,
    coverage:commonFrames===0?'unavailable':missedCommonFrames>0?'incomplete':commonFrames<2?'insufficient':'complete-input',
    // Sampled values are useful, even for partial time series; coverage is explicit.
    strategyDrawdownPct:commonFrames>=2?dynamicDrawdown*100:null,
    baselineDrawdownPct:commonFrames>=2?fixedDrawdown*100:null,
  };
  return {kind:'paper-replay',calendarBasis:krxCalendarBasis(tape.map(f=>f.open),input.calendar),source,initialKrw,fillPriceBasis:krxPaperFillPriceBasis,
    activation:{status:activationStatus,at:activationAt===null?null:new Date(activationAt).toISOString()},
    latestAligned,alignedRisk,unprocessedSnapshots:plans.length-planIndex+(pending?1:0),
    strategy:summary(dynamic,initialKrw,activationAt),baseline:summary(fixed,initialKrw,activationAt),
    limitations:[...(krxCalendarBasis(tape.map(f=>f.open),input.calendar)==='weekday-approximation'?['명시적 달력이 없는 확인 범위 밖 날짜는 평일 정규장으로 가정합니다.']:[]),'동일 첫 편입을 고정한 보유 전략과 비교합니다.',
      '낙폭 비교는 두 모의 계좌가 함께 평가된 봉 종가만 사용합니다. 빠진 봉이나 장중 저점은 포함하지 않습니다.',
      '개장 공급량이 없거나 거래가 정지되면 체결하지 않으며, 기업행사·배당은 임의 보정하지 않습니다.',
      '미보유 편입 후보의 기업행사는 해당 판단만 보류하고 blockedActionRounds로 표시합니다. 기존 보유의 기업행사는 이후 평가를 중단합니다.',
      'referencePrice는 입력 시가이고 price는 슬리피지를 반영한 비용환산 단가입니다. 실제 체결가나 거래소 호가·가격제한 충족을 나타내지 않습니다.',
      '명시된 유동성·비용 가정의 모의 결과이며 실제 주문과 무관합니다.']};
}
