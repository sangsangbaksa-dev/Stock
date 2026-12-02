const nyDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});

function ema(closes, period) {
  if (closes.length<period) return null;
  const seed = closes.slice(0,period).reduce((sum,price)=>sum+price,0)/period;
  const weight = 2/(period+1);
  return Number(closes.slice(period).reduce((mean,price)=>mean+(price-mean)*weight,seed).toFixed(4));
}

export function strategyFacts(series, symbols, now) {
  const today = nyDate.format(now);
  return symbols.map(symbol=>{
    const sessions = new Map();
    for (const bar of series[symbol] || []) {
      if (!Number.isFinite(Date.parse(bar.t)) || ![bar.o,bar.h,bar.l,bar.c,bar.v].every(Number.isFinite)
        || bar.l<=0 || bar.v<0 || bar.h<Math.max(bar.o,bar.c) || bar.l>Math.min(bar.o,bar.c)) continue;
      const date = nyDate.format(new Date(bar.t));
      if (date<today) sessions.set(date,{date,o:bar.o,h:bar.h,l:bar.l,c:bar.c,v:bar.v});
    }
    const daily = [...sessions.values()].sort((a,b)=>a.date.localeCompare(b.date));
    const weekly = new Map();
    for (const day of daily) {
      const date = new Date(day.date);
      date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
      const monday = date.toISOString().slice(0,10);
      const week = weekly.get(monday);
      if (week) Object.assign(week,{h:Math.max(week.h,day.h),l:Math.min(week.l,day.l),c:day.c,v:week.v+day.v});
      else weekly.set(monday,{...day,date:monday});
    }
    const currentWeek = new Date(today);
    currentWeek.setUTCDate(currentWeek.getUTCDate()-(currentWeek.getUTCDay()+6)%7);
    weekly.delete(currentWeek.toISOString().slice(0,10));
    const closes = daily.map(day=>day.c);
    return {symbol,sessions:daily.length,ema10:ema(closes,10),ema20:ema(closes,20),
      daily:daily.slice(-12),weekly:[...weekly.values()].slice(1).slice(-8)};
  });
}
