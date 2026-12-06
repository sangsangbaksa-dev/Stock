import test from 'node:test';
import assert from 'node:assert/strict';
import {startCommandForm} from '../public/commands.js';

const ids=['mode','until','note','save','download','status','publish','unlock-form','access-code','unlock',
  'connected','sync-status','version','refresh','lock','summary','live-mode','live-until','live-note',
  'pc-status','pc-detail','pc-export','last-read','read-state'];
const beforeMidnight=Date.parse('2026-12-05T14:59:00.000Z');
const revision='"synthetic-rev"', nextRevision='"synthetic-next"';
const shared={version:1,mode:'urgent-only',untilDate:'2026-12-05',note:'합성 메모'};
const turn=()=>new Promise(resolve=>setImmediate(resolve));

function commands(){
  class Element extends EventTarget {
    dataset={};
    reportValidity(){return true;}
  }
  const form=new Element(),controls=new Map(ids.map(id=>['command-'+id,new Element()]));
  const get=id=>controls.get('command-'+id);
  controls.set('desk-command-form',form);
  const doc=new EventTarget();
  doc.getElementById=id=>controls.get(id);
  doc.visibilityState='visible';
  let heartbeat,offline=false,expired=false,readRevision=revision,receiptRevision=revision,receiptHold=null;
  const calls=[];
  const win={localStorage:{getItem:()=>null},setInterval(fn){heartbeat=fn;},
    async fetch(path,{method,body}){
      assert.equal(method,'GET');
      assert.equal(body,undefined);
      calls.push(path);
      if(path==='/api/operator-command-receipt'){
        const value={currentRevision:receiptRevision,verifiedCurrent:receiptRevision===revision,
          lastApplied:{revision,receivedAt:'2026-12-05T14:54:00.000Z'}};
        if(receiptHold)await receiptHold;
        return Response.json(value);
      }
      assert.equal(path,'/api/operator-command');
      if(offline)throw new TypeError('synthetic unavailable');
      const command=readRevision===revision?shared:{...shared,mode:'observe-only',note:'다른 기기의 공유 명령'};
      return Response.json({role:'owner',command,revision:readRevision,
        updatedAt:'2026-12-05T14:50:00.000Z',effectiveMode:expired?'normal':command.mode,expired});
    }};
  startCommandForm(doc,win);
  return {get,form,calls,poll:()=>heartbeat(),linkDown:()=>{offline=true;},restore(){
    offline=false;expired=true;
  },receiptSays:value=>{receiptRevision=value;},readNew:()=>{readRevision=nextRevision;},
  delayReceipt(){
    let resume;
    receiptHold=new Promise(resolve=>{resume=resolve;});
    return ()=>{receiptHold=null;resume();};
  }};
}

test('offline KST expiry stays a saved earlier restriction, not current shared or PC state',async t=>{
  let now=beforeMidnight;
  t.mock.method(Date,'now',()=>now);
  const p=commands();
  await turn();
  const readTime=p.get('last-read').textContent;
  assert.match(readTime,/마지막 공유본 읽기: .*KST/);
  assert.equal(p.get('live-mode').textContent,'긴급만 허용');
  assert.match(p.get('pc-detail').textContent,/확인한 공유본 버전의 마지막 PC 반영 보고/);

  p.get('note').value='합성 미저장 편집본';
  p.form.dispatchEvent(new Event('input'));
  now+=120000;
  p.linkDown();
  await p.poll();
  assert.equal(p.get('last-read').textContent,readTime);
  assert.match(p.get('read-state').textContent,/공유 상태 재확인 실패.*이전 기록 표시 중.*종료일이 지났습니다/);
  assert.equal(p.get('live-mode').textContent,'이전 제한: 긴급만 허용 · 종료일 경과');
  assert.equal(p.get('live-until').textContent,'2026-12-05');
  assert.match(p.get('pc-detail').textContent,/현재 PC 적용 상태는 확인되지 않았습니다/);
  assert.equal(p.get('note').value,'합성 미저장 편집본');

  now+=120000;
  p.restore();
  await p.poll();
  await turn();
  assert.notEqual(p.get('last-read').textContent,readTime);
  assert.equal(p.get('read-state').textContent,'');
  assert.match(p.get('live-mode').textContent,/이전 제한.*종료일 경과/);
  assert.match(p.get('pc-detail').textContent,/현재 PC 적용 상태는 확인되지 않았습니다/);
  assert.equal(p.get('note').value,'합성 미저장 편집본');
  assert.equal(p.calls.filter(path=>path==='/api/operator-command').length,3);
});

