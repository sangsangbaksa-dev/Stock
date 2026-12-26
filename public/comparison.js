import {isUsEquity} from './us-equities.js';
import {krxPaperTime,krxPaperPrice,krxPaperRate,krxPaperObject,krxOrderWindow,krxHalfHourSession,krxHalfHourAligned,krxCanTry,
  krxPaperCanMark,rebalanceKrxPaper,reconcileKrxPaper,krxCalendarBasis,assertKrxPaperCalendar} from './krx-paper-execution.js';
import {krxSubintervalTracker} from './krx-subinterval-drawdown.js';

export const comparisonCapital = 10000;
const fee = 0.001;
const slippage = 0.0005;
const names = ['ai','equal','noDebate'];
// All imported evidence uses a real date and explicit offset, not Date.parse rollover.
export const time = krxPaperTime;

function setWeights(book, counts, quotes, weights) {
  const values=counts.map((units,index)=>units*quotes[index]);
  const gross=book.cash+values.reduce((sum,value)=>sum+value,0);
  const cost = equity => weights.reduce((result,bps,index)=>{
    const delta=equity*bps/10000-values[index];
    return result+Math.abs(delta)*(slippage+fee*(delta>=0?1+slippage:1-slippage));
  },0);
  let low=0, high=gross;
  for(let i=0;i<42;i++){
    const middle=(low+high)/2;
    if(middle+cost(middle)>gross) high=middle;
    else low=middle;
  }
  const equity=(low+high)/2;
  book.units=weights.map((bps,index)=>equity*bps/10000/quotes[index]);
  book.cash=equity*(1-weights.reduce((sum,bps)=>sum+bps,0)/10000);
  book.cost+=cost(equity);
}

