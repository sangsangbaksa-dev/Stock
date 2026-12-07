import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptKrxHealth,krxDayFilterAllows,krxSnapshotAge,startKrxHealthPanel} from '../public/krx-health.js';
import {parseKrxPaperWeekEvidence} from '../public/krx-paper-week-evidence.js';

const moment=Date.parse('2026-12-04T00:31:00.000Z');
const iso=n=>new Date(n).toISOString();
const health=(age,patch={})=>({
  version:1,kind:'krx-auto-health',market:'KRX',source:'scheduled',state:'rules',
  startedAt:iso(moment-age-1000),finishedAt:iso(moment-age),...patch,
});
const file=value=>{const json=JSON.stringify(value);return {size:Buffer.byteLength(json),text:async()=>json};};
const deferred=()=>{
  let release;
  const promise=new Promise(r=>{release=r;});
  return {promise,release};
};
function panel(reuse,initialTime=moment){
  const node=()=>({dataset:{},listeners:{},textContent:'',hidden:false,
    addEventListener(name,cb){this.listeners[name]=cb;},
    replaceChildren(...rows){this.rows=rows;},focus(){this.focused=true;}
  });
  const ui=Object.fromEntries(['file','clear','message','scheduled','provided','scheduler','day','day-summary','day-slots','day-tools','day-filter','day-count','paper-week','paper-week-summary','paper-week-days']
    .map(key=>[key,node()]));
  let refresh,clock=initialTime;
  const state=reuse??new Map(),doc=node();
  doc.getElementById=id=>ui[id.replace('ops-health-','').replace('ops-paper-','paper-')];
  doc.createElement=node;
  const localStorage={getItem:key=>state.get(key),setItem:(key,value)=>state.set(key,value),removeItem:key=>state.delete(key)};
  startKrxHealthPanel(doc,{localStorage,setInterval(fn){refresh=fn;}},{clock:()=>clock});
  return {ui,state,doc,setTime:next=>{clock=next;},tick:()=>refresh(),async choose(f){ui.file.files=[f];await ui.file.listeners.change();}};
}

test('record age uses elapsed time rather than live status and handles the tolerated clock skew',()=>{
  assert.equal(krxSnapshotAge(iso(moment-29*60000),moment).state,'local');
  assert.deepEqual(krxSnapshotAge(iso(moment-30*60000),moment),{state:'older',label:'30분 전 이전 기록'});
  assert.equal(krxSnapshotAge(iso(moment+60000),moment).state,'ahead');
  assert.match(krxSnapshotAge(iso(moment-26*60*60000),moment).label,/1일 전/);
});

test('same timestamp with changed evidence is rejected, but equivalent reordered records are allowed',()=>{
  const initial=health(1000),loaded=acceptKrxHealth({},initial);
  const reorder=Object.fromEntries(Object.entries(initial).reverse());
  assert.deepEqual(acceptKrxHealth(loaded,reorder).scheduled,initial);
  assert.throws(()=>acceptKrxHealth(loaded,{...initial,state:'no-data'}),/같은 시각/);
  assert.deepEqual(loaded.scheduled,initial);
});

test('browser aging updates loaded status but never changes its recorded outcome',async()=>{
  const p=panel();
  assert.match(p.ui.scheduled.textContent,/불러온 기록 없음 · PC 상태 미확인/);
  await p.choose(file(health(120000)));
  assert.match(p.ui.message.textContent,/PC 실시간 상태는 확인하지 않습니다/);
  assert.equal(p.ui.scheduled.dataset.recordAge,'local');
  p.setTime(moment+31*60000);
  p.tick();
  assert.equal(p.ui.scheduled.dataset.recordAge,'older');
  assert.equal(p.ui.scheduled.dataset.healthState,'rules');
  assert.match(p.ui.scheduled.textContent,/이전 기록/);
});

