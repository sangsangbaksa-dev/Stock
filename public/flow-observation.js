import {koreanDesktopState} from './desktop.js';
import {time} from './comparison.js';
import {parseKrxHealth} from './krx-health.js';
import {krxObservationResponseSymbols,normaliseKrxModelReview,krxUnansweredRulesLabel} from './krx-watch-status.js';
import {normaliseKrxDispatchRecord} from './krx-dispatch-record.js';
import {krxBudgetCaps} from './krx-budget.js';
import {assertFreshDecision,krxSymbol} from './krx-result.js';
import {normaliseKrxHoldingSweep} from './krx-holding-sweep-record.js';
import {krxBarMs} from './trade-case.js';

const DAY=86400000, KST=9*3600000;
const kstDay=ms=>new Date(ms+KST).toISOString().slice(0,10);
const iso=value=>Number.isFinite(time(value))?new Date(time(value)).toISOString():null;
const text=(value,max=200)=>typeof value==='string'?value.trim().slice(0,max):'';
const clock=new Intl.DateTimeFormat('ko-KR',{year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone:'Asia/Seoul'});
export const recordedTime=value=>value?clock.format(new Date(value))+' KST':'기록 없음';

export function importedFreshness(value,now=Date.now()) {
  const at=time(value), current=Number(now);
  if (!Number.isFinite(at)||!Number.isFinite(current)) return null;
  const day=kstDay(at), today=kstDay(current);
  const days=(Date.parse(today)-Date.parse(day))/DAY;
  if(at>current) return {status:'future',day,days,text:'현재보다 뒤의 시각입니다. 현재 검증으로 사용할 수 없습니다.'};
  if(days>0) return {status:'historical',day,days,text:'과거 기록 · '+days.toLocaleString('ko-KR')+'일 전 (한국시간 달력 기준). 지금 검증된 자료가 아닙니다.'};
  return {status:'today',day,days:0,text:'오늘의 파일 기록입니다. 현재 시세나 서버 실행을 실시간 검증한 것은 아닙니다.'};
}

const healthOutcomes={
  closed:'거래 시간 외 또는 휴장으로 점검하지 않음',busy:'다른 점검 진행 중',duplicate:'이미 확인한 구간',
  'feed-blocked':'시세원 이용 권한 미확인으로 확인을 중단함',
  'no-data':'새 점검 자료 없음','check-error':'시세 점검 실패','rules-error':'규칙 관찰 파일 생성 실패',
  stale:'과거 자료로 규칙 관찰',rules:'규칙 관찰 파일 저장',watched:'자동 관찰 파일 저장',
  'partial-watch':'일부 요청에만 자동 관찰 응답','no-opinion':'Claude가 관찰 의견을 남기지 않음',
};

const freeze=value=>{
  if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}
  return value;
};

export const noFlowRecords=Object.freeze([]);
export function keepFlowRecord(records,record) {
  const same=JSON.stringify(record);
  if(records.some(item=>JSON.stringify(item)===same)) return records;
  return Object.freeze([record,...records].slice(0,12));
}

function ruleReceipt(body,at,failed,now) {
  const report=body.ruleReport, generatedAt=iso(report?.generatedAt),generated=time(generatedAt),checked=time(at);
  const scoped=report?.scope==='unanswered-model-symbols';
  if(!Number.isFinite(Number(now))||!Number.isFinite(generated)||!Number.isFinite(checked)||generated<checked||generated>now||report.mode!==(failed?'stale':'observe')||
     (report.scope!=null&&!scoped)||!Number.isSafeInteger(report.counts?.fresh)||report.counts.fresh<0) return null;
  // The writer counts only quotes from its original packet, still current
  // at generation. A stale scoped repair can retain its fresh subset.
  const fresh=generated-checked<krxBarMs?body.rows.filter(row=>{
    const stamp=time(row.quoteAt);return Number.isFinite(stamp)&&stamp<=checked&&generated-stamp<krxBarMs;
  }).length:0;
  if(report.counts.fresh!==fresh||(!failed&&generated-checked>=krxBarMs)||
     (scoped&&!failed&&fresh!==body.rows.length)||(scoped&&failed&&fresh===body.rows.length)||
     (!scoped&&failed&&fresh!==0)) return null;
  return {generatedAt,cause:text(report.cause),scope:scoped?'unanswered':null};
}

