const minute=60000;
export const schedulerSlotMs=30*minute, schedulerDelayMs=2*minute, schedulerCutoffMs=8*minute;
export const scheduleOutcomeLabels=new Map([
  ['closed','휴장 또는 장외'],['busy','다른 점검 진행 또는 잠금 확인 필요'],['no-data','자료 없음'],
  ['duplicate','기존 결과 유지'],['stale','과거 자료'],['check-error','시세 점검 실패'],['rules-error','규칙 저장 실패'],
  ['rules','규칙 관찰 저장'],['watched','Claude 관찰 저장'],['no-opinion','Claude 의견 없음'],
  ['partial-watch','일부 종목 관찰'],['unverified','실행 결과 미확인'],
]);
const invalid=()=>Error('예약 점검 기록 JSON 형식이 아닙니다.');
const exactKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const timestamp=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&
  Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
export const scheduleAttemptOk=(state,exitCode)=>exitCode===0&&scheduleOutcomeLabels.has(state)&&
  !['check-error','rules-error','busy','unverified'].includes(state);
export const scheduleReceiptState=attempt=>attempt.ok?'completed':attempt.state==='busy'?'busy':'degraded';

export function parseKrxSchedulerReceipt(value,{now=Date.now()}={}){
  if(!exactKeys(value,['version','kind','market','slotAt','startedAt','finishedAt','state','attempts'])||
    value.version!==1||value.kind!=='krx-scheduler-receipt'||value.market!=='KRX'||
    !timestamp(value.slotAt)||!timestamp(value.startedAt)||!timestamp(value.finishedAt))throw invalid();
  const slot=Date.parse(value.slotAt),started=Date.parse(value.startedAt),finished=Date.parse(value.finishedAt);
  if(slot%schedulerSlotMs!==0||started-slot<schedulerDelayMs||started-slot>=schedulerCutoffMs||
    finished<started||finished>now+300000||!Array.isArray(value.attempts)||![1,2].includes(value.attempts.length))throw invalid();
  const attempts=value.attempts.map((attempt,index)=>{
    if(!exactKeys(attempt,['mode','state','ok'])||attempt.mode!==(index?'rules-only':'normal')||
      !scheduleOutcomeLabels.has(attempt.state)||typeof attempt.ok!=='boolean'||
      (attempt.ok&&!scheduleAttemptOk(attempt.state,0))||(index&&value.attempts[0]?.ok)||
      (index&&attempt.state==='watched'))throw invalid();
    return {mode:attempt.mode,state:attempt.state,ok:attempt.ok};
  });
  if(value.state!==scheduleReceiptState(attempts.at(-1)))throw invalid();
  return {...value,attempts};
}
