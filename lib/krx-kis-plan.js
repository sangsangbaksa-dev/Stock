// A local cash-equity preview. Never a transport, authorization or trading signal.
import {krxSymbol,validateKrxAllocation} from '../public/krx-result.js';
import {groupKrxSectors} from '../public/krx-industry.js';
import {edgeBufferBps,krxBarMs,validKrxCost} from '../public/trade-case.js';
import {krxSessionBounds} from './krx-feed.js';
import {seoulDay} from './krx-universe.js';

// Rehearsal ceilings only. They cannot be relaxed by a command file, the model or CLI input.
export const kisPreviewLimits=Object.freeze({
  maxOrderKrw:500_000,maxShares:10,maxOrdersPerDay:2,maxDailyKrw:700_000,
  maxPriceMoveBps:50,maxWeightDriftBps:25,maxSnapshotMs:30_000,maxQuoteMs:15_000
});
const int=n=>Number.isSafeInteger(n)&&n>=0;
const positive=n=>int(n)&&n>0;
const abs=n=>n<0n?-n:n;
const ceilDiv=(n,d)=>(n+d-1n)/d;
const bps=10_000n;
const iso=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const positionValue=(price,shares)=>BigInt(price)*BigInt(shares);
const blocked=reason=>({state:'blocked',reason,submission:false});

// Only regular KRX KOSPI/KOSDAQ shares are in scope. ETFs, KONEX and NXT need separate rules.
export function shareTick(won){
  return won<2000?1:won<5000?5:won<20000?10:won<50000?50:won<200000?100:won<500000?500:1000;
}

export function kisPreviewWindow(calendar,now){
  if(!(now instanceof Date)||!Number.isFinite(+now))return 'invalid-clock';
  const day=seoulDay(now);
  if(!calendar||!Object.hasOwn(calendar,day))return 'calendar-unconfirmed';
  if(calendar[day]===undefined)return 'calendar-invalid';
  let session;
  try{session=krxSessionBounds(day,calendar);}catch{return 'calendar-invalid';}
  if(!session)return 'market-closed';
  // Exceptional opening/closing times require a separate operating review.
  if(calendar[day].open!=='09:00'||calendar[day].close!=='15:30')return 'special-session';
  if(+now<session.start+5*60_000||+now>=session.end-20*60_000)return 'outside-window';
  return null;
}

function decisionCheck(d,source,now){
  if(!['synthetic','vts-readonly'].includes(source)||d?.synthetic!==(source==='synthetic'))return 'source-mismatch';
  if(!krxSymbol(d.symbol)||!['KOSPI','KOSDAQ'].includes(d.listingMarket)||
      !int(d.currentBps)||!int(d.targetBps)||d.currentBps>10000||d.targetBps>3000||
      d.targetBps===d.currentBps||d.side!==(d.targetBps>d.currentBps?'buy':'sell')||
      !positive(d.referenceKrw)||!validKrxCost(d.roundTripCostBps)||!positive(d.grossEdgeBps)||d.grossEdgeBps>10000)
    return 'invalid-decision';
  if(![d.quoteAt,d.checkedAt,d.recordedAt,d.expiresAt].every(iso)||
      !(d.quoteAt<=d.checkedAt&&d.checkedAt<=d.recordedAt&&Date.parse(d.recordedAt)<=+now&&
        +now<Date.parse(d.expiresAt)&&+now-Date.parse(d.quoteAt)<krxBarMs)||
      seoulDay(new Date(d.quoteAt))!==seoulDay(now))return 'expired-decision';
  const rows=d.portfolio;
  if(!Array.isArray(rows)||!rows.length||rows.length>20||rows.some(r=>!krxSymbol(r?.symbol)||
      !int(r.currentBps)||r.currentBps>10000)||new Set(rows.map(r=>r.symbol)).size!==rows.length||
      rows.find(r=>r.symbol===d.symbol)?.currentBps!==d.currentBps)return 'invalid-portfolio';
  try{
    validateKrxAllocation(rows.map(r=>({symbol:r.symbol,currentBps:r.currentBps,sector:r.sector,
      sectorCode:r.sectorCode,sectorSource:r.sectorSource,...(r.symbol===d.symbol?{targetBps:d.targetBps}:{})})));
  }catch{return 'allocation-limit';}
  return null;
}

