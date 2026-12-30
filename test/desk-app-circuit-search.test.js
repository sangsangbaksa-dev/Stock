import test from 'node:test';
import assert from 'node:assert/strict';
import {circuitSearch,circuitView} from '../desk-app/web/circuit.js';

const at='2026-12-29T01:20:00Z';
const symbol=n=>String(n).padStart(6,'0');
const stock=n=>({name:'가상종목 '+n,symbol:symbol(n),price:12000,
  judgement:{at:'2026-12-28T01:20:00Z',action:'buy',reason:'지난 추천'}});
const rows=Array.from({length:40},(_,i)=>({
  ...stock(i+1),at,reference:false,action:i%4===0?'hold':'buy',modelAction:'buy',
  reason:i%4===0?'보류':'유지',modelReason:'ABC 추세',
  checks:[
    {key:'evidence',state:i%8===0?'hold':'pass',detail:i%8===0?'자료 미확인':'확인'},
    {key:'cost',state:i%4===0?'hold':i%4===1?'warn':'pass',detail:'비용 검토'},
    {key:'risk',state:i%16===0?'hold':'pass',detail:i%16===0?'당일 반대 거래':'검토'},
  ],
}));
const watch=Array.from({length:150},(_,i)=>stock(i+1));

test('150종목에서 회차 내 40종목만 판단으로 집계하고 이전 판단은 검색하지 않는다',()=>{
  const result=circuitSearch(rows,watch);
  assert.equal(result.watched,150);
  assert.equal(result.evaluated,40);
  assert.equal(result.counts.missing,110);
  assert.equal(result.list.length,40);
  assert.deepEqual(result.missing,[]);
  assert.equal(circuitSearch(rows,watch,'all','missing').missing.length,110);
  const old=circuitSearch(rows,watch,'all','all','지난 추천');
  assert.deepEqual([old.list,old.missing],[[],[]]);
});

test('미평가 종목의 현재 자료 상태를 구분하며 오늘 일봉은 완료 일봉에서 뺀다',()=>{
  const bars=Array.from({length:20},(_,i)=>({date:'2026-12-'+String(i+1).padStart(2,'0'),close:1000}));
  const latest=[{...stock(149),price:null},{...stock(150),bars:[...bars.slice(0,19),{date:'2026-12-29',close:900}]},
    {...stock(151),bars},null,stock(149),{symbol:'불명'},stock(1)];
  const result=circuitSearch(rows,latest,'all','missing');
  assert.equal(result.watched,4);
  assert.equal(result.evaluated,1);
  assert.deepEqual(result.list,[]);
  assert.deepEqual(result.missing.map(r=>r[2]),['현재 시세 미확인','완료 일봉 20개 미만','개별 사유 미확인']);
  for(const key of ['history','quote','other'])assert.equal(circuitSearch(rows,latest,'all',key).missing.length,1);
  assert.equal(circuitSearch(rows,latest,'all','all',' 000150 ').missing[0][1],'000150');
  assert.equal(circuitSearch(rows,latest,'buy','all','000150').missing.length,0);
});

test('여러 검토에서 보류된 종목과 비용 주의를 구분하고 결과·사유·검색어를 함께 적용한다',()=>{
  const out=circuitSearch(rows,watch,'deferred','cost','당일 반대 거래');
  assert.equal(out.counts.all,10);
  assert.equal(out.counts.cost,10);
  assert.equal(out.counts.evidence,5);
  assert.equal(out.counts.risk,3);
  assert.equal(out.counts.warn,0);
  assert.deepEqual(out.list.map(r=>r.symbol),['000001','000017','000033']);
  assert.equal(circuitSearch(rows,watch,'buy','warn',' abc ').list.length,10);
  assert.equal(circuitSearch(rows,watch,'all','evidence','가상종목 1').list.length,2);
  assert.equal(circuitSearch(rows,watch,'all','all','<script>').list.length,0);
});

test('회차 갱신·오류·연결 단절 시 이전 미평가 목록까지 제거한다',()=>{
  const snapshot={now:at,analysis:{at},circuit:{state:'ok',at,paper:false,reference:false,rows}};
  assert.equal(circuitView(snapshot,'online').state,'ok');
  for(const [state,link] of [['running','online'],['error','online'],['ok','offline'],['ok','session']]){
    const view=circuitView({...snapshot,circuit:{...snapshot.circuit,state}},link);
    const result=circuitSearch(view.rows,watch,'all','missing');
    assert.equal(result.watched,0);
    assert.deepEqual([result.list,result.missing],[[],[]]);
  }
});
