import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {prepareKrxAgentReview,krxReviewRoles} from '../lib/krx-agent-review.js';
import {krxEntryPolicy} from '../lib/krx-universe.js';
import {krxReviewPolicy,priceOrigin} from '../public/trade-case.js';
import {quietDaily,quietDailyBars} from './fixtures/krx-quiet-daily.js';
const now=new Date('2026-12-04T00:34:00.000Z'),at='2026-12-04T00:32:00.000Z',quote='2026-12-04T00:30:00.000Z';
const day='2026-12-04',ids=['005930','000660'];
const command={mode:'normal'};
const disclosure=(symbol,filingId,observedAt)=>({source:'OpenDART',symbol,filingId,
  id:'krx:opendart:'+filingId,url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId,
  title:'합성 공식 공시',publishedDate:day,observedAt});
const base=()=>({
  mode:'full',draft:{market:'KRX',state:'complete',checkedAt:at,
    rows:ids.map(symbol=>({symbol,route:'skip',quoteAt:quote,currentBps:800,listingMarket:'KOSPI'}))},
  portfolioBaseline:{version:1,source:'configured',symbols:ids},
  facts:ids.map(symbol=>({symbol,fresh:true,move:-.02})),daily:ids.map(symbol=>({symbol,sessions:25})),
  entryEligibility:Object.fromEntries(ids.map(symbol=>[symbol,{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}])),
  universe:{dates:{KOSPI:day}},roundTripCostBps:Object.fromEntries(ids.map(symbol=>[symbol,20])),
});
test('coordinator planning is not a claim, model run, or trading decision',()=>{
  const packet=base();
  packet.priceEvidenceIds=Object.fromEntries(ids.map(symbol=>[symbol,priceOrigin(symbol)]));
  packet.independentEvidence=Object.fromEntries(ids.map((symbol,i)=>[symbol,[disclosure(symbol,'2026120400000'+(i+1),quote)]]));
  const result=prepareKrxAgentReview(packet,command,now);
  assert.deepEqual([result.route,result.claimMode,result.maxDebates,result.expectedHoldings,result.checkedHoldings],['ordinary','full',2,2,2]);
  assert.equal(result.modelInvoked,false);
  assert.equal(result.claimReserved,false);
  assert.equal(result.noLiveOrders,true);
  assert.deepEqual(result.stages.map(s=>s.name),
    ['debate-triage','evidence-juror','risk-juror','countercase-juror','krx-midterm-analyst','krx-debate-pro','krx-debate-con','final-judge','kr:validate']);
  assert.equal(result.optionalAfterValidation.name,'closing-reporter');
  assert.equal(result.optionalStrategyAfterValidation.name,'krx-strategy-analyst');
  assert.equal(result.optionalStrategyAfterValidation.model,'Fable');
  assert.ok(!result.stages.some(role=>role.name==='krx-strategy-analyst'));
});
test('verified urgent reviews never enter ordinary debate and unknown exposure cannot be added',()=>{
  const packet=base();
  packet.draft.rows[0]={...packet.draft.rows[0],route:'urgent',trigger:'price'};
  packet.entryEligibility[ids[0]].block='거래소 위험 예고';
  const plan=prepareKrxAgentReview(packet,{mode:'urgent-only'},now);
  assert.deepEqual([plan.route,plan.requiresExplicitUrgentStart,plan.maxDebates],['urgent',true,0]);
  assert.deepEqual(plan.candidates,[{symbol:ids[0],scope:'reduce-only',postEvent:'unknown',dilution:{status:'unknown'}}]);
  assert.deepEqual(plan.stages.map(s=>s.name),['krx-urgent-risk','final-judge','kr:validate']);
  packet.entryEligibility[ids[0]].day='2026-12-03';
  assert.equal(prepareKrxAgentReview(packet,command,now).route,'hold');
  assert.equal(prepareKrxAgentReview(base(),{mode:'urgent-only'},now).route,'rules');
  assert.equal(prepareKrxAgentReview(base(),{mode:'observe-only'},now).route,'rules');
});
test('missing holdings and older files cannot become verified reviews',()=>{
  const packet=base();
  packet.daily.pop();
  assert.equal(prepareKrxAgentReview(packet,command,now).route,'rules');
  assert.equal(prepareKrxAgentReview(base(),command,new Date('2026-12-04T01:01:00.000Z')).route,'rules');
  assert.equal(prepareKrxAgentReview({mode:'data'},command,now).route,'status-only');
});

