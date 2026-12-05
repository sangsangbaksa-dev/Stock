import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateKrxPaperWeekExecutionProof as check,makeKrxPaperWeekExecutionProof as make} from '../lib/krx-paper-week-execution-proof.js';
import {syntheticKisCapture} from '../lib/krx-kis-capture.js';

const day='2024-12-04',at='2024-12-04T00:30:00.000Z',closeAt='2024-12-04T01:00:00.000Z';
const capturedAt='2024-12-04T01:00:05.000Z',symbol='999999',notAfter=new Date('2024-12-04T01:02:00.000Z');
const toBytes=d=>Object.fromEntries(Object.entries(d).map(([key,val])=>[key,Buffer.from(JSON.stringify(val)+'\n')]));
function sample(edit=()=>{}){
  const quote={open:1000,openVolume:41,close:1050,halted:false,corporateAction:false},frame={at,closeAt,quotes:{[symbol]:quote}};
  const shapes={
    trades:{version:1,kind:'synthetic-frame-print-and-mark',day,at,closeAt,capturedAt,rows:[{symbol,
      open:{kind:'single-matched-print',at,eventId:'fictional-match-001',price:1000,shares:41},
      close:{kind:'frame-close-mark',at:closeAt,eventId:'fictional-mark-002',price:1050}}]},
    halts:{version:1,kind:'synthetic-frame-halt-intervals',day,at,closeAt,capturedAt,rows:[{symbol,intervals:[{from:at,to:closeAt,state:'trading'}]}]},
    actions:{version:1,kind:'synthetic-session-corporate-actions',day,capturedAt,rows:[{symbol,sessionState:'confirmed-no-action'}]},
  };
  edit(shapes,quote,frame);
  return {source:'synthetic',day,frame,expectedSymbols:[symbol],artifacts:toBytes(shapes),notAfter};
}
const run=x=>check({...x,proof:make(x)});
test('matching exact print, close mark and separately complete status records support fixture validation only',()=>{
  const r=run(sample());
  assert.deepEqual(r.paperOpenSymbols,[symbol]);assert.equal(r.scope,'synthetic-frame-inputs-only');assert.equal(r.source,'synthetic');
  assert.equal(r.permitsActualCapture,false);assert.equal(r.actualFillsVerified,false);assert.equal(r.accountLiquidityVerified,false);
});
test('self-signed or relabeled fixtures cannot qualify actual capture; relabeling raw KIS candles as fixtures does not satisfy artifact schemas',()=>{
  const x=sample(),proof=make(x);
  for(const source of ['authorized-local-capture','operator-archive','live','operator-export']){
    assert.throws(()=>check({...x,proof,source}),source==='authorized-local-capture'?/unsupported-real/:/invalid-execution-source/);
    assert.throws(()=>make({...x,source}));
  }
  const other=Buffer.from(JSON.stringify(syntheticKisCapture())),artifacts={...x.artifacts,trades:other};
  const digests={...proof.digests,trades:createHash('sha256').update(other).digest('hex')};
  assert.throws(()=>check({...x,artifacts,proof:{...proof,digests}}),/coverage-mismatch/);
});
test('minute totals, displayed size, later price/volume or wrong price cannot masquerade as exact frame-open print',()=>{
  for(const fn of [(d,q)=>q.openVolume=3000,(d,q)=>q.open=999,
    d=>d.trades.rows[0].open.kind='minute-total',d=>d.trades.rows[0].open.kind='displayed-ask-size',
    d=>d.trades.rows[0].open.at='2024-12-04T00:30:01.000Z',d=>d.trades.rows[0].open.shares=0]){
    assert.throws(()=>run(sample(fn)),/frame-open/);
  }
});
test('close mark must match value/time, cannot reuse another event, and cannot arrive after evaluation cutoff',()=>{
  assert.throws(()=>run(sample((d,q)=>q.close=1060)),/close-mark/);
  assert.throws(()=>run(sample(d=>d.trades.rows[0].close.at=at)),/close-mark/);
  assert.throws(()=>run(sample(d=>d.trades.rows[0].close.eventId=d.trades.rows[0].open.eventId)),/duplicate/);
  for(const stamp of ['2024-12-04T00:59:59.999Z','2024-12-04T01:02:00.001Z'])
    assert.throws(()=>run(sample(d=>d.trades.capturedAt=stamp)),/coverage-mismatch/);
});
test('missing/cancelled/unknown sources are not silently converted to zero volume or all-clear risk',()=>{
  for(const fn of [d=>d.trades.rows=[],d=>d.halts.rows=[],d=>d.actions.rows=[],
    d=>d.trades.rows.push(d.trades.rows[0]),d=>d.actions.rows[0].symbol='666666']){
    assert.throws(()=>run(sample(fn)),/symbol-mismatch/);
  }
  assert.throws(()=>run(sample(d=>d.actions.rows[0].sessionState='unknown')),/corporate-action/);
  assert.throws(()=>run(sample(d=>d.actions.rows[0].sessionState='confirmed-action')),/status-mismatch/);
  assert.throws(()=>run(sample(d=>d.trades.rows[0].open.kind='cancelled-print')),/frame-open/);
  assert.throws(()=>run(sample(d=>d.halts.rows[0].intervals=[{from:at,to:'2024-12-04T00:45:00.000Z',state:'trading'},
    {from:'2024-12-04T00:45:00.001Z',to:closeAt,state:'trading'}])),/halt-coverage/);
});
test('a halt at any point conservatively blocks fill credit for the whole frame; corporate action blocks as well',()=>{
  const r=run(sample((d,q)=>{q.halted=true;d.halts.rows[0].intervals=[{from:at,to:'2024-12-04T00:45:00.000Z',state:'trading'},
    {from:'2024-12-04T00:45:00.000Z',to:closeAt,state:'halted'}];}));
  assert.deepEqual(r.paperOpenSymbols,[]);
  const action=run(sample((d,q)=>{q.corporateAction=true;d.actions.rows[0].sessionState='confirmed-action';}));
  assert.deepEqual(action.paperOpenSymbols,[]);
});
test('explicit lack of opening print and closing mark gives no fill basis without inventing a price; omissions are not proof of no print',()=>{
  const none=(d,q)=>{q.open=null;q.openVolume=0;q.close=null;d.trades.rows[0].open={kind:'confirmed-no-open-print',at};
    d.trades.rows[0].close={kind:'explicit-no-mark',at:closeAt};};
  assert.deepEqual(run(sample(none)).paperOpenSymbols,[]);
  assert.throws(()=>run(sample((d,q)=>{none(d,q);delete d.trades.rows[0].open;})),/invalid-synthetic-event/);
  assert.throws(()=>run(sample((d,q)=>{none(d,q);q.open=1000;})),/frame-open/);
});
test('each original byte stream and externally expected universe are required; dropping a symbol cannot make a good frame',()=>{
  const x=sample(),proof=make(x);
  assert.throws(()=>check({...x,proof,artifacts:{...x.artifacts,halts:Buffer.concat([x.artifacts.halts,Buffer.from('\n')])}}),/digest/);
  assert.throws(()=>check({...x,proof,expectedSymbols:[symbol,'333333']}),/symbol-mismatch/);
  assert.throws(()=>check({...x,proof,expectedSymbols:[symbol,symbol]}),/symbol-mismatch/);
  assert.throws(()=>check({...x,proof,day:'2024-12-05'}),/frame/);
  assert.throws(()=>check({...x,proof:{...proof,at:closeAt}}),/proof/);
});
