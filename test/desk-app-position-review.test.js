import test from 'node:test';
import assert from 'node:assert/strict';
import {positionReview} from '../desk-app/web/position-review.js';
test('보유 종목 참고 신호는 완료 일봉과 손익을 구분한다',()=>{
 const day='2026-12-30',q={at:day+'T00:00:00Z',bars:Array.from({length:21},(_,i)=>({date:'2026-12-'+String(i+9).padStart(2,'0'),close:120-i,volume:10}))};
 const read=pnlKrw=>positionReview(q,{pnlKrw},day);
 assert.match(read(-1),/손절 검토/);assert.match(read(1),/익절 검토/);
 q.bars.push({date:day,close:999});assert.match(read(-1),/손절 검토/);
 q.bars.forEach((b,i)=>b.close=100+i);assert.match(read(1),/보유 근거/);
 q.bars[20].close=114; q.bars.slice(16).forEach(b=>b.volume=1);
 assert.match(read(1),/거래량 감소/);
 q.at=null;assert.match(read(1),/분석 대기/);
});
