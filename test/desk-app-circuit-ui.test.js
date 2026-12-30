import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {circuitView,currentProposals,initCircuit,judgementView,proposalView} from '../desk-app/web/circuit.js';
import {eventLine,stepView} from '../desk-app/web/chrome.js';
import {batchDownsidePanel,matchesBatch} from '../desk-app/web/approve.js';
import {canStartDaily,lossState} from '../desk-app/web/dashboard.js';
import {isCalendarDay,isSnapshotTime,modeText,paint,staleLabel} from '../desk-app/web/dom.js';
import {initDisplay} from '../desk-app/web/display.js';
import {missingKey} from '../desk-app/lib/alerts.js';
import {breakEvenNote,downsideNote,initOrders,orderJudgements,paperCostNote,paperLiquidation,paperStatus} from '../desk-app/web/orders.js';
import {newPaper,paperView} from '../desk-app/lib/paper.js';
import {initStocks,initStrategyStudy,portfolioView,studyScope} from '../desk-app/web/stocks.js';
import {decisionCircuit} from '../desk-app/lib/decision-circuit.js';
import {createRepair} from '../desk-app/lib/repair.js';
import {forwardSummary} from '../desk-app/lib/forward-review.js';
import {breakEvenSell,downsideScenarios,reviewProposal} from '../desk-app/lib/review.js';
import {portfolioStudy} from '../desk-app/lib/portfolio-study.js';
import {PERIODS,storedLoss,updateLoss} from '../desk-app/lib/risk.js';
import {isCalendarDay as serverDay} from '../desk-app/lib/trading-day.js';

const web=file=>readFile(new URL('../desk-app/web/'+file,import.meta.url),'utf8');
const html=await web('index.html');
const time=s=>new Date(Date.parse('2026-12-29T01:00:00Z')+s*1000).toISOString();
const row=(symbol,modelAction,action)=>({
  symbol,name:'가상 '+symbol,at:time(0),reference:false,modelAction,action,
  modelReason:'완료 일봉',reason:'검토 결론',
  checks:[
    {key:'risk',state:'warn',detail:'변동폭 확인'},
    {key:'evidence',state:modelAction==='buy'?'pass':'skip',detail:'완료 일봉 확인'},
    {key:'cost',state:modelAction!==action?'hold':'pass',detail:'거래비용 확인'},
  ],
  costBps:60,trend5:45,trend20:-235,vol20Bps:null,
});
const base=()=>({
  mode:'demo',now:time(10),analysis:{at:time(0)},market:{phase:'open',approvalUntil:time(120)},
  connection:{quotes:'stream',lastTickAt:time(10)},
  proposals:[{symbol:'000001',side:'buy',createdAt:time(1),expiresAt:time(300),status:'ready'}],
  circuit:{at:time(0),state:'ok',reference:false,paper:false,
    rows:[row('000001','buy','buy'),row('000002','buy','hold'),row('000003','sell','sell'),row('000004','hold','hold')]},
  repair:{state:'verifying',detail:'새 시세 대기',attempts:1,maxAttempts:3,
    checkedAt:time(9),lastAttemptAt:time(2),nextAt:time(22),recoveredAt:null},
});

test('판단 회로는 독립적으로 이동할 수 있는 조회 전용 화면이다',async()=>{
  const entry=await web('app.js'),module=await web('circuit.js');
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(ids.length,new Set(ids).size);
  for(const [,id] of module.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(id),id);
  assert.match(html,/href="#circuit" data-tab="circuit"/);
  assert.match(html,/id="view-circuit" data-view="circuit" hidden/);
  assert.match(html,/id="paper-cost-note" hidden/);
  assert.match(entry,/const tabs=\[[^\]]*'circuit'/);
  assert.match(entry,/initCircuit\(ctx\)/);
  assert.doesNotMatch(module,/\b(?:fetch|WebSocket|EventSource|innerHTML|outerHTML|localStorage|sessionStorage)\b|ctx\.(?:run|approval)\b/);
});

test('시작 전·연결 단절·미지원·분석 중·분석 실패는 남아 있는 이전 판단을 노출하지 않는다',()=>{
  assert.deepEqual(circuitView(null,'connecting').rows,[]);
  assert.equal(circuitView({},'online').state,'unsupported');
  for(const link of ['session','offline','connecting'])assert.deepEqual(circuitView(base(),link).rows,[]);
  for(const state of ['running','idle','error','other']){
    const snap=base();
    snap.circuit.state=state;
    assert.deepEqual(circuitView(snap,'online').rows,[]);
  }
  for(const analysis of [{running:true},{error:'읽기 실패'},{at:time(1)},{at:null},null])
    assert.deepEqual(circuitView({...base(),analysis},'online').rows,[]);
  assert.equal(circuitView({...base(),now:null},'online').state,'error');
});

test('회차 불일치와 누락·중복·알 수 없는 검토는 통과로 표시하지 않는다',()=>{
  const snap=base();
  assert.match(circuitView(snap,'online').detail,/데모 · 장중 분석 · 2026-12-29 10:00:00 KST · 4종목/);
  for(const patch of [{action:'constructor'},{modelAction:'pending'},{symbol:''},{symbol:'  '},{at:time(-1)},{reference:true},
    {name:{}},{reason:{}},{modelReason:[]},
    {action:'sell'},{action:'hold'},{checks:[]},{checks:[null,null,null]},
    {checks:[...snap.circuit.rows[0].checks.slice(0,2),{key:'cost',state:'hold'}]},
    {checks:[...snap.circuit.rows[0].checks.slice(0,2),{key:'cost',state:'ok'}]}]){
    const s=base();
    Object.assign(s.circuit.rows[0],patch);
    assert.equal(circuitView(s,'online').state,'error');
  }
  snap.circuit.rows.push(snap.circuit.rows[0]);
  assert.equal(circuitView(snap,'online').state,'error');
  const nextDay={...base(),now:time(86400)};
  assert.match(circuitView(nextDay,'online').detail,/이전 날짜/);
  assert.match(circuitView({...nextDay,analysis:{reference:true}},'online').state,/error/);
});

test('서버와 같은 달력 날짜만 받고 자동 이월된 시각이나 시간대가 없는 회차는 표시하지 않는다',()=>{
  for(const y of [1900,2000,2024,2025,2026,2028,2100]){
    for(const month of ['00','01','02','04','06','09','12','13'])for(const day of ['00','28','29','30','31','32']){
      const value=[y,month,day].join('-');
      assert.equal(isCalendarDay(value),serverDay(value),value);
      assert.equal(isSnapshotTime(value+'T00:00:00.000Z'),serverDay(value),value);
    }
  }
  assert.ok(isSnapshotTime('2024-02-29T09:00:00+09:00'));
  for(const at of ['2026-02-29T01:00:00Z','2026-12-29T24:00:00Z','2026-12-29T01:00:00','2026-12-29T01:60:00Z',null]){
    assert.equal(isSnapshotTime(at),false);
    assert.equal(circuitView({...base(),now:at},'online').state,'error');
  }
  const s=base();
  s.market.approvalUntil='2027-02-30T00:00:00Z';
  assert.deepEqual(currentProposals(s,'online',Date.parse(s.now)),[]);
  assert.equal(proposalView(s,s.circuit.rows[0],Date.parse(s.now)).text,'제안 상태 확인 필요');
});

test('데모 패스키 안내만 바꾸고 차단 판정용 서버 원문과 실전 경고를 그대로 둔다',t=>{
  mount(t);
  const snap=base(),risk={key:'risk',state:'blocked',detail:missingKey,at:time(0)};
  const log={at:time(0),stage:'approval',level:'ok',message:'실전 주문 패스키를 등록했습니다.'};
  Object.assign(snap.proposals[0],{status:'blocked',blocks:[missingKey],registrationRequired:true});
  snap.account={enrolled:false};
  const before=structuredClone(snap);
  const demo=(mode)=>proposalView({...snap,mode},snap.circuit.rows[0],Date.parse(snap.now)).text;
  assert.match(demo('demo'),/제안 차단 · 데모 주문 패스키가 등록되지 않았습니다/);
  assert.ok(demo('live').includes(missingKey));
  assert.match(stepView(risk,snap,'online',0).detail,/데모 주문 패스키/);
  assert.equal(stepView(risk,snap,'online',0).short,'데모 패스키 미등록');
  assert.equal(stepView(risk,{...snap,mode:'live'},'online',0).detail,missingKey);
  assert.match(eventLine(log,'2026-12-29','demo').textContent,/데모 주문 패스키를 등록/);
  assert.ok(eventLine(log,'2026-12-29','live').textContent.includes(log.message));
  assert.equal(modeText('demo','실전 주문서 준비 켬'),'데모 주문서 준비 켬');
  assert.equal(modeText('demo','다른 실전 주문 앱 잠금'),'다른 실전 주문 앱 잠금');
  assert.deepEqual(snap,before);
  assert.equal(risk.detail,missingKey);
  assert.equal(currentProposals(snap,'online',Date.parse(snap.now)).length,1);
  snap.account.enrolled=true;
  assert.match(stepView(risk,snap,'online',0).detail,/패스키 등록됨/);
});

test('단절·세션 만료·시세 지연은 이전 가격과 평가액에 마지막 수신값임을 표시한다',()=>{
  const snap=base();
  assert.equal(staleLabel(null,'connecting'),'');
  assert.equal(staleLabel(snap,'online'),'');
  snap.connection={quotes:'stale'};
  assert.equal(staleLabel(snap,'online'),'시세 지연 · 마지막 수신값');
  assert.match(circuitView(snap,'online').detail,/시세 지연 · 분석 시점 기준/);
  assert.equal(staleLabel(snap,'offline'),'연결 끊김 · 마지막 수신값');
  assert.equal(staleLabel(snap,'session'),'세션 만료 · 마지막 수신값');
  snap.connection.quotes='stream';
  assert.equal(staleLabel(snap,'offline'),'연결 끊김 · 마지막 수신값');
  assert.equal(staleLabel(snap,'online'),'');
  assert.match(html,/id="prop-title" tabindex="-1" aria-describedby="prop-help"/);
  assert.match(html,/id="circuit-title" tabindex="-1" aria-describedby="circuit-state"/);
  assert.match(html,/id="study-result" role="status" tabindex="-1"/);
});

