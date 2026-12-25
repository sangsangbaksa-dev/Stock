import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptKrxHealth,startKrxHealthPanel} from '../public/krx-health.js';
import {krxPaperDayReasonLabel,parseKrxPaperWeekEvidence} from '../public/krx-paper-week-evidence.js';

const expectedDays=['2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27'];
const now=Date.parse('2026-12-04T08:00:00.000Z');
const stamp='2026-11-26T07:00:00.000Z';
const v1={version:1,kind:'krx-paper-week',mode:'paper-only',state:'waiting',weekId:'v2-fixture',
  generatedAt:stamp,expectedDays,verifiedDays:1,noLiveOrders:true,
  days:['verified','coverage-only','missing','rejected','waiting'].map((state,i)=>({day:expectedDays[i],state}))};
const valid={...v1,version:2,comparisonState:'pending',
  days:v1.days.map((row,i)=>({...row,reasonCode:[null,'execution-evidence-unverified','file-absent-after-close',
    'input-shape-or-time-invalid','before-close'][i]}))};
const aggregate=(state,comparisonState)=>({...valid,state,comparisonState,
  generatedAt:'2026-11-28T07:00:00.000Z',verifiedDays:5,
  days:expectedDays.map(day=>({day,state:'verified',reasonCode:null}))});
const parse=value=>parseKrxPaperWeekEvidence(value,{now});
const rejected=/모의 5거래일 상태 JSON 형식이 아닙니다/;

test('v2 strictly distinguishes safe reason codes from unavailable v1 detail',()=>{
  assert.deepEqual(parse(v1),v1);
  assert.deepEqual(parse(valid),valid);
  assert.equal(krxPaperDayReasonLabel('before-close'),'마감 전이라 자료를 읽지 않음');
  assert.equal(krxPaperDayReasonLabel('not-observed-before-deadline'),'기한 전 확인 기록 없음');
  for(const [i,code] of [[0,'before-close'],[1,null],[2,'not-observed-before-deadline'],
    [2,'input-unreadable'],[3,'c:\\private\\DO-NOT-ECHO'],[4,'execution-evidence-unverified']]) {
    const bad=structuredClone(valid);bad.days[i].reasonCode=code;
    assert.throws(()=>parse(bad),rejected);
  }
  const notObserved=structuredClone(valid);
  notObserved.state='expired';
  notObserved.generatedAt='2026-11-28T07:00:00.000Z';
  notObserved.days[2].reasonCode='not-observed-before-deadline';
  notObserved.days[4]={day:expectedDays[4],state:'missing',reasonCode:'not-observed-before-deadline'};
  assert.deepEqual(parse(notObserved),notObserved);
  assert.throws(()=>parse({...v1,comparisonState:'pending'}),rejected);
  const financial=structuredClone(valid);financial.days[0].fills=99;
  assert.throws(()=>parse(financial),rejected);
});

test('v2 waiting cannot survive a terminal receipt or the row’s KST date',()=>{
  const sameDay={...valid,generatedAt:'2026-11-26T15:00:00.000Z'};
  const earlierDay={...valid,generatedAt:'2026-11-27T15:00:00.000Z'};
  assert.equal(parse(valid).days[4].state,'waiting'); // Future KST row.
  assert.equal(parse(sameDay).days[4].state,'waiting'); // Same KST day, pre-close.
  assert.throws(()=>parse({...valid,state:'expired'}),rejected);
  assert.throws(()=>parse({...sameDay,state:'expired'}),rejected);
  assert.throws(()=>parse(earlierDay),rejected); // Still November 27 UTC, already November 28 KST.
  assert.deepEqual(parse({...v1,state:'expired',generatedAt:earlierDay.generatedAt}),
    {...v1,state:'expired',generatedAt:earlierDay.generatedAt});
});

test('aggregate replay verification is independent of all five day-local checks',()=>{
  for(const report of [aggregate('waiting','unverified'),aggregate('expired','unverified'),aggregate('complete','complete')]){
    assert.equal(parse(report).verifiedDays,5);
    assert.ok(parse(report).days.every(row=>row.state==='verified'));
  }
  for(const report of [aggregate('complete','unverified'),aggregate('waiting','complete'),
    aggregate('expired','pending'),{...valid,comparisonState:'unverified'},{...valid,comparisonState:'complete'}]){
    assert.throws(()=>parse(report),rejected);
  }
  assert.throws(()=>parse({...v1,verifiedDays:5,
    days:expectedDays.map(day=>({day,state:'verified'}))}),rejected);
});

test('same-time v2 enriches matching v1 facts but v1 cannot erase detail or permit conflicts',()=>{
  const original=acceptKrxHealth({},parse(v1));
  const detailed=acceptKrxHealth(original,parse(valid));
  assert.equal(detailed.paperWeek.version,2);
  assert.equal(acceptKrxHealth(detailed,parse(v1)),detailed);
  const different=structuredClone(valid);
  different.days[3].reasonCode='input-unreadable';
  assert.throws(()=>acceptKrxHealth(detailed,parse(different)),/같은 시각/);
  const changedBase=structuredClone(v1);
  changedBase.days[3].state='missing';
  assert.throws(()=>acceptKrxHealth(detailed,parse(changedBase)),/같은 시각/);
});