function dataPacket(){
  const packet=base(), symbols=Array.from({length:10},(_,i)=>String(i+1).padStart(6,'0'));
  const row=symbol=>({symbol,route:'skip',quoteAt:quote,currentBps:500,listingMarket:'KOSPI'});
  packet.mode='data';
  packet.draft={...packet.draft,reviewPolicy:krxReviewPolicy,rows:symbols.slice(0,9).map(row)};
  packet.portfolioBaseline={version:1,source:'configured',symbols};
  packet.facts=symbols.slice(0,9).map(symbol=>({symbol,fresh:true,move:-.05}));
  packet.daily=symbols.slice(0,9).map(symbol=>({symbol,sessions:25}));
  packet.draft.rows[0]={...row(symbols[0]),route:'urgent',trigger:'price'};
  packet.routePlan={sweep:{expected:10,verified:10,complete:true}}; // A cached plan is not evidence.
  return packet;
}
test('a data-only packet reports nine checked, an absent holding, and verified local urgency without opening claims',()=>{
  const packet=dataPacket(), plan=prepareKrxAgentReview(packet,command,now);
  assert.deepEqual([plan.route,plan.expectedHoldings,plan.checkedHoldings],['status-only',10,9]);
  assert.match(plan.reason,/모델 검토를 보류/);
  assert.deepEqual(plan.holdingAlerts,{source:'configured',verifiedUrgent:[{symbol:'000001',trigger:'price'}],
    unverified:[{symbol:'000010',reason:'목록에서 누락'}]});
  assert.equal(plan.noLiveOrders,true);
  assert.equal(plan.claimReserved,false);
  assert.equal(plan.modelInvoked,false);
  for(const key of ['claimMode','candidates','stages']) assert.equal(Object.hasOwn(plan,key),false);

  packet.daily=packet.daily.slice(1);
  const incomplete=prepareKrxAgentReview(packet,{mode:'urgent-only'},now);
  assert.deepEqual([incomplete.route,incomplete.expectedHoldings,incomplete.checkedHoldings],['status-only',10,8]);
  assert.deepEqual(incomplete.holdingAlerts.verifiedUrgent,[]);
  assert.deepEqual(incomplete.holdingAlerts.unverified[0],{symbol:'000001',reason:'완료 일봉 또는 자료 미확인'});
});

test('stale, future, malformed and other-market data-only inputs retain the no-new-packet fallback',()=>{
  const unchanged=prepareKrxAgentReview({mode:'data'},command,now);
  assert.deepEqual(prepareKrxAgentReview(dataPacket(),command,new Date('2026-12-04T01:02:00.000Z')),unchanged);
  assert.deepEqual(prepareKrxAgentReview(dataPacket(),command,new Date('2026-12-04T00:31:00.000Z')),unchanged);
  for(const alter of [
    p=>{p.portfolioBaseline.symbols[9]='000001';},p=>{p.draft.state='error';},
    p=>{p.draft.reviewPolicy--;},p=>{p.draft.rows.push(p.draft.rows[0]);},p=>{p.draft.market='US';},
  ]){
    const packet=dataPacket(); alter(packet);
    assert.deepEqual(prepareKrxAgentReview(packet,command,now),unchanged);
  }
});
test('role instructions and checked-in model defaults match the plan',async()=>{
  for(const k of ['triage','evidence','risk','counter'])assert.equal(krxReviewRoles[k].model,'Opus');
  for(const {name,model,effort} of Object.values(krxReviewRoles).filter(role=>role.model!=='local')){
    const md=await readFile(new URL('../.claude/agents/'+name+'.md',import.meta.url),'utf8');
    const identifier=model==='Fable'?'claude-fable-5-2':model.toLowerCase();
    assert.match(md,new RegExp('^model: '+identifier+'$','m'));
    assert.match(md,new RegExp('^effort: '+effort,'m'));
  }
  // 상시 배심 3명은 토론과 서로의 의견을 보지 않는다.
  for(const k of ['evidence','risk','counter']){
    const md=await readFile(new URL('../.claude/agents/'+krxReviewRoles[k].name+'.md',import.meta.url),'utf8');
    assert.match(md,/^tools: Read$/m);
    assert.match(md,/상시 배심 3명 중 하나.*다른 배심의 기록과 토론은 열지 않는다/);
  }
});

