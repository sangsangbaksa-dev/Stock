import test from 'node:test';
import assert from 'node:assert/strict';
import {startKrxHealthPanel} from '../public/krx-health.js';

const key='market-desk.krx-health.v1';
const detailKey='market-desk.krx-paper-week.v2';
const generatedAt='2026-12-31T15:02:00.000Z'; // 2027-01-01 00:02 in KST.
const now=Date.parse('2027-01-05T05:00:00.000Z');
const dates=['2026-12-23','2026-12-24','2026-12-28','2026-12-29','2026-12-30'];
const base={version:1,kind:'krx-paper-week',mode:'paper-only',state:'waiting',
  weekId:'year-rollover-fixture',generatedAt,expectedDays:dates,verifiedDays:1,noLiveOrders:true,
  days:dates.map((day,i)=>({day,state:['verified','coverage-only','missing','rejected','rejected'][i]}))};
const detailed={...base,version:2,comparisonState:'pending',
  days:base.days.map((row,i)=>({...row,reasonCode:[null,'execution-evidence-unverified',
    'file-absent-after-close','input-unreadable','replay-basis-mismatch'][i]}))};
const comparisonFailed={...detailed,generatedAt:'2026-12-31T15:04:00.000Z',state:'expired',
  comparisonState:'unverified',verifiedDays:5,days:dates.map(day=>({day,state:'verified',reasonCode:null}))};
const file=value=>{const raw=JSON.stringify(value);return {size:Buffer.byteLength(raw),text:async()=>raw};};
function delayed(){
  let done;
  const pending=new Promise(resolve=>{done=resolve;});
  return {file:{size:512,text:()=>pending},finish:value=>done(JSON.stringify(value))};
}
function browser(){
  const cache=new Map(),events=[],tabs=[];
  const el=()=>({dataset:{},listeners:{},children:[],textContent:'',
    addEventListener(name,fn){this.listeners[name]=fn;},focus(){},replaceChildren(...nodes){this.children=nodes;}});
  function open(){
    const nodes=new Map(), get=id=>{if(!nodes.has(id))nodes.set(id,el());return nodes.get(id);};
    const win=el();
    function emit(key,oldValue,newValue){
      for(const other of tabs)if(other!==win)events.push(()=>other.listeners.storage?.({key,oldValue,newValue,
        storageArea:other.localStorage}));
    }
    win.localStorage={getItem:key=>cache.get(key)??null,setItem(key,value){
      const previous=cache.get(key)??null;cache.set(key,value);
      if(previous!==value)emit(key,previous,value);
    },removeItem(key){
      const previous=cache.get(key)??null;cache.delete(key);emit(key,previous,null);
    }};
    tabs.push(win);
    startKrxHealthPanel({getElementById:get,createElement:el},win,{clock:()=>now});
    const input=get('ops-health-file');
    return {get,open(inputFile){input.files=[inputFile];return input.listeners.change();},
      clear(){get('ops-health-clear').listeners.click();}};
  }
  const stored=()=>JSON.parse(cache.get(key)??'{}');
  const detail=()=>JSON.parse(cache.get(detailKey)??'null');
  function legacyWrite(change){
    const previous=cache.get(key)??null, next=change(stored());
    if(next===null) cache.delete(key);
    else cache.set(key,JSON.stringify(next));
    for(const tab of tabs)events.push(()=>tab.listeners.storage?.({key,oldValue:previous,
      newValue:cache.get(key)??null,storageArea:tab.localStorage}));
  }
  return {open,stored,detail,legacyWrite,flush(){while(events.length)events.shift()();}};
}

