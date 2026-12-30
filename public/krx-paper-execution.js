// Shared browser/CLI paper execution. No price or liquidity is inferred from other candles.
import {isKrxSession,krxOpenAt,krxKnown,krxLateOpen} from './krx-sessions.js';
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

// Used by concrete paper replay/import, not generic synthetic research
// sequences. A supplied calendar cannot override a known exchange closure
// or explicitly confirmed special opening. Other declared hours remain data.
export function assertKrxPaperCalendar(calendar){
  if(calendar===undefined)return;
  for(const [day,value] of Object.entries(calendar)){
    const stamp=Date.parse(day+'T00:00:00Z');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==day)throw Error('거래일 날짜를 확인하세요.');
    const known=day>=krxKnown.from&&day<=krxKnown.to;
    if((known||[0,6].includes(new Date(stamp).getUTCDay()))&&(value!==null)!==isKrxSession(day))throw Error(day+' 거래일 표가 확인된 개장·휴장일과 다릅니다.');
    if(value!==null&&Object.hasOwn(krxLateOpen,day)&&value?.open!==krxLateOpen[day])throw Error(day+' 확인된 개장 시각과 다릅니다.');
    if(value!==null&&(!krxPaperObject(value)||typeof value.open!=='string'||typeof value.close!=='string'||!clock.test(value.open)||!clock.test(value.close)||value.open>=value.close))throw Error(day+' 거래 시간표를 확인하세요.');
  }
}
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

