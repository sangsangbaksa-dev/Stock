import {normaliseKrxModelReview} from './krx-watch-status.js';
import {parseKrxSchedulerReceipt,parseKrxSchedulerDay,scheduleOutcomeLabels,schedulerDayStates} from './krx-scheduler-report.js';
import {krxReadinessLabel,normaliseKrxAutoReadiness} from './krx-auto-readiness.js';

const fields=['version','kind','market','source','state','startedAt','finishedAt'];
const states=new Map([
  ['closed','시장 시간 외 또는 휴장'],['busy','다른 점검이 진행 중'],['duplicate','이미 점검한 슬롯'],
  ['feed-blocked','시세원 자동 이용 권한 미확인'],['no-data','새 점검에 쓸 데이터 없음'],['check-error','시세 점검 실패'],['rules-error','규칙 관찰 파일 생성 실패'],
  ['stale','과거 자료의 규칙 관찰'],['rules','규칙 관찰 저장'],['watched','Claude 관찰 저장'],
  ['partial-watch','Claude 일부 종목만 관찰'],['no-opinion','Claude 의견 없음'],
]);
const sources=new Map([['scheduled','현재 시점 자동 점검'],['provided','지정 파일로 실행']]);
const storageKey='market-desk.krx-health.v1';
const kstClock=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const kst=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'medium'});

export function parseKrxHealth(value,{now=Date.now()}={}) {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
      !fields.every(key=>Object.hasOwn(value,key)) || Object.keys(value).some(key=>!['modelReview','readiness'].includes(key)&&!fields.includes(key)) ||
      value.version!==1 || value.kind!=='krx-auto-health' || value.market!=='KRX' ||
      !sources.has(value.source) || !states.has(value.state)) throw Error('자동 점검 상태 JSON 형식이 아닙니다.');
  for (const field of ['startedAt','finishedAt']) {
    const stamp=value[field];
    if (typeof stamp!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(stamp) ||
        !Number.isFinite(Date.parse(stamp)) || new Date(stamp).toISOString()!==stamp) throw Error('점검 시각이 올바르지 않습니다.');
  }
  if (value.startedAt>value.finishedAt || Date.parse(value.finishedAt)>now+300000) throw Error('점검 시각이 올바르지 않습니다.');
  const modelReview=normaliseKrxModelReview(value.modelReview,value.state);
  if (!modelReview && (Object.hasOwn(value,'modelReview') || ['partial-watch','no-opinion'].includes(value.state))) {
    throw Error('모델 검토 종목 수가 올바르지 않습니다.');
  }
  const record=Object.fromEntries(fields.map(key=>[key,value[key]]));
  const readiness=normaliseKrxAutoReadiness(value.readiness);
  if(Object.hasOwn(value,'readiness')&&!readiness) throw Error('다음 슬롯과 사용량 기록 형식이 올바르지 않습니다.');
  return {...record,...(modelReview?{modelReview}:{}),...(readiness?{readiness}:{})};
}

export function acceptKrxHealth(records,next) {
  const key=next.kind==='krx-scheduler-receipt'?'scheduler':next.kind==='krx-scheduler-day'?'day':next.source;
  const current=records[key];
  if (current&&(key!=='day'||current.day===next.day)&&
    (next.finishedAt??next.generatedAt)<(current.finishedAt??current.generatedAt)) throw Error('더 최신 점검 상태를 이미 불러왔습니다.');
  return {...records,[key]:next};
}

