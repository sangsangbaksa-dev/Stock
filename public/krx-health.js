import {readJsonText} from './file-json-text.js';
import {normaliseKrxModelReview,normaliseKrxUnansweredRules,krxUnansweredRulesLabel} from './krx-watch-status.js';
import {parseKrxSchedulerReceipt,parseKrxSchedulerDay,scheduleOutcomeLabels,schedulerDayStates} from './krx-scheduler-report.js';
import {krxReadinessLabel,normaliseKrxAutoReadiness} from './krx-auto-readiness.js';
import {krxPaperDayReasonLabel,parseKrxPaperWeekEvidence} from './krx-paper-week-evidence.js';

const fields=['version','kind','market','source','state','startedAt','finishedAt'];
const states=new Map([
  ['closed','시장 시간 외 또는 휴장'],['busy','다른 점검이 진행 중'],['duplicate','이미 점검한 슬롯'],
  ['feed-blocked','시세원 자동 이용 권한 미확인'],['no-data','새 점검에 쓸 데이터 없음'],['check-error','시세 점검 실패'],['rules-error','규칙 관찰 파일 생성 실패'],
  ['stale','과거 자료의 규칙 관찰'],['rules','규칙 관찰 저장'],['watched','Claude 관찰 저장'],
  ['partial-watch','Claude 일부 종목만 관찰'],['no-opinion','Claude 의견 없음'],
]);
const sources=new Map([['scheduled','자동 점검 기록'],['provided','지정 파일 실행 기록']]);
const missingFileFields=['version','kind','market','source','state'];
function noReceiptFileSource(value) {
  if (!value||typeof value!=='object'||Array.isArray(value)||
      Object.keys(value).length!==missingFileFields.length||
      !missingFileFields.every(key=>Object.hasOwn(value,key))||
      value.version!==1||value.kind!=='krx-auto-health'||value.market!=='KRX'||
      value.state!=='missing'||!sources.has(value.source)) return null;
  return value.source;
}
const storageKey='market-desk.krx-health.v1';
const legacyPaperDetailKey='market-desk.krx-paper-week.v2';
const paperDetailKey='market-desk.krx-paper-week.window1';
const kstClock=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const kst=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'medium'});
const minute=60000;
const historyThreshold=30*minute;
const kstStamp=stamp=>kst.format(new Date(stamp))+' KST';

export function krxSnapshotAge(stamp,now=Date.now()) {
  const age=now-Date.parse(stamp);
  if(!Number.isFinite(age))return {state:'unknown',label:'기록 시각 미확인'};
  if(age<0) return {state:'ahead',label:'기기 시계 차이 확인 필요'};
  if(age<minute) return {state:'local',label:'1분 미만 전 기록'};
  const minutes=Math.floor(age/minute);
  const elapsed=minutes<60?minutes+'분':minutes<1440?Math.floor(minutes/60)+'시간':Math.floor(minutes/1440)+'일';
  return {state:age>=historyThreshold?'older':'local',label:elapsed+' 전 '+(age>=historyThreshold?'이전 기록':'기록')};
}

const stable=value=>JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?
  Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);

const paperWeekLabels=new Map([
  ['waiting','보고서상 평가 진행 중'],['complete','보고서상 합성 모의 비교 검산 통과'],['expired','보고서상 평가 기한 종료'],
]);
const paperDayLabels=new Map([
  ['coverage-only','시세·종목 자료 확인 · 체결과 손익 미검증'],
  ['waiting','대기'],['verified','합성 모의 검증 완료'],['missing','자료 없음'],['rejected','자료 검증 실패'],
]);

const historicalPaperDayLabels=new Map([
  ['waiting','당시 대기로 기록'],['verified','당시 확인으로 기록 · 출처 미검증'],
  ['missing','당시 자료 없음으로 기록'],['rejected','당시 자료 검증 실패로 기록'],
  ['coverage-only','당시 자료만 확인 · 출처·체결·손익 미확인'],
]);

