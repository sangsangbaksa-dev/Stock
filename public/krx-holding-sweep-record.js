import {time} from './comparison.js';
import {krxSymbol} from './krx-result.js';
import {maxKrxHoldings} from './krx-sweep.js';
import {krxBarMs} from './trade-case.js';

const routes=new Set(['ordinary','urgent','urgent-pending']);
const reasons=new Set(['목록에서 누락','최신 완료 시세 미확인','완료 일봉 또는 자료 미확인','보유 비중 미확인']);

function validUrgent(row,quoteAt) {
  if(row.route!=='urgent') return false;
  if(row.trigger==='price') return row.newsAt==null;
  const newsAt=time(row.newsAt);
  return row.trigger==='news'&&quoteAt>newsAt&&quoteAt-newsAt<=5400000;
}

// Display only internally consistent metadata in a whole-book local rules file.
// This is not independent proof of the baseline, packet, signals or any model run.
export function normaliseKrxHoldingSweep(report,bodyRows,checkedAt) {
  const sweep=report?.portfolioSweep, alerts=report?.holdingAlerts;
  const at=time(checkedAt), generated=time(report?.generatedAt);
  if(report?.mode!=='observe'||report.scope!==undefined||!(generated-at>=0&&generated-at<krxBarMs)||
     !['configured','paper'].includes(sweep?.source)||alerts?.source!==sweep.source||
     sweep.targetHoldings!==maxKrxHoldings||!Array.isArray(sweep.positions)||!Array.isArray(bodyRows)||
     bodyRows.length<1||bodyRows.length>20||
     !Number.isSafeInteger(sweep.expected)||sweep.expected<0||sweep.expected>maxKrxHoldings||
     sweep.positions.length!==sweep.expected||!Number.isSafeInteger(sweep.verified)||
     sweep.verified<0||sweep.verified>sweep.expected||typeof sweep.complete!=='boolean'||
     sweep.complete&&sweep.verified!==sweep.expected||
     !Array.isArray(alerts.unverified)||alerts.unverified.length!==sweep.expected-sweep.verified||
     !Array.isArray(alerts.verifiedUrgent)||alerts.verifiedUrgent.length>sweep.verified) return null;
  const rows=new Map();
  for(const row of bodyRows) {
    if(!krxSymbol(row?.symbol)||rows.has(row.symbol)) return null;
    rows.set(row.symbol,row);
  }
  const allCash=sweep.allCash===true;
  if(sweep.allCash!==undefined&&(!allCash||!sweep.complete||sweep.source!=='configured'||
     sweep.expected!==0||bodyRows.some(row=>row.currentBps!==0))||
     sweep.complete&&sweep.expected===0&&!allCash) return null;

  const unknownWeights=sweep.source==='configured'?bodyRows.filter(row=>!Number.isSafeInteger(row.currentBps)||row.currentBps<0||row.currentBps>10000).map(row=>row.symbol):[];
  const missing=new Map(), urgent=new Map(), seen=new Set();
  let configuredBps=0;
  for(const position of sweep.positions) {
    const symbol=position?.symbol, row=rows.get(symbol);
    if(!krxSymbol(symbol)||seen.has(symbol)) return null;
    seen.add(symbol);
    if(position.state==='unverified') {
      if(position.route!==null||!reasons.has(position.reason)||
         (position.reason==='목록에서 누락')!==!row) return null;
      missing.set(symbol,position.reason);
    } else {
      if(position.state!=='checked'||!routes.has(position.route)||position.reason!==undefined||!row) return null;
      const quoteAt=time(row.quoteAt);
      if(!(quoteAt<=at&&generated-quoteAt<krxBarMs)||
         sweep.source==='configured'&&!(Number.isSafeInteger(row.currentBps)&&row.currentBps>0&&row.currentBps<=10000)) return null;
      if(sweep.source==='configured') configuredBps+=row.currentBps;
      const confirmed=validUrgent(row,quoteAt);
      if((position.route==='urgent')!==confirmed) return null;
      if(confirmed) urgent.set(symbol,row.trigger);
    }
  }
  if(seen.size-missing.size!==sweep.verified||urgent.size!==alerts.verifiedUrgent.length||
     sweep.complete&&(configuredBps>10000||bodyRows.some(row=>row.currentBps>0&&(sweep.source==='paper'||!seen.has(row.symbol))))) return null;
  const agrees=(list,map,key)=>new Set(list.map(item=>item?.symbol)).size===list.length&&
    list.every(item=>map.has(item?.symbol)&&map.get(item.symbol)===item[key]);
  if(!agrees(alerts.unverified,missing,'reason')||!agrees(alerts.verifiedUrgent,urgent,'trigger')) return null;
  return {source:sweep.source,expected:sweep.expected,verified:sweep.verified,complete:sweep.complete&&!unknownWeights.length,allCash,
    ...(unknownWeights.length?{unknownWeights}:{}),
    unverified:[...missing].map(([symbol,reason])=>({symbol,reason})),
    verifiedUrgent:[...urgent].map(([symbol,trigger])=>({symbol,trigger}))};
}
