// Local calculations only. No transport or model output can authorize a trade here.
import {groupKrxSectors} from '../public/krx-industry.js';
import {planKisPreview} from './krx-kis-plan.js';
import {seoulDay} from './krx-universe.js';

const positive=x=>Number.isSafeInteger(x)&&x>0;
const periods=['daily','weekly','cumulative'];
const block=reason=>({state:'blocked',reason,submission:false});
export function validOrderLimits(plan){
  const l=plan?.stopNewPurchasesKrw;
  return plan?.version===1&&plan.market==='KRX-cash-stocks-only'&&plan.state==='plan-only'&&
    plan.liveOrdersEnabled===false&&[plan.capitalKrw,plan.perStockKrw,plan.perSectorKrw].every(positive)&&
    plan.capitalKrw<=10000000&&plan.perStockKrw<=1000000&&plan.perSectorKrw<=2500000&&
    plan.perStockKrw<=plan.perSectorKrw&&plan.perSectorKrw<=plan.capitalKrw&&
    periods.every(p=>positive(l?.[p]))&&l.daily<=100000&&l.weekly<=500000&&l.cumulative<=1000000&&
    l.daily<=l.weekly&&l.weekly<=l.cumulative;
}

// Net transfers are signed external flows. Reserve costs before testing each boundary.
// All periods must extend to the exact same broker snapshot; never assume missing P&L is zero.
export function checkLossPeriods(plan,snapshot,history,reserve){
  if(!validOrderLimits(plan)||!Number.isSafeInteger(reserve)||reserve<0)return 'invalid-limits';
  const day=snapshot.day,mon=new Date(day+'T00:00:00Z');
  if(!Number.isFinite(+mon)||seoulDay(new Date(snapshot.queriedAt))!==day)return 'invalid-clock';
  mon.setUTCDate(mon.getUTCDate()-(mon.getUTCDay()+6)%7);
  const week=mon.toISOString().slice(0,10);
  for(const period of periods){
    const h=history?.[period];
    if(!h||h.asOf!==snapshot.queriedAt||h.complete!==true||!positive(h.openKrw)||
      !Number.isSafeInteger(h.netInKrw)||!Number.isSafeInteger(h.worstLossKrw)||h.worstLossKrw<0||
      !positive(snapshot.totals?.accountValuationKrw)||
      h.start!==(period==='daily'?day:period==='weekly'?week:'inception')||
      period==='cumulative'&&h.openKrw!==plan.capitalKrw)return 'incomplete-loss-history';
    const limit=BigInt(plan.stopNewPurchasesKrw[period]);
    const loss=BigInt(h.openKrw)+BigInt(h.netInKrw)-BigInt(snapshot.totals.accountValuationKrw);
    if(BigInt(h.worstLossKrw)>=limit||loss+BigInt(reserve)>=limit)return period+'-stop';
  }
  return null;
}

export function reviewCashIntent(input,plan,history){
  if(!validOrderLimits(plan))return block('invalid-limits');
  const result=planKisPreview(input);
  if(result.state!=='preview')return result;
  const {decision:d,snapshot:s}=input;
  if(d.side==='sell')return result;
  const reason=checkLossPeriods(plan,s,history,result.costReserveKrw);
  if(reason)return block(reason);
  const groups=groupKrxSectors(d.portfolio),index=code=>d.portfolio.findIndex(r=>r.symbol===code);
  const target=groups[index(d.symbol)];
  if(!target)return block('unknown-sector');
  let stock=result.notionalKrw,sector=stock,total=stock+result.costReserveKrw;
  for(const h of s.holdings){
    const group=groups[index(h.symbol)],amount=h.shares*h.closingRefKrw;
    if(!group||!positive(amount))return block('unverified-position');
    if(h.symbol===d.symbol)stock+=amount;
    if(group===target)sector+=amount;
    total+=amount;
  }
  if(stock>plan.perStockKrw)return block('stock-limit');
  if(sector>plan.perSectorKrw)return block('sector-limit');
  if(total>plan.capitalKrw)return block('capital-limit');
  return result;
}
