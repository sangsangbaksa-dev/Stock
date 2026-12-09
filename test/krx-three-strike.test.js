import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionMemory,scoredDecisions,threeStrike} from '../public/krx-three-strike.js';

const scored=(symbol,decision,exitDay,netBps,entryDay='2026-11-02')=>({symbol,decision,
  nextSessionOpen:{state:'scored',entryDay,exitDay,netBps}});
const rounds=rows=>[{checkedAt:'2026-11-01T09:30:00+09:00',rows}];

test('only scored rows with valid days count, ordered by exit day',()=>{
  const list=scoredDecisions(rounds([
    scored('005930','change','2026-11-10',-5),
    {symbol:'000660',decision:'change',nextSessionOpen:{state:'pending'}},
    scored('035420','hold','2026-11-05',12),
    scored('068270','change','bad-day',-50),
    scored('000270','change','2026-11-09',Number.NaN),
  ]));
  assert.deepEqual(list.map(d=>d.symbol),['035420','005930']);
  assert.throws(()=>scoredDecisions(null),/rounds/);
});

test('three trailing net losses enter safety mode and a non-negative result clears it',()=>{
  const losing=[scored('A00001','change','2026-11-03',8),scored('A00002','change','2026-11-04',-3),
    scored('A00003','hold','2026-11-05',-1),scored('A00004','change','2026-11-06',-20)];
  const safe=threeStrike(rounds(losing));
  assert.equal(safe.state,'safety');
  assert.equal(safe.streak,3);
  assert.equal(safe.scored,4);
  assert.equal(safe.recent[0].symbol,'A00004');
  assert.equal(threeStrike(rounds(losing.slice(0,3))).state,'watch');
  assert.equal(threeStrike(rounds([...losing,scored('A00005','hold','2026-11-07',0)])).state,'normal');
  assert.equal(threeStrike([]).state,'no-data');
  assert.equal(threeStrike(rounds(losing),{limit:4}).state,'watch');
});

test('decision memory ranks the worst symbols first and writes a short lesson',()=>{
  const memory=decisionMemory(rounds([
    scored('005930','change','2026-11-03',-10),scored('005930','change','2026-11-08',-12),scored('005930','change','2026-11-12',5),
    scored('000660','change','2026-11-04',30),scored('000660','change','2026-11-09',22),
    scored('035420','hold','2026-11-05',-4),
  ]));
  assert.deepEqual(memory.map(m=>m.symbol),['005930','035420','000660']);
  assert.equal(memory[0].sumBps,-17);
  assert.match(memory[0].lesson,/엄격/);
  assert.match(memory[1].lesson,/유지 이유/);
  assert.match(memory[2].lesson,/우연/);
});