test('a transient read failure before the end marks the same shared record as last checked',async t=>{
  let now=beforeMidnight-3600000;
  t.mock.method(Date,'now',()=>now);
  const p=commands();
  await turn();
  const readTime=p.get('last-read').textContent;
  now+=60000;
  p.linkDown();
  await p.poll();
  assert.equal(p.get('last-read').textContent,readTime);
  assert.match(p.get('live-mode').textContent,/^마지막 확인: 긴급만 허용$/);
  assert.doesNotMatch(p.get('live-mode').textContent,/종료일 경과/);
});

test('a known PC-receipt/shared revision mismatch holds export until both reads agree',async t=>{
  let now=beforeMidnight-4*60000;
  t.mock.method(Date,'now',()=>now);
  const p=commands();
  await turn();
  assert.equal(p.get('live-mode').textContent,'긴급만 허용');
  assert.match(p.get('version').textContent,/^공유본 저장: /);
  assert.equal(p.get('pc-export').disabled,false);
  p.get('note').value='편집 중인 합성 메모';
  p.form.dispatchEvent(new Event('input'));

  p.receiptSays(nextRevision);
  now+=60000;
  await p.poll();await turn();
  assert.equal(p.get('live-mode').textContent,'마지막 확인: 긴급만 허용');
  assert.match(p.get('version').textContent,/^마지막 확인본 저장: /);
  assert.match(p.get('read-state').textContent,/다른 공유본 버전.*마지막 확인본/);
  assert.match(p.get('pc-detail').textContent,/현재 PC 적용 상태는 확인되지 않았습니다.*"synthetic-rev"/);
  assert.equal(p.get('pc-export').disabled,true);
  assert.equal(p.get('note').value,'편집 중인 합성 메모');
  const before=p.calls.length;
  p.get('pc-export').dispatchEvent(new Event('click'));
  await turn();
  assert.equal(p.calls.length,before,'even a directly dispatched UI click must not request an export');

  p.readNew();
  const resume=p.delayReceipt();
  now+=60000;
  await p.poll();await turn();
  assert.equal(p.get('live-mode').textContent,'마지막 확인: 시세 관찰만');
  assert.equal(p.get('pc-export').disabled,true);
  resume();
  await turn();
  assert.equal(p.get('live-mode').textContent,'시세 관찰만');
  assert.match(p.get('version').textContent,/^공유본 저장: /);
  assert.equal(p.get('read-state').textContent,'');
  assert.equal(p.get('pc-export').disabled,false);
  assert.equal(p.get('note').value,'편집 중인 합성 메모');
  assert.match(p.get('pc-detail').textContent,/현재 PC 적용 상태는 확인되지 않았습니다.*"synthetic-rev"/);
});

test('a receipt reporting no shared command cannot certify the still displayed owner revision',async t=>{
  let now=beforeMidnight-4*60000;
  t.mock.method(Date,'now',()=>now);
  const p=commands();
  await turn();
  p.receiptSays(null);
  now+=60000;
  await p.poll();await turn();
  assert.match(p.get('read-state').textContent,/다른 공유본 버전/);
  assert.match(p.get('live-mode').textContent,/^마지막 확인/);
  assert.equal(p.get('pc-export').disabled,true);
});

test('operator instructions distinguish web save, scheduled retrieval and request inclusion',async()=>{
  const {readFile}=await import('node:fs/promises');
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  const section=html.slice(html.indexOf('id="commands-handoff-title"'),html.indexOf('data-desk-view="account"'));
  assert.match(section,/웹에 저장[\s\S]*운영 PC가 읽기[\s\S]*Claude 요청에 반영/);
  assert.match(section,/저장만으로 즉시 실행되지는 않습니다/);
  assert.match(section,/웹에 표시된 마지막 PC 반영 보고는 이 수동 경로의 결과/);
  const source=await readFile(new URL('../public/commands.js',import.meta.url),'utf8');
  assert.match(source,/웹에 공유 저장했습니다. 운영 PC의 조회와 Claude 반영은 별도입니다/);
});
