// Offline observational test windows, not a strategy or fill simulation.
// Every ticker is measured against the same fixed holdout date grid.
import {krxPaperPrice,krxPaperRate,usableKrxOpen} from './krx-paper-execution.js';
import {krxSymbol} from './krx-result.js';

export const krxTickerWindowTarget=100;
const isoDate=date=>{
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
  const value=Date.parse(date+'T00:00:00Z');
  return Number.isFinite(value)&&new Date(value).toISOString().slice(0,10)===date;
};
const record=value=>value&&typeof value==='object'&&!Array.isArray(value);
const BPS=10000;
const costStressMultiplier=2;
const proportionalNetBps=(quote,fee,slip,tax,m=1)=>{
  // Same assumed percentage cost structure as buying and selling, but without
  // share counts, tick/fee rounding, a closing auction fill or total returns.
  const buy=quote.open*((BPS+slip*m)*(BPS+fee*m));
  const sell=quote.close*((BPS-slip*m)*(BPS-(fee+tax)*m));
  return (sell-buy)/buy*BPS;
};
function median(values){
  values.sort((a,b)=>a-b);
  const m=Math.floor(values.length/2);
  return values.length%2?values[m]:(values[m-1]+values[m])/2;
}


/**
 * Takes chronological sessions and the holdout cutoff from research validation.
 * Pre-cutoff dates supply at most the previous close, never outcomes. The same
 * 100 most recent holdout dates are chosen for all symbols before inspecting
 * quotes. A one-session opening-to-closing window cannot overlap another day.
 */
export function krxTickerWindowCoverage({sessions,cutoff,feeBps,slippageBps}={}){
  if(!Array.isArray(sessions)||!Number.isSafeInteger(cutoff)||cutoff<1||cutoff>sessions.length)
    throw Error('ticker-window-cutoff');
  const counts=new Map(),feeAndSlippageKnown=krxPaperRate(feeBps)&&krxPaperRate(slippageBps);
  let lastDate='';
  for(const row of sessions){
    if(!isoDate(row?.date)||row.date<=lastDate||!record(row.universe)||!record(row.quotes))
      throw Error('ticker-window-calendar');
    lastDate=row.date;
    for(const symbol of Object.keys(row.universe)){
      if(!krxSymbol(symbol))throw Error('ticker-window-symbol');
      if(!counts.has(symbol))counts.set(symbol,{eligibleWindows:0,measured:0,grossSum:0});
    }
  }
  const start=Math.max(cutoff,sessions.length-krxTickerWindowTarget);
  const dates=sessions.slice(start).map(row=>row.date);
  const scheduled=dates.length;
  for(let i=start;i<sessions.length;i++){
    const signal=sessions[i-1],outcome=sessions[i];
    for(const [symbol,member] of Object.entries(signal.universe)){
      if(member?.state!=='eligible')continue;
      const count=counts.get(symbol);
      count.eligibleWindows++;
      const before=signal.quotes[symbol],quote=outcome.quotes[symbol];
      if(outcome.universe[symbol]?.state!=='eligible'||before?.halted!==false||
        before.corporateAction!==false||!krxPaperPrice(before.signalClose)||
        !usableKrxOpen(quote)||!krxPaperPrice(quote.close))continue;
      const gross=(quote.close-quote.open)/quote.open*BPS;
      count.measured++;count.grossSum+=gross;
      const tax=outcome.universe[symbol].sellTaxBps;
      if(!feeAndSlippageKnown||!krxPaperRate(tax))continue;
      const net=proportionalNetBps(quote,feeBps,slippageBps,tax);
      const cost=count.cost??={values:[],grossSum:0,netSum:0,net2xSum:0,positive:0};
      cost.values.push(net);cost.grossSum+=gross;cost.netSum+=net;
      cost.net2xSum+=proportionalNetBps(quote,feeBps,slippageBps,tax,costStressMultiplier);
      if(net>0)cost.positive++;
    }
  }
  const rows=[...counts.keys()].sort().map(symbol=>{
    const {measured,eligibleWindows,grossSum,cost}=counts.get(symbol);
    const costKnown=cost?.values.length??0;
    return {symbol,eligibleWindows,measured,missing:scheduled-measured,targetShortfall:krxTickerWindowTarget-measured,
      meanGrossBps:measured?grossSum/measured:null,costKnown,
      meanCostMatchedGrossBps:costKnown?cost.grossSum/costKnown:null,
      meanNetBps:costKnown?cost.netSum/costKnown:null,meanNet2xBps:costKnown?cost.net2xSum/costKnown:null,
      medianNetBps:costKnown?median(cost.values):null,netPositiveCount:costKnown?cost.positive:null,
      netPositiveRate:costKnown?cost.positive/costKnown:null};
  });
  return {kind:'paper-ticker-window-coverage',basis:'next-open-to-same-session-close',costBasis:'proportional-round-trip-assumption',costStressMultiplier,
    target:krxTickerWindowTarget,windowSessions:1,scheduled,shortfall:krxTickerWindowTarget-scheduled,
    firstDate:dates[0]??null,lastDate:dates.at(-1)??null,dates,
    tickerCount:rows.length,reachedTarget:rows.filter(row=>row.measured===krxTickerWindowTarget).length,rows};
}