test('review help and both agent roles explain the existing ordinary scale gate',async()=>{
  for(const name of ['../docs/krx-agent-review.md','../public/market-desk-guide.md',
    '../.claude/agents/krx-review-coordinator.md','../.claude/agents/final-judge.md']){
    const text=await readFile(new URL(name,import.meta.url),'utf8');
    assert.match(text,/kr:approve-scale/,name);
    assert.match(text,/운영자.*확인|운영자가 대화형 터미널/,name);
    assert.match(text,/없으면.{0,30}유지/,name);
  }
});

test('headless coordinator cannot submit the interactive scale confirmation',async()=>{
  const {spawnSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const cli=fileURLToPath(new URL('../scripts/desktop-check.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[cli,'--approve-scale','point-in-time.json','requested-range.json'],{
    input:'승인 005930\n',encoding:'utf8',timeout:3000,
  });
  assert.equal(result.status,1);
  assert.match(result.stderr,/본인이 대화형 터미널에서 확인/);
  assert.equal(result.stdout,'');
});

test('ordinary change preflight counts only unique disclosures known to the same scan without invoking a model',async()=>{
  const packet=base(), [one,two]=ids;
  const none=prepareKrxAgentReview(packet,command,now);
  assert.equal(none.route,'hold');
  assert.equal(none.checkedHoldings,2);
  assert.equal(none.evidenceReadyDebates,0);
  assert.equal('claimMode' in none,false);
  assert.deepEqual(none.stages,[]);
  packet.priceEvidenceIds={[one]:priceOrigin(one),[two]:priceOrigin(two)};
  const valid=disclosure(one,'20261204000001',quote);
  packet.independentEvidence={[one]:[valid],[two]:[disclosure(two,'20261204000002','2026-12-04T00:33:00Z')]};
  const ok=prepareKrxAgentReview(packet,command,now);
  assert.equal(ok.evidenceReadyDebates,1);
  assert.equal(ok.route,'ordinary');
  assert.equal(ok.maxDebates,1);
  assert.equal(ok.candidates.find(c=>c.symbol===one).paperChangeProof,'pinned-pair');
  assert.equal(ok.candidates.find(c=>c.symbol===two).paperChangeProof,'missing-pinned-pair');
  assert.equal(ok.checkedHoldings,2);
  assert.equal(ok.modelInvoked,false);
  assert.equal(ok.claimReserved,false);
  assert.doesNotMatch(JSON.stringify(ok),/합성 공식 공시|20261204000001/);
  packet.independentEvidence[one]=[valid,{...valid}];
  assert.equal(prepareKrxAgentReview(packet,command,now).evidenceReadyDebates,0);
  packet.independentEvidence[one]=[valid];
  packet.priceEvidenceIds[one]=priceOrigin(two);
  assert.equal(prepareKrxAgentReview(packet,command,now).evidenceReadyDebates,0);
});

test('plan does not open an increase debate the event guard would reject',()=>{
  const packet=base();
  packet.priceEvidenceIds=Object.fromEntries(ids.map(symbol=>[symbol,priceOrigin(symbol)]));
  packet.independentEvidence=Object.fromEntries(ids.map((symbol,i)=>[symbol,[disclosure(symbol,'2026120400000'+(i+1),quote)]]));
  packet.daily=ids.map(symbol=>quietDaily(symbol));
  // A +9% close three sessions ago on ids[0]: increase is blocked, a held name may only shrink.
  const shocked=quietDaily(ids[0]).bars;
  shocked[shocked.length-3]={...shocked[shocked.length-3],c:Math.round(shocked[shocked.length-4].c*1.09)};
  packet.daily[0]={...packet.daily[0],bars:shocked};
  const plan=prepareKrxAgentReview(packet,command,now);
  assert.equal(plan.route,'ordinary');
  const bySymbol=Object.fromEntries(plan.candidates.map(c=>[c.symbol,c]));
  assert.equal(bySymbol[ids[0]].scope,'reduce-only');
  assert.equal(Math.abs(bySymbol[ids[0]].postEvent.moveBps)>=800,true);
  assert.equal(bySymbol[ids[1]].scope,'paper-increase-review');
  assert.equal(bySymbol[ids[1]].postEvent,'clear');
  // Without completed daily bars nothing is cleared for an increase.
  const unknown=base();
  unknown.priceEvidenceIds=packet.priceEvidenceIds;unknown.independentEvidence=packet.independentEvidence;
  assert.ok(prepareKrxAgentReview(unknown,command,now).candidates.every(c=>c.scope==='reduce-only'&&c.postEvent==='unknown'));
});

test('three cost-adjusted losses in a row stop increase debates but keep reductions',()=>{
  const packet=base();
  packet.priceEvidenceIds=Object.fromEntries(ids.map(symbol=>[symbol,priceOrigin(symbol)]));
  packet.independentEvidence=Object.fromEntries(ids.map((symbol,i)=>[symbol,[disclosure(symbol,'2026120400000'+(i+1),quote)]]));
  packet.daily=ids.map(symbol=>quietDaily(symbol));
  const scored=(day,netBps)=>({checkedAt:({'2026-11-30':'2026-11-27','2026-12-01':'2026-11-30','2026-12-02':'2026-12-01','2026-12-03':'2026-12-02'}[day])+'T01:00:00.000Z',rows:[{symbol:ids[0],decision:'change',
    nextSessionOpen:{state:'scored',netBps,entryDay:day,exitDay:day}}]});
  const losing={rounds:[scored('2026-11-30',-12),scored('2026-12-01',-30),scored('2026-12-02',-5)]};
  const safe=prepareKrxAgentReview(packet,command,now,{audit:losing});
  assert.equal(safe.threeStrike.state,'safety');
  assert.equal(safe.threeStrike.streak,3);
  assert.ok(safe.candidates.every(c=>c.scope==='reduce-only'));
  const recovered={rounds:[...losing.rounds,scored('2026-12-03',4)]};
  const normal=prepareKrxAgentReview(packet,command,now,{audit:recovered});
  assert.equal(normal.threeStrike.state,'normal');
  assert.ok(normal.candidates.every(c=>c.scope==='paper-increase-review'));
  const duplicate={rounds:Array.from({length:3},()=>scored('2026-12-02',-5))};
  assert.equal(prepareKrxAgentReview(packet,command,now,{audit:duplicate}).threeStrike.scored,1);
  const conflict={rounds:[scored('2026-12-02',-5),scored('2026-12-02',5)]};
  const blockedAudit=prepareKrxAgentReview(packet,command,now,{audit:conflict});
  assert.equal(blockedAudit.threeStrike.state,'unreadable');
  assert.ok(blockedAudit.candidates.every(c=>c.scope==='reduce-only'));
  // A supplied but unreadable record is not a clean record.
  assert.ok(prepareKrxAgentReview(packet,command,now,{audit:{}}).candidates.every(c=>c.scope==='reduce-only'));
  // An archived missing outcome must survive plan serialization and block increase review.
  const unresolved={checkedAt:'2026-12-01T02:00:00Z',rows:[{symbol:ids[1],decision:'change',currentBps:0,comparisonBps:500,horizonSessions:1,roundTripCostBps:10,nextSessionOpen:{state:'unscored',code:'missing-price'}}]};
  const incomplete=prepareKrxAgentReview(packet,command,now,{audit:{rounds:[...recovered.rounds,unresolved]}});
  assert.equal(incomplete.threeStrike.state,'normal');assert.equal(incomplete.threeStrike.unresolvedOutcomes,1);
  assert.ok(incomplete.candidates.length&&incomplete.candidates.every(c=>c.scope==='reduce-only'));
  const pending=prepareKrxAgentReview(packet,command,now,{audit:{rounds:[...recovered.rounds,{...unresolved,rows:[{...unresolved.rows[0],nextSessionOpen:{state:'pending'}}]}]}});
  assert.equal(pending.threeStrike.unresolvedOutcomes,0);assert.ok(pending.candidates.every(c=>c.scope==='paper-increase-review'));
  // Not supplying the audit keeps the earlier plan and says so.
  const plain=prepareKrxAgentReview(packet,command,now);
  assert.equal(plain.threeStrike.state,'not-provided');
  assert.ok(plain.candidates.every(c=>c.scope==='paper-increase-review'));
});

test('plan carries each candidate dilution state and the disclosure watch coverage',()=>{
  const packet=base();
  packet.draft.rows[0]={...packet.draft.rows[0],route:'urgent',trigger:'price'};
  packet.entryEligibility[ids[0]].block='거래소 위험 예고';
  packet.dilution={[ids[0]]:{status:'dilution',source:'filing',date:'2026-11-20',title:'전환청구권행사'}};
  packet.dilutionWatch={status:'partial',from:'2026-06-06',to:'2026-12-03',missingWeekdays:12};
  const plan=prepareKrxAgentReview(packet,{mode:'urgent-only'},now);
  assert.deepEqual(plan.candidates[0].dilution,{status:'dilution',source:'filing',date:'2026-11-20'});
  assert.equal(plan.dilutionWatch.missingWeekdays,12);
});

test('recent event evidence is anchored to the packet day and never clears stale or future daily bars',async()=>{
 const {validateKrxEntryEligibility}=await import('../lib/krx-universe.js'),{packetPostEventStatus}=await import('../lib/krx-history-window.js');
 const packet=base(),symbol=ids[0],day='2026-12-24';packet.mode='urgent';packet.draft.checkedAt=day+'T00:32:00Z';packet.draft.rows=packet.draft.rows.map((r,i)=>({...r,quoteAt:day+'T00:30:00Z',...(i===0?{route:'urgent',trigger:'price'}:{})}));packet.facts[0].move=-.05;
 packet.universe.dates.KOSPI=day;for(const e of Object.values(packet.entryEligibility))e.day=day;
 const now=new Date(day+'T00:34:00Z'),row=packet.draft.rows[0],change=targetBps=>validateKrxEntryEligibility(packet,{rows:[{...row,targetBps}]});
 for(const [sampleDay,status] of [[day,'clear'],['2026-12-11','unknown'],['2026-12-29','unknown']]){
  packet.daily=ids.map(s=>quietDaily(s,26,s===symbol?sampleDay:day));
  const candidate=prepareKrxAgentReview(packet,command,now).candidates[0];assert.equal(candidate.postEvent,status);assert.equal(candidate.scope,status==='clear'?'paper-increase-review':'reduce-only');
  if(status==='clear')assert.doesNotThrow(()=>change(900));else assert.throws(()=>change(900),/급등락/);
  assert.doesNotThrow(()=>change(700));
 }
 packet.daily=ids.map(s=>quietDaily(s,26,day));packet.historyQuality={previousTradingDay:'2026-12-10'};assert.equal(packetPostEventStatus(packet,symbol).status,'unknown');assert.throws(()=>change(900),/급등락/);
 packet.historyQuality.previousTradingDay='2026-12-23';assert.doesNotThrow(()=>change(900));
 packet.daily.push(quietDaily(symbol,26,day));assert.equal(packetPostEventStatus(packet,symbol).status,'unknown');
 const holiday={draft:{checkedAt:'2026-09-28T00:32:00Z'},daily:[quietDaily(symbol,26,'2026-09-28')],historyQuality:{previousTradingDay:'2026-09-23'}};
 assert.equal(packetPostEventStatus(holiday,symbol).status,'clear');
});
