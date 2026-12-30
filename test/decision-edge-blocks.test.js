import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionEdge} from '../public/krx-quant-stats.js';

const row=(symbol,entryDay,exitDay,netBps,decision='change')=>({symbol,decision,nextSessionOpen:{state:'scored',entryDay,exitDay,netBps}});
const analyze=rows=>decisionEdge(rows.map((r,i)=>({checkedAt:new Date(Date.UTC(2025,11,1,0,0,i)).toISOString(),rows:[r]})));

test('two positive market days across ten holdings do not constitute twenty inference units',()=>{
  const days=['2026-12-01','2026-12-02'];
  const rows=days.flatMap(d=>Array.from({length:10},(_,i)=>row(String(100000+i),d,d,40+i)));
  const result=analyze(rows);
  assert.equal(result.all.n,20);
  assert.equal(result.all.meanBps,44.5);
  assert.equal(result.all.blockCount,2);
  assert.equal(result.all.pValue,0.25);
  assert.equal(result.verdict,'insufficient-sample');
  assert.deepEqual(analyze([...rows].reverse()),result);
});

test('inclusive and transitive overlaps form one window but an entirely separate one is equally weighted',()=>{
  const result=analyze([
    row('900001','2026-11-02','2026-11-04',100),
    row('900002','2026-11-04','2026-11-06',100),
    row('900003','2026-11-05','2026-11-09',100,'hold'),
    row('900004','2026-11-10','2026-11-11',-120),
  ]);
  assert.equal(result.all.n,4);
  assert.equal(result.all.meanBps,45);
  assert.equal(result.all.blockCount,2);
  assert.equal(result.all.blockMeanBps,-10);
  assert.equal(result.change.blockCount,2);
  assert.equal(result.hold.blockCount,1);
  assert.equal(result.verdict,'insufficient-sample');
});

test('twenty separate positive windows retain paper evidence; malformed dates are not windows',()=>{
  const rows=Array.from({length:20},(_,i)=>{
    const d=new Date(Date.UTC(2026,0,5+i*7)).toISOString().slice(0,10);
    return row('900001',d,d,10+(i%5));
  });
  const invalid=[row('900001','2026-02-30','2026-03-02',1000),row('900001','2026-01-20','2026-01-19',1000)];
  const result=analyze(rows);
  assert.equal(result.all.n,20);
  assert.equal(result.all.blockCount,20);
  assert.equal(result.verdict,'edge-observed');
  assert.deepEqual(result,analyze([...rows].reverse()));
});

test('audit conflict or impossible decision timestamp blocks inference even with twenty positive windows',()=>{
 const rounds=Array.from({length:20},(_,i)=>{
  const at=new Date(Date.UTC(2025,0,1+i*7)),entry=new Date(+at+864e5).toISOString().slice(0,10);
  return {checkedAt:at.toISOString(),rows:[row(String(900001+i),entry,entry,50)]};
 });
 assert.equal(decisionEdge(rounds).verdict,'edge-observed');
 const good=rounds[0],other={...good,rows:[{...good.rows[0],nextSessionOpen:{...good.rows[0].nextSessionOpen,netBps:-1000}}]};
 const a=decisionEdge([...rounds,other]),b=decisionEdge([other,...rounds]);
 assert.deepEqual(a,b);assert.equal(a.verdict,'unreadable');assert.equal(a.conflicts,1);assert.equal(a.all.pValue,null);
 const marker={...good,rows:[{...good.rows[0],nextSessionOpen:{state:'unscored',code:'conflicting-decision-records'}}]};
 assert.equal(decisionEdge([...rounds,marker]).verdict,'unreadable');
 assert.equal(decisionEdge(rounds,{evidenceAsOf:'2024-12-31T00:00:00Z'}).verdict,'unreadable');
 const repeated=decisionEdge([...rounds,good]);assert.equal(repeated.duplicates,1);assert.equal(repeated.all.n,20);
});