// A KRX comparison fills only from the same recorded opening print and
// participant cap used in the terminal replay. A price-only legacy file remains readable.
function runKoreanComparison(input,expectedSymbols,sectors) {
  const {symbols,frames,initialKrw:capital,initialWeights,participationBps,feeBps,slippageBps,sellTaxBps,calendar}=input||{};
  if(!Array.isArray(symbols)||symbols.length>10||new Set(symbols).size!==symbols.length||
      !symbols.every(s=>typeof s==='string'&&/^[\dA-Z]{6}$/.test(s)&&/\d/.test(s)&&expectedSymbols.includes(s))||
      !Array.isArray(frames)||frames.length>700||(!symbols.length&&(!krxPaperObject(initialWeights)||Object.keys(initialWeights).length))) {
    throw Error('한국장 비교에는 확인한 최대 10종목 및 시세 기록이 필요합니다. 전액 현금이면 초기 비중을 빈 객체로 명시하세요.');
  }
  if(!Number.isSafeInteger(capital)||capital<=0||capital>1e12||!krxPaperRate(feeBps)||!krxPaperRate(slippageBps)||
      !krxPaperObject(sellTaxBps)||!symbols.every(s=>krxPaperRate(sellTaxBps[s]))||
      participationBps!=null&&(!krxPaperRate(participationBps)||participationBps<1)||
      calendar!==undefined&&!krxPaperObject(calendar)) throw Error('원화 원금, 비용·종목별 매도세율(bp)과 시가 참여율을 확인하세요.');
  assertKrxPaperCalendar(calendar);
  if(!frames.length) return null;
  const normaliseWeights=(values,{sparse=false}={})=>{
    if(!krxPaperObject(values)||Object.keys(values).some(symbol=>!symbols.includes(symbol))) throw Error('비교 목표 종목과 비중을 확인하세요.');
    const entries=symbols.map(symbol=>[symbol,Object.hasOwn(values,symbol)?values[symbol]:sparse?0:undefined]);
    if(entries.some(([,bps])=>!Number.isInteger(bps)||bps<0||bps>3000)||
       entries.reduce((sum,[,bps])=>sum+bps,0)>8000) throw Error('비교 목표 비중과 현금 20% 이상을 확인하세요.');
    return new Map(entries);
  };
  const initial=initialWeights===undefined?new Map(symbols.map(s=>[s,800])):normaliseWeights(initialWeights,{sparse:true});
  const config={participationBps,feeBps,slippageBps,sellTaxBps,sectors};
  const records=frames.map((frame,i)=>{
    const open=krxPaperTime(frame?.at),close=open+1800000;
    if(!krxHalfHourAligned(open)||i>0&&open<krxPaperTime(frames[i-1]?.at)+1800000) throw Error('비교 시세는 정각·30분 시작의 겹치지 않는 시간순 30분봉이어야 합니다.');
    if(frame.quotes!==undefined&&!krxPaperObject(frame.quotes)) throw Error('개장 체결 근거 형식을 확인하세요.');
    const quotes=Object.fromEntries(symbols.flatMap(symbol=>{
      const q=frame.quotes!==undefined?frame.quotes[symbol]:{
        open:frame.open?.[symbol],close:frame.close?.[symbol],openVolume:frame.openVolume?.[symbol],
        halted:frame.halted?.[symbol],corporateAction:frame.corporateAction?.[symbol],
      };
      if(q==null) return [];
      if(!krxPaperObject(q)||q.open!=null&&!krxPaperPrice(q.open)||q.close!=null&&!krxPaperPrice(q.close)||
          q.openVolume!=null&&(!Number.isSafeInteger(q.openVolume)||q.openVolume<0)||
          ['halted','corporateAction'].some(key=>q[key]!=null&&typeof q[key]!=='boolean')) {
        throw Error('비교 시세·시가 체결량·거래정지·기업행사 값을 확인하세요.');
      }
      return [[symbol,q]];
    }));
    const hasPlan=Object.hasOwn(frame,'ai')||Object.hasOwn(frame,'noDebate'),paired=Object.hasOwn(frame,'noDebate');
    const decidedAt=krxPaperTime(frame.decidedAt);
    if(hasPlan&&(!Object.hasOwn(frame,'ai')||!Number.isFinite(decidedAt)||decidedAt<close||paired&&frame.isolated!==true)) {
      throw Error('판정 시각과 토론 생략 전략의 독립 실행 여부가 필요합니다.');
    }
    return {open,close,quotes,plan:hasPlan?{at:decidedAt,window:krxOrderWindow(decidedAt,calendar),
      ai:frame.ai===null?null:normaliseWeights(frame.ai),paired,
      noDebate:paired&&frame.noDebate!==null?normaliseWeights(frame.noDebate):null}:null};
  });
  const plans=records.flatMap(frame=>frame.plan?[frame.plan]:[]).sort((a,b)=>a.at-b.at);
  if(plans.some((r,i)=>i>0&&r.at===plans[i-1].at)) throw Error('비교 판정 시각이 중복됐습니다.');
  const books=Object.fromEntries(names.map(name=>[name,{cash:capital,positions:new Map(),marks:new Map(),cost:0,notional:0,
    fills:[],history:[],peak:capital,drawdown:0,markedPositions:new Map(),markedCash:capital}]));
  const intrabarTracker=krxSubintervalTracker(input.intrabar,records,names,capital);
  const appliedDecisions=[]; // One receipt per accepted plan, not per fill or closing valuation.
  const initialWindow=krxOrderWindow(records[0].open,calendar);
  let initialStatus=[...initial.values()].some(n=>n>0)?'pending':'cash';
  let next=0,pending=null,pairedRounds=0,appliedRounds=0,supersededRounds=0,expiredRounds=0,unverifiedRounds=0,
    partialRounds=0,peerPartialRounds=0,fullyPairedRounds=0,unmarkedFrames=0,completeComparison=true,peerUnavailable=null,halted=false,actionBasisGap=false;
  const expire=stamp=>{
    if(pending&&(!pending.window||stamp>=pending.window.expires)){expiredRounds++;pending=null;}
  };
  const omitPeer=reason=>{
    if(completeComparison){completeComparison=false;peerUnavailable=reason;}
  };
  const holdingCorporateAction=(book,frame)=>[...book.positions.keys()].some(s=>frame.quotes[s]?.corporateAction===true);
  const holdingActionUnknown=(book,frame)=>[...book.positions.keys()].some(s=>Object.hasOwn(frame.quotes,s)&&frame.quotes[s]?.corporateAction==null);
  for(const frame of records){
    const session=krxHalfHourSession(frame.open,calendar);
    if(!session) {expire(frame.close);intrabarTracker.skip();unmarkedFrames++;continue;}
    expire(frame.open);
    while(next<plans.length&&plans[next].at<frame.open){
      const plan=plans[next++];
      if(!plan.window||frame.open>=plan.window.expires){expiredRounds++;continue;}
      if(pending) supersededRounds++;
      pending=plan;
    }
    const openingMarks=intrabarTracker.opening(frame,books);
    let initialJustFilled=false;
    if(initialStatus==='pending'){
      if(!initialWindow||frame.open>=initialWindow.expires) initialStatus='unfilled';
      else if(krxCanTry(frame,initialWindow)){
        const played=rebalanceKrxPaper(books.ai,initial,frame,config,{reason:'initial'});
        if(['filled','partial'].includes(played)){
          for(const name of names.slice(1)) rebalanceKrxPaper(books[name],initial,frame,config,{reason:'initial'});
          initialStatus=played;
          initialJustFilled=true;
        } else if(played==='action') initialStatus='unfilled';
      }
    }
    if(holdingCorporateAction(books.ai,frame)||holdingCorporateAction(books.equal,frame)) halted=true;
    if(holdingActionUnknown(books.ai,frame)||holdingActionUnknown(books.equal,frame))actionBasisGap=true;
    if(completeComparison&&holdingCorporateAction(books.noDebate,frame)) omitPeer('corporate-action');
    if(completeComparison&&holdingActionUnknown(books.noDebate,frame))omitPeer('corporate-action-unverified');
    if(!halted&&!actionBasisGap&&!initialJustFilled&&!['pending','unfilled'].includes(initialStatus)&&pending&&krxCanTry(frame,pending.window)){
      const before=books.ai.fills.length;
      const played=pending.ai===null?'filled':rebalanceKrxPaper(books.ai,pending.ai,frame,config,{decisionAt:pending.at});
      if(played==='action') {unverifiedRounds++;pending=null;}
      else if(played==='missing'||played==='unfilled') unverifiedRounds++;
      else {
        appliedRounds++;
        appliedDecisions.push({decidedAt:new Date(pending.at).toISOString(),appliedAt:new Date(frame.open).toISOString(),fills:books.ai.fills.length-before});
        if(played==='partial') partialRounds++;
        const peerStatus=completeComparison&&pending.paired
          ?(pending.noDebate===null?'filled':rebalanceKrxPaper(books.noDebate,pending.noDebate,frame,config,{decisionAt:pending.at})):null;
        if(['filled','partial'].includes(peerStatus)){
          pairedRounds++;
          if(peerStatus==='partial')peerPartialRounds++;
          if(played==='filled'&&peerStatus==='filled')fullyPairedRounds++;
        }else omitPeer(pending.paired?'execution-unavailable':'missing-independent-round');
        pending=null;
      }
    }
    expire(frame.close);
    if(initialStatus==='pending'&&initialWindow&&frame.close>=initialWindow.expires) initialStatus='unfilled';
    // Evaluate with the comparison peers that survived this exact frame.
    const markedNames=names.filter(n=>n!=='noDebate'||completeComparison);
    if(halted||actionBasisGap||markedNames.some(name=>!krxPaperCanMark(books[name],frame.quotes))) {intrabarTracker.skip();unmarkedFrames++;continue;}
    for(const name of markedNames){
      const book=books[name];
      book.markedPositions=new Map([...book.positions].map(([s,n])=>[s,{units:n,mark:frame.quotes[s].close,at:new Date(frame.close).toISOString()}]));
      const equity=book.cash+[...book.markedPositions.values()].reduce((sum,p)=>sum+p.units*p.mark,0);
      if(!Number.isSafeInteger(equity)) throw Error('모의 평가액이 정수 원화 계산 범위를 벗어났습니다.');
      book.markedCash=book.cash;
      book.peak=Math.max(book.peak,equity);
      book.drawdown=Math.max(book.drawdown,1-equity/book.peak);
      book.history.push({t:new Date(frame.close).toISOString(),value:equity});
    }
    intrabarTracker.mark(frame,markedNames,books,openingMarks);
  }
  // A plan emitted on the final frame never silently extends beyond session close.
  const cutoff=records.at(-1).close;
  while(next<plans.length&&(!plans[next].window||plans[next].window.expires<=cutoff)){expiredRounds++;next++;}
  const asOf=books.ai.history.at(-1)?.t??null;
  const {drawdowns,...intrabar}=intrabarTracker.result();
  const strategies=Object.fromEntries(names.filter(n=>n!=='noDebate'||completeComparison&&pairedRounds>0).map(name=>{
    const b=books[name],last=b.history.at(-1);
    // Every book starts in cash; its first real buy may be an initial or a
    // discretionary fill. Cash observations at or before that buy never priced
    // the shares. Once valued, keep that dated stock mark through later gaps.
    const firstBuy=b.fills.find(fill=>fill.side==='buy');
    const equity=last&&(!firstBuy||time(last.t)>time(firstBuy.at))?last.value:null;
    const positions=Object.fromEntries([...b.positions].map(([s,n])=>{
      const current=b.markedPositions.get(s);
      return [s,current?.units===n&&b.fills.every(f=>f.symbol!==s||time(f.at)<=time(asOf))?current:{units:n,mark:null,at:null}];
    }));
    return [name,{equity,cash:b.cash,positions,markedCash:b.markedCash,netReturn:equity===null?null:equity/capital-1,
      drawdown:equity===null?null:b.drawdown,intrabarDrawdown:equity===null?null:drawdowns?.[name]??null,cost:b.cost,history:b.history,fills:b.fills,notional:b.notional,
      valuationCurrent:asOf===new Date(cutoff).toISOString(),reconciled:reconcileKrxPaper(b,capital)}];
  }));
  return {market:'KRX',calendarBasis:krxCalendarBasis(records.map(r=>r.open),calendar),
    ...(calendar!==undefined?{valuationCalendar:Object.fromEntries(Object.entries(calendar).map(([day,v])=>[day,v===null?null:{open:v.open,close:v.close}]))}:{}),initialCapital:capital,startedAt:new Date(records[0].open).toISOString(),asOf,
    replayThrough:new Date(cutoff).toISOString(),symbolCount:symbols.length,initialStatus,observations:books.ai.history.length,pairedRounds,fullyPairedRounds,peerPartialRounds,appliedRounds,appliedDecisions,supersededRounds,
    pendingRounds:plans.length-next+(pending?1:0),expiredRounds,unverifiedRounds,partialRounds,unmarkedFrames,
    liquidityConfigured:participationBps>0,halted,actionBasisGap,peerUnavailable,intrabar,strategies};
}