test('the Operations panel separates weekly comparison failure and does not duplicate the coverage-only explanation',async()=>{
  const nodes=new Map(),storage=new Map();
  const element=()=>({dataset:{},children:[],events:{},textContent:'',
    addEventListener(name,fn){this.events[name]=fn;},focus(){},replaceChildren(...rows){this.children=rows;}});
  const get=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
  const localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};
  startKrxHealthPanel({getElementById:get,createElement:element},{localStorage},{clock:()=>now});
  const upload=async value=>{
    const field=get('ops-health-file'),json=JSON.stringify(value);
    field.files=[{size:Buffer.byteLength(json),text:async()=>json}];
    await field.events.change();
  };
  await upload(valid);
  const rows=get('ops-paper-week-days'),summary=get('ops-paper-week-summary');
  assert.equal(rows.children[1].textContent,'2026-11-24 KST · 시세·종목 자료 확인 · 체결과 손익 미검증');
  assert.match(rows.children[3].textContent,/입력 형식 또는 날짜·기록 시각 불일치/);
  assert.doesNotMatch(summary.textContent,/주간 합성 모의 비교 검산 미통과/);
  const previous={summary:summary.textContent,rows:rows.children.map(row=>row.textContent),cache:[...storage]};
  await upload({...valid,generatedAt:'2026-11-27T15:00:00.000Z'});
  assert.match(get('ops-health-message').textContent,rejected);
  assert.equal(summary.textContent,previous.summary);
  assert.deepEqual(rows.children.map(row=>row.textContent),previous.rows);
  assert.deepEqual([...storage],previous.cache);
  await upload(aggregate('expired','unverified'));
  assert.match(summary.textContent,/보고서상 평가 기한 종료.*5\/5일.*주간 합성 모의 비교 검산 미통과/);
  assert.doesNotMatch(summary.textContent,/합성 모의 비교 검산 통과|실주문 확인|수익률 \d/);
  assert.deepEqual(rows.children.map(row=>row.dataset.healthState),Array(5).fill('verified'));
  assert.ok(rows.children.every(row=>!/검증 실패|주간 비교/.test(row.textContent)));
});

test('a legacy five-day count is historical and cannot seed v2 verification history',async()=>{
  const nodes=new Map(),storage=new Map();
  const element=()=>({dataset:{},children:[],events:{},textContent:'',
    addEventListener(name,fn){this.events[name]=fn;},focus(){},replaceChildren(...rows){this.children=rows;}});
  const get=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
  const localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),
    removeItem:key=>storage.delete(key)};
  startKrxHealthPanel({getElementById:get,createElement:element},{localStorage},{clock:()=>now});
  const upload=async value=>{
    const field=get('ops-health-file'),json=JSON.stringify(value);
    field.files=[{size:Buffer.byteLength(json),text:async()=>json}];
    await field.events.change();
  };
  const legacy={...v1,state:'complete',verifiedDays:5,generatedAt:'2026-11-28T07:00:00.000Z',
    days:expectedDays.map(day=>({day,state:'verified'}))};
  await upload(legacy);
  const rows=get('ops-paper-week-days'),summary=get('ops-paper-week-summary');
  assert.match(summary.textContent,/이전 비교 기록.*출처 미검증 · 당시 기록 5\/5일/);
  assert.doesNotMatch(summary.textContent,/현행 검증 완료|5일 자료 확인/);
  assert.ok(rows.children.every(row=>row.dataset.healthState==='historical'&&row.dataset.reportedState==='verified'));
  const current={...valid,generatedAt:'2026-11-29T07:00:00.000Z',
    days:[...valid.days.slice(0,4),{day:expectedDays[4],state:'missing',reasonCode:'file-absent-after-close'}]};
  await upload(current);
  assert.equal(rows.children[0].dataset.healthState,'verified');
  assert.doesNotMatch(summary.textContent,/이전 파일 대비 미확인/);
});

test('public five-day receipts cannot span three weeks or use dates outside the CLI plan century',()=>{
 const fixture=aggregate('complete','complete');
 const remap=days=>({...fixture,expectedDays:days,days:days.map(day=>({day,state:'verified',reasonCode:null})),generatedAt:'2026-11-28T07:00:00.000Z'});
 const good=['2026-11-02','2026-11-03','2026-11-06','2026-11-13','2026-11-20'];
 assert.equal(parse(remap(good)).verifiedDays,5);
 for(const bad of [
   ['2026-11-02','2026-11-03','2026-11-06','2026-11-13','2026-11-23'],
   ['2026-10-01','2026-10-02','2026-11-02','2026-11-23','2026-11-24'],
   ['1900-01-01','1900-01-02','1900-01-03','1900-01-04','1900-01-05']
 ]){
   assert.throws(()=>parse(remap(bad)),rejected);
   const {comparisonState,...legacy}=remap(bad);legacy.version=1;legacy.days=legacy.days.map(({reasonCode,...row})=>row);
   assert.throws(()=>parse(legacy),rejected);
 }
});
