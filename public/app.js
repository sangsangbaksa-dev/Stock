import {krxPaperFillPriceBasis} from './krx-paper-execution.js';
import {renderKrxObservationPolicy} from './ops-observation-policy.js';
import {createKrxBudgetReceiptPanel} from './ops-budget-receipt-panel.js';
import {krxReviewTeamGroups} from './krx-review-roles.js';
import {updateFlow} from './flow.js';
import {sourceUrl} from './desktop.js';
import {importedFreshness,keepFlowRecord,noFlowRecords,recordedTime} from './flow-observation.js';
import {forgetSharedFile,readSharedFile,startDesktopFileImport} from './desktop-file-import.js';
import {recordStore,storageKey} from './site-data.js';
import {paperPerformancePresentation,performanceAttribution} from './performance-attribution.js';
import {hurdleLedger} from './krx-hurdle.js';
import {exposureHeadroom,krxCaps} from './krx-headroom.js';
import {underwater,underwaterSentence} from './krx-underwater.js';
import {dayGrid,dayGridSentence,dayChangeText} from './krx-day-grid.js';
import {krxCircuit,circuitAt} from './krx-circuit.js';
import {lastCompletedKrxSession} from './krx-sessions.js';
import {renderXray} from './xray-panel.js';
const get=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const result=document.createElement(tag);result.textContent=text;if(cls)result.className=cls;return result};
// 화면의 음수 부호는 모두 −(U+2212)로 맞춘다.
const minus=text=>text.replace(/-(?=[\d₩.])/g,'−');
const display=(n,d=2)=>Number.isFinite(n)?minus(n.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})):'—';
const pct=n=>(n>=0?'+':'')+display(n)+'%';
const pctPoint=n=>{const magnitude=display(Math.abs(n)*100);return (magnitude==='0.00'?'':n<0?'−':'+')+magnitude+'%p';};
const format=(date,zone,full=false)=>new Intl.DateTimeFormat('ko',{timeZone:zone,hour:'2-digit',minute:'2-digit',...(full?{month:'numeric',day:'numeric'}:{second:'2-digit'}),hourCycle:'h23'}).format(date);
const won=new Intl.NumberFormat('ko-KR',{style:'currency',currency:'KRW'});
const money={format:n=>minus(won.format(n))};
const moneyChange=n=>(Math.abs(n)<.5?'':n<0?'−':'+')+money.format(Math.abs(n));
const shortDate = new Intl.DateTimeFormat('ko-KR',{month:'numeric',day:'numeric',timeZone:'Asia/Seoul'});
const shortTime = new Intl.DateTimeFormat('ko-KR',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Seoul'});
const sameDay = (a,b) => shortDate.format(a)===shortDate.format(b);
const statusText={complete:'모의 분석 기록',stale:'새 시세 대기',unchanged:'변경 없음',error:'시세 확인 오류'};
let server={mode:'loading'}, imported=null, flowRecords=noFlowRecords, range=30, active=-1, chartData=[], waterView=null, importSource='', shownKey='';
const canvas=get('chart'), ctx=canvas.getContext('2d');
const waterCanvas=get('underwater'), waterCtx=waterCanvas.getContext('2d');
const dateLabel = t => t && Number.isFinite(Date.parse(t)) ? format(new Date(t),'Asia/Seoul',true)+' KST' : '—';
const weight = bps => Number.isFinite(bps)?display(bps/100,1)+'%':'—';
// 같은 내용이면 다시 그리지 않는다. 매분 다시 그리면 펼친 항목과 키보드 초점이 사라진다.
const viewKey=()=>{
  const state=imported||server;
  // 30분이 지나면 '최근 평가액'이 '이전 평가액'으로 바뀌어야 하므로 평가 상태도 함께 본다.
  const book=state.snapshot?.performance||state.comparison?.strategies.ai,paper=paperPerformancePresentation(state.comparison,book);
  const now=Date.now(),markEvidence=Object.values(book?.positions||{}).map(p=>Number.isFinite(Date.parse(p.at))&&Date.parse(p.at)<=now);
  return JSON.stringify([imported?importSource:server,new Date(Date.now()+9*3600000).toISOString().slice(0,10),
    Date.parse(state.nextAt)<now,paper.canShowValuation,paper.historical,markEvidence,book?lastCompletedKrxSession(now,state.comparison?.valuationCalendar):null,state.mode==='desktop'?importedFreshness(state.check?.checkedAt,now)?.status:null]);
};
const stockLabel=(names,symbol)=>names?.get(symbol)?names.get(symbol)+' ('+symbol+')':symbol;
function render() {
  const state = imported || server;
  shownKey=viewKey();
  const capital=state.comparison?.initialCapital ?? null,calendar=state.comparison?.valuationCalendar;
  get('capital-label').textContent=(capital?'가상 원금 '+money.format(capital):'가상 원금 미입력')+' · KRW';
  get('cost-label').textContent='모의 비교 · 입력한 수수료·매도세·슬리피지 기준'+(state.comparison?.calendarBasis==='weekday-approximation'?' · 거래일 일부 평일 가정':calendar?' · 파일 입력 거래시간 기준(거래소 별도 확인 없음)':'');
  const stored = state.snapshot;
  const current = Array.isArray(stored?.publication?.routing);
  const snapshot = current ? stored : null;
  const account=stored?.performance || state.comparison?.strategies.ai;
  const mode=get('mode');mode.dataset.mode=state.mode;
  mode.textContent=({desktop:'터미널 기록',setup:'기록 없음',live:'모의 운용',offline:'연결 오류',loading:''})[state.mode];
  const heroAge=state.mode==='desktop'?importedFreshness(state.check?.checkedAt):null;
  const readState=heroAge?.status==='historical'?heroAge.text:heroAge?.status==='future'?heroAge.text:
    statusText[state.check?.state]||'확인';
  const heartbeat=get('heartbeat');
  heartbeat.textContent=state.check?format(new Date(state.check.checkedAt),'Asia/Seoul',true)+' · '+readState:
    '';
  heartbeat.dataset.freshness=heroAge?.status??'unknown';
  const paper=paperPerformancePresentation(state.comparison,account);
  const history=paper.canShowValuation?account.history:[];
  const latest = history.at(-1);
  const cutoff = range && latest ? Date.parse(latest.t)-(range-1)*86400000 : 0;
  chartData = history.filter(point=>Date.parse(point.t)>=cutoff);
  waterView=underwater(chartData);
  get('underwater').closest('.underwater').hidden=!chartData.length;
  get('underwater-note').textContent=underwaterSentence(waterView,t=>shortDate.format(new Date(t))+' '+shortTime.format(new Date(t)));
  renderDayGrid(dayGrid(history,cutoff,calendar));
  const circuit=circuitAt(krxCircuit(history,undefined,{initialCapital:capital,calendar,startedAt:state.comparison?.startedAt}),Date.now(),calendar);
  renderCircuit(circuit);
  describeChart();
  const hasEquity=paper.canShowValuation&&Number.isFinite(capital)&&capital>0;
  const pnl = hasEquity ? account.equity-capital : 0;
  get('valuation-label').textContent=paper.historical?'이전 모의 평가액':(hasEquity?'최근 모의 평가액':'모의 평가액');
  const valuationAsOf=get('valuation-asof');
  valuationAsOf.hidden=!hasEquity;
  valuationAsOf.textContent=hasEquity?recordedTime(paper.at):'';
  get('equity').textContent=hasEquity?money.format(account.equity):'—';
  get('pnl').textContent=hasEquity?(pnl>0?'+':'')+money.format(pnl):'—';
  get('return').textContent=hasEquity?pct(pnl/capital*100):'—';
  get('drawdown').textContent=hasEquity&&Number.isFinite(account.drawdown)?display(account.drawdown*100)+'%':'—';
  for (const id of ['pnl','return']) get(id).className=hasEquity?(pnl>0?'up':pnl<0?'down':''):'';
  // 비교 원장이 아예 없으면 빈 칸을 늘어놓지 않고 안내 하나만 보여 준다. 평가만 보류된 파일은 이유를 함께 보여 준다.
  const nothing=!hasEquity&&!state.comparison&&!account;
  get('performance').dataset.empty=hasEquity?'false':nothing?'true':'partial';
  get('performance-empty').hidden=!nothing;
  get('performance-empty-title').textContent=stored?'이 파일에는 평가액 기록이 없어요':'아직 불러온 모의 운용 기록이 없어요';
  get('performance-empty-text').textContent=stored?'종목별 판단은 최근 판단과 투자 기록에서 볼 수 있어요. 평가액까지 보려면 비교 시세가 들어 있는 결과 파일을 여세요.':
    '결과 파일(market-desk-result.json)을 열면 평가액과 손익, AI 판단 비교, 자산 추이가 이 자리에 나와요. 파일은 이 탭에서만 읽습니다.';
  const attribution=performanceAttribution(paper.canShowValuation?state.comparison:null,account,{throughLastMark:paper.valuationGap});
  renderAttribution(attribution,paper);
  get('source').textContent=paper.openingUnverified?'검증된 초기 체결 없음 · 모의 성과 미산정':
    paper.at?(paper.historical?'이전 공통 모의 평가 · ':'모의 운용 기록 · ')+recordedTime(paper.at):
    paper.valuationGap?'검증된 공통 모의 평가가 없습니다.':'모의 운용 기록 대기';
  const reviewed=state.mode==='desktop' ? state.check?.state==='complete' : snapshot?.scans?.some(report=>report.id==='quality');
  get('decision').textContent=state.observationOnly?(state.ruleBased?'규칙 기반 관찰 · 비중 변경 없음':'Claude 자동 관찰 · 비중 변경 없음'):reviewed && snapshot?.decision==='watch'?'모의 거래안 확정':reviewed && snapshot?.decision==='hold'?'보유 유지':'판정 대기';

  const groups=get('groups');
  const opened=new Set([...groups.querySelectorAll('details[open]')].map(detail=>detail.dataset.reviewRole));
  groups.replaceChildren();
  for(const team of krxReviewTeamGroups){
    const group=node('article','','group');group.style.setProperty('--tone',team.tone);
    const header=node('header','');header.append(node('h3',team.label),node('span',team.roles.length+'개 역할'));group.append(header);
    for(const role of team.roles){
      const details=node('details','');details.dataset.reviewRole=role.name;details.open=opened.has(role.name);
      const summary=node('summary','');
      const model=role.model==='local'?'모델 없음':role.model+(role.effort?' · '+role.effort[0].toUpperCase()+role.effort.slice(1):'');
      summary.append(node('span',role.label),node('span',model,'role-state'));
      details.append(summary,node('p',role.task),node('code',role.name));group.append(details);
    }
    groups.append(group);
  }
  renderDesk(state);
  renderComparison(state.comparison,paper,attribution);
  renderUsage(state);
  const names=new Map((stored?.publication?.routing||[]).filter(row=>row.name).map(row=>[row.symbol,row.name]));
  renderXray(paper.canShowValuation?account:null,{capital,circuit,historical:paper.historical,names,routing:snapshot?.publication?.routing,calendar});
  renderPortfolio(snapshot?.publication,account,paper,names,state.comparison);
  updateFlow(state.mode, snapshot, state.market, {
    state:state.check?.state, observationOnly:state.observationOnly, ruleBased:state.ruleBased, records:flowRecords,
  });
  draw();
}
function renderCircuit(view) {
  const box=get('circuit');
  box.hidden=!view;
  if (!view) return;
  box.dataset.state=view.state;
  get('circuit-state').textContent=view.headline;
  get('circuit-detail').textContent=minus(view.detail);
}
function renderAttribution({baselineReturn,baselinePnl,aiDelta,aiDeltaPnl,appliedRounds},paper) {
  get('baseline-pnl').textContent=baselinePnl===null?'—':moneyChange(baselinePnl);
  get('baseline-return').textContent=baselineReturn===null?'—':pct(baselineReturn*100);
  const deltaAmount=get('ai-delta-amount');
  deltaAmount.textContent=aiDeltaPnl===null?'—':moneyChange(aiDeltaPnl);
  get('ai-delta').textContent=aiDelta===null?'—':pctPoint(aiDelta);
  deltaAmount.className=aiDeltaPnl>0?'up':aiDeltaPnl<0?'down':'';
  get('ai-applied').textContent=appliedRounds===null?'—':appliedRounds.toLocaleString('ko-KR')+'회';
  renderRace(baselinePnl,baselineReturn,aiDeltaPnl,aiDelta,appliedRounds);
  get('attribution-note').textContent=paper.openingUnverified?'검증된 초기 체결이 없어 손익과 낙폭을 집계하지 않습니다.':
    paper.valuationGap&&aiDeltaPnl!==null?recordedTime(paper.at)+' 마지막 공통 종가 기준입니다. 이후 체결의 기여액은 다음 공통 평가까지 보류합니다.':
    paper.valuationGap?'최신 공통 종가 평가가 없습니다. 이전 평가와 이후 모의 체결은 분리합니다.':
    paper.explicitCash&&appliedRounds===0?'명시적으로 전액 현금에서 시작했고 모의 판단은 아직 반영되지 않았습니다.':aiDelta===null
    ? '같은 종목·시세·비용의 비교 기록이 있어야 기여도를 계산할 수 있습니다.'
    : appliedRounds===0
      ? 'AI 판단은 아직 반영되지 않았습니다. 위 전체 수익률은 초기 배분을 유지한 결과입니다.'
      : '같은 초기 배분·종목·시세·비용에서, 이후 AI 판단을 반영한 경우와 초기 배분을 유지한 경우의 순손익과 수익률 차이입니다.';
}
// AI 쪽 순손익은 초기 배분 유지 손익에 AI 판단 추가 손익을 더한 값이다. 둘 중 하나라도 없으면 비교하지 않는다.
function renderRace(baselinePnl,baselineReturn,aiDeltaPnl,aiDelta,appliedRounds) {
  const race=get('ai-race'),verdict=get('attribution-verdict');
  const ready=Number.isFinite(baselinePnl)&&Number.isFinite(aiDeltaPnl);
  race.hidden=!ready;verdict.hidden=!ready;
  get('attribution-empty').hidden=ready||appliedRounds!==null;
  race.replaceChildren();
  if(!ready)return;
  const aiPnl=baselinePnl+aiDeltaPnl;
  const aiReturn=Number.isFinite(baselineReturn)&&Number.isFinite(aiDelta)?baselineReturn+aiDelta:null;
  const rows=[
    {label:'AI 판단 반영',note:appliedRounds?appliedRounds.toLocaleString('ko-KR')+'회 반영':'반영 전',pnl:aiPnl,ret:aiReturn,ai:true},
    {label:'초기 배분 유지',note:'처음 비중 그대로 보유',pnl:baselinePnl,ret:baselineReturn,ai:false},
  ].sort((a,b)=>b.pnl-a.pnl||(a.ai?-1:1));
  const scale=Math.max(1,...rows.map(row=>Math.abs(row.pnl)));
  rows.forEach((row,i)=>{
    const item=node('li','','ai-race-row');item.dataset.side=row.ai?'ai':'hold';
    const name=node('div','','ai-race-name');name.append(node('span',String(i+1),'ai-race-rank'),node('strong',row.label),node('small',row.note));
    const bar=node('div','','ai-race-bar');const fill=node('i','',row.pnl>0?'up':row.pnl<0?'down':'');
    fill.style.width=Math.max(2,Math.abs(row.pnl)/scale*100)+'%';bar.append(fill);
    const value=node('div','','ai-race-value');
    value.append(node('strong',moneyChange(row.pnl)||money.format(0),row.pnl>0?'up':row.pnl<0?'down':''),
      node('small',row.ret===null?'수익률 미확인':pct(row.ret*100)));
    item.append(name,bar,value);race.append(item);
  });
  verdict.dataset.tone=aiDeltaPnl>0?'up':aiDeltaPnl<0?'down':'';
  verdict.textContent=appliedRounds===0?'AI 판단 반영 전':aiDeltaPnl>0?'AI 판단이 보유보다 앞섬':aiDeltaPnl<0?'단순 보유가 더 나음':'차이 없음';
}
function renderDesk(state) {
  const snapshot=state.snapshot;
  const age=state.mode==='desktop'?importedFreshness(snapshot?.publication?.at):null;
  get('latest-decision').dataset.empty=String(!snapshot);
  const status=state.mode==='loading'?'':
    state.mode==='setup'?'아직 불러온 판단이 없어요. 결과 파일이나 점검 상태 JSON을 열어 주세요.':
    age?.status==='historical'?(state.check?.state==='error'?'과거 점검 실패 기록':'과거 분석 기록'):
    age?.status==='future'?'파일 시각 확인 필요':
    state.mode==='offline'||state.check?.state==='error'?'데이터 연결 또는 분석 실패':
    !snapshot?'첫 정상 분석 대기':state.check?.state==='stale'?'새 시세 대기':'최근 분석 기록';
  get('desk-status').textContent=status;
  const freshness=get('import-freshness');
  freshness.hidden=!age;
  freshness.dataset.freshness=age?.status||'unknown';
  freshness.textContent=age?recordedTime(snapshot.publication.at)+' · '+age.text:'';
  get('last-ok').textContent=age&&snapshot?.lastSuccessAt?recordedTime(snapshot.lastSuccessAt):dateLabel(snapshot?.lastSuccessAt);
  get('next-scan').textContent=state.nextAt?dateLabel(state.nextAt)+(Date.parse(state.nextAt)<Date.now()?' · 확인 필요':''):state.mode==='desktop'?'수동 실행':'예약 미확인';
  const inferred=snapshot?.publication?.routing?.find(item=>item.verdict&&item.verdict.action!=='hold');
  const change=snapshot?.lastChange || (inferred?{...inferred,note:inferred.verdict.note}:null);
  get('last-change').textContent=change
    ? stockLabel(new Map((snapshot?.publication?.routing||[]).map(row=>[row.symbol,row.name])),change.symbol)+' '+weight(change.currentBps)+' → '+weight(change.targetBps)+(change.count>1?' 외 '+(change.count-1)+'종목':'')
    : snapshot?.publication?'비중 변경 기록 없음':'판단 기록 대기';
  get('last-reason').textContent=change?.note || '';
  get('desktop-clear').hidden=!imported&&!flowRecords.length;
  get('desktop-file-scope').textContent=importSource==='shared'?'새 대시보드에서 연 파일을 이어서 보여 드려요. '+(keptOnDevice()?'이 기기에 계속 보관 중이에요.':'이 탭을 닫으면 사라집니다.'):
    '기록은 이 탭에만 표시됩니다. 새로고침하거나 닫으면 사라집니다.';
  renderHurdle(snapshot?.publication?.routing);
  renderHeadroom(state.market==='KRX'?snapshot?.publication?.routing:null);
}

const pctOf=bps=>display(bps/100,1)+'%';
const headroomWord={ok:'여유',near:'빠듯',over:'초과',unknown:'업종 미확인'};
function renderHeadroom(routing) {
  const view=exposureHeadroom(routing), panel=get('headroom'), list=get('headroom-list'), totals=get('headroom-totals');
  panel.hidden=!view;
  list.replaceChildren(); totals.replaceChildren();
  if(!view) return;
  if(!view.complete){totals.append(node('span',view.reason==='weight-total'?'보유 비중 합계가 100%를 초과해 한도 여유를 계산하지 않았습니다.':'비중 기록에 빈 칸이 있어 한도 여유를 계산하지 않았습니다.','headroom-warn'));return;}
  const cash=node('span','','headroom-chip'), held=node('span','','headroom-chip');
  cash.dataset.state=view.cash.status; held.dataset.state=view.holdings.status;
  cash.append(node('b','현금'),document.createTextNode(' '+pctOf(view.cash.currentBps)+(view.changed?' → '+pctOf(view.cash.targetBps):'')+' / 하한 '+pctOf(view.cash.floorBps)));
  held.append(node('b','보유'),document.createTextNode(' '+view.holdings.current+(view.changed?' → '+view.holdings.target:'')+' / '+view.holdings.limit+'종목'));
  totals.append(cash,held);
  // 막대 폭은 40%를 끝으로 둔다. 30% 선이 오른쪽 3/4 지점에 오도록.
  const scale=bps=>Math.min(100,bps/40)+'%';
  for(const group of view.groups){
    const item=node('li','','headroom-row');
    item.dataset.state=group.status;
    const head=node('div','','headroom-name');
    head.append(node('b',group.label),node('span',group.members.map(m=>m.name||m.symbol).join(' · ')),
      node('em',group.known?(group.headroomBps>=0?'남은 자리 '+pctOf(group.headroomBps):'한도 '+pctOf(-group.headroomBps)+' 넘음'):headroomWord.unknown));
    const bar=node('div','','headroom-bar');
    bar.setAttribute('role','img');
    bar.setAttribute('aria-label',`${group.label} 지금 ${pctOf(group.currentBps)}, 변경안 ${pctOf(group.targetBps)}, 한도 ${pctOf(krxCaps.groupBps)}`);
    const now=node('i','','headroom-now'), next=node('i','','headroom-next'), cap=node('i','','headroom-cap');
    now.style.width=scale(group.currentBps); next.style.width=scale(group.targetBps); cap.style.left=scale(krxCaps.groupBps);
    bar.append(now,next,cap);
    item.append(head,bar);
    const loud=group.members.filter(m=>m.status!=='ok');
    if(loud.length) item.append(node('p',loud.map(m=>(m.name||m.symbol)+' 단일 종목 '+pctOf(Math.max(m.currentBps,m.targetBps))).join(' · ')+' — 종목 한도 30% 기준','headroom-note'));
    list.append(item);
  }
}

const signedBp=n=>(n>0?'+':n<0?'−':'±')+Math.abs(n).toLocaleString('ko-KR')+'bp';
function renderHurdle(routing) {
  const rows=hurdleLedger(routing), list=get('hurdle-list');
  get('hurdle').hidden=!rows.length;
  list.replaceChildren(...rows.map(({symbol,name,route,action,currentBps,targetBps,hurdle})=>{
    const item=node('li','','hurdle-row');
    item.dataset.clears=String(hurdle.clears);
    const head=node('div','','hurdle-name');
    head.append(node('b',symbol),node('span',name),node('em',(route==='urgent'?'긴급 · ':'')+(action==='buy'?'확대':'축소')+' '+weight(currentBps)+' → '+weight(targetBps)));
    const bar=node('div','','hurdle-bar');
    bar.setAttribute('role','img');
    bar.setAttribute('aria-label',`예상 이점 ${hurdle.gross}bp, 문턱 ${hurdle.threshold}bp(비용 ${hurdle.cost} + 여유 ${hurdle.buffer})`);
    const cost=node('i','','hurdle-cost'), buffer=node('i','','hurdle-buffer'), gross=node('i','','hurdle-gross');
    cost.style.width=hurdle.costPct+'%'; buffer.style.width=hurdle.bufferPct+'%'; gross.style.width=hurdle.grossPct+'%';
    bar.append(cost,buffer,gross);
    const nums=node('p','','hurdle-nums');
    nums.append(node('span',`${hurdle.horizon}거래일`),node('span',`이점 ${hurdle.gross}bp`),node('span',`문턱 ${hurdle.threshold}bp`),
      node('strong',signedBp(hurdle.margin)));
    item.append(head,bar,nums);
    if(hurdle.basis) item.append(node('p',hurdle.basis,'hurdle-basis'));
    return item;
  }));
}

function renderComparison(comparison,paper,attribution) {
  const container=get('comparison-results');
  container.replaceChildren();
  container.dataset.empty=String(!comparison);
  if(!comparison){
    const prompt=node('div','','ds-empty'),actions=node('div','','empty-actions'),open=node('button','결과 파일 불러오기','ds-btn');
    const echo=node('p',get('import-feedback').textContent,'import-echo');
    open.type='button';open.dataset.variant='primary';open.dataset.importFile='';
    echo.setAttribute('role','status');echo.dataset.importFeedback='';
    actions.append(open);
    prompt.append(node('strong','비교할 기록이 아직 없어요'),
      node('span','결과 파일을 열면 AI 토론 전략, 초기 배분 유지, 토론 생략 전략의 순수익률과 낙폭을 나란히 보여 드려요.'),actions,echo);
    container.append(prompt);
  }
  if(comparison) for (const [key,label] of [['ai','AI 토론 전략'],['equal','초기 배분 유지'],['noDebate','토론 생략 전략']]) {
    const result=comparison?.strategies[key];
    const metrics=paper.canShowValuation?result:null;
    const card=node('article','','comparison-card');
    card.append(node('h3',label),node('small','순수익률'),
      node('strong',Number.isFinite(metrics?.netReturn)?pct(result.netReturn*100):'—',Number.isFinite(metrics?.netReturn)?(result.netReturn>0?'up':result.netReturn<0?'down':null):null),
      node('p','최대 낙폭 (30분봉 종가) '+(Number.isFinite(metrics?.drawdown)?display(result.drawdown*100)+'%':'—')),
      ...(comparison?.market==='KRX'?[node('p','장중 낙폭 (공통 관측) '+(Number.isFinite(metrics?.intrabarDrawdown)?
        display(result.intrabarDrawdown*100)+'% · '+comparison.intrabar.intervalMinutes+'분 표본 · 확인 시가 '+comparison.intrabar.openingObserved+'회'+
        (comparison.intrabar.openingUnverified?' · 시가 미확인 '+comparison.intrabar.openingUnverified+'회':'')+
        (comparison.intrabar.postFillOpeningObserved?' · 체결 직후 시가 평가 '+comparison.intrabar.postFillOpeningObserved+'회':'')+
        (comparison.intrabar.postFillOpeningUnverified?' · 체결 직후 시가 미확인 '+comparison.intrabar.postFillOpeningUnverified+'회':''):'미확인'))]:[]),
      node('p',(paper.valuationGap?'체결 원장 거래비용 (평가 이후 포함 가능) ':'누적 거래비용 ')+
        (result?money.format(result.cost):'—')));
    if(key==='noDebate'&&comparison.peerPartialRounds)card.append(node('p','토론 생략 전략 일부 체결 '+comparison.peerPartialRounds+'회 · 실제 모의 체결 기준'));
    if(key==='ai'&&comparison.partialRounds)card.append(node('p','AI 전략 일부 체결 '+comparison.partialRounds+'회 · 실제 모의 체결 기준'));
    container.append(card);
  }
  get('comparison-period').textContent=comparison
    ? dateLabel(comparison.startedAt)+' ~ '+dateLabel(comparison.asOf)+' · 공통 30분봉 '+comparison.observations+'개'+
      (comparison.market==='KRX'?' · '+(comparison.symbolCount?'비교 '+comparison.symbolCount+'종목':'전액 현금'):'')+
      (paper.historical?' · 이전 공통 평가 '+recordedTime(paper.at):paper.valuationGap?' · 공통 평가 기록 없음':'')
    : '같은 종목과 시작일, 거래비용으로 비교합니다.';
  const limits=comparison?[
    comparison.liquidityConfigured===false?'시가 체결량 참여율 미확인':null,
    comparison.initialStatus==='pending'||comparison.initialStatus==='unfilled'?'검증된 초기 체결 없음':null,
    comparison.initialStatus==='partial'?'초기 일부 체결':null,
    comparison.initialStatus==='cash'?'초기 전액 현금':null,
    comparison.pendingRounds?'다음 가능한 공통 봉 대기 '+comparison.pendingRounds+'회':null,
    comparison.supersededRounds?'체결 전 대체 '+comparison.supersededRounds+'회':null,
    comparison.expiredRounds?'기한 만료 '+comparison.expiredRounds+'회':null,
    comparison.partialRounds?'일부 체결 '+comparison.partialRounds+'회':null,
    comparison.peerPartialRounds?'토론 생략 전략 일부 체결 '+comparison.peerPartialRounds+'회':null,
    comparison.unverifiedRounds?'체결 근거 미확인 '+comparison.unverifiedRounds+'구간':null,
    comparison.unmarkedFrames?'종가 평가 보류 '+comparison.unmarkedFrames+'구간':null,
    comparison.halted?'주 비교 보유 종목의 기업행사로 이후 성과 중지':null,
    comparison.actionBasisGap?'주 비교 보유 종목 기업행사 여부 미확인 · 가격 기준 검증 전 이후 성과 보류':null,
    comparison.peerUnavailable==='corporate-action-unverified'?'토론 생략 전략만 기업행사 여부 미확인으로 비교 제외':null,
    comparison.peerUnavailable==='corporate-action'&&!comparison.halted?'토론 생략 전략만 기업행사로 비교 제외':null,
  ].filter(Boolean):[];
  const unfilled=(limits.length?' · '+limits.join(' · '):'')+(comparison?.partialRounds||comparison?.peerPartialRounds||comparison?.initialStatus==='partial'?' · 실제 모의 체결 기준이며 목표 비중 모두 체결 비교가 아닙니다. 그렇기 때문에 전략 자체의 우위로 해석하지 마세요.':'');
  if (paper.valuationGap) {
    get('comparison-note').textContent='최신 공통 종가가 없어 이전 평가와 이후 모의 체결을 분리합니다'+unfilled+'.';
  } else if (attribution.appliedRounds>0 && Number.isFinite(attribution.aiDelta)) {
    const {ai,noDebate}=comparison.strategies;
    get('comparison-note').textContent='모의 판단 '+attribution.appliedRounds+'회 반영 · 초기 배분 유지 대비 순수익률 '+
      pctPoint(attribution.aiDelta)+
      (Number.isFinite(noDebate?.netReturn)&&Number.isFinite(ai.netReturn)?' · 토론 생략 대비 '+pctPoint(ai.netReturn-noDebate.netReturn):' · 독립 비교 기록 부족')+unfilled;
  } else {
    get('comparison-note').textContent=comparison
      ? (paper.openingUnverified?'검증된 초기 체결이 없어 수익률과 낙폭은 표시하지 않습니다':attribution.appliedRounds===0&&attribution.aiDelta===0?'반영된 모의 판단이 없습니다':'공통 평가와 판단 기록을 확인할 수 없어 비교하지 않습니다')+unfilled+'.'
      : 'Claude 결과에 비교용 시세와 독립 판단 기록이 포함되면 계산을 시작합니다.';
  }
}
const expanded = new Set();
function renderUsage(state) {
  const usage=state.usage;
  const percent=value=>Number.isFinite(value)?display(value,0)+'%':'—';
  get('usage-session').closest('.usage-grid').hidden=!usage;
  get('usage-session').textContent=percent(usage?.sessionPct);
  get('usage-week').textContent=percent(usage?.weeklyPct);
  get('usage-fable').textContent=percent(usage?.fableWeeklyPct);
  get('usage-time').textContent=dateLabel(usage?.checkedAt);
  const log=(state.mode==='desktop'?desktopHistory.filter(e=>(e.market||'US')===state.market):state.snapshot?.debateLog || []).slice(-5);
  const history=get('debate-history');
  history.replaceChildren();
  if (!log.length) history.append(node('p',usage?'회차별 토론 기록이 아직 없습니다.':'결과 파일을 열면 사용량과 회차별 토론 수가 여기에 나와요.','portfolio-empty'));
  for (const entry of log.reverse()) {
    const row=node('div','','usage-row');
    row.append(node('time',dateLabel(entry.at)),node('strong','일반 '+entry.debate+'종목 · 긴급 '+entry.urgent+'종목'));
    history.append(row);
  }
}
function renderPortfolio(post,account,paper,names,comparison){
  get('publication-time').textContent=post ? dateLabel(post.at) : '';
  get('portfolio').dataset.empty=String(!post&&!account);
  get('xray-empty-title').textContent=paper.valuationGap?'최신 원장과 평가 시각이 달라 X-ray를 보류했어요':post||account?'평가 기록이 없어 X-ray를 그리지 못했어요':'아직 불러온 투자 기록이 없어요';
  get('xray-empty-text').textContent=paper.valuationGap?'이전 평가 이후 체결과 현금을 섞어 비중·손익·비용을 계산하지 않습니다. 같은 시각의 평가 자료로 다시 확인하세요.':post||account?'공통 평가가 들어 있는 결과 파일을 열면 종목별 손익과 비용을 보여 드려요.':
    '결과 파일을 열면 보유 종목, 체결, 종목별 손익과 비용이 이 자리에 나와요.';
  const allocations=get('allocations');
  allocations.replaceChildren();
  if (post?.routing) {
    const count = route=>post.routing.filter(item=>item.route===route).length;
    allocations.append(node('p',`관찰 ${post.routing.length}종목 · 토론 ${count('debate')}/5 · 긴급 직행 ${count('urgent')}`,'portfolio-meta'));
    if (post.coverage) allocations.append(node('p','상장주 목록 '+post.coverage.listed.toLocaleString('ko-KR')+
      '종목 · 장중 조회 '+post.coverage.requested+'종목 · 최신 봉 확인 '+post.coverage.fresh+'종목','portfolio-meta'));
    if (post.coverage?.markets) {
      const coverageDetail=node('details','','portfolio-meta');
      const totals=Object.values(post.coverage.markets).reduce((sum,row)=>({
        ready:sum.ready+row.ready,industryKnown:sum.industryKnown+row.industryKnown,
      }),{ready:0,industryKnown:0});
      coverageDetail.append(node('summary','한국 주식 데이터 확인 범위'));
      coverageDetail.append(node('p','요청 '+post.coverage.requested+'종목 중 분석 자료 완료 '+totals.ready+
        '종목 · 업종 확인 '+totals.industryKnown+'종목'));
      allocations.append(coverageDetail);
    }
    const routeLabel = {debate:'일반 토론',urgent:'긴급 직행',skip:'토론 생략'};
    const actionLabel = {buy:'모의 매수',sell:'모의 매도',hold:'유지'};
    for (const item of post.routing) {
      const row=node('div','','portfolio-row');
      const verdict = item.verdict;
      row.append(node('strong',item.name?item.name+' ('+item.symbol+')':item.symbol),node('span',routeLabel[item.route]+' · '+(item.waiting?'가격 반응 대기':actionLabel[verdict?.action] || '유지')));
      row.append(node('p',weight(item.currentBps)+' → '+weight(item.targetBps)+' / '+(item.waiting?item.note:verdict?.note || item.note)));
      row.append(node('p','판단을 뒤집을 조건 · '+(verdict?.invalidate || item.invalidate || '미기록')));
      if (item.legacyRiskTarget) row.append(node('p','과거 긴급 기록 · 독립 검토에서 승인한 목표 비중은 기록되지 않았습니다.'));
      if (item.jury) {
        const voteLabel={buy:'매수',sell:'축소',hold:'유지'};
        for (const score of item.jury.results.filter(score=>score.votes)) {
          row.append(node('p',voteLabel[score.action]+' '+score.votes+'표 · 독립 근거 '+score.independentSources+'개'));
        }
      }
      if (item.volume) {
        row.append(node('p',item.volume.scope+' 기준 거래량 '+pct(item.volume.percent)+
          ' · 과거 같은 '+item.volume.slot+' KST ('+item.volume.samples+'일 중앙값)'));
      }
      if (item.route==='urgent') row.append(node('p','뉴스 발표 '+dateLabel(item.newsAt)+' / 마지막 시세 '+dateLabel(item.quoteAt)));
      if (item.sources?.length || item.arguments?.length) {
        const details=node('details','','row-evidence');
        details.open=expanded.has(item.symbol);
        details.ontoggle=()=>details.open?expanded.add(item.symbol):expanded.delete(item.symbol);
        details.append(node('summary','뉴스 출처와 토론 근거'));
        for (const entry of item.sources || []) {
          const r=node('p','');
          const url=sourceUrl(entry.url);
          const link=node(url?'a':'span',entry.source || '기사 출처');
          if(url){link.href=url;link.target='_blank';link.rel='noopener noreferrer';}
          r.append(link,document.createTextNode(' · '+dateLabel(entry.at)));
          details.append(r);
        }
        for (const argument of item.arguments || []) details.append(node('p',argument.role+' · '+argument.note));
        row.append(details);
      }
      allocations.append(row);
    }
  } else {
    allocations.append(node('p','아직 게시된 분류가 없습니다.','portfolio-empty'));
  }
  const list=get('news-posts');
  list.replaceChildren();
  const news=post?.news?.filter(item=>Date.now()-Date.parse(item.at)<=86400000) || [];
  for (const item of news) {
    const row=node('div','','portfolio-row');
    row.append(node('strong',item.symbols.join(' · ') || '시장 뉴스'),node('span',item.source+' · '+dateLabel(item.at)),node('p',item.summary));
    list.append(row);
  }
  if (!news.length) list.append(node('p','게시된 최신 뉴스가 없습니다.','portfolio-empty'));
  // 터미널 결과 파일은 뉴스를 종목별 근거로만 담는다. 늘 비어 있는 카드는 내보이지 않는다.
  list.closest('.portfolio-card').hidden=!news.length;
  const holdings=get('holdings');
  holdings.replaceChildren();
  if(paper.valuationGap)holdings.append(node('p',(paper.at?'이전 공통 모의 평가 '+recordedTime(paper.at):'검증된 공통 모의 평가 없음')+
    ' · 아래 모의 보유·현금과 체결은 그 평가와 시점이 다를 수 있습니다.','portfolio-meta'));
  if (account) holdings.append(node('p',(!paper.canShowValuation||paper.valuationGap?'파일 원장 현금 ':'가상 현금 ')+money.format(account.cash),'portfolio-meta'));
  if(comparison?.initialStatus==='partial'||comparison?.partialRounds)holdings.append(node('p',[comparison.initialStatus==='partial'?'초기 일부 체결':null,comparison.partialRounds?'일부 체결 '+comparison.partialRounds+'회':null,'요청한 목표 비중을 모두 체결하지 못했습니다. 실제 모의 체결 수량만 표시합니다.'].filter(Boolean).join(' · '),'portfolio-meta'));
  const positions=Object.entries(account?.positions || {});
  for (const [symbol,position] of positions) {
    const markAt=Date.parse(position.at),markVerified=paper.canShowValuation&&Number.isFinite(position.mark)&&Number.isFinite(markAt)&&markAt<=Date.now();
    const value=markVerified?position.units*position.mark:null;
    const row=node('div','','portfolio-row');
    row.append(node('strong',stockLabel(names,symbol)),node('span',display(position.units,Number.isInteger(position.units)?0:4)+'주 · '+(value===null?'평가 보류':
      money.format(value)+(!paper.valuationGap&&account.valuationCurrent!==false&&account.equity>0?' · '+display(100*value/account.equity,1)+'%':''))),
      node('p',markVerified?'평가 기준 '+dateLabel(position.at):'파일 원장 수량 · 평가 기준 미확인'));
    holdings.append(row);
  }
  if (!positions.length) holdings.append(node('p',!account?'모의 보유 기록 미확인.':
    paper.openingUnverified?'검증된 초기 편입 체결이 없습니다.':'모의 보유 종목이 없습니다.','portfolio-empty'));
  const fills=get('fills');
  fills.replaceChildren();
  if(typeof account?.reconciled==='boolean') {
    fills.append(node('p','전체 '+account.fills.length.toLocaleString('ko-KR')+'건 · '+
      (account.reconciled?'모의 보유 수량과 현금 대조 완료':'모의 보유 수량 또는 현금 대조 불일치'),'portfolio-meta'));
    if(account.fills.length) {
      fills.append(node('p','비용환산 단가는 입력 시가에 슬리피지를 적용한 값입니다. 실제 체결가나 주문 가능 가격이 아닙니다.','portfolio-meta'));
      const download=node('button','전체 모의 체결 기록 내보내기','account-link');
      download.type='button';
      download.onclick=()=>{
        const file=new Blob([JSON.stringify({market:'KRX',demo:false,fillPriceBasis:krxPaperFillPriceBasis,fills:account.fills,reconciled:account.reconciled},null,2)],{type:'application/json'});
        const url=URL.createObjectURL(file), link=document.createElement('a');
        link.href=url;link.download='market-desk-paper-fills.json';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      };
      fills.append(download);
    }
  }
  for (const item of (account?.fills || []).slice(-8).reverse()) {
    const row=node('div','','portfolio-row');
    const price=Number.isFinite(item.price)?(Number.isFinite(item.referencePrice)?
      ' · 입력 시가 '+money.format(item.referencePrice)+' · 비용환산 단가 '+money.format(item.price):
      ' × '+money.format(item.price)):'';
    row.append(node('strong',stockLabel(names,item.symbol)+' · '+(item.side==='buy'?'매수':'매도')),
      node('span',dateLabel(item.at)),node('p',display(item.units,Number.isFinite(item.cost)?0:4)+'주'+price+
        ' · '+(Number.isFinite(item.cost)?'비용 '+money.format(item.cost):'수수료 '+money.format(item.fee))),
      ...(Number.isFinite(item.cost)?[node('p',(item.reason==='initial'?'초기 배분':'모의 판단')+
        ' · 수수료 '+money.format(item.fee)+' · 세금 '+money.format(item.tax)+' · 슬리피지 '+money.format(item.slippage))]:[]));
    fills.append(row);
  }
  if (!account?.fills?.length) fills.append(node('p',Array.isArray(account?.fills)?
    '아직 모의 체결이 없습니다.':'모의 체결 기록 미확인.','portfolio-empty'));
}
// 휴대폰에서는 오른쪽 금액 눈금 자리를 줄여 그래프를 넓게 쓴다.
const plotRight=w=>w-(w<420?84:102);
function describeChart(){
  const first=chartData[0],last=chartData.at(-1);
  canvas.setAttribute('aria-label','모의 계좌 평가액 추이'+(first?'. '+dateLabel(first.t)+' '+money.format(first.value)+'에서 '+
    dateLabel(last.t)+' '+money.format(last.value):'. 기록 없음'));
}
function draw(){
  const w=canvas.clientWidth,h=canvas.clientHeight,dpr=window.devicePixelRatio||1;
  if(!w||!h)return;
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.scale(dpr,dpr);
  const tooltip=get('tooltip');tooltip.hidden=true;
  ctx.font='11px JetBrains Mono,IBM Plex Mono,monospace';
  const palette={line:'#6ee7c8',grid:'rgba(255,255,255,.06)',label:'#8b95a9',up:'#ff5f6d',down:'#4d8dff',cursor:'rgba(238,241,246,.45)'};
  if(!chartData.length){
    ctx.fillStyle=palette.label;ctx.textAlign='center';ctx.font='13px Pretendard Variable,Pretendard,Noto Sans KR,sans-serif';ctx.fillText('모의 평가 기록이 쌓이면 자산 추이가 여기에 그려져요.',w/2,h/2);return;
  }
  const right=plotRight(w),bottom=h-25,top=16;
  const values=chartData.map(point=>point.value);
  const min=Math.min(...values),max=Math.max(...values);
  const pad=Math.max((max-min)*.18,10), lo=min-pad, span=max-min+2*pad;
  const timestamps=chartData.map(point=>Date.parse(point.t));
  const start=timestamps[0], duration=Math.max(1,timestamps.at(-1)-start);
  const x=i=>chartData.length===1 ? right/2 : (timestamps[i]-start)/duration*right;
  const y=value=>bottom-(value-lo)/span*(bottom-top);
  for(let i=0;i<5;i++){
    const value=lo+span*i/4,py=y(value);
    ctx.strokeStyle=palette.grid;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,py);ctx.lineTo(right,py);ctx.stroke();
    ctx.fillStyle=palette.label;ctx.fillText(money.format(Math.round(value)).split('.')[0],right+7,py+4);
  }
  const trace = ()=>{
    ctx.beginPath();
    chartData.forEach((point,i)=>i===0?ctx.moveTo(x(i),y(point.value)):ctx.lineTo(x(i),y(point.value)));
  };
  trace();
  ctx.lineTo(x(values.length-1),bottom);ctx.lineTo(x(0),bottom);ctx.closePath();
  const area=ctx.createLinearGradient(0,top,0,bottom);area.addColorStop(0,'rgba(110,231,200,.22)');area.addColorStop(1,'rgba(110,231,200,0)');
  ctx.fillStyle=area;ctx.fill();
  // 시작 평가액 기준선: 위는 이익(빨강), 아래는 손실(파랑)
  const base=y(values[0]);ctx.strokeStyle='rgba(238,241,246,.18)';ctx.lineWidth=1;ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(0,base);ctx.lineTo(right,base);ctx.stroke();ctx.setLineDash([]);
  trace();ctx.strokeStyle=palette.line;ctx.lineWidth=2;ctx.lineJoin='round';ctx.stroke();
  const last=values.length-1;
  const endTone=values[last]>values[0]?palette.up:values[last]<values[0]?palette.down:palette.line;
  ctx.beginPath();ctx.arc(x(last),y(values[last]),7,0,Math.PI*2);ctx.fillStyle=endTone+'33';ctx.fill();
  ctx.beginPath();ctx.arc(x(last),y(values[last]),4,0,Math.PI*2);ctx.fillStyle=endTone;ctx.fill();
  const labelX=i=>Math.max(0,Math.min(x(i)-12,right-32));
  const mid=Math.floor(last/2);
  const ticks=[0,last,...(Math.min(labelX(mid)-labelX(0),labelX(last)-labelX(mid))>56?[mid]:[])];
  // 하루 안의 기록이면 날짜 대신 시각을 보여 줘야 눈금이 구분된다.
  const intraday=sameDay(new Date(chartData[0].t),new Date(chartData[last].t));
  for(const i of new Set(ticks)){
    const at=new Date(chartData[i].t);
    ctx.fillStyle=palette.label;ctx.fillText(intraday?shortTime.format(at):shortDate.format(at),labelX(i),h-7);
  }
  const point=chartData[active];
  if(point){
    const position=x(active);
    ctx.strokeStyle=palette.cursor;ctx.setLineDash([4,5]);ctx.beginPath();ctx.moveTo(position,top);ctx.lineTo(position,bottom);ctx.stroke();ctx.setLineDash([]);
    tooltip.textContent=shortDate.format(new Date(point.t))+' '+shortTime.format(new Date(point.t))+' · '+money.format(point.value);
    tooltip.hidden=false;tooltip.style.left=Math.max(0,Math.min(position+9,w-tooltip.offsetWidth))+'px';
  }
  drawUnderwater();
}
// 일별 손익 달력. 칸 하나가 한국시간 하루이고, 색은 한국 시세 관례(빨강 상승·파랑 하락)를 따른다.
const dayLabel=day=>Number(day.slice(5,7))+'.'+Number(day.slice(8,10));
function renderDayGrid(view){
  const box=document.querySelector('.daygrid');
  box.hidden=!view;
  get('daygrid-note').textContent=dayGridSentence(view,dayLabel)+(view?.weeks.length>6?' · 달력은 최근 6주만 표시':'');
  const body=get('daygrid').tBodies[0];
  body.replaceChildren();
  if(!view)return;
  for(const week of view.weeks.slice(-6)){
    const row=document.createElement('tr');
    const head=node('th',dayLabel(week.monday)+'~');head.scope='row';row.append(head);
    for(const cell of week.cells){
      const td=document.createElement('td');
      if(cell){
        const change=cell.missingClose?'마감 평가 미확인':cell.missingPrevious?'직전 거래일 또는 마감 평가 기록 없음':dayChangeText(cell.changePct);
        td.dataset.tone=cell.tone;td.dataset.level=String(cell.level);
        td.append(node('span',dayLabel(cell.day),'daygrid-date'),node('b',cell.changePct==null?'·':change));
        td.title=dayLabel(cell.day)+' · '+money.format(cell.close)+' · '+change;
      }else td.dataset.tone='empty';
      row.append(td);
    }
    body.append(row);
  }
}
// 위 차트와 같은 가로 눈금을 써서 같은 시점이 세로로 맞도록 그린다.
function drawUnderwater(){
  const w=waterCanvas.clientWidth,h=waterCanvas.clientHeight,dpr=window.devicePixelRatio||1;
  if(!w||!h)return;
  waterCanvas.width=Math.round(w*dpr);waterCanvas.height=Math.round(h*dpr);waterCtx.scale(dpr,dpr);
  const c=waterCtx, right=plotRight(w), top=4, bottom=h-4;
  c.font='11px JetBrains Mono,IBM Plex Mono,monospace';
  c.strokeStyle='rgba(238,241,246,.22)';c.lineWidth=1;c.beginPath();c.moveTo(0,top+.5);c.lineTo(right,top+.5);c.stroke();
  c.fillStyle='#8b95a9';c.fillText('0%',right+7,top+8);
  const series=waterView?.series;
  if(!series||series.length!==chartData.length)return;
  const floor=Math.min(-1,waterView.worst?.ddPct??0)*1.15;
  c.fillText(minus((Math.round(floor*10)/10).toFixed(1))+'%',right+7,bottom);
  const stamps=series.map(point=>Date.parse(point.t)), start=stamps[0], span=Math.max(1,stamps.at(-1)-start);
  const x=i=>(stamps[i]-start)/span*right, y=dd=>top+dd/floor*(bottom-top);
  // 계단식: 다음 평가가 나오기 전까지는 직전 값이 유지된 것으로 본다.
  c.beginPath();c.moveTo(x(0),top);
  series.forEach((point,i)=>{if(i)c.lineTo(x(i),y(series[i-1].ddPct));c.lineTo(x(i),y(point.ddPct));});
  c.lineTo(x(series.length-1),top);c.closePath();
  c.fillStyle='rgba(77,141,255,.28)';c.fill();
  c.strokeStyle='#4d8dff';c.lineWidth=1.25;c.stroke();
  const worst=waterView.worst?series.findIndex(point=>point.t===waterView.worst.at):-1;
  if(worst>=0){c.fillStyle='#4d8dff';c.fillRect(x(worst)-1.5,y(series[worst].ddPct)-1.5,3,3);}
  if(active>=0&&series[active]){
    const px=x(active);c.strokeStyle='rgba(238,241,246,.45)';c.setLineDash([4,5]);c.beginPath();c.moveTo(px,top);c.lineTo(px,bottom);c.stroke();c.setLineDash([]);
    const label=(series[active].ddPct<0?'−'+(-series[active].ddPct).toFixed(2):'0.00')+'%';
    c.fillStyle='#eef1f6';c.textAlign=px>right-60?'right':'left';c.fillText(label,px+(px>right-60?-6:6),bottom-2);c.textAlign='left';
  }
}
const followPointer=event=>{
  const right=plotRight(canvas.clientWidth);
  if(!chartData.length || event.offsetX>right){active=-1;draw();return;}
  const first=Date.parse(chartData[0].t),last=Date.parse(chartData.at(-1).t);
  const target=first+(last-first)*event.offsetX/right;
  active=chartData.reduce((nearest,point,i)=>Math.abs(Date.parse(point.t)-target)<Math.abs(Date.parse(chartData[nearest].t)-target)?i:nearest,0);
  draw();
};
for(const surface of [canvas,waterCanvas]){
  surface.addEventListener('pointerdown',followPointer);
  surface.addEventListener('pointermove',followPointer);
  surface.addEventListener('pointerleave',()=>{active=-1;draw()});
}
new ResizeObserver(draw).observe(canvas);
for(const button of document.querySelectorAll('[data-range]'))button.onclick=()=>{
  range=Number(button.dataset.range);for(const sibling of document.querySelectorAll('[data-range]'))sibling.setAttribute('aria-pressed',String(sibling===button));active=-1;render();
};
const clock=()=>{get('clock').textContent=format(new Date(),'Asia/Seoul')};clock();delete get('desk-clock').dataset.pending;setInterval(clock,1000);
// 새 사이트에서 연 파일을 같은 탭에서 이어 본다. 읽기만 하고, 이 화면의 검증기를 다시 통과해야 한다.
let adoptShared=()=>{},forgetShared=()=>false,keptOnDevice=()=>false;
async function refresh(){
  // 한국장 기록은 서버에 없다. 서버가 그렇게 답한 뒤에는 매분 다시 묻지 않는다.
  if(server.mode==='loading'||server.mode!=='setup'&&!document.hidden){
    try{
      const response=await fetch('/api/status',{cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw Error('status');
      const status=await response.json();
      server=status.market==='KRX'?status:{mode:'setup',market:'KRX'};
    }
    catch{server={...server,mode:'offline'};}
  }
  if(viewKey()!==shownKey)render();
}
// 새 사이트의 보관 자리. '이 기기에 계속 보관'을 켜면 탭이 아니라 기기 쪽에 있다.
const sharedStore=()=>{
  const open=name=>{try{return window[name];}catch{return null;}};
  return recordStore(open('sessionStorage'),open('localStorage'));
};
keptOnDevice=()=>sharedStore().place()==='device';
forgetShared=()=>forgetSharedFile(sharedStore);
let sharedText=null;
adoptShared=()=>{
  if(importSource==='file')return;
  const store=sharedStore(),text=store.getItem(storageKey);
  if(importSource==='shared'&&text===sharedText)return;
  const found=readSharedFile(()=>store);
  if(found?.parsed){
    // The dashboard holds one shared file. Replacing that file must not
    // keep the previous file's decisions or graph traces in this legacy view.
    if(importSource==='shared'){flowRecords=noFlowRecords;desktopHistory=[];}
    sharedText=text;applyImport(found.parsed,'shared');feedback('새 대시보드에서 연 파일을 이어서 보여 드려요.');
  }else{
    const wasShared=importSource==='shared';
    sharedText=null;
    if(wasShared)clearImport();
    if(found)feedback('새 대시보드에서 연 파일이 이 화면의 검사를 통과하지 못해 불러오지 않았어요.');
    else if(wasShared)feedback('보관 파일이 지워져 이 화면의 기록도 닫았습니다.');
  }
};
window.addEventListener('pageshow',event=>{if(event.persisted){adoptShared();if(viewKey()!==shownKey)render();}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&viewKey()!==shownKey)render();});
window.addEventListener('storage',event=>{
  if(event.key===null||event.key===storageKey||event.key===storageKey+':local-override')adoptShared();
});
let desktopHistory=[];
let openedFromPrompt=false;
function feedback(message) {
  const element=get('import-feedback');
  element.textContent=message;
  element.hidden=!message;
  for(const echo of document.querySelectorAll('[data-import-feedback]'))echo.textContent=message;
}
document.addEventListener('click',event=>{
  if(!event.target?.closest?.('[data-import-file]'))return;
  openedFromPrompt=true;
  get('desktop-file').click();
});
function applyImport(parsed,source) {
  flowRecords=keepFlowRecord(flowRecords,parsed.record);
  if(parsed.state) {
    imported=parsed.state;importSource=source;
    const {publication}=imported.snapshot;
    desktopHistory=[...desktopHistory.filter(entry=>entry.at!==publication.at || entry.market!==imported.market),{at:publication.at,market:imported.market,
      debate:publication.routing.filter(row=>row.route==='debate').length,
      urgent:publication.routing.filter(row=>row.route==='urgent'&&!row.waiting).length}]
      .sort((a,b)=>a.at.localeCompare(b.at)).slice(-20);
  }
  render();
  // 누른 버튼이 안내와 함께 사라지면 초점을 화면 제목으로 옮긴다.
  if(openedFromPrompt&&source==='file'){
    openedFromPrompt=false;
    const view=document.querySelector('[data-desk-view]:not([hidden])');
    const again=view?.querySelector('[data-import-file]');
    if(!again?.offsetParent)view?.querySelector('[data-view-heading]')?.focus({preventScroll:true});
    else if(document.activeElement===document.body)again.focus({preventScroll:true});
  }
}
function clearImport() {
  imported=null;importSource='';sharedText=null;
  flowRecords=noFlowRecords;
  desktopHistory=[];
  render();
}
startDesktopFileImport({
  input:get('desktop-file'),clear:get('desktop-clear'),getStorage:()=>window.localStorage,feedback,
  apply:parsed=>applyImport(parsed,'file'),
  reset(){
    // 여기서 따로 고른 파일을 닫을 때는 새 대시보드의 기록을 지우지 않는다.
    const shared=importSource==='shared',removed=shared&&forgetShared();
    clearImport();
    return removed?'새 대시보드도 예시 데이터로 돌아갑니다.':shared?'새 대시보드의 보관 파일을 완전히 지우지 못했습니다. 브라우저 설정에서 사이트 데이터를 확인해 주세요.':'';
  },
});
renderKrxObservationPolicy(document);
const budgetReceiptShell=document.getElementById('ops-budget-receipt');
const budgetReceiptMount=document.getElementById('ops-budget-receipt-mount');
if(budgetReceiptShell&&budgetReceiptMount){
  const evidence=createKrxBudgetReceiptPanel(document);
  budgetReceiptMount.append(evidence.panel);
  // A quick close/open can coalesce toggle events. Drop memory on the user's
  // close action before the browser runs its default toggle.
  budgetReceiptShell.querySelector('summary')?.addEventListener('click',()=>{if(budgetReceiptShell.open)evidence.clear();});
  budgetReceiptShell.addEventListener('toggle',()=>{if(!budgetReceiptShell.open)evidence.clear();});
}
render();adoptShared();refresh();setInterval(refresh,60000);
