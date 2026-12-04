import {observedKrxDecline,validKrxPositions} from '../public/krx-sweep.js';

const bps=value=>Number.isInteger(value)&&value>=0&&value<=10000;
const verifiedSector=row=>row?.sectorSource==='KRX KIND'&&typeof row.sector==='string'&&row.sector.trim()
  ?row.sector.normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase():null;
const precision=value=>Math.round(value*1000)/1000;

// Call only after verifying the complete portfolio sweep and matching the installed roster.
// Expose weights and relative observations, never account numbers, values, source names, or the full holding roster.
export function krxUrgentContext(packet,fact) {
  const baseline=packet.portfolioBaseline;
  const rows=new Map(packet.draft.rows.map(row=>[row.symbol,row]));
  const row=rows.get(fact.symbol);
  const source=baseline.source;
  const positions=source==='configured'?Object.fromEntries(baseline.symbols.map(symbol=>[symbol,rows.get(symbol)?.currentBps])):
    Object.fromEntries(packet.paperBasket?.holdings?.map(({symbol,paperBps})=>[symbol,paperBps])??[]);
  const known=Object.keys(positions).length===baseline.symbols.length&&
    baseline.symbols.every(symbol=>bps(positions[symbol])&&positions[symbol]>0)&&validKrxPositions(positions);
  const positionBps=known ? positions[fact.symbol]??0 : null;
  const observedDecline=observedKrxDecline(row,fact);
  const observedDeclineBps=observedDecline===null?null:precision(observedDecline*10000);
  const portfolioLossContributionBps=positionBps===null||observedDecline===null?null:precision(positionBps*observedDecline);
  const sector=verifiedSector(row);
  const sectorConcentrationBps=known&&sector&&baseline.symbols.every(symbol=>verifiedSector(rows.get(symbol)))?
    baseline.symbols.reduce((total,symbol)=>total+(verifiedSector(rows.get(symbol))===sector?positions[symbol]:0),0):null;
  return {basis:source==='configured'?'installed-weights':'reference-paper-weights',positionBps,observedDeclineBps,
    portfolioLossContributionBps,...(sectorConcentrationBps===null?{}:{sectorConcentrationBps})};
}