// Browser comparison evidence is explicitly a 30-minute KRX candle.
// Variable-duration CLI replay uses krxReplaySession without this restriction.
export const krxHalfHourAligned=stamp=>Number.isFinite(stamp)&&stamp%(30*minute)===0;
export function krxHalfHourSession(at,sessions){
  if(!Number.isFinite(at)||!isKrxSession(krxPaperDay(at)))return null;
  const day=krxPaperDay(at);if(sessions!==undefined&&Object.hasOwn(krxLateOpen,day)&&sessions?.[day]?.open!==krxLateOpen[day])return null;
  const session=krxReplaySession(at,sessions);
  return session&&krxHalfHourAligned(at)&&krxHalfHourAligned(session.open)&&krxHalfHourAligned(session.close)&&
    at>=session.open&&at+30*minute<=session.close&&(at-session.open)%(30*minute)===0?session:null;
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
const bp=10000n,ceilDiv=(n,d)=>(n+d-1n)/d;
const safeWon=n=>{
  if(n<0n||n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('모의 체결 합계가 정수 원화 계산 범위를 벗어났습니다.');
  return Number(n);
};
export const krxPaperCanMark=(book,quotes)=>[...book.positions.keys()].every(symbol=>
  krxPaperPrice(quotes[symbol]?.close)&&quotes[symbol]?.halted===false&&quotes[symbol]?.corporateAction===false);

export function rebalanceKrxPaper(targetBook,weights,frame,config,{reason='decision',decisionAt=null}={}) {
  const book=targetBook;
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
  const exactEquity=BigInt(book.cash)+[...book.positions].reduce((n,[symbol,units])=>n+BigInt(units)*BigInt(quotes[symbol].open),0n);
  safeWon(exactEquity);
  const cashFloor=ceilDiv(exactEquity,5n);
  const targets=new Map(relevant.map(s=>[s,safeWon(exactEquity*BigInt(weights.get(s)||0)/(bp*BigInt(quotes[s].open)))]));
  // A positive target rounded to zero remains an unexecuted leg even if
  // other legs fill; integer feasibility is not evidence of full allocation.
  const positiveZero=relevant.some(s=>(weights.get(s)||0)>0&&targets.get(s)===0);
  // A positive stock target from cash is not an explicit cash allocation.
  // Initial and later discretionary entries both wait if every target rounds below one share.
  if(!book.positions.size&&relevant.every(s=>targets.get(s)===0)) return 'unfilled';
  // Stage the whole rebalance. An overflow in a later fill may not
  // leave an earlier sale half committed or change the published ledger.
  const next={...book,positions:new Map(book.positions),marks:new Map(book.marks),fills:book.fills.slice()};
  const rate=n=>{
    if(!Number.isInteger(n)||n<0||n>2000)throw Error('모의 체결 비용률 범위를 확인하세요.');
    return BigInt(n);
  };
  const feeRate=rate(config.feeBps),slipRate=rate(config.slippageBps);
  const perFill=(s,n)=>{
    const buy=n>0, ref=BigInt(quotes[s].open),quantity=BigInt(Math.abs(n));
    let fillPrice=buy?ceilDiv(ref*(bp+slipRate),bp):ref*(bp-slipRate)/bp;
    if(fillPrice<1n)fillPrice=1n;
    const gross=quantity*fillPrice,fee=ceilDiv(gross*feeRate,bp);
    const tax=buy?0n:ceilDiv(gross*rate(config.sellTaxBps[s]),bp);
    const delta=gross-quantity*ref,slippage=delta<0n?-delta:delta;
    return {fillPrice,gross,fee,tax,slippage,cost:fee+tax+slippage};
  };
  const startingFills=next.fills.length;
  function apply(s,n) {
    if(!n) return;
    const exact=perFill(s,n), {gross,fee,tax,cost}=exact;
    const side=n>0?'buy':'sell';
    const cash=BigInt(next.cash)+(n<0?gross:-gross)-fee-tax;
    const units=BigInt(next.positions.get(s)||0)+BigInt(n);
    const checked={cash:safeWon(cash),units:safeWon(units),cost:safeWon(BigInt(next.cost)+cost),notional:safeWon(BigInt(next.notional)+gross)};
    const values=Object.fromEntries(Object.entries(exact).map(([key,v])=>[key,safeWon(v)]));
    const fill={symbol:s,side,units:Math.abs(n),price:values.fillPrice,referencePrice:quotes[s].open,
      fee:values.fee,tax:values.tax,slippage:values.slippage,cost:values.cost,gross:values.gross,at:new Date(open).toISOString(),reason,
      decisionAt:decisionAt===null?null:new Date(decisionAt).toISOString()};
    next.cash=checked.cash;next.cost=checked.cost;next.notional=checked.notional;
    if(checked.units)next.positions.set(s,checked.units);else next.positions.delete(s);
    next.marks.set(s,quotes[s].open);next.fills.push(fill);
  }
  for(const s of relevant) {
    const excess=(next.positions.get(s)||0)-targets.get(s);
    if(excess>0) apply(s,-Math.min(excess,capacity(s)));
  }
  // A nominal 30% of pre-trade equity can exceed the risk cap after
  // commissions and slippage even at unchanged opening prices. Re-check all
  // holdings and known sectors against projected post-cost marked equity
  // before each purchase. Later purchases may not spoil earlier compliance.
  const exposureFits=(purchase=null,quantity=0,cost=0n)=>{
    const equity=exactEquity-(BigInt(next.cost)-BigInt(book.cost))-cost;
    if(equity<=0n)return false;
    const sectors=new Map();
    for(const symbol of relevant){
      const n=BigInt(next.positions.get(symbol)||0)+(symbol===purchase?BigInt(quantity):0n);
      if(!n)continue;
      const marked=n*BigInt(quotes[symbol].open);
      if(marked*bp>equity*3000n)return false;
      const sector=config.sectors?.get(symbol);
      if(sector){const value=(sectors.get(sector)||0n)+marked;if(value*bp>equity*3000n)return false;sectors.set(sector,value);}
    }
    return true;
  };
  // Keep the existing initial basket sector/count cap even with incomplete exits.
  for(const s of relevant.slice().sort()){
    const current=next.positions.get(s)||0;
    let low=0,high=Math.min(targets.get(s)-current,capacity(s));
    if(high<=0) continue;
    if(!current&&next.positions.size>=10) continue;
    const sector=config.sectors?.get(s);
    if(!current&&sector&&[...next.positions.keys()].filter(key=>config.sectors.get(key)===sector).length>=3) continue;
    while(low<high){
      const mid=low+Math.ceil((high-low)/2), trade=perFill(s,mid);
      if(BigInt(next.cash)-trade.gross-trade.fee>=cashFloor&&exposureFits(s,mid,trade.cost)) low=mid; else high=mid-1;
    }
    apply(s,low);
  }
  const finalExposureFits=exposureFits();
  Object.assign(targetBook,{cash:next.cash,cost:next.cost,notional:next.notional,positions:next.positions,marks:next.marks,fills:next.fills});
  if(!positiveZero&&finalExposureFits&&relevant.every(s=>(next.positions.get(s)||0)===targets.get(s))) return 'filled';
  return next.fills.length===startingFills?'unfilled':'partial';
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
    const shares=(positions.get(symbol)||0n)+BigInt(direction)*BigInt(units);
    if(cash<0n || shares<0n || shares>BigInt(Number.MAX_SAFE_INTEGER)) return false;
    if(shares) positions.set(symbol,shares); else positions.delete(symbol);
  }
  return cash===BigInt(book.cash)&&positions.size===book.positions.size&&
    [...positions].every(([s,n])=>Number.isSafeInteger(book.positions.get(s))&&BigInt(book.positions.get(s))===n);
}
