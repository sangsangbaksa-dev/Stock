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
