import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {acceptKrxHealth,parseKrxHealth} from '../public/krx-health.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';

const fixed=new Date('2026-12-04T05:30:00.000Z');
const now=fixed.getTime();

test('the browser accepts the actual sanitized CLI schema and rejects mixed account or price data',async()=>{
  const {health}=await runKrxAutoCycle({checkMarket:()=>({mode:'closed'}),now:()=>fixed});
  assert.deepEqual(parseKrxHealth(health,{now}),health);
  for (const patch of [{rows:[]},{account:{}},{state:'made-up'},{market:'US'},{source:'other'},
    {startedAt:'2026-11-31T05:00:00.000Z'},{startedAt:'2026-12-04T05:32:00.000Z'},
    {finishedAt:'2026-12-04T05:35:00.001Z'},{finishedAt:'2026-12-04T05:30:00+00:00'}]) {
    assert.throws(()=>parseKrxHealth({...health,...patch},{now}));
  }
});
test('planned and manual statuses are kept independent and older imports cannot replace newer output',()=>{
  const first={source:'scheduled',finishedAt:'2026-12-04T05:30:00.000Z'};
  const provided={...first,source:'provided',finishedAt:'2026-12-04T03:00:00.000Z'};
  const both=acceptKrxHealth(acceptKrxHealth({},first),provided);
  assert.deepEqual(both,{scheduled:first,provided});
  assert.throws(()=>acceptKrxHealth(both,{...provided,source:'scheduled'}),/최신/);
  const next={...first,finishedAt:'2026-12-04T05:31:00.000Z'};
  assert.deepEqual(acceptKrxHealth(both,next),{scheduled:next,provided});
});
test('health UI lives in Operations with independent JSON input and no upload form',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  const ops=html.split('data-desk-view="ops"')[1].split('data-desk-view="guide"')[0];
  assert.match(ops,/id="ops-health-file" type="file"/);
  assert.match(ops,/id="ops-health-message" role="status"/);
  assert.doesNotMatch(ops,/<form|id="desktop-file"/);
  assert.match(html,/src="\/krx-health.js"/);
});
