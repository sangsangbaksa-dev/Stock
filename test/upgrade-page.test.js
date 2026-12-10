import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {demoPlan,engineGates,readEnginePlan,remainingChecks,symbolBoard} from '../public/upgrade.js';
import {demoInput,readSiteFile} from '../public/site-data.js';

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
  assert.deepEqual(open.list.map(g=>g.state),['ok','ok','ok']);
  assert.equal(open.verdict.state,'open');
  assert.match(open.verdict.detail,/승인은 아니에요/);

  const none=engineGates({history:flat,plan:null});
  assert.deepEqual(none.list.map(g=>g.state),['ok','unknown','unknown']);
  assert.equal(none.verdict.state,'unknown');
  assert.equal(engineGates({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'not-provided'}}),{now})}).verdict.state,'unknown');
  assert.equal(engineGates({history:[],plan:readEnginePlan(plan(),{now})}).list[0].state,'unknown');

  // −11%면 확대 중지, 3연속 손실이면 안전 모드
  assert.equal(engineGates({history:history([100,95,92,89]),plan:null}).verdict.state,'stop');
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
    assert.equal(await page.locator('#up-gates li').count(),3);
    assert.match(await page.locator('#up-route').textContent(),/일반 심층 검토/);
    assert.equal(await page.locator('#up-plan-chip').textContent(),'예시 계획');
    assert.equal(await page.locator('#up-board tr').count(),5);
    assert.equal(await page.locator('#up-board tr[data-candidate]').count(),3);
    assert.match(await page.locator('#p-delta').textContent(),/원/);
    assert.ok(await page.locator('#up-steps li').count()>3);

    // 실제 계획 파일을 올리면 예시 계획 대신 그 파일로 바뀐다
    await page.setInputFiles('#site-file',{name:'plan.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(plan({checkedAt:new Date().toISOString(),preparedAt:new Date().toISOString(),route:'hold',reason:'적격 종목이 없어 유지합니다.',candidates:[],stages:[]})))});
    await page.waitForFunction(()=>document.getElementById('up-plan-chip').dataset.source==='file');
    assert.match(await page.locator('#up-route').textContent(),/유지/);
    assert.equal(await page.locator('#up-reason').textContent(),'적격 종목이 없어 유지합니다.');
    assert.equal(await page.locator('#up-steps').isHidden(),true);
    await page.locator('#up-plan-forget').click();
    assert.equal(await page.locator('#up-plan-chip').textContent(),'예시 계획');

    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no sideways scroll');
    assert.equal(await page.evaluate(()=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i.naturalWidth/i.naturalHeight);i.onerror=()=>ok(0);i.src='/assets/engine-sprite.webp';})),1.5);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
