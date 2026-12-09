import {krxEntryStatus} from './krx-universe.js';
import {cleanIndustryLabel} from '../public/krx-industry.js';

const positive=n=>Number.isFinite(n) && n>0;
// Fixed hypothetical account; this cap is a screening heuristic, not execution capacity.
const paperCapacity=Object.freeze({referenceKrw:50_000_000,weightBps:800,maxDailyParticipationBps:100});
const minimumTurnover=paperCapacity.referenceKrw*paperCapacity.weightBps/paperCapacity.maxDailyParticipationBps;
function riskStatistics(bars) {
  const history=Array.isArray(bars) && bars.slice(-20);
  if (!history || history.length<20 || new Set(history.map(b=>b.date)).size!==history.length ||
      history.some(b=>!positive(b.c) || !positive(b.v) || !/^\d{8}$/.test(b.date)) ||
      history.some((b,i)=>i>0 && b.date<=history[i-1].date)) return null;
  const ret=history.slice(1).map((b,i)=>Math.log(b.c/history[i].c));
  const mean=ret.reduce((a,b)=>a+b,0)/ret.length;
  const vol=Math.sqrt(ret.reduce((sum,r)=>sum+(r-mean)**2,0)/(ret.length-1));
  const turnover=history.map(b=>b.c*b.v).sort((a,b)=>a-b);
  return {vol,turnover:(turnover[9]+turnover[10])/2};
}

// A read-only equal-weight paper reference, not an executable allocation or a return forecast.
export function paperBasket(packet) {
  const issues=new Set((packet.issues||[]).map(row=>row.symbol));
  const seen=new Set();
  const diff=[];
  let liquidityExcluded=0;
  for (const row of packet.draft.rows) {
    const sector=cleanIndustryLabel(row.sector)?.toLowerCase();
    if ((packet.entryEligibility && krxEntryStatus(packet,row).status!=='clear') || seen.has(row.symbol) || issues.has(row.symbol) || !row.quoteAt ||
        !sector || sector.length>100) continue;
    seen.add(row.symbol);
    const stats=riskStatistics(packet.daily.find(d=>d.symbol===row.symbol)?.bars);
    if (!stats) continue;
    if (!Number.isFinite(stats.turnover) || stats.turnover<minimumTurnover) {
      liquidityExcluded++;
      continue;
    }
    const cap=packet.marketCapEok?.[row.symbol];
    diff.push({symbol:row.symbol,sector,...stats,...(positive(cap)?{marketCapEok:cap}:{})});
  }
  const selected=[],counts=new Map();
  // Largest companies first; turnover only breaks ties or orders rows without a cap.
  // 2013-2026 KRX replay: turnover-ranked ten -1.7%/yr, MDD -74%, 6.7x turnover;
  // cap-ranked ten +4.1%/yr, MDD -41%, 1.8x. Not significant after deflation (docs/krx-event-guard.md).
  const capOf=row=>row.marketCapEok??null;
  diff.sort((a,b)=>(capOf(a)===null)-(capOf(b)===null) || (capOf(b)??0)-(capOf(a)??0) ||
    b.turnover-a.turnover || a.vol-b.vol || a.symbol.localeCompare(b.symbol));
  for (const row of diff) {
    if (selected.length>=10) break;
    if ((counts.get(row.sector)||0)>=3) continue;
    counts.set(row.sector,(counts.get(row.sector)||0)+1);
    selected.push({...row,paperBps:paperCapacity.weightBps});
  }
  return {type:'equal-weight-paper-reference',ranking:'market-cap-then-turnover',targetHoldings:10,eligible:diff.length,
    capacity:{...paperCapacity,minimumDailyTurnoverKrw:minimumTurnover,liquidityExcluded},
    holdings:selected,cashBps:10000-selected.length*paperCapacity.weightBps};
}
