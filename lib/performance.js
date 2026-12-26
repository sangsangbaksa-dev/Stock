import {universe,isUsEquity} from '../public/us-equities.js';
export {universe};

export const initialCapital = 10000;
export const limits = Object.freeze({positions:10, symbolBps:1000, groupBps:3000, investedBps:8000});
export const feeRate = 0.001;
export const slippageRate = 0.0005;

export const defaultSymbols = ['AAPL','MSFT','NVDA','GOOGL','JPM','UNH','XOM','PG','CAT','AMZN'];
export const groupFor = symbol => Object.hasOwn(universe,symbol) ? universe[symbol] : '기타·미분류';

export function newAccount() {
  return {cash:initialCapital,equity:initialCapital,positions:{},peak:initialCapital,drawdown:0,history:[],fills:[],trades:0,pending:null};
}

export function settleAndMark(previous, series, now) {
  const account = previous ? structuredClone(previous) : newAccount();
  if (!Number.isFinite(account.cash) || account.cash<0 || Object.values(account.positions).some(
    position=>!Number.isFinite(position?.units) || position.units<0)) throw Error('모의 계좌 현금과 보유 수량을 확인하세요.');
  const data = new Map(series.map(item=>[item.symbol,item.bars]));
  // Reapply current policy to orders persisted by older versions.
  const orders = Array.isArray(account.pending?.orders) ? account.pending.orders.filter(order=>
    Number.isInteger(order?.bps) && order.bps>=0 && order.bps<=limits.symbolBps &&
    (order.action==='buy' && isUsEquity(order.symbol) && order.bps>0 ||
     order.action==='sell' && Object.hasOwn(account.positions,order.symbol))) : [];
  const pending = account.pending;
  if (orders.length) {
    const decided = Date.parse(pending.at);
    const expires = decided+24*3600000;
    const symbols = [...new Set([...Object.keys(account.positions),...orders.map(order=>order.symbol)])];
    const common = (data.get(symbols[0]) || []).find(bar=>Date.parse(bar.t)>decided && Date.parse(bar.t)<=Math.min(expires,now.getTime())
      && symbols.every(symbol=>data.get(symbol)?.some(candidate=>candidate.t===bar.t && Number.isFinite(candidate.o) && candidate.o>0)));
    if (common) {
      const prices = new Map(symbols.map(symbol=>[symbol,data.get(symbol).find(bar=>bar.t===common.t).o]));
      applyOrders(account,orders,prices,common.t,pending.at);
      account.pending = null;
    } else if (now.getTime()>expires) {
      account.pending = null;
    }
  } else {
    // Older snapshots may have a whole-account allocation. Only new symbol-level orders can settle.
    account.pending = null;
  }
  let asOf = account.asOf;
  for (const {bars} of series) {
    const t = bars.at(-1)?.t;
    if (t && (!asOf || Date.parse(t)>Date.parse(asOf))) asOf = t;
  }
  for (const [symbol,position] of Object.entries(account.positions)) {
    const last = data.get(symbol)?.at(-1);
    // A partial feed may stop before the last successfully valued bar.
    // Preserve the newer verified mark instead of rewriting P&L/history.
    const markAt = Date.parse(position.at || account.asOf);
    const nextAt = Date.parse(last?.t);
    if (Number.isFinite(last?.c) && last.c>0 && Number.isFinite(nextAt) &&
        (!Number.isFinite(markAt) || nextAt>=markAt)) Object.assign(position,{mark:last.c,at:last.t});
  }
  account.equity = account.cash+Object.values(account.positions).reduce((total,position)=>total+position.units*position.mark,0);
  account.peak = Math.max(account.peak,account.equity);
  account.drawdown = Math.max(account.drawdown,1-account.equity/account.peak);
  if (asOf && (asOf!==account.asOf || account.history.at(-1)?.value!==account.equity)) {
    if (account.history.at(-1)?.t===asOf) account.history.pop();
    account.history = [...account.history,{t:asOf,value:account.equity}].slice(-600);
  }
  account.asOf = asOf;
  return account;
}

function applyOrders(account, orders, prices, at, decisionAt) {
  const value = symbol => (account.positions[symbol]?.units||0)*prices.get(symbol);
  const friction = (1+slippageRate)*(1+feeRate)-1;
  const cashMinimum = (10000-limits.investedBps)/10000;
  const symbolCap = limits.symbolBps/10000;
  const groupCap = limits.groupBps/10000;
  const sorted = [...orders].sort((a,b)=>Number(a.action==='buy')-Number(b.action==='buy'));
  for (const [index,{symbol,action,bps,note,invalidate}] of sorted.entries()) {
    const portfolioSymbols = Object.keys(account.positions);
    const equity = account.cash+portfolioSymbols.reduce((total,item)=>total+value(item),0);
    const desired = equity*bps/10000;
    const price = prices.get(symbol);
    const current = value(symbol);
    let amount = desired-current;
    if (action==='sell') {
      amount = Math.max(-current, Math.min(0,amount));
    } else {
      if (!account.positions[symbol] && portfolioSymbols.length>=limits.positions) continue;
      const group = groupFor(symbol);
      const groupValue = portfolioSymbols.filter(item=>groupFor(item)===group).reduce((total,item)=>total+value(item),0);
      const futureFeeAllowance = (sorted.length-index-1)*symbolCap*equity*friction;
      const equityAfterFutureFees = equity-futureFeeAllowance;
      amount = Math.max(0,Math.min(amount,
        (symbolCap*equityAfterFutureFees-current)/(1+symbolCap*friction),
        (groupCap*equityAfterFutureFees-groupValue)/(1+groupCap*friction),
        (account.cash-cashMinimum*equity)/(1+friction*(1-cashMinimum))));
    }
    if (Math.abs(amount)<0.01) continue;
    const units = amount/price;
    const effectivePrice = price*(units>0?1+slippageRate:1-slippageRate);
    const fee = Math.abs(units)*effectivePrice*feeRate;
    account.cash -= units*effectivePrice+fee;
    const balance = (account.positions[symbol]?.units||0)+units;
    if (balance>1e-10) account.positions[symbol] = {units:balance,mark:price,at};
    else delete account.positions[symbol];
    account.fills.push({symbol,at,side:units>0?'buy':'sell',units:Math.abs(units),price:effectivePrice,fee,decisionAt,targetBps:bps,reason:note,invalidate});
    account.trades++;
  }
  account.fills = account.fills.slice(-30);
}
