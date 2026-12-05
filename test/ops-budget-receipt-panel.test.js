import test from 'node:test';
import assert from 'node:assert/strict';
import {createKrxBudgetReceiptPanel} from '../public/ops-budget-receipt-panel.js';

const now=Date.parse('2027-01-02T07:00:00.000Z');
const example={version:1,kind:'krx-observation-budget-receipt',market:'KRX',scope:'local-reservations',
  readAt:'2026-12-31T14:54:00.000Z',day:'2026-12-31',slotAt:'2026-12-31T14:30:00.000Z',
  usageRecordAt:'2026-12-31T14:48:00.000Z',guardState:'normal',
  counts:{dayAutomatic:{ordinary:3,urgent:1},slotAll:{ordinary:2,urgent:1},slotAutomatic:{ordinary:1,urgent:0}}};
const file=value=>{const raw=JSON.stringify(value);return {size:Buffer.byteLength(raw),text:async()=>raw};};

function fixture() {
  const element=tag=>({tag,textContent:'',children:[],events:{},attributes:{},
    append(...nodes){this.children.push(...nodes);},replaceChildren(...nodes){this.children=nodes;},
    setAttribute(key,value){this.attributes[key]=String(value);},
    addEventListener(key,fn){this.events[key]=fn;},focus(){this.focused=true;}});
  const view=createKrxBudgetReceiptPanel({createElement:element},{clock:()=>now});
  const [heading,hint,actions,feedback,list]=view.panel.children;
  const [label,input,reset]=actions.children;
  return {...view,heading,hint,label,input,reset,feedback,list,
    rows:()=>list.children.map(row=>row.textContent)};
}

test('selected file shows distinct historical reservation scopes and KST rollover, not execution totals',async()=>{
  const p=fixture();
  assert.equal(p.list.hidden,true);
  assert.equal(p.label.htmlFor,p.input.id);
  assert.equal(p.input.attributes['aria-describedby'],p.hint.id);
  assert.equal(p.feedback.attributes.role,'status');
  assert.match(p.hint.textContent,/실제 호출·응답 횟수나 현재 PC 상태가 아닙니다/);
  p.input.files=[file(example)];
  await p.input.events.change();
  assert.deepEqual(p.rows().slice(-3),[
    '거래일 자동 검토권: 일반 3건 · 긴급 1건','30분 전체 검토권 (자동+수동): 일반 2건 · 긴급 1건',
    '위 30분 기록 중 예약 자동: 일반 1건 · 긴급 0건',
  ]);
  assert.match(p.rows()[0],/^터미널에서 읽은 시각:/);
  assert.equal(p.rows()[1],'30분 기록 범위: 2026-12-31 23:30–2027-01-01 00:00 KST');
  assert.match(p.rows()[2],/^로컬 사용량을 입력한 시각:/);
  assert.match(p.rows()[3],/실행을 보장하지 않음/);
  assert.match(p.feedback.textContent,/새로고침하거나 접으면 사라집니다/);
  assert.equal(p.list.hidden,false);
  assert.equal(p.reset.hidden,false);
});

test('unavailable budget evidence is not zero; raw CLI and future files cannot replace the chosen report',async()=>{
  const p=fixture();
  const no={...example,usageRecordAt:null,guardState:'unknown',counts:null};
  await p.openFile(file(no));
  assert.equal(p.rows().at(-1),'자료가 부족해 검토권 수를 알 수 없습니다.');
  assert.doesNotMatch(p.rows().join(' '),/0건|0회/);
  assert.match(p.rows()[2],/파일에 기록 없음/);
  const earlier=p.rows();

  await p.openFile(file({mode:'budget',operator:{reason:'PRIVATE_MARKER'},manualUrgentReservations:[{claimId:'PRIVATE_CLAIM'}]}));
  assert.equal(p.feedback.textContent,'안전한 검토권 상태 JSON 형식이 아닙니다.');
  assert.deepEqual(p.rows(),earlier);

  const ahead={...no,readAt:'2027-01-02T07:00:01.000Z',day:'2027-01-02',slotAt:'2027-01-02T07:00:00.000Z'};
  await p.openFile(file(ahead));
  assert.match(p.feedback.textContent,/시각이 이 기기보다 앞서/);
  assert.deepEqual(p.rows(),earlier);
  await p.openFile({size:10,async text(){return 'PRIVATE_JSON';}});
  assert.doesNotMatch(p.feedback.textContent,/PRIVATE/);
  assert.deepEqual(p.rows(),earlier);
});

test('a delayed file cannot bring a dismissed memory-only receipt back',async()=>{
  const p=fixture();
  await p.openFile(file(example));
  let finish;
  const waiting=p.openFile({size:512,text:()=>new Promise(resolve=>{finish=resolve;})});
  p.reset.events.click();
  finish(JSON.stringify(example));
  await waiting;
  assert.equal(p.input.focused,true);
  assert.equal(p.list.hidden,true);
  assert.equal(p.reset.hidden,true);
  assert.deepEqual(p.rows(),[]);
  assert.match(p.feedback.textContent,/기록을 닫았습니다/);
});
