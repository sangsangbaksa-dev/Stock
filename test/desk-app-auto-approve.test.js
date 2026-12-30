import test from 'node:test';
import {risingBars} from './fixtures/desk-app-signals.js';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile, mkdir, unlink} from 'node:fs/promises';
import {execFile, spawn} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:http';
import {createEngine} from '../desk-app/lib/engine.js';
import {createFakeKis} from '../desk-app/lib/kis-fake.js';
import {createAppServer} from '../desk-app/server.mjs';
import {ensureAutoApproveConfig, AUTO_APPROVE_FILE} from '../desk-app/lib/auto-approve.js';

const execFileAsync = promisify(execFile);

function fakeApprovals() {
  let pending = null, grant = null;
  return {
    revoke() { pending = grant = null; },
    async options(key, id, binding) {
      pending = {id, binding};
      return {challenge: 'c-' + id};
    },
    async verify(key, id, binding, response) {
      if (!pending || pending.id !== id || pending.binding !== binding || response?.ok !== true) throw Error('blocked');
      pending = null;
      if (!key) return {id: 'cred-1', publicKey: 'pk', counter: 1};
      grant = {id, binding, expires: Date.now() + 30000};
      return {...key, counter: key.counter + 1};
    },
    consume(id, binding) {
      const g = grant;
      grant = null;
      if (!g || g.id !== id || g.binding !== binding) throw Error('blocked');
      return g.expires;
    },
  };
}

function httpCall(port, path, {method = 'GET', headers = {}, body} = {}) {
  return new Promise((done, fail) => {
    const req = request({host: '127.0.0.1', port, path, method, headers: {host: 'localhost:' + port, ...headers}}, res => {
      let text = '';
      res.on('data', c => { text += c; });
      res.on('end', () => done({status: res.statusCode, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })()}));
    });
    req.on('error', fail);
    req.end(body);
  });
}

async function authorize(engine) {
  const {id} = await engine.action('daily.options');
  await engine.action('daily.verify', {id, response: {ok: true}});
  assert.equal(engine.snapshot().daily.active, true);
}
async function setupDemoAutoServer(t, {time = '10:05', armed = true, oldInput = false, sell = false} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'desk-auto-approve-'));
  let now = new Date('2026-12-29T' + time + ':00+09:00');
  const clock = () => new Date(+now);
  const setTime = (at, day = '2026-12-29') => { now = new Date(day + 'T' + at + ':00+09:00'); };
  const kis = createFakeKis({clock});
  kis.dailyBars = risingBars(kis.dailyBars);
  const engine = await createEngine({
    root: dir,
    folder: join(dir, 'kr'),
    kis,
    universe: kis.universe,
    mask: '****0000-01',
    demo: true,
    clock,
    astra: async rows => {
      let picked = false;
      return rows.map((r, i) => {
        if (sell) return {action: i === 0 && r.held ? 'sell' : 'hold', reason: '가상 매도'};
        const buy = (oldInput ? i === 0 : !picked) && !r.held && r.eligible;
        if (buy) picked = true;
        return {action: buy ? 'buy' : 'hold', reason: '테스트 자동 승인 후보'};
      });
    },
    approvals: fakeApprovals(),
    desktopDir: join(dir, 'export'),
    notify: null,
  });
  await engine.action('refresh');
  await engine.action('enroll.options');
  await engine.action('enroll.verify', {response: {ok: true}});
  await engine.action('auto', {paper: true, prepare: true, intervalMin: 15});
  if (armed) await authorize(engine);
  await engine.tick();
  const cfg = await ensureAutoApproveConfig(dir, {defaultEnabled: true});
  const port = 39200 + Math.floor(Math.random() * 500);
  const app = createAppServer({engine, launchKey: 'k'.repeat(43), port, autoApproveRoot: dir});
  await new Promise(done => app.server.listen(port, '127.0.0.1', done));
  t.after(async () => {
    app.server.closeAllConnections();
    app.server.close();
    await engine.close();
    await rm(dir, {recursive: true, force: true, maxRetries: 8, retryDelay: 120});
  });
  const poll = async (...args) => {
    const cmd = join(process.cwd(), 'desk-app', 'auto_approver.py');
    const {stdout} = await execFileAsync(process.platform === 'win32' ? 'python' : 'python3',
      [cmd, '--demo', '--once', '--port', String(port), '--root', dir, ...args], {timeout: 15000});
    return JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
  };
  return {dir, engine, app, port, cfg, kis, setTime, poll};
}

