import test from 'node:test';
import assert from 'node:assert/strict';
import {dangerKeys,demoAudit,demoResult,preflight,specVerdict} from '../public/agent-workbench-core.js';
import {AGENT_UPGRADE_REPOS,AGENT_TRADING_REPOS,AGENT_UPGRADE_TABS,AGENT_UPGRADE_TRAITS} from '../public/agent-upgrade-data.js';
import {threeStrike} from '../public/krx-three-strike.js';

const now=Date.parse('2026-12-09T01:00:00Z');

test('preflight passes the clean demo with the same rule check as kr:validate',()=>{
  const report=preflight(demoResult('pass',now),now);
  assert.equal(report.ok,true,JSON.stringify(report.checks));
  assert.equal(report.hurdles.length,1);
  assert.equal(report.hurdles[0].hurdle.clears,true);
});

test('preflight blocks order-like fields and edges that do not clear cost',()=>{
  const report=preflight(demoResult('fail',now),now);
  assert.equal(report.ok,false);
  const failed=Object.fromEntries(report.checks.filter(c=>!c.ok).map(c=>[c.name,c.detail]));
  assert.match(failed['위험 필드 차단'],/rows\.1\.orderQty/);
  assert.match(failed['운용 규칙 검산'],/거래비용/);
  assert.ok(failed['비용 문턱']);
});

test('preflight rejects stale checks and non-KRX payloads',()=>{
  assert.equal(preflight(demoResult('pass',now),now+31*60000).checks.find(c=>c.name==='점검 신선도').ok,false);
  assert.match(preflight(demoResult('pass',now),now+31*3600000+5*60000).checks.find(c=>c.name==='점검 신선도').detail,/점검 후 31시간 \d+분/);
  assert.equal(preflight({market:'US',rows:[]},now).ok,false);
  assert.equal(preflight(null,now).ok,false);
});

test('danger scan looks at key names only, not reason text',()=>{
  assert.deepEqual(dangerKeys({rows:[{reason:'주문 없이 유지',note:'계좌 무관'}]}),[]);
  assert.deepEqual(dangerKeys({accountNo:'x',nested:{appSecret:1,list:[{access_token:2}]}}),['accountNo','nested.appSecret','nested.list.0.access_token']);
  assert.deepEqual(dangerKeys({usage:{tokens:3}}),[]);
});

test('strategy spec uses the ledger cost buffer and the edge-lab multiple-testing hurdle',()=>{
  const base={name:'a',hypothesis:'b',universe:'c',entry:'d',basis:'e',kill:'f',horizon:'5',cost:'35',variants:'27'};
  const pass=specVerdict({...base,edge:'45'});
  assert.equal(pass.ok,true);
  assert.equal(pass.threshold,45);
  assert.equal(pass.tHurdle,3.11);
  assert.equal(specVerdict({...base,edge:'44'}).stage,'cost');
  assert.deepEqual(specVerdict({...base,edge:''}),{ok:false,stage:'incomplete',problems:['아직 빈 칸: 예상 이점']});
  assert.equal(specVerdict({...base,edge:'60',horizon:'21'}).stage,'incomplete');
  assert.equal(specVerdict({...base,edge:'60',variants:'1'}).tHurdle,1.96);
});

test('demo audit ends in safety mode so the page shows the three-strike state',()=>{
  const strike=threeStrike(demoAudit().rounds);
  assert.equal(strike.state,'safety');
  assert.equal(strike.streak,3);
});