test('opening a second file or clearing the panel prevents a pending first import from taking effect',async()=>{
  const p=panel();
  await p.choose(file(health(120000)));
  const first=deferred();
  const waitFirst=p.choose({size:500,text:()=>first.promise});
  const newer=health(1000,{state:'no-data'});
  await p.choose(file(newer));
  first.release(JSON.stringify(health(0)));
  await waitFirst;
  assert.equal(p.ui.scheduled.dataset.healthState,'no-data');
  const awaitingClear=deferred();
  const pending=p.choose({size:500,text:()=>awaitingClear.promise});
  p.ui.clear.listeners.click();
  awaitingClear.release(JSON.stringify(health(0)));
  await pending;
  const cleared=JSON.parse(p.state.get('market-desk.krx-health.v1'));
  assert.deepEqual(Object.keys(cleared),['clearId']);
  assert.equal(p.ui.file.focused,true);
  assert.match(p.ui.scheduled.textContent,/불러온 기록 없음/);
  assert.match(p.ui.message.textContent,/지웠습니다/);
});

test('upcoming slots from an old report only become overdue evidence, not verified misses',async()=>{
  const p=panel();
  const at='2026-12-04T00:30:00.000Z',dueAt='2026-12-04T00:32:00.000Z';
  const day={version:1,kind:'krx-scheduler-day',market:'KRX',day:'2026-12-04',
    generatedAt:iso(moment),calendar:'planned-session',
    summary:{planned:1,recorded:0,observed:0,problems:0,pending:1},
    slots:[{at,dueAt,state:'upcoming',outcome:null,attempts:0}]};
  await p.choose(file(day));
  assert.match(p.ui['day-summary'].textContent,/대기·예정 1 \(보고서 기준\).*생성/);
  assert.doesNotMatch(p.ui['day-slots'].rows[0].textContent,/시각 지남/);
  p.setTime(moment+62000);
  p.doc.listeners.visibilitychange();
  assert.match(p.ui['day-slots'].rows[0].textContent,/예정 시각 지남 · 후속 기록 미확인/);
  assert.equal(p.ui['day-slots'].rows[0].dataset.healthState,'upcoming');
  assert.match(p.ui['day-summary'].textContent,/미확인·오류 0/);
});

test('read errors never echo a raw rejected path and do not erase valid evidence',async()=>{
  const p=panel();
  await p.choose(file(health(1000)));
  await p.choose({size:5,text:async()=>{throw Error('private-path');}});
  assert.doesNotMatch(p.ui.message.textContent,/private-path/);
  assert.equal(p.ui.scheduled.dataset.healthState,'rules');
});

test('mixed feed, manual and scheduler evidence remains independent; filter matches stored report states',async()=>{
  const p=panel();
  p.setTime(moment+6500000);
  const scheduled=health(1000,{state:'feed-blocked',readiness:{
    state:'feed-blocked',nextSlotAt:null,usageExpiresAt:null,recoveryPending:false,failureKind:null}});
  await p.choose(file(scheduled));
  await p.choose(file(health(1000,{source:'provided',state:'rules'})));
  const slot='2026-12-04T00:30:00.000Z';
  await p.choose(file({kind:'krx-scheduler-receipt',state:'degraded',version:1,market:'KRX',slotAt:slot,
    startedAt:'2026-12-04T00:32:00.000Z',finishedAt:'2026-12-04T00:32:10.000Z',
    attempts:[{state:'feed-blocked',ok:false,mode:'normal'}]}));
  assert.match(p.ui.scheduled.textContent,/시세원 자동 이용 권한 미확인/);
  assert.match(p.ui.provided.textContent,/규칙 관찰 저장/);
  assert.match(p.ui.scheduler.textContent,/완료되지 않음 · 시세원 자동 이용 권한 미확인/);
  assert.doesNotMatch(p.ui.scheduler.textContent,/재시도|두 번째 시도/);
  const slots=[
    ['degraded','feed-blocked',1],['completed','rules',2],['missing',null,0],['upcoming',null,0],
  ].map(([state,outcome,attempts],index)=>({state,outcome,attempts,at:iso(Date.parse(slot)+index*1800000),
    dueAt:iso(Date.parse(slot)+index*1800000+120000)}));
  const day={kind:'krx-scheduler-day',version:1,market:'KRX',day:'2026-12-04',
    // At export, the 01:30 UTC slot was missing and the 02:00 slot was not due yet.
    generatedAt:'2026-12-04T01:50:00.000Z',calendar:'planned-session',slots,
    summary:{planned:4,recorded:2,observed:1,problems:2,pending:1}};
  await p.choose(file(day));
  assert.equal(p.ui['day-tools'].hidden,false);
  assert.match(p.ui['day-count'].textContent,/4개 중 4개/);
  p.ui['day-filter'].value='problems';
  p.ui['day-filter'].listeners.change();
  assert.deepEqual(p.ui['day-slots'].rows.filter(row=>!row.hidden).map(row=>row.dataset.healthState),['degraded','missing']);
  assert.match(p.ui['day-count'].textContent,/4개 중 2개/);
  assert.match(p.ui['day-summary'].textContent,/미확인·오류 2/);
  p.ui['day-filter'].value='pending';
  p.ui['day-filter'].listeners.change();
  assert.deepEqual(p.ui['day-slots'].rows.filter(row=>!row.hidden).map(row=>row.dataset.healthState),['upcoming']);
  assert.ok(krxDayFilterAllows('all','completed'));
  assert.ok(!krxDayFilterAllows('pending','missing'));
});

