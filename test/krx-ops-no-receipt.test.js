import test from 'node:test';
import assert from 'node:assert/strict';
import {parseKrxHealth,startKrxHealthPanel} from '../public/krx-health.js';

const moment=Date.parse('2026-12-04T04:00:00.000Z');
const missing=source=>({version:1,kind:'krx-auto-health',market:'KRX',source,state:'missing'});
const watched={...missing('scheduled'),state:'watched',modelReview:{requested:2,responded:2},
  startedAt:'2026-12-04T03:30:00.000Z',finishedAt:'2026-12-04T03:33:00.000Z'};
function setup(){
  const data=new Map(),nodes=new Map();
  const node=()=>({dataset:{},events:{},textContent:'',
    addEventListener(name,fn){this.events[name]=fn;},focus(){},replaceChildren(){}});
  const row=key=>{
    if(!nodes.has(key))nodes.set(key,node());
    return nodes.get(key);
  };
  const localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  startKrxHealthPanel({getElementById:row,createElement:node},{localStorage},{clock:()=>moment});
  const input=row('ops-health-file');
  return {data,row,async open(value){
    const raw=JSON.stringify(value);
    input.files=[{size:Buffer.byteLength(raw),text:async()=>raw}];
    await input.events.change();
  }};
}

test('the exact CLI no-receipt files show an undated file notice and never replace imported evidence',async()=>{
  const p=setup();
  const message=p.row('ops-health-message');
  const automatic=p.row('ops-health-scheduled'),provided=p.row('ops-health-provided');
  await p.open(missing('provided'));
  assert.match(message.textContent,/^지정 파일 실행 기록: 파일에 기록 없음/);
  assert.match(message.textContent,/PC의 현재 상태는 확인하지 않습니다/);
  assert.doesNotMatch(message.textContent,/\d|KST|시세 조회 실패|현재 기록 없음/);
  assert.equal(provided.dataset.healthState,'');
  assert.equal(p.data.size,0);

  await p.open(watched);
  const original=automatic.textContent,entries=[...p.data];
  assert.match(original,/요청 2종목 \/ 의견 2종목/);
  await p.open(missing('scheduled'));
  assert.match(message.textContent,/^자동 점검 기록: 파일에 기록 없음/);
  assert.match(message.textContent,/기존 기록은 그대로/);
  assert.equal(automatic.textContent,original);
  assert.equal(automatic.dataset.healthState,'watched');
  assert.deepEqual([...p.data],entries);

  // A file notice must not accidentally acquire a timestamped receipt shape.
  const invalid={...missing('scheduled'),finishedAt:watched.finishedAt};
  await p.open(invalid);
  assert.match(message.textContent,/불러오지 못했습니다/);
  assert.equal(automatic.textContent,original);
  assert.deepEqual([...p.data],entries);
  assert.throws(()=>parseKrxHealth(missing('scheduled'),{now:moment}),/상태 JSON 형식/);
});
