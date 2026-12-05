import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {startKrxHealthPanel} from '../public/krx-health.js';

const now=Date.parse('2026-12-04T08:00:00.000Z');
const expectedDays=['2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27'];
const states=['verified','coverage-only','missing','rejected','waiting'];
const status={version:1,kind:'krx-paper-week',mode:'paper-only',state:'waiting',
  weekId:'mixed-five-day-wrap-fixture',generatedAt:'2026-11-26T07:00:00.000Z',expectedDays,
  days:expectedDays.map((day,i)=>({day,state:states[i]})),verifiedDays:1,noLiveOrders:true};
const storageKey='market-desk.krx-health.v1';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../public/style.css',import.meta.url),'utf8');

function localPanel(){
  const make=()=>({dataset:{},events:{},textContent:'',children:[],
    addEventListener(name,fn){this.events[name]=fn;},focus(){},
    replaceChildren(...nodes){this.children=nodes;}});
  const nodes=new Map(),storage=new Map();
  const get=id=>{
    if(!nodes.has(id)){
      assert.ok(html.includes('id="'+id+'"'),'missing live HTML ID: '+id);
      nodes.set(id,make());
    }
    return nodes.get(id);
  };
  startKrxHealthPanel({getElementById:get,createElement:make},
    {localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),
      removeItem:key=>storage.delete(key)}},{clock:()=>now});
  const input=get('ops-health-file');
  return {get,storage,async select(value){
    const raw=JSON.stringify(value);
    input.files=[{size:Buffer.byteLength(raw),text:async()=>raw}];
    await input.events.change();
  }};
}

test('coverage-only day stays visible on an old mixed report without becoming a verified replay or P&L',async()=>{
  const panel=localPanel();
  await panel.select(status);
  const details=panel.get('ops-paper-week');
  const summary=panel.get('ops-paper-week-summary');
  const days=panel.get('ops-paper-week-days');
  assert.equal(details.hidden,false);
  assert.equal(summary.dataset.recordAge,'older');
  assert.match(summary.textContent,/보고서상.*출처 미검증 · 당시 기록 1\/5일.*8일 전 이전 기록/);
  assert.doesNotMatch(summary.textContent,/5일 자료 확인|평가 기한 종료|수익률|손익/);
  assert.deepEqual(days.children.map(node=>node.dataset.reportedState),states);
  assert.ok(days.children.every(node=>node.dataset.healthState==='historical'));
  for(const [i,row] of days.children.entries()){
    assert.ok(row.textContent.startsWith(expectedDays[i]+' KST · '),row.textContent);
  }
  const coverage=days.children[1].textContent;
  assert.equal(coverage,'2026-11-24 KST · 당시 자료만 확인 · 출처·체결·손익 미확인');
  const visible=[summary.textContent,...days.children.map(row=>row.textContent)].join(' ');
  assert.doesNotMatch(visible,/실주문 (완료|확인|정정)|실제 체결|체결 (성공|확인 완료)|수익률 (확인|계산 완료)|수익률 -?\d/);

  const saved=JSON.parse(panel.storage.get(storageKey)).paperWeek;
  assert.equal(saved.verifiedDays,1);
  assert.deepEqual(Object.keys(saved.days[1]),['day','state']);
  await panel.select({...status,verifiedDays:2});
  assert.match(panel.get('ops-health-message').textContent,/불러오지 못했습니다/);
  const forged=structuredClone(status);
  forged.days[1].fills=99;
  forged.days[1].pnl=123456789;
  await panel.select(forged);
  assert.match(panel.get('ops-health-message').textContent,/불러오지 못했습니다/);
  assert.doesNotMatch(panel.get('ops-health-message').textContent,/123456789/);
  assert.equal(JSON.parse(panel.storage.get(storageKey)).paperWeek.verifiedDays,1);
  assert.equal(days.children[1].textContent,coverage);
});

test('mobile paper evidence keeps five semantic list rows with an explicit wrap rule',()=>{
  assert.match(html,/<meta name="viewport" content="width=device-width,initial-scale=1">/);
  assert.match(html,/<details[^>]+id="ops-paper-week"[^>]*>\s*<summary[^>]+id="ops-paper-week-summary"/);
  assert.match(html,/<ol[^>]+id="ops-paper-week-days"[^>]*aria-label="한국시간 모의 평가 대상 거래일"/);
  const rowRule=css.match(/\.ops-health\s+li(?:\s*,[^{}]+)?\s*\{([^{}]+)\}/);
  assert.ok(rowRule,'missing mobile list-text rule');
  assert.match(rowRule[1],/overflow-wrap\s*:\s*anywhere/);
  assert.doesNotMatch(rowRule[1],/white-space\s*:\s*nowrap/);
});
