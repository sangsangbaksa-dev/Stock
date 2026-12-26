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
    const stamp=Date.parse('2026-12-04T00:30:00.000Z')+(responded?0:1000);
    const {health}=await runKrxAutoCycle({checkMarket:()=>({mode:'closed'}),now:()=>new Date(stamp)});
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

test('a scheduler receipt is imported independently and does not prove prices, holdings, or model execution',async()=>{
  const {runKrxScheduledTick}=await import('../lib/krx-scheduled-tick.js');
  const {parseKrxSchedulerReceipt}=await import('../public/krx-scheduler-report.js');
  const time=new Date('2026-12-04T05:32:00.000Z'),ticks=()=>time;
  const {health}=await runKrxAutoCycle({checkMarket:()=>({mode:'closed'}),now:ticks});
  const receipt=await runKrxScheduledTick({now:ticks,run:()=>({exitCode:0,result:{statusSaved:true,health}})});
  assert.deepEqual(parseKrxSchedulerReceipt(receipt),receipt);
  for(const changed of [
    {...receipt,account:{}},{...receipt,state:'degraded'},{...receipt,slotAt:'2026-12-04T05:31:00.000Z'},
    {...receipt,attempts:[{...receipt.attempts[0],symbols:['005930']}]},
    {...receipt,attempts:[{...receipt.attempts[0],state:'busy'}]},
  ])assert.throws(()=>parseKrxSchedulerReceipt(changed));
  const keys=['file','clear','message','scheduled','provided','scheduler'];
  const ui=Object.fromEntries(keys.map(key=>['ops-health-'+key,{
    dataset:{},listeners:{},addEventListener(name,callback){this.listeners[name]=callback;},
  }]));
  const doc={getElementById:id=>ui[id]},data=new Map();
  const win={localStorage:{getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}};
  startKrxHealthPanel(doc,win);
  const input=ui['ops-health-file'];
  for(const value of [health,receipt]){
    const raw=JSON.stringify(value);
    input.files=[{size:Buffer.byteLength(raw),text:async()=>raw}];
    await input.listeners.change();
  }
  assert.match(ui['ops-health-scheduler'].textContent,/예약 작업 종료 · 휴장 또는 장외/);
  assert.match(ui['ops-health-scheduled'].textContent,/시장 시간 외 또는 휴장/);
  assert.match(ui['ops-health-provided'].textContent,/불러온 기록 없음/);
  assert.doesNotMatch(ui['ops-health-scheduler'].textContent,/Claude 관찰 저장/);
});

