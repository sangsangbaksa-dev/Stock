import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {demoPlan,engineGates,readEnginePlan,remainingChecks,symbolBoard} from '../public/upgrade.js';
import {demoInput,readSiteFile} from '../public/site-data.js';
import {auditStrike,flowColumns,isAudit,replaySummary} from '../public/engine-tools.js';
import {demoAudit} from '../public/agent-workbench-core.js';

const now=Date.parse('2026-12-10T02:10:00Z');
const plan=(extra={})=>({version:1,kind:'krx-agent-review-plan',market:'KRX',mode:'paper-only',noLiveOrders:true,
  route:'ordinary',reason:null,checkedAt:'2026-12-10T02:00:00Z',preparedAt:'2026-12-10T02:05:00Z',
  checkedHoldings:3,expectedHoldings:3,maxDebates:1,threeStrike:{state:'normal',streak:0,scored:4,limit:3},
  candidates:[{symbol:'005930',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair'}],
  stages:[{name:'debate-triage',label:'일반 토론 선별',model:'Opus',effort:'high'}],...extra});
// 고점 100에서 days일 동안 평가액이 움직인 기록(30분 간격 대신 하루 한 점)
const history=values=>values.map((v,i)=>({t:new Date(Date.parse('2026-12-01T06:00:00Z')+i*86400000).toISOString(),v}));

test('only a kr:agent-review plan is accepted, and its timestamps decide freshness',()=>{
  assert.throws(()=>readEnginePlan({kind:'krx-agent-review-plan',market:'KRX',mode:'live',noLiveOrders:true,route:'ordinary'}));
  assert.throws(()=>readEnginePlan({...plan(),route:'trade'}));
  assert.throws(()=>readEnginePlan(plan({preparedAt:'2026-12-10T05:00:00Z'}),{now}),/미래/);
  const p=readEnginePlan(plan(),{now});
  assert.equal(p.stale,false);
  assert.equal(readEnginePlan(plan(),{now:now+30*60000}).stale,true);
  assert.equal(readEnginePlan(plan({checkedAt:undefined}),{now}).stale,null);
  // 형식이 틀린 후보와 알 수 없는 급변 값은 버리거나 미확인으로 둔다
  const q=readEnginePlan(plan({candidates:[{symbol:'abc',scope:'paper-increase-review'},{symbol:'000660',scope:'reduce-only',postEvent:{date:'x'}}]}),{now});
  assert.deepEqual(q.candidates.map(c=>[c.symbol,c.postEvent.status]),[['000660','unknown']]);
});

test('drawdown, three-strike and post-event gates never count missing evidence as a pass',()=>{
  const flat=history([100,101,102,103]);
  const open=engineGates({history:flat,plan:readEnginePlan(plan(),{now})});
  assert.deepEqual(open.list.map(g=>g.state),['ok','ok','ok','unknown'],'a plan without disclosure coverage is not a dilution pass');
  assert.equal(open.verdict.state,'open');
  assert.match(open.verdict.detail,/승인은 아니에요/);

  const none=engineGates({history:flat,plan:null});
  assert.deepEqual(none.list.map(g=>g.state),['ok','unknown','unknown','unknown']);
  assert.equal(none.verdict.state,'unknown');
  assert.equal(engineGates({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'not-provided'}}),{now})}).verdict.state,'unknown');
  assert.equal(engineGates({history:[],plan:readEnginePlan(plan(),{now})}).list[0].state,'unknown');

  // −11% 낙폭만으로는 멈추지 않지만(검산상 손해, docs/krx-season-edge.md 3절) 연속 하락이라 쉬어 가기, 3연속 손실이면 안전 모드
  assert.equal(engineGates({history:history([100,95,92,89]),plan:null}).verdict.state,'pause');
  const safety=engineGates({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'safety',streak:3,scored:7,limit:3}}),{now})});
  assert.equal(safety.list[1].state,'stop');assert.equal(safety.verdict.headline,'축소·유지만');
  assert.equal(engineGates({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'unreadable'}}),{now})}).verdict.state,'stop');
  assert.equal(engineGates({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'watch',streak:2,scored:5,limit:3}}),{now})}).verdict.state,'pause');

  // 급변 차단은 종목 단위: 후보를 막지만 계좌 판정은 바꾸지 않는다
  const ev=engineGates({history:flat,plan:readEnginePlan(plan({candidates:[
    {symbol:'005930',scope:'reduce-only',postEvent:{date:'20261208',moveBps:-650,volumeRatio:2.4}},
    {symbol:'000660',scope:'reduce-only',postEvent:'unknown'}]}),{now})});
  assert.equal(ev.list[2].state,'pause');
  assert.match(ev.list[2].detail,/005930 20261208 -6\.5%/);
  assert.match(ev.list[2].detail,/000660 일봉 미확인/);
  assert.equal(ev.verdict.state,'open');
});

