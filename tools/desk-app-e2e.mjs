// 데모 서버를 실제 실행 방식 그대로 띄워 화면 전체 흐름을 시험한다. 실제 KIS·Astra 접속 없음.
//   node tools/desk-app-e2e.mjs [스크린샷 폴더]
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {request} from 'node:http';
import {edge} from './desk-app-cdp.mjs';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..'), shots = process.argv[2];
const root = await mkdtemp(join(tmpdir(), 'stock-demo-'));
const child = spawn(process.execPath, [join(project, 'desk-app/server.mjs'), '--demo', '--no-window', '--auto'],
  {cwd: project, env: {...process.env, STOCK_DESK_DEMO_ROOT: root}, stdio: ['ignore', 'pipe', 'inherit']});
let page, watcher;
const nonce = key => new Promise((done, fail) => request({host: '127.0.0.1', port: 31848, path: '/launch', method: 'POST',
  headers: {host: 'localhost:31848', 'x-launch-key': key}}, res => {
  let text = ''; res.on('data', c => { text += c; }); res.on('end', () => done(JSON.parse(text).nonce));
}).on('error', fail).end());
const step = text => console.log('✔ ' + text);
try {
  let instance;
  for (let i = 0; i < 100 && !instance; i++) {
    await wait(200);
    instance = await readFile(join(root, 'instance.json'), 'utf8').then(JSON.parse).catch(() => null);
  }
  assert(instance && instance.pid === child.pid, '데모 서버가 뜨지 않음');
  page = await edge({width: 1440, height: 900});
  await page.virtualAuthenticator();
  await page.goto('http://localhost:31848/#' + await nonce(instance.launchKey));
  const snap = () => page.eval(`new Promise(done=>{const s=new EventSource('/api/events');s.onmessage=e=>{s.close();done(JSON.parse(e.data))}})`);
  const shot = name => shots ? page.shot(join(shots, name + '.png')) : null;
  const key = (type, code, modifiers) => page.send('Input.dispatchKeyEvent', {type, code,
    key: {KeyW: 'W', KeyJ:'j', KeyG:'g', Enter: 'Enter', Escape: 'Escape'}[code], windowsVirtualKeyCode: {KeyW: 87, KeyJ:74, KeyG:71, Enter: 13, Escape: 27}[code], modifiers});
  const press = async (code, modifiers = 0) => { await key('rawKeyDown', code, modifiers); await key('keyUp', code, modifiers); };
  const appOrders = async () => (await snap()).orders;
  const sheet = 'document.getElementById("sheet").open', armed = sheet + '&&document.getElementById("batch-sign")?.disabled===false';
  // 멈춘 단계에서 주문을 막은 이유를 바로 보이게 한다.
  const until = page.until;
  page.until = (...args) => until(...args).catch(async error => {
    const s = await snap().catch(() => null);
    console.error(JSON.stringify({focus:await page.eval('[document.hasFocus(), document.visibilityState, document.activeElement.id, document.activeElement.className,document.getElementById("view-orders").hidden,document.getElementById("toasts").textContent]'),
      period:await page.eval('document.querySelector("#stock-period").innerText'),errors:page.problems.slice(-2),sheet: await page.eval('document.getElementById("sheet-body")?.innerText').catch(() => ''),
      market: s?.market?.phase, analysis: s?.analysis, proposals: s?.proposals?.map(p => [p.name, p.side, p.status, p.blocks]),
      events: s?.events?.slice(0, 6).map(e => e.message)}, null, 1));
    throw error;
  });
  const approve = async () => { await page.click('.prop-approve:not([disabled])'); await page.until(armed); };

  await page.until('!!document.querySelector(".enroll-go")');
  await page.click('[data-tab=chart]');
  await page.until('document.querySelector("#stock-period").innerText.includes("정규장 5구간") && document.querySelector("#stock-minute").innerText.includes("완료 1분봉")');
  await page.click('[data-frame="1"]');
  await page.until('document.querySelector("#stock-period").innerText.includes("1분봉 · 60개")');
  await shot('minute-60');
  await page.click('#study-run');
  await page.until('document.querySelector("#study-result").innerText.includes("최대 낙폭")',30000);
  await page.until('!document.querySelector("#portfolio-study").hidden && !document.querySelector("#portfolio-body").hidden');
  await page.click('#portfolio-study > summary');
  assert.match(await page.eval('document.querySelector("#portfolio-summary").textContent'), /데모.*12종목.*252거래일/);
  assert.match(await page.eval('document.querySelector("#portfolio-message").textContent'), /0\.60%/);
  assert.deepEqual(await page.eval('Array.from(document.querySelectorAll("#portfolio-rows tr"),e=>e.dataset.rule)'),
    ['cash','passive','trend','prior','guarded','patient']);
  assert.match(await page.eval('document.querySelector("#portfolio-interval").textContent'), /95%/);
  await page.eval('document.querySelector("#portfolio-study").scrollIntoView({block:"start",behavior:"instant"})');
  await shot('portfolio-comparison');
  await page.click('#portfolio-study > summary');
  await page.click('#symbol-list button[aria-pressed="false"]');
  await page.until('document.querySelector("#portfolio-study").hidden');
  assert.equal(await page.eval('document.querySelector("#portfolio-rows").childElementCount'), 0);
  assert.equal((await appOrders()).length,0);
  step('장세 전환·비용 반영 비교·감시 12종목 252일 여섯 규칙, 가상 주문 없음');
  await page.click('[data-frame="15"]');
  await page.until('document.querySelector("#stock-period").innerText.includes("15분봉")');
  await page.click('[data-frame="daily"]');
  await page.until('document.querySelector("#stock-period").innerText.includes("40거래일")');
  await page.click('[data-frame="session"]');
  await page.click('[data-tab=dashboard]');
  step('5구간·1분봉·15분봉·일봉 및 거래량 표시');
  await shot('1-enroll');
  await page.click('.enroll-go');
  await page.until('document.getElementById("enroll-card").hidden');
  assert.equal((await snap()).account.enrolled, true);
  assert.equal((await appOrders()).filter(o => o.source === 'app').length, 0);
  step('가상 패스키 등록, 주문 0건');
  assert.equal((await snap()).daily.active, false);
  watcher = spawn(process.platform === 'win32' ? 'python' : 'python3',
    [join(project, 'desk-app/auto_approver.py'), '--demo', '--quiet', '--interval', '0.6', '--root', root],
    {cwd: project, stdio: 'ignore', windowsHide: true});
  await page.until('document.querySelector("#daily-start:enabled") && !document.querySelector("#daily-card").hidden');
  assert.equal(await page.eval('document.querySelector("#daily-intraday").checked'),true);
  assert.match(await page.eval('document.querySelector("#h-live-limits").textContent'),/300,000원/);
  await page.click('#daily-intraday');
  await page.until('!document.querySelector("#daily-intraday").checked');
  await page.click('#daily-intraday');
  await page.until('document.querySelector("#daily-intraday").checked');
  await page.eval('document.querySelector("#daily-start").click()');
  assert.equal(await page.eval('document.querySelector("#ask").open'), false);
  await page.click('#daily-start');
  await page.until('document.querySelector("#ask").open');
  await page.click('#ask-ok');
  await page.until('document.querySelector("#daily-card").dataset.active==="true"');
  const session = (await snap()).daily;
  assert.equal(session.connected && session.active, true);
  assert.equal(session.ready, false);
  assert.equal(session.intraday,true);
  await shot('daily-active');
  await page.click('#daily-stop');
  await page.until('document.querySelector("#daily-card").dataset.active==="false"');
  assert.equal((await snap()).daily.active, false);
  assert.equal((await appOrders()).length, 0);
  step('가상 승인기 연결, 합성 클릭 차단, 당일 패스키 인증 및 중지, 이전 회차 주문 0건');

  await page.click('[data-tab=orders]');
  await page.click('#analyze');
  await page.until('!!document.querySelector(".prop-approve:not([disabled])")', 30000);
  const before = (await appOrders()).length;
  await page.until('!document.getElementById("candidate-alert").hidden');
  assert.match(await page.eval('document.getElementById("candidate-names").textContent'), /데모/);
  assert.match(await page.eval('document.getElementById("candidate-clock").textContent'), /남은 시간/);
  assert.match(await page.eval('document.querySelector(".prop-review").textContent'), /반대 흐름/);
  await page.click('[data-tab=dashboard]');
  await page.until('!document.querySelector("#desk-watch").hidden && !document.querySelector("#desk-review").hidden');
  const reviewText=await page.eval('document.querySelector("#desk-review").textContent');
  assert.match(reviewText,/보유 \d+\/\d+종목 검토 · 매수 \d+ · 매도 \d+.*관망 \d+/);
  assert.equal((await appOrders()).length,before);
  step('새 한도와 단타 선택, 보유 종목 검토 수와 판단 수 표시, 조회 시 전송 없음');
  await page.click('#candidate-view');
  await page.until('location.hash==="#orders"');
  assert.equal(await page.eval(sheet),false);
  assert.equal((await appOrders()).length,before);
  step('후보 배너·남은 시간·반대 흐름 확인, 배너로 이동 시 승인·전송 없음');
  if (shots) await page.until('!document.querySelector("#toasts").childElementCount', 15000);
  await shot('2-proposals');
  step('분석과 주문 제안');

  const decision = await snap();
  assert.equal(decision.circuit.state, 'ok');
  assert.equal(decision.circuit.at, decision.analysis.at);
  assert.equal(decision.circuit.rows.length, decision.analysis.judged);
  assert.ok(decision.circuit.rows.every(r => r.checks.length === 3));
  assert.ok(decision.forward.pending > 0);
  assert.equal(decision.forward.effect.days, 0);
  await page.until('!document.querySelector("#paper-liquidation").hidden && !!document.querySelector("#paper-net-equity").textContent');
  const net = decision.paper.liquidation;
  assert.equal(net.equityKrw, decision.paper.equityKrw - net.exitCostKrw);
  for (const [id, value] of [['paper-net-equity', net.equityKrw], ['paper-exit-cost', net.exitCostKrw],
    ['paper-net-pnl', net.pnlKrw]]) {
    const rendered = await page.eval('document.getElementById(' + JSON.stringify(id) + ').textContent');
    assert.ok(rendered.includes(Math.abs(value).toLocaleString('ko-KR')), '모의 전량 매도 추정치 ' + id);
  }
  assert.match(await page.eval('document.querySelector("#paper-net-rate").textContent'), /%/);
  await page.eval('document.querySelector("#paper-liquidation").scrollIntoView({block:"center",behavior:"instant"})');
  await shot('paper-liquidation');
  step('모의 평가액·전량 매도 비용·손익·비율 표시 확인');
  const estimates = decision.proposals.filter(p => p.side === 'buy');
  assert.ok(estimates.length > 0);
  const displayed = await page.eval(`Array.from(document.querySelectorAll('.prop[data-side="buy"]'),node=>({
    id:node.dataset.id, cost:node.querySelector('.prop-review .cost-break-even')?.textContent,
    loss:node.querySelector('.prop-review .cost-downside')?.textContent
  }))`);
  for (const p of estimates) {
    const {price,flatLossKrw} = p.review.breakEven, card = displayed.find(row => row.id === p.id);
    assert.ok(card?.cost?.includes(price.toLocaleString('ko-KR')) &&
      card.cost.includes(flatLossKrw.toLocaleString('ko-KR')), '제안별 비용 회수 가격·추정 손실 표시');
    assert.deepEqual(p.review.downside.map(r=>r.dropBps), [100,300,500]);
    for (const r of p.review.downside) {
      assert.ok(card.loss?.includes(r.dropBps / 100 + '% 하락 시 ' + r.lossKrw.toLocaleString('ko-KR') + '원'),
        '제안별 하락률과 수량별 손실 예시 표시');
    }
    assert.match(card.loss, /자동 매도하지 않/);
  }
  const info = '.prop[data-side="buy"] .prop-review';
  await page.click(info + ' summary');
  await page.until('document.querySelector(' + JSON.stringify(info + ' .cost-downside') + ').offsetHeight>0');
  await page.eval('document.querySelector(' + JSON.stringify(info) + ').scrollIntoView({block:"center",behavior:"instant"})');
  await shot('proposal-risk');
  await page.click(info + ' summary');
  assert.equal(await page.eval(sheet),false);
  assert.equal((await appOrders()).length,before);
  step('매수 제안별 비용 회수 가격 및 1·3·5% 하락 손실 예시, 보기만 해서는 승인·전송 없음');
  await page.click('[data-tab=circuit]');
  await page.until('!document.querySelector("#view-circuit").hidden && document.querySelector("#circuit-list").options.length>0');
  assert.equal(await page.eval('document.querySelector("#circuit-list").options.length'), decision.circuit.rows.length);
  assert.match(await page.eval('document.querySelector("#circuit-state").textContent'), /데모/);
  assert.deepEqual(await page.eval('Array.from(document.querySelectorAll("#circuit-checks [data-check]"),x=>x.dataset.check)'),
    ['evidence', 'cost', 'risk']);
  assert.match(await page.eval('document.querySelector("#circuit-facts").textContent'), /0\.60%/);
  assert.ok(await page.eval('document.querySelector("#repair-state").textContent.length>0'));
  const blocked = decision.circuit.rows.find(r => r.modelAction === 'buy' && r.action === 'hold');
  if (blocked) {
    await page.click('#circuit-filters [data-filter=deferred]');
    await page.until('!!document.querySelector("#circuit-checks [data-state=hold]")');
    assert.match(await page.eval('document.querySelector("#circuit-final").textContent'), /보류/);
    await shot('decision-deferred');
    await page.click('#circuit-filters [data-filter=all]');
  }
  await page.click('#circuit-compare summary');
  await page.until('document.querySelectorAll("#circuit-rows button").length>0');
  assert.equal(await page.eval('document.querySelectorAll("#circuit-rows button").length'), decision.circuit.rows.length);
  await page.click('#circuit-rows button');
  await page.until('document.activeElement===document.querySelector("#circuit-name")');
  await page.click('#circuit-compare summary');
  await page.click('#circuit-forward > summary');
  await page.until('!document.querySelector("#forward-body").hidden && !document.querySelector("#forward-effect").hidden');
  assert.match(await page.eval('document.querySelector("#forward-summary").textContent'), /데모.*완료 0건.*대기 [1-9]/);
  assert.equal(await page.eval('document.querySelectorAll("#forward-groups tr").length'), 4);
  assert.match(await page.eval('document.querySelector("#forward-effect-counts").textContent'), /비교 0일.*제외 1일/);
  await page.eval('document.querySelector("#circuit-forward").scrollIntoView({block:"start",behavior:"instant"})');
  await shot('decision-forward');
  await page.click('#circuit-forward > summary');
  assert.equal((await appOrders()).length, before);
  assert.equal(await page.eval(sheet), false);
  assert.equal((await snap()).analysis.at, decision.analysis.at);
  step('가상 판단 회로 · 세 검토자·검토표·시세 수리 상태, 조회 중 추가 분석·전송 없음');

  // 이 시험용 탭만 절전 상태로 만들고 로컬 데모 서버는 계속 실행한다.
  // 복귀 후 오래된 회로와 승인을 먼저 숨기고, 새 상태를 받은 다음에만 표시해야 한다.
  await page.send('Page.setWebLifecycleState', {state:'frozen'});
  try { await wait(21500); }
  finally {
    await page.send('Page.setWebLifecycleState', {state:'active'});
    // 헤드리스 Edge에서는 절전 해제만 해도 문서가 여전히 hidden이다. 사용자가 탭으로 돌아오는 단계도 재현한다.
    await page.send('Emulation.setFocusEmulationEnabled', {enabled:true});
  }
  await page.until('document.querySelector("#circuit-state").dataset.state==="offline"', 3000);
  assert.equal(await page.eval('!!document.querySelector(".prop-approve:enabled")'), false);
  assert.equal(await page.eval('document.querySelector("#circuit-forward").hidden'), true);
  assert.match(await page.eval('document.querySelector("#repair-link-state").textContent'), /재연결/);
  await shot('decision-offline');
  await page.until('document.querySelector("#circuit-state").dataset.state==="ok"', 20000);
  assert.equal(await page.eval('!document.hidden&&document.hasFocus()'), true);
  assert.match(await page.eval('document.querySelector("#repair-link-state").textContent'), /수신 중/);
  assert.equal((await snap()).analysis.at, decision.analysis.at);
  assert.equal((await appOrders()).length, before);
  assert.equal(await page.eval(sheet), false);
  step('데모 탭 21.5초 절전 후 승인 잠금·화면 자동 복구, 추가 판단 및 전송 없음');

  // 데모 탭의 하단 시계 한 곳에만 표시 예외를 주입한다. 오류 내용은 화면으로 전달하지 않는다.
  await page.eval(`Object.defineProperty(document.querySelector('#foot-now'),'textContent',{
    configurable:true,get(){throw Error('demo-display-fault')},set(){throw Error('demo-display-fault')}
  });true`);
  try {
    await page.until('document.body.dataset.displayFault==="true" && !document.querySelector("#display-error").hidden',12000);
    await wait(1400);
    assert.equal(await page.eval('document.querySelector("#batch-review").disabled'),true);
    assert.equal(await page.eval('document.querySelector("#daily-start").disabled'),true);
    assert.equal(await page.eval('document.querySelector("#candidate-alert").hidden'),true);
    assert.equal(await page.eval('document.querySelector("#stop").disabled'),false);
    assert.equal(await page.eval('document.body.innerText.includes("demo-display-fault")'),false);
    await shot('display-fault');
  } finally {
    await page.eval('delete document.querySelector("#foot-now").textContent');
  }
  await page.until('!document.body.dataset.displayFault && document.querySelector("#display-error").hidden && !document.querySelector("#batch-review").disabled',15000);
  assert.equal((await snap()).analysis.at, decision.analysis.at);
  assert.equal((await appOrders()).length,before);
  assert.equal(await page.eval(sheet),false);
  step('표시 예외 시 신규 승인 잠금·긴급 정지 유지, 새 상태에서 복구, 추가 분석 및 전송 없음');

  await page.click('[data-tab=dashboard]');
  await page.until('document.getElementById("view-orders").hidden');
  await press('KeyJ',1);
  await page.until('location.hash==="#orders"&&document.activeElement.matches(".prop-approve:enabled")',4000);
  await press('KeyG',1);
  assert.equal(await page.eval(sheet),false);
  assert.equal(await page.eval('document.activeElement.matches(".prop-approve:enabled")'),true);
  await page.send('Input.dispatchKeyEvent',{type:'keyDown',code:'Enter',key:'Enter',text:'\r',windowsVirtualKeyCode:13});
  await key('keyUp','Enter',0);
  await page.until(armed);
  assert.equal(await page.eval('document.activeElement.matches(".sheet-cancel")'),true);
  const signing=await snap(), count=signing.batch.items.length;
  assert.equal(await page.eval('document.querySelectorAll(".batch-items li").length'),count);
  // 승인 대상에 들어간 매수만 사용한다. 개별 검토 결과를 참조하지 않고 수량과 지정가부터 다시 계산한다.
  const buys=signing.batch.items.filter(p=>p.side==='buy');
  assert.ok(buys.length>0);
  const losses=[1,3,5].map(drop=>buys.reduce((sum,p)=>{
    const raw=Math.floor(p.limitPrice*(100-drop)/100);
    const tick=raw<2000?1:raw<5000?5:raw<20000?10:raw<50000?50:raw<200000?100:raw<500000?500:1000;
    const price=raw-raw%tick, cost=p.shares*p.limitPrice, value=price*p.shares;
    return sum+cost-value+2*Math.ceil(cost/1000)+Math.ceil(3*value/1000)+Math.ceil(value/1000);
  },0));
  const krw=n=>n.toLocaleString('ko-KR')+'원';
  assert.deepEqual(await page.eval('Array.from(document.querySelectorAll(".batch-downside-values dd"),e=>e.textContent)'),
    losses.map(krw));
  const limit=signing.limits.daily.limitKrw;
  const warning=await page.eval('document.querySelector(".batch-downside-limit").textContent');
  assert.ok(warning.includes(krw(limit)));
  if(losses[2]>limit)assert.ok(warning.includes(krw(losses[2]-limit)));
  assert.equal(await page.eval('!!document.querySelector(".batch-downside-limit[data-warn]")'),losses[2]>=limit);
  assert.equal((await appOrders()).length,before);
  await shot('3-sheet');
  step('승인 직전 매수 '+buys.length+'건의 동반 하락 손실 합계와 일일 기준 대조');
  await page.eval('document.querySelector("#batch-sign").click()');
  assert.equal((await appOrders()).length,before);
  await press('Escape');
  await page.until('!'+sheet);
  step('전체 목록 확인, 합성 클릭 무시 및 취소');
  await approve();
  await page.click('#batch-sign');
  await page.until('!!document.querySelector(".sheet-result")',45000);
  const orders=await appOrders();
  assert(orders.length>before&&orders.length<=before+count,await page.eval('document.querySelector(".sheet-result").innerText'));
  assert.equal(new Set(orders.map(o=>o.id)).size,orders.length);
  step(await page.eval('document.querySelector(".sheet-result").innerText'));
  await shot('4-result');
  await page.click('#sheet-body .is-ghost');
  await page.click('#stop');
  await page.until('document.body.dataset.stopped==="true"||document.body.dataset.stopped===""||!!document.body.dataset.stopped');
  assert.equal((await snap()).stop.active, true);
  assert.equal(await page.eval('!!document.querySelector(".prop-approve:not([disabled])")'), false);
  await shot('6-stopped');
  step('긴급 정지: 승인 버튼 모두 잠김');
  await page.click('#resume');
  for (let i = 0; i < 50 && (await snap()).stop.active; i++) await wait(200);
  assert.equal((await snap()).stop.active, false);
  step('패스키로 정지 해제');

  for (const [w, h] of [[1440, 900], [1100, 800], [390, 844]]) {
    await page.size(w, h);
    for (const tab of ['dashboard', 'orders', 'circuit', 'chart', 'records']) {
      await page.eval(`document.querySelector('[data-tab=${tab}]').click()`);
      await wait(500);
      assert(await page.eval('document.documentElement.scrollWidth<=innerWidth+1'), tab + ' 가로 넘침 ' + w);
      await shot(`7-${w}-${tab}`);
    }
  }
  assert.deepEqual(page.problems, []);
  step('세 화면 크기, 화면 오류 0건');
} finally {
  watcher?.kill();
  await page?.close();
  child.kill();
  await wait(800);
  await rm(root, {recursive: true, force: true}).catch(() => {});
}
