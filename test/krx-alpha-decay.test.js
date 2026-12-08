import test from 'node:test';
import assert from 'node:assert/strict';
import {alphaDecay,auditSamples} from '../public/krx-alpha-decay.js';

const sample=(entryDay,netBps)=>({entryDay,netBps});
const series=(prefix,n,base)=>Array.from({length:n},(_,i)=>sample(`${prefix}-${String(1+i%28).padStart(2,'0')}`,base+(i%5-2)*10));

test('a large pre-cutoff edge that vanishes afterwards is flagged',()=>{
  const out=alphaDecay([...series('2024-03',30,80),...series('2025-09',30,-5)],{cutoff:'2025-01-31'});
  assert.equal(out.verdict,'memorization-suspect');
  assert.ok(out.decayBps<0&&out.z<=-2);
});

test('an edge that persists after the cutoff is reported without claiming significance',()=>{
  const out=alphaDecay([...series('2024-03',30,40),...series('2025-09',30,38)],{cutoff:'2025-01-31'});
  assert.equal(out.verdict,'edge-persists');
});

test('too few scored decisions on either side stay insufficient',()=>{
  const out=alphaDecay([...series('2024-03',30,80),...series('2025-09',5,-5)],{cutoff:'2025-01-31'});
  assert.equal(out.verdict,'insufficient');
  assert.throws(()=>alphaDecay([],{cutoff:'2025/01/31'}),/기준일/);
});

test('audit samples read only scored rows from kr:audit output',()=>{
  const audit={rounds:[{rows:[
    {symbol:'005930',decision:'change',nextSessionOpen:{state:'scored',entryDay:'2025-02-03',netBps:12}},
    {symbol:'000660',decision:'hold',nextSessionOpen:{state:'pending'}},
    {symbol:'035420',decision:'change',nextSessionOpen:{state:'scored',netBps:4}},
  ]}]};
  assert.deepEqual(auditSamples(audit),[{symbol:'005930',decision:'change',entryDay:'2025-02-03',netBps:12}]);
  assert.throws(()=>auditSamples({}),/kr:audit/);
});
