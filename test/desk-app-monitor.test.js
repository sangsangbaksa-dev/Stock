import test from 'node:test';
import assert from 'node:assert/strict';
import {monitorStatus} from '../desk-app/lib/export.js';

test('조회 파일의 최신 판단은 갱신 1분·분석 5분·동시호가 시작 중 가장 이른 시각까지', () => {
  const s = {mode:'live', now:'2026-12-29T00:00:00Z', analysis:{at:'2026-12-29T00:00:00Z'},
    market:{phase:'open',approvalUntil:'2026-12-29T06:20:00Z'},connection:{quotes:'stream'},stop:{active:false}};
  assert.equal(monitorStatus(s).validUntil,'2026-12-29T00:01:00.000Z');
  assert.equal(monitorStatus({...s,now:'2026-12-29T00:04:50Z'}).validUntil,'2026-12-29T00:05:00.000Z');
  assert.equal(monitorStatus({...s,market:{...s.market,approvalUntil:'2026-12-29T00:00:10Z'}}).validUntil,'2026-12-29T00:00:10.000Z');
  for (const patch of [{market:{phase:'closed'}},{mode:'demo'},{stop:{active:true}},{lock:'private'},
    {analysis:{at:null}},{analysis:{...s.analysis,reference:true}},{analysis:{...s.analysis,error:'private'}},
    {connection:{quotes:'poll'}},{connection:{quotes:'stale'}},{now:'2026-12-29T00:05:00Z'}]) {
    const m=monitorStatus({...s,...patch});
    assert.equal(m.validUntil,null);
    assert.ok(!JSON.stringify(m).includes('private'));
  }
});