test('upgrade data lists every repo from both posts with a known tab and status',()=>{
  assert.equal(AGENT_UPGRADE_REPOS.length,12);
  assert.equal(AGENT_TRADING_REPOS.length,10);
  const tabs=new Set(AGENT_UPGRADE_TABS.map(t=>t.id)),status=new Set(['이번 추가','기존 적용','원리만','안 씀']);
  for(const r of [...AGENT_UPGRADE_REPOS,...AGENT_TRADING_REPOS]){
    assert.match(r.url,/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
    assert.ok(status.has(r.status),r.slug);
    assert.ok(r.starsPosted===null||Number.isSafeInteger(r.starsPosted),r.slug);
    if(r.tool) assert.match(r.tool,/^\/[a-z-]+\.html(#[a-z]+)?$/);
  }
  for(const r of AGENT_UPGRADE_REPOS) assert.ok(tabs.has(r.tab),r.slug);
  assert.equal(AGENT_UPGRADE_TRAITS.length,6);
  assert.ok(AGENT_UPGRADE_TRAITS.every(t=>['on','partial','off'].includes(t.state)));
});

test('preflight and record-time guard agree for urgent target binding, stale quote and observation-only',async()=>{
 const {assertFreshDecision}=await import('../lib/decision-audit.js');
 const at=Date.parse('2026-12-24T01:05:00Z'),base={version:1,market:'KRX',state:'complete',reviewPolicy:4,checkedAt:'2026-12-24T01:01:00Z',rows:[{symbol:'900001',name:'가상',sector:'가상',route:'urgent',trigger:'price',currentBps:1000,targetBps:500,quoteAt:'2026-12-24T01:00:00Z',reason:'가상 확인',invalidate:'조건',votes:[],riskReview:{role:'독립 위험',verdict:'allow',origin:'krx:price:900001',note:'독립 확인',targetBps:500},tradeCase:{horizonSessions:5,roundTripCostBps:20,grossEdgeBps:50,basis:'가상'}}]};
 assert.doesNotThrow(()=>assertFreshDecision(base,new Date(at)));assert.equal(preflight(base,at).ok,true,JSON.stringify(preflight(base,at)));
 const missing=structuredClone(base);delete missing.rows[0].riskReview.targetBps;
 const stale=structuredClone(base);stale.checkedAt='2026-12-24T00:59:00Z';stale.rows[0].quoteAt='2026-12-24T00:30:00Z';
 for(const [raw,re] of [[missing,/승인한 목표 비중/],[stale,/기록 시점.*지난 시세/],[{...base,observationOnly:true},/관찰 전용/]]){
  assert.throws(()=>assertFreshDecision(raw,new Date(at)),re);const report=preflight(raw,at);assert.equal(report.ok,false);assert.match(report.checks.find(c=>c.name==='운용 규칙 검산').detail,re);
 }
 assert.match(preflight({...base,checkedAt:'2026-12-24T01:06:00Z'},at).checks.find(c=>c.name==='점검 신선도').detail,/현재보다 뒤/);
 assert.equal(preflight({...base,rows:[null]},at).ok,false);
});

test('failed or incomplete scan is preserved as an observation but cannot pass new decision preflight',async()=>{
 const {assertFreshDecision}=await import('../lib/decision-audit.js'),{parseFlowImport}=await import('../public/flow-observation.js');
 const at=Date.parse('2026-12-24T01:05:00Z'),base={version:1,market:'KRX',state:'complete',reviewPolicy:4,checkedAt:'2026-12-24T01:01:00Z',rows:[{symbol:'900001',sector:'합성',route:'skip',currentBps:800,quoteAt:null,reason:'가상 기록'}]};
 assert.doesNotThrow(()=>assertFreshDecision(base,new Date(at)));assert.equal(preflight(base,at).ok,true);
 for(const state of ['error',undefined,'partial']){
  const raw={...base,state};assert.throws(()=>assertFreshDecision(raw,new Date(at)),/완료된 결과만/);const report=preflight(raw,at);assert.equal(report.ok,false);assert.match(report.checks.find(c=>c.name==='운용 규칙 검산').detail,/완료된 결과만/);
 }
 const parsed=parseFlowImport({...base,state:'error'},{now:at});assert.equal(parsed.state.check.state,'error');assert.match(parsed.record.status,/점검 실패/);
});