test('Python auto_approver.py processes ready batch, blocks duplicates, rejects bad tokens, and respects Emergency Stop', async t => {
  const {dir, engine, port, cfg} = await setupDemoAutoServer(t);
  const snap0 = engine.snapshot();
  assert.ok(snap0.batch && snap0.batch.items.length === 1, 'should have 1 ready candidate');
  const originalBatch = snap0.batch;

  // 1. Missing / invalid token and browser Origin are rejected
  assert.equal((await httpCall(port, '/api/auto-snapshot')).status, 401);
  assert.equal((await httpCall(port, '/api/auto-snapshot', {headers: {'x-auto-approve-token': 'wrong'}})).status, 401);
  assert.equal((await httpCall(port, '/api/auto-snapshot', {
    headers: {'x-auto-approve-token': cfg.token, origin: 'http://localhost:' + port},
  })).status, 403);
  assert.equal((await httpCall(port, '/api/auto-approve', {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-auto-approve-token': 'wrong'},
    body: JSON.stringify({batch: originalBatch}),
  })).status, 401);

  // 2. Python --dry-run detects batch without submitting
  const pyExe = process.platform === 'win32' ? 'python' : 'python3';
  const scriptPath = join(process.cwd(), 'desk-app', 'auto_approver.py');
  const dry = await execFileAsync(pyExe, [scriptPath, '--demo', '--once', '--dry-run', '--port', String(port), '--root', dir]);
  const dryJson = JSON.parse(dry.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(dryJson.status, 'dry_run');
  assert.equal(engine.snapshot().orders.length, 0);

  // 3. Python --once submits the ready batch automatically
  const run1 = await execFileAsync(pyExe, [scriptPath, '--demo', '--once', '--port', String(port), '--root', dir]);
  const run1Json = JSON.parse(run1.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(run1Json.status, 'submitted');
  assert.equal(run1Json.result.accepted.length, 1);
  assert.equal(engine.snapshot().orders.length, 1);

  // 4. Duplicate submission of the exact same batch is rejected (409 changed/used)
  const dup = await httpCall(port, '/api/auto-approve', {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-auto-approve-token': cfg.token},
    body: JSON.stringify({batch: originalBatch}),
  });
  assert.equal(dup.status, 409);
  assert.equal(engine.snapshot().orders.length, 1);

  // 5. Emergency Stop blocks auto-approve
  await engine.action('stop', {reason: '테스트 정지'});
  const runStop = await execFileAsync(pyExe, [scriptPath, '--demo', '--once', '--port', String(port), '--root', dir]);
  const runStopJson = JSON.parse(runStop.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(runStopJson.status, 'emergency_stop');

  const directStop = await httpCall(port, '/api/auto-approve', {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-auto-approve-token': cfg.token},
    body: JSON.stringify({batch: originalBatch}),
  });
  assert.equal(directStop.status, 409);
  assert.equal(directStop.json.error.code, 'stopped');

  // 6. Disabling via auto-approve.json blocks requests immediately (403 disabled)
  await execFileAsync(pyExe, [scriptPath, '--demo', '--disable', '--root', dir]);
  const savedCfg = JSON.parse(await readFile(join(dir, AUTO_APPROVE_FILE), 'utf8'));
  assert.equal(savedCfg.enabled, false);
  const disabledCall = await httpCall(port, '/api/auto-approve', {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-auto-approve-token': cfg.token},
    body: JSON.stringify({batch: originalBatch}),
  });
  assert.equal(disabledCall.status, 403);
  assert.equal(disabledCall.json.error.code, 'disabled');
});

test('reproduce first holding fixture bug, and leave falling minutes to the model', async t => {
  const old = await setupDemoAutoServer(t, {oldInput: true});
  assert.equal(old.engine.snapshot().batch, null);
  assert.equal((await old.poll()).status, 'idle');
  const down = await setupDemoAutoServer(t, {time: '10:15'});
  const s = down.engine.snapshot();
  assert.equal(s.daily.ready, true);
  assert.deepEqual(s.proposals.map(p => [p.side, p.status]), [['buy', 'ready']]);
  assert.equal(old.kis.posts + down.kis.posts, 0);
});

test('registration, invalid authentication and manual analysis never authorize a scheduled POST', async t => {
  const {engine, poll, kis, port, cfg} = await setupDemoAutoServer(t, {armed: false});
  const {batch} = engine.snapshot();
  assert.ok(batch?.items.length);
  assert.equal((await poll()).status, 'awaiting_authorization');
  const send = value => httpCall(port, '/api/auto-approve', {
    method: 'POST', headers: {'content-type':'application/json','x-auto-approve-token':cfg.token},
    body: JSON.stringify({batch: value}),
  });
  assert.equal((await send(batch)).json.error.code, 'auth');
  const {id} = await engine.action('daily.options');
  await assert.rejects(engine.action('daily.verify', {id, response: {ok: false}}), {code:'auth'});
  await assert.rejects(engine.action('daily.verify', {id, response: {ok: true}}), {code:'auth'});
  await authorize(engine);
  assert.equal((await send(batch)).json.error.code, 'changed');
  await engine.action('analyze');
  const manual = engine.snapshot().batch;
  assert.ok(manual);
  assert.equal((await send(manual)).json.error.code, 'changed');
  assert.equal((await poll()).status, 'idle');
  assert.equal(kis.posts, 0);
});

test('07:30 morning rehearsal, first two rounds reference only, subsequent 15-minute round and one fill', async t => {
  const {engine, setTime, poll, kis} = await setupDemoAutoServer(t, {time: '07:30'});
  const at = time => new Date('2026-12-29T' + time + ':00+09:00').toISOString();
  for (const [time, next] of [['07:30','07:45'], ['07:45','08:00'], ['08:00','08:15']]) {
    setTime(time);
    await engine.tick();
    const s = engine.snapshot();
    assert.equal(s.daily.active, true);
    assert.equal(s.auto.nextAt, at(next));
    assert.equal(s.analysis.at, at(time));
    assert.equal(s.analysis.reference, time < '08:00');
    assert.equal(s.daily.ready, false);
    assert.equal((await poll()).status, 'idle');
    assert.equal(kis.posts, 0);
  }
  setTime('10:00');
  await engine.tick();
  assert.equal(engine.snapshot().daily.ready, true);
  assert.equal((await poll()).status, 'submitted');
  assert.equal((await poll()).status, 'idle');
  assert.equal(kis.posts, 1);
  setTime('10:01');
  await engine.action('sync');
  assert.equal(engine.snapshot().orders[0].status, 'filled');
  setTime('20:00');
  await engine.tick();
  assert.equal(engine.snapshot().daily.active, false);
  await assert.rejects(engine.action('daily.options'), {code:'blocked'});
  setTime('07:30', '2026-12-30');
  await engine.tick();
  assert.equal(engine.snapshot().daily.active, false);
  assert.equal(kis.posts, 1);
});

test('daily authorization is revoked by stop, configuration changes or KIS.STOP', async t => {
  const {engine, poll, dir, kis} = await setupDemoAutoServer(t);
  await engine.action('daily.cancel');
  assert.equal((await poll()).status, 'awaiting_authorization');
  await authorize(engine);
  await engine.action('auto', {intervalMin:30});
  assert.equal(engine.snapshot().daily.active, false);
  await assert.rejects(engine.action('daily.options'), {code:'blocked'});
  await engine.action('auto', {intervalMin:15});
  await authorize(engine);
  await mkdir(join(dir,'kr'), {recursive:true});
  const stop = join(dir,'kr','KIS.STOP');
  await writeFile(stop,'test');
  await engine.action('sync');
  assert.equal((await poll()).status, 'emergency_stop');
  await unlink(stop);
  await engine.action('sync');
  assert.equal((await poll()).status, 'awaiting_authorization');
  assert.equal(kis.posts, 0);
});

test('rejected and unknown orders cannot be reported as submitted or resent', async t => {
  for (const [fault, result] of [['rejected','stopped'], ['dropped','unknown']]) {
    const {engine, kis, poll} = await setupDemoAutoServer(t);
    kis.scenario[fault] = true;
    assert.equal((await poll()).status, result);
    if (fault === 'dropped') assert.equal(engine.snapshot().daily.active, false);
    await poll();
    assert.equal(kis.posts, 1);
  }
});


test('continuous watcher waits for owner, sells once on a new scheduled signal and observes the fill', async t => {
  const {engine, kis, dir, port, setTime} = await setupDemoAutoServer(t, {time:'09:45', armed:false, sell:true});
  const watcher = spawn(process.platform === 'win32' ? 'python' : 'python3',
    [join(process.cwd(), 'desk-app', 'auto_approver.py'), '--demo', '--quiet', '--interval', '0.5',
      '--port', String(port), '--root', dir], {windowsHide:true, stdio:'ignore'});
  try {
    await wait(900);
    assert.equal(watcher.exitCode, null);
    assert.equal(kis.posts, 0);
    await authorize(engine);
    await wait(600);
    assert.equal(kis.posts, 0);
    setTime('10:00');
    await engine.tick();
    for (let i=0; i<60 && !kis.posts; i++) await wait(100);
    await wait(750);
    assert.equal(kis.posts, 1);
    setTime('10:01');
    await engine.action('sync');
    const order = engine.snapshot().orders[0];
    assert.equal(order.side, 'sell');
    assert.equal(order.status, 'filled');
    await engine.action('daily.cancel');
    setTime('10:15');
    await engine.tick();
    await wait(650);
    assert.equal(kis.posts, 1);
  } finally {
    if (watcher.exitCode === null && watcher.signalCode === null) {
      const done = new Promise(resolve => watcher.once('exit', resolve));
      watcher.kill();
      await done;
    }
  }
});


test('정상 접수 후 같은 당일 승인으로 다음 정기 회차에서 다른 종목 매수', async t=>{
  const {engine,kis,poll,setTime}=await setupDemoAutoServer(t,{time:'10:00'});
  assert.equal((await poll()).status,'submitted');
  setTime('10:01');
  await engine.action('sync');
  assert.equal(engine.snapshot().orders[0].status,'filled');
  assert.equal(engine.snapshot().daily.active,true);
  for(const time of ['10:15','10:30','10:45','11:00']){
    setTime(time);
    await engine.tick();
    if(engine.snapshot().daily.ready)break;
  }
  assert.equal((await poll()).status,'submitted');
  assert.equal(kis.posts,2);
  assert.equal(new Set(engine.snapshot().orders.map(o=>o.symbol)).size,2);
  assert.equal(engine.snapshot().daily.active,true);
});
test('응답 유실 후 전량 체결 확인 시 즉시 대조로 당일 승인 유지, 같은 회차 재전송 금지',async t=>{
  const {engine,kis,poll,setTime}=await setupDemoAutoServer(t);
  kis.scenario.lostAck=true;
  assert.ok(['submitted','partial'].includes((await poll()).status));
  setTime('10:06');
  await engine.action('sync');
  const s=engine.snapshot();
  assert.equal(s.orders[0].status,'filled');
  assert.equal(s.daily.active,true);
  assert.equal(s.daily.ready,false);
  assert.match(s.pipeline.find(p=>p.key==='approval').detail,/당일 승인 유지/);
  await poll();
  assert.equal(kis.posts,1);
});