export function startKrxHealthPanel(doc, win) {
  const get=id=>doc.getElementById(id);
  const input=get('ops-health-file'), clear=get('ops-health-clear'), message=get('ops-health-message');
  if (!input || !clear || !message) return;
  const scheduler=get('ops-health-scheduler'),dayPanel=get('ops-health-day'),daySummary=get('ops-health-day-summary'),daySlots=get('ops-health-day-slots');
  let records={};
  try {
    const raw=JSON.parse(win.localStorage.getItem(storageKey)||'{}');
    for (const source of sources.keys()) {
      if (!raw?.[source]) continue;
      try {
        const status=parseKrxHealth(raw[source]);
        if (status.source===source) records=acceptKrxHealth(records,status);
      } catch { /* Invalid local data is not a current status. */ }
    }
    try { if(raw?.scheduler)records=acceptKrxHealth(records,parseKrxSchedulerReceipt(raw.scheduler)); }
    catch { /* Invalid latest receipt does not erase successfully restored health. */ }
    try { if(raw?.day)records=acceptKrxHealth(records,parseKrxSchedulerDay(raw.day)); }
    catch { /* Invalid day status remains absent. */ }
  } catch { /* Private browsing or unparseable saved data. */ }

  function render() {
    for (const [source,title] of sources) {
      const status=records[source];
      const model=status?.modelReview;
      const counts=model?' · 요청 '+model.requested+'종목 / 의견 '+model.responded+'종목':'';
      const readiness=status?.readiness?' · '+krxReadinessLabel(status.readiness):'';
      get('ops-health-'+source).textContent=status?
        title+': '+states.get(status.state)+counts+' · '+kst.format(new Date(status.finishedAt))+' KST'+readiness:
        title+': 불러온 기록 없음';
      get('ops-health-'+source).dataset.healthState=status?.state??'';
    }
    if(scheduler){
      const s=records.scheduler;
      if(s){
        const attempts=s.attempts.map(a=>scheduleOutcomeLabels.get(a.state)).join(' → ');
        const label=s.state==='busy'?'겹치는 작업 확인':s.state==='degraded'?'완료되지 않음':'예약 작업 종료';
        scheduler.textContent='예약 기록: '+label+' · '+attempts+' · '+kst.format(new Date(s.slotAt))+' KST 회차';
        scheduler.dataset.healthState=s.state;
      } else {
        scheduler.textContent='예약 기록: 불러온 기록 없음';
        scheduler.dataset.healthState='';
      }
    }
    if(dayPanel&&daySummary&&daySlots){
      const day=records.day;
      dayPanel.hidden=!day;
      daySummary.textContent=day?day.day+' KST · '+(day.calendar==='confirmed-closed'?'휴장':(
        '관찰 '+day.summary.observed+'/'+day.summary.planned+' · 미확인·오류 '+day.summary.problems+' · 대기 '+day.summary.pending)):'';
      daySlots.replaceChildren(...(day?.slots??[]).map(slot=>{
        const row=doc.createElement('li');
        const outcome=slot.outcome?' · '+scheduleOutcomeLabels.get(slot.outcome):'';
        row.textContent=kstClock.format(new Date(slot.at))+' · '+schedulerDayStates.get(slot.state)+outcome;
        row.dataset.healthState=slot.state;
        return row;
      }));
    }
    clear.hidden=!Object.keys(records).length;
  }

  input.addEventListener('change',async()=>{
    const file=input.files?.[0];
    if (!file) return;
    try {
      if (file.size>16384) throw Error('16KB 이하의 예약 보고서 또는 점검 상태 JSON을 선택하세요.');
      const value=JSON.parse(await file.text());
      if(value?.kind!=='krx-scheduler-day'&&file.size>4096)throw Error('점검 상태 JSON은 4KB 이하여야 합니다.');
      const status=value?.kind==='krx-scheduler-receipt'?parseKrxSchedulerReceipt(value):
        value?.kind==='krx-scheduler-day'?parseKrxSchedulerDay(value):parseKrxHealth(value);
      records=acceptKrxHealth(records,status);
      render();
      try {
        win.localStorage.setItem(storageKey,JSON.stringify(records));
        message.textContent='이 브라우저에 점검 상태를 불러왔습니다.';
      } catch {
        message.textContent='점검 상태를 불러왔지만 브라우저에 저장하지 못했습니다.';
      }
    } catch(error) {
      message.textContent='불러오지 못했습니다. '+(error instanceof SyntaxError?'유효한 JSON 파일인지 확인하세요.':error.message);
    } finally {
      input.value='';
    }
  });
  clear.addEventListener('click',()=>{
    records={};
    render();
    input.focus();
    try {
      win.localStorage.removeItem(storageKey);
      message.textContent='불러온 점검 상태를 지웠습니다.';
    } catch {
      message.textContent='화면에서는 지웠지만 브라우저에 저장된 상태를 삭제하지 못했습니다.';
    }
  });
  render();
}

if (typeof document!=='undefined' && typeof window!=='undefined') startKrxHealthPanel(document,window);
