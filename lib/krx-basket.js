import {krxEntryStatus,seoulDay} from './krx-universe.js';
import {hasRecentDailySessions,previousHistorySession} from './krx-history-window.js';
import {cleanIndustryLabel,groupKrxSectors} from '../public/krx-industry.js';

const positive=n=>Number.isFinite(n) && n>0;
// Fixed hypothetical account; this cap is a screening heuristic, not execution capacity.
const paperCapacity=Object.freeze({referenceKrw:50_000_000,weightBps:800,maxDailyParticipationBps:100});
const minimumTurnover=paperCapacity.referenceKrw*paperCapacity.weightBps/paperCapacity.maxDailyParticipationBps;
function riskStatistics(bars,previous,calendar) {
  const history=Array.isArray(bars) && bars.slice(-20);
  if (!history || !hasRecentDailySessions(history,previous,calendar) || new Set(history.map(b=>b.date)).size!==history.length ||
      history.some(b=>!positive(b.c) || !positive(b.v) || !/^\d{8}$/.test(b.date)) ||
      history.some((b,i)=>i>0 && b.date<=history[i-1].date)) return null;
  const ret=history.slice(1).map((b,i)=>Math.log(b.c/history[i].c));
  const mean=ret.reduce((a,b)=>a+b,0)/ret.length;
  const vol=Math.sqrt(ret.reduce((sum,r)=>sum+(r-mean)**2,0)/(ret.length-1));
  const turnover=history.map(b=>b.c*b.v).sort((a,b)=>a-b);
  const median=(turnover[9]+turnover[10])/2;
  return Number.isFinite(vol)&&Number.isFinite(median)?{vol,turnover:median}:null;
}

// A read-only equal-weight paper reference, not an executable allocation or a return forecast.
export function paperBasket(packet,{calendar={}}={}) {
  const at=Date.parse(packet.draft.checkedAt),expected=Number.isFinite(at)?previousHistorySession(seoulDay(new Date(at)),calendar):null;
  const previous=packet.historyQuality&&Object.hasOwn(packet.historyQuality,'previousTradingDay')?
    packet.historyQuality.previousTradingDay===expected?expected:null:expected;
  const issues=new Set((packet.issues||[]).map(row=>row.symbol));
  const seen=new Set();
  const diff=[];
  let liquidityExcluded=0;
  const sectorGroups=groupKrxSectors(packet.draft.rows);
  for (const [index,row] of packet.draft.rows.entries()) {
    const sector=cleanIndustryLabel(row.sector)?.toLowerCase(),sectorGroup=sectorGroups[index];
    if (krxEntryStatus(packet,row).status!=='clear' || seen.has(row.symbol) || issues.has(row.symbol) || !row.quoteAt ||
        !sector || !sectorGroup || sector.length>100) continue;
    seen.add(row.symbol);
    const histories=packet.daily.filter(d=>d.symbol===row.symbol);
    const stats=histories.length===1?riskStatistics(histories[0].bars,previous,calendar):null;
    if (!stats) continue;
    if (!Number.isFinite(stats.turnover) || stats.turnover<minimumTurnover) {
      liquidityExcluded++;
      continue;
    }
    const cap=packet.marketCapEok?.[row.symbol];
    diff.push({symbol:row.symbol,sector,sectorGroup,...stats,...(positive(cap)?{marketCapEok:cap}:{})});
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
    if ((counts.get(row.sectorGroup)||0)>=3) continue;
    counts.set(row.sectorGroup,(counts.get(row.sectorGroup)||0)+1);
    const {sectorGroup,...holding}=row;
    selected.push({...holding,paperBps:paperCapacity.weightBps});
  }
  return {type:'equal-weight-paper-reference',ranking:'market-cap-then-turnover',targetHoldings:10,eligible:diff.length,
    capacity:{...paperCapacity,minimumDailyTurnoverKrw:minimumTurnover,liquidityExcluded},
    holdings:selected,cashBps:10000-selected.length*paperCapacity.weightBps};
}
