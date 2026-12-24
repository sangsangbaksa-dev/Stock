import test from 'node:test';
import assert from 'node:assert/strict';
import {underwater,underwaterSentence} from '../public/krx-underwater.js';

const p=(day,value)=>({t:`2026-12-0${day}T06:00:00Z`,value});

test('고점 대비 낙폭을 이어 붙이고 가장 깊은 지점과 회복 시점을 찾는다', () => {
  const view=underwater([p(1,100),p(2,90),p(3,80),p(4,100),p(5,110),p(6,99)]);
  assert.deepEqual(view.series.map(s=>Math.round(s.ddPct*10)/10),[0,-10,-20,0,0,-10]);
  assert.equal(Math.round(view.worst.ddPct),-20);
  assert.equal(view.worst.at,p(3).t);
  assert.equal(view.worst.peakAt,p(1).t);
  assert.equal(view.worst.recoveredAt,p(4).t);
  assert.equal(view.longest.marks,2);
  assert.equal(view.longest.recoveredAt,p(4).t);
  assert.equal(view.current.underwater,true);
  assert.equal(view.current.peakAt,p(5).t);
  assert.equal(view.belowShare,3/6);
});

test('회복하지 못한 낙폭과 진행 중인 구간을 그대로 둔다', () => {
  const view=underwater([p(1,100),p(2,95),p(3,97),p(4,94)]);
  assert.equal(view.worst.recoveredAt,null);
  assert.equal(view.longest.marks,3);
  assert.equal(view.longest.recoveredAt,null);
  const text=underwaterSentence(view,t=>t.slice(5,10));
  assert.match(text,/미회복/);
  assert.match(text,/진행 중/);
});

test('값이 비었거나 0 이하인 기록은 빼고 센다', () => {
  const view=underwater([p(1,100),{t:p(2).t,value:null},p(3,0),p(4,101)]);
  assert.equal(view.skipped,2);
  assert.equal(view.worst,null);
  assert.equal(view.current.underwater,false);
  assert.match(underwaterSentence(view,t=>t),/내려간 적 없음.*뺀 기록 2건/);
});

test('기록이 두 개 미만이면 계산하지 않는다', () => {
  assert.equal(underwater([p(1,100)]),null);
  assert.equal(underwater(null),null);
  assert.match(underwaterSentence(null),/두 번 이상/);
});

test('a dip too small to print is not shown as 0% below the peak',()=>{
  const view=underwater([{t:'2026-12-01T06:30:00Z',value:1e7},{t:'2026-12-02T06:30:00Z',value:1e7-100}]);
  const text=underwaterSentence(view,()=>'12.02');
  assert.doesNotMatch(text,/[^.\d]0%/);
  assert.match(text,/고점과 거의 같음/);
});