const dayFilters=new Map([
  ['problems',new Set(['busy','degraded','missing','unreadable'])],
  ['pending',new Set(['pending','upcoming'])],
  ['completed',new Set(['completed'])],
]);
export function krxDayFilterAllows(filter,state) {
  return dayFilters.get(filter)?.has(state)??true;
}

function paperHistory(week,previous){
  const samePlan=(previous?.version??1)===week.version&&previous?.weekId===week.weekId&&Array.isArray(previous.expectedDays)&&
    previous.expectedDays.length===week.expectedDays.length&&week.expectedDays.every((day,i)=>previous.expectedDays[i]===day);
  const seen=new Set(samePlan&&Array.isArray(previous.verifiedDays)?previous.verifiedDays:[]);
  for(const record of week.days)if(record.state==='verified')seen.add(record.day);
  // Keep only the current plan's five possible dates. This is local display history.
  return {version:week.version,weekId:week.weekId,expectedDays:week.expectedDays,verifiedDays:week.expectedDays.filter(day=>seen.has(day))};
}

function rowEvidence(row,state,age){
  if(!row?.dataset)return;
  row.dataset.healthState=state??'';
  row.dataset.recordAge=age?.state??'';
}

export function parseKrxHealth(value,{now=Date.now()}={}) {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
      !fields.every(key=>Object.hasOwn(value,key)) || Object.keys(value).some(key=>!['modelReview','readiness','unansweredRules'].includes(key)&&!fields.includes(key)) ||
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
  const unansweredRules=normaliseKrxUnansweredRules(value.unansweredRules,value.state);
  if(Object.hasOwn(value,'unansweredRules')&&(!unansweredRules||!modelReview)) {
    throw Error('미응답 종목 규칙 관찰 상태가 올바르지 않습니다.');
  }
  const record=Object.fromEntries(fields.map(key=>[key,value[key]]));
  const readiness=normaliseKrxAutoReadiness(value.readiness);
  if(Object.hasOwn(value,'readiness')&&!readiness) throw Error('다음 슬롯과 사용량 기록 형식이 올바르지 않습니다.');
  return {...record,...(modelReview?{modelReview}:{}),...(readiness?{readiness}:{}),...(unansweredRules?{unansweredRules}:{})};
}

const paperFacts=({version,comparisonState,days,...base})=>({
  ...base,days:days.map(({day,state})=>({day,state})),
});

const cacheKey=record=>record.kind==='krx-scheduler-receipt'?'scheduler':record.kind==='krx-scheduler-day'?'day':
  record.kind==='krx-paper-week'?'paperWeek':record.source;

export function acceptKrxHealth(records,next) {
  const key=cacheKey(next);
  const current=records[key];
  const sameGroup=key==='day'?current?.day===next.day:key==='paperWeek'?current?.weekId===next.weekId:true;
  if(current&&sameGroup){
    if(key==='paperWeek'&&next.expectedDays.some((day,i)=>day!==current.expectedDays[i])){
      throw Error('같은 모의 평가의 거래일 목록이 바뀌어 기존 기록을 유지했습니다.');
    }
    const at=next.finishedAt??next.generatedAt,existingAt=current.finishedAt??current.generatedAt;
    if(at<existingAt)throw Error('더 최신 점검 상태를 이미 불러왔습니다.');
    if(at===existingAt) {
      if(key==='paperWeek'&&current.version!==next.version&&stable(paperFacts(current))===stable(paperFacts(next))) {
        // A richer copy of these same facts can replace v1, never the other way round.
        if(next.version===1)return records;
      } else if(stable(current)!==stable(next)) {
        throw Error('같은 시각의 기록이 서로 달라 기존 기록을 유지했습니다.');
      }
    }
  }
  return {...records,[key]:next,...(key==='paperWeek'?{paperWeekHistory:paperHistory(next,records.paperWeekHistory)}:{})};
}

