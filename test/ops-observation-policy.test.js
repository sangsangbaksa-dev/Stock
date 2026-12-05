import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dailyUsage,krxBudgetCaps,krxSlotCaps} from '../public/krx-budget.js';
import {renderKrxObservationPolicy} from '../public/ops-observation-policy.js';

const read=name=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8');
test('Operations distinguishes automatic dispatch from per-slot claims and the trading-day guard in visible text',()=>{
  const html=read('index.html'),app=read('app.js');
  const block=html.match(/<div class="ops-budget-policy">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(block);
  assert.match(block,/Claude 검토 정책 · 실시간 아님/);
  assert.match(block,/조건에 따라 일반을 줄이거나, 확인된 긴급만 검토하거나, 규칙으로만 관찰/);
  assert.doesNotMatch(block,/\btitle=/);
  assert.match(app,/renderKrxObservationPolicy\(document\)/);
  const nodes=new Map([...block.matchAll(/\bid="([^"]+)"/g)].map(([,id])=>[id,{textContent:''}]));
  renderKrxObservationPolicy({getElementById:id=>nodes.get(id)});
  assert.equal(nodes.get('budget').textContent,'예약 자동: 30분당 일반·긴급 합계 최대 1회');
  assert.equal(nodes.get('budget-auto-daily-policy').textContent,
    '거래일(KST) 예약 자동 상한: 일반 '+krxBudgetCaps.full+'회 · 긴급 '+krxBudgetCaps.urgent+'회');
  assert.equal(nodes.get('budget-claim-policy').textContent,
    '30분 검토권 상한 (자동+수동): 일반 '+krxSlotCaps.full+'회 · 긴급 '+krxSlotCaps.urgent+'회');
  assert.equal(nodes.get('budget-daily-policy').textContent,
    '거래일 보호 기준: 계정 주간 한도의 '+dailyUsage.cap/100+'% (로컬 기록 기준)');
  assert.doesNotMatch(nodes.get('budget').textContent,/일반 5회|긴급 2회/);
  assert.match(read('style.css'),/\.ops-budget-policy\{[^}]*overflow-wrap:anywhere/);
});
