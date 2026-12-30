// Strictly simulated cash account; no network, broker credentials or outbound orders.
import {validOrderLimits} from './krx-kis-order-risk.js';
import {seoulDay} from './krx-universe.js';
import {features,model,validateActions} from './stock-astra-review.js';
const check=ok=>{if(!ok)throw Error('invalid simulation');};
const money=x=>Number.isSafeInteger(x)&&x>=0;
const fee=value=>Math.ceil(value/1000);
export function newSimulation(plan){
  check(validOrderLimits(plan));
  return {version:1,simulation:true,capital:plan.capitalKrw,cash:plan.capitalKrw,equity:plan.capitalKrw,
    units:{},pending:{},fills:[],at:null,limits:{}};
}
export function simulate(previous,plan,quotes,weights,signal,at){
  const b=structuredClone(previous),ms=Date.parse(at),prior=Date.parse(b.at);
  check(validOrderLimits(plan)&&b.simulation===true&&b.version===1&&b.capital===plan.capitalKrw&&money(b.cash)&&
    money(b.equity)&&new Date(ms).toISOString()===at&&(!b.at||ms>prior)&&signal.model===model);
  const day=seoulDay(new Date(ms)),monday=new Date(day+'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const periods={daily:day,weekly:monday.toISOString().slice(0,10),cumulative:'inception'};
  for(const [key,start] of Object.entries(periods)){
    if(b.limits[key]?.start!==start)b.limits[key]={start,base:key==='cumulative'?b.capital:b.equity,stopped:false};
    check(money(b.limits[key].base));
  }
  const symbols=[...new Set([...Object.keys(weights),...Object.keys(b.units)])].sort();
  check(symbols.length>0&&Object.keys(signal.decisions).length===symbols.length&&Object.keys(weights).length<=10);
  validateActions(features(quotes,weights,b.units),{actions:symbols.map(s=>signal.decisions[s])});
  const sectors=new Map();
  let equity=b.cash,invested=0;
  for(const s of symbols){
    const q=quotes[s],n=b.units[s]??0;
    check(/^[0-9A-Z]{6}$/.test(s)&&money(n)&&q.sector?.trim()&&q.price>0&&money(q.price*n));
    const amount=q.price*n;
    equity+=amount;invested+=amount;
    sectors.set(q.sector,(sectors.get(q.sector)??0)+amount);
  }
  check(money(equity));
  function stopped(reserve=0){
    let halt=false;
    for(const [key,h] of Object.entries(b.limits)){
      const loss=h.base-equity,limit=plan.stopNewPurchasesKrw[key];
      if(loss>=limit)h.stopped=true;
      if(h.stopped||loss+reserve>=limit)halt=true;
    }
    return halt;
  }
  stopped();
  const confirm=b.at&&ms-prior>=1200000&&ms-prior<=2400000&&seoulDay(new Date(prior))===day;
  const pending={},targetValue=Math.floor(Math.min(equity,b.capital)*0.08);
  for(const side of ['sell','buy'])for(const symbol of symbols){
    if(signal.decisions[symbol]!==side)continue;
    if(b.fills.some(f=>f.symbol===symbol&&f.side!==side&&seoulDay(new Date(f.at))===day))continue;
    const {price,sector}=quotes[symbol],buy=side==='buy';
    const available=Math.min(targetValue,plan.perStockKrw,
      plan.perSectorKrw-sectors.get(sector),b.capital-invested,b.cash);
    let shares=buy?Math.floor(available/price):b.units[symbol];
    if(buy&&Object.keys(b.units).length>=10)continue;
    if(buy&&shares>0&&shares*price+fee(shares*price)>b.cash)shares--;
    if(!(shares>0))continue;
    const last=b.pending[symbol],match=confirm&&last?.side===side;
    if(match){check(money(last.shares)&&last.shares>0);shares=Math.min(last.shares,shares);}
    const amount=shares*price,cost=fee(amount);
    if(buy&&stopped(cost))continue;
    if(!match){pending[symbol]={side,shares};continue;}
    const change=buy?shares:-shares;
    b.cash-=change*price+cost;equity-=cost;invested+=change*price;
    b.units[symbol]=(b.units[symbol]??0)+change;
    if(!b.units[symbol])delete b.units[symbol];
    sectors.set(sector,sectors.get(sector)+change*price);
    check(money(b.cash)&&money(equity)&&equity===b.cash+invested);
    b.fills.push({symbol,side,shares,price,fee:cost,at});
    stopped();
  }
  return {...b,at,equity,pending,signal};
}
