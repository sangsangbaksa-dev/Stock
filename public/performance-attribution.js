// Replay emits at most one accepted decision per bar (700 bars per import).
// A no-change plan can have zero fills; a partial or multi-name plan is still one decision.
function checkedDecisions(report,ai) {
  const {appliedDecisions:rows,appliedRounds,startedAt,replayThrough}=report;
  const start=Date.parse(startedAt),end=Date.parse(replayThrough);
  if(!Array.isArray(rows)||rows.length!==appliedRounds||rows.length>700||
    !Number.isFinite(start)||!Number.isFinite(end)||start>=end||!Array.isArray(ai.fills))return false;
  const remaining=new Map();let lastDecision=start-1,lastOpen=start-1;
  for(const row of rows){
    const decision=Date.parse(row?.decidedAt),open=Date.parse(row?.appliedAt);
    if(!Number.isFinite(decision)||!Number.isFinite(open)||row.decidedAt!==new Date(decision).toISOString()||
      row.appliedAt!==new Date(open).toISOString()||decision<=lastDecision||
      open<=lastOpen||decision>=open||open>=end||!Number.isSafeInteger(row.fills)||row.fills<0||row.fills>10)return false;
    remaining.set(row.decidedAt+'|'+row.appliedAt,row.fills);lastDecision=decision;lastOpen=open;
  }
  for(const fill of ai.fills){
    if(fill?.reason==='initial')continue;
    const key=fill?.decisionAt+'|'+fill?.at,n=remaining.get(key);
    if(fill?.reason!=='decision'||!(n>0))return false;
    remaining.set(key,n-1);
  }
  return [...remaining.values()].every(n=>n===0);
}
// Pair the displayed AI-side paper book only with the buy-and-hold book from
// the same comparison. Independent/older account snapshots have no attribution.
export function performanceAttribution(comparison,account,{throughLastMark=false}={}) {
  const empty={baselineReturn:null,baselinePnl:null,aiDelta:null,aiDeltaPnl:null,appliedRounds:null};
  const ai=comparison?.strategies?.ai, baseline=comparison?.strategies?.equal;
  const {initialCapital,asOf,observations}=comparison||{};
  let appliedRounds=comparison?.appliedRounds;
  if (!ai||account!==ai||!Number.isFinite(initialCapital)||initialCapital<=0||
      !Number.isSafeInteger(observations)||observations<=0||
      !Number.isSafeInteger(appliedRounds)||appliedRounds<0) return empty;
  const receipts=comparison.market==='KRX'&&Object.hasOwn(comparison,'appliedDecisions');
  if(receipts){
    if(ai.reconciled!==true||baseline&&baseline.reconciled!==true||!checkedDecisions(comparison,ai))return empty;
    if(ai.valuationCurrent!==true||baseline&&baseline.valuationCurrent!==true||comparison.replayThrough!==asOf){
      // A third comparison book may block a shared close while the first two
      // have always held only cash. Their last dated, unchanged value is known.
      const cashOnly=b=>b?.fills?.length===0&&b.cash===initialCapital&&b.equity===initialCapital&&
        b.history?.at(-1)?.t===asOf&&b.history.at(-1).value===initialCapital;
      if(comparison.initialStatus==='cash'&&Date.parse(asOf)<Date.parse(comparison.replayThrough)&&cashOnly(ai)&&cashOnly(baseline))
        return {baselineReturn:0,baselinePnl:0,aiDelta:0,aiDeltaPnl:0,
          appliedRounds:comparison.appliedDecisions.filter(d=>Date.parse(d.appliedAt)<Date.parse(asOf)).length};
      // For dated presentation only, count applications that preceded the last
      // shared close. Later receipts have been checked but cannot affect this mark.
      if(!throughLastMark||ai.valuationCurrent!==false||baseline?.valuationCurrent!==false||
        !(Date.parse(asOf)<Date.parse(comparison.replayThrough)))return empty;
      appliedRounds=comparison.appliedDecisions.filter(d=>Date.parse(d.appliedAt)<Date.parse(asOf)).length;
    }
  }else if(appliedRounds>observations)return empty;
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
