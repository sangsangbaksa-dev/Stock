import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {acceptKrxHealth,parseKrxHealth,startKrxHealthPanel} from '../public/krx-health.js';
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
test('health understands complete, partial and no-opinion counts without names or session data',async()=>{
  const {health}=await runKrxAutoCycle({checkMarket:()=>({mode:'closed'}),now:()=>fixed});
  const v1={...health,state:'watched'};
  assert.deepEqual(parseKrxHealth(v1,{now}),v1);
  for (const [state,responded] of [['watched',2],['partial-watch',1],['no-opinion',0],['rules-error',0]]) {
    const v2={...health,state,modelReview:{requested:2,responded}};
    assert.deepEqual(parseKrxHealth(v2,{now}),v2);
  }
  for (const [state,modelReview] of [
    ['no-opinion',undefined],['no-opinion',{requested:1,responded:1}],
    ['partial-watch',{requested:2,responded:2}],['partial-watch',{requested:2,responded:0}],
    ['watched',{requested:2,responded:1}],['watched',{requested:7,responded:7}],
    ['watched',{requested:2,responded:2,symbols:['005930']}],['closed',{requested:1,responded:1}],
  ]) assert.throws(()=>parseKrxHealth({...health,state,modelReview},{now}),/종목 수/);
  assert.throws(()=>parseKrxHealth({...health,state:'no-opinion'},{now}),/종목 수/);
});

test('the Operations panel shows returned counts and not a completion label for empty model replies',async()=>{
  const keys=['file','clear','message','scheduled','provided'];
  const ui=Object.fromEntries(keys.map(key=>['ops-health-'+key,{
    dataset:{},listeners:{},addEventListener(name,callback){this.listeners[name]=callback;},
  }]));
  const doc={getElementById:id=>ui[id]},data=new Map();
  const win={localStorage:{getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}};
  startKrxHealthPanel(doc,win);
  const input=ui['ops-health-file'];
  for(const [state,responded,label] of [
    ['partial-watch',1,/Claude 일부 종목만 관찰 · 요청 2종목 \/ 의견 1종목/],
    ['no-opinion',0,/Claude 의견 없음 · 요청 2종목 \/ 의견 0종목/],
  ]){
    const now=Date.now();
    const {health}=await runKrxAutoCycle({checkMarket:()=>({mode:'closed'}),now:()=>new Date(now)});
    const content=JSON.stringify({...health,state,modelReview:{requested:2,responded}});
    input.files=[{size:Buffer.byteLength(content),text:async()=>content}];
    await input.listeners.change();
    const row=ui['ops-health-scheduled'];
    assert.equal(row.dataset.healthState,state);
    assert.match(row.textContent,label);
    assert.doesNotMatch(row.textContent,/Claude 관찰 저장/);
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
