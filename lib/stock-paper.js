import {paperBasket} from './krx-basket.js';
import {krxEntryPolicy,seoulDay} from './krx-universe.js';

export const initialCash=50_000_000;
// 계속 들고 갈 종목은 목표에서 자산의 1%p 넘게 벌어졌을 때만 다시 맞춘다(docs/rebalance-band.md).
// 신규 편입과 바스켓 이탈 매도에는 적용하지 않는다.
export const rebalanceBandBps=100;
export const emptyBook=()=>({cash:initialCash,units:{},fills:[],pending:{},at:null});
const fee=n=>Math.ceil(n/1000);
export function targets(list,quotes,dates,at){
  const day=seoulDay(new Date(at)),rows=[],daily=[],entryEligibility={};
  for(const r of list){
    const {symbol,market,group,entryBlock,marketCapEok}=r,q=quotes[symbol];
    if(!q||!q.sector||q.bars.length<20)throw Error('incomplete sample');
    rows.push({symbol,sector:q.sector,listingMarket:market,quoteAt:at,marketCapEok});
    daily.push({symbol,bars:q.bars});
    entryEligibility[symbol]={policy:krxEntryPolicy,market,group,day,block:entryBlock};
  }
  const marketCapEok=Object.fromEntries(rows.map(r=>[r.symbol,r.marketCapEok]));
  const basket=paperBasket({draft:{checkedAt:at,rows},daily,marketCapEok,entryEligibility,universe:{dates}});
  if(!basket.holdings.length)throw Error('no eligible basket');
  return Object.fromEntries(basket.holdings.map(h=>[h.symbol,h.paperBps]));
}

// All fills are local simulations at the next observed price. No broker order IDs.
export function advance(book,weights,quotes,at){
  const b=structuredClone(book),ms=Date.parse(at),last=Date.parse(b.at);
  if(!Number.isFinite(ms)||b.at&&!(ms>last))throw Error('clock');
  const symbols=[...new Set([...Object.keys(b.units),...Object.keys(weights)])];
  let value=b.cash;
  if(!Number.isSafeInteger(value)||value<0)throw Error('cash');
  for(const s of symbols){
    const p=quotes[s]?.price,n=b.units[s]??0;
    if(!Number.isSafeInteger(p)||p<=0||!Number.isSafeInteger(n)||n<0||![undefined,800].includes(weights[s]))throw Error('quote');
    value+=p*n;
  }
  if(!Number.isSafeInteger(value)||Object.keys(weights).length>10||!Object.keys(weights).length)throw Error('allocation');
  const next={};
  const orders=symbols.map(symbol=>{
    const held=b.units[symbol]??0,price=quotes[symbol].price;
    let delta=Math.floor(value*(weights[symbol]??0)/10000/price)-held;
    if(held&&weights[symbol]&&Math.abs(delta)*price*10000<rebalanceBandBps*value)delta=0;
    return {symbol,delta,price};
  }).sort((a,b)=>a.delta-b.delta);
  for(const {symbol,delta,price} of orders){
    if(!delta)continue;
    const prior=b.pending[symbol],sign=Math.sign(delta);
    if(b.fills.some(f=>f.symbol===symbol&&f.side!==(sign===1?'buy':'sell')&&seoulDay(new Date(f.at))===seoulDay(new Date(ms))))continue;
    if(!prior||Math.sign(prior)!==sign||ms-last>40*60000||ms-last<20*60000||
      seoulDay(new Date(last))!==seoulDay(new Date(ms))){next[symbol]=delta;continue;}
    const shares=Math.min(Math.abs(prior),Math.abs(delta)),amount=price*shares;
    const cash=b.cash-sign*amount-fee(amount);
    if(cash<0)continue;
    b.cash=cash;
    b.units[symbol]=(b.units[symbol]??0)+sign*shares;
    if(!b.units[symbol])delete b.units[symbol];
    b.fills.push({symbol,side:sign===1?'buy':'sell',shares,at,price,fee:fee(amount)});
  }
  b.pending=next;b.at=at;
  return b;
}

export function summary(book,quotes){
  let total=book.cash;
  const positions=Object.entries(book.units).map(([symbol,shares])=>{
    total+=quotes[symbol].price*shares;
    return {symbol,shares,name:quotes[symbol].name};
  });
  return {kind:'stock-paper',version:1,status:'active',at:book.at,positions,
    pending:Object.keys(book.pending).length,returnBps:Math.round((total/initialCash-1)*10000),
    fills:book.fills.slice(-20).reverse().map(({symbol,shares,side,at})=>({symbol,shares,side,at}))};
}
