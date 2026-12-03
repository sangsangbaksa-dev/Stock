export const initialCapital = 10000;
export const limits = {positions:10, symbolBps:1000, groupBps:3000, investedBps:8000};
export const feeRate = 0.001;
export const slippageRate = 0.0005;

export const universe = {
  AAPL:'기술',MSFT:'기술',NVDA:'기술',GOOGL:'커뮤니케이션',META:'커뮤니케이션',
  JPM:'금융',V:'금융',UNH:'헬스케어',JNJ:'헬스케어',XOM:'에너지',CVX:'에너지',
  PG:'필수소비재',WMT:'필수소비재',COST:'필수소비재',CAT:'산업재',UNP:'산업재',
  AMZN:'임의소비재',HD:'임의소비재',NEE:'유틸리티',LIN:'소재'
};

export const defaultSymbols = ['AAPL','MSFT','NVDA','GOOGL','JPM','UNH','XOM','PG','CAT','AMZN'];
export const groupFor = symbol => Object.hasOwn(universe,symbol) ? universe[symbol] : '기타·미분류';

export function newAccount() {
  return {cash:initialCapital,equity:initialCapital,positions:{},peak:initialCapital,drawdown:0,history:[],fills:[],trades:0,pending:null};
}

export function settleAndMark(previous, series, now) {
  const account = previous ? structuredClone(previous) : newAccount();
  const data = new Map(series.map(item=>[item.symbol,item.bars]));
  const pending = account.pending;
  if (pending?.orders?.length) {
    const decided = Date.parse(pending.at);
    const expires = decided+24*3600000;
    const symbols = [...new Set([...Object.keys(account.positions),...pending.orders.map(order=>order.symbol)])];
    const common = (data.get(symbols[0]) || []).find(bar=>Date.parse(bar.t)>decided && Date.parse(bar.t)<=expires
      && symbols.every(symbol=>data.get(symbol)?.some(candidate=>candidate.t===bar.t)));
    if (common) {
      const prices = new Map(symbols.map(symbol=>[symbol,data.get(symbol).find(bar=>bar.t===common.t).o]));
      applyOrders(account,pending.orders,prices,common.t,pending.at);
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
    if (t && (!asOf || t>asOf)) asOf = t;
  }
  for (const [symbol,position] of Object.entries(account.positions)) {
    const last = data.get(symbol)?.at(-1);
    if (last) Object.assign(position,{mark:last.c,at:last.t});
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
    if (balance>1e-10) account.positions[symbol] = {units:balance,mark:price};
    else delete account.positions[symbol];
    account.fills.push({symbol,at,side:units>0?'buy':'sell',units:Math.abs(units),price:effectivePrice,fee,decisionAt,targetBps:bps,reason:note,invalidate});
    account.trades++;
  }
  account.fills = account.fills.slice(-30);
}
