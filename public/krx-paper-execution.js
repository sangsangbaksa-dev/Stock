// Shared browser/CLI paper execution. No price or liquidity is inferred from other candles.
import {isKrxSession,krxOpenAt,krxKnown} from './krx-sessions.js';
const minute=60000, offset=9*60*minute, clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const evidenceTime=/^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
export function krxPaperTime(value) {
  const match=typeof value==='string'&&evidenceTime.exec(value);
  if(!match||match[0]!==value) return NaN;
  // Date.parse may roll February 30 into March. Check the original calendar
  // date independently of the supplied UTC offset before accepting evidence.
  const midnight=Date.parse(match[1]+'T00:00:00Z');
  if(!Number.isFinite(midnight)||new Date(midnight).toISOString().slice(0,10)!==match[1]) return NaN;
  return Date.parse(value);
}
export const krxPaperDay=stamp=>new Date(stamp+offset).toISOString().slice(0,10);
export const krxCalendarBasis=(stamps,calendar)=>calendar!==undefined?'explicit-input':stamps.every(stamp=>{const day=krxPaperDay(stamp);return day>=krxKnown.from&&day<=krxKnown.to;})?'known-table':'weekday-approximation';
export const krxPaperFillPriceBasis=Object.freeze({price:"slippage-adjusted-cost-equivalent",referencePrice:"input-opening-print",actualExecution:false});
export const krxPaperPrice=n=>Number.isSafeInteger(n)&&n>0&&n<=100000000;
export const krxPaperRate=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000;
export const krxPaperObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);

export function krxReplaySession(at,sessions) {
  if(!Number.isFinite(at)) return null;
  const date=krxPaperDay(at), midnight=Date.parse(date+'T00:00:00+09:00');
  let entry;
  if(sessions!==undefined){
    if(!krxPaperObject(sessions)||!Object.hasOwn(sessions,date)||sessions[date]===null) return null;
    entry=sessions[date];
  } else {
    // Use the known exchange calendar when no explicit replay calendar was supplied.
    // Years outside its coverage retain the documented weekday approximation.
    if(!isKrxSession(date))return null;
    entry={open:krxOpenAt(date),close:'15:30'};
  }
  if(!krxPaperObject(entry)||typeof entry.open!=='string'||typeof entry.close!=='string'||
     !clock.test(entry.open)||!clock.test(entry.close)) return null;
  const open=Date.parse(date+'T'+entry.open+':00+09:00'),close=Date.parse(date+'T'+entry.close+':00+09:00');
  return open>=midnight&&close>open?{open,close}:null;
}

// A decision has a fixed window on its own KST trading day, never the date of its first available quote.
export function krxOrderWindow(at,sessions) {
  const session=krxReplaySession(at,sessions);
  return session&&at<session.close?{open:session.open,expires:session.close}:null;
}
export const krxCanTry=(frame,window)=>!!window&&frame.open>=window.open&&frame.open<window.expires;
export const usableKrxOpen=q=>krxPaperPrice(q?.open)&&Number.isSafeInteger(q.openVolume)&&q.openVolume>0&&
  q.halted===false&&q.corporateAction===false;
export function krxFillCapacity(q,participationBps) {
  return usableKrxOpen(q)&&krxPaperRate(participationBps)&&participationBps>0?
    Number(BigInt(q.openVolume)*BigInt(participationBps)/10000n):0;
}

const sum=values=>values.reduce((a,b)=>a+b,0);
export const krxPaperCanMark=(book,quotes)=>[...book.positions.keys()].every(symbol=>
  krxPaperPrice(quotes[symbol]?.close)&&quotes[symbol]?.halted===false&&quotes[symbol]?.corporateAction===false);