test('손실 한도 확인값이 없으면 정상으로 표시하지 않고 일중 손실을 회복해도 매수 중단을 유지한다',()=>{
  const day='2026-12-29';
  const realized=Object.fromEntries(PERIODS.map(k=>[k,{realizedKrw:0,feeTaxKrw:0}]));
  const check=(previous,loss)=>updateLoss(previous,{day,realized,balance:{
    totalAssetKrw:10000000-loss,prevTotalAssetKrw:10000000,evalPnlKrw:-loss,
  }});
  const start=check(undefined,0);
  assert.equal(lossState(start.view.daily),'ok');
  const hit=check(start.state,start.view.daily.limitKrw);
  assert.equal(lossState(hit.view.daily),'over');
  assert.equal(lossState(hit.view.weekly),'ok');
  const later=check(hit.state,0);
  assert.equal(later.view.daily.lossKrw,0);
  assert.equal(lossState(later.view.daily),'over');
  const saved=storedLoss(later.state,day);
  assert.equal(lossState(saved.daily),'over');
  assert.equal(lossState(saved.weekly),'unknown');
  for(const bad of [null,{}, {lossKrw:0,limitKrw:100000}, ...[
    {lossKrw:-1},{lossKrw:'1000'},{lossKrw:Infinity},{lossKrw:null},{limitKrw:null},
    {limitKrw:0},{lossKrw:start.view.daily.limitKrw},
  ].map(values=>({...start.view.daily,...values}))])assert.equal(lossState(bad),'unknown');
});

test('화면 연결과 시세 정상화, 분석 중·전일·만료 후의 과정 표시는 현재 상태와 이전 결과를 구분한다',()=>{
  const snap=base();
  snap.market.day='2026-12-29';
  const quote={key:'quotes',state:'ok',detail:'시세 조회',at:time(0)};
  const risk={key:'risk',state:'ok',detail:'통과 1건 / 제안 1건',at:time(0)};
  const approval={key:'approval',state:'waiting',detail:'패스키 승인 대기 1건',at:time(0)};
  for(const link of ['offline','session']){
    assert.equal(stepView(quote,snap,link,1).label,'미확인');
    assert.doesNotMatch(stepView(approval,snap,link,1).detail,/패스키 승인 대기/);
  }
  snap.connection={quotes:'stale',lastTickAt:time(2)};
  assert.equal(stepView(quote,snap,'online',0).label,'지연');
  assert.match(stepView(approval,snap,'online',0).detail,/시세 지연/);
  snap.connection.quotes='stream';
  assert.equal(stepView(quote,snap,'online',1).label,'완료');
  const blocked={...quote,state:'blocked',detail:'조회 실패'};
  assert.equal(stepView(blocked,snap,'online',1).label,'수신');
  snap.connection.error='조회 오류';
  assert.equal(stepView(blocked,snap,'online',1).label,'차단');
  assert.equal(stepView(risk,snap,'online',1).label,'완료');
  assert.equal(stepView(risk,snap,'online',0).label,'이전 기록');
  assert.match(stepView(approval,snap,'online',0).detail,/대기 제안 없음/);
  assert.equal(stepView(approval,snap,'online',1).detail,approval.detail);
  snap.analysis.running=true;
  assert.match(stepView(risk,snap,'online',0).detail,/새 분석/);
  snap.analysis.running=false;
  snap.market.day='2026-12-30';
  assert.equal(stepView(quote,snap,'online',0).label,'이전 기록');
});

test('후보 표시에는 일자·종목·방향·회차가 맞고 연결과 유효시간이 확인된 제안만 집계한다',()=>{
  const snap=base(),current=(s=snap,now=10,link='online')=>currentProposals(s,link,Date.parse(time(now)));
  assert.deepEqual(current(),snap.proposals);
  for(const link of ['session','offline','connecting'])assert.deepEqual(current(snap,10,link),[]);
  for(const patch of [
    {analysis:{...snap.analysis,running:true}},{analysis:{...snap.analysis,at:time(2)}},
    {analysis:{...snap.analysis,error:'오류'}},{analysis:{...snap.analysis,reference:true}},
    {lock:'잠금'},{stop:{active:true}},{connection:{quotes:'stale'}},{account:{enrolled:false}},
    {circuit:{...snap.circuit,paper:true}},{market:{...snap.market,phase:'closed'}},
  ])assert.deepEqual(current({...snap,...patch}),[]);
  for(const patch of [
    {symbol:'000002'},{side:'sell'},{status:'used'},{createdAt:time(-1)},{createdAt:time(11)},
    {expiresAt:time(10)},{expiresAt:null},{blocks:['제한']},
  ])assert.deepEqual(current({...snap,proposals:[{...snap.proposals[0],...patch}]}),[]);
  assert.deepEqual(current(snap,120),[]);
  assert.equal(current({...snap,connection:{quotes:'stream'}}).length,1);
  const paper=base();
  paper.watch=[{symbol:'000001',judgement:{action:'sell',at:time(-1)}}];
  paper.circuit.paper=true;
  assert.equal(judgementView(paper,'online').list[0].judgement.action,'buy');
  assert.equal(judgementView(paper,'offline').list[0].judgement,null);
  assert.equal(judgementView({...paper,now:time(86400)},'online').previous,true);
  assert.equal(judgementView({...paper,analysis:{at:null}},'online').list[0].judgement,null);
});

test('제안은 같은 종목·방향·회차만 연동하고 만료와 장 마감·잠금·정지를 구분한다',()=>{
  const s=base(),decision=s.circuit.rows[0],p=s.proposals[0];
  const label=(patch={},elapsed=10)=>proposalView({...s,proposals:[{...p,...patch}]},decision,Date.parse(time(elapsed))).text;
  assert.match(label(),/제안 있음/);
  for(const patch of [{createdAt:time(-1)},{createdAt:time(11)},{symbol:'000010'},{side:'sell'}])
    assert.match(label(patch),/제안 없음/);
  assert.match(label({expiresAt:time(10)}),/만료/);
  assert.match(label({},120),/만료/);
  assert.match(label({status:'blocked',blocks:['한도 초과']}),/차단 · 한도 초과/);
  assert.match(label({status:'blocked',blocks:['한도 초과','시세 지연']}),/한도 초과 외 1건/);
  assert.match(label({status:'used'},500),/기록에서 체결 확인/);
  assert.match(label({status:'unknown'}),/확인 필요/);
  s.lock='확인 대기';
  assert.match(label(),/잠금/);
  s.stop={active:true};
  assert.match(label(),/긴급 정지/);
  decision.reference=true;
  assert.match(label(),/참고용 · 주문 불가/);
  s.circuit.paper=true;
  assert.match(label(),/모의 분석 · 실제 주문 없음/);
});

test('새 모의 체결 비용은 서버가 유효한 가정을 모두 보낼 때만 표시한다',()=>{
  const costs={buyBps:20,sellBps:40,slippageBps:10};
  assert.match(paperCostNote(costs),/매수 0\.2%·매도 0\.4%.*체결가 차이 0\.1%.*과거 체결 기록/);
  assert.match(paperCostNote({...costs,buyBps:21}),/매수 0\.21%/);
  for(const value of [null,{},undefined,{...costs,sellBps:NaN},{...costs,buyBps:-1},{...costs,slippageBps:25}])
    assert.equal(paperCostNote(value),'');
});

test('모의 전량 매도 가정은 평가액과 분리하고 원금 대비 순손익·추가 비용·작은 손실을 구분한다',()=>{
  assert.match(html,/id="paper-liquidation" hidden/);
  assert.match(html,/시세가 지연될 수 있으며 즉시 전량 매도할 수 있다는 뜻은 아닙니다/);
  const book=newPaper();
  book.cash-=30060;
  book.positions['000001']={name:'가상 종목',shares:1,price:30000,avgPrice:30000};
  const view=paperView(book),before=structuredClone(view);
  assert.equal(view.equityKrw,9999940);
  assert.deepEqual(paperLiquidation(view),{equity:'9,999,820원',pnl:'−180원',rate:'−0.0018%',cost:'120원'});
  assert.deepEqual(view,before);
  assert.match(paperLiquidation(paperView(book,{'000001':31000})).pnl,/^\+/);
  const flat=paperView(newPaper());
  assert.deepEqual(paperLiquidation(flat),{equity:'10,000,000원',pnl:'0원',rate:'0.00%',cost:'0원'});
  assert.equal(paperLiquidation({equityKrw:9999999,liquidation:{
    equityKrw:9999999,pnlKrw:-1,returnRate:-.0000001,exitCostKrw:0,
  }}).rate,'−0.00001%');
  for(const liquidation of [null,undefined,...[
    {equityKrw:view.equityKrw},{exitCostKrw:-1},{returnRate:NaN},{pnlKrw:500},{exitCostKrw:'120'},
  ].map(invalid=>({...view.liquidation,...invalid}))]){
    assert.equal(paperLiquidation({...view,liquidation}),null);
  }
});

test('모의 원장 읽기 실패 시 초기 원금과 전량 매도 추정치를 감추고 저장 실패 시 직전 원장은 유지한다',()=>{
  assert.match(html,/id="paper-error" role="alert" aria-atomic="true" tabindex="-1" hidden/);
  const fallback=paperView(newPaper());
  const readError={...fallback,error:'모의 원장 읽기 실패',unavailable:true};
  const before=structuredClone(readError);
  const unread=paperStatus(readError);
  assert.equal(unread.paper,null);
  assert.equal(unread.unavailable,true);
  assert.match(unread.warning,/모의 원장 읽기 실패.*잔액.*표시하지 않습니다/);
  assert.equal(paperLiquidation(readError),null);
  assert.deepEqual(readError,before);
  for(const error of [undefined,null,'   ',{}]){
    const invalid=paperStatus({...readError,error});
    assert.equal(invalid.paper,null);
    assert.match(invalid.warning,/원장을 읽지 못했습니다/);
  }
  const stored={...fallback,error:'모의 원장 저장 실패',unavailable:false};
  assert.deepEqual(paperStatus(stored),{paper:stored,unavailable:false,warning:stored.error});
  assert.equal(paperLiquidation(stored).equity,'10,000,000원');
  for(const paper of [undefined,null,fallback,{...fallback,error:null,unavailable:false}])
    assert.deepEqual(paperStatus(paper),{paper,unavailable:false,warning:''});
});