const expectedWeek=['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04'];
const week=(patch={})=>({
  version:1,kind:'krx-paper-week',mode:'paper-only',state:'waiting',weekId:'fixture-week',
  generatedAt:iso(moment),expectedDays:expectedWeek,
  days:expectedWeek.map((day,index)=>({day,state:['verified','verified','missing','rejected','waiting'][index]})),
  verifiedDays:2,noLiveOrders:true,...patch,
});

test('paper-week parser checks day alignment, permissions and all five verified states',()=>{
  const value=week(),time={now:moment};
  assert.deepEqual(parseKrxPaperWeekEvidence(value,time),value);
  const complete=week({state:'complete',verifiedDays:5,days:expectedWeek.map(day=>({day,state:'verified'}))});
  assert.equal(parseKrxPaperWeekEvidence(complete,time).verifiedDays,5);
  for(const update of [
    {verifiedDays:3},{state:'complete'},{mode:'live'},{noLiveOrders:false},
    {weekId:'../trade'},{expectedDays:expectedWeek.slice(0,4)},{days:value.days.toReversed()},
    {expectedDays:[...expectedWeek.slice(0,4),'2026-12-05']},
    {expectedDays:[...expectedWeek.slice(0,4),'2026-12-28'],days:[...value.days.slice(0,4),{day:'2026-12-28',state:'verified'}],verifiedDays:3},
    {generatedAt:iso(moment+300001)},
    {days:[{...value.days[0],brokerAccount:'inappropriate'},...value.days.slice(1)]},
    {returnPct:5},{holdings:[]},{trades:[]},
  ]) assert.throws(()=>parseKrxPaperWeekEvidence({...value,...update},time),/모의 5거래일/);
});

test('paper evaluation remains a separate imported record, with no inferred expiration as time advances',async()=>{
  const p=panel();
  assert.equal(p.ui['paper-week'].hidden,true);
  await p.choose(file(health(1000)));
  await p.choose(file(week()));
  assert.equal(p.ui['paper-week'].hidden,false);
  assert.match(p.ui['paper-week-summary'].textContent,/모의 5거래일 · 보고서상 평가 진행 중 · 이전 형식 · 출처 미검증 · 당시 기록 2\/5일/);
  assert.equal(p.ui['paper-week-days'].rows.length,5);
  assert.match(p.ui['paper-week-days'].rows[2].textContent,/자료 없음/);
  assert.match(p.ui['paper-week-days'].rows[3].textContent,/자료 검증 실패/);
  assert.equal(p.ui.scheduled.dataset.healthState,'rules');
  assert.doesNotMatch(p.ui.scheduled.textContent,/모의 5거래일/);
  p.setTime(moment+5*86400000);
  p.tick();
  assert.match(p.ui['paper-week-summary'].textContent,/보고서상 평가 진행 중.*이전 기록/);
  await p.choose(file(week({state:'expired',generatedAt:iso(moment+2*86400000)})));
  assert.match(p.ui['paper-week-summary'].textContent,/보고서상 평가 기한 종료/);
  await p.choose(file(week({weekId:'older-week',generatedAt:iso(moment-120000)})));
  assert.match(p.ui['paper-week-summary'].textContent,/보고서상 평가 진행 중/);
  p.ui.clear.listeners.click();
  assert.equal(p.ui['paper-week'].hidden,true);
});