test('dilution gate names blocked candidates and treats empty disclosure days as unseen, not clean',()=>{
  const flat=history([100,101,102,103]);
  const full={status:'full',from:'2026-06-13',to:'2026-12-10',missingWeekdays:0,sharesSessions:3,lookbackSessions:120,
    backfill:{from:'2026-06-13',to:'2026-12-10',count:41}};
  const ok=engineGates({history:flat,plan:readEnginePlan(plan({dilutionWatch:full}),{now})}).list[3];
  assert.equal(ok.state,'ok');assert.match(ok.detail,/빈 날 없이/);assert.match(ok.detail,/3\/120거래일/);
  const gap=engineGates({history:flat,plan:readEnginePlan(plan({dilutionWatch:{...full,status:'partial',missingWeekdays:7,
    firstMissing:'2026-06-15',lastMissing:'2026-07-01'}}),{now})}).list[3];
  assert.equal(gap.state,'unknown');assert.match(gap.detail,/빈 평일 7일 \(2026-06-15~2026-07-01\)/);assert.match(gap.detail,/--backfill/);
  const none=engineGates({history:flat,plan:readEnginePlan(plan({dilutionWatch:{status:'none',missingWeekdays:129}}),{now})}).list[3];
  assert.equal(none.headline,'공시 기록 없음');
  const hit=engineGates({history:flat,plan:readEnginePlan(plan({dilutionWatch:full,candidates:[
    {symbol:'005930',scope:'reduce-only',postEvent:'clear',dilution:{status:'dilution',source:'filing',date:'2026-11-20'}}]}),{now})});
  assert.equal(hit.list[3].state,'pause');assert.match(hit.list[3].detail,/005930 2026-11-20 희석 공시/);
  assert.equal(hit.verdict.state,'open','per-symbol block does not close the whole account');
  const board=symbolBoard([],readEnginePlan(plan({candidates:[{symbol:'005930',scope:'reduce-only',postEvent:'clear',
    dilution:{status:'dilution',source:'shares',date:'2026-11-20'}}]}),{now}));
  assert.equal(board[0].dilution.source,'shares');
});