test('daily reports from the terminal can be opened independently and reject false totals or hidden fields',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {parseKrxSchedulerDay}=await import('../public/krx-scheduler-report.js');
  const {krxSchedulerDayReport}=await import('../lib/krx-scheduler-day.js');
  const root=await mkdtemp(join(tmpdir(),'krx-ops-day-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const make=day=>krxSchedulerDayReport(root,{day,calendar:{},now:new Date(day+'T06:45:00.000Z')});
  const report=await make('2026-12-04');
  assert.deepEqual(parseKrxSchedulerDay(report),report);
  for(const broken of [
    {...report,summary:{...report.summary,observed:13}},
    {...report,slots:[{...report.slots[0],account:'not a scheduler field'},...report.slots.slice(1)]},
    {...report,slots:report.slots.toReversed()},
    {...report,day:'2026-12-03'},
  ])assert.throws(()=>parseKrxSchedulerDay(broken));
  const dayPanel={hidden:true},summary={textContent:''},slots={replaceChildren(...rows){this.rows=rows;}};
  const input={listeners:{},addEventListener(name,fn){this.listeners[name]=fn;}};
  const ui={'ops-health-file':input,'ops-health-clear':{addEventListener(){}},'ops-health-message':{},
    'ops-health-scheduled':{dataset:{}},'ops-health-provided':{dataset:{}},'ops-health-day':dayPanel,
    'ops-health-day-summary':summary,'ops-health-day-slots':slots};
  startKrxHealthPanel({getElementById:id=>ui[id],createElement:()=>({dataset:{}})},
    {localStorage:{getItem:()=>null,setItem(){}}});
  for (const day of [report,await make('2026-12-03')]){
    const raw=JSON.stringify(day);
    input.files=[{size:Buffer.byteLength(raw),text:async()=>raw}];
    await input.listeners.change();
    assert.equal(dayPanel.hidden,false);
    assert.ok(summary.textContent.startsWith(day.day));
    assert.equal(slots.rows.length,13);
    assert.match(slots.rows[0].textContent,/09:30 · 실행 기록 없음/);
  }
  assert.match(ui['ops-health-scheduled'].textContent,/불러온 기록 없음/);
});

test('the same model reply can be rules-complete, recovered, stale or failed; legacy files stay unknown',async()=>{
  const {parseFlowImport}=await import('../public/flow-observation.js');
  const ui=Object.fromEntries(['file','clear','message','scheduled'].map(key=>['ops-health-'+key,{
    dataset:{},listeners:{},addEventListener(name,callback){this.listeners[name]=callback;},
  }]));
  const cache=new Map();
  startKrxHealthPanel({getElementById:id=>ui[id]},
    {localStorage:{getItem:key=>cache.get(key),setItem:(key,value)=>cache.set(key,value)}},{clock:()=>now});
  const symbols=['005930','000660'],modelReview={requested:2,responded:1};
  const reply={mode:'partial-watch',modelReview,symbols,unansweredSymbols:symbols.slice(1)};
  for(const [i,[scenario,label]] of [
    ['legacy',/규칙 관찰 여부 미확인/],
    ['complete',/미응답 종목 규칙 관찰 완료/],
    ['recovered',/미응답 종목 규칙 관찰 복구 완료/],
    ['stale',/최신 시세 부족 · 규칙 관찰 미완료/],
    ['error',/미응답 종목 규칙 관찰 실패/],
  ].entries()){
    const duplicate=scenario==='recovered';
    let modelCalls=0;
    const {health,failed}=await runKrxAutoCycle({
      checkMarket:()=>({file:'no-real-file',mode:duplicate?'duplicate':'observe'}),
      recoverDuplicate:()=>({...reply,action:'scoped-rules'}),
      runClaude:()=>{modelCalls++;return reply;},
      rulesOnly:()=>scenario==='error'?undefined:{
        mode:scenario==='stale'?'stale':'observe',scope:'unanswered-model-symbols',
      },
      now:()=>new Date(now-1000*(5-i)),
    });
    assert.equal(modelCalls,duplicate?0:1);
    assert.equal(failed,['stale','error'].includes(scenario));
    if(scenario==='legacy')delete health.unansweredRules;
    else assert.equal(health.unansweredRules,scenario);
    const raw=JSON.stringify(health);
    assert.doesNotMatch(raw,/005930|000660|no-real-file|scope/);
    assert.deepEqual(parseKrxHealth(JSON.parse(raw),{now}),health);
    const {record}=parseFlowImport(JSON.parse(raw),{now});
    assert.match(record.status,label);
    assert.deepEqual(record.rows,[]);
    const element=ui['ops-health-file'];
    element.files=[{size:Buffer.byteLength(raw),text:async()=>raw}];
    await element.listeners.change();
    assert.match(ui['ops-health-scheduled'].textContent,label);
    assert.match(ui['ops-health-scheduled'].textContent,/요청 2종목 \/ 의견 1종목/);
    for(const bad of [
      {...health,unansweredRules:'unsafe'},
      {...health,unansweredRules:{state:'complete',symbol:'005930'}},
      {...health,state:'watched',modelReview:{requested:2,responded:2},unansweredRules:'complete'},
    ])assert.throws(()=>parseKrxHealth(bad,{now}),/규칙 관찰 상태/);
  }
});

test('operations imports a Windows UTF-16LE status file with the same schema and byte limits',async()=>{
  const keys=['file','clear','message','scheduled','provided'],ui=Object.fromEntries(keys.map(key=>['ops-health-'+key,{dataset:{},listeners:{},addEventListener(name,fn){this.listeners[name]=fn;}}]));
  const doc={getElementById:id=>ui[id]},data=new Map();
  startKrxHealthPanel(doc,{localStorage:{getItem:key=>data.get(key),setItem:(key,val)=>data.set(key,val)}});
  const {health}=await runKrxAutoCycle({checkMarket:()=>({mode:'closed'}),now:()=>fixed});
  const input=ui['ops-health-file'];
  input.files=[new File([Buffer.from([0xff,0xfe]),Buffer.from(JSON.stringify(health),'utf16le')],'health.json')];
  await input.listeners.change();
  assert.equal(ui['ops-health-scheduled'].dataset.healthState,'closed');
  assert.match(ui['ops-health-scheduled'].textContent,/시장 시간 외 또는 휴장/);
});

test('actual phone operations rejects a contradictory next-slot meter receipt and retains correct refresh warning',{skip:!process.env.MARKET_DESK_PLAYWRIGHT_MODULE,timeout:30000},async t=>{
 const {chromium}=await import(process.env.MARKET_DESK_PLAYWRIGHT_MODULE),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.clock.setFixedTime(new Date('2026-12-24T02:06:00Z'));
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();const f=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!/^[-\w.]+\.(?:html|css|js|json)$/.test(f))return r.fulfill({status:404});const data=await readFile(new URL('../public/'+f,import.meta.url)).catch(()=>null);return data?r.fulfill({body:data,contentType:({html:'text/html',css:'text/css',js:'text/javascript',json:'application/json'})[f.split('.').at(-1)]}):r.fulfill({status:404});});
 await p.goto('https://desk.test/?view=ops');const file=p.locator('#ops-health-file'),row=p.locator('#ops-health-scheduled');
 const readiness={state:'usage-required',nextSlotAt:'2026-12-24T02:30:00.000Z',usageExpiresAt:'2026-12-24T02:20:00.000Z',recoveryPending:false,failureKind:null};
 const base={version:1,kind:'krx-auto-health',market:'KRX',state:'rules',source:'scheduled',startedAt:'2026-12-24T02:02:00.000Z',finishedAt:'2026-12-24T02:05:00.000Z',readiness};
 const upload=raw=>file.setInputFiles({name:'health.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 await upload(base);await row.filter({hasText:'다음 슬롯 전 사용량 기록 갱신 필요'}).waitFor();const before=await row.innerText();
 await upload({...base,finishedAt:'2026-12-24T02:05:01.000Z',readiness:{...readiness,state:'conditional'}});
 await p.locator('#ops-health-message').filter({hasText:'형식'}).waitFor();assert.equal(await row.innerText(),before);assert.deepEqual(errors,[]);
});
