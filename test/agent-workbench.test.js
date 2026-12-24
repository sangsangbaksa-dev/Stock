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
