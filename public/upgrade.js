// 엔진 화면: 이번 회차에 엔진이 무엇을 하는지, 확대를 막는 장치의 상태, 비용 뺀 성적만 보여 준다.
// 숫자는 전부 사용자가 불러온 두 파일에서 나온다.
//  - 결과 파일(market-desk-result.json): 대시보드·상세항목과 같은 검증기를 거친다.
//  - 검토 계획(npm run kr:agent-review 출력): 경로·후보 범위·급변 차단·3연속 손실 상태·단계.
// 파일이 없으면 '예시'라고 밝힌 데이터만 쓰고, 확인하지 못한 항목은 통과로 표시하지 않는다.
import {currentView,demoInput,kst,loadSaved,pct,plain,signedWon,tone,won} from './site-data.js';
import {parseFlowImport} from './flow-observation.js';
import {startShell,el} from './site-shell.js';
import {krxCircuit} from './krx-circuit.js';
import {krxPostEventLabel} from './krx-event-guard.js';
import {krxReviewRoles} from './krx-review-roles.js';
import {krxSymbol} from './krx-result.js';
import {auditKey,auditStrike,drop,isAudit,load,renderFlow,renderMemory,renderPreflight,replayKey,replayKind,replaySummary,startSpec,store} from './engine-tools.js';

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
export const scopeLabel={'paper-increase-review':'확대 검토 가능','reduce-only':'축소만'};
const resultRoute={skip:'유지 관찰',debate:'일반 토론',urgent:'긴급 확인'};