test('비용 회수 추정치는 매수에만 표시하며 단위 변환 외에 가격을 다시 계산하지 않는다',()=>{
  const value=breakEvenSell(30000,10);
  assert.equal(breakEvenNote('buy',value),'비용 회수 추정 매도가 30,200원(+0.67%) · 매수 지정가와 같은 가격에 매도 시 왕복 추정 비용 1,800원');
  for(const side of ['sell','hold',undefined])assert.equal(breakEvenNote(side,value),'');
  for(const data of [null,undefined,{}, {...value,price:'30200'}, {...value,moveBps:-1}, {...value,flatLossKrw:NaN}])
    assert.equal(breakEvenNote('buy',data),'');
});

test('제안한 매수분만 대상으로 하락 예시 3건을 표시하고 매도·구버전·상충 입력은 제외한다',()=>{
  const terms={side:'buy',limitPrice:100000,shares:9};
  const review=reviewProposal({},[],'2026-12-29','buy',terms);
  const proposal={...terms,review},before=structuredClone(proposal);
  assert.equal(downsideNote(proposal),'1% 하락 시 14,364원 · 3% 하락 시 32,292원 · 5% 하락 시 50,220원');
  assert.deepEqual(proposal,before);
  for(const price of [2,19,1999,2000,5000,50000,100000,1200000]){
    const rows=downsideScenarios(price,1);
    assert.match(downsideNote({...terms,limitPrice:price,shares:1,review:{downside:rows}}),/5% 하락 시/);
  }
  const rows=review.downside;
  for(const bad of [null,undefined,terms,{...proposal,side:'sell'},{...proposal,shares:0},{...proposal,shares:10**14},
    {...proposal,limitPrice:null},...[undefined,null,[],rows.slice(0,2),[...rows].reverse(),[null,...rows.slice(1)],
      ...[{price:0},{price:99999},{lossKrw:5964},{lossKrw:'14364'},{lossKrw:NaN},{lossKrw:40000},{dropBps:50}]
        .map(value=>[{...rows[0],...value},...rows.slice(1)]),
    ].map(downside=>({...terms,review:{downside}})),
  ])assert.equal(downsideNote(bad),'');
});

function approvalExample(...sides){
  const at=time(0),expiresAt=time(300),account='****0000-01',day='2026-12-29';
  const items=sides.map((side,i)=>({
    id:'example-'+i,symbol:'00000'+(i+1),name:'가상 종목 '+i,side,shares:9,limitPrice:100000,
    amountKrw:900000,feeKrw:900,createdAt:at,expiresAt,route:'SOR',account,day,
  }));
  return {mode:'demo',now:time(1),analysis:{at},market:{day,phase:'open'},account:{mask:account,enrolled:true},
    batch:{mode:'demo',at,expiresAt,account,day,items},
    proposals:items.map(({account,day,route,...p})=>({...p,status:'ready',blocks:[],registrationRequired:false,
      review:p.side==='buy'?{downside:downsideScenarios(p.limitPrice,p.shares)}:null})),
    limits:{daily:{limitKrw:100000,lossKrw:71000,stopped:false}}};
}

test('회차 합계는 전량 체결하는 매수분만 모으고 매도·기보유·차단·다른 손익은 제외한다',t=>{
  mount(t);
  const s=approvalExample('sell','buy','buy');
  s.portfolio={holdings:[{symbol:'000002',shares:99999}]};
  s.proposals.push({...s.proposals[1],id:'other',symbol:'000004',status:'blocked',blocks:['중단']});
  const before=structuredClone(s),panel=batchDownsidePanel(structuredClone(s.batch),s);
  assert.equal(panel.className,'batch-downside');
  assert.match(panel.textContent,/이번 매수 2건 전량 체결 시 합산 손실 예시/);
  assert.deepEqual(panel.children[1].children.map(node=>node.textContent),
    ['1% 동반 하락28,728원','3% 동반 하락64,584원','5% 동반 하락100,440원']);
  assert.match(panel.textContent,/일일 신규 매수 중단 기준 100,000원 · 5% 하락 예시는 440원 초과/);
  assert.match(panel.textContent,/왕복 비용.*호가 내림.*매도·기보유·다른 손익 제외.*자동 청산은 없습니다.*손실 상한이 아니며 실제 손실은 더 클 수 있습니다/);
  assert.equal(panel.children[2].dataset.warn,'true');
  assert.deepEqual(s,before);
  for(const sample of [approvalExample(),approvalExample('sell'),approvalExample('sell','sell')]){
    assert.equal(batchDownsidePanel(sample.batch,sample),null);
  }
});

test('합산 기준은 현재 일일 한도만 사용하고 기준 도달과 초과를 구분한다',t=>{
  mount(t);
  const s=approvalExample('buy');
  s.mode=s.batch.mode='live';
  const draw=()=>batchDownsidePanel(s.batch,s);
  assert.match(draw().textContent,/이번 매수 1건.*5% 하락50,220원.*일일 신규 매수 중단 기준 100,000원/);
  assert.doesNotMatch(draw().textContent,/초과|도달|여유|안전|71,000원/);
  s.limits.daily.limitKrw=50220;
  assert.match(draw().textContent,/50,220원 · 5% 하락 예시는 기준에 도달/);
  assert.doesNotMatch(draw().textContent,/초과/);
  s.limits.daily.limitKrw=32292;
  assert.match(draw().textContent,/3% 하락 예시는 기준에 도달 · 5% 하락 예시는 17,928원 초과/);
  s.limits.daily.limitKrw=20000;
  assert.match(draw().textContent,/3%·5% 하락 예시는 모두 기준 초과/);
  s.limits.daily.limitKrw=10000;
  assert.match(draw().textContent,/1%·3%·5% 하락 예시는 모두 기준 초과/);
  for(const limitKrw of [undefined,null,'100000',-1,0,Infinity,5.6,2**53]){
    s.limits.daily={limitKrw};
    assert.doesNotMatch(draw().textContent,/신규 매수 중단 기준/);
  }
  s.limits={loss:{daily:{limitKrw:12000}},weekly:{limitKrw:1000}};
  assert.doesNotMatch(draw().textContent,/신규 매수 중단 기준/);
  assert.match(draw().textContent,/5% 하락50,220원/);
});

test('한 건이라도 조건이 다르거나 검토가 불완전한 회차에 부분 손실액을 표시하지 않는다',t=>{
  mount(t);
  for(const change of [
    s=>s.proposals.pop(),s=>s.proposals.push(null),s=>s.proposals[1].status='blocked',
    s=>s.proposals[1].blocks=['중단'],s=>s.proposals[1].registrationRequired=true,
    s=>s.proposals.push({...s.proposals[1],status:'blocked'}),
    s=>s.batch.items[1].id=s.batch.items[0].id,s=>s.batch.items[1].symbol=s.proposals[1].symbol=s.batch.items[0].symbol,
    s=>s.proposals[1].review=null,s=>s.proposals[1].review.downside.pop(),
    s=>s.proposals[1].review.downside[1].price=100000,s=>s.proposals[1].review.downside[0].lossKrw=null,
    s=>s.proposals[1].review.downside[2].lossKrw=Number.MAX_SAFE_INTEGER,
    s=>s.batch.items[1].route='다름',s=>s.batch.items[1].amountKrw=s.proposals[1].amountKrw=1,
    s=>s.batch.items[1].feeKrw=s.proposals[1].feeKrw=-1,
    s=>s.now=time(301),s=>s.now=time(86400),s=>s.analysis=null,s=>s.analysis.running=true,
    s=>s.market.day='2026-12-30',s=>s.account.mask='다른 계좌',s=>s.batch.at=time(-100),s=>s.batch.items[1]=null,
    ...['id','symbol','shares','side','limitPrice','amountKrw','feeKrw','createdAt','expiresAt'].map(k=>s=>s.proposals[1][k]='다름'),
  ]){
    const s=approvalExample('buy','buy');
    change(s);
    assert.equal(batchDownsidePanel(s.batch,s),null,String(change));
  }
  const s=approvalExample('buy','buy'),old=structuredClone(s.batch);
  s.batch.items[1].shares=5;
  assert.equal(batchDownsidePanel(old,s),null);
  assert.equal(batchDownsidePanel(null,s),null);
  assert.equal(batchDownsidePanel(old,null),null);
});

test('주문 탭의 모의 전용 회차 집계는 이전 실전 판단을 끌어오지 않는다',()=>{
  const snap=base();
  snap.mode='live';
  snap.circuit.paper=true;
  snap.watch=snap.circuit.rows.map(r=>({symbol:r.symbol,judgement:{at:time(-1),action:'sell'}}));
  const judged=orderJudgements(snap,'online');
  assert.equal(judged.paper,true);
  assert.deepEqual(judged.counts,{all:4,buy:1,sell:1,hold:1,deferred:1});
  assert.equal(judged.list[1].judgement.deferred,'buy');
  assert.deepEqual(judged.list.map(q=>q.judgement.action),['buy','hold','sell','hold']);
  assert.equal(snap.watch[0].judgement.action,'sell');
  assert.equal(orderJudgements(snap,'offline').rows.length,0);
  snap.circuit=null;
  assert.equal(orderJudgements(snap,'online').rows.length,0);
  snap.watch[3].judgement.at=time(0);
  assert.equal(orderJudgements(snap,'online').rows.length,1);
});