export function rebalanceKrxPaper(book,weights,frame,config,{reason='decision',decisionAt=null}={}) {
  if (!Number.isSafeInteger(book.cash) || book.cash<0 ||
      [...book.positions.values()].some(n=>!Number.isSafeInteger(n) || n<0)) {
    throw Error('모의 계좌 현금과 보유 수량은 0 이상의 정수여야 합니다.');
  }
  const allocation=[...weights.values()];
  if (allocation.some(bps=>!Number.isInteger(bps) || bps<0 || bps>3000) || sum(allocation)>8000) {
    throw Error('현물 모의 비중은 종목당 30% 이하, 합계 80% 이하여야 합니다.');
  }
  const {quotes,open}=frame;
  const relevant=[...new Set([...book.positions.keys(),...[...weights].filter(([,bps])=>bps>0).map(([s])=>s)])];
  if(relevant.some(s=>quotes[s]?.corporateAction)) return 'action';
  if(!relevant.length) return 'filled';
  const capacity=s=>krxFillCapacity(quotes[s],config.participationBps);
  // A complete common open is needed before any rebalance; silent selective valuation biases differences.
  if(relevant.some(s=>!usableKrxOpen(quotes[s]))||!krxPaperRate(config.participationBps)||config.participationBps<1) return 'missing';
  const equity=book.cash+sum([...book.positions].map(([s,n])=>n*quotes[s].open));
  if(!Number.isSafeInteger(equity)||equity<0) throw Error('모의 평가액이 정수 원화 계산 범위를 벗어났습니다.');
  const cashFloor=Math.ceil(equity*.20);
  const targets=new Map(relevant.map(s=>[s,Math.floor(equity*(weights.get(s)||0)/10000/quotes[s].open)]));
  // Initial equity earmarked for stock is not a confirmed cash allocation.
  // If every positive weight rounds below one share, keep the intent pending.
  if(reason==='initial'&&!book.positions.size&&relevant.every(s=>targets.get(s)===0)) return 'unfilled';
  const perFill=(s,n)=>{
    const buy=n>0, ref=quotes[s].open;
    const fillPrice=buy?Math.ceil(ref*(10000+config.slippageBps)/10000):
      Math.max(1,Math.floor(ref*(10000-config.slippageBps)/10000));
    const gross=Math.abs(n)*fillPrice;
    const fee=Math.ceil(gross*config.feeBps/10000);
    const tax=buy?0:Math.ceil(gross*config.sellTaxBps[s]/10000);
    const slippage=Math.abs(gross-Math.abs(n)*ref);
    return {fillPrice,gross,fee,tax,slippage,cost:fee+tax+slippage};
  };
  const startingFills=book.fills.length;
  function apply(s,n) {
    if(!n) return;
    const {fillPrice,gross,fee,tax,slippage,cost}=perFill(s,n);
    const side=n>0?'buy':'sell';
    const cash=book.cash+(n<0?gross:-gross)-fee-tax;
    const units=(book.positions.get(s)||0)+n;
    if (!Number.isSafeInteger(cash) || cash<0 || !Number.isSafeInteger(units) || units<0) {
      throw Error('모의 체결은 보유 현금과 수량 범위에서만 가능합니다.');
    }
    book.cash=cash;
    book.cost+=cost;
    book.notional+=gross;
    if(![book.cash,book.cost,book.notional].every(Number.isSafeInteger)) throw Error('모의 체결 합계가 정수 원화 계산 범위를 벗어났습니다.');
    if(units) book.positions.set(s,units);
    else book.positions.delete(s);
    book.marks.set(s,quotes[s].open);
    book.fills.push({symbol:s,side,units:Math.abs(n),price:fillPrice,referencePrice:quotes[s].open,
      fee,tax,slippage,cost,gross,at:new Date(open).toISOString(),reason,
      decisionAt:decisionAt===null?null:new Date(decisionAt).toISOString()});
  }
  for(const s of relevant) {
    const excess=(book.positions.get(s)||0)-targets.get(s);
    if(excess>0) apply(s,-Math.min(excess,capacity(s)));
  }
  // Keep the existing initial basket sector/count cap even with incomplete exits.
  for(const s of relevant.slice().sort()){
    const current=book.positions.get(s)||0;
    let low=0,high=Math.min(targets.get(s)-current,capacity(s));
    if(high<=0) continue;
    if(!current&&book.positions.size>=10) continue;
    const sector=config.sectors?.get(s);
    if(!current&&sector&&[...book.positions.keys()].filter(key=>config.sectors.get(key)===sector).length>=3) continue;
    while(low<high){
      const mid=Math.ceil((low+high)/2), trade=perFill(s,mid);
      if(book.cash-trade.gross-trade.fee>=cashFloor) low=mid; else high=mid-1;
    }
    apply(s,low);
  }
  if(relevant.every(s=>(book.positions.get(s)||0)===targets.get(s))) return 'filled';
  return book.fills.length===startingFills?'unfilled':'partial';
}

// Rebuild signed shares and exact cash independently from persisted per-fill values.
export function reconcileKrxPaper(book,capital) {
  let cash=BigInt(capital);
  const positions=new Map();
  for(const {symbol,side,units,gross,fee,tax} of book.fills){
    if (!['buy','sell'].includes(side) || !Number.isSafeInteger(units) || units<=0 ||
        ![gross,fee,tax].every(v=>Number.isSafeInteger(v) && v>=0)) return false;
    const direction=side==='buy'?1:-1;
    cash-=BigInt(direction)*BigInt(gross)+BigInt(fee)+BigInt(tax);
    const shares=(positions.get(symbol)||0)+direction*units;
    if(cash<0n || shares<0) return false;
    if(shares) positions.set(symbol,shares); else positions.delete(symbol);
  }
  return cash===BigInt(book.cash)&&positions.size===book.positions.size&&
    [...positions].every(([s,n])=>book.positions.get(s)===n);
}