function usableEdge(d,price){
  const drift=BigInt(price)-BigInt(d.referenceKrw);
  const moveBps=Number(ceilDiv(abs(drift)*bps,BigInt(d.referenceKrw)));
  const adverse=(d.side==='buy'?drift>0n:drift<0n)?moveBps:0;
  return {moveBps,budgetBps:d.grossEdgeBps-adverse-edgeBufferBps(d.roundTripCostBps)};
}

function quoteCheck(s,d,now){
  const q=s?.quote;
  if(s?.mode!=='paper'||s.readOnly!==true||s.submission!==false||q?.symbol!==d.symbol||
      q.venue!=='KRX'||q.businessDay!==seoulDay(now)||s.day!==q.businessDay)return 'snapshot-mismatch';
  if(![s.startedAt,s.queriedAt,q.receivedAt,q.minuteAt,q.bookAt].every(iso)||
      !(Date.parse(d.recordedAt)<=Date.parse(s.startedAt)&&s.startedAt<=q.receivedAt&&
        q.receivedAt<=s.queriedAt&&Date.parse(s.queriedAt)<=+now&&
        +now-Date.parse(s.startedAt)<kisPreviewLimits.maxSnapshotMs&&
        +now-Date.parse(q.receivedAt)<=kisPreviewLimits.maxQuoteMs&&
        [q.minuteAt,q.bookAt].every(t=>t<=s.queriedAt&&+now-Date.parse(t)<120_000)))
    return 'stale-snapshot';
  if(q.regularSession!==true||q.halted!==false||q.riskFlagged!==false)return 'market-risk';
  if(![q.lastKrw,q.tickKrw,q.lowerKrw,q.upperKrw].every(positive)||
      q.tickKrw!==shareTick(q.lastKrw)||q.lastKrw%q.tickKrw||
      !(q.lowerKrw<q.lastKrw&&q.lastKrw<q.upperKrw))return 'invalid-price';
  const {moveBps,budgetBps}=usableEdge(d,q.lastKrw);
  if(moveBps>kisPreviewLimits.maxPriceMoveBps)return 'price-moved';
  if(budgetBps<d.roundTripCostBps)return 'edge-consumed';
  const o=s.orders;
  if(!o||![o.totalCount,o.openCount,o.symbolCount,o.symbolOpenCount].every(int)||
      o.openCount>o.totalCount||o.symbolCount>o.totalCount||
      o.symbolOpenCount>Math.min(o.openCount,o.symbolCount))return 'orders-unverified';
  if(o.openCount)return 'open-orders';
  if(o.symbolCount)return 'already-traded';
  // A count alone cannot prove how much of the daily cash limit was spent elsewhere.
  if(o.totalCount)return 'daily-exposure-unverified';
  return null;
}

function matchBook(s,d){
  if(!positive(s.totals?.accountValuationKrw)||
      ![s.totals.depositKrw,s.totals.nextDayDepositKrw,s.totals.settlementDepositKrw,s.totals.securitiesKrw].every(int)||
      !Array.isArray(s.holdings)||s.holdings.length>10)return blocked('invalid-balance');
  const equity=BigInt(s.totals.accountValuationKrw),book=new Map(),price=s.quote.lastKrw;
  let invested=0n;
  for(const h of s.holdings){
    if(!krxSymbol(h?.symbol)||book.has(h.symbol)||!positive(h.shares)||!int(h.sellableShares)||
        h.sellableShares>h.shares||!positive(h.closingRefKrw))return blocked('invalid-balance');
    if(h.symbol===d.symbol&&h.closingRefKrw!==price)return blocked('balance-price-mismatch');
    const value=positionValue(h.closingRefKrw,h.shares);
    invested+=value;
    book.set(h.symbol,{...h,value});
  }
  if(invested>equity)return blocked('cash-only');
  if(invested!==BigInt(s.totals.securitiesKrw)||invested+BigInt(s.totals.settlementDepositKrw)!==equity)
    return blocked('balance-total-mismatch');
  // Even a zero-weight candidate can join a manually labelled sector to a supplier code.
  // Resolve aliases over the exact same rows as the validated allocation.
  const allGroups=groupKrxSectors(d.portfolio);
  const exposed=r=>r.currentBps||r.symbol===d.symbol;
  const portfolio=d.portfolio.filter(exposed);
  if(book.size!==portfolio.filter(r=>r.currentBps>0).length)return blocked('portfolio-mismatch');
  const groups=allGroups.filter((_,i)=>exposed(d.portfolio[i]));
  if(groups.some(g=>!g))return blocked('unknown-industry');
  for(const r of portfolio){
    const h=book.get(r.symbol);
    if(!!h!==(r.currentBps>0))return blocked('portfolio-mismatch');
    if(abs((h?.value??0n)*bps-equity*BigInt(r.currentBps))>equity*BigInt(kisPreviewLimits.maxWeightDriftBps))
      return blocked('weight-drift');
  }
  return {book,groups,portfolio,equity,invested};
}

