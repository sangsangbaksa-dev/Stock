import {sectorKey} from '../public/krx-result.js';

const positive=n=>Number.isFinite(n) && n>0;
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
  for (const row of packet.draft.rows) {
    if (seen.has(row.symbol) || issues.has(row.symbol) || !row.quoteAt ||
        typeof row.sector!=='string' || !row.sector.trim()) continue;
    seen.add(row.symbol);
    const stats=riskStatistics(packet.daily.find(d=>d.symbol===row.symbol)?.bars);
    if (stats) diff.push({symbol:row.symbol,sector:sectorKey(row.sector),...stats});
  }
  const selected=[],counts=new Map();
  diff.sort((a,b)=>b.turnover-a.turnover || a.vol-b.vol || a.symbol.localeCompare(b.symbol));
  for (const row of diff) {
    if (selected.length>=10) break;
    if ((counts.get(row.sector)||0)>=3) continue;
    counts.set(row.sector,(counts.get(row.sector)||0)+1);
    selected.push({...row,paperBps:800});
  }
  return {type:'equal-weight-paper-reference',targetHoldings:10,eligible:diff.length,
    holdings:selected,cashBps:10000-selected.length*800};
}