export function startKrxHealthPanel(doc, win,{clock=Date.now}={}) {
  const get=id=>doc.getElementById(id);
  const input=get('ops-health-file'), clear=get('ops-health-clear'), message=get('ops-health-message');
  if (!input || !clear || !message) return;
  const scheduler=get('ops-health-scheduler'),dayPanel=get('ops-health-day'),daySummary=get('ops-health-day-summary'),daySlots=get('ops-health-day-slots');
  const dayTools=get('ops-health-day-tools'),dayFilter=get('ops-health-day-filter'),dayCount=get('ops-health-day-count');
  const paperPanel=get('ops-paper-week'),paperSummary=get('ops-paper-week-summary'),paperDays=get('ops-paper-week-days');
  // The generation carries no report data. It survives a clear so a delayed import
  // cannot revive a previous session before its storage event arrives.
  const validClearId=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
  function parsePaper(value){
    const now=clock(),report=parseKrxPaperWeekEvidence(value,{now});
    if(Date.parse(report.generatedAt)>now)throw Error('모의 평가 파일의 생성 시각이 기기보다 앞섭니다.');
    return report;
  }
  function readPaperDetail(area,key,clearId) {
    let anchored=false;
    try {
      const detail=JSON.parse(area.getItem(key)||'null');
      if(detail?.clearId!==clearId)return null;
      anchored=true;
      if(Object.keys(detail).length!==3||!Object.hasOwn(detail,'paperWeek')||
        !Object.hasOwn(detail,'paperWeekHistory'))return {};
      const report=parsePaper(detail.paperWeek);
      if(key===legacyPaperDetailKey&&report.version!==2)return {};
      return {report,history:paperHistory(report,detail.paperWeekHistory)};
    } catch {return anchored?{}:null;}
  }
  function writePaperDetail(area,clearId,records) {
    area.setItem(paperDetailKey,JSON.stringify({clearId,paperWeek:records.paperWeek,paperWeekHistory:records.paperWeekHistory}));
  }
  function removePaperDetails(area) {
    for(const key of [paperDetailKey,legacyPaperDetailKey]){
      try {area.removeItem(key);} catch { /* The shared reset epoch also hides leftovers. */ }
    }
  }
  function readLocal(){
    try {
      const area=win.localStorage, encoded=area.getItem(storageKey);
      const raw=JSON.parse(encoded||'{}');
      let records={};
      for (const source of sources.keys()) {
        if (!raw?.[source]) continue;
        try {
          const status=parseKrxHealth(raw[source],{now:clock()});
          if (status.source===source) records=acceptKrxHealth(records,status);
        } catch { /* Invalid local data is not a current status. */ }
      }
      try { if(raw?.scheduler)records=acceptKrxHealth(records,parseKrxSchedulerReceipt(raw.scheduler,{now:clock()})); }
      catch { /* Invalid latest receipt does not erase successfully restored health. */ }
      try { if(raw?.day)records=acceptKrxHealth(records,parseKrxSchedulerDay(raw.day,{now:clock()})); }
      catch { /* Invalid day status remains absent. */ }
      try {
        if(raw?.paperWeek){
          records=acceptKrxHealth(records,parsePaper(raw.paperWeek));
          records.paperWeekHistory=paperHistory(records.paperWeek,raw.paperWeekHistory);
        }
      }
      catch { /* Invalid evaluation status remains absent. */ }
      const clearId=validClearId(raw?.clearId)?raw.clearId:null;
      let migrated=false;
      // New selections use a namespace old clients never rewrite. A missing/reset
      // shared anchor cannot reveal either namespace, even if private writes failed.
      if(encoded!=null&&clearId){
        const current=readPaperDetail(area,paperDetailKey,clearId);
        if(current) {
          if(current.report) records={...records,paperWeek:current.report,paperWeekHistory:current.history};
          else {delete records.paperWeek;delete records.paperWeekHistory;}
        } else {
          const legacy=readPaperDetail(area,legacyPaperDetailKey,clearId);
          if(legacy?.report&&(!records.paperWeek||legacy.report.generatedAt>=records.paperWeek.generatedAt)){
            records={...records,paperWeek:legacy.report,paperWeekHistory:legacy.history};
            migrated=true;
          }
        }
      }
      return {area,records,clearId,present:encoded!=null,migrated};
    } catch {return null;}
  }

  const initial=readLocal();
  if(initial?.migrated) {
    try {
      const {area,clearId,records}=initial;
      const liveAnchor=JSON.parse(area.getItem(storageKey)||'null')?.clearId;
      if(liveAnchor===clearId&&!readPaperDetail(area,paperDetailKey,clearId))writePaperDetail(area,clearId,records);
    } catch { /* Until saved in this version, the restored file is best effort. */ }
  }
  let records=initial?.records??{}, clearId=initial?.clearId??null, present=initial?.present??false;
  const unsaved=new Map();
  let suppressOldStorage=false;
  let selection=0,renderedWeek,renderedDay,renderedDayRows=[];
  function render() {
    const now=clock();
    for (const [source,title] of sources) {
      const row=get('ops-health-'+source);
      if(!row)continue;
      const status=records[source];
      const model=status?.modelReview;
      const counts=model?' · 요청 '+model.requested+'종목 / 의견 '+model.responded+'종목':'';
      const rules=krxUnansweredRulesLabel(status?.unansweredRules,status?.state);
      const age=status?krxSnapshotAge(status.finishedAt,now):null;
      const readiness=status?.readiness?' · 기록 당시: '+krxReadinessLabel(status.readiness,Date.parse(status.finishedAt)):'';
      const elapsedSlot=status?.readiness?.nextSlotAt&&Date.parse(status.readiness.nextSlotAt)<=now?' · 후보 슬롯 시각 지남':'';
      row.textContent=status?
        title+': '+states.get(status.state)+counts+(rules?' · '+rules:'')+' · 종료 '+kstStamp(status.finishedAt)+' · '+age.label+readiness+elapsedSlot:
        title+': 불러온 기록 없음 · PC 상태 미확인';
      rowEvidence(row,status?.state,age);
    }
    if(scheduler){
      const s=records.scheduler;
      if(s){
        const attempts=s.attempts.map(a=>scheduleOutcomeLabels.get(a.state)).join(' → ');
        const label=s.state==='busy'?'겹치는 작업 확인':s.state==='degraded'?'완료되지 않음':'예약 작업 종료';
        const age=krxSnapshotAge(s.finishedAt,now);
        const retry=s.attempts.length>1?' · 두 번째 시도는 규칙 전용':'';
        scheduler.textContent='예약 기록: '+label+' · '+attempts+' · '+kstStamp(s.slotAt)+' 회차 · 종료 '+kstStamp(s.finishedAt)+' · '+age.label+retry;
        rowEvidence(scheduler,s.state,age);
      } else {
        scheduler.textContent='예약 기록: 불러온 기록 없음 · 예약 실행 미확인';
        rowEvidence(scheduler);
      }
    }
    if(dayPanel&&daySummary&&daySlots){
      const day=records.day;
      dayPanel.hidden=!day;
      const age=day?krxSnapshotAge(day.generatedAt,now):null;
      daySummary.textContent=day?day.day+' KST · '+(day.calendar==='confirmed-closed'?'휴장 (보고서 기준)':(
        '관찰 '+day.summary.observed+'/'+day.summary.planned+' · 미확인·오류 '+day.summary.problems+' · 대기·예정 '+day.summary.pending+' (보고서 기준)'))+
        ' · 생성 '+kstStamp(day.generatedAt)+' · '+age.label:'';
      rowEvidence(daySummary,undefined,age);
      if(renderedDay!==day){
        if(dayFilter&&renderedDay?.day!==day?.day)dayFilter.value='all';
        renderedDay=day;
        renderedDayRows=(day?.slots??[]).map(slot=>{
          const row=doc.createElement('li');
          rowEvidence(row,slot.state);
          return row;
        });
        daySlots.replaceChildren(...renderedDayRows);
      }
      let visible=0;
      for(const [i,slot] of (day?.slots??[]).entries()){
        const row=renderedDayRows[i];
        row.hidden=!krxDayFilterAllows(dayFilter?.value,slot.state);
        if(!row.hidden)visible++;
        const outcome=slot.outcome?' · '+scheduleOutcomeLabels.get(slot.outcome):'';
        const passed=['pending','upcoming'].includes(slot.state)&&Date.parse(slot.dueAt)<=now?' · 예정 시각 지남 · 후속 기록 미확인':'';
        const description=kstClock.format(new Date(slot.at))+' · '+schedulerDayStates.get(slot.state)+outcome+passed;
        if(row.textContent!==description)row.textContent=description;
      }
      if(dayTools)dayTools.hidden=!day?.slots.length;
      if(dayCount){
        const count=day?.slots.length?(visible?'전체 '+day.slots.length+'개 중 '+visible+'개 표시':'선택한 상태의 회차가 없습니다.'):'';
        if(dayCount.textContent!==count)dayCount.textContent=count;
      }
    }
    if(paperPanel&&paperSummary&&paperDays){
      const week=Date.parse(records.paperWeek?.generatedAt)<=now?records.paperWeek:null;
      paperPanel.hidden=!week;
      const age=week?krxSnapshotAge(week.generatedAt,now):null;
      const verifiedBefore=new Set(records.paperWeekHistory?.verifiedDays??[]);
      const regressed=new Set((week?.days??[]).filter(({day,state})=>state!=='verified'&&verifiedBefore.has(day)).map(({day})=>day));
      const note=regressed.size?' · 이전 파일 대비 미확인 '+regressed.size+'일':'';
      const olderSchema=week?.version===1;
      const incompleteComparison=week?.comparisonState==='unverified'?' · 주간 합성 모의 비교 검산 미통과':'';
      const stateLabel=olderSchema&&week.state==='complete'?'보고서상 이전 비교 기록':paperWeekLabels.get(week?.state);
      const provenance=olderSchema?' · 이전 형식 · 출처 미검증':'';
      paperSummary.textContent=week?'모의 5거래일 · '+stateLabel+provenance+' · '+(olderSchema?'당시 기록 ':'합성 모의 검증 ')+
        week.verifiedDays+'/5일 · 생성 '+kstStamp(week.generatedAt)+' · '+age.label+incompleteComparison+note:'';
      rowEvidence(paperSummary,olderSchema?'historical':undefined,age);
      if(renderedWeek!==week){
        renderedWeek=week;
        paperDays.replaceChildren(...(week?.days??[]).map(({day,state,reasonCode})=>{
          const row=doc.createElement('li');
          const label=(olderSchema?historicalPaperDayLabels:paperDayLabels).get(state);
          const reason=krxPaperDayReasonLabel(reasonCode);
          row.textContent=day+' KST · '+label+(reason&&reason!==label?' · '+reason:'')+
            (regressed.has(day)?(olderSchema?' · 이 브라우저의 이전 파일에는 확인으로 기록됨':
              ' · 이 브라우저의 이전 파일에서는 확인됨'):'');
          row.dataset.reportedState=state;
          rowEvidence(row,olderSchema?'historical':state);
          return row;
        }));
      }
    }
    clear.hidden=!Object.keys(records).length;
  }

  function sync(snapshot) {
    if(!snapshot) return false;
    const erased=snapshot.clearId!==clearId||(!snapshot.present&&present);
    if(erased){
      selection++;
      input.value='';
      unsaved.clear();
      suppressOldStorage=false;
    }
    clearId=snapshot.clearId;
    present=snapshot.present;
    let next=suppressOldStorage?{}:snapshot.records;
    for(const unsavedStatus of unsaved.values()){
      try {next=acceptKrxHealth(next,unsavedStatus);}
      catch { /* A newer persisted record takes precedence. */ }
    }
    records=next;
    render();
    if(erased) message.textContent='다른 탭에서 지운 점검 상태를 반영했습니다.';
    return erased;
  }

  win.addEventListener?.('storage',event=>{
    if(event.key!==null&&event.key!==storageKey&&event.key!==paperDetailKey&&event.key!==legacyPaperDetailKey)return;
    const snapshot=readLocal();
    if(!snapshot||event.storageArea&&event.storageArea!==snapshot.area)return;
    // Read the current value rather than restoring state from a queued event.
    sync(snapshot);
  });

  dayFilter?.addEventListener('change',render);
  input.addEventListener('change',async()=>{
    const file=input.files?.[0];
    if (!file) return;
    sync(readLocal());
    const token=++selection;
    message.textContent='선택한 파일 형식을 확인하는 중입니다.';
    try {
      if (file.size>16384) throw Error('16KB 이하의 예약 보고서 또는 점검 상태 JSON을 선택하세요.');
      let raw;
      try { raw=await readJsonText(file); }
      catch {throw Error('선택한 파일을 읽을 수 없습니다.');}
      if(token!==selection)return;
      const value=JSON.parse(raw);
      if(value?.kind!=='krx-scheduler-day'&&file.size>4096)throw Error('점검 상태 JSON은 4KB 이하여야 합니다.');
      const noReceiptSource=noReceiptFileSource(value);
      if(noReceiptSource) {
        // The CLI has no receipt to timestamp. A file notice is not a replacement
        // for an imported receipt, model counts, or evidence of current PC state.
        message.textContent=sources.get(noReceiptSource)+': 파일에 기록 없음 · PC의 현재 상태는 확인하지 않습니다. 기존 기록은 그대로입니다.';
        return;
      }
      const time={now:clock()};
      const status=value?.kind==='krx-scheduler-receipt'?parseKrxSchedulerReceipt(value,time):
        value?.kind==='krx-scheduler-day'?parseKrxSchedulerDay(value,time):
        value?.kind==='krx-paper-week'?parsePaper(value):parseKrxHealth(value,time);
      // Merge another tab's newer, unrelated imports immediately before writing.
      sync(readLocal());
      if(token!==selection)return;
      records=acceptKrxHealth(records,status);
      render();
      try {
        const area=win.localStorage;
        const hasPaper=Boolean(records.paperWeek);
        const nextId=clearId??(hasPaper?globalThis.crypto.randomUUID():null);
        const legacy={...records};
        if(hasPaper)writePaperDetail(area,nextId,records);
        if(records.paperWeek?.version===2){
          delete legacy.paperWeek;
          delete legacy.paperWeekHistory;
        }
        area.setItem(storageKey,JSON.stringify({...legacy,...(nextId?{clearId:nextId}:{})}));
        clearId=nextId;
        present=true;
        suppressOldStorage=false;
        unsaved.clear();
        message.textContent='파일 기록을 이 브라우저에 불러왔습니다. PC 실시간 상태는 확인하지 않습니다.';
      } catch {
        unsaved.set(cacheKey(status),status);
        message.textContent='파일 기록은 표시되지만 브라우저에 저장하지 못했습니다.';
      }
    } catch(error) {
      if(token===selection)message.textContent='불러오지 못했습니다. '+(error instanceof SyntaxError?'유효한 JSON 파일인지 확인하세요.':error.message);
    } finally {
      if(token===selection)input.value='';
    }
  });
  clear.addEventListener('click',()=>{
    selection++;
    input.value='';
    records={};
    unsaved.clear();
    render();
    input.focus();
    try {
      const nextId=globalThis.crypto.randomUUID();
      win.localStorage.setItem(storageKey,JSON.stringify({clearId:nextId}));
      removePaperDetails(win.localStorage);
      clearId=nextId;
      present=true;
      suppressOldStorage=false;
      message.textContent='불러온 점검 상태를 지웠습니다.';
    } catch {
      try {
        win.localStorage.removeItem(storageKey);
        removePaperDetails(win.localStorage);
        clearId=null;
        present=false;
        suppressOldStorage=false;
        message.textContent='불러온 점검 상태를 지웠습니다.';
      } catch {
        suppressOldStorage=true;
        message.textContent='화면에서는 지웠지만 브라우저에 저장된 상태를 삭제하지 못했습니다.';
      }
    }
  });
  render();
  win.setInterval?.(()=>{if(!doc.hidden&&Object.keys(records).length)render();},minute);
  doc.addEventListener?.('visibilitychange',()=>{if(!doc.hidden&&Object.keys(records).length)render();});
}

if (typeof document!=='undefined' && typeof window!=='undefined') startKrxHealthPanel(document,window);