function canAllocate({book,groups,portfolio,equity,invested},d,s,shares){
  const buy=d.side==='buy',price=s.quote.lastKrw,order=positionValue(price,shares);
  const cost=ceilDiv(order*BigInt(d.roundTripCostBps),bps);
  const after=equity-cost,change=buy?order:-order;
  const cash=BigInt(Math.min(s.totals.depositKrw,s.totals.nextDayDepositKrw,s.totals.settlementDepositKrw));
  if(after<=0n||invested+change<0n||(invested+change)*bps>after*8000n)return false;
  // Never spend unsettled sale proceeds. Apply the entire estimated round trip to the buy.
  if(buy&&(order+cost>BigInt(s.buyingPower.cashKrw)||(cash-order-cost)*bps<after*2000n))return false;
  const sectors=new Map();
  let held=0;
  for(const [i,r] of portfolio.entries()){
    const next=(book.get(r.symbol)?.value??0n)+(r.symbol===d.symbol?change:0n);
    if(next<0n||next*bps>after*3000n)return false;
    if(r.symbol===d.symbol&&(buy?next*bps>after*BigInt(d.targetBps):next*bps<after*BigInt(d.targetBps)))return false;
    if(next>0n)held++;
    const sector=(sectors.get(groups[i])??0n)+next;
    if(sector*bps>after*3000n)return false;
    sectors.set(groups[i],sector);
  }
  return held<=10;
}

// The caller must affirm the stop switch is clear. Never infer that from a missing parameter.
export function planKisPreview({decision:d,snapshot:s,source,calendar,now,stopped}={}){
  if(stopped!==false)return blocked('stop-switch');
  const reason=kisPreviewWindow(calendar,now)||decisionCheck(d,source,now)||quoteCheck(s,d,now);
  if(reason)return blocked(reason);
  const account=matchBook(s,d);
  if(account.state==='blocked')return account;
  const {book,equity}=account,holding=book.get(d.symbol),buy=d.side==='buy';
  const limitKrw=s.quote.lastKrw,power=s.buyingPower;
  if(buy&&(power?.limitKrw!==limitKrw||!int(power.cashKrw)||!int(power.shares)))return blocked('buying-power-unverified');
  const delta=equity*BigInt(d.targetBps)-(holding?.value??0n)*bps;
  if(buy?delta<=0n:delta>=0n)return blocked('target-reached');
  const wanted=Number(abs(delta)/(BigInt(limitKrw)*bps));
  if(!wanted)return blocked('below-one-share');
  let shares=Math.min(wanted,kisPreviewLimits.maxShares,Math.floor(kisPreviewLimits.maxOrderKrw/limitKrw),
    buy?power.shares:holding.sellableShares);
  if(limitKrw>kisPreviewLimits.maxOrderKrw)return blocked('order-limit');
  if(!shares)return blocked(buy?'insufficient-cash':'not-sellable');
  while(shares&&!canAllocate(account,d,s,shares))shares--;
  if(!shares)return blocked(buy?'cash-or-exposure-limit':'exposure-limit');
  const notionalKrw=limitKrw*shares;
  const costReserveKrw=Number(ceilDiv(BigInt(notionalKrw)*BigInt(d.roundTripCostBps),bps));
  // Rounding a fractional won up can consume the entire margin on a tiny order.
  if(notionalKrw*usableEdge(d,limitKrw).budgetBps<costReserveKrw*10000)return blocked('fee-rounding');
  return {state:'preview',source,submission:false,notionalKrw,costReserveKrw,capped:shares<wanted,
    intent:{checkedAt:d.checkedAt,symbol:d.symbol,side:d.side,shares,limitKrw}};
}
