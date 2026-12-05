// Pair the displayed AI-side paper book only with the buy-and-hold book from
// the same comparison. Independent/older account snapshots have no attribution.
export function performanceAttribution(comparison,account) {
  const empty={baselineReturn:null,baselinePnl:null,aiDelta:null,aiDeltaPnl:null,appliedRounds:null};
  const ai=comparison?.strategies?.ai, baseline=comparison?.strategies?.equal;
  const {initialCapital,asOf,observations,appliedRounds}=comparison||{};
  if (!ai||account!==ai||!Number.isFinite(initialCapital)||initialCapital<=0||
      !Number.isSafeInteger(observations)||observations<=0||
      !Number.isSafeInteger(appliedRounds)||appliedRounds<0||appliedRounds>observations) return empty;
  const sameLastMark=book=>{
    const last=book?.history?.at(-1);
    return Number.isFinite(Date.parse(asOf))&&last?.t===asOf&&Number.isFinite(book?.equity)&&last.value===book.equity;
  };
  if(!sameLastMark(ai)||!sameLastMark(baseline)) return {...empty,appliedRounds};
  const baselinePnl=baseline.equity-initialCapital;
  let aiDeltaPnl=ai.equity-baseline.equity;
  // With no applied rounds the two books must be identical. Don't assign a
  // contradictory unexplained discrepancy to the model.
  if(appliedRounds===0&&aiDeltaPnl!==0) aiDeltaPnl=null;
  return {baselineReturn:baselinePnl/initialCapital,baselinePnl,
    aiDelta:aiDeltaPnl===null?null:aiDeltaPnl/initialCapital,aiDeltaPnl,appliedRounds};
}

// Classify the evidence shown by the renderer without changing any replay result.
export function paperPerformancePresentation(comparison,book,{now=Date.now()}={}) {
  const krx=comparison?.market==='KRX';
  const openingUnverified=krx&&['pending','unfilled'].includes(comparison.initialStatus);
  const explicitCash=krx&&comparison.initialStatus==='cash';
  const latest=book?.history?.at(-1), stamp=Date.parse(latest?.t), age=now-stamp;
  const canShowValuation=!!book&&!openingUnverified&&Number.isFinite(book.equity)&&
    Number.isFinite(age)&&age>=0&&(!krx||latest.t===comparison.asOf&&latest.value===book.equity);
  const valuationGap=krx&&book?.valuationCurrent===false&&!openingUnverified;
  return {openingUnverified,explicitCash,canShowValuation,valuationGap,
    historical:canShowValuation&&(valuationGap||age>=30*60*1000),
    at:canShowValuation?latest.t:null};
}
