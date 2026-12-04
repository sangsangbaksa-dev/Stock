import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {krxFlowNodes} from '../public/flow.js';
import {krxBudgetCaps,krxSlotCaps} from '../public/krx-budget.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const start='npm run kr:start -- 검토권ID 점검파일.json';
test('operator guides and the graph distinguish urgent reservation from starting a call',()=>{
  for(const name of ['CLAUDE.md','README.md','public/market-desk-guide.md']){
    const content=read(name);
    assert.ok(content.includes(start),name);
    assert.match(content,/started/);
    assert.match(content,/시작하지 않은 .*?만료[^\n]*(?:재배정|다시 받을)/);
    assert.match(content,/호출 여부가 불확실하면 같은 요청을 재발송하지 않/);
    assert.match(content,/프롬프트 전 인증 점검의 일시 연결 오류만 같은 거래일의 다음 적격 30분 슬롯에서 1회 재시도/);
  }
  assert.equal(krxFlowNodes.risk.action,start);
  assert.match(krxFlowNodes.risk.detail,/시작하지 않은 예약은 만료/);
  assert.match(krxFlowNodes.rules.detail,/일시 연결 오류만.*1회 재시도/);
  assert.match(krxFlowNodes.rules.detail,/호출 여부가 불확실하면 같은 요청을 재발송하지 않/);
});

test('readme daily automatic caps do not imply per-slot dispatch entitlement',()=>{
  const doc=read('README.md');
  assert.ok(doc.includes('30분 검토권 상한인 일반 '+krxSlotCaps.full+'회·긴급 '+krxSlotCaps.urgent+'회'));
  assert.ok(doc.includes('해당 슬롯에서 최대 한 번, KST 하루 일반 '+krxBudgetCaps.full+'번·긴급 '+krxBudgetCaps.urgent+'번'));
});
