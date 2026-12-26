import {isKrxSession} from './krx-sessions.js';
const topFields=['version','kind','mode','state','weekId','generatedAt','expectedDays','days','verifiedDays','noLiveOrders'];
const detailedFields=[...topFields,'comparisonState'];
const states=new Set(['waiting','complete','expired']);
const comparisonStates=new Set(['pending','complete','unverified']);
const dayStates=new Set(['waiting','verified','coverage-only','missing','rejected']);
const reasons=new Map([
  ['before-close',['waiting','마감 전이라 자료를 읽지 않음']],
  ['file-absent-after-close',['missing','마감 뒤 입력 파일을 찾지 못함']],
  ['not-observed-before-deadline',['missing','기한 전 확인 기록 없음']],
  ['observed-window-only',['coverage-only','첫 관찰 이후 종가 표시만 확인 · 개장 구간·체결·손익 미검증']],
  ['execution-evidence-unverified',['coverage-only','시세·종목 자료 확인 · 체결과 손익 미검증']],
  ['input-unreadable',['rejected','입력 파일을 읽거나 해석하지 못함']],
  ['input-shape-or-time-invalid',['rejected','입력 형식 또는 날짜·기록 시각 불일치']],
  ['incomplete-session-evidence',['rejected','장중 회차 또는 보유 근거 누락']],
  ['entry-eligibility-unverified',['rejected','당일 종목 적격성 자료 미확인']],
  ['replay-basis-mismatch',['rejected','다른 거래일과 모의 검증 기준 불일치']],
  ['replay-unverified',['rejected','모의 재현 검산 미통과']],
  ['unknown-validation-failure',['rejected','이 파일에서 상세 실패 원인 미확인']],
]);

export const krxPaperDayReasonLabel=code=>reasons.get(code)?.[1]??null;

const stamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const date=/^20\d{2}-\d{2}-\d{2}$/;
const exact=(value,fields)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
const invalid=()=>Error('모의 5거래일 상태 JSON 형식이 아닙니다.');

export function parseKrxPaperWeekEvidence(value,{now=Date.now()}={}){
  const detailed=value?.version===2;
  if(!exact(value,detailed?detailedFields:topFields)||!detailed&&value.version!==1||
    detailed&&!comparisonStates.has(value.comparisonState)||value.kind!=='krx-paper-week'||value.mode!=='paper-only'||
    value.noLiveOrders!==true||!states.has(value.state)||typeof value.weekId!=='string'||
    !/^[a-z0-9][a-z0-9-]{0,47}$/.test(value.weekId)||typeof value.generatedAt!=='string'||
    !stamp.test(value.generatedAt)||!Array.isArray(value.expectedDays)||value.expectedDays.length!==5||
    !Array.isArray(value.days)||value.days.length!==5)throw invalid();
  const generatedAt=Date.parse(value.generatedAt);
  if(!Number.isFinite(generatedAt)||new Date(generatedAt).toISOString()!==value.generatedAt||generatedAt>now+300000)throw invalid();
  const asOfKstDay=new Date(generatedAt+9*3600000).toISOString().slice(0,10);
  const expectedDays=value.expectedDays.map((day,index)=>{
    if(typeof day!=='string'||!date.test(day)||(index>0&&day<=value.expectedDays[index-1]))throw invalid();
    const dateAt=Date.parse(day+'T00:00:00.000Z');
    if(!Number.isFinite(dateAt))throw invalid();
    const actual=new Date(dateAt);
    if(actual.toISOString().slice(0,10)!==day||!isKrxSession(day))throw invalid();
    return day;
  });
  if(Date.parse(expectedDays[4])-Date.parse(expectedDays[0])>=21*86400000)throw invalid();
  const days=value.days.map((record,index)=>{
    if(!exact(record,detailed?['day','state','reasonCode']:['day','state'])||
      record.day!==expectedDays[index]||!dayStates.has(record.state)||
      (['verified','coverage-only'].includes(record.state)||detailed&&record.state!=='waiting')&&record.day>asOfKstDay)throw invalid();
    if(!detailed)return {day:record.day,state:record.state};
    const reasonCode=record.reasonCode;
    if(record.state==='verified'?reasonCode!==null:reasons.get(reasonCode)?.[0]!==record.state)throw invalid();
    // A dated report can still be before the same-day close; the public receipt has no close schedule.
    if(record.state==='waiting'&&(value.state==='expired'||record.day<asOfKstDay))throw invalid();
    if(reasonCode==='not-observed-before-deadline'&&value.state!=='expired')throw invalid();
    return {day:record.day,state:record.state,reasonCode};
  });
  const verifiedDays=days.filter(record=>record.state==='verified').length;
  if(verifiedDays!==value.verifiedDays)throw invalid();
  if(!detailed) {
    if((value.state==='complete')!==(verifiedDays===5))throw invalid();
  } else {
    const comparison=value.comparisonState;
    if((comparison==='pending')!==(verifiedDays!==5)||(value.state==='complete')!==(comparison==='complete'))throw invalid();
  }
  return {...value,expectedDays,days,verifiedDays};
}
