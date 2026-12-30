// Exercise loss stops only against the synthetic account. A single VTS read
// cannot establish an opening value, external cash flows or an intraday peak.
import {planKisPreview} from './krx-kis-plan.js';
import {seoulDay} from './krx-universe.js';

export const syntheticLossLimits=Object.freeze({dailyBps:300,intradayDrawdownBps:500});
const block=reason=>({state:'blocked',reason,submission:false});
const hit=(basis,value,bps)=>(basis-value)*10000n>=basis*BigInt(bps);

export function planSyntheticKisWithLossCheck(input,history){
  if(input?.source!=='synthetic'||input.decision?.synthetic!==true)return block('synthetic-required');
  const preview=planKisPreview(input);
  if(preview.state!=='preview')return preview;
  const invalid=()=>block('loss-history-unverified');
  if(!Array.isArray(history)||history.length<2||history.length>1000)return invalid();
  const {day,totals,queriedAt}=input.snapshot;
  const start=Date.parse(day+'T09:00:00+09:00');
  const last=history.at(-1);
  if(last?.at!==queriedAt||last?.equityKrw!==totals.accountValuationKrw)return invalid();
  let prior=start-1,base,peak=0n,netDeposits=0n;
  for(const [index,point] of history.entries()){
    if(point?.sequence!==index+1||!Number.isSafeInteger(point.equityKrw)||point.equityKrw<=0||
      !Number.isSafeInteger(point.netTransferKrw)||typeof point.at!=='string')return invalid();
    const at=Date.parse(point.at);
    if(!Number.isFinite(at)||new Date(at).toISOString()!==point.at||at<=prior||seoulDay(new Date(at))!==day||
      (!index&&(at!==start||point.netTransferKrw!==0)))return invalid();
    prior=at;
    netDeposits+=BigInt(point.netTransferKrw);
    // Compare in won on the initial capital basis. A deposit cannot hide a
    // loss, nor may a withdrawal be mistaken for one. Recoveries do not reset a stop.
    const adjusted=BigInt(point.equityKrw)-netDeposits;
    if(!index)base=adjusted;
    if(adjusted>peak)peak=adjusted;
    const atRisk=index===history.length-1?adjusted-BigInt(preview.costReserveKrw):adjusted;
    if(hit(base,atRisk,syntheticLossLimits.dailyBps))return block('daily-loss-stop');
    if(hit(peak,atRisk,syntheticLossLimits.intradayDrawdownBps))return block('drawdown-stop');
  }
  return preview;
}