test('board puts plan candidates first and explains the next step for each',()=>{
  const p=readEnginePlan(plan({candidates:[
    {symbol:'000660',scope:'reduce-only',postEvent:'clear',paperChangeProof:'pinned-pair'},
    {symbol:'005930',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'missing-pinned-pair'},
    {symbol:'035420',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair'}],
    holdingAlerts:{unverified:[{symbol:'105560',reason:'시세 누락'}]}}),{now});
  const rows=[{symbol:'105560',name:'KB금융',route:'skip',notes:'유지'},{symbol:'005380',name:'현대차',route:'urgent',notes:'급락'},
    {symbol:'000660',name:'SK하이닉스',route:'debate',notes:'거래량 증가',conditions:'20일선 이탈'}];
  const board=symbolBoard(rows,p);
  assert.deepEqual(board.map(r=>r.symbol),['005930','035420','000660','005380','105560']);
  assert.equal(board[0].next.text,'공시 근거 없음 · 유지');
  assert.match(board[1].next.text,/kr:approve-scale/);
  assert.match(board[2].next.text,/축소만/);
  assert.equal(board[2].name,'SK하이닉스');
  assert.match(board[3].next.text,/kr:start/);
  assert.match(board[4].next.text,/보유 확인 안 됨/);
  const checks=remainingChecks(p);
  assert.ok(checks.some(c=>/kr:usage/.test(c)));
  assert.ok(checks.some(c=>/approve-scale/.test(c)));
  assert.deepEqual(remainingChecks(readEnginePlan(plan({route:'hold',candidates:[]}),{now})),[]);
});

test('example plan matches the example result file symbols',()=>{
  const p=demoPlan(now),view=readSiteFile(demoInput(now),{now});
  const held=new Set(view.holdings.map(h=>h.symbol));
  assert.ok(p.candidates.every(c=>held.has(c.symbol)));
  assert.ok(p.stages.length>3);
});

test('review flow marks only the roles this round uses, and urgent skips debate and jury',()=>{
  const nodes=cols=>Object.fromEntries(cols.flatMap(c=>c.nodes).map(n=>[n.id,n.planned]));
  assert.ok(Object.values(nodes(flowColumns(null))).every(v=>v===null));
  const ordinary=nodes(flowColumns(demoPlan(now)));
  assert.equal(ordinary['debate-triage'],true);assert.equal(ordinary['risk-juror'],true);assert.equal(ordinary['krx-urgent-risk'],false);
  const urgent=nodes(flowColumns(readEnginePlan(plan({route:'urgent',stages:[{name:'krx-urgent-risk',label:'긴급 독립 위험'},{name:'final-judge',label:'모의 최종 판단'},{name:'kr:validate',label:'원장 기록 검산'}]}),{now})));
  assert.equal(urgent['krx-urgent-risk'],true);assert.equal(urgent['debate-triage'],false);assert.equal(urgent['evidence-juror'],false);
  const hold=nodes(flowColumns(readEnginePlan(plan({route:'hold',stages:[],candidates:[]}),{now})));
  assert.ok(Object.values(hold).every(v=>v===false));
  // 관측 기록은 정해진 형식만 받고, 대화 내용 없이 역할 상태만 남긴다
  assert.equal(replaySummary({kind:'market-desk-office-replay',events:[]}),null);
});

test('a loaded kr:audit fills the three-strike gate only when the plan did not',()=>{
  const audit=demoAudit();
  assert.ok(isAudit(audit));assert.equal(isAudit({rows:[],rounds:[]}),false);
  assert.equal(auditStrike(audit).state,'safety');
  const flat=history([100,101,102,103]);
  const g=engineGates({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'not-provided'}}),{now}),audit});
  assert.equal(g.list[1].state,'stop');assert.equal(g.verdict.state,'stop');
  // 계획에 이미 상태가 있으면 계획을 따른다
  assert.equal(engineGates({history:flat,plan:readEnginePlan(plan(),{now}),audit}).list[1].state,'ok');
  assert.equal(engineGates({history:flat,plan:null,audit}).list[1].state,'stop');
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('engine page shows route, gates, board and cost-adjusted record on desktop and phone',{skip:!driver,timeout:40_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});
  t.after(()=>browser.close());
  for(const width of [390,1440]){
    const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.route('https://desk.test/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(path))return route.abort();
      const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[path.split('.').at(-1)];
      await route.fulfill({body:await readFile(new URL('../public'+path,import.meta.url)),contentType:type});
    });
    await page.goto('https://desk.test/upgrade.html');
    await page.waitForSelector('#up-gates li');
    assert.equal(await page.locator('#up-gates li').count(),4);
    assert.match(await page.locator('#up-route').textContent(),/일반 심층 검토/);
    assert.equal(await page.locator('#up-plan-chip').textContent(),'예시 계획');
    assert.equal(await page.locator('#up-board tr').count(),5);
    assert.equal(await page.locator('#up-board tr[data-candidate]').count(),3);
    assert.match(await page.locator('#p-delta').textContent(),/원/);
    assert.ok(await page.locator('#up-flow [data-planned=on]').count()>3);
    assert.equal(await page.locator('#up-flow .up-flow-node').count(),13);
    // 예시 버튼은 '가상'이라고 밝히고, 결과 파일이 없으면 점검을 지어내지 않는다
    assert.match(await page.locator('#pf-out').textContent(),/결과 파일/);
    await page.locator('[data-pf-demo=fail]').click();
    assert.match(await page.locator('#pf-out .up-pf-overall').textContent(),/보류/);
    assert.match(await page.locator('#pf-out').textContent(),/가상 결과/);
    await page.locator('#mem-demo').click();
    assert.match(await page.locator('#mem-out').textContent(),/안전 모드/);
    assert.equal(await page.locator('#mem-chip').textContent(),'예시 기록');
    await page.locator('#spec-demo').evaluate(b=>b.closest('details').open=true);
    await page.locator('#spec-demo').click();
    assert.equal(await page.locator('#spec-download').isDisabled(),false);
    await page.setInputFiles('#site-file',{name:'audit.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(demoAudit()))});
    await page.waitForFunction(()=>document.getElementById('mem-chip').dataset.source==='file');

    // 실제 계획 파일을 올리면 예시 계획 대신 그 파일로 바뀐다
    await page.setInputFiles('#site-file',{name:'plan.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(plan({checkedAt:new Date().toISOString(),preparedAt:new Date().toISOString(),route:'hold',reason:'적격 종목이 없어 유지합니다.',candidates:[],stages:[]})))});
    await page.waitForFunction(()=>document.getElementById('up-plan-chip').dataset.source==='file');
    assert.match(await page.locator('#up-route').textContent(),/유지/);
    assert.equal(await page.locator('#up-reason').textContent(),'적격 종목이 없어 유지합니다.');
    assert.equal(await page.locator('#up-flow [data-planned=on]').count(),0);
    await page.locator('#up-plan-forget').click();
    assert.equal(await page.locator('#up-plan-chip').textContent(),'예시 계획');

    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no sideways scroll');
    assert.equal(await page.evaluate(()=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i.naturalWidth/i.naturalHeight);i.onerror=()=>ok(0);i.src='/assets/engine-sprite.webp';})),1.5);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
