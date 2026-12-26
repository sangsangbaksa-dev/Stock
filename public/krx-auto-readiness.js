import {krxBarMs} from './trade-case.js';

const fields=['state','nextSlotAt','usageExpiresAt','recoveryPending','failureKind'];
const labels=new Map([
  ['disabled','자동 모델 꺼짐'],['stopped','오늘 자동 모델 중지'],['schedule-unknown','확인된 다음 슬롯 없음'],
  ['usage-required','다음 슬롯 전 사용량 기록 갱신 필요'],['budget-blocked','다음 슬롯의 로컬 한도 또는 운용 조건 미충족'],
  ['feed-blocked','시세원의 자동 조회·외부 모델 이용 조건 확인 필요'],
  ['conditional','다음 슬롯에서 신호·인증·한도 재확인 필요'],['unavailable','로컬 운영 상태 확인 불가'],
]);
const failures=new Map([
  ['probe-retry-pending','Claude 사전 확인 일시 오류'],['auth-error','Claude 로그인 또는 사전 확인 실패'],
  ['preflight-error','사전 준비 또는 로컬 상태 오류'],['dispatch-uncertain','Claude 호출 시도 후 실패 · 예약 유지'],
  ['response-error','Claude 응답 또는 저장 오류 · 예약 유지'],
]);
const time=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'medium'});
export function krxReadinessStamp(value) {
  return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&
    Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
}
export function normaliseKrxAutoReadiness(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==fields.length||
    !fields.every(key=>Object.hasOwn(value,key))||!labels.has(value.state)||
    (value.nextSlotAt!==null&&(!krxReadinessStamp(value.nextSlotAt)||Date.parse(value.nextSlotAt)%krxBarMs!==0))||
    (value.usageExpiresAt!==null&&!krxReadinessStamp(value.usageExpiresAt))||
    typeof value.recoveryPending!=='boolean'||(value.failureKind!==null&&!failures.has(value.failureKind))) return null;
  if (['usage-required','budget-blocked','conditional'].includes(value.state)&&!value.nextSlotAt) return null;
  // These states are mutually exclusive in the local readiness writer:
  // the meter must still be valid at the candidate slot before budget or
  // conditional review can be considered. Equality is a valid boundary.
  if(['conditional','budget-blocked'].includes(value.state)&&
     (!value.usageExpiresAt||Date.parse(value.usageExpiresAt)<Date.parse(value.nextSlotAt)))return null;
  if(value.state==='usage-required'&&value.usageExpiresAt&&
     Date.parse(value.usageExpiresAt)>=Date.parse(value.nextSlotAt))return null;
  if(value.state==='schedule-unknown'&&value.nextSlotAt)return null;
  return Object.fromEntries(fields.map(key=>[key,value[key]]));
}

export function krxReadinessLabel(value,now=Date.now()) {
  const label=labels.get(value.state);
  const slot=value.nextSlotAt ?
    (Date.parse(value.nextSlotAt)<=now?'이전 후보 슬롯 ':'다음 후보 슬롯 ')+time.format(new Date(value.nextSlotAt))+' KST' : null;
  const expiry=value.usageExpiresAt ?
    (Date.parse(value.usageExpiresAt)<now?'사용량 기록 만료됨 ':'사용량 기록 만료 ')+time.format(new Date(value.usageExpiresAt))+' KST' : null;
  const state=Date.parse(value.nextSlotAt)<=now&&['conditional','usage-required','budget-blocked'].includes(value.state) ?
    '이전 점검 기준 · 최신 상태를 불러오세요' : label;
  return [state,slot,expiry,failures.get(value.failureKind),
    value.recoveryPending?'다음 적격 슬롯 사전 확인 1회만 허용':null].filter(Boolean).join(' · ');
}
