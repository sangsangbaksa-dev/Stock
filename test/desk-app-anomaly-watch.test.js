import test from 'node:test';
import assert from 'node:assert/strict';
import {createAnomalyWatch} from '../desk-app/lib/anomaly-watch.js';
import {diagnose} from '../desk-app/lib/doctor.js';

const good={open:true,unknownOrder:false,storageError:false,inconsistent:false,lateCancel:false,assetJump:false,
  authError:false,accountError:false,accountAgeMs:0,stale:false,streamDown:false,authorized:true,watcherMissing:false,
  analysisRunning:false,analysisAgeMs:0,analysisFailed:false,missedHoldings:false};

test('정상일 때 진단 호출 없음 · 문제마다 코드만 한 번 전달 · 정상 60초 뒤 재발은 새 건',()=>{
  const calls=[],w=createAnomalyWatch((...args)=>{calls.push(args);return diagnose(...args);});
  const inspect=(time,patch={})=>w.inspect({...good,...patch},time);
  assert.deepEqual(inspect(0),[]);
  assert.equal(calls.length,0);
  const bad={unknownOrder:true,assetJump:true,debug:'private-sample'};
  assert.equal(inspect(1000,bad).length,2);
  assert.deepEqual(calls,[['order_unknown'],['asset_jump']]);
  assert.deepEqual(inspect(10000,bad),[]);
  assert.doesNotMatch(JSON.stringify(w.view()),/private-sample/);
  assert.equal(w.view().active[0].level,'urgent');
  inspect(12000);
  assert.ok(w.view().active.every(c=>c.confirming));
  assert.deepEqual(inspect(71000),[]);
  assert.ok(inspect(72000).every(c=>c.resolved));
  assert.equal(w.view().active.length,0);
  inspect(74000,{unknownOrder:true});
  assert.equal(calls.length,3);
});

test('일시 지연은 무시 · 장 종료 및 시계 역행은 복구 증거가 아니다',()=>{
  const w=createAnomalyWatch(),stale={...good,stale:true,watcherMissing:true};
  w.inspect(stale,1000);
  assert.deepEqual(w.inspect(stale,30999),[]);
  assert.equal(w.inspect(stale,31000).length,2);
  w.inspect(good,42000);
  w.inspect({...good,open:false,authorized:false},110000);
  assert.equal(w.view().active.length,2);
  w.inspect(good,111000);
  w.inspect(good,3000);
  assert.equal(w.inspect(good,62999).length,0);
  assert.equal(w.inspect(good,63000).length,2);
});

test('개별 조회 성공은 구독 복구 증거가 아니다. 정상 체결을 확인한 뒤 60초를 관찰한다',()=>{
  const w=createAnomalyWatch(),polling={...good,streamDown:true};
  w.inspect(polling,0);
  assert.deepEqual(w.inspect(polling,30000).map(e=>e.code),['stream']);
  w.inspect({...good,streamDown:null},120000);
  assert.equal(w.view().active[0].confirming,false);
  w.inspect(good,121000);
  assert.equal(w.view().active[0].confirming,true);
  assert.equal(w.inspect(good,181000)[0].resolved,true);
  w.inspect({...good,stale:true},182000);
  assert.deepEqual(w.inspect({...good,stale:true},212000).map(e=>e.code),['quotes']);
});

test('진단 실패가 주문 경로로 전파되지 않고 추가 요청도 반복하지 않는다',()=>{
  let n=0;
  const w=createAnomalyWatch(()=>{n++;throw Error('private-sample');});
  const s={...good,analysisRunning:true,analysisAgeMs:300000};
  w.inspect(s,0);
  w.inspect(s,5000);
  assert.equal(w.view().unavailable,true);
  assert.equal(n,1);
  assert.doesNotMatch(JSON.stringify(w.view()),/private-sample/);
});

test('누락·분석 실패·한도 아닌 실제 이상만 분류한다',()=>{
  const w=createAnomalyWatch();
  for(const [key,patch] of [
    ['sell_gap',{missedHoldings:true}],['storage',{storageError:true}],['kis_auth',{authError:true}],
    ['late_cancel',{lateCancel:true}],['cash_mismatch',{inconsistent:true}],['analysis_failed',{analysisFailed:true}]
  ]){
    const [event]=w.inspect({...good,...patch},2000);
    assert.equal(event.code,key);
    assert.ok(event.advice);
  }
  assert.throws(()=>diagnose('not-specified'));
});
