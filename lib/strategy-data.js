import {barTimestamp} from './market-bar-time.js';
const nyDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});

function ema(closes, period) {
  if (closes.length<period) return null;
  const seed = closes.slice(0,period).reduce((sum,price)=>sum+price,0)/period;
  const weight = 2/(period+1);
  return Number(closes.slice(period).reduce((mean,price)=>mean+(price-mean)*weight,seed).toFixed(4));
}

function weekOf(day) {
  const date=new Date(day);date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
  return date.toISOString().slice(0,10);
}
export function strategyFacts(series, symbols, now) {
  const today = nyDate.format(now);
  return symbols.map(symbol=>{
    const sessions = new Map(),conflicted=new Set();
    for (const bar of series[symbol] || []) {
      const at=barTimestamp(bar?.t);
      if (at===null || ![bar.o,bar.h,bar.l,bar.c,bar.v].every(Number.isFinite)
        || bar.l<=0 || bar.v<0 || bar.h<Math.max(bar.o,bar.c) || bar.l>Math.min(bar.o,bar.c)) continue;
      const date=nyDate.format(new Date(at));
      if (date>=today || conflicted.has(date)) continue;
      const next={date,o:bar.o,h:bar.h,l:bar.l,c:bar.c,v:bar.v},prior=sessions.get(date);
      if (prior && ['o','h','l','c','v'].some(key=>prior[key]!==next[key])) {sessions.delete(date);conflicted.add(date);}
      else sessions.set(date,next);
    }
    const daily = [...sessions.values()].sort((a,b)=>a.date.localeCompare(b.date));
    const weekly = new Map();
    for (const day of daily) {
      const monday = weekOf(day.date);
      const week = weekly.get(monday);
      if (week) Object.assign(week,{h:Math.max(week.h,day.h),l:Math.min(week.l,day.l),c:day.c,v:week.v+day.v});
      else weekly.set(monday,{...day,date:monday});
    }
    weekly.delete(weekOf(today));
    const conflictedWeeks=new Set([...conflicted].map(weekOf));
    const closes = daily.map(day=>day.c);
    return {symbol,sessions:daily.length,conflictingSessions:[...conflicted].sort(),
      ema10:conflicted.size?null:ema(closes,10),ema20:conflicted.size?null:ema(closes,20),
      daily:daily.slice(-12),weekly:[...weekly.values()].slice(1).filter(week=>!conflictedWeeks.has(week.date)).slice(-8)};
  });
}
