import test from 'node:test';
import assert from 'node:assert/strict';
import {dayGrid,dayGridSentence,dayChangeText} from '../public/krx-day-grid.js';

// 한국시간 15:30 마감 = UTC 06:30
const close=(day,value,hour='06:30')=>({t:`${day}T${hour}:00Z`,value});

test('uses the last valuation of each KST day and compares with the previous recorded day', () => {
  const view=dayGrid([
    close('2026-12-07',100),
    close('2026-12-08',101,'01:00'), close('2026-12-08',102),
    close('2026-12-09',96.9),
  ]);
  assert.equal(view.days,3);
  const [mon,tue,wed]=view.weeks[0].cells;
  assert.equal(mon.changePct,null);
  assert.equal(mon.tone,'none');
  assert.ok(Math.abs(tue.changePct-2)<1e-9);
  assert.equal(tue.tone,'up');
  assert.ok(Math.abs(wed.changePct+5)<1e-9);
  assert.equal(wed.tone,'down');
  assert.equal(wed.level,4);
  assert.equal(view.weeks[0].cells[3],null);
  assert.equal(view.up,1);
  assert.equal(view.down,1);
});

test('a late-evening UTC point belongs to the next KST day', () => {
  // 2026-12-08 16:00 UTC = 2026-12-09 01:00 KST
  const view=dayGrid([close('2026-12-08',100),{t:'2026-12-08T16:00:00Z',value:101}]);
  assert.equal(view.days,2);
  assert.equal(view.weeks[0].cells[2].day,'2026-12-09');
});

test('weekend records do not create cells and weeks wrap on Monday', () => {
  const view=dayGrid([close('2026-12-04',100),close('2026-12-05',100),close('2026-12-07',99)]);
  assert.equal(view.weekend,1);
  assert.equal(view.weeks.length,2);
  assert.equal(view.weeks[0].cells[4].day,'2026-12-04');
  assert.equal(view.weeks[1].cells[0].day,'2026-12-07');
  assert.ok(Math.abs(view.weeks[1].cells[0].changePct+1)<1e-9);
});

test('the visible window still compares its first day with the day before it', () => {
  const view=dayGrid([close('2026-12-07',100),close('2026-12-08',110)],Date.parse('2026-12-08T00:00:00Z'));
  assert.equal(view.days,1);
  assert.ok(Math.abs(view.weeks[0].cells[1].changePct-10)<1e-9);
});

test('broken values are counted and the sentence stays honest', () => {
  const view=dayGrid([close('2026-12-07',100),{t:'bad',value:1},close('2026-12-08',0),close('2026-12-08',100,'07:00')]);
  assert.equal(view.skipped,2);
  assert.equal(view.flat,1);
  assert.match(dayGridSentence(view,d=>d.slice(5)),/보합 1.*뺀 기록 2건/);
  assert.doesNotMatch(dayGridSentence(view,d=>d),/가장 좋았던/);
});

test('empty and single-day inputs', () => {
  assert.equal(dayGrid([]),null);
  assert.equal(dayGrid(null),null);
  assert.match(dayGridSentence(null),/쌓이면/);
  assert.match(dayGridSentence(dayGrid([close('2026-12-07',100)])),/하루뿐/);
  assert.equal(dayChangeText(-1.234),'−1.23%');
  assert.equal(dayChangeText(null),'비교할 전날 기록 없음');
});

test('known KRX holidays do not become daily exchange cells; missing session comparisons are labeled',()=>{
  const view=dayGrid([close('2026-12-21',100),close('2026-12-24',90),close('2026-12-25',50),close('2026-12-28',99)]);
  assert.equal(view.holidays,1);
  assert.equal(view.days,3);
  const thursday=view.weeks[0].cells[3],monday=view.weeks[1].cells[0];
  assert.equal(thursday.changePct,null);
  assert.equal(thursday.missingPrevious,true);
  assert.equal(view.weeks[0].cells[4],null);
  assert.ok(Math.abs(monday.changePct-10)<1e-9);
  assert.match(dayGridSentence(view,d=>d),/휴장일 기록 1일/);
  assert.match(dayGridSentence(view,d=>d),/직전 거래일 기록 없음 1일/);
});