test('delayed v1 does not cross a browser reset, while a new same-time v1 keeps matching v2 detail',async()=>{
  const b=browser(),a=b.open(),tab=b.open();
  await a.open(file(base));
  b.flush();
  const before=delayed(),pending=tab.open(before.file);
  a.clear();
  const cleared=b.stored();
  assert.deepEqual(Object.keys(cleared),['clearId']);
  await a.open(file(detailed));
  assert.equal(b.stored().clearId,cleared.clearId);
  before.finish(base);
  await pending;
  assert.equal(b.detail().paperWeek.version,2);
  assert.equal(b.stored().paperWeek,undefined);
  assert.match(tab.get('ops-health-message').textContent,/다른 탭에서 지운/);

  const after=delayed(),waiting=tab.open(after.file);
  b.flush();
  after.finish(base);
  await waiting;
  assert.equal(b.detail().paperWeek.days[3].reasonCode,'input-unreadable');
  assert.match(tab.get('ops-paper-week-days').children[3].textContent,/입력 파일을 읽거나 해석하지 못함/);
});

test('a legacy complete report cannot mask same-time v2 weekly comparison failure across tabs',async()=>{
  const b=browser(),a=b.open(),tab=b.open();
  await a.open(file(comparisonFailed));
  b.flush();
  const conflict={...base,state:'complete',generatedAt:comparisonFailed.generatedAt,verifiedDays:5,
    days:dates.map(day=>({day,state:'verified'}))};
  await tab.open(file(conflict));
  assert.match(tab.get('ops-health-message').textContent,/같은 시각/);
  assert.equal(b.detail().paperWeek.state,'expired');
  assert.equal(b.detail().paperWeek.comparisonState,'unverified');
  const summary=tab.get('ops-paper-week-summary');
  assert.match(summary.textContent,/5\/5일.*주간 합성 모의 비교 검산 미통과/);
  assert.doesNotMatch(summary.textContent,/합성 모의 비교 검산 통과|실주문 완료|체결 성공/);
  assert.deepEqual(tab.get('ops-paper-week-days').children.map(row=>row.dataset.healthState),Array(5).fill('verified'));

  const formatter=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'medium'});
  const displayed=formatter.format(new Date(comparisonFailed.generatedAt));
  const pieces=Object.fromEntries(formatter.formatToParts(new Date(comparisonFailed.generatedAt)).map(({type,value})=>[type,value]));
  assert.match(pieces.year,/^(20)?27$/);
  assert.equal(+pieces.month,1);
  assert.equal(+pieces.day,1);
  assert.ok(summary.textContent.includes(displayed+' KST'));
  assert.equal(summary.dataset.recordAge,'older');
});

test('a rolling old tab cannot drop or mask v2 with a legacy write; removing the reset anchor hides leftovers',async()=>{
  const b=browser(),modern=b.open();
  await modern.open(file(comparisonFailed));
  const clearId=b.stored().clearId;
  assert.ok(clearId);
  assert.equal(b.detail().clearId,clearId);
  assert.equal(b.stored().paperWeek,undefined);

  const unrelated={version:1,kind:'krx-auto-health',market:'KRX',source:'provided',state:'rules',
    startedAt:'2027-01-05T03:00:00.000Z',finishedAt:'2027-01-05T03:01:00.000Z'};
  b.legacyWrite(shared=>({...shared,provided:unrelated}));
  b.flush();
  assert.equal(modern.get('ops-health-provided').dataset.healthState,'rules');
  assert.match(modern.get('ops-paper-week-summary').textContent,/주간 합성 모의 비교 검산 미통과/);

  const oldComplete={...base,state:'complete',generatedAt:comparisonFailed.generatedAt,verifiedDays:5,
    days:dates.map(day=>({day,state:'verified'}))};
  b.legacyWrite(shared=>({...shared,paperWeek:oldComplete}));
  b.flush();
  assert.match(modern.get('ops-paper-week-summary').textContent,/주간 합성 모의 비교 검산 미통과/);
  assert.doesNotMatch(modern.get('ops-paper-week-summary').textContent,/5일 자료 확인/);

  // A legacy explicit deletion can leave the namespaced detail physically present.
  b.legacyWrite(()=>null);
  assert.ok(b.detail());
  b.legacyWrite(()=>({provided:unrelated}));
  b.flush();
  assert.ok(b.detail());
  assert.equal(modern.get('ops-paper-week').hidden,true);
  assert.equal(b.open().get('ops-paper-week').hidden,true);
});