test('a newer report cannot change the ordered five-day plan of the same week ID',async()=>{
  const p=panel(),initial=week();
  p.setTime(moment+3600000);
  await p.choose(file(initial));
  const dates=[...expectedWeek.slice(0,4),'2026-12-07'];
  const remap=week({generatedAt:iso(moment+120000),expectedDays:dates,
    days:dates.map((day,i)=>({day,state:initial.days[i].state}))});
  assert.doesNotThrow(()=>parseKrxPaperWeekEvidence(remap,{now:moment+3600000}));
  await p.choose(file(remap));
  assert.match(p.ui.message.textContent,/같은 모의 평가의 거래일 목록이 바뀌어 기존 기록을 유지/);
  assert.match(p.ui['paper-week-days'].rows[4].textContent,/2026-12-04/);
  assert.doesNotMatch(p.ui['paper-week-days'].rows[4].textContent,/2026-12-07/);
});

test('a later valid report may lose verification; browser shows the regression even at equal count',async()=>{
  const currentTime=moment+3600000;
  const p=panel(undefined,currentTime);
  const first=week();
  await p.choose(file(first));
  const days=first.days.map((item,i)=>({...item,state:i===0?'waiting':i===2?'verified':item.state}));
  await p.choose(file(week({generatedAt:iso(moment+60000),days})));
  assert.match(p.ui['paper-week-summary'].textContent,/평가 진행 중.*당시 기록 2\/5일.*이전 파일 대비 미확인 1일/);
  assert.match(p.ui['paper-week-days'].rows[0].textContent,/대기로 기록 · 이 브라우저의 이전 파일에는 확인으로 기록됨/);
  assert.equal(p.ui['paper-week-days'].rows[0].dataset.healthState,'historical');
  assert.equal(p.ui['paper-week-days'].rows[0].dataset.reportedState,'waiting');
  assert.equal(p.ui['paper-week-days'].rows[2].dataset.healthState,'historical');
  assert.equal(p.ui['paper-week-days'].rows[2].dataset.reportedState,'verified');
  const reloaded=panel(p.state,currentTime);
  assert.match(reloaded.ui['paper-week-summary'].textContent,/이전 파일 대비 미확인 1일/);
  const checked=expectedWeek.map(day=>({day,state:'verified'}));
  await reloaded.choose(file(week({generatedAt:iso(moment+120000),days:checked,state:'complete',verifiedDays:5})));
  assert.match(reloaded.ui['paper-week-summary'].textContent,/보고서상 이전 비교 기록 · 이전 형식 · 출처 미검증 · 당시 기록 5\/5일/);
  assert.doesNotMatch(reloaded.ui['paper-week-summary'].textContent,/이전 파일 대비 미확인/);
  const missing=checked.map((item,i)=>i===3?{...item,state:'missing'}:item);
  await reloaded.choose(file(week({generatedAt:iso(moment+180000),days:missing,verifiedDays:4})));
  assert.match(reloaded.ui['paper-week-summary'].textContent,/평가 진행 중.*당시 기록 4\/5일.*이전 파일 대비 미확인 1일/);
  assert.doesNotMatch(reloaded.ui['paper-week-summary'].textContent,/5일 자료 확인/);
  assert.match(reloaded.ui['paper-week-days'].rows[3].textContent,/자료 없음으로 기록 · 이 브라우저의 이전 파일에는 확인으로 기록됨/);
});
