import {barTimestamp} from './market-bar-time.js';
const newYork = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

const seoul = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

export function compareVolume(bars,korean=false) {
  const zone=korean?seoul:newYork;
  const latest = bars.at(-1), latestAt=barTimestamp(latest?.t);
  if (latestAt===null || latestAt%1800000!==0 || !Number.isFinite(latest.v) || latest.v<0) return null;
  const local = zone.format(new Date(latestAt)), day=local.slice(0,10),slot=local.slice(11);
  const samples=new Map(),conflicted=new Set();
  for (const bar of bars.slice(0,-1)) {
    const at=barTimestamp(bar?.t);
    if (at===null || at%1800000!==0 || at>latestAt || !Number.isFinite(bar.v) || bar.v<0) continue;
    const prior=zone.format(new Date(at)),date=prior.slice(0,10);
    if (prior.slice(11)!==slot) continue;
    if (date===day) { if (bar.v!==latest.v) return null; continue; }
    if (conflicted.has(date)) continue;
    if (samples.has(date) && samples.get(date)!==bar.v) {samples.delete(date);conflicted.add(date);}
    else samples.set(date,bar.v);
  }
  const sorted=[...samples.entries()].filter(([,v])=>v>0).sort(([a],[b])=>a.localeCompare(b)).slice(-5).map(([,v])=>v).sort((a,b)=>a-b);
  if (sorted.length<3) return null;
  const midpoint=Math.floor(sorted.length/2);
  const median=sorted.length%2?sorted[midpoint]:(sorted[midpoint-1]+sorted[midpoint])/2;
  return {scope:korean?'네이버증권 국내 30분봉':'Alpaca IEX',slot:local.slice(11),samples:sorted.length,percent:(latest.v/median-1)*100};
}