// 노드의 텍스트·선택·갱신만 재현한다. 앱 서버, 시세 조회, 인증 또는 주문 호출이 없다.
function mount(t){
  class Element{
    constructor(){this.dataset={};this.children=[];this.events={};}
    set textContent(text){this.children=[text];}
    get textContent(){return this.children.map(node=>node.textContent??node).join('');}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    contains(target){return this===target||this.children.some(node=>node?.contains?.(target));}
    focus(){this.focused=true;document.activeElement=this;}
    scrollIntoView(){this.scrolled=true;}
    setAttribute(name,value){this[name]=value;}
    addEventListener(name,handler){this.events[name]=handler;}
    querySelectorAll(selector){return selector==='.prop details[open]'?[]:this.children;}
    querySelector(selector){
      for(const node of this.children){
        if(!(node instanceof Element))continue;
        if(selector==='[aria-pressed=true]'&&node['aria-pressed']==='true')return node;
        if(node.dataset.focusKey&&selector==='[data-focus-key="'+node.dataset.focusKey+'"]')return node;
        const found=node.querySelector(selector);
        if(found)return found;
      }
      return null;
    }
  }
  const nodes=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,new Element()]));
  const get=id=>nodes.get(id),buttons={};
  for(const [,key] of html.matchAll(/data-filter="([^"]+)"/g)){
    const b=new Element();b.dataset.filter=key;
    buttons[key]=b;get('circuit-filters').append(b);
  }
  const previous=globalThis.document;
  globalThis.document={getElementById:get,createElement:()=>new Element(),body:new Element()};
  t.after(()=>{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;});
  const state={tab:'circuit',snap:base(),link:'online'};
  const app=initCircuit({state,serverNow:()=>Date.parse(state.clock??state.snap.now),goTab:tab=>{state.tab=tab;}});
  const render=()=>app.render(state.snap);
  render();
  return {state,get,buttons,render,tick:app.tick};
}

