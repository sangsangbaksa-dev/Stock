import {krxBudgetCaps,krxSlotCaps,usageMaxAgeMs,usageRemeasureWaitMs} from './krx-budget.js';
const offset=9*3600000,halfHour=1800000;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===keys.length&&keys.every(key=>Object.hasOwn(v,key));
const stateSet=new Set(['normal','reduced','urgent-only','rules-only','unknown']);
const stamp=/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const parse=value=>{
  if(typeof value!=='string'||!stamp.test(value))return NaN;
  const at=Date.parse(value);
  return Number.isFinite(at)&&new Date(at).toISOString()===value?at:NaN;
};
export const krxBudgetReceiptTime=at=>({
  date:new Date(at+offset).toISOString().slice(0,10),
  slotAt:new Date(Math.floor(at/halfHour)*halfHour).toISOString(),
});
const counter=(value,cap)=>{
  if(!exact(value,['ordinary','urgent'])||!Number.isInteger(value.ordinary)||!Number.isInteger(value.urgent)||
    value.ordinary<0||value.urgent<0||value.ordinary>cap.full||value.urgent>cap.urgent)throw invalid();
  return {ordinary:value.ordinary,urgent:value.urgent};
};
const invalid=()=>Error('로컬 검토권 기록 형식이 아닙니다.');
export function parseKrxObservationBudgetReceipt(value,{now=Date.now()}={}){
  if(!exact(value,['version','kind','market','scope','readAt','day','slotAt','usageRecordAt','guardState','counts'])||
    value.version!==1||value.kind!=='krx-observation-budget-receipt'||value.market!=='KRX'||
    value.scope!=='local-reservations'||!stateSet.has(value.guardState)||!Number.isFinite(+now))throw invalid();
  const at=parse(value.readAt);
  if(!Number.isFinite(at)||at>+now+300000)throw invalid();
  const {date,slotAt}=krxBudgetReceiptTime(at);
  if(value.day!==date||value.slotAt!==slotAt)throw invalid();
  if(value.usageRecordAt!==null){
    const m=parse(value.usageRecordAt);
    if(!Number.isFinite(m)||m>at||krxBudgetReceiptTime(m).date!==date)throw invalid();
  }
  if(value.counts===null){
    if(value.guardState!=='unknown'||value.usageRecordAt!==null)throw invalid();
    return {...value,counts:null};
  }
  if(!exact(value.counts,['dayAutomatic','slotAll','slotAutomatic'])||
    (['normal','reduced','urgent-only'].includes(value.guardState)&&value.usageRecordAt===null))throw invalid();
  const dayAutomatic=counter(value.counts.dayAutomatic,krxBudgetCaps),slotAll=counter(value.counts.slotAll,krxSlotCaps),
    slotAutomatic=counter(value.counts.slotAutomatic,{full:1,urgent:1});
  if(slotAutomatic.ordinary+slotAutomatic.urgent>1||['ordinary','urgent'].some(s=>
    slotAutomatic[s]>dayAutomatic[s]||slotAutomatic[s]>slotAll[s]))throw invalid();
  // A permissive v1 summary cannot contradict its own timestamps.
  // The exact last reservation time is not included, so use only the
  // earliest possible claim in this slot; do not claim exact verification.
  if(['normal','reduced','urgent-only'].includes(value.guardState)){
    const meter=parse(value.usageRecordAt);
    if(at-meter>usageMaxAgeMs||slotAll.ordinary+slotAll.urgent>0&&meter<Date.parse(slotAt)+usageRemeasureWaitMs)throw invalid();
  }
  return {...value,counts:{dayAutomatic,slotAll,slotAutomatic}};
}
