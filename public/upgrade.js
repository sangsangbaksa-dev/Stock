// 엔진 화면: 이번 회차에 엔진이 무엇을 하는지, 확대를 막는 장치의 상태, 비용 뺀 성적만 보여 준다.
// 숫자는 전부 사용자가 불러온 두 파일에서 나온다.
//  - 결과 파일(market-desk-result.json): 대시보드·상세항목과 같은 검증기를 거친다.
//  - 검토 계획(npm run kr:agent-review 출력): 경로·후보 범위·급변 차단·3연속 손실 상태·단계.
// 파일이 없으면 '예시'라고 밝힌 데이터만 쓰고, 확인하지 못한 항목은 통과로 표시하지 않는다.
import {currentView,demoInput,kst,loadSaved,pct,plain,signedWon,tone,won} from './site-data.js';
import {parseFlowImport} from './flow-observation.js';
import {startShell,el} from './site-shell.js';
import {circuitRules,krxCircuit} from './krx-circuit.js';
import {koDay,krxPostEventLabel,krxPostEventRelease} from './krx-event-guard.js';
import {isKrxSession,missingCompletedKrxClose} from './krx-sessions.js';
import {krxReviewRoles} from './krx-review-roles.js';
import {krxSymbol} from './krx-result.js';
import {preflightNextBoundary} from './agent-workbench-core.js';
import {STRIKE_LIMIT} from './krx-three-strike.js';
import {riskBoard} from './site-risk.js';
import {auditKey,auditStrike,commandRow,drop,isAudit,load,renderFlow,renderMemory,renderPreflight,replayKey,replayKind,replaySummary,startSpec,store} from './engine-tools.js';

export const planKey='market-desk:engine-plan';
const slotMs=30*60*1000;
const routes=new Set(['ordinary','urgent','hold','rules','status-only']);
const scopes=new Set(['paper-increase-review','reduce-only']);
const proofs=new Set(['pinned-pair','missing-pinned-pair']);
const strikes=new Set(['not-provided','unreadable','no-data','normal','watch','safety']);
const text=(v,n=300)=>typeof v==='string'?v.trim().slice(0,n):'';
const int=(v,lo,hi)=>Number.isSafeInteger(v)&&v>=lo&&v<=hi?v:null;
const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(Date.parse(v)).toISOString():null;

export const routeLabel={
  ordinary:'일반 심층 검토',urgent:'긴급 독립 위험 검토',hold:'유지 · 검토 열지 않음',
  rules:'규칙 관찰만',['status-only']:'상태 확인만',
};
export const scopeLabel={'paper-increase-review':'확대까지','reduce-only':'축소만'};
const resultRoute={skip:'유지 관찰',debate:'일반 토론',urgent:'긴급 확인'};

// ── 검토 계획 읽기 ────────────────────────────────────────────
function postEvent(v){
  if(v==='clear'||v==='unknown')return {status:v};
  if(v&&typeof v==='object'&&/^\d{8}$/.test(v.date??'')&&isKrxSession(v.date.slice(0,4)+'-'+v.date.slice(4,6)+'-'+v.date.slice(6))&&int(v.moveBps,-10000,10000)!==null&&Number.isFinite(v.volumeRatio)&&v.volumeRatio>=0)
    return {status:'event',date:v.date,moveBps:v.moveBps,volumeRatio:v.volumeRatio};
  return {status:'unknown'};
}
const dayIso=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v?v:null;
function dilutionOf(v){
  if(v?.status==='dilution')return {status:'dilution',source:v.source==='filing'?'filing':'shares',date:dayIso(v.date)};
  return {status:['clear','partial'].includes(v?.status)?v.status:'unknown'};
}
function watchOf(v,checkedAt){
  if(!v||typeof v!=='object'||!['none','partial','full'].includes(v.status))return null;
  const b=v.backfill,from=dayIso(v.from),to=dayIso(v.to),missing=int(v.missingWeekdays,0,400);
  const checkedDay=checkedAt?new Date(Date.parse(checkedAt)+9*3600000).toISOString().slice(0,10):null;
  const full=v.status==='full',rangeValid=from&&to&&to===checkedDay&&Date.parse(to)-Date.parse(from)===180*86400000;
  const status=full&&missing>0?'partial':full&&(!rangeValid||missing!==0||v.firstMissing!=null||v.lastMissing!=null)?'unknown':v.status;
  return {status,from,to,missingWeekdays:missing,
    firstMissing:dayIso(v.firstMissing),lastMissing:dayIso(v.lastMissing),lastCheckedAt:iso(v.lastCheckedAt),
    backfill:b&&typeof b==='object'?{from:dayIso(b.from),to:dayIso(b.to),count:int(b.count,0,1e5)}:null,
    sharesSessions:int(v.sharesSessions,0,400),lookbackSessions:int(v.lookbackSessions,1,400)};
}
const planTime=(v,label)=>{
  if(v==null||v==='')return null; // older plans did not contain every timestamp
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(v)||!dayIso(v.slice(0,10))||!iso(v))throw Error('검토 계획 '+label+' 시각 형식이 잘못됐어요.');
  return iso(v);
};
export function readEnginePlan(raw,{now=Date.now()}={}){
  if(raw?.kind!=='krx-agent-review-plan'||raw.market!=='KRX'||raw.mode!=='paper-only'||raw.noLiveOrders!==true)
    throw Error('kr:agent-review가 만든 한국장 검토 계획이 아니에요.');
  if(!routes.has(raw.route))throw Error('검토 계획의 경로 값을 알 수 없어요.');
  const preparedAt=planTime(raw.preparedAt,'작성'),checkedAt=planTime(raw.checkedAt,'점검');
  if(!Number.isFinite(now))throw Error('관측 시각을 확인할 수 없어요.');
  if(checkedAt&&Date.parse(checkedAt)>now)throw Error('검토 계획의 점검 시각이 미래예요.');
  if(checkedAt&&preparedAt&&Date.parse(preparedAt)<Date.parse(checkedAt))throw Error('검토 계획이 점검보다 먼저 작성됐어요.');
  if(preparedAt&&Date.parse(preparedAt)>now+5*60000)throw Error('검토 계획의 작성 시각이 미래예요.');
  const candidates=(Array.isArray(raw.candidates)?raw.candidates:[]).slice(0,20).flatMap(c=>
    krxSymbol(c?.symbol)&&scopes.has(c.scope)?[{symbol:c.symbol,name:text(c.name,60)||null,scope:c.scope,postEvent:postEvent(c.postEvent),
      proof:proofs.has(c.paperChangeProof)?c.paperChangeProof:null,dilution:c.dilution?dilutionOf(c.dilution):null}]:[]);
  if(new Set(candidates.map(c=>c.symbol)).size!==candidates.length)throw Error('검토 계획의 후보 종목 코드가 중복되었습니다.');
  const s=raw.threeStrike;
  let strike=s&&strikes.has(s.state)?{state:s.state,streak:int(s.streak,0,999),scored:int(s.scored,0,1e6),limit:s.limit===STRIKE_LIMIT?STRIKE_LIMIT:null,unresolvedOutcomes:Object.hasOwn(s,'unresolvedOutcomes')?int(s.unresolvedOutcomes,0,1e6):0}:null;
  if(strike&&['normal','watch','safety','no-data'].includes(strike.state)){
    const {state,streak,scored,limit}=strike;
    const valid=streak!==null&&scored!==null&&limit===STRIKE_LIMIT&&strike.unresolvedOutcomes!==null&&streak<=scored&&state===(scored===0?'no-data':streak>=STRIKE_LIMIT?'safety':streak===STRIKE_LIMIT-1?'watch':'normal');
    if(!valid)strike={...strike,state:'unreadable',streak:null,limit:STRIKE_LIMIT};
  }
  const stageModel=v=>typeof v==='string'&&v.trim().length<=80&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v)?v.trim():'';
  const stageMap=new Map();
  if(Array.isArray(raw.stages)&&raw.stages.length>32)throw Error('검토 계획의 역할 목록이 너무 깁니다.');
  for(const r of Array.isArray(raw.stages)?raw.stages:[]){
    const name=text(r?.name,60),label=text(r?.label,60);if(!name||!label)continue;
    const stage={name,label,model:stageModel(r.model),effort:text(r.effort,20)},prior=stageMap.get(name);
    if(prior&&(prior.model!==stage.model||prior.effort!==stage.effort))throw Error('검토 계획의 같은 역할에 서로 다른 모델 또는 설정이 기록되었습니다.');
    if(!prior)stageMap.set(name,stage);
  }
  const stages=[...stageMap.values()];
  // A named Astra/GPT plan is not evidence of a callable local provider or
  // compatibility with the older Claude-specific claim and usage commands.
  const alternateModel=stages.some(s=>/\b(?:astra|gpt[- ]|openai)/i.test(s.model));
  const alerts=raw.holdingAlerts,checkedHoldings=int(raw.checkedHoldings,0,99),expectedHoldings=int(raw.expectedHoldings,0,99);
  // A manual review plan can only be opened after all configured holdings
  // have been checked. An empty configured portfolio legitimately uses 0/0.
  // Never let a malformed or filtered-out missing-holdings row hide a gap.
  const holdingEvidenceInvalid=checkedHoldings===null||expectedHoldings===null||checkedHoldings!==expectedHoldings||
    (alerts!=null&&(typeof alerts!=='object'||Array.isArray(alerts)||
      Object.hasOwn(alerts,'source')&&alerts.source!=='configured'||
      Object.hasOwn(alerts,'unverified')&&(!Array.isArray(alerts.unverified)||alerts.unverified.length>0)));
  const maxDebates=int(raw.maxDebates,0,5),pinned=candidates.filter(c=>c.proof==='pinned-pair').length,reported=Object.hasOwn(raw,'evidenceReadyDebates');
  const capacityInvalid=raw.route==='ordinary'&&(maxDebates===null||maxDebates<=0||
    reported&&(int(raw.evidenceReadyDebates,0,5)!==maxDebates||maxDebates!==Math.min(5,pinned)));
  return {
    route:raw.route,reason:capacityInvalid?'일반 토론 가능 종목 수와 확인된 근거가 일치하지 않습니다. 새 검토 계획을 만들기 전에는 규칙 관찰만 합니다.':text(raw.reason)||null,preparedAt,checkedAt,
    stale:checkedAt?now-Date.parse(checkedAt)>=slotMs:null,
    checkedHoldings,expectedHoldings,holdingEvidenceInvalid,
    maxDebates,capacityInvalid,alternateModel,candidates,strike,stages,dilutionWatch:watchOf(raw.dilutionWatch,checkedAt),
    urgentStart:raw.requiresExplicitUrgentStart===true,
    unverified:(Array.isArray(alerts?.unverified)?alerts.unverified:[]).filter(a=>krxSymbol(a?.symbol)).slice(0,10)
      .map(a=>({symbol:a.symbol,reason:text(a.reason,160)})),
  };
}

