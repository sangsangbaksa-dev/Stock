import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionEdge} from '../public/krx-quant-stats.js';

const row=(symbol,entryDay,exitDay,netBps,decision='change')=>({symbol,decision,nextSessionOpen:{state:'scored',entryDay,exitDay,netBps}});
const analyze=rows=>decisionEdge([{rows}]);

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
    row('A','2026-11-02','2026-11-04',100),
    row('B','2026-11-04','2026-11-06',100),
    row('C','2026-11-05','2026-11-09',100,'hold'),
    row('D','2026-11-10','2026-11-11',-120),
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
    return row('A',d,d,10+(i%5));
  });
  const invalid=[row('A','2026-02-30','2026-03-02',1000),row('A','2026-01-20','2026-01-19',1000)];
  const result=analyze([...rows,...invalid]);
  assert.equal(result.all.n,20);
  assert.equal(result.all.blockCount,20);
  assert.equal(result.verdict,'edge-observed');
  assert.deepEqual(result,analyze([...rows].reverse()));
});