const ledgerFields=['version','recordedAt','claimId','packetHash','claimedSymbols','result'];
const invalidLedger=()=>Error('수동 판정 원장 JSON 형식을 확인하세요.');
// These are the rows the local writer checks against a manual claim.
const explicitLedgerRow=row=>row.route==='debate'||row.riskReview!=null||Object.hasOwn(row,'auditAlternative')||
  Object.hasOwn(row,'targetBps')&&row.targetBps!==row.currentBps;

function watchReceipt(body) {
  const symbols=krxObservationResponseSymbols(body.rows);
  const hinted=body.modelReview;
  const model=normaliseKrxModelReview(hinted,hinted?.requested===hinted?.responded?'watched':'partial-watch');
  if(!model||model.requested>body.rows.length||model.responded!==symbols.size) return null;
  const snapshotSymbols=new Set(body.rows.map(row=>row.symbol));
  const scope=body.reviewScope;
  const scopedList=(list,length)=>Array.isArray(list)&&list.length===length&&new Set(list).size===length&&
    list.every(symbol=>krxSymbol(symbol)&&snapshotSymbols.has(symbol));
  // This is consistency within the imported watch, not verification of a provider
  // request or the original packet. Legacy/mismatched scopes prove no membership.
  const validDigest=scope&&Object.hasOwn(scope,'packetProof')?typeof scope.packetProof==='string'&&
    /^[a-f0-9]{64}$/.test(scope.packetProof)&&!Object.hasOwn(scope,'packetHash'):
    typeof scope?.packetHash==='string'&&/^[a-f0-9]{64}$/.test(scope.packetHash);
  const validScope=validDigest&&
    scopedList(scope.symbols,model.requested)&&scopedList(scope.unansweredSymbols,model.requested-model.responded)&&
    scope.unansweredSymbols.every(symbol=>!symbols.has(symbol)&&scope.symbols.includes(symbol))&&
    [...symbols].every(symbol=>scope.symbols.includes(symbol));
  return {model,symbols,requested:validScope?new Set(scope.symbols):null,scopeMismatch:Object.hasOwn(body,'reviewScope')&&!validScope};
}

