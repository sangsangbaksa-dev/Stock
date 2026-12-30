import {projectReview} from './astra-review-card.js';
import {validOrderLimits} from './krx-kis-order-risk.js';
import {seoulDay} from './krx-universe.js';
import {submitCash} from './kis-live-cash.js';
import {reconcile} from './kis-cash-fills.js';

export function requireDesk(ok){if(!ok)throw Error('blocked');}
const check=requireDesk;
export function candidate(snapshot,id,now){
  const {view,eligible}=snapshot;
  const data=projectReview(view),row=data.rows.find(r=>r.id===id);
  const day=seoulDay(now),age=+now-Date.parse(data.at),open=Date.parse(day+'T09:00:00+09:00');
  check(day>='2026-12-28'&&age>=0&&age<300000&&now>=open&&now<open+22200000&&
    ![0,6].includes(new Date(open).getUTCDay())&&row?.phase==='candidate'&&/^\d{6}$/.test(row.symbol));
  const {sector,market}=eligible[row.symbol];
  check(sector?.trim()&&['KOSPI','KOSDAQ'].includes(market));
  return {...row,sector,market,day,at:data.at};
}
export async function settle(state,broker,now){
  const order=state.orders.at(-1);
  if(!order||order.fill)return;
  check(order.orderNo);
  order.fill=await reconcile({...broker,order,now});
}
const costs=amount=>Math.ceil(amount/100);
export async function evaluate(state,plan,row,quote){
  check(validOrderLimits(plan)&&!state.orders.some(o=>o.id===row.id||!o.fill));
  let cash=plan.capitalKrw,invested=0,sector=0;
  const positions=new Map();
  for(const o of state.orders){
    const {amount,filled}=o.fill;
    check(Number.isSafeInteger(amount)&&amount>=0&&Number.isSafeInteger(filled)&&filled>=0&&filled<=o.shares);
    const sign=o.side==='buy'?1:-1;
    cash-=sign*amount+costs(amount);
    const n=(positions.get(o.symbol)??0)+sign*filled;
    check(n>=0);positions.set(o.symbol,n);
  }
  const held=positions.get(row.symbol)||0;
  const current=await quote(row.symbol);
  check(current.sector===row.sector&&Math.abs(current.price-row.price)<=row.price*0.01);
  for(const [symbol,n] of positions)if(n){
    const q=symbol===row.symbol?current:await quote(symbol);
    check(q.price>0&&q.sector?.trim());
    invested+=n*q.price;
    if(q.sector===row.sector)sector+=n*q.price;
  }
  const equity=cash+invested,mon=new Date(row.day+'T00:00:00Z');
  mon.setUTCDate(mon.getUTCDate()-(mon.getUTCDay()+6)%7);
  const amount=row.price*row.shares;
  let stop=false;
  for(const [key,start] of Object.entries({daily:row.day,weekly:mon.toISOString().slice(0,10),cumulative:'inception'})){
    if(state.limits[key]?.start!==start)state.limits[key]={start,base:key==='cumulative'?plan.capitalKrw:state.equity,stop:false};
    const h=state.limits[key],loss=h.base-equity,limit=plan.stopNewPurchasesKrw[key];
    check(Number.isSafeInteger(loss));
    if(loss>=limit)h.stop=true;
    if(h.stop||loss+costs(amount)>=limit)stop=true;
  }
  state.equity=equity;
  if(row.side==='sell')return held>=row.shares;
  return !stop&&!held&&amount<=plan.perStockKrw&&sector+amount<=plan.perSectorKrw&&
    invested+amount+costs(amount)<=plan.capitalKrw&&cash>=amount+costs(amount);
}

// No order retries. A durable reservation without a receipt freezes later submissions.
export async function sendOnce({state,row,broker,save,guard}){
  check(!state.orders.some(o=>o.id===row.id||!o.fill));
  let sent=false;
  const request=async req=>{
    if(req.method==='GET')return broker.request(req);
    check(!sent&&req.method==='POST');
    if(row.draft){
      const d=row.draft,p=req.params;
      check(d.id===row.id&&req.tr===d.tr&&p.ORD_DVSN===d.type&&p.EXCG_ID_DVSN_CD===d.venue&&
        p.ORD_QTY===String(d.shares)&&p.PDNO===row.symbol&&p.ORD_UNPR===String(row.price));
    }
    await guard();
    state.orders.push({...row});
    await save(state);
    await guard();
    sent=true;
    return broker.request(req);
  };
  const receipt=await submitCash({...row,account:broker.account,request});
  check(sent);
  state.orders.at(-1).orderNo=receipt.orderNo;
  await save(state);
  return receipt;
}
