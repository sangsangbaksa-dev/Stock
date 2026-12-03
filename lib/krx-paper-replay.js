import {krxSymbol} from '../public/krx-result.js';
import {time} from '../public/comparison.js';
import {seoulDay} from './krx-universe.js';

const point=t=>Number.isFinite(t);
const rate=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000;
const price=n=>Number.isSafeInteger(n)&&n>0&&n<=100000000;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const values=map=>Object.values(map);
const sum=list=>list.reduce((a,b)=>a+b,0);
const distinct=list=>[...new Set(list)];
const chronological=(r,i,list)=>i===0||r.open>=list[i-1].close;
const day=stamp=>seoulDay(new Date(stamp));
const limit=(a,b)=>Math.min(a,b);

function readInput(input) {
  if (!object(input)) throw Error('비교 입력이 필요합니다.');
  const {initialKrw,feeBps,slippageBps,sellTaxBps,participationBps,snapshots,frames,source}=input;
  if (!Number.isSafeInteger(initialKrw)||initialKrw<10000||initialKrw>1e12||
      !rate(feeBps)||!rate(slippageBps)||!object(sellTaxBps)||!rate(participationBps)||participationBps<1
      ||typeof source!=='string'||!source.trim()) throw Error('원화 원금, 출처와 비용·시가 참여율을 명시하세요.');
  if (!Array.isArray(snapshots)||!Array.isArray(frames)||snapshots.length<1||frames.length<1||
      snapshots.length>1500||frames.length>5000) throw Error('시점별 바스켓과 체결용 가격 기록이 필요합니다.');
  const knownSectors=new Map();
  const plans=snapshots.map(row=>{
    const at=time(row?.observedAt), capture=time(row?.universeAsOf);
    if (!point(at)||!point(capture)||capture>at||day(capture)!==day(at)||
        !Array.isArray(row?.holdings)||row.holdings.length<1||row.holdings.length>10) throw Error('당시 저장한 종목 목록과 관찰 시각이 필요합니다.');
    const weights=new Map(), sectors=new Map();
    for (const asset of row.holdings) {
      const symbol=asset?.symbol;
      const sector=typeof asset?.sector==='string'?asset.sector.normalize('NFKC').trim().toLowerCase():'';
      if (!krxSymbol(symbol)||!sector||weights.has(symbol)||asset.paperBps!==800||
          !rate(sellTaxBps[symbol])||(knownSectors.has(symbol)&&knownSectors.get(symbol)!==sector)) {
        throw Error('동일 종목/업종, 각 8%와 종목별 매도비용을 검증하세요.');
      }
      weights.set(symbol,asset.paperBps);
      knownSectors.set(symbol,sector);
      sectors.set(sector,(sectors.get(sector)||0)+1);
      if (sectors.get(sector)>3) throw Error('참고 바스켓에는 같은 업종이 3개까지만 들어갑니다.');
    }
    return {at,weights};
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
  return {initialKrw,feeBps,slippageBps,sellTaxBps,participationBps,source,plans,tape};
}

const newBook=cash=>({cash,positions:new Map(),marks:new Map(),fees:0,notional:0,fills:0,partials:0,
  waited:0,expired:0,replaced:0,staleFrames:0,peak:cash,drawdown:0,lastEquity:cash,lastAt:null,paused:null});
const openUsable=q=>price(q?.open)&&Number.isSafeInteger(q.openVolume)&&q.openVolume>0&&q?.halted===false&&q?.corporateAction===false;

function fillBook(book,plan,quotes,config) {
  const relevant=distinct([...book.positions.keys(),...plan.keys()]);
  if (relevant.some(s=>quotes[s]?.corporateAction)) return 'action';
  if (relevant.some(s=>!openUsable(quotes[s]))) return 'missing';
  const equity=book.cash+sum([...book.positions].map(([s,n])=>n*quotes[s].open));
  const floor=Math.ceil(equity*.20);
  const capacity=s=>Math.floor(quotes[s].openVolume*config.participationBps/10000);
  const targets=new Map(relevant.map(s=>[s,Math.floor(equity*(plan.get(s)||0)/10000/quotes[s].open)]));
  const amounts=(s,n)=>{
    const selling=n<0;
    const open=quotes[s].open;
    const gross=Math.abs(n)*(selling?Math.max(1,Math.floor(open*(10000-config.slippageBps)/10000)):
      Math.ceil(open*(10000+config.slippageBps)/10000));
    const fees=Math.ceil(gross*config.feeBps/10000)+(selling?Math.ceil(gross*config.sellTaxBps[s]/10000):0);
    return {gross,fees,cost:fees+Math.abs(gross-Math.abs(n)*open)};
  };
  function apply(s,n) {
    if(!n) return;
    const {gross,fees,cost}=amounts(s,n);
    book.cash+=(n<0?gross:-gross)-fees;
    book.fees+=cost;
    book.notional+=gross;
    book.fills++;
    const units=(book.positions.get(s)||0)+n;
    if(units) book.positions.set(s,units);
    else book.positions.delete(s);
    book.marks.set(s,quotes[s].open);
  }
  for (const s of relevant) {
    const units=book.positions.get(s)||0;
    const excess=units-targets.get(s);
    if(excess>0) apply(s,-limit(excess,capacity(s)));
  }
  // Do not replace a partially exited position with a new ticker if that would exceed the count or sector limit.
  for(const s of [...plan.keys()].sort()){
    const current=book.positions.get(s)||0;
    let low=0,high=limit(targets.get(s)-current,capacity(s));
    if(high<=0) continue;
    const sector=config.sectors.get(s);
    const peers=[...book.positions.keys()].filter(key=>config.sectors.get(key)===sector);
    if(!current&&(book.positions.size>=10||peers.length>=3)) continue;
    while(low<high){
      const mid=Math.ceil((low+high)/2), a=amounts(s,mid);
      if(book.cash-a.gross-a.fees>=floor) low=mid;
      else high=mid-1;
    }
    apply(s,low);
  }
  return relevant.every(s=>(book.positions.get(s)||0)===targets.get(s))?'filled':'partial';
}

function mark(book,frame) {
  if (book.paused) return;
  if ([...book.positions.keys()].some(s=>frame.quotes[s]?.corporateAction)) {
    book.paused='개별 기업행사 발생. 조정 자료 없는 이후 성과는 집계하지 않음.';
    return;
  }
  if ([...book.positions.keys()].some(s=>!price(frame.quotes[s]?.close)||frame.quotes[s].halted)) {
    book.staleFrames++;
    return;
  }
  let equity=book.cash;
  for(const [s,n] of book.positions){const close=frame.quotes[s].close;book.marks.set(s,close);equity+=n*close;}
  book.peak=Math.max(book.peak,equity);
  book.drawdown=Math.max(book.drawdown,1-equity/book.peak);
  book.lastEquity=equity;
  book.lastAt=frame.close;
}

function summary(book,capital) {
  return {cashKrw:book.cash,positions:Object.fromEntries(book.positions),
    markedEquityKrw:book.lastEquity,returnPct:(book.lastEquity/capital-1)*100,maxDrawdownPct:book.drawdown*100,
    lastMarkedAt:book.lastAt===null?null:new Date(book.lastAt).toISOString(),costKrw:book.fees,
    notionalKrw:book.notional,fills:book.fills,partialRounds:book.partials,waitRounds:book.waited,
    expiredRounds:book.expired,replacedRounds:book.replaced,unmarkedFrames:book.staleFrames,paused:book.paused};
}

export function replayKrxBasket(input) {
  const config=readInput(input);
  config.sectors= new Map(input.snapshots.flatMap(row=>row.holdings.map(r=>[r.symbol,r.sector.normalize('NFKC').trim().toLowerCase()])));
  const {plans,tape,initialKrw,source}=config, dynamic=newBook(initialKrw), fixed=newBook(initialKrw);
  let planIndex=0,pending=null,pendingDay=null,initialised=false,latestAligned=null;
  for(const frame of tape){
    const frameDay=day(frame.open);
    if (pending&&pendingDay&&pendingDay!==frameDay){dynamic.expired++;pending=null;pendingDay=null;}
    while(planIndex<plans.length&&plans[planIndex].at<frame.open){
      if(pending) dynamic.replaced++;
      pending=plans[planIndex++];
      pendingDay=frameDay;
    }
    if(pending&&!dynamic.paused){
      const played=fillBook(dynamic,pending.weights,frame.quotes,config);
      if (played==='action') dynamic.paused='바스켓 종목에 기업행사가 있어 거래를 계산하지 않음.';
      else if(played==='missing') dynamic.waited++;
      else{
        if(played==='partial') dynamic.partials++;
        if(!initialised){const baseline=fillBook(fixed,pending.weights,frame.quotes,config);
          if(baseline==='partial') fixed.partials++;
          initialised=true;
        }
        pending=null;pendingDay=null;
      }
    }
    mark(dynamic,frame);mark(fixed,frame);
    if (initialised && dynamic.lastAt===frame.close && fixed.lastAt===frame.close) {
      latestAligned={at:new Date(frame.close).toISOString(),strategyKrw:dynamic.lastEquity,baselineKrw:fixed.lastEquity,
        differenceKrw:dynamic.lastEquity-fixed.lastEquity};
    }
  }
  return {kind:'paper-replay',source,initialKrw,latestAligned,unprocessedSnapshots:plans.length-planIndex+(pending?1:0),
    strategy:summary(dynamic,initialKrw),baseline:summary(fixed,initialKrw),
    limitations:['동일 첫 편입을 고정한 보유 전략과 비교합니다.',
      '개장 공급량이 없거나 거래가 정지되면 체결하지 않으며, 기업행사·배당은 임의 보정하지 않습니다.',
      '명시된 유동성·비용 가정의 모의 결과이며 실제 주문과 무관합니다.']};
}