export const isDemoFlowInput=input=>input?.demo===true||input?.result?.demo===true;
export function parseFlowImport(input,{now=Date.now()}={}) {
  const demo=isDemoFlowInput(input);
  if (input?.kind==='krx-auto-dispatch') {
    const dispatch=normaliseKrxDispatchRecord(input);
    if(!dispatch||Date.parse(dispatch.finishedAt)>now+300000) throw Error('자동 모델 요청 기록 JSON 형식이 아닙니다.');
    return {state:null,record:freeze({
      kind:'dispatch',...(demo?{demo:true}:{}),label:demo?'예시 모델 요청 기록':'자동 모델 요청 기록',at:dispatch.finishedAt,rows:[],nodes:[],dispatch,
      status:dispatch.responseCount?'로컬 CLI 응답이 기록됨':'응답 항목 없음 · 분석 결과를 생성하지 않음',
    })};
  }
  if (input?.kind==='krx-auto-health') {
    const health=parseKrxHealth(input,{now});
    const followup=krxUnansweredRulesLabel(health.unansweredRules,health.state);
    // No time- or filename-based joins: the status file carries no reliable symbol/result identity.
    return {state:null,record:freeze({
      kind:'health',...(demo?{demo:true}:{}),label:demo?'예시 점검 상태':health.source==='provided'?'지정 파일 점검 상태':'자동 점검 상태',at:health.finishedAt,rows:[],nodes:[],
      status:(healthOutcomes[health.state]??'확인 가능한 결과 기록 없음')+(followup?' · '+followup:''),model:health.modelReview||null,
      healthSource:health.source,readiness:health.readiness||null,
      startedAt:health.startedAt,finishedAt:health.finishedAt,
      cycleSeconds:Math.floor((Date.parse(health.finishedAt)-Date.parse(health.startedAt))/1000),
    })};
  }
  const wrapped=input&&Object.hasOwn(input,'recordedAt')&&Object.hasOwn(input,'result');
  const scopedLedger=wrapped&&input.version===2;
  if(wrapped&&Object.keys(input).length!==(scopedLedger?ledgerFields.length:2)) throw invalidLedger();
  if(scopedLedger&&(!ledgerFields.every(key=>Object.hasOwn(input,key))||
    typeof input.claimId!=='string'||!/^\d{1,15}(?:-[1-9]\d{0,2})?$/.test(input.claimId)||
    typeof input.packetHash!=='string'||!/^[a-f0-9]{64}$/.test(input.packetHash)||
    !Array.isArray(input.claimedSymbols)||!input.claimedSymbols.length||
    !input.claimedSymbols.every(krxSymbol)||new Set(input.claimedSymbols).size!==input.claimedSymbols.length))throw invalidLedger();
  const body=wrapped?input.result:input;
  const state=koreanDesktopState(body), report=state.snapshot.publication, at=report.at;
  const ledgerAt=wrapped?iso(input.recordedAt):null;
  if(wrapped&&(!ledgerAt||ledgerAt<at||state.check.state!=='complete'||state.observationOnly||
    scopedLedger&&(body.ruleBased===true||body.engine==='local-rules'||ledgerAt!==input.recordedAt||
      Date.parse(ledgerAt)-Date.parse(at)>=krxBarMs||Date.parse(ledgerAt)>now+300000))) {
    throw Error('수동 판정 원장의 기록 시각과 결과 유형을 확인하세요.');
  }
  // Check local file consistency only. The original packet, hash and operator are not independently verified.
  const claimed=scopedLedger?new Set(input.claimedSymbols):null;
  const sourceRows=claimed?new Map(body.rows.map(row=>[row.symbol,row])):null;
  if(claimed&&((Object.hasOwn(body,'claimId')&&body.claimId!==input.claimId)||
    [...claimed].some(symbol=>!sourceRows.has(symbol))||
    body.rows.some(row=>explicitLedgerRow(row)&&!claimed.has(row.symbol))))throw invalidLedger();
  if(claimed){
    // A v2 file represents a single manual claim. A full claim can save
    // ordinary debates and skip/debate hypothetical alternatives, while an
    // urgent claim can save only urgent reviews (at most one symbol).
    // Unreviewed roster rows do not establish a claimed decision lane.
    const explicit=body.rows.filter(explicitLedgerRow);
    const ordinary=claimed.size<=krxBudgetCaps.fullSymbols&&
      explicit.filter(row=>row.route==='debate').length<=krxBudgetCaps.maxDebates&&
      explicit.every(row=>row.riskReview==null&&(row.route==='debate'||
        row.route==='skip'&&Object.hasOwn(row,'auditAlternative')&&
        (!Object.hasOwn(row,'targetBps')||row.targetBps===row.currentBps)));
    const urgent=claimed.size<=krxBudgetCaps.urgentSymbols&&explicit.every(row=>row.route==='urgent');
    if(!ordinary&&!urgent)throw invalidLedger();
    // An actual writer checks the age and urgent target at record time,
    // not just the original snapshot time. This still proves no execution.
    try{assertFreshDecision(body,new Date(ledgerAt));}catch{throw invalidLedger();}
  }
  const failed=state.check.state==='error';
  // A producer-declared scoped repair is not a full account, even if its
  // receipt is stale or malformed. Keep its per-symbol observation only.
  const scopedRules=state.ruleBased&&body.ruleReport?.scope!=null;
  const rules=state.ruleBased?ruleReceipt(body,at,failed,now):null;
  const watch=state.observationOnly&&!state.ruleBased&&!failed?watchReceipt(body):null;
  const trace=watch?normaliseKrxDispatchRecord(body.dispatchTrace):null;
  const checkedMs=Date.parse(at),startMs=Date.parse(trace?.startedAt);
  const sameStartSlot=startMs>=checkedMs&&Math.floor(startMs/krxBarMs)===Math.floor(checkedMs/krxBarMs);
  const urgentTrace=trace?.requestedModel==='claude-opus-5-5';
  // The dashboard can read a local request receipt but must not attach it to a route
  // that the runtime could not have dispatched; keep the actual observation itself.
  const knownRequested=watch?.requested??watch?.symbols;
  const traceMatchesRoute=trace&&watch.model.requested<=(urgentTrace?krxBudgetCaps.urgentSymbols:krxBudgetCaps.fullSymbols)&&
    report.routing.filter(row=>knownRequested.has(row.symbol)).every(({route})=>
      urgentTrace?route==='urgent':['skip','debate'].includes(route));
  // Older standalone receipts remain viewable, but an unbound embedded receipt
  // cannot identify a watch. Timing, model and response count can all collide.
  const sameDispatch=trace?.version===2&&body.dispatchId===trace.dispatchId&&!watch.scopeMismatch;
  const dispatch=sameDispatch&&traceMatchesRoute&&trace.responseCount===watch.model.responded&&sameStartSlot&&
    Date.parse(trace.finishedAt)<=now+300000?trace:null;
  const holdingSweep=rules&&!failed&&checkedMs<=now&&Date.parse(rules.generatedAt)<=now&&body.ruleReport.scope==null
    ?normaliseKrxHoldingSweep(body.ruleReport,body.rows,at):null;
  const kind=ledgerAt?'ledger':state.ruleBased?'rules':state.observationOnly?'watch':'result';
  const status=failed?'결과 파일에 점검 실패가 기록됨'
    :claimed?'검토권 범위를 담은 수동 원장 파일 · 실행 확인 아님'
    :ledgerAt?'수동 판정 원장 기록 있음'
    :rules?.scope==='unanswered'?'미응답 종목만 규칙으로 보완'
    :scopedRules?'일부 종목 파일 · 관찰 범위 검증 미확인'
    :rules?'규칙 관찰 기록 있음'
    :watch?'자동 관찰 응답 기록 있음'
    :'결과 파일의 경로와 메모만 표시 · 단계 실행은 확인되지 않음';
  const rows=report.routing.map(row=>{
    const quoteAt=row.quoteAt&&row.quoteAt<=at?row.quoteAt:null;
    const response=watch?.symbols.has(row.symbol)===true;
    const requested=watch?.requested;
    const requestStatus=response||requested?.has(row.symbol)?'requested':requested?'not-requested':null;
    const ledgerScope=claimed?(claimed.has(row.symbol)?
      (explicitLedgerRow(sourceRows.get(row.symbol))?'decision':'claimed-reference'):'outside-claim'):null;
    const saved=ledgerAt&&(!claimed||ledgerScope==='decision');
    const nodes=[...(quoteAt?['data']:[]),...(response?['watch']:[]),...(rules?['rulesDoc']:[]),...(saved?['saved']:[])];
    const stop=row.waiting?'시세 반응 대기 또는 시세 근거 불일치'
      :failed?'결과 파일에 점검 실패가 기록됨'
      :rules?.cause||null;
    return {symbol:row.symbol,name:row.name,route:row.route,notes:row.note,quoteAt,newsAt:row.newsAt,
      sources:row.sources,conditions:row.invalidate,stop,response,requestStatus,nodes,...(ledgerScope?{ledgerScope}:{})};
  });
  return {state:scopedRules?null:demo?{...state,demo:true}:state,record:freeze({kind,...(demo?{demo:true}:{}),
    label:demo?'예시 결과 파일':failed?'점검 실패':rules?.scope==='unanswered'?'미응답 규칙 보완':
      ({ledger:'수동 판정 원장',rules:'규칙 관찰',watch:'자동 관찰',result:'가져온 분석 결과'})[kind],
    at,rows,nodes:[],status:demo?'예시 자료 · 실제 사용자 운용 기록이 아님 · '+status:status,ledgerAt,generatedAt:rules?.generatedAt||null,ruleScope:rules?.scope||null,model:watch?.model||null,dispatch,...(holdingSweep?{holdingSweep}:{}),
  })};
}