// 예시 데이터(대시보드와 같은 가상 5종목)에 맞춘 예시 계획. 결과 파일도 예시일 때만 쓴다.
export function demoPlan(now=Date.now()){
  const checkedAt=demoInput(now).checkedAt;
  return readEnginePlan({version:1,kind:'krx-agent-review-plan',market:'KRX',mode:'paper-only',noLiveOrders:true,
    route:'ordinary',reason:null,checkedAt,preparedAt:checkedAt,checkedHoldings:5,expectedHoldings:5,maxDebates:2,
    candidates:[
      {symbol:'000660',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair'},
      {symbol:'035420',scope:'reduce-only',postEvent:{date:checkedAt.slice(0,10).replaceAll('-',''),moveBps:-640,volumeRatio:2.1},paperChangeProof:'pinned-pair'},
      {symbol:'005380',scope:'reduce-only',postEvent:'clear',paperChangeProof:'missing-pinned-pair',
        dilution:{status:'dilution',source:'filing',date:checkedAt.slice(0,8)+'01'}},
    ],
    dilutionWatch:{status:'partial',from:null,to:checkedAt.slice(0,10),missingWeekdays:3,backfill:null,sharesSessions:4,lookbackSessions:120},
    threeStrike:{state:'watch',streak:2,scored:9,limit:3},
    stages:['triage','pro','con','evidence','risk','counter','judge','validate'].map(k=>krxReviewRoles[k]),
  },{now:Date.parse(checkedAt)});
}

// 예시 결과의 종목 행. 예시 계획의 후보는 '일반 토론'에 올라온 것으로 맞춰야 두 칸이 어긋나지 않는다.
export function demoRows(plan,now=Date.now()){
  const picked=new Set((plan?.candidates||[]).map(c=>c.symbol));
  return parseFlowImport(demoInput(now)).record.rows.map(r=>({...r,route:picked.has(r.symbol)?'debate':r.route,notes:'예시 데이터',conditions:''}));
}

// ── 확대를 막는 장치 ─────────────────────────────────────────
// state: ok(통과) · pause(보류) · stop(축소·유지만) · unknown(확인 못 함 → 통과 아님)
// blocks: 실제로 걸린 것 하나하나 {who, what, release}. release는 계산할 수 있을 때만 채우고, 아니면 null이다.
export const commands={
  review:'npm run --silent kr:agent-review -- 점검.json 감사.json > 계획.json',
  audit:'npm run --silent kr:audit -- 감사근거.json > 감사.json',
  backfill:'npm run kr:events -- --backfill',
};
const kstDay=ms=>new Date(ms+9*3600000).toISOString().slice(0,10);
const kstYear=t=>{const n=typeof t==='number'?t:Date.parse(t);return Number.isFinite(n)?new Date(n+9*3600000).getUTCFullYear():null;};

// history가 null이면 결과 파일 자체가 없는 것, 빈 배열이면 파일은 있는데 평가 기록이 없는 것이다.
// Both sources are review evidence, not interchangeable permissions. A
// contradicted permissive plan may never hide a stricter independent audit.
function resolveStrike(plan,audit,now){
  const saved=plan?.strike,other=auditStrike(audit,{now});
  const hasPlan=saved&&saved.state!=='not-provided';
  if(!hasPlan){const choice=other||saved;return {choice:choice?.unresolvedOutcomes&& !['safety','unreadable'].includes(choice.state)?{...choice,state:'incomplete-evidence'}:choice,conflict:false,other};}
  if(!other)return {choice:saved.unresolvedOutcomes&&!['safety','unreadable'].includes(saved.state)?{...saved,state:'incomplete-evidence'}:saved,conflict:false,other};
  const conflict=['state','streak','scored','limit','unresolvedOutcomes'].some(k=>(saved[k]??0)!==(other[k]??0));
  if(!conflict)return {choice:other.unresolvedOutcomes&&!['safety','unreadable'].includes(other.state)?{...other,state:'incomplete-evidence'}:saved,conflict:false,other};
  const strict=[saved,other].find(x=>x.state==='unreadable')||[saved,other].find(x=>x.state==='safety');
  return {choice:strict||{...saved,state:'conflicting'},conflict:true,other};
}

const holdingBlocked=plan=>!!plan&&['ordinary','urgent'].includes(plan.route)&&(plan.holdingEvidenceInvalid===true||plan.holdingQuoteInvalid===true||plan.holdingRosterMismatch===true||!Number.isSafeInteger(plan.checkedHoldings)||!Number.isSafeInteger(plan.expectedHoldings)||plan.checkedHoldings<0||plan.checkedHoldings!==plan.expectedHoldings||!!plan.unverified?.length);

export function engineGates({history,plan,audit=null,names=new Map(),now=Date.now(),initialCapital=null,calendar,startedAt=null,resultCheckedAt=null,valuationGap=false,fillsAfterMark=0,exposureLimits=null}){
  const year=kstYear(plan?.checkedAt??plan?.preparedAt);
  const nameOf=symbol=>names.get(symbol)||(plan?.candidates||[]).find(c=>c.symbol===symbol)?.name||symbol;
  const points=(history||[]).map(p=>({t:p.t,value:p.v}));
  const c=krxCircuit(points,undefined,{initialCapital,calendar,startedAt});
  const evalAt=c?Date.parse(c.at):null,evalDay=c?kstDay(evalAt):null;
  // Prior observations remain visible, but cannot pass today's account gate
  // once a completed exchange session (including its closing mark) is missing.
  const missingCurrent=!!c&&(c.freshnessMissing||missingCompletedKrxClose(evalAt,now,calendar));
  const incomplete=valuationGap===true||Number.isSafeInteger(fillsAfterMark)&&fillsAfterMark>0;
  const staleNormal=(missingCurrent||incomplete)&&c?.state==='normal';
  const asOf=c?koDay(evalDay,year)+' 평가 기준이에요. '+(missingCurrent?'그 뒤 거래일 평가 또는 마지막 마감 평가가 없어 지금과 다를 수 있어요. ':'')+(incomplete?'최근 원장에 반영된 보유·현금의 새 공통 평가가 없습니다. ':''):'';

  const back=missingCurrent||incomplete||!c?.release?null:c.release.atLeast?`다음 거래일 평가액이 ${won(Math.ceil(c.release.atLeast))} 이상이면 풀려요.`
    :`다음 거래일 평가액이 ${won(Math.ceil(c.release.above))}보다 높으면 풀려요.`;
  const circuit={key:'circuit',title:'낙폭 차단기',scope:'account',
    rule:'하루 −3% · 3거래일 연속 하락이면 쉬어 가기 · 고점 대비 낙폭은 표시만(검산상 멈추면 손해)',
    ...(c?{state:c.state==='halt'?'stop':c.state==='cooldown'?'pause':c.state==='unknown'||staleNormal?'unknown':'ok',headline:staleNormal?'최근 평가 미확인':c.headline,
      figure:drawText(c.drawdownPct),figureNote:c.peakBasis==='recorded-marks'?'기록 내 고점 대비':'고점 대비',detail:asOf+(staleNormal?'최근 계좌 위험을 확인하지 못했습니다. 새 평가 기록이 필요해요.':c.detail),release:back,
      blocks:['normal','unknown'].includes(c.state)?[]:[{who:'계좌 전체',what:c.headline+(c.state==='cooldown'?` (${[c.lastDayPct<=-circuitRules.dayLossPct?'하루 '+drawText(c.lastDayPct):'',c.streak>=circuitRules.losingStreak?c.streak+'거래일 연속 하락':''].filter(Boolean).join(' · ')})`:''),release:back}]}
      :{state:'unknown',headline:history?'평가 기록 부족':'결과 파일 없음',figure:'—',figureNote:'고점 대비',release:null,blocks:[],
        detail:history?'공통 평가 시점이 두 번 이상 있어야 계산돼요.':'평가 기록이 든 결과 파일을 불러오면 계산해요.'})};

  const differentRound=plan?.checkedAt&&resultCheckedAt&&Date.parse(plan.checkedAt)!==Date.parse(resultCheckedAt);
  if(differentRound&&circuit.state==='ok')Object.assign(circuit,{state:'unknown',headline:'결과·계획 회차 불일치',detail:'결과와 검토 계획의 점검 시각이 달라 확대 검토를 보류합니다.',release:null});
  const resolved=resolveStrike(plan,audit,now),s=resolved.choice;
  const limit=STRIKE_LIMIT;
  const streakFig=s&&Number.isInteger(s.streak)?`${s.streak}/${limit}`:'—';
  const strikeState=s?.state??(plan?'plan-without':'none');
  const strikeText={
    none:['unknown','계획·감사 파일 없음','검토 계획이나 감사 파일을 불러오면 비용 뺀 성적으로 계산한 상태가 보여요.',null,'미확인'],
    'plan-without':['unknown','계획에 연속 손실 없음','이 계획은 검토를 열지 않아 연속 손실을 담지 않았어요. 감사 파일을 불러오면 계산해요.',null,'미확인'],
    'not-provided':['unknown','감사 결과 미제공','감사 파일 없이 만든 계획이라 연속 손실을 확인하지 않았어요. 감사 파일을 불러오면 계산해요.',null,'미확인'],
    conflicting:['unknown','계획·감사 불일치','두 자료의 연속 손실 근거가 달라 확대 검토를 보류합니다.','일치하는 감사 파일로 검토 계획을 다시 만들면 확인할 수 있어요.','미확인'],
    'incomplete-evidence':['unknown','감사 결과 근거 부족','저장된 판단의 미채점 근거가 남아 있어 확대 검토를 보류합니다.','누락 근거를 확인한 감사 파일과 검토 계획을 다시 만들어요.','미확인'],
    unreadable:['stop','감사 파일 읽기 실패','읽지 못한 기록은 깨끗한 기록으로 치지 않아 확대 토론을 열지 않아요.','감사 파일을 다시 만들고 그 파일로 계획을 새로 만들면 풀려요.','차단'],
    'no-data':['ok','채점된 판단 없음','평가 기간이 끝난 판단이 아직 없어요. 성적이 없다는 뜻이지 잘했다는 뜻은 아니에요.',null,'해당 없음'],
    normal:['ok','정상',`채점 ${s?.scored??'—'}건, 마지막 연속 손실 ${s?.streak??'—'}건이에요.`,null,'통과'],
    watch:['pause','한 건 더 지면 닫힘',`비용 빼고 ${s?.streak??'—'}건 연속 손실이에요. 아직 닫히진 않았고, 다음 채점도 손실이면 확대 토론을 닫아요.`,'더 늦게 확정된 묶음의 손익이 모두 0bp 이상이면 연속 손실이 0건으로 돌아가요.','주의'],
    safety:['stop','안전 모드',`비용 빼고 ${s?.streak??'—'}건 연속 손실이에요. 확대 토론을 열지 않고 축소만 봐요.`,'더 늦게 확정된 묶음의 손익이 모두 0bp 이상이면 풀려요.','차단'],
  }[strikeState];
  const strike={key:'strike',title:'3연속 손실 안전 모드',scope:'account',rule:'채점한 판단이 비용 빼고 3건 연속 손실이면 확대 중지',
    state:strikeText[0],headline:strikeText[1],figure:streakFig,figureNote:'연속 손실 / 기준',detail:strikeText[2]+(resolved.conflict?' 계획과 감사가 불일치하여 더 보수적인 상태를 표시합니다.':''),release:resolved.conflict?'일치하는 감사 파일로 검토 계획을 다시 만들면 확인할 수 있어요.':strikeText[3],pill:strikeText[4],
    blocks:strikeText[3]?[{who:'계좌 전체',what:['unreadable','conflicting','incomplete-evidence'].includes(strikeState)?strikeText[1]:`${s.streak??'—'}건 연속 손실, ${strikeState==='watch'?'한 건 더 지면 확대 중지':'안전 모드'}`,release:resolved.conflict?'일치하는 감사 파일로 검토 계획을 다시 만들면 확인할 수 있어요.':strikeText[3],...(strikeState==='watch'?{warn:true}:{})}]:[],
    commands:['none','plan-without','not-provided','unreadable','conflicting','incomplete-evidence'].includes(strikeState)?[commands.audit]:[]};

  const cands=plan?.candidates||[];
  const blocked=cands.flatMap(x=>eventBlock(x,nameOf(x.symbol),year));
  const event={key:'event',title:'급변 5일 차단',scope:'symbol',rule:'최근 5거래일 ±4%·거래량 1.5배 또는 ±8% 하루가 있으면 그 종목은 확대 안 함',
    figure:cands.length?`${blocked.length}/${cands.length}`:'—',figureNote:'막힌 후보 / 후보',blocks:blocked,release:null,
    ...(!plan?{state:'unknown',headline:'계획 파일 없음',detail:'후보별 일봉 판정은 검토 계획에 들어 있어요.'}
      :!cands.length?{state:'unknown',pill:'대상 없음',headline:'후보 없음',detail:'이번 회차에 검토할 후보가 없어 판정하지 않았어요.'}
      :blocked.length?{state:'pause',headline:`${blocked.length}종목 확대 차단`,detail:'보유 중이면 축소만 검토해요. 그사이 급변이 또 나오면 그날부터 다시 세요.'}
      :{state:'ok',headline:'급변 없음',detail:`후보 ${cands.length}종목 모두 최근 5거래일 급변이 없어요.`})};

  // 희석 차단은 확인된 공시·신주 상장만 막는다. 공시 기록이 빈 날은 '없음'이 아니라 '못 봄'이라 따로 알린다.
  const w=plan?.dilutionWatch,diluted=cands.flatMap(x=>dilutionBlock(x,nameOf(x.symbol),year));
  const unseen=cands.filter(x=>x.dilution?.status!=='clear'&&x.dilution?.status!=='dilution');
  const sharesComplete=w?.sharesSessions!==null&&w?.lookbackSessions===120&&w.sharesSessions>=w.lookbackSessions;
  const coverage=!w?'':w.status==='full'?'최근 180일 공시를 빈 날 없이 확인했어요.'
    :w.status==='none'?'공시 기록이 없어 희석 공시를 못 봐요.'
    :w.status==='unknown'?'공시 확인 범위나 기록 건수가 일치하지 않아 확인할 수 없어요.'
    :`공시 기록이 없는 평일이 ${w.missingWeekdays??'—'}일${w.firstMissing?` (${koDay(w.firstMissing,year)}~${koDay(w.lastMissing,year)})`:''} 있어요. 그날 공시는 못 봤어요.`;
  const shares=w&&w.sharesSessions!==null?` 상장주식수 기록 ${w.sharesSessions}/${w.lookbackSessions??120}거래일.`:'';
  const unseenText=unseen.length?` 상장주식수 확인 범위가 부족하거나 미확인인 후보: ${unseen.map(x=>nameOf(x.symbol)).join(', ')}.`:'';
  const dilution={key:'dilution',title:'희석 120일 차단',scope:'symbol',rule:'최근 120거래일 상장주식수 +1% 이상이나 180일 안 유상증자·CB·BW·EB·행사·추가상장 공시가 있으면 확대 안 함',
    figure:cands.length?`${diluted.length}/${cands.length}`:'—',figureNote:'막힌 후보 / 후보',blocks:diluted,release:null,
    commands:w&&w.status!=='full'?[commands.backfill]:[],
    ...(!plan?{state:'unknown',headline:'계획 파일 없음',detail:'후보별 희석 판정은 검토 계획에 들어 있어요.'}
      :diluted.length?{state:'pause',headline:`${diluted.length}종목 확대 차단`,detail:('보유 중이면 축소만 검토해요. '+coverage+unseenText).trim()}
      :!w?{state:'unknown',headline:'공시 기록 범위 모름',detail:'이 계획에는 공시 감시 범위가 없어요. 새 점검으로 다시 만들면 보여요.'}
      :w.status==='full'&&!cands.length?{state:'unknown',pill:'대상 없음',headline:'후보 없음',detail:'이번 회차에 검토할 후보가 없어 판정하지 않았어요. '+coverage+shares}
      :w.status==='full'&&sharesComplete&&!unseen.length?{state:'ok',headline:'희석 없음',detail:`후보 ${cands.length}종목에 확인된 희석이 없어요. `+coverage+shares}
      :{state:'unknown',headline:w.status==='none'?'공시 기록 없음':w.status==='partial'?'공시 기록 빈 날 있음':w.status==='unknown'?'공시 확인 범위 불일치':'상장주식수 미확인',detail:coverage+shares+unseenText})};

  const list=[circuit,strike,event,dilution];
  if(Array.isArray(exposureLimits)){
    const over=exposureLimits.filter(x=>x.state==='over'),unknown=exposureLimits.filter(x=>x.state!=='ok'&&x.state!=='over');
    const state=over.length?'stop':unknown.length||exposureLimits.length!==4?'unknown':'ok';
    const describe=rows=>rows.map(x=>[x.label,x.text].filter(Boolean).join(' ')).join(' · ');
    list.push({key:'exposure',title:'계좌 보유 한도',scope:'account',state,
      rule:'종목·업종 30% 이하, 최대 10종목, 현금 20% 이상. 기존 초과는 확대 대신 비중을 줄이는 방향만 가능.',
      headline:over.length?'보유 한도 초과':state==='unknown'?'보유 한도 미확인':'보유 한도 이내',
      figure:exposureLimits.length===4?String(exposureLimits.filter(x=>x.state==='ok').length)+'/4':'—',figureNote:'확인된 통과 항목',
      detail:over.length?'한도 밖: '+describe(over)+'. 기존 위험을 낮추기 전에는 다른 후보도 확대하지 않아요.':state==='unknown'?'확인되지 않은 한도: '+(describe(unknown)||'공통 평가 기록 없음')+'. 확인 전에는 확대하지 않아요.':'공통 평가 기준 네 가지 보유 한도를 지켰어요.',
      release:over.length||state==='unknown'?'새 공통 평가와 일치하는 계획에서 모든 한도를 다시 확인해 주세요.':null,
      blocks:over.map(x=>({who:'계좌 전체',what:x.label+' '+x.text,release:'해당 한도를 줄이고 새 평가로 확인'}))});
  }
  if(holdingBlocked(plan))list.push({key:'holding-sweep',title:'보유 전체 점검',scope:'account',state:'unknown',
    rule:'설정 보유 전부 확인 후에만 모델 검토 경로를 열 수 있어요.',
    headline:'보유 전수 확인 미완료',figure:`${plan.checkedHoldings??'—'}/${plan.expectedHoldings??'—'}`,figureNote:'확인 / 전체',
    detail:plan.holdingRosterMismatch?`결과 파일의 실제 보유 ${plan.actualHoldings}종목과 계획의 확인 수가 다르거나 최대 10종목을 초과합니다. 다른 후보도 검토를 열지 않아요.`:plan.holdingQuoteInvalid?'현재 보유 비중 또는 최신 30분 이내 시세가 확인되지 않습니다. 다른 후보도 검토를 열지 않아요.':'일부 보유 근거가 없거나 확인 수가 일치하지 않습니다. 다른 후보도 검토를 열지 않아요.',
    release:'새 전체 점검 및 검토 계획을 불러오세요.',blocks:[{who:'계좌 전체',what:'보유 전체 자료 미확인',release:'전체 보유를 다시 확인'}]});
  if(plan?.capacityInvalid)list.push({key:'ordinary-capacity',title:'일반 토론 근거',scope:'account',state:'unknown',rule:'공시와 가격을 확인한 종목만 일반 검토를 열 수 있어요.',headline:'토론 근거 미확인',figure:String(plan.maxDebates??'—'),figureNote:'계획에 적힌 토론 수',detail:'토론 가능 종목 수와 확인한 후보 근거가 맞지 않습니다. 계획을 다시 만들어 주세요.',release:'전체 점검으로 새 계획을 확인하세요.',blocks:[{who:'계좌 전체',what:'일반 토론 근거 수 미확인',release:'새 검토 계획 확인'}]});
  if(plan?.alternateModel&&['ordinary','urgent'].includes(plan.route))list.push({key:'planned-model-route',title:'계획 모델 실행 경로',scope:'account',state:'unknown',rule:'모델 이름만으로 실제 실행·검토권을 확인하지 않습니다.',headline:'Astra 실행 미확인',figure:'—',figureNote:'실제 실행 근거',detail:'Astra/GPT 모델이 기록된 계획입니다. 이 파일만으로 로컬 실행 경로와 검토권을 확인할 수 없습니다.',release:'현재 로컬 모델 설정과 실제 실행 기록을 확인하세요.',blocks:[{who:'계좌 전체',what:'모델 실행 경로 미확인',release:'실제 Astra 실행 근거 확인'}]});
  return {list,verdict:verdictOf(list,plan)};
}
const drawText=v=>{const t=plain(Math.abs(v),1);return (v<0&&t!=='0.0'?'−':v>0&&t!=='0.0'?'+':'')+t+'%';};

function eventBlock(x,who,year){
  if(x.postEvent.status==='unknown')return [{symbol:x.symbol,who,what:'일봉 미확인',release:'완료 일봉 26개가 확인되면 다시 판정해요.'}];
  if(x.postEvent.status!=='event')return [];
  const day=krxPostEventRelease(x.postEvent);
  return [{symbol:x.symbol,who,what:krxPostEventLabel(x.postEvent),
    release:day?`급변이 더 없으면 ${koDay(day,year)} 점검부터 풀려요.`:'급변이 더 없으면 5거래일이 다 지난 다음 점검부터 풀려요.'}];
}
// 희석 공시는 공시일 뒤 180일까지 막는다(KRX_DILUTION_GUARD.lookbackDays와 같아야 하고, 테스트가 맞춰 본다).
// 신주 상장은 저장한 거래일 수로 세므로 날짜를 만들지 않는다.
const filingBlockDays=180;
export function dilutionRelease(d){
  return d?.status==='dilution'&&d.source==='filing'&&dayIso(d.date)?
    new Date(Date.parse(d.date+'T00:00:00Z')+(filingBlockDays+1)*864e5).toISOString().slice(0,10):null;
}
function dilutionBlock(x,who,year){
  if(x.dilution?.status!=='dilution')return [];
  const day=dilutionRelease(x.dilution),at=koDay(x.dilution.date,year);
  return [{symbol:x.symbol,who,what:(at?at+' ':'')+(x.dilution.source==='filing'?'희석 공시':'신주 상장'),
    release:day?`새 공시나 신주 상장이 없으면 ${koDay(day,year)}부터 풀려요.`:x.dilution.source==='shares'?'신주 상장 뒤 120거래일 기록이 쌓이면 풀려요.':'공시 뒤 180일이 지나면 풀려요.'}];
}

// The imported scope is an intention, not evidence. A positive eligibility
// requires the same per-symbol risk/proof checks in every display.
function candidateBlock(c,plan){
  if(c.scope!=='paper-increase-review')return null;
  if(c.rosterMissing)return '결과 파일에 없는 후보';
  if(c.resultStop||c.stop)return '결과 파일의 종목 근거 미확인';
  if(c.quoteStale)return '후보 시세 최신성 미확인';
  if(plan?.unverified?.some(r=>r.symbol===c.symbol)||c.unverified)return '보유 확인 미완료';
  if(c.postEvent?.status!=='clear')return c.postEvent?.status==='event'?'급변 차단':'일봉 미확인';
  if(c.dilution?.status==='dilution')return '희석 차단';
  if(c.dilution?.status!=='clear')return '희석 근거 미확인';
  if(c.proof!=='pinned-pair')return '공시 근거 미확인';
  return null;
}
const eligibleCandidate=(c,plan)=>!plan?.capacityInvalid&&!plan?.alternateModel&&c.scope==='paper-increase-review'&&!candidateBlock(c,plan);
// Equality of timestamps alone does not prove that the result file contains
// the plan's candidates. Use only the validated result roster.
const currentQuote=(row,now)=>{const age=now-Date.parse(row?.quoteAt);return Number.isFinite(age)&&age>=0&&age<slotMs;};
export function bindPlanRoster(plan,rows,{routing=null,now=Date.now()}={}){
  if(!plan||!Array.isArray(rows))return plan;
  const roster=new Map(rows.map(r=>[r.symbol,r])),by=Array.isArray(routing)?new Map(routing.map(r=>[r.symbol,r])):null;
  // The normalized desktop routing keeps current weights; observation rows
  // alone don't establish the complete holding roster or current quote age.
  const holdingQuoteInvalid=!!by&&routing.some(r=>!Number.isInteger(r.currentBps)||r.currentBps<0||
    r.currentBps>0&&(!currentQuote(r,now)||r.waiting||!!roster.get(r.symbol)?.stop));
  const actualHoldings=by&&routing.every(r=>Number.isInteger(r.currentBps)&&r.currentBps>=0)?routing.filter(r=>r.currentBps>0).length:null;
  const holdingRosterMismatch=actualHoldings!==null&&(actualHoldings!==plan.expectedHoldings||actualHoldings!==plan.checkedHoldings||actualHoldings>10);
  return {...plan,rosterChecked:true,holdingQuoteInvalid,holdingRosterMismatch,actualHoldings,candidates:plan.candidates.map(c=>({...c,rosterMissing:!roster.has(c.symbol),
    resultStop:roster.get(c.symbol)?.stop??null,quoteStale:!!by&&roster.has(c.symbol)&&!currentQuote(by.get(c.symbol),now)}))};
}
function nextRosterBoundary(plan,routing,now){
  if(!plan||!Array.isArray(routing))return null;
  const candidates=new Set(plan.candidates.map(r=>r.symbol)),times=routing.filter(r=>r.currentBps>0||candidates.has(r.symbol)).flatMap(r=>{
    const at=Date.parse(r.quoteAt);return Number.isFinite(at)?[at,at+slotMs]:[];
  }).filter(t=>t>now);
  return times.length?Math.min(...times):null;
}

// 계좌 전체 판정. 종목 단위 차단(급변·희석)은 계좌 판정을 닫지 않고 개수로만 알린다.
function verdictOf(list,plan){
  const account=list.filter(g=>g.scope==='account'),at=st=>account.filter(g=>g.state===st);
  const join=gs=>gs.map(g=>`${g.title}(${g.headline})`).join(' · ');
  const blocks=list.flatMap(g=>g.blocks.map(b=>({...b,gate:g.title,scope:g.scope})));
  const onlyWatch=at('pause').length===1&&at('pause')[0].key==='strike';
  // 연속 손실 경고만 있을 때는 아직 닫힌 게 아니다. 다만 못 본 장치나 지난 계획이 있으면 그쪽을 먼저 알린다.
  const base=at('stop').length?{state:'stop',headline:'축소·유지만',detail:'새 편입과 확대는 하지 않아요. 아래 장치가 풀려야 다시 볼 수 있어요.'}
    :at('pause').length&&!onlyWatch?{state:'pause',headline:'확대 보류',detail:'아래 장치가 풀릴 때까지 기존 보유만 점검해요.'}
    :at('unknown').length?{state:'unknown',headline:'확인 부족',detail:'아직 확인하지 못했어요: '+join(at('unknown'))+'. 확인 전에는 확대하지 않아요.'}
    :plan&&plan.stale!==false?{state:'unknown',headline:'새 점검 필요',detail:'점검한 지 30분이 지났거나 시각을 모르는 계획이에요. 새 점검 전에는 확대하지 않아요.'}
    :plan&&!['ordinary','urgent'].includes(plan.route)?{state:'unknown',headline:'이번 회차엔 없음',detail:'막는 장치는 없지만 계획이 검토를 열지 않았어요. 비중을 유지해요.'}
    :onlyWatch?{state:'pause',headline:'확대 주의',detail:'지금 닫힌 건 아니에요. 다음 채점도 손실이면 확대를 닫아요.'}
    :plan&&plan.candidates.some(c=>c.scope==='paper-increase-review'&&c.rosterMissing)&&!plan.candidates.some(c=>eligibleCandidate(c,plan))?{state:'unknown',headline:'후보 근거 미확인',detail:'확대 후보가 결과 파일에 없어 새 파일로 대조하기 전에는 확대하지 않아요.'}
    :plan&&!plan.candidates.some(c=>eligibleCandidate(c,plan))
      ?{state:'open',headline:'확대할 후보 없음',detail:'계좌를 막는 장치는 없어요. 다만 이번 후보는 축소나 유지만 볼 수 있어요. 여기 표시는 승인은 아니에요.'}
    :{state:'open',headline:'검토 가능',detail:'가능할 뿐 승인은 아니에요. 위험 배심 동의, 운영자 확인, 비용 검산을 모두 통과해야 모의 확대가 돼요.'};
  return {...base,blocks,accountOpen:!at('stop').length&&(!at('pause').length||onlyWatch)&&!at('unknown').length,
    accountUnseen:!at('stop').length&&(!at('pause').length||onlyWatch)&&at('unknown').length>0};
}

// ── 종목별 판단 ──────────────────────────────────────────────
const order={'paper-increase-review':0,'reduce-only':1};
const routeOrder={urgent:2,debate:3,skip:4};
export function symbolBoard(rows,plan,{verdict=null,names=new Map()}={}){
  const by=new Map(),year=kstYear(plan?.checkedAt??plan?.preparedAt);
  for(const r of rows||[])by.set(r.symbol,{symbol:r.symbol,name:r.name||r.symbol,route:r.route,note:r.notes||'',
    condition:r.conditions||'',stop:r.stop||null});
  for(const c of plan?.candidates||[]){
    const row=by.get(c.symbol)||{symbol:c.symbol,name:names.get(c.symbol)||c.name||c.symbol,route:null,note:'',condition:'',stop:null};
    by.set(c.symbol,{...row,scope:c.scope,postEvent:c.postEvent,proof:c.proof,dilution:c.dilution,rosterMissing:c.rosterMissing,resultStop:c.resultStop,quoteStale:c.quoteStale});
  }
  for(const u of plan?.unverified||[]){
    const row=by.get(u.symbol)||{symbol:u.symbol,name:names.get(u.symbol)||u.symbol,route:null,note:'',condition:'',stop:null};
    by.set(u.symbol,{...row,unverified:u.reason||'보유 확인 안 됨'});
  }
  const list=[...by.values()].map(r=>({...r,next:nextStep(r,plan,verdict),result:conclusion(r,plan,verdict),
    blocks:r.postEvent?[...eventBlock(r,r.name,year),...dilutionBlock(r,r.name,year)]:[]}));
  return list.sort((a,b)=>(order[a.scope]??routeOrder[a.route]??5)-(order[b.scope]??routeOrder[b.route]??5)||a.symbol.localeCompare(b.symbol));
}
// 여러 칸을 합친 한 줄 결론. 범위가 '확대까지'여도 근거가 없거나 계좌가 막혀 있으면 확대로 읽히면 안 된다.
function conclusion(r,plan,verdict){
  if(r.rosterMissing)return {tone:'warn',text:'후보 근거 미확인'};
  if(r.stop)return {tone:'stop',text:'멈춤'};
  if(r.unverified)return {tone:'stop',text:'확인 필요'};
  if(r.scope&&plan?.stale!==false)return {tone:'idle',text:'새 점검 뒤 판단'};
  if(r.scope&&r.proof==='missing-pinned-pair')return {tone:'idle',text:'유지'};
  if(holdingBlocked(plan)&&(r.scope||['urgent','debate'].includes(r.route)))return {tone:'warn',text:'보유 전수 확인 보류'};
  if(plan?.capacityInvalid&&(r.scope||r.route==='debate'))return {tone:'warn',text:'토론 근거 확인 필요'};
  if(plan?.alternateModel&&(r.scope||['debate','urgent'].includes(r.route)))return {tone:'warn',text:'계획 모델 실행 미확인'};
  if(r.scope&&r.quoteStale)return {tone:'warn',text:'후보 시세 미확인'};
  if(candidateBlock(r,plan))return {tone:'warn',text:'확대 보류'};
  if(r.scope==='paper-increase-review')return verdict&&!verdict.accountOpen?{tone:'warn',text:'확대 보류'}:{tone:'go',text:'확대 검토 가능'};
  if(r.scope==='reduce-only')return {tone:'warn',text:'축소만 검토'};
  if(r.route==='urgent')return {tone:'warn',text:'긴급 확인'};
  if(r.route==='debate')return {tone:'warn',text:'계획 확인'};
  return {tone:'idle',text:'유지'};
}
function nextStep(r,plan,verdict){
  if(r.rosterMissing)return {tone:'warn',text:'결과 파일에 없는 후보 · 같은 회차 파일 확인'};
  if(r.stop)return {tone:'stop',text:r.stop};
  if(r.unverified)return {tone:'stop',text:'보유 확인 안 됨 · 규칙 관찰만'};
  if(r.scope&&plan?.stale!==false)return {tone:'idle',text:'점검과 계획을 새로 만들어 확인'};
  if(r.scope&&r.proof==='missing-pinned-pair')return {tone:'stop',text:'공시 근거가 없어 이번엔 못 바꿔요'};
  if(holdingBlocked(plan)&&(r.scope||['urgent','debate'].includes(r.route)))return {tone:'warn',text:'전체 보유 재점검 · 규칙 관찰만'};
  if(plan?.capacityInvalid&&(r.scope||r.route==='debate'))return {tone:'warn',text:'토론 수와 근거 재확인 · 규칙 관찰만'};
  if(plan?.alternateModel&&(r.scope||['debate','urgent'].includes(r.route)))return {tone:'warn',text:'계획 모델의 실제 경로와 검토권 확인 · 규칙 관찰만'};
  if(r.scope&&r.quoteStale)return {tone:'warn',text:'후보 시세 재점검 · 규칙 관찰만'};
  const blocked=candidateBlock(r,plan);if(blocked)return {tone:'warn',text:blocked+' · 새 점검과 계획으로 확인'};
  if(r.scope==='paper-increase-review')return verdict&&!verdict.accountOpen?{tone:'warn',text:verdict.accountUnseen?'확인 안 된 계좌 장치를 확인한 뒤 검토':'계좌 전체 차단이 풀린 뒤 검토'}
    :plan.route==='urgent'?{tone:'go',text:'긴급 위험 검토'}:{tone:'go',text:'토론·배심 뒤 위험 배심 동의와 운영자 확인(kr:approve-scale)'};
  if(r.scope==='reduce-only')return {tone:'warn',text:plan.route==='urgent'?'긴급 위험 검토 뒤 비용 검산':'줄이는 쪽만 토론한 뒤 비용 검산'};
  if(r.route==='urgent')return {tone:'warn',text:'긴급 검토권과 시작 기록(kr:start) 필요'};
  if(r.route==='debate')return {tone:'warn',text:'검토 계획 확인 필요'};
  return {tone:'idle',text:'할 일 없음'};
}

// ── 남은 단계와 확인 ─────────────────────────────────────────
export function remainingChecks(plan,verdict=null){
  if(!plan||!['ordinary','urgent'].includes(plan.route))return [];
  if(plan.alternateModel)return [{text:'Astra/GPT 실행 경로와 사용량·검토권은 이 계획만으로 확인할 수 없어요. 현재 로컬 설정과 실제 실행 근거를 확인하세요.'}];
  if(plan.capacityInvalid)return [{text:'일반 토론 근거를 재확인하고 새 검토 계획 만들기',cmd:commands.review}];
  if(holdingBlocked(plan))return [{text:'전체 보유를 재확인하고 새 검토 계획 만들기',cmd:commands.review}];
  const out=[{text:'모델 부르기 직전 /usage에 나온 실제 숫자 저장',cmd:'npm run kr:usage -- 세션 주간 Fable주간'},
    plan.route==='urgent'?{text:'긴급 검토권을 받았는지(claimed) 확인',cmd:'npm run kr:claim-fable -- urgent 점검.json'}:{text:'일반 검토권을 받았는지(claimed) 확인',cmd:'npm run kr:claim-fable -- full 점검.json'}];
  if(plan.urgentStart)out.push({text:'호출 직전 시작 기록',cmd:'npm run kr:start -- 검토권ID 점검.json'});
  if(plan.stale===false&&verdict?.accountOpen!==false&&plan.candidates.some(c=>eligibleCandidate(c,plan)))out.push({text:'모의 확대는 위험 배심 동의 뒤 운영자 확인',cmd:'npm run kr:approve-scale -- 점검.json 승인정보.json'});
  out.push({text:'검산을 통과한 결과만 대시보드에 올리기',cmd:'npm run kr:validate -- 결과.json 점검.json'});
  return out;
}

// ── 화면 ────────────────────────────────────────────────────
export function startEngine(doc=document,win=window){
  const $=id=>doc.getElementById(id);
  const set=(id,v)=>{const n=$(id);if(n)n.textContent=v;};
  let shell=null;

  function savedPlan(storage){
    let t=null;
    try{t=storage?.getItem(planKey);return {present:!!t,plan:t?readEnginePlan(JSON.parse(t)):null,error:null};}
    catch(e){return {present:!!t,plan:null,error:/미래/.test(e?.message||'')?'저장한 검토 계획의 시각이 기기 현재보다 뒤입니다. 파일은 보존하고 검토는 보류합니다.':'저장한 검토 계획을 확인할 수 없습니다. 파일을 보존했으니 다시 확인하거나 지워 주세요.'};}
  }
  let memExample=false,pfExample=null,expiry=null,expiryAt=null,lastRenderNow=null;
  function claim(raw,storage){
    if(raw?.kind===replayKind){
      const replay=replaySummary(raw);
      if(!replay)return '사장실 관제에서 저장한 관측 기록 JSON인지 확인해 주세요.';
      if(replay.future)return '기기 현재 시각보다 뒤인 관측 기록은 표시하지 않았어요. 날짜와 시각을 확인한 뒤 다시 불러오세요.';
      if(!store(storage,replayKey,raw))return '브라우저가 탭 보관을 막아 관측 기록을 저장하지 못했어요.';
      shell?.refresh();return true;
    }
    if(isAudit(raw)){
      if(!store(storage,auditKey,raw))return '브라우저가 탭 보관을 막아 감사 파일을 저장하지 못했어요.';
      memExample=false;shell?.refresh();return true;
    }
    if(raw?.kind!=='krx-agent-review-plan')return false;
    try{readEnginePlan(raw);}catch(e){return e.message;}
    try{storage?.setItem(planKey,JSON.stringify(raw));}catch{return '브라우저가 탭 보관을 막아 계획을 저장하지 못했어요.';}
    shell?.refresh();return true;
  }
  $('up-plan-forget').addEventListener('click',()=>{try{shell?.storage?.removeItem(planKey);}catch{}shell?.refresh();});
  $('up-live-forget').addEventListener('click',()=>{drop(shell?.storage,replayKey);shell?.refresh();});
  $('mem-forget').addEventListener('click',()=>{drop(shell?.storage,auditKey);memExample=false;shell?.refresh();});
  $('mem-demo').addEventListener('click',()=>{memExample=true;shell?.refresh();});
  for(const b of doc.querySelectorAll('[data-pf-demo]'))b.addEventListener('click',()=>{pfExample=b.dataset.pfDemo;shell?.refresh();});

  function render(view,source,storage){
    const savedEntry=savedPlan(storage),saved=savedEntry.plan,rawAudit=load(storage,auditKey),audit=isAudit(rawAudit)?rawAudit:null;
    // 예시는 내 파일이 하나도 없을 때만 쓴다. 계획·감사·관측 중 하나라도 불러왔으면 나머지 칸은 예시로 채우지 않고 비운다.
    const mine=source==='file'||savedEntry.present||!!audit||!!replaySummary(load(storage,replayKey));
    const demo=!mine,partial=mine&&source==='demo',exampleResult=source==='file'&&view.demo===true,mixedExample=exampleResult&&!!(saved||audit);
    if(mine)memExample=false;
    let plan=saved||(demo?demoPlan():null);
    const planSource=saved?'file':savedEntry.present?'invalid':plan?'demo':'none';
    const chip=$('up-plan-chip');chip.dataset.source=planSource;
    chip.textContent=planSource==='file'?'계획 · '+(saved.checkedAt?kst(saved.checkedAt):'시각 없음')+(saved.stale?' · 지남':''):planSource==='demo'?'예시 계획':planSource==='invalid'?'계획 확인 보류':'계획 없음';
    $('up-plan-forget').hidden=!savedEntry.present;
    if(partial){
      const c=$('site-chip'),n=$('site-note');
      c.dataset.source='none';c.textContent='결과 파일 없음';
      n.textContent='불러온 파일만으로 계산한 화면이에요. 보유와 성적은 결과 파일(market-desk-result.json)을 함께 불러오면 보여요. 예시 숫자는 섞지 않았어요.';
      n.dataset.tone='info';n.hidden=false;
    }

    // 결과 파일의 종목 경로(대시보드와 같은 파일, 같은 검증기)
    let rows=[],routing=null;const resultRaw=source==='file'?loadSaved(storage):null;
    // A changed row may expire before the plan/checkedAt. Use the earliest
    // actual boundary, including a result-only import without valuations.
    if(expiry!==null)win.clearTimeout(expiry);expiry=null;
    const now=Date.now();lastRenderNow=now;
    const preflightBody=resultRaw&&Object.hasOwn(resultRaw,'recordedAt')&&Object.hasOwn(resultRaw,'result')?resultRaw.result:resultRaw;
    try{
      if(demo)rows=demoRows(plan);
      else if(resultRaw&&!mixedExample){const parsed=parseFlowImport(resultRaw,{now});rows=parsed.record.rows;routing=parsed.state?.snapshot?.publication?.routing??null;}
    }catch{rows=[];routing=null;}
    const names=new Map(rows.filter(r=>r.name).map(r=>[r.symbol,r.name]));
    if(source==='file'&&plan)plan=bindPlanRoster(plan,exampleResult?[]:rows,{routing:exampleResult?null:routing,now});
    const deadlines=[saved?.stale===false?Date.parse(saved.checkedAt)+slotMs:null,preflightNextBoundary(preflightBody,now),nextRosterBoundary(saved,routing,now)].filter(t=>Number.isFinite(t)&&t>now);
    expiryAt=deadlines.length?Math.min(...deadlines):null;
    if(expiryAt!==null)expiry=win.setTimeout(()=>{expiry=null;shell?.refresh();},Math.min(2147483647,expiryAt-now+100));

    // 첫 줄: 경로와 확대 판정
    const reasonCmd=$('up-reason-cmd');reasonCmd.replaceChildren();
    const warns=[];
    if(savedEntry.error)warns.push(savedEntry.error);
    if(exampleResult)warns.push('예시 결과 파일은 실제 계좌 위험·검토 후보의 근거가 될 수 없습니다. 실제 결과 파일을 불러오기 전에는 확대 검토를 열지 않아요.');
    if(plan){
      set('up-route',routeLabel[plan.route]+(plan.route==='ordinary'&&plan.candidates.length?` · 후보 ${plan.candidates.length}종목`:plan.route==='urgent'?' · 1종목':''));
      set('up-reason',plan.reason||(plan.route==='ordinary'?`공시 근거까지 갖춘 토론은 최대 ${plan.maxDebates??0}종목이에요.`:plan.route==='urgent'?'일반 토론·배심 없이 독립 위험 검토 한 번만 거쳐요.':''));
      const bits=[];
      if(plan.checkedAt)bits.push('점검 '+kst(plan.checkedAt)+' KST');
      if(plan.preparedAt)bits.push('계획 '+kst(plan.preparedAt)+' KST');
      if(plan.checkedHoldings!==null)bits.push(`보유 확인 ${plan.checkedHoldings}/${plan.expectedHoldings??'—'}`);
      set('up-meta',bits.join(' · '));
      if(holdingBlocked(plan))warns.push('보유 전체 확인이 끝나지 않아 이 계획의 검토 경로를 열지 않아요.');
      if(plan.stale)warns.push('점검한 지 30분이 지난 계획이에요. 새 점검 전까지 참고만 하세요.');
      if(!plan.checkedAt)warns.push('점검 시각이 없는 옛 계획이에요. 새로 만든 계획으로 확인하세요.');
      if(planSource==='file'&&source==='file'&&!exampleResult&&plan.checkedAt&&view.checkedAt&&Date.parse(plan.checkedAt)!==Date.parse(view.checkedAt))
        warns.push(`결과 파일(${kst(view.checkedAt)})과 계획(${kst(plan.checkedAt)})은 서로 다른 회차예요. 아래 표에서 경로는 결과, 결론은 계획 기준이에요.`);
      const absent=plan.candidates.filter(c=>c.rosterMissing),blocked=plan.candidates.filter(c=>c.resultStop),staleQuotes=plan.candidates.filter(c=>c.quoteStale);
      if(absent.length)warns.push('검토 후보 '+absent.map(c=>c.name||c.symbol).join(', ')+'가 결과 파일에 없습니다. 같은 회차의 전체 결과 파일을 확인하기 전에는 해당 후보를 확대하지 않아요.');
      if(staleQuotes.length)warns.push('후보 시세 최신성 미확인: '+staleQuotes.map(c=>c.name||c.symbol).join(', ')+'. 30분 이내 시세를 다시 확인하세요.');
      if(blocked.length)warns.push('결과 파일의 종목 근거 미확인: '+blocked.map(c=>c.name||c.symbol).join(', ')+'. 해당 후보의 확대를 보류해요.');
      // 계획에 담긴 연속 손실과 따로 불러온 감사 파일이 다르면 어느 쪽도 조용히 고르지 않는다.
      const strikeResolution=resolveStrike(plan,audit,Date.now()),other=strikeResolution.other;
      if(strikeResolution.conflict)warns.push(other.state==='unreadable'?'감사 파일의 판단 근거가 서로 충돌하거나 확인할 수 없습니다. 파일과 계획을 다시 검증하세요.':`감사 파일은 ${other.streak}건 연속 손실인데 계획은 ${plan.strike.streak??'—'}건으로 만들어졌어요. 채점 건수·상태도 확인한 뒤 이 감사 파일로 계획을 새로 만들어 확인하세요.`);
    }else{
      set('up-route','검토 계획 없음');
      set('up-reason','이번 회차 경로와 후보는 검토 계획 파일에 들어 있어요. 터미널에서 만들어 불러오세요. 파일 이름은 내 것으로 바꿔요.');
      reasonCmd.append(commandRow(commands.review));
      set('up-meta',source==='file'&&view.checkedAt?'결과 파일 점검 '+kst(view.checkedAt)+' KST':'');
    }
    const warn=$('up-warn');warn.textContent=warns.join(' ');warn.hidden=!warns.length;

    const {list,verdict}=engineGates({history:partial||exampleResult?null:view.history,plan,audit,names,initialCapital:exampleResult?null:view.capital,calendar:exampleResult?null:view.valuationCalendar,startedAt:exampleResult?null:view.startedAt,resultCheckedAt:source==='file'&&!exampleResult?view.checkedAt:null,valuationGap:!exampleResult&&view.valuationGap,fillsAfterMark:!exampleResult?view.fillsAfterMark:0,exposureLimits:riskBoard(partial||exampleResult?{capital:null}:view).limits});
    $('up-verdict').dataset.state=verdict.state;
    set('up-verdict-head',verdict.headline);set('up-verdict-detail',verdict.detail);
    const parts=[['계좌 차단',verdict.blocks.filter(b=>b.scope==='account'&&!b.warn).length,'건'],
      ['종목 차단',new Set(verdict.blocks.filter(b=>b.scope==='symbol').map(b=>b.symbol)).size,'개'],
      ['주의',verdict.blocks.filter(b=>b.warn).length,'건']];
    set('up-verdict-count',parts.filter(p=>p[1]).map(([k,n,u])=>`${k} ${n}${u}`).join(' · '));
    const listed=$('up-verdict-blocks');listed.replaceChildren(...verdict.blocks.map(b=>blockRow(b,b.gate)));
    listed.hidden=!verdict.blocks.length;

    const gates=$('up-gates');gates.replaceChildren();
    for(const g of list){
      const li=el('li','up-gate');li.dataset.state=g.state;
      const head=el('div','up-gate-head');head.append(el('h3',null,g.title),el('span','up-pill',g.pill||{ok:'통과',pause:'보류',stop:'차단',unknown:'미확인'}[g.state]));
      const fig=el('p','up-gate-fig');fig.append(el('b',null,g.figure),el('small',null,g.figureNote));
      li.append(head,el('p','up-gate-headline',g.headline),fig);
      if(g.scope==='symbol'&&g.blocks.length){const ul=el('ul','up-blocks');ul.append(...g.blocks.map(b=>blockRow(b)));li.append(ul);}
      li.append(el('p','up-gate-detail',g.detail));
      if(g.release)li.append(el('p','up-gate-release',g.release));
      for(const cmd of g.commands||[])li.append(commandRow(cmd));
      li.append(el('p','up-gate-rule',g.rule));
      gates.append(li);
    }

    // 종목별 판단
    const board=symbolBoard(rows,plan,{verdict,names}),body=$('up-board');body.replaceChildren();
    set('up-board-count',String(board.length));
    const cell=(tag,cls,...kids)=>{const n=el(tag,cls);n.setAttribute('role',tag==='th'?'rowheader':'cell');n.append(...kids);return n;};
    const detailSymbols=new Set((source==='file'&&!mixedExample||demo?[...view.holdings,...view.closed]:[]).map(h=>h.symbol));
    for(const r of board){
      const tr=el('tr');tr.setAttribute('role','row');if(r.scope)tr.dataset.candidate='';
      const a=el(detailSymbols.has(r.symbol)&&!r.rosterMissing?'a':'span',null,r.name);if(a.tagName?.toUpperCase()==='A'||detailSymbols.has(r.symbol)&&!r.rosterMissing)a.href='/detail.html?code='+encodeURIComponent(r.symbol);
      const name=cell('th',null,a);name.scope='row';if(r.name!==r.symbol)name.append(el('small',null,r.symbol));
      const tag=el('span','up-tag',r.result.text);tag.dataset.tone=r.result.tone;
      const next=el('span','up-next',r.next.text);next.dataset.tone=r.next.tone;
      const blocked=cell('td','c-event');blocked.dataset.state=r.blocks.length?'event':r.postEvent?r.postEvent.status:'none';
      if(r.blocks.length){const ul=el('ul','up-blocks');ul.append(...r.blocks.map(b=>blockRow({...b,who:null})));blocked.append(ul);}
      else blocked.append(r.postEvent?'없음':'—');
      const why=el('td','c-why');why.setAttribute('role','cell');
      const path=[r.route?'경로 '+(resultRoute[r.route]||r.route):'',r.scope?'계획 범위 '+scopeLabel[r.scope]:''].filter(Boolean).join(' · ');
      if(path)why.append(el('span','up-path',path));
      if(r.note)why.append(el('span','up-why-note',r.note));
      if(r.condition&&r.condition!==r.note)why.append(el('small',null,'뒤집는 조건: '+r.condition));
      if(r.rosterMissing)why.append(el('small',null,'결과 파일에 없는 후보'));
      else if(!detailSymbols.has(r.symbol))why.append(el('small',null,'보유·체결 상세 기록 없음'));
      if(r.unverified)why.append(el('small',null,r.unverified));
      if(!why.childNodes.length)why.textContent='—';
      tr.append(name,cell('td','c-result',tag),cell('td','c-next',next),blocked,why);
      body.append(tr);
    }
    if(!board.length){const tr=el('tr');tr.setAttribute('role','row');const td=el('td','up-empty',mine?'불러온 파일에 종목이 없어요. 결과 파일이나 검토 계획을 불러오면 보여요.':'결과 파일이나 검토 계획을 불러오면 종목이 보여요.');td.colSpan=5;td.setAttribute('role','cell');tr.append(td);body.append(tr);}

    // 검토 흐름과 남은 확인
    renderFlow(doc,{plan,storage});
    const checks=$('up-checks');checks.replaceChildren();
    for(const c of exampleResult?[]:remainingChecks(plan,verdict)){const li=el('li',null,c.text);if(c.cmd)li.append(commandRow(c.cmd));checks.append(li);}
    checks.hidden=!checks.childNodes.length;

    // 판단 기억 · 출고 전 점검
    renderMemory(doc,{storage,example:memExample,offerExample:demo,names,auditCommand:commands.audit});
    $('up-split').dataset.memory=audit||memExample?'on':'empty';
    if(source==='file'&&Array.isArray((resultRaw?.result??resultRaw)?.rows))pfExample=null;
    renderPreflight(doc,{raw:resultRaw,source,example:pfExample,exampleFile:exampleResult});

    // 비용 뺀 성적
    const v=view.valued&&!partial;
    const shown=(id,value,text)=>{set(id,v?text:'—');$(id).dataset.tone=v?tone(value):'flat';};
    const none=partial?'결과 파일 없음':'평가 불가';
    set('up-perf-tag',demo||exampleResult?'예시':'');$('up-perf-tag').hidden=!(demo||exampleResult);
    shown('p-ai',view.pnl,signedWon(view.pnl));
    set('p-ai-sub',v?pct(view.returnPct)+' · 원금 '+won(view.capital):none);
    shown('p-base',view.baseline.pnl,signedWon(view.baseline.pnl));
    set('p-base-sub',v?pct(view.baseline.returnPct)+' · 처음 비중 유지':none);
    shown('p-delta',view.aiDelta,signedWon(view.aiDelta));
    set('p-delta-sub',v?`AI 판단 ${view.appliedRounds??0}회 반영`:none);
    set('p-cost',partial?'—':won(view.costs.total));
    set('p-dd',partial||view.drawdown===null?'—':pct(-Math.abs(view.drawdown)));
    const n=view.appliedRounds??0;
    set('up-perf-verdict',partial?'결과 파일을 불러오면 비용을 뺀 성적을 비교해요.':!v?'평가 시점이 맞지 않아 비교하지 않았어요.'
      :!Number.isFinite(view.aiDelta)?'비교할 단순 보유 기록이 없어요.'
      :(view.aiDelta>0?`AI 판단이 단순 보유보다 ${won(view.aiDelta)} 앞서요.`:view.aiDelta<0?`AI 판단이 단순 보유보다 ${won(-view.aiDelta)} 뒤져요. 안 바꿨으면 더 나았어요.`:'단순 보유와 같아요.')
        +(n<20?` 반영한 판단이 ${n}회뿐이라 실력인지 우연인지 아직 가릴 수 없어요.`:''));
  }

  shell=startShell(doc,win,render,{claim});
  const recheckExpiry=()=>{const now=Date.now();if(lastRenderNow!==null&&(now<lastRenderNow||expiryAt!==null&&now>=expiryAt))shell?.refresh();};
  win.addEventListener('focus',recheckExpiry);
  doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)recheckExpiry();});
  startSpec(doc,win);
  if(win.location?.hash==='#spec')$('spec').open=true;
  spinEngine($('up-engine'),win);
}