test('표시 오류는 새 시각의 전체 렌더 성공까지 승인을 보류하고 긴급 정지·중지를 유지한다',async t=>{
  const {state,get}=mount(t),source=await web('display.js');
  assert.doesNotMatch(source,/console\.|\.run\(|action\(|fetch\(|usePasskey/);
  assert.match(html,/id="display-error"[^>]*role="alert"[^>]*>.*화면 표시 오류.*이미 승인한 자동주문/);
  const ask=get('ask'),sign=document.createElement('button');
  document.getElementById=id=>id==='batch-sign'?sign:get(id);
  ask.close=reason=>{ask.open=false;ask.returnValue=reason;};
  let fail=false,failWhenReady=false;
  const display=initDisplay(state,[
    {render(){if(fail||failWhenReady&&!state.displayFault)throw Error('합성 예외 원문');}},
    {render(){
      get('batch-review').disabled=get('daily-start').disabled=sign.disabled=false;
      get('candidate-alert').hidden=get('nav-count').hidden=false;
    }},
  ]);
  function check(blocked){
    assert.equal(get('display-error').hidden,!blocked);
    assert.equal(get('sheet-display-error').hidden,!blocked);
    assert.equal(get('candidate-alert').hidden,blocked);
    assert.equal(get('nav-count').hidden,blocked);
    assert.equal(get('batch-review').disabled,blocked);
    assert.equal(get('daily-start').disabled,blocked);
    assert.equal(sign.disabled,blocked);
    assert.equal(get('stop').disabled,false);
    assert.equal(get('daily-stop').disabled,false);
    assert.doesNotMatch(get('display-error').textContent+get('prop-help').textContent,/합성 예외 원문/);
  }
  get('stop').disabled=get('daily-stop').disabled=false;
  display.render();check(false);
  get('batch-review').focus();ask.open=true;fail=true;
  display.render();check(true);
  assert.equal(ask.returnValue,'cancel');
  assert.equal(document.activeElement,get('display-error'));
  fail=false;
  for(const at of [10,9,10]){
    state.snap={...base(),now:time(at)};
    display.render();display.tick();check(true);
  }
  state.snap={...base(),now:'2027-02-30T01:00:00Z'};
  display.render();check(true);
  state.link='offline';state.snap={...base(),now:time(11)};
  display.render();check(true);
  state.link='online';failWhenReady=true;
  display.render();check(true);
  failWhenReady=false;
  display.render();check(true);
  state.snap={...base(),now:time(12)};
  display.render();check(false);
  assert.equal(document.activeElement,get('site-main'));
  sign.focus();
  assert.equal(display.protect(()=>{throw Error('합성 예외 원문');}),false);
  check(true);
  assert.equal(document.activeElement,get('sheet-display-error'));
});

test('초 단위 표시 오류가 계속되면 새 상태가 와도 보류하고 잘못 만든 DOM은 같은 입력도 다시 그린다',t=>{
  const {state,get}=mount(t);
  let badTick=true,partial=false,draws=0;
  const display=initDisplay(state,[{
    render(){
      paint(get('paper-facts'),{key:'same'},node=>{
        draws++;node.textContent='부분 표시';
        if(partial)throw Error('합성 오류');
        node.textContent='완료';
      });
    },
    tick(){if(badTick)throw Error('합성 오류');},
  }]);
  const next=seconds=>{state.snap={...base(),now:time(seconds)};display.render();};
  partial=true;
  display.render();
  assert.equal(state.displayFault,true);
  next(11);
  assert.equal(draws,2);
  assert.equal(state.displayFault,true);
  partial=false;next(12);
  assert.equal(draws,3);
  assert.equal(get('paper-facts').textContent,'완료');
  assert.equal(state.displayFault,false);
  display.tick();
  assert.equal(state.displayFault,true);
  next(13);
  assert.equal(state.displayFault,true);
  badTick=false;display.tick();display.render();
  assert.equal(state.displayFault,true);
  next(14);
  assert.equal(state.displayFault,false);
});

// 실제 브라우저나 서버를 열지 않는다. 캔버스는 화면 밖에 있는 것처럼 크기가 없는 상태로 둔다.
function mountViews(t){
  const {state,get}=mount(t);
  const pending=[];
  for(const [key,value] of Object.entries({window:{addEventListener(){}},ResizeObserver:class {observe(){}}})){
    const before=globalThis[key];
    globalThis[key]=value;
    t.after(()=>{if(before===undefined)delete globalThis[key];else globalThis[key]=before;});
  }
  document.querySelectorAll=()=>[];
  get('paper-chart').getContext=get('stock-chart').getContext=()=>null;
  get('paper-body').append(get('paper-chart'));
  get('candidate-alert').append(get('candidate-view'));
  state.prefs={bars:40,frame:'daily'};
  const snap=state.snap;
  snap.market.day='2026-12-29';
  snap.account={enrolled:true};
  snap.connection={quotes:'stream'};
  snap.watch=[{symbol:'000001',name:'가상 종목',price:30000,change:100,bars:[]}];
  Object.assign(snap.proposals[0],{id:'가상',name:'가상 종목',price:30000,limitPrice:30000,shares:1});
  snap.batch={items:snap.proposals,expiresAt:snap.market.approvalUntil};
  const ctx={
    state,online:()=>state.link==='online',today:()=>snap.market.day,serverNow:()=>Date.parse(state.clock??snap.now),
    approval:{current:()=>null,onChange(){},check(){}},
    run(name,payload){
      assert.equal(name,'intraday');
      return new Promise(resolve=>pending.push({symbol:payload.symbol,resolve}));
    },
  };
  const stocks=initStocks(ctx),orders=initOrders(ctx);
  return {state,snap,get,pending,orders:()=>orders.render(snap),tick:orders.tick,chart:()=>stocks.render(snap),select:stocks.select};
}

test('기한 만료·단절·재연결 후 회차 검토 초점과 경고 위치를 유지하며 자동 실행하지 않는다',t=>{
  const {state,snap,get,pending,orders,tick}=mountViews(t);
  state.tab='orders';orders();
  const button=get('batch-review'),title=get('prop-title');
  assert.equal(button.disabled,false);
  button.focus();tick();
  assert.equal(document.activeElement,button);
  state.clock=snap.batch.expiresAt;tick();
  assert.equal(button.disabled,true);
  assert.equal(get('candidate-alert').hidden,true);
  assert.match(get('prop-help').textContent,/유효시간이 지났습니다/);
  assert.equal(document.activeElement,title);
  state.clock=snap.now;orders();
  assert.equal(button.disabled,false);
  assert.equal(document.activeElement,title);
  button.focus();
  state.link='offline';orders();
  assert.equal(document.activeElement,title);
  assert.match(get('prop-help').textContent,/마지막 수신값/);
  state.link='online';orders();
  assert.equal(document.activeElement,title);
  state.tab='dashboard';
  get('candidate-view').focus();
  state.link='session';orders();
  assert.equal(document.activeElement,get('site-main'));
  assert.equal(pending.length,0);
});

test('이미 준비된 회차도 시세 지연 중에는 확인·서명·당일 신규 승인을 보류하고 복귀 시 요청하지 않는다',t=>{
  const {state,snap,get,pending,orders}=mountViews(t);
  state.tab='orders';
  const sample=approvalExample('buy','buy');
  sample.daily={canStart:true};
  for(const quotes of ['stream','stale','stale','poll','stream']){
    snap.connection=sample.connection={quotes};
    orders();
    const stale=quotes==='stale';
    assert.equal(matchesBatch(sample.batch,sample,Date.parse(sample.now)),!stale);
    assert.equal(canStartDaily(sample),!stale);
    assert.equal(get('batch-review').disabled,stale);
    if(stale)assert.match(get('prop-help').textContent,/시세 지연.*보류/);
    assert.equal(pending.length,0);
  }
  sample.daily.canStart=false;
  assert.equal(canStartDaily(sample),false);
});

test('하락 금액은 접힌 검토에만 붙고 주문 목록이나 승인 가능 여부를 바꾸지 않는다',t=>{
  const {state,snap,get,pending,orders}=mountViews(t);
  state.tab='orders';
  const item=snap.proposals[0];
  Object.assign(item,{limitPrice:100000,shares:9,review:{downside:downsideScenarios(100000,9)}});
  const batch=structuredClone(snap.batch);
  orders();
  assert.match(get('props').textContent,/하락 손실 예시.*14,364원.*32,292원.*50,220원.*매수분 9주만.*호가 단위.*양쪽 추정 비용.*손실 상한.*자동 매도하지/);
  assert.equal(get('batch-review').disabled,false);
  assert.deepEqual(snap.batch,batch);
  item.review.downside=null;orders();
  assert.doesNotMatch(get('props').textContent,/하락 손실 예시|14,364원/);
  assert.equal(get('batch-review').disabled,false);
  assert.equal(pending.length,0);
});

test('원장 읽기 실패는 이전 그래프와 잔액을 감추고, 저장 실패는 마지막 수치와 함께 알린다',t=>{
  const {state,snap,get,orders,pending}=mountViews(t);
  state.tab='orders';
  const book=newPaper();
  book.cash-=30060;
  book.positions['000001']={name:'가상 보유',price:30000,shares:1,avgPrice:30000};
  book.equity=[{at:time(0),totalKrw:10000000},{at:time(5),totalKrw:9999940}];
  snap.paper=paperView(book);orders();
  assert.equal(get('paper-net-equity').textContent,'9,999,820원');
  assert.match(get('paper-holdings').textContent,/가상 보유/);
  get('paper-chart').focus();
  snap.paper={...paperView(newPaper()),error:'모의 원장 읽기 실패',unavailable:true};
  orders();
  assert.equal(document.activeElement,get('paper-error'));
  assert.equal(get('paper-error').hidden,false);
  for(const id of ['paper-facts','paper-body','paper-liquidation','paper-cost-note','paper-tip'])assert.equal(get(id).hidden,true,id);
  assert.doesNotMatch(get('paper-facts').textContent,/9,999,940|10,000,000|0\.00%/);
  assert.equal(get('paper-net-equity').textContent,'');
  assert.doesNotMatch(get('paper-holdings').textContent,/가상 보유/);
  snap.paper={...paperView(book),error:'모의 원장 저장 실패',unavailable:false};
  orders();
  assert.equal(get('paper-body').hidden,false);
  assert.equal(get('paper-error').textContent,'모의 원장 저장 실패');
  assert.equal(get('paper-net-equity').textContent,'9,999,820원');
  state.link='offline';orders();
  assert.match(get('paper-error').textContent,/마지막 수신/);
  assert.match(get('paper-net-state').textContent,/연결 끊김/);
  state.link='online';snap.paper.error=null;orders();
  assert.equal(get('paper-error').hidden,true);
  assert.equal(get('paper-net-state').hidden,true);
  assert.equal(document.activeElement,get('paper-title'));
  assert.equal(pending.length,0);
});

test('단절 중 분봉 요청을 멈추고 연결·거래일 변경 전 응답은 버리며 같은 시각의 수정 기사도 반영한다',async t=>{
  const {state,snap,get,pending,chart}=mountViews(t);
  state.tab='chart';state.link='offline';snap.hasIntraday=true;
  const reply=async title=>{
    const {symbol,resolve}=pending.shift();
    assert.equal(symbol,'000001');
    resolve({ok:true,result:{at:snap.now,items:[{at:snap.now,title}],study:{newsCount:1,recentNews:1,newsSources:1}}});
    await Promise.resolve();
  };
  chart();
  assert.equal(pending.length,0);
  state.link='online';chart();chart();
  assert.equal(pending.length,1);
  state.link='offline';chart();
  await reply('단절 전 기사');
  assert.equal(pending.length,0);
  assert.equal(get('stock-news').textContent,'');
  state.link='online';chart();
  snap.market.day='2026-12-30';chart();
  await reply('어제 기사');
  assert.equal(get('stock-news').textContent,'');
  assert.equal(pending.length,1);
  await reply('갱신 전 기사');
  assert.match(get('stock-news').textContent,/갱신 전 기사/);
  state.clock=time(1000);state.link='session';chart();
  assert.equal(pending.length,0);
  assert.match(get('stock-meta').textContent,/세션 만료/);
  assert.match(get('stock-news').textContent,/마지막 조회 전/);
  state.link='online';chart();
  assert.equal(pending.length,1);
  await reply('같은 시각 수정 기사');
  assert.match(get('stock-news').textContent,/같은 시각 수정 기사/);
  assert.equal(pending.length,0);
});

test('시세 한 건을 갱신해도 판단·종목 버튼은 유지하고 변동액 없는 등락률 변경과 새 이름을 반영한다',t=>{
  const {state,snap,get,orders,chart,select,pending}=mountViews(t);
  const q=snap.watch[0];
  q.change=null;q.changeRate=1.25;
  snap.watch.push({symbol:'000002',name:'두 번째',price:40000,bars:[]});
  state.tab='chart';orders();chart();
  const verdict=get('verdicts').children[0],symbol=get('symbol-list').children[0].children[0];
  assert.match(verdict.textContent,/\+1\.25%/);
  assert.match(symbol.textContent,/\+1\.25%/);
  symbol.focus();
  q.changeRate=-3.75;orders();chart();
  assert.equal(verdict,get('verdicts').children[0]);
  assert.equal(symbol,get('symbol-list').children[0].children[0]);
  assert.match(verdict.textContent,/−3\.75%/);
  assert.match(symbol.textContent,/−3\.75%/);
  q.price=31500;q.change=1500;
  orders();chart();
  assert.match(symbol.textContent,/31,500원\+5\.00%/);
  assert.equal(document.activeElement,symbol);
  select('000002');
  assert.equal(symbol['aria-pressed'],'false');
  assert.equal(get('symbol-list').children[1].children[0]['aria-pressed'],'true');
  get('stock-name').focus();
  q.name='변경한 종목명';orders();chart();
  for(const id of ['verdicts','symbol-list'])assert.match(get(id).textContent,/변경한 종목명/);
  assert.equal(pending.length,0);
});

test('차트 종목을 바꾼 뒤 돌아와도 이전 분봉의 늦은 응답과 전일 자료를 표시하지 않는다',async t=>{
  const {state,snap,get,pending,chart,select}=mountViews(t);
  snap.watch.push({symbol:'000002',name:'두 번째',price:40000,bars:[]});
  state.tab='chart';snap.hasIntraday=true;
  async function reply(expected,title,day=snap.market.day){
    const {symbol,resolve}=pending.shift();
    assert.equal(symbol,expected);
    resolve({ok:true,result:{day,at:snap.now,items:[{at:snap.now,title}],study:{newsCount:1,recentNews:1,newsSources:1}}});
    await Promise.resolve();
  }
  chart();select('000002');
  await reply('000001','처음 종목 기사');
  assert.equal(get('stock-name').textContent,'두 번째');
  assert.equal(get('stock-news').textContent,'');
  select('000001');select('000002');
  await reply('000002','이전 요청 기사');
  assert.equal(get('stock-news').textContent,'');
  await reply('000002','전날 자료','2026-12-28');
  assert.equal(get('stock-news').textContent,'');
  assert.equal(pending.length,0);
  state.clock=time(30);chart();
  await reply('000002','오늘 받은 자료');
  assert.match(get('stock-news').textContent,/오늘 받은 자료/);
  assert.equal(pending.length,0);
});

test('매수 보류와 원래 관망을 별도로 집계하고 체크 순서와 bp 단위를 유지한다',t=>{
  const {get,buttons,state,render,tick}=mount(t);
  assert.equal(get('circuit-list').value,'000002');
  assert.equal(buttons.deferred.textContent,'보류 1');
  assert.equal(buttons.hold.textContent,'관망 1');
  assert.equal(get('circuit-checks').children.map(b=>b.dataset.check).join(','),'evidence,cost,risk');
  assert.match(get('circuit-final').textContent,/매수 보류/);
  assert.match(get('circuit-facts').textContent,/\+0\.45%.*−2\.35%.*변동성—.*비용0\.60%/);
  buttons.buy.events.click();
  assert.equal(get('circuit-list').value,'000001');
  assert.equal(buttons.buy['aria-pressed'],'true');
  assert.match(get('circuit-proposal').textContent,/제안 있음/);
  state.snap.now=time(120);
  tick();
  assert.match(get('circuit-proposal').textContent,/만료/);
  buttons.all.events.click();
  get('circuit-list').value='000003';
  get('circuit-list').events.change();
  assert.match(get('circuit-final').textContent,/매도/);
  const old=get('circuit-checks').children[0];
  render();
  assert.equal(get('circuit-checks').children[0],old);
  state.snap.analysis.running=true;
  render();
  assert.equal(get('circuit-tools').hidden,true);
  assert.doesNotMatch(get('circuit-final').textContent,/매도/);
  assert.equal(get('circuit-facts').hidden,true);
});

test('검토표에서 종목 선택만 바꾸면 행을 유지하며 현재 종목 하나만 선택되고 삭제된 종목의 초점은 제목으로 간다',t=>{
  const {get,state,render}=mount(t);
  const panel=get('circuit-compare'),table=get('circuit-rows'),list=get('circuit-list');
  const picked=()=>table.children.map(row=>row.children[0].children[0])
    .filter(button=>button['aria-pressed']==='true').map(button=>button.dataset.focusKey);
  panel.open=true;render();
  const first=table.children[0];
  assert.deepEqual(picked(),['circuit-000002']);
  list.value='000001';list.events.change();
  assert.equal(table.children[0],first);
  assert.deepEqual(picked(),['circuit-000001']);
  panel.open=false;
  list.value='000003';list.events.change();
  panel.open=true;panel.events.toggle();
  assert.equal(table.children[0],first);
  assert.deepEqual(picked(),['circuit-000003']);
  table.children[2].children[0].children[0].focus();
  state.snap.circuit.rows.splice(2,1);
  render();
  assert.equal(document.activeElement,get('circuit-title'));
  assert.deepEqual(picked(),['circuit-000002']);
});

test('실제 세 규칙의 중복 보류와 매도 보류를 표와 회로도에 동일하게 표시한다',t=>{
  const {state,get,render,buttons}=mount(t);
  const rows=state.snap.circuit.rows;
  const data={trend5:45,trend20:202,newsCount:3,vol5Bps:430,vol20Bps:150};
  Object.assign(rows[0],decisionCircuit({...data,trend5:60,vol5Bps:112},{action:'buy',reason:'추세 유지'}));
  Object.assign(rows[1],decisionCircuit({...data,sameDayLocked:true},{action:'buy',reason:'두 기간 상승'}));
  Object.assign(rows[2],decisionCircuit({...data,sameDayLocked:true},{action:'sell',reason:'당일 매도 검토'}));
  get('circuit-compare').open=true;
  render();
  assert.equal(get('circuit-compare-counts').textContent,'보류 사유 · 근거 0 · 비용 0 · 위험 2');
  assert.equal(get('circuit-warnings').textContent,'비용 주의 2건');
  assert.match(get('circuit-rows').children[0].textContent,/매수.*주의.*통과매수$/);
  assert.equal(buttons.deferred.textContent,'보류 2');
  assert.match(get('circuit-checks').textContent,/추정 왕복 비용 60bp.*반대 방향 거래 금지/);
  assert.match(get('circuit-rows').children[2].textContent,/매도.*대상 아님.*보류.*매도 보류/);
  get('circuit-rows').children[2].children[0].children[0].events.click();
  assert.match(get('circuit-final').textContent,/매도 보류.*반대 방향 거래 금지/);
  assert.equal(get('circuit-name').focused,true);
  assert.equal(get('circuit-name').scrolled,true);
  buttons.deferred.events.click();
  assert.equal(get('circuit-rows').children.length,2);
  assert.equal(get('circuit-list').value,'000003');
  buttons.buy.events.click();
  assert.equal(get('circuit-warnings').textContent,'비용 주의 1건');
  assert.match(get('circuit-path').textContent,/매수 초안 → 매수 · 비용 주의/);
  assert.match(get('circuit-final').textContent,/매수추세 유지/);
  assert.match(get('circuit-proposal').textContent,/제안 있음/);
  state.link='session';
  render();
  assert.equal(get('circuit-compare').hidden,true);
  assert.equal(get('circuit-rows').children.length,0);
});

test('사후 점검은 기본 접힘이며 집계 기간과 미확인·대기, 비용 반영 평균·최저를 구분한다',t=>{
  const {get,state,render,buttons}=mount(t);
  const panel=get('circuit-forward');
  assert.match(html,/<details [^>]*id="circuit-forward" hidden>/);
  assert.equal(panel.hidden,true);
  const items=[
    {day:'2026-12-04',symbol:'000001',group:'passed',costWatch:true,status:'scored',exitDay:'2026-12-14',netBps:120},
    {day:'2026-12-04',symbol:'000002',group:'deferred',status:'scored',exitDay:'2026-12-14',netBps:-240},
    {day:'2026-12-14',symbol:'000003',group:'passed',status:'scored',exitDay:'2026-12-22',netBps:0.1},
    {day:'2026-12-29',symbol:'000004',group:'deferred',status:'pending'},
    {day:'2026-12-02',symbol:'000005',group:'passed',status:'missing'},
  ];
  state.snap.forward=forwardSummary(items,'2026-12-29');
  render();
  assert.equal(panel.hidden,false);
  assert.equal(get('forward-body').hidden,false);
  assert.match(get('forward-summary').textContent,/데모 · 완료 3건 · 대기 1건 · 미확인 1건/);
  assert.match(get('forward-period').textContent,/2026-12-02 ~ 2026-12-29/);
  assert.match(get('forward-method').textContent,/다음 거래일 시가.*5거래일 뒤 시가.*0\.60%/);
  const table=get('forward-groups');
  assert.equal(table.children.length,4);
  assert.match(table.children[0].textContent,/전체3건2일2건−0\.40%−2\.40%/);
  assert.match(table.children[1].textContent,/검토 통과2건2일2건\+0\.60%0\.00%/);
  assert.match(table.children[2].textContent,/통과 중 비용 주의1건1일1건\+1\.20%\+1\.20%/);
  assert.equal(get('forward-subset').hidden,false);
  assert.match(table.children[3].textContent,/매수 보류1건1일0건−2\.40%−2\.40%/);
  assert.equal(get('forward-effect').hidden,false);
  assert.match(get('forward-effect-values').textContent,/초안대로 매수 −0\.30% · 검토 후 \+0\.30% · 차이 \+0\.60%p \(\+60bp\)/);
  assert.match(get('forward-effect-counts').textContent,/비교 2일 · 제외 2일 · 보류한 1일 중 개선 1일 · 악화 0일 · 동일 0일/);
  const aggregate=table.textContent;
  buttons.deferred.events.click();
  assert.equal(table.textContent,aggregate);
  state.link='session';
  render();
  assert.equal(panel.hidden,true);
  assert.equal(table.children.length,0);
  assert.equal(get('forward-effect').hidden,true);
  assert.equal(get('forward-effect-values').textContent,'');
  assert.equal(get('forward-effect-counts').textContent,'');
});

test('사후 표본이 없으면 수익률 0%를 만들지 않고 모순된 응답은 표에서 제외한다',t=>{
  const {get,state,render}=mount(t);
  const data=forwardSummary([],'2026-12-29');
  state.snap.forward=data;
  render();
  assert.match(get('forward-summary').textContent,/완료 0건/);
  assert.match(get('forward-period').textContent,/기록된 매수 초안이 없습니다/);
  assert.doesNotMatch(get('forward-groups').textContent,/%|NaN|undefined/);
  assert.match(get('forward-effect-values').textContent,/비교할 수 있는 날짜가 없습니다/);
  assert.equal(get('forward-effect-method').hidden,true);
  assert.doesNotMatch(get('forward-effect-values').textContent,/%|NaN|undefined/);
  for(const patch of [{groups:null},{costBps:-5},{pending:1,since:'2026-02-30',through:'2026-12-29'},
    {groups:{...data.groups,costWatch:{samples:1,days:1,positive:1,meanBps:120,worstBps:120}}},
    {groups:{...data.groups,passed:{...data.groups.passed,positive:1}}}]){
    state.snap.forward={...data,...patch};
    render();
    assert.equal(get('forward-body').hidden,true);
    assert.equal(get('forward-groups').children.length,0);
    assert.match(get('forward-summary').textContent,/확인 필요/);
  }
});

test('보류 효과는 날짜별 동일 비중으로 악화·동일을 보이고 한 건이라도 미완료이면 그 날짜를 통째로 뺀다',t=>{
  const {get,state,render}=mount(t);
  const scored=(day,symbol,group,netBps)=>({day,symbol,group,netBps,status:'scored',exitDay:'2026-12-24'});
  const rows=[
    scored('2026-12-10','000001','deferred',300),
    scored('2026-12-11','000001','deferred',0),
    scored('2026-12-11','000002','passed',200),
    scored('2026-12-11','000003','passed',100),
    scored('2026-12-14','000001','passed',900),
    {day:'2026-12-14',symbol:'000002',group:'deferred',status:'pending'},
    scored('2026-12-15','000001','passed',700),
    {...scored('2026-12-15','000002','deferred',900),exitDay:'2026-12-23'},
  ];
  state.snap.forward=forwardSummary(rows,'2026-12-29');
  render();
  assert.match(get('forward-effect-values').textContent,/초안대로 매수 \+2\.00% · 검토 후 \+0\.50% · 차이 −1\.50%p \(−150bp\)/);
  assert.match(get('forward-effect-counts').textContent,/비교 2일 · 제외 2일 · 보류한 2일 중 개선 0일 · 악화 1일 · 동일 1일/);
  assert.equal(get('forward-effect-method').hidden,false);
  state.snap.forward=forwardSummary([rows[2]],'2026-12-29');
  render();
  assert.match(get('forward-effect-values').textContent,/차이 0\.00%p \(0bp\)/);
  assert.match(get('forward-effect-counts').textContent,/비교 1일 · 제외 0일 · 보류한 날 없음/);
  assert.match(html,/보류분은 수익률 0%의 현금/);
  assert.match(html,/누적 수익률이나 실현 손익을 뜻하지 않습니다/);
});

test('보류 효과의 반올림 차이는 허용하고 구버전·집계 모순에는 건별 표만 유지한다',t=>{
  const {get,state,render}=mount(t);
  const sample={day:'2026-12-01',symbol:'000001',status:'scored',exitDay:'2026-12-09'};
  const summary=forwardSummary([{...sample,group:'passed',netBps:1.2},
    {...sample,symbol:'000002',group:'deferred',netBps:1.2}],'2026-12-29');
  state.snap.forward=summary;
  render();
  assert.match(get('forward-effect-values').textContent,/초안대로 매수 \+0\.01% · 검토 후 \+0\.01% · 차이 −0\.01%p/);
  const original=get('forward-groups').textContent;
  for(const effect of [undefined,null,...[
    {days:0},{days:2},{changedDays:2},{worseDays:-1},{improvedDays:1},{excludedDays:1},
    {gapBps:1},{gapBps:-2},{rawMeanBps:NaN},{reviewedMeanBps:null},
  ].map(patch=>({...summary.effect,...patch}))]){
    state.snap.forward={...summary,effect};
    render();
    assert.equal(get('forward-effect').hidden,true);
    assert.equal(get('forward-effect-values').textContent,'');
    assert.equal(get('forward-groups').textContent,original);
  }
});

test('수리 요청 응답, 확인 대기, 실제 수신, 수동 확인 및 연결 단절을 구분한다',t=>{
  const {state,get,render}=mount(t);
  assert.equal(get('repair-state').textContent,'복구 확인 중');
  assert.equal(get('repair-link-state').textContent,'수신 중');
  assert.match(get('repair-facts').textContent,/1 \/ 3회.*다음 확인10:00:22 KST/);
  for(const [status,title] of [['repairing','복구 중'],['recovered','수신 안정성 확인 중'],['healthy','정상 수신'],
    ['waiting','수신 대기'],['manual','직접 확인 필요'],['blocked','자동 복구 보류']]){
    state.snap.repair.state=status;
    render();
    assert.equal(get('repair-state').textContent,title);
  }
  assert.equal(get('repair-alert').hidden,false);
  state.link='offline';
  render();
  assert.equal(get('repair-state').textContent,'확인 전');
  assert.equal(get('repair-link-state').textContent,'자동 재연결 중');
  assert.equal(get('repair-alert').hidden,true);
  assert.equal(get('repair-facts').hidden,true);
  state.link='online';
  state.snap.repair=null;
  render();
  assert.equal(get('repair-state').textContent,'확인 전');
  const repair=createRepair();
  state.snap.repair=repair.view();
  render();
  assert.equal(get('repair-state').textContent,'대기');
  assert.match(get('repair-facts').textContent,/0 \/ 3회/);
});

test('시세 구독의 직전 정상 점검과 현재 수신이 엇갈리면 주기 조회나 낡은 체결을 복구로 알리지 않는다',t=>{
  const {state,get,render,tick}=mount(t);
  const s=state.snap;
  for(const status of ['healthy','recovered']){
    s.repair={state:status,detail:'실시간 시세 수신',checkedAt:s.now};
    for(const c of [undefined,null,...['poll','off','stale','미확인'].map(quotes=>({quotes,lastTickAt:s.now})),
      ...[null,'잘못된 시각',time(11),time(-10)].map(lastTickAt=>({quotes:'stream',lastTickAt}))]){
      s.connection=c;render();
      assert.equal(get('repair-state').textContent,'실시간 수신 재확인');
      assert.equal(get('repair-alert').hidden,false);
      assert.match(get('repair-detail').textContent,/새 체결과 다음 점검/);
    }
    s.connection={quotes:'stream',lastTickAt:time(-9)};
    render();
    assert.equal(get('repair-state').textContent,status==='healthy'?'정상 수신':'수신 안정성 확인 중');
    state.clock=time(11);
    tick();
    assert.equal(get('repair-state').textContent,'실시간 수신 재확인');
    state.clock=null;
  }
});

test('연속 오류와 재구독 실패 후 첫 체결·재단절·1분 안정화를 수리기사의 실제 판정과 대조한다',t=>{
  const {state,get,render}=mount(t),repair=createRepair();
  const options={open:true,active:true,stopped:false,locked:false,uncertain:false,authWait:false,
    busy:false,accountError:false,analysisError:false};
  function sample(second,streamOpen,last,expected,alert,success){
    const now=Date.parse(time(second)),step=repair.inspect({...options,now,streamOpen,lastStreamAt:last?Date.parse(time(last)):0});
    if(success!==undefined){
      assert.equal(step.action,'resubscribe');
      assert.equal(repair.complete(step.id,success),true);
    }else assert.equal(step.action,null);
    const s=state.snap;
    s.now=time(second);s.repair=repair.view();
    s.connection={quotes:streamOpen&&last&&second-last<20?'stream':'poll',lastTickAt:s.now};
    render();
    assert.equal(get('repair-state').textContent,expected,'t='+second);
    assert.equal(get('repair-alert').hidden,!alert,'t='+second);
    assert.equal(get('repair-link-state').textContent,'수신 중');
  }
  sample(10,true,10,'정상 수신',false);
  for(let second=11;second<=130;second+=7)sample(second,false,null,'재접속 대기',true);
  sample(131,false,null,'직접 확인 필요',true);
  sample(132,true,null,'수신 대기',false);
  sample(192,true,null,'재구독 실패',true,false);
  sample(311,true,null,'재구독 실패',true);
  sample(312,true,null,'복구 확인 중',true,true);
  sample(315,true,315,'수신 안정성 확인 중',false);
  sample(320,false,null,'재접속 대기',true);
  sample(325,true,null,'재시도 대기',true);
  for(let second=326;second<386;second+=10)sample(second,true,second,'수신 안정성 확인 중',false);
  sample(386,true,386,'정상 수신',false);
  assert.match(get('repair-facts').textContent,/0 \/ 3회/);
});

test('대시보드 수리 링크는 시세 복구 내역에 초점을 옮기며 검토표를 펼쳐도 요청하지 않는다',t=>{
  const {get,state}=mount(t);
  state.tab='dashboard';
  let cancelled=false;
  get('repair-alert').events.click({preventDefault(){cancelled=true;}});
  assert.equal(cancelled,true);
  assert.equal(state.tab,'circuit');
  assert.equal(get('repair-title').focused,true);
  assert.equal(get('repair-title').scrolled,true);
  get('circuit-compare').open=true;
  get('circuit-compare').events.toggle();
  assert.equal(get('circuit-rows').children.length,4);
});

test('단절·분석 갱신 시 사라진 검토 항목과 수리 링크의 초점만 가까운 제목으로 옮긴다',t=>{
  const {get,buttons,state,render,tick}=mount(t);
  const title=get('circuit-title'),summary=document.createElement('summary');
  get('circuit-compare').append(summary);
  summary.focus();
  render();
  assert.equal(document.activeElement,summary);
  state.link='offline';render();
  assert.equal(document.activeElement,title);
  state.link='online';render();
  assert.equal(document.activeElement,title);
  buttons.deferred.focus();
  state.snap.circuit.rows=state.snap.circuit.rows.slice(0,1);
  render();
  assert.equal(buttons.deferred.disabled,true);
  assert.equal(document.activeElement,title);
  state.tab='dashboard';
  get('repair-alert').focus();
  state.snap.repair.state='healthy';
  tick();
  assert.equal(get('repair-alert').hidden,true);
  assert.equal(document.activeElement,get('h-limit'));
  state.snap.repair.state='manual';
  tick();
  assert.equal(document.activeElement,get('h-limit'));
  get('repair-alert').focus();
  document.hidden=true;
  state.snap.repair.state='healthy';
  tick();
  assert.equal(document.activeElement,get('repair-alert'));
});

test('화면이 연결돼도 오래되거나 역행한 시세 점검 결과는 복구 성공으로 보이지 않는다',t=>{
  const {state,get,render,tick}=mount(t);
  const r=state.snap.repair;
  r.state='healthy';
  for(const value of [time(-10),time(11),null,'잘못된 시각']){
    r.checkedAt=value;
    render();
    assert.equal(get('repair-link-state').textContent,'수신 중');
    assert.equal(get('repair-state').textContent,'점검 시각 확인 필요');
    assert.equal(get('repair-alert').hidden,false);
  }
  r.checkedAt=time(-9);
  render();
  assert.equal(get('repair-state').textContent,'정상 수신');
  assert.equal(get('repair-alert').hidden,true);
  state.clock=time(11);
  tick();
  assert.equal(get('repair-state').textContent,'점검 시각 확인 필요');
  assert.equal(get('repair-alert').hidden,false);
  r.checkedAt=state.snap.now=state.clock;
  render();
  assert.equal(get('repair-state').textContent,'정상 수신');
  assert.equal(get('repair-alert').hidden,true);
  r.state='manual';
  r.checkedAt=null;
  render();
  assert.equal(get('repair-state').textContent,'직접 확인 필요');
});

const portfolioSample=()=>({
  status:'ok',sessions:252,first:'2026-01-08',last:'2026-12-28',symbols:12,
  costBps:60,capitalKrw:10000000,synthetic:false,limitations:['현재 표본 편향'],
  rows:[
    ['cash','현금',0,0,0,0],['passive','초기 보유',-12,-51,273,11],
    ['trend','기본 추세',-852,-1612,866,220],['prior','충격 제외',-852,-1612,866,220],
    ['guarded','60bp 강제 실험',-661,-1249,683,170],['patient','보유 연장',-405,-699,518,85],
  ].map(([key,label,netBps,stressBps,drawdownBps,entries])=>({key,label,netBps,stressBps,drawdownBps,entries})),
  effect:{netGapBps:191,savedCostKrw:172760,meanInterval95Bps:[-.0001,1.6]},
});

test('감시 종목 1년 비교는 원금·비용·낙폭과 누적 차이·일평균 구간의 단위를 구분한다',async()=>{
  const module=await web('stocks.js');
  assert.equal(module.match(/ctx\.run\('research'/g).length,1);
  assert.match(html,/id="portfolio-study" hidden/);
  assert.match(html,/5거래일 보유 비교/);
  assert.match(html,/실제 체결 내역이나 AI 성과를 나타내지 않습니다/);
  for(const [,id] of module.matchAll(/\$\('(portfolio-[^']+)'\)/g))assert.ok(html.includes('id="'+id+'"'),id);
  const data=portfolioSample();
  data.rows.reverse();
  const original=structuredClone(data),view=portfolioView(data);
  assert.deepEqual(data,original);
  assert.deepEqual(view.rows.map(r=>r.key),['cash','passive','trend','prior','guarded','patient']);
  assert.equal(view.summary,'12종목 · 252거래일');
  assert.match(view.message,/2026-01-08 ~ 2026-12-28 · 가상 원금 10,000,000원 · .*왕복 추정 비용 0\.60%/);
  assert.deepEqual(view.rows[4].values,['−6.61%','−12.49%','6.83%','170건']);
  assert.match(view.difference,/\+1\.91%p · 비용 172,760원 절감 · 두 규칙 모두 누적 손실/);
  assert.match(view.interval,/95% 블록 재표집 구간 −0\.0001 ~ \+1\.60bp\/일 · 0 포함/);
  assert.deepEqual(view.limitations,['현재 표본 편향']);
  assert.match(portfolioView(data,true).summary,/데모 · 가상 시세/);
  data.effect.savedCostKrw=-60;
  assert.match(portfolioView(data).difference,/비용 60원 증가/);
  Object.assign(data.rows.find(r=>r.key==='passive'),{netBps:-.001,stressBps:-.02,drawdownBps:.001});
  assert.deepEqual(portfolioView(data).rows[1].values,['−0.000010%','−0.0002%','0.000010%','11건']);
});

test('실제 비교 함수의 가상 고정 시세는 변동 없는 구간과 비용 차이 없음을 표시한다',()=>{
  const today='2026-12-29',bars=[];
  for(let t=Date.parse(today)-86400000;bars.length<313;t-=86400000){
    const day=new Date(t);
    if(![0,6].includes(day.getUTCDay()))bars.unshift({date:day.toISOString().slice(0,10),open:10000,close:10000,volume:100});
  }
  const data=portfolioStudy({series:{'000001':bars},today,synthetic:true});
  assert.equal(data.status,'ok');
  const view=portfolioView(data);
  assert.equal(view.summary,'데모 · 가상 시세 · 1종목 · 252거래일');
  assert.match(view.message,/가상 원금/);
  assert.equal(view.rows.length,6);
  assert.match(view.difference,/0\.00%p · 비용 차이 없음/);
  assert.match(view.interval,/계산할 수 없습니다/);
  assert.ok(view.limitations.some(t=>t.includes('표본 편향')));
});

test('구버전은 감시 종목 표를 숨기고 부족·오류·모순된 응답은 원문과 수치를 노출하지 않는다',()=>{
  assert.equal(portfolioView(undefined),null);
  assert.equal(portfolioView(null),null);
  assert.equal(portfolioView({status:'insufficient'}).summary,'자료 부족');
  const data=portfolioSample(),effect=data.effect;
  for(const invalid of [
    {status:'unavailable',reason:'서버 원문'},{symbols:0},{symbols:13},{first:'2026-02-30'},{last:data.first},
    {sessions:251},{costBps:null},{synthetic:null},{limitations:[null]},{rows:data.rows.slice(1)},
    {rows:[data.rows[1],...data.rows.slice(1)]},{rows:[{...data.rows[0],stressBps:10},...data.rows.slice(1)]},
    {effect:null},{effect:{...effect,netGapBps:-191}},{effect:{...effect,meanInterval95Bps:[1,0]}},
    {effect:{...effect,meanInterval95Bps:[NaN,2]}},
  ]){
    const hidden=portfolioView({...data,...invalid});
    assert.equal(hidden.summary,'비교 보류');
    assert.equal(hidden.rows,undefined);
    assert.doesNotMatch(hidden.message,/서버 원문|%|NaN/);
  }
});

function comparisonPage(t){
  const {state,get}=mount(t);
  state.tab='chart';
  state.snap.market.day='2026-12-29';
  const pending=[];
  const update=initStrategyStudy({state,online:()=>state.link==='online',run(name,{symbol}){
    assert.equal(name,'research');
    return new Promise(resolve=>pending.push({symbol,resolve}));
  }});
  const button=get('study-run'),render=(symbol='000001')=>update(symbol,state.snap);
  const report={
    study:{count:400,last:'2026-12-28',results:[{trades:2,wins:0,net:-50,drawdown:-75,late:null,lateTrades:0}]},
    comparison:{action:'관망',label:'추세 지속',reasons:['조건 미충족']},
    fills:{shares:0,unmatched:0},portfolioStudy:portfolioSample(),
  };
  render();
  return {state,get,render,pending,button,report};
}

test('비교 버튼 한 번에 두 결과를 받고 보통 시세 갱신은 펼침 상태와 선택 종목을 유지한다',async t=>{
  const {get,render,pending,button,report}=comparisonPage(t);
  const panel=get('portfolio-study'),output=get('study-result');
  assert.equal(panel.hidden,true);
  const read=button.events.click();
  assert.equal(pending.length,1);
  assert.equal(pending[0].symbol,'000001');
  pending.shift().resolve({ok:true,result:report});
  await read;
  assert.equal(panel.hidden,false);
  assert.equal(panel.open,false);
  assert.equal(get('portfolio-rows').children.length,6);
  assert.match(get('portfolio-summary').textContent,/데모/);
  assert.match(output.textContent,/누적 -0\.50% · 최대 낙폭 0\.75%/);
  assert.match(output.textContent,/5거래일 보유/);
  panel.open=true;
  render();
  assert.equal(panel.open,true);
  for(const [status,summary] of [['unavailable','비교 보류'],['insufficient','자료 부족'],[undefined,'']]){
    const next=button.events.click();
    assert.equal(panel.hidden,true);
    pending.shift().resolve({ok:true,result:{...report,portfolioStudy:status&&{status,reason:'원문'}}});
    await next;
    assert.match(output.textContent,/5거래일 보유/);
    assert.equal(get('portfolio-summary').textContent,summary);
    assert.equal(panel.hidden,!status);
    assert.equal(get('portfolio-rows').children.length,0);
    assert.equal(get('portfolio-difference').textContent,'');
    assert.equal(get('portfolio-limits').textContent,'');
  }
  const partial=button.events.click();
  pending.shift().resolve({ok:true,result:{...report,study:{results:[null]}}});
  await partial;
  assert.match(output.textContent,/선택 종목의 비교 자료가 부족합니다/);
  assert.equal(panel.hidden,false);
  assert.equal(get('portfolio-rows').children.length,6);
  const fail=button.events.click();
  pending.shift().resolve({ok:false,error:'원문'});
  await fail;
  assert.equal(panel.hidden,true);
  assert.equal(output.textContent,'비교 자료를 가져오지 못했습니다.');
  assert.equal(pending.length,0);
});

test('감시 목록 12→10, 순서 교체·복귀는 끝난 보고서와 늦은 응답을 폐기하고 가격 갱신은 유지한다',async t=>{
  const {state,get,render,pending,button,report}=comparisonPage(t);
  const panel=get('portfolio-study'),output=get('study-result');
  const watch=Array.from({length:12},(_,i)=>({symbol:String(i+1).padStart(6,'0'),price:10000+i}));
  const show=items=>{state.snap.watch=items;render();};
  show(watch);
  const first=button.events.click();
  pending.shift().resolve({ok:true,result:report});await first;
  panel.open=true;
  show(watch.map(row=>({...row,price:row.price+50})));
  assert.equal(panel.hidden,false);
  assert.equal(panel.open,true);
  show(watch.slice(0,10));
  assert.equal(panel.hidden,true);
  assert.equal(get('portfolio-rows').children.length,0);
  assert.doesNotMatch(output.textContent,/5거래일 보유/);
  const beforeChange=button.events.click();
  show(watch);
  pending.shift().resolve({ok:true,result:report});await beforeChange;
  assert.equal(panel.hidden,true);
  const beforeReorder=button.events.click();
  show([watch[0],...watch.slice(1).reverse()]);show(watch);
  pending.shift().resolve({ok:true,result:report});await beforeReorder;
  assert.equal(panel.hidden,true);
  assert.doesNotMatch(output.textContent,/5거래일 보유/);
  state.snap.market.day='2026-02-30';render();
  assert.equal(button.disabled,true);
  await button.events.click();
  assert.equal(pending.length,0);
});

test('비교는 당일 확정한 감시 목록 앞부분만 사용하고 추가 보유 종목은 차트에만 남긴다',async t=>{
  const {state,get,render,pending,button,report}=comparisonPage(t);
  const panel=get('portfolio-study'),output=get('study-result'),snap=state.snap;
  const watch=Array.from({length:14},(_,i)=>({symbol:String(i+1).padStart(6,'0'),price:10000+i}));
  Object.assign(snap,{watch,watchCount:12,watchDay:snap.market.day});
  const scope=change=>studyScope(watch[0].symbol,{...snap,...change},true);
  assert.equal(scope({watchCount:13}).sample,12);
  assert.equal(scope({watchCount:10}).sample,10);
  for(const invalid of [
    {watchDay:null},{watchDay:'2026-12-28'},{watchCount:0},{watchCount:15},{watchCount:'12'},
    {watchCount:-1},{watchCount:1.5},{watchCount:undefined},{watchDay:undefined},
    {watch:[null,...watch.slice(1)]},{watch:[watch[1],...watch.slice(1)]},
  ])assert.match(scope(invalid).reason,/감시 종목 목록/);
  render();
  const first=button.events.click();
  snap.watch=[...watch.slice(0,12),{symbol:'900001'}];render();
  pending.shift().resolve({ok:true,result:report});await first;
  assert.equal(panel.hidden,false);
  panel.open=true;
  snap.watch=watch;render();
  assert.equal(panel.open,true);
  render('000013');
  assert.match(output.textContent,/감시 목록에 없는 보유 종목/);
  assert.equal(panel.hidden,true);
  assert.equal(button.disabled,true);
  await button.events.click();
  assert.equal(pending.length,0);
  render();
  const stale=button.events.click();
  snap.watchDay='2026-12-28';render();
  assert.equal(button.disabled,true);
  pending.shift().resolve({ok:true,result:report});await stale;
  assert.equal(panel.hidden,true);
  snap.watchDay=snap.market.day;snap.watchCount=10;render();
  assert.equal(button.disabled,false);
  assert.match(output.textContent,/상위 10종목/);
  const wrong=button.events.click();
  pending.shift().resolve({ok:true,result:report});await wrong;
  assert.equal(panel.hidden,true);
  assert.match(output.textContent,/비교 표본이 다릅니다/);
  const valid=button.events.click();
  pending.shift().resolve({ok:true,result:{...report,portfolioStudy:{...report.portfolioStudy,symbols:10}}});await valid;
  assert.equal(panel.hidden,false);
  assert.equal(pending.length,0);
});

test('전략 비교가 닫히거나 버튼이 비활성화되면 초점을 설명으로 옮기고 복구 후 실행하지 않는다',async t=>{
  const {state,get,render,pending,button,report}=comparisonPage(t);
  const read=button.events.click();
  pending.shift().resolve({ok:true,result:report});
  await read;
  const panel=get('portfolio-study'),result=get('study-result');
  panel.open=true;panel.focus();
  render();
  assert.equal(document.activeElement,panel);
  state.link='session';render();
  assert.equal(document.activeElement,result);
  assert.match(result.textContent,/다시 연결/);
  state.link='online';render();
  assert.equal(document.activeElement,result);
  button.focus();
  state.link='offline';render();
  assert.equal(document.activeElement,result);
  state.link='online';render();
  assert.equal(document.activeElement,result);
  assert.equal(pending.length,0);
});

test('종목 재선택·날짜·연결·정지가 바뀌면 늦은 응답을 무시하고 자동으로 다시 비교하지 않는다',async t=>{
  const {state,get,render,pending,button,report}=comparisonPage(t);
  const panel=get('portfolio-study');
  for(const change of [
    ()=>render('000002'),()=>{state.snap.market.day='2026-12-30';render();},
    ()=>{state.snap.stop={active:true,at:time(15)};render();},
    async()=>{state.link='offline';render();assert.equal(button.disabled,true);await button.events.click();},
  ]){
    const read=button.events.click();
    await change();
    state.snap.market.day='2026-12-29';
    state.snap.stop={active:false,at:null};
    state.link='online';
    render();
    assert.equal(pending.length,1);
    pending.shift().resolve({ok:true,result:report});
    await read;
    assert.equal(panel.hidden,true);
    assert.doesNotMatch(get('study-result').textContent,/5거래일 보유/);
    assert.equal(button.disabled,false);
  }
  const next=button.events.click();
  pending.shift().resolve({ok:true,result:report});
  await next;
  assert.equal(panel.hidden,false);
  state.link='session';
  render();
  assert.equal(panel.hidden,true);
  assert.equal(button.disabled,true);
  assert.equal(get('portfolio-rows').children.length,0);
  assert.equal(pending.length,0);
});
