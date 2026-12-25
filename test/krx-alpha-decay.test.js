import test from 'node:test';
import assert from 'node:assert/strict';
import {alphaDecay,auditSamples} from '../public/krx-alpha-decay.js';

const sample=(entryDay,netBps)=>({entryDay,exitDay:entryDay,netBps});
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
  assert.deepEqual(auditSamples(audit),[{symbol:'005930',decision:'change',entryDay:'2025-02-03',netBps:12,unverifiedWindow:true},{unverifiedWindow:true}]);
  assert.throws(()=>auditSamples({}),/kr:audit/);
});

test('twenty stocks exposed to one shared market window on each side cannot support an inference',()=>{
 const rounds=['2024-12-20','2025-02-03'].map((entryDay,j)=>({checkedAt:(j?'2025-01-31':'2024-12-19')+'T00:00:00Z',rows:Array.from({length:20},(_,i)=>({symbol:String(900001+i),decision:'change',nextSessionOpen:{state:'scored',entryDay,exitDay:j?'2025-02-07':'2024-12-24',netBps:(j?0:100)+(i%5-2)}}))}));
 const result=alphaDecay(auditSamples({rounds}),{cutoff:'2025-01-31'});
 assert.equal(result.before.n,20);assert.equal(result.after.n,20);
 assert.equal(result.before.windows,1);assert.equal(result.after.windows,1);
 assert.equal(result.verdict,'insufficient');assert.equal(result.z,undefined);
});
test('transitive overlaps, crossing-cutoff outcomes and legacy exit-less samples stay explicit',()=>{
 const rows=[{entryDay:'2024-12-01',exitDay:'2024-12-03',netBps:10},
 {entryDay:'2024-12-03',exitDay:'2024-12-06',netBps:20},
 {entryDay:'2024-12-06',exitDay:'2025-02-01',netBps:99},
 {entryDay:'2025-02-02',exitDay:'2025-02-03',netBps:1},
 {entryDay:'2025-02-09',netBps:30}];
 const out=alphaDecay(rows,{cutoff:'2025-01-31',minEach:2});
 assert.equal(out.before.n,2);assert.equal(out.before.windows,1);assert.equal(out.before.windowMeanBps,15);
 assert.equal(out.crossingExcluded,1);assert.equal(out.unverifiedWindows,1);
 assert.equal(out.after.n,2);assert.equal(out.after.windows,1);assert.equal(out.verdict,'insufficient');
 assert.throws(()=>alphaDecay([],{cutoff:'2025-02-30'}),/기준일/);
});