// 걸린 장치 한 줄: 누구에게 무엇이 걸렸고 언제 풀리는지.
function blockRow(b,gate=null){
  const li=el('li');
  if(gate)li.append(el('small','up-block-gate',gate));
  li.append(el('b',null,[b.who,b.what].filter(Boolean).join(' · ')));
  if(b.release)li.append(el('span',null,b.release));
  return li;
}

// tools/blender/render_engine.py로 렌더한 엔진(6×4 스프라이트). 장식이라 작게, 느리게 돈다.
function spinEngine(canvas,win){
  const g=canvas?.getContext('2d');if(!g)return;
  const img=new Image(),still=win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  img.onload=()=>{const fw=img.naturalWidth/6;let last=-1;
    const tick=now=>{const n=still?0:Math.floor(now/1000*.4/(Math.PI*2)*24)%24;
      if(n!==last){last=n;g.clearRect(0,0,canvas.width,canvas.height);g.drawImage(img,(n%6)*fw,Math.floor(n/6)*fw,fw,fw,0,0,canvas.width,canvas.height);}
      if(!still)win.requestAnimationFrame(tick);};
    win.requestAnimationFrame(tick);};
  img.src=new URL('./assets/engine-sprite.webp',import.meta.url).href;
}

if(typeof document!=='undefined'&&typeof window!=='undefined'&&document.getElementById('up-engine'))startEngine(document,window);
