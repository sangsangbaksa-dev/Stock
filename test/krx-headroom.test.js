import test from 'node:test';
import assert from 'node:assert/strict';
import {exposureHeadroom,krxCaps} from '../public/krx-headroom.js';
import {validateKrxAllocation} from '../public/krx-result.js';
import {desktopState} from '../public/desktop.js';

const row=(symbol,sector,currentBps,targetBps=currentBps,extra={})=>({symbol,name:symbol,sector,currentBps,targetBps,...extra});

test('업종별 현재·목표 비중과 30% 한도 여유를 합산한다', () => {
  const result=exposureHeadroom([
    row('005930','반도체',1800,2000),
    row('000660','반도체',800,600),
    row('035420','인터넷',1200),
    row('068270','바이오',0),
  ]);
  assert.equal(result.complete,true);
  assert.equal(result.changed,true);
  assert.deepEqual(result.groups.map(g=>[g.label,g.currentBps,g.targetBps,g.headroomBps,g.status]),
    [['반도체',2600,2600,400,'near'],['인터넷',1200,1200,1800,'ok']]);
  assert.deepEqual(result.cash,{currentBps:6200,targetBps:6200,floorBps:krxCaps.cashBps,status:'ok'});
  assert.deepEqual(result.holdings,{current:3,target:3,limit:10,status:'ok'});
  assert.equal(result.tightest.label,'반도체');
});

test('검증기와 같은 업종 묶음을 쓴다: 공급자 코드가 같으면 다른 이름도 한 업종이다', () => {
  const kind={sectorSource:'KRX KIND',sectorCode:'G2510'};
  const rows=[row('005380','자동차',1600,1600,kind),row('000270','자동차 부품',1600,1600,kind)];
  const result=exposureHeadroom(rows);
  assert.equal(result.groups.length,1);
  assert.equal(result.groups[0].currentBps,3200);
  assert.equal(result.groups[0].status,'over');
  // 화면에서 넘침으로 보이는 묶음은 검증기도 확대를 거부한다.
  assert.throws(()=>validateKrxAllocation([row('005380','자동차',1600,1700,kind),row('000270','자동차 부품',1600,1600,kind)]));
});

test('업종을 모르는 보유는 한도 여유를 계산하지 않고 따로 표시한다', () => {
  const result=exposureHeadroom([row('005930','',1000),row('035720','인터넷',500)]);
  const unknown=result.groups.find(g=>!g.known);
  assert.equal(unknown.label,'업종 미확인');
  assert.equal(unknown.status,'unknown');
  assert.equal(result.tightest,unknown);
});

test('현금 20% 하한에 가까우면 경고하고 넘으면 초과로 표시한다', () => {
  const near=exposureHeadroom([row('A00001','가',2900),row('A00002','나',2900),row('A00003','다',1800,2300)]);
  assert.equal(near.cash.targetBps,1900);
  assert.equal(near.cash.status,'over');
  const ok=exposureHeadroom([row('A00001','가',2900),row('A00002','나',2900),row('A00003','다',1800)]);
  assert.equal(ok.cash.currentBps,2400);
  assert.equal(ok.cash.status,'near');
});

test('비중이 비었거나 형식이 틀리면 숨기거나 불완전으로 돌려준다', () => {
  assert.equal(exposureHeadroom([]),null);
  assert.equal(exposureHeadroom(undefined),null);
  assert.equal(exposureHeadroom([row('005930','반도체',0)]),null);
  assert.deepEqual(exposureHeadroom([row('005930','반도체',null)]),{complete:false});
  assert.deepEqual(exposureHeadroom([row('005930','반도체',12000)]),{complete:false});
  assert.deepEqual(exposureHeadroom([row('005930','반도체',100,1.5)]),{complete:false});
});

test('종목 하나가 30%를 넘으면 그 종목을 초과로 표시한다', () => {
  const result=exposureHeadroom([row('005930','반도체',3100,2800)]);
  assert.equal(result.groups[0].members[0].status,'over');
  assert.equal(result.groups[0].status,'over');
});

test('현물 보유 합계가 100%를 넘는 변경 없는 기록도 거부하고 음수 현금은 만들지 않는다',()=>{
  const make=weights=>weights.map((w,i)=>row(String(900001+i),'합성-'+i,w));
  const at100=make([3000,3000,3000,1000]);
  assert.doesNotThrow(()=>validateKrxAllocation(at100));
  assert.equal(exposureHeadroom(at100).cash.currentBps,0);
  for(const weights of [[3000,3000,3000,1001],[3000,3000,3000,3000]]){
    const rows=make(weights);
    assert.throws(()=>validateKrxAllocation(rows),/100%/);
    assert.deepEqual(exposureHeadroom(rows),{complete:false,reason:'weight-total'});
    const input={version:1,market:'KRX',state:'complete',checkedAt:'2026-12-24T00:32:00.000Z',rows:rows.map(({targetBps,...r})=>({...r,route:'skip'}))};
    assert.throws(()=>desktopState(input),/100%/);
    const unverified=desktopState({...input,observationOnly:true,engine:'local-rules'});
    assert.deepEqual(exposureHeadroom(unverified.snapshot.publication.routing),{complete:false,reason:'weight-total'});
  }
  const unknown=make([3000,null]);
  assert.doesNotThrow(()=>validateKrxAllocation(unknown));
  assert.deepEqual(exposureHeadroom(unknown),{complete:false});
  assert.throws(()=>validateKrxAllocation(make([3000,3000,3000,3000,null])),/100%/);
});