// ── 검토 계획 읽기 ────────────────────────────────────────────
function postEvent(v){
  if(v==='clear'||v==='unknown')return {status:v};
  if(v&&typeof v==='object'&&/^\d{8}$/.test(v.date??'')&&int(v.moveBps,-10000,10000)!==null&&Number.isFinite(v.volumeRatio)&&v.volumeRatio>=0)
    return {status:'event',date:v.date,moveBps:v.moveBps,volumeRatio:v.volumeRatio};
  return {status:'unknown'};
}
const dayIso=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v:null;
function dilutionOf(v){
  if(v?.status==='dilution')return {status:'dilution',source:v.source==='filing'?'filing':'shares',date:dayIso(v.date)};
  return {status:['clear','partial'].includes(v?.status)?v.status:'unknown'};
}
function watchOf(v){
  if(!v||typeof v!=='object'||!['none','partial','full'].includes(v.status))return null;
  const b=v.backfill;
  return {status:v.status,from:dayIso(v.from),to:dayIso(v.to),missingWeekdays:int(v.missingWeekdays,0,400),
    firstMissing:dayIso(v.firstMissing),lastMissing:dayIso(v.lastMissing),lastCheckedAt:iso(v.lastCheckedAt),
    backfill:b&&typeof b==='object'?{from:dayIso(b.from),to:dayIso(b.to),count:int(b.count,0,1e5)}:null,
    sharesSessions:int(v.sharesSessions,0,400),lookbackSessions:int(v.lookbackSessions,1,400)};
}
export function readEnginePlan(raw,{now=Date.now()}={}){
  if(raw?.kind!=='krx-agent-review-plan'||raw.market!=='KRX'||raw.mode!=='paper-only'||raw.noLiveOrders!==true)
    throw Error('kr:agent-review가 만든 한국장 검토 계획이 아니에요.');
  if(!routes.has(raw.route))throw Error('검토 계획의 경로 값을 알 수 없어요.');
  const preparedAt=iso(raw.preparedAt),checkedAt=iso(raw.checkedAt);
  if(preparedAt&&Date.parse(preparedAt)>now+5*60000)throw Error('검토 계획의 작성 시각이 미래예요.');
  const candidates=(Array.isArray(raw.candidates)?raw.candidates:[]).slice(0,20).flatMap(c=>
    krxSymbol(c?.symbol)&&scopes.has(c.scope)?[{symbol:c.symbol,scope:c.scope,postEvent:postEvent(c.postEvent),
      proof:proofs.has(c.paperChangeProof)?c.paperChangeProof:null,dilution:c.dilution?dilutionOf(c.dilution):null}]:[]);
  const s=raw.threeStrike;
  const strike=s&&strikes.has(s.state)?{state:s.state,streak:int(s.streak,0,999),scored:int(s.scored,0,1e6),limit:int(s.limit,1,99)}:null;
  const stages=(Array.isArray(raw.stages)?raw.stages:[]).slice(0,12).flatMap(r=>text(r?.label,60)?
    [{name:text(r.name,60),label:text(r.label,60),model:text(r.model,20),effort:text(r.effort,20)}]:[]);
  const alerts=raw.holdingAlerts;
  return {
    route:raw.route,reason:text(raw.reason)||null,preparedAt,checkedAt,
    stale:checkedAt?now-Date.parse(checkedAt)>=slotMs:null,
    checkedHoldings:int(raw.checkedHoldings,0,99),expectedHoldings:int(raw.expectedHoldings,0,99),
    maxDebates:int(raw.maxDebates,0,5),candidates,strike,stages,dilutionWatch:watchOf(raw.dilutionWatch),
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

// ── 확대를 막는 장치 ─────────────────────────────────────────
// state: ok(통과) · pause(보류) · stop(축소·유지만) · unknown(확인 못 함 → 통과 아님)
export function engineGates({history,plan,audit=null}){
  const c=krxCircuit((history||[]).map(p=>({t:p.t,value:p.v})));
  const circuit={key:'circuit',title:'낙폭 차단기',
    rule:'하루 −3% · 3거래일 연속 하락이면 쉬어 가기 · 고점 대비 낙폭은 표시만(검산상 멈추면 손해)',
    ...(c?{state:c.state==='halt'?'stop':c.state==='cooldown'?'pause':'ok',headline:c.headline,
      figure:plain(c.drawdownPct,1)+'%',figureNote:'고점 대비',detail:c.detail}
      :{state:'unknown',headline:'평가 기록 부족',figure:'—',figureNote:'고점 대비',detail:'공통 평가 시점이 두 번 이상 있어야 계산돼요.'})};

  // 계획에 연속 손실 상태가 없으면 직접 불러온 kr:audit 파일로 계산한다.
  const fromAudit=(!plan?.strike||plan.strike.state==='not-provided')?auditStrike(audit):null;
  const s=fromAudit||plan?.strike;
  const streakFig=s&&s.streak!==null?`${s.streak}/${s.limit??3}`:'—';
  const strikeText={
    none:['unknown','계획·감사 파일 없음','검토 계획이나 kr:audit 파일을 불러오면 비용 뺀 성적으로 계산한 상태가 보여요.'],
    'not-provided':['unknown','감사 결과 미제공','kr:agent-review 두 번째 인자로 kr:audit 결과를 주지 않아 연속 손실을 확인하지 않은 채 계획됐어요.'],
    unreadable:['stop','감사 파일 읽기 실패','읽지 못한 기록은 깨끗한 기록으로 치지 않아 확대 토론을 열지 않아요.'],
    'no-data':['ok','채점된 판단 없음','평가 기간이 끝난 판단이 아직 없어요. 성적이 없다는 뜻이지 잘했다는 뜻은 아니에요.'],
    normal:['ok','정상',`채점 ${s?.scored??'—'}건, 마지막 연속 손실 ${s?.streak??'—'}건이에요.`],
    watch:['pause','한 건 남음',`비용 차감 후 ${s?.streak}건 연속 손실이에요. 한 건 더 지면 확대 토론을 닫아요.`],
    safety:['stop','안전 모드',`비용 차감 후 ${s?.streak}건 연속 손실이에요. 다음 채점이 0bp 이상일 때까지 확대 토론을 열지 않고 축소만 봐요.`],
  }[s?.state??'none'];
  const strike={key:'strike',title:'3연속 손실 안전 모드',rule:'kr:audit 채점 판단이 비용 차감 후 3건 연속 손실이면 확대 중지',
    state:strikeText[0],headline:strikeText[1],figure:streakFig,figureNote:'연속 손실 / 기준',detail:strikeText[2]};

  const cands=plan?.candidates||[];
  const hit=cands.filter(x=>x.postEvent.status==='event'),unknown=cands.filter(x=>x.postEvent.status==='unknown');
  const event={key:'event',title:'급변 5일 차단',rule:'최근 5거래일 ±4%·거래량 1.5배 또는 ±8% 하루가 있으면 그 종목은 확대 안 함',
    figure:plan?`${hit.length+unknown.length}/${cands.length}`:'—',figureNote:'막힌 후보 / 후보',
    ...(!plan?{state:'unknown',headline:'계획 파일 없음',detail:'후보별 일봉 판정은 검토 계획에 들어 있어요.'}
      :!cands.length?{state:'ok',headline:'후보 없음',detail:'이번 회차에 검토할 후보가 없어요.'}
      :hit.length||unknown.length?{state:'pause',headline:`${hit.length+unknown.length}종목 확대 차단`,
        detail:[...hit.map(x=>`${x.symbol} ${krxPostEventLabel(x.postEvent)}`),...unknown.map(x=>`${x.symbol} 일봉 미확인`)].join(' · ')+'. 보유 중이면 축소만 검토해요.'}
      :{state:'ok',headline:'급변 없음',detail:`후보 ${cands.length}종목 모두 최근 5거래일 급변이 없어요.`})};

  // 희석 차단은 확인된 공시·신주 상장만 막는다. 공시 기록이 빈 날은 '없음'이 아니라 '못 봄'이라 따로 알린다.
  const w=plan?.dilutionWatch,diluted=cands.filter(x=>x.dilution?.status==='dilution');
  const coverage=!w?null:w.status==='full'?'최근 180일 공시를 빈 날 없이 확인했어요.'
    :w.status==='none'?'공시 기록이 없어 희석 공시를 못 봐요. npm run kr:events -- --backfill 을 한 번 실행하세요.'
    :`공시 기록이 빈 평일 ${w.missingWeekdays}일${w.firstMissing?` (${w.firstMissing}~${w.lastMissing})`:''}. 그날 공시는 못 봤어요. npm run kr:events -- --backfill 로 채울 수 있어요.`;
  const shares=w&&w.sharesSessions!==null?` 상장주식수 기록 ${w.sharesSessions}/${w.lookbackSessions??120}거래일.`:'';
  const dilution={key:'dilution',title:'희석 120일 차단',rule:'최근 120거래일 상장주식수 +1% 이상이나 180일 안 유상증자·CB·BW·EB·행사·추가상장 공시가 있으면 확대 안 함',
    figure:plan?`${diluted.length}/${cands.length}`:'—',figureNote:'막힌 후보 / 후보',
    ...(!plan?{state:'unknown',headline:'계획 파일 없음',detail:'후보별 희석 판정은 검토 계획에 들어 있어요.'}
      :diluted.length?{state:'pause',headline:`${diluted.length}종목 확대 차단`,
        detail:diluted.map(x=>`${x.symbol} ${x.dilution.date??''} ${x.dilution.source==='filing'?'희석 공시':'신주 상장'}`).join(' · ')+'. 보유 중이면 축소만 검토해요. '+(coverage??'')}
      :!w?{state:'unknown',headline:'공시 기록 범위 모름',detail:'이 계획에는 공시 감시 범위가 없어요. 새 점검으로 다시 만들면 보여요.'}
      :w.status==='full'?{state:'ok',headline:'희석 없음',detail:(cands.length?`후보 ${cands.length}종목에 확인된 희석이 없어요. `:'')+coverage+shares}
      :{state:'unknown',headline:w.status==='none'?'공시 기록 없음':'공시 기록 빈 날 있음',detail:coverage+shares})};

  const list=[circuit,strike,event,dilution];
  const any=st=>[circuit,strike].some(g=>g.state===st);
  const verdict=any('stop')?{state:'stop',headline:'축소·유지만',
      detail:[circuit,strike].filter(g=>g.state==='stop').map(g=>g.title+' '+g.headline).join(' · ')+'. 새 편입과 확대는 하지 않아요.'}
    :any('pause')?{state:'pause',headline:'확대 보류',
      detail:[circuit,strike].filter(g=>g.state==='pause').map(g=>g.title+' '+g.headline).join(' · ')+'. 기존 보유 점검이 먼저예요.'}
    :any('unknown')?{state:'unknown',headline:'확인 부족',
      detail:[circuit,strike].filter(g=>g.state==='unknown').map(g=>g.title+' '+g.headline).join(' · ')+'. 확인 전에는 확대하지 않아요.'}
    :{state:'open',headline:'검토 가능',detail:'가능할 뿐 승인은 아니에요. 위험 배심 동의, kr:approve-scale, 비용 검산을 모두 통과해야 모의 확대가 됩니다.'};
  return {list,verdict};
}

// ── 종목별 판단 ──────────────────────────────────────────────
const order={'paper-increase-review':0,'reduce-only':1};
const routeOrder={urgent:2,debate:3,skip:4};
export function symbolBoard(rows,plan){
  const by=new Map();
  for(const r of rows||[])by.set(r.symbol,{symbol:r.symbol,name:r.name||r.symbol,route:r.route,note:r.notes||'',
    condition:r.conditions||'',stop:r.stop||null});
  for(const c of plan?.candidates||[]){
    const row=by.get(c.symbol)||{symbol:c.symbol,name:c.symbol,route:null,note:'',condition:'',stop:null};
    by.set(c.symbol,{...row,scope:c.scope,postEvent:c.postEvent,proof:c.proof,dilution:c.dilution});
  }
  for(const u of plan?.unverified||[]){const row=by.get(u.symbol);if(row)row.unverified=u.reason||'보유 확인 안 됨';}
  const list=[...by.values()].map(r=>({...r,next:nextStep(r,plan)}));
  return list.sort((a,b)=>(order[a.scope]??routeOrder[a.route]??5)-(order[b.scope]??routeOrder[b.route]??5)||a.symbol.localeCompare(b.symbol));
}
function nextStep(r,plan){
  if(r.stop)return {tone:'stop',text:r.stop};
  if(r.unverified)return {tone:'stop',text:'보유 확인 안 됨 · 규칙 관찰만'};
  if(r.scope&&r.proof==='missing-pinned-pair')return {tone:'stop',text:'공시 근거 없음 · 유지'};
  if(r.scope==='paper-increase-review')return plan?.route==='urgent'?{tone:'go',text:'긴급 위험 검토'}:{tone:'go',text:'토론·배심 → 위험 배심 동의 + kr:approve-scale'};
  if(r.scope==='reduce-only')return {tone:'warn',text:plan?.route==='urgent'?'긴급 위험 검토 · 축소만':'축소만 검토 · 비용 검산'};
  if(r.route==='urgent')return {tone:'warn',text:'긴급 검토권 + kr:start 필요'};
  if(r.route==='debate')return {tone:'warn',text:'검토 계획 확인 필요'};
  return {tone:'idle',text:'유지'};
}

// ── 남은 단계와 확인 ─────────────────────────────────────────
export function remainingChecks(plan){
  if(!plan||!['ordinary','urgent'].includes(plan.route))return [];
  const out=['모델 부르기 직전 /usage 실제 수치 저장 (npm run kr:usage)',
    plan.route==='urgent'?'긴급 검토권 claimed 확인 (npm run kr:claim-fable -- urgent)':'일반 검토권 claimed 확인 (npm run kr:claim-fable -- full)'];
  if(plan.urgentStart)out.push('호출 직전 시작 기록 (npm run kr:start)');
  if(plan.candidates.some(c=>c.scope==='paper-increase-review'&&c.proof!=='missing-pinned-pair'))out.push('모의 확대는 위험 배심 동의 + npm run kr:approve-scale');
  out.push('kr:validate를 통과한 결과만 대시보드에 올리기');
  return out;
}

// ── 화면 ────────────────────────────────────────────────────
export function startEngine(doc=document,win=window){
  const $=id=>doc.getElementById(id);
  const set=(id,v)=>{const n=$(id);if(n)n.textContent=v;};
  let shell=null;

  function savedPlan(storage){
    try{const t=storage?.getItem(planKey);return t?readEnginePlan(JSON.parse(t)):null;}
    catch{try{storage?.removeItem(planKey);}catch{}return null;}
  }
  let memExample=false,pfExample=null;
  function claim(raw,storage){
    if(raw?.kind===replayKind){
      if(!replaySummary(raw))return '3D 사무실에서 저장한 관측 기록 JSON인지 확인해 주세요.';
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
    const saved=savedPlan(storage);
    const plan=saved||(source==='demo'?demoPlan():null);
    const planSource=saved?'file':plan?'demo':'none';
    const chip=$('up-plan-chip');chip.dataset.source=planSource;
    chip.textContent=planSource==='file'?'계획 · '+(saved.checkedAt?kst(saved.checkedAt):'시각 없음')+(saved.stale?' · 지남':''):planSource==='demo'?'예시 계획':'계획 없음';
    $('up-plan-forget').hidden=planSource!=='file';

    // 결과 파일의 종목 경로(대시보드와 같은 파일, 같은 검증기)
    let rows=[];const resultRaw=source==='file'?loadSaved(storage):null;
    try{const raw=source==='demo'?demoInput():resultRaw;rows=raw?parseFlowImport(raw).record.rows:[];}catch{rows=[];}
    const audit=load(storage,auditKey);

    // 첫 줄: 경로와 확대 판정
    if(plan){
      set('up-route',routeLabel[plan.route]+(plan.route==='ordinary'&&plan.candidates.length?` · 후보 ${plan.candidates.length}종목`:plan.route==='urgent'?' · 1종목':''));
      set('up-reason',plan.reason||(plan.route==='ordinary'?`공시 근거까지 갖춘 토론은 최대 ${plan.maxDebates??0}종목이에요.`:plan.route==='urgent'?'일반 토론·배심 없이 독립 위험 검토 한 번만 거쳐요.':''));
      const bits=[];
      if(plan.checkedAt)bits.push('점검 '+kst(plan.checkedAt)+' KST');
      if(plan.preparedAt)bits.push('계획 '+kst(plan.preparedAt)+' KST');
      if(plan.checkedHoldings!==null)bits.push(`보유 확인 ${plan.checkedHoldings}/${plan.expectedHoldings??'—'}`);
      if(plan.stale)bits.push('30분 지난 계획 · 새 점검 전까지 참고만');
      if(!plan.checkedAt)bits.push('작성 시각이 없는 옛 계획');
      if(planSource==='file'&&source==='file'&&plan.checkedAt&&view.checkedAt&&plan.checkedAt!==view.checkedAt)bits.push('결과 파일과 점검 시각이 달라요');
      set('up-meta',bits.join(' · '));
    }else{
      set('up-route','검토 계획 없음');
      set('up-reason','터미널에서 npm run kr:agent-review -- 점검.json 감사.json > 계획.json 으로 만든 파일을 불러오면 이번 회차 경로가 보여요.');
      set('up-meta',view.checkedAt?'결과 파일 점검 '+kst(view.checkedAt)+' KST':'');
    }
    const {list,verdict}=engineGates({history:view.history,plan,audit:isAudit(audit)?audit:null});
    $('up-verdict').dataset.state=verdict.state;
    set('up-verdict-head',verdict.headline);set('up-verdict-detail',verdict.detail);

    const gates=$('up-gates');gates.replaceChildren();
    for(const g of list){
      const li=el('li','up-gate');li.dataset.state=g.state;
      const head=el('div','up-gate-head');head.append(el('h3',null,g.title),el('span','up-pill',{ok:'통과',pause:'보류',stop:'차단',unknown:'미확인'}[g.state]));
      const fig=el('p','up-gate-fig');fig.append(el('b',null,g.figure),el('small',null,g.figureNote));
      li.append(head,el('p','up-gate-headline',g.headline),fig,el('p','up-gate-detail',g.detail),el('p','up-gate-rule',g.rule));
      gates.append(li);
    }

    // 종목별 판단
    const board=symbolBoard(rows,plan),body=$('up-board');body.replaceChildren();
    set('up-board-count',String(board.length));
    for(const r of board){
      const tr=el('tr');if(r.scope)tr.dataset.candidate='';
      const name=el('th');name.scope='row';const a=el('a',null,r.name);a.href='/detail.html?code='+encodeURIComponent(r.symbol);name.append(a,el('small',null,r.symbol));
      const scope=el('td');scope.append(r.scope?el('span','up-tag',scopeLabel[r.scope]):'—');if(r.scope)scope.firstChild.dataset.scope=r.scope;
      const ev=el('td','c-event',r.postEvent?r.postEvent.status==='event'?krxPostEventLabel(r.postEvent):r.postEvent.status==='clear'?'없음':'미확인':'—');
      if(r.postEvent)ev.dataset.state=r.postEvent.status;
      const next=el('td');const n=el('span','up-next',r.next.text);n.dataset.tone=r.next.tone;next.append(n);
      const why=el('td','c-why');
      if(r.note)why.append(el('span',null,r.note));
      if(r.condition&&r.condition!==r.note)why.append(el('small',null,'뒤집는 조건: '+r.condition));
      if(r.unverified)why.append(el('small',null,r.unverified));
      if(r.dilution?.status==='dilution')why.append(el('small',null,`희석 ${r.dilution.date??''} ${r.dilution.source==='filing'?'공시':'신주 상장'} · 120거래일 확대 안 함`));
      if(!why.childNodes.length)why.textContent='—';
      tr.append(name,el('td',null,resultRoute[r.route]||'—'),scope,ev,next,why);
      body.append(tr);
    }
    if(!board.length){const tr=el('tr');const td=el('td','up-empty','결과 파일이나 검토 계획을 불러오면 종목이 보여요.');td.colSpan=6;tr.append(td);body.append(tr);}

    // 검토 흐름과 남은 확인
    renderFlow(doc,{plan,storage});
    const checks=$('up-checks');checks.replaceChildren();
    for(const c of remainingChecks(plan))checks.append(el('li',null,c));
    checks.hidden=!checks.childNodes.length;

    // 판단 기억 · 출고 전 점검
    renderMemory(doc,{storage,example:memExample});
    if(source==='file'&&Array.isArray((resultRaw?.result??resultRaw)?.rows))pfExample=null;
    renderPreflight(doc,{raw:resultRaw,source,example:pfExample});

    // 비용 뺀 성적
    const v=view.valued;
    set('p-ai',v?signedWon(view.pnl):'—');$('p-ai').dataset.tone=tone(view.pnl);
    set('p-ai-sub',v?pct(view.returnPct)+' · 원금 '+won(view.capital):'평가 불가');
    set('p-base',v?signedWon(view.baseline.pnl):'—');$('p-base').dataset.tone=tone(view.baseline.pnl);
    set('p-base-sub',v?pct(view.baseline.returnPct)+' · 처음 비중 유지':'평가 불가');
    set('p-delta',v?signedWon(view.aiDelta):'—');$('p-delta').dataset.tone=tone(view.aiDelta);
    set('p-delta-sub',v?`AI 판단 ${view.appliedRounds??0}회 반영`:'평가 불가');
    set('p-cost',won(view.costs.total));
    set('p-dd',view.drawdown===null?'—':pct(-Math.abs(view.drawdown)));
    const n=view.appliedRounds??0;
    set('up-perf-verdict',!v?'평가 시점이 맞지 않아 비교하지 않았어요.'
      :!Number.isFinite(view.aiDelta)?'비교할 단순 보유 기록이 없어요.'
      :(view.aiDelta>0?`AI 판단이 단순 보유보다 ${won(view.aiDelta)} 앞서요.`:view.aiDelta<0?`AI 판단이 단순 보유보다 ${won(-view.aiDelta)} 뒤져요. 안 바꿨으면 더 나았어요.`:'단순 보유와 같아요.')
        +(n<20?` 반영한 판단이 ${n}회뿐이라 실력인지 우연인지 아직 가릴 수 없어요.`:''));
  }

  shell=startShell(doc,win,render,{claim});
  startSpec(doc,win);
  spinEngine($('up-engine'),win);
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