export function runComparison(input,expectedSymbols,korean=false,sectors) {
  if(korean) return runKoreanComparison(input,expectedSymbols,sectors);
  const {symbols,frames}=input || {};
  if (!Array.isArray(symbols) || symbols.length!==10 || new Set(symbols).size!==10
    || !symbols.every(symbol=>expectedSymbols.includes(symbol)) || !Array.isArray(frames) || frames.length>700) {
    throw Error('비교 기록에는 동일한 10종목과 최대 700개 시세 구간이 필요합니다.');
  }
  if (!symbols.every(isUsEquity)) throw Error('미국장 모의 비교에는 등록된 현물 주식만 사용할 수 있습니다.');
  const capital=comparisonCapital;
  const apply=(book,prices,weights)=>setWeights(book,book.units,prices,weights);
  const records = frames.map((frame,index)=>{
    const start=time(frame?.at), closeAt=start+1800000;
    if (!Number.isFinite(start) || (index>0 && start<time(frames[index-1]?.at)+1800000)) throw Error('비교 시세는 겹치지 않는 시간순 30분봉이어야 합니다.');
    const prices = key => symbols.map(symbol=>{
      const price=frame[key]?.[symbol];
      if (!Number.isFinite(price) || price<=0 || price>1e7) throw Error('10종목의 공통 시가와 종가가 필요합니다.');
      return price;
    });
    const targets = key=>{
      if (frame[key]===null) return null;
      const weights=symbols.map(symbol=>frame[key]?.[symbol]);
      if (weights.some(bps=>!Number.isInteger(bps)||bps<100||bps>1000) || weights.reduce((a,b)=>a+b,0)>8000) {
        throw Error('비교 목표 비중과 현금 20% 이상을 확인하세요.');
      }
      return weights;
    };
    const hasPlan=Object.hasOwn(frame,'ai') || Object.hasOwn(frame,'noDebate');
    const decidedAt=time(frame.decidedAt);
    const paired=Object.hasOwn(frame,'noDebate');
    if (hasPlan && (!Object.hasOwn(frame,'ai') || !Number.isFinite(decidedAt) || decidedAt<closeAt || (paired && frame.isolated!==true))) {
      throw Error('판정 시각과 토론 생략 전략의 독립 실행 여부가 필요합니다.');
    }
    return {start,closeAt,open:prices('open'),close:prices('close'),
      plans:hasPlan?{at:decidedAt,ai:targets('ai'),paired,noDebate:paired?targets('noDebate'):null}:null};
  });
  if (!records.length) return null;
  const books=Object.fromEntries(names.map(name=>[name,{cash:capital,units:Array(10).fill(0),
    cost:0,peak:capital,drawdown:0,history:[],usedAt:0}]));
  const plans=records.flatMap(frame=>frame.plans?[frame.plans]:[]).sort((a,b)=>a.at-b.at);
  if (plans.some((plan,index)=>index>0 && plan.at===plans[index-1].at)) throw Error('비교 판정 시각이 중복됐습니다.');
  let planIndex=0, eligible=null, pairedRounds=0, appliedRounds=0, supersededRounds=0, completeComparison=true;
  for (const [index,frame] of records.entries()) {
    while (planIndex<plans.length && plans[planIndex].at<frame.start) {
      if (eligible && books.ai.usedAt!==eligible.at) supersededRounds++;
      eligible=plans[planIndex++];
    }
    if (eligible && books.ai.usedAt!==eligible.at) {
      appliedRounds++;
      if (eligible.paired) pairedRounds++;
      else completeComparison=false;
    }
    for (const name of names) {
      const book=books[name];
      if (index===0) apply(book,frame.open,Array(10).fill(800));
      if (name!=='equal' && eligible && book.usedAt!==eligible.at) {
        if (eligible[name]) apply(book,frame.open,eligible[name]);
        book.usedAt=eligible.at;
      }
      const equity=book.cash+book.units.reduce((sum,units,i)=>sum+units*frame.close[i],0);
      book.peak=Math.max(book.peak,equity);
      book.drawdown=Math.max(book.drawdown,1-equity/book.peak);
      book.history.push({t:new Date(frame.closeAt).toISOString(),value:equity});
    }
  }
  return {
    initialCapital:capital,startedAt:new Date(records[0].start).toISOString(),
    asOf:new Date(records.at(-1).closeAt).toISOString(),
    observations:records.length,pairedRounds,appliedRounds,supersededRounds,pendingRounds:plans.length-planIndex,
    strategies:Object.fromEntries(names.filter(name=>name!=='noDebate'||completeComparison).map(name=>{
      const book=books[name], equity=book.history.at(-1).value;
      const last=records.at(-1);
      const positions=Object.fromEntries(symbols.map((symbol,i)=>[symbol,{units:book.units[i],mark:last.close[i],at:new Date(last.closeAt).toISOString()}]));
      return [name,{equity,cash:book.cash,positions,netReturn:equity/capital-1,drawdown:book.drawdown,cost:book.cost,history:book.history}];
    }))
  };
}

export function jurySummary(votes) {
  if (!Array.isArray(votes)) return null;
  const counted=new Map();
  for (const vote of votes.slice(0,3)) {
    const voter=typeof vote?.voter==='string'?vote.voter.trim().slice(0,60):'';
    if (!voter || counted.has(voter) || !['buy','sell','hold'].includes(vote.action)) continue;
    const originIds = Array.isArray(vote.origins) ? vote.origins.slice(0,8).map(value=>
      typeof value==='string'?value.trim().toLowerCase().slice(0,140):'').filter(Boolean) : [];
    counted.set(voter,{action:vote.action,originIds});
  }
  if (!counted.size) return null;
  const results=['buy','sell','hold'].map(action=>{
    const supporters=[...counted.values()].filter(vote=>vote.action===action);
    return {action,votes:supporters.length,independentSources:new Set(supporters.flatMap(vote=>vote.originIds)).size};
  });
  return {received:counted.size,results};
}
