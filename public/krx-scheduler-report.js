const minute=60000;
export const schedulerSlotMs=30*minute, schedulerDelayMs=2*minute, schedulerCutoffMs=8*minute;
export const scheduleOutcomeLabels=new Map([
  ['closed','휴장 또는 장외'],['busy','다른 점검 진행 또는 잠금 확인 필요'],['no-data','자료 없음'],
  ['feed-blocked','시세원 자동 이용 권한 미확인'],['duplicate','기존 결과 유지'],['stale','과거 자료'],['check-error','시세 점검 실패'],['rules-error','규칙 저장 실패'],
  ['rules','규칙 관찰 저장'],['watched','Claude 관찰 저장'],['no-opinion','Claude 의견 없음'],
  ['partial-watch','일부 종목 관찰'],['unverified','실행 결과 미확인'],
]);
const invalid=()=>Error('예약 점검 기록 JSON 형식이 아닙니다.');
const exactKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const timestamp=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&
  Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
export const scheduleAttemptOk=(state,exitCode)=>exitCode===0&&scheduleOutcomeLabels.has(state)&&
  !['feed-blocked','check-error','rules-error','busy','unverified'].includes(state);
export const scheduleReceiptState=attempt=>attempt.ok?'completed':attempt.state==='busy'?'busy':'degraded';
const retryableStates=new Set(['check-error','rules-error','no-opinion','partial-watch','unverified']);
// Rights refusals, contention, successful executions and ordinary non-observations
// never justify another attempt. The writer and evidence reader share this policy.
export const scheduleCanRetryAttempt=attempt=>attempt?.ok===false&&retryableStates.has(attempt.state);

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
      (attempt.ok&&!scheduleAttemptOk(attempt.state,0))||(index&&!scheduleCanRetryAttempt(value.attempts[0]))||
      (index&&attempt.state==='watched'))throw invalid();
    return {mode:attempt.mode,state:attempt.state,ok:attempt.ok};
  });
  if(value.state!==scheduleReceiptState(attempts.at(-1)))throw invalid();
  return {...value,attempts};
}

export const schedulerDayStates=new Map([
  ['completed','실행 종료'],['busy','중복 실행 대기'],['degraded','미완료'],
  ['missing','실행 기록 없음'],['unreadable','기록 확인 실패'],['pending','기록 대기'],['upcoming','예정'],
]);
// This describes absence of a receipt at the report's own as-of time, never today's clock.
export const schedulerEmptySlotState=(dueAt,asOf)=>
  asOf<dueAt?'upcoming':asOf<dueAt+13*minute?'pending':'missing';
const observations=new Set(['rules','watched','partial-watch','no-opinion']);
export function countKrxSchedulerDay(slots) {
  const count=(...states)=>slots.filter(s=>states.includes(s.state)).length;
  return {planned:slots.length,recorded:slots.filter(s=>s.attempts>0).length,
    observed:slots.filter(s=>s.state==='completed'&&observations.has(s.outcome)).length,
    problems:count('busy','degraded','missing','unreadable'),pending:count('pending','upcoming')};
}

export function parseKrxSchedulerDay(value,{now=Date.now()}={}){
  const fail=()=>Error('일별 예약 보고서 JSON 형식이 아닙니다.');
  if(!exactKeys(value,['version','kind','market','day','generatedAt','calendar','summary','slots'])||
    value.version!==1||value.kind!=='krx-scheduler-day'||value.market!=='KRX'||
    typeof value.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value.day)||!timestamp(value.generatedAt)||
    Date.parse(value.generatedAt)>now+300000||!['planned-session','confirmed-closed'].includes(value.calendar)||
    !Array.isArray(value.slots)||value.slots.length>47)throw fail();
  const day=Date.parse(value.day+'T00:00:00.000Z'),dayStart=day-9*60*minute,generatedAt=Date.parse(value.generatedAt);
  if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==value.day||
    Boolean(value.slots.length)!==(value.calendar==='planned-session')||
    (value.calendar==='planned-session'&&[0,6].includes(new Date(day).getUTCDay())))throw fail();
  let previous=null;
  const slots=value.slots.map(s=>{
    const minimal=s?.state==='unreadable'&&exactKeys(s,['at','dueAt','state']);
    if((!minimal&&!exactKeys(s,['at','dueAt','state','outcome','attempts']))||
      !schedulerDayStates.has(s.state)||!timestamp(s.at)||!timestamp(s.dueAt))throw fail();
    const at=Date.parse(s.at),dueAt=Date.parse(s.dueAt);
    if(at<dayStart||at>=dayStart+24*60*minute||at%schedulerSlotMs!==0||
      dueAt!==at+schedulerDelayMs||(previous!==null&&at!==previous+schedulerSlotMs))throw fail();
    previous=at;
    const {attempts,outcome}=minimal?{attempts:0,outcome:null}:s;
    if(['completed','busy','degraded'].includes(s.state)){
      if(dueAt>generatedAt||![1,2].includes(attempts)||!scheduleOutcomeLabels.has(outcome)||
        (s.state==='completed'&&!scheduleAttemptOk(outcome,0))||
        ((s.state==='busy')!==(outcome==='busy'))||
        (attempts===2&&outcome==='watched'))throw fail();
    }else{
      const expected=schedulerEmptySlotState(dueAt,generatedAt);
      if(attempts!==0||outcome!==null||(s.state==='unreadable'?expected==='upcoming':s.state!==expected))throw fail();
    }
    return {at:s.at,dueAt:s.dueAt,state:s.state,outcome,attempts};
  });
  const summary=countKrxSchedulerDay(slots);
  if(!exactKeys(value.summary,Object.keys(summary))||!Object.keys(summary).every(k=>summary[k]===value.summary[k]))throw fail();
  return {...value,slots,summary};
}
