import test from 'node:test';
import assert from 'node:assert/strict';
import {studyEdge} from '../desk-app/lib/edge-study.js';
import {riskPath, initialHold, auditRule, auditSample, auditFirstHalf2026, auditContinuation, rollingPeriods, summarizeStarts} from '../tools/desk-edge-audit.mjs';

const capital = 10000000;

test('월별 시작은 2017~2025에서 완전한 12·36개월을 모두 포함하고 임의 기간을 받지 않는다', () => {
  for (const [months,count,last] of [[12,97,'2025'],[36,73,'2023']]) {
    const windows = rollingPeriods(months);
    assert.equal(windows.length,count);
    assert.equal(windows[0].start,'2017-01-01');
    assert.deepEqual(windows.at(-1), {start:last+'-01-01', before:'2026-01-01'});
    assert.equal(new Set(windows.map(w => w.start)).size, count);
    for(const {start,before} of windows) {
      assert.equal(Number(before.slice(0,4)) - Number(start.slice(0,4)),months / 12);
      assert.equal(start.slice(5),before.slice(5));
    }
  }
  assert.throws(() => rollingPeriods(24),/고정/);
});

test('원금 대비 1원 손실도 반올림 전 분류하고 최저 수익률과 최대 낙폭을 분리한다', () => {
  const rows = [0, 100000, -1, -500000].map((pnl,i) => ({start:'2020-0' + (i+1) + '-01',
    endingKrw:capital+pnl,stressEndingKrw:capital+pnl-10,drawdownPct:i === 1 ? 12 : 6}));
  assert.deepEqual(summarizeStarts(rows), {losses:2,stressLosses:3,medianPct:0,worstPct:-5,
    worstStart:'2020-04',maxDrawdownPct:12});
  assert.equal(summarizeStarts(rows.slice(1)).losses,2);
  assert.throws(() => summarizeStarts([]));
});

test('고정 표본 검산은 합성 자료나 변경본을 문서와 같은 자료로 인정하지 않는다', () => {
  const blank = Object.fromEntries(['005930','005380','015760','028260','090430','012330','000660','032830'].map(s => [s,[]]));
  assert.throws(() => auditSample({series:blank, sessions:[]}), /표본/);
  assert.throws(() => auditSample({sessions:[]}), /표본/);
  assert.throws(() => auditFirstHalf2026({series:blank, sessions:[]}), /표본/);
  assert.throws(() => auditFirstHalf2026({sessions:[]}), /표본/);
});

test('반기 첫 시가가 종목 예산보다 크면 초기 보유 비교에 소수점 주식을 넣지 않는다',()=>{
  const high=[{close:650000,volume:1},{open:651000,close:2650000,volume:1}];
  const other=[{close:49000,volume:1},{open:50000,close:50000,volume:1}];
  const half=initialHold({a:high,b:other},1,1,500000);
  assert.equal(half.entries,1);
  assert.equal(half.base[0],capital-2700);
  assert.equal(half.stress[0],capital-5400);
  assert.deepEqual(half,initialHold({b:other},1,1,500000));
  assert.equal(initialHold({a:high,b:other},1,1,1000000).entries,2);
});

test('독립 후반과 연속 후반의 손익·진입 건수를 분리하고 미래 정보로 전반이 바뀌면 중단한다', () => {
  const day = (date, prior, guarded) => ({date, equities: {prior, guarded}});
  const early = {days:[day('2020-12-30', 7000000, 7200000)], fills:[]};
  const buy = {date:'2021-01-04',rule:'prior',side:'buy'};
  const late = {days:[day(buy.date, 7300000, 7400000)], fills:[buy, {...buy,rule:'guarded'}]};
  const whole = {days:[...early.days,day(buy.date, 5800000, 5300000)], fills:[buy]};
  assert.deepEqual(auditContinuation(early,late,whole), {
    prior:{openingKrw:7000000,continuedPnlKrw:-1200000,continuedBuys:1,restartPnlKrw:-2700000,restartBuys:1},
    guarded:{openingKrw:7200000,continuedPnlKrw:-1900000,continuedBuys:0,restartPnlKrw:-2600000,restartBuys:1}
  });
  assert.throws(() => auditContinuation(early,late,{...whole,days:early.days}), /후반/);
  assert.throws(() => auditContinuation(early,late,{...whole,fills:[{...buy,date:'2020-12-30'}]}), /전반/);
});

test('최대 낙폭과 연속 252거래일 계산은 첫 매수 전 원금·마지막 평가일을 포함한다', () => {
  const early = [9000000, 8000000, capital];
  assert.deepEqual(riskPath(early), {netPct:0, drawdownPct:20, worst252Pct:null, underwaterSessions:2});
  const path = [11000000, ...Array(250).fill(capital), 9500000];
  assert.equal(riskPath(path).worst252Pct, -5);
  assert.deepEqual(riskPath([...path, 8250000]), {
    netPct:-17.5, drawdownPct:25, worst252Pct:-25, underwaterSessions:252
  });
  assert.throws(() => riskPath([NaN]));
});

test('절반 예산 비교는 직전 종가와 갭을 반영하고 비용 두 배에도 수량을 유지한다', () => {
  const rows = [{open:100000, close:100000, volume:1}, {open:110000, close:110000, volume:1}];
  const r = initialHold({a:rows},1,1,500000);
  assert.equal(r.entries, 1);
  assert.equal(r.costKrw, 2640);
  assert.equal(r.base[0], capital - 2640);
  assert.equal(r.stress[0], capital - 5280);
  rows[0].close = 130000;
  assert.equal(initialHold({a:rows},1,1,500000).costKrw, 1980);
  rows[1].open = 0;
  assert.equal(initialHold({a:rows},1,1,500000).entries, 0);
});

test('원장 검산은 기본·비용 2배 일별 평가액, 체결 가격과 원 단위 비용 오류를 잡는다', () => {
  const sessions = [];
  for (let t = Date.UTC(2021,0,1); sessions.length < 340; t += 86400000) {
    const d = new Date(t);
    if (![0,6].includes(d.getUTCDay())) sessions.push(d.toISOString().slice(0,10));
  }
  const index = new Map(sessions.map((d,i) => [d,i]));
  const series = {'111111':sessions.map((date,i) => ({date, open:10001 + 15*i, close:10004 + 15*i, volume:1234}))};
  const report = studyEdge(series, {start:sessions[210], before:'2023-01-01', sessions,
    audit:true, monthly:true, sensitivity:true, synthetic:true});
  for (const key of [...Object.keys(report.strategies),'prior']) auditRule(key, report, index, series);
  assert.deepEqual(auditRule('passive',report,index,series).attribution,
    {positive:1, negative:0, largestShareOfGainsPct:100});
  assert.deepEqual(auditRule('cash',report,index,series).attribution,
    {positive:0, negative:0, largestShareOfGainsPct:null});
  for (const field of ['price','feeKrw','slippageKrw']) {
    const wrong = structuredClone(report);
    wrong.audit.fills.find(t => t.rule === 'passive')[field]++;
    assert.throws(() => auditRule('passive', wrong, index, series));
  }
  for (const field of ['equities','stressEquities']) {
    const wrong = structuredClone(report);
    wrong.audit.days[25][field].passive++;
    assert.throws(() => auditRule('passive', wrong, index, series));
  }
});
