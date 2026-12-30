// Stock Desk 데스크톱 앱 서버. 127.0.0.1 전용. 당일·회차·단건 권한은 엔진에서 검증한다.
//   node desk-app/server.mjs            실계좌 조회 + 패스키 승인 주문
//   node desk-app/server.mjs --demo     가짜 계좌·가짜 시세 (실제 접속 없음)
//   --no-window  창을 열지 않는다      --check  설정만 점검하고 끝낸다
import {createServer, request as httpRequest} from 'node:http';
import {spawn} from 'node:child_process';
import {popup} from './lib/alerts.js';
import {createBenchmark} from './lib/benchmark.js';
import {WATCH_LIMIT} from './lib/focus.js';
import {createDerivatives} from './lib/derivatives.js';
import {createSnapshotStream} from './lib/snapshot-stream.js';
import {ensureAutoApproveConfig, readAutoApproveConfig, sameToken} from './lib/auto-approve.js';
import {readFile, writeFile, rename, lstat, mkdir, unlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join, resolve, dirname, extname} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {randomUUID, randomBytes, createHash, timingSafeEqual} from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, '..');
export const PORT = 31847;
export const DEMO_PORT = 31848; // 실전 앱이 켜져 있어도 데모를 따로 열 수 있다.
export const ORIGIN = 'http://localhost:' + PORT;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; " +
  "img-src 'self' data:; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** HTTP 계층. engine 은 snapshot()/action() 만 쓴다. */
export function createAppServer({engine, web = join(here, 'web'), launchKey, port = PORT, autoApproveRoot = null, benchmark, indices}) {
  const nonces = new Map(), sessions = new Set();
  const issueNonce = () => {
    const nonce = randomBytes(24).toString('base64url');
    for (const [value, expires] of nonces) if (expires < Date.now()) nonces.delete(value);
    nonces.set(nonce, Date.now() + 120000);
    return nonce;
  };
  const cookie = port === DEMO_PORT ? 'stock_desk_demo=' : 'stock_desk=';
  const known = req => (req.headers.cookie ?? '').split(/;\s*/)
    .some(part => part.startsWith(cookie) && sessions.has(part.slice(cookie.length)));
  const send = (res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };
  const body = async req => {
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 32768) throw Error('too large');
    }
    return JSON.parse(text || '{}');
  };
  let watcherTimer = null;
  let watcherAt = 0;
  const watcherConnected = () => {
    const age = Date.now() - watcherAt;
    return !!watcherTimer && age >= 0 && age < 15000;
  };
  const screen = () => {
    const s = engine.snapshot();
    if (benchmark && s.portfolio) s.benchmark = benchmark(s.portfolio.totalAssetKrw);
    if (s.daily) {
      s.daily.connected = watcherConnected();
      if (!s.daily.connected && s.daily.next?.canStart) {
        s.daily.next.canStart = false;
        s.daily.next.reason = '자동 승인 프로그램의 연결을 기다리고 있습니다.';
      }
      if (!s.daily.connected && s.daily.canStart) {
        s.daily.canStart = false;
        s.daily.reason = '자동 승인 프로그램의 연결을 기다리고 있습니다.';
      }
    }
    return s;
  };
  function markWatcher() {
    const first = !watcherConnected();
    watcherAt = Date.now();
    clearTimeout(watcherTimer);
    watcherTimer = setTimeout(() => { watcherTimer = null; broadcast(); }, 15000);
    watcherTimer.unref();
    if (first) broadcast();
  }
  const stream = createSnapshotStream(screen);
  const {broadcast} = stream;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    try {
      // DNS 재바인딩 차단: 정확한 호스트만.
      if (req.headers.host !== 'localhost:' + port) return send(res, 403, {ok: false});
      const path = new URL(req.url, ORIGIN).pathname;
      if (autoApproveRoot && (path === '/api/auto-snapshot' || path === '/api/auto-approve')) {
        if (req.headers.origin) return send(res, 403, {ok: false, error: {code: 'origin', message: '브라우저 요청은 허용하지 않습니다.'}});
        const cfg = await readAutoApproveConfig(autoApproveRoot);
        if (!cfg || !sameToken(req.headers['x-auto-approve-token'], cfg.token))
          return send(res, 401, {ok: false, error: {code: 'unauthorized', message: '자동 승인 토큰이 올바르지 않습니다.'}});
        if (req.method === 'GET' && path === '/api/auto-snapshot') {
          if (cfg.enabled && req.headers['x-stock-watcher'] === 'active') markWatcher();
          const s = engine.autoSnapshot?.() ?? engine.snapshot();
          return send(res, 200, {
            ok: true,
            enabled: cfg.enabled,
            snapshot: {
              mode: s.mode, now: s.now,
              daily: {active: !!s.daily?.active, ready: !!s.daily?.ready},
              market: s.market,
              stop: s.stop,
              lock: s.lock,
              account: {enrolled: Boolean(s.account?.enrolled)},
              batch: s.daily?.ready ? s.batch : null,
            },
          });
        }
        if (req.method === 'POST' && path === '/api/auto-approve') {
          if (req.headers['content-type'] !== 'application/json') return send(res, 403, {ok: false});
          if (!cfg.enabled) return send(res, 403, {ok: false, error: {code: 'disabled', message: '자동 승인이 비활성화되어 있습니다.'}});
          if (typeof engine.autoApproveBatch !== 'function') return send(res, 404, {ok: false});
          const input = await body(req);
          try {
            const result = await engine.autoApproveBatch({batch: input.batch});
            send(res, 200, {ok: true, result: result ?? null});
          } catch (error) {
            const explained = typeof error?.code === 'string' && !error.syscall && !error.code.startsWith('ERR_');
            send(res, 409, {ok: false, error: explained
              ? {code: error.code, message: error.message}
              : {code: 'blocked', message: '자동 승인 처리하지 못했습니다. 상태와 한국투자증권 내역을 확인하세요.'}});
          }
          broadcast();
          return;
        }
        return send(res, 405, {ok: false});
      }
      if (req.method === 'POST' && path === '/launch') {
        // 두 번째 실행: 로컬 파일의 키를 아는 실행기만 새 1회용 nonce 를 받는다.
        if (!same(req.headers['x-launch-key'], launchKey) || req.headers.origin) return send(res, 403, {ok: false});
        return send(res, 200, {ok: true, nonce: issueNonce()});
      }
      const origin = 'http://localhost:' + port;
      if (req.method === 'POST' && (path === '/api' || path === '/api/session')) {
        if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json' ||
          req.headers['x-desk'] !== '1') return send(res, 403, {ok: false});
        const input = await body(req);
        if (path === '/api/session') {
          if (known(req)) return send(res, 200, {ok: true});
          const expires = nonces.get(input.nonce);
          nonces.delete(input.nonce);
          if (!(expires > Date.now())) return send(res, 401, {ok: false, error: {code: 'session', message: '앱 아이콘으로 다시 열어 주세요.'}});
          const session = randomUUID();
          sessions.add(session);
          res.setHeader('Set-Cookie', cookie + session + '; HttpOnly; SameSite=Strict; Path=/');
          return send(res, 200, {ok: true});
        }
        if (!known(req)) return send(res, 401, {ok: false, error: {code: 'session', message: '앱 아이콘으로 다시 열어 주세요.'}});
        try {
          if (typeof input.action !== 'string') throw Error('bad');
          if (input.action === 'daily.options' || input.action === 'daily.verify') {
            if (!watcherConnected() || !autoApproveRoot || !(await readAutoApproveConfig(autoApproveRoot))?.enabled)
              return send(res, 409, {ok: false, error: {code: 'offline', message: '자동 승인 프로그램 연결을 확인하세요.'}});
          }
          const result = await engine.action(input.action, input.payload ?? {});
          send(res, 200, {ok: true, result: result ?? null});
        } catch (error) {
          // 엔진이 코드를 붙인 설명만 화면에 보낸다. 시스템 오류 등 그 밖의 원문은 감춘다.
          const explained = typeof error?.code === 'string' && !error.syscall && !error.code.startsWith('ERR_');
          send(res, 409, {ok: false, error: explained
            ? {code: error.code, message: error.message}
            : {code: 'blocked', message: '처리하지 못했습니다. 상태를 확인하고, 주문을 전송했다면 한국투자증권 내역을 먼저 확인하세요.'}});
        }
        broadcast();
        return;
      }
      if (req.method !== 'GET') return send(res, 405, {ok: false});
      // 지수 표시는 거래 엔진·잔고·승인 상태와 분리한다.
      if (path === '/api/indices') {
        if (!known(req)) return send(res, 401, {ok:false});
        try { return send(res, 200, await indices()); }
        catch { return send(res, 503, {ok:false}); }
      }
      if (path === '/api/events') {
        if (!known(req)) return send(res, 401, {ok: false});
        res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive'});
        stream.attach(res);
        return;
      }
      if (path === '/api/health') return send(res, 200, {ok: true, app: 'stock-desk'});
      // 정적 파일: web/ 바로 아래의 이름만. 상태 폴더는 절대 서빙하지 않는다.
      const name = path === '/' ? 'index.html' : path.slice(1);
      if (!/^[A-Za-z0-9._-]+$/.test(name) || name.startsWith('.') || !types[extname(name)]) return send(res, 404, {ok: false});
      let data;
      try { data = await readFile(join(web, name)); }
      catch { return send(res, 404, {ok: false}); }
      res.setHeader('Content-Type', types[extname(name)]);
      res.end(data);
    } catch {
      if (!res.headersSent) send(res, 400, {ok: false});
      else res.end();
    }
  });
  const heartbeat = setInterval(() => broadcast(), 5000);
  heartbeat.unref();
  function closeStreams() {
    clearInterval(heartbeat);
    clearTimeout(watcherTimer);
    stream.close();
  }
  server.on('close', closeStreams);
  return {server, issueNonce, broadcast, connections: stream.size, closeStreams,
    watcherConnected};
}

function openWindow(nonce, port, preview = false) {
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
    .filter(Boolean).map(base => join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(existsSync);
  if (!edge) throw Error('Microsoft Edge 를 찾지 못했습니다.');
  return new Promise((resolve, reject) => {
    const child = spawn(edge, ['--app=http://localhost:' + port + (preview && port===DEMO_PORT ? '/?preview=1#' : '/#') + nonce, '--window-size=1440,940'],
      {detached: true, stdio: 'ignore', windowsHide: false});
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

// 이미 떠 있으면 새 창만 연다.
function reuse(launchKey, port) {
  return new Promise(done => {
    const req = httpRequest({host: '127.0.0.1', port, path: '/launch', method: 'POST',
      headers: {host: 'localhost:' + port, 'x-launch-key': launchKey}, timeout: 3000}, res => {
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => {
        try { done(res.statusCode === 200 ? JSON.parse(text).nonce : null); } catch { done(null); }
      });
    });
    req.on('error', () => done(null));
    req.on('timeout', () => req.destroy());
    req.end();
  });
}

export async function privateConfig(privateRoot) {
  const {kisBalanceConfig} = await import('../lib/krx-broker.js');
  const file = join(privateRoot, 'kis-vts', 'account.env');
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || info.size >= 8192) throw Error('config');
  const raw = await readFile(file, 'utf8');
  const binding = createHash('sha256').update(raw).digest('hex');
  if (binding !== (await readFile(join(privateRoot, 'readonly.binding'), 'utf8')).trim()) throw Error('config');
  const values = Object.fromEntries(raw.trim().split(/\r?\n/)
    .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  return kisBalanceConfig({...values, KIS_MODE: 'real'}, {allowReal: true});
}

// 데모는 언제 열어도 연습할 수 있게 장중 시각으로 맞춘다. 실계좌 모드는 항상 실제 시각이다.
export function demoClock(now = Date.now()) {
  const seoul = new Date(now + 9 * 3600000), minutes = seoul.getUTCHours() * 60 + seoul.getUTCMinutes();
  const weekday = d => ![0, 6].includes(d.getUTCDay());
  if (weekday(seoul) && minutes >= 545 && minutes < 840) return () => new Date();
  while (!weekday(seoul)) seoul.setUTCDate(seoul.getUTCDate() + 1);
  const offset = Date.parse(seoul.toISOString().slice(0, 10) + 'T10:05:00+09:00') - now;
  return () => new Date(Date.now() + offset);
}

// 데모는 등록한 패스키만 남기고 매번 새 계좌로 시작한다.
async function resetDemo(root) {
  for (const name of ['history.json', 'paper.json']) await unlink(join(root, name)).catch(() => {});
  const file = join(root, 'state.json');
  const old = await readFile(file, 'utf8').then(JSON.parse).catch(() => null);
  if (old?.version !== 1) return;
  await writeFile(file, JSON.stringify({...old, orders: [], used: [], loss: null,
    stop: {active: false, reason: null, at: null}, auto: {paper: false, prepare: false, intervalMin: 15}}), {mode: 0o600});
}

// 데모 포트의 주소로만 패스키를 확인한다. 실계좌 모드의 주소는 stock-desk-auth.js 에 고정돼 있다.
async function demoWebauthn() {
  const webauthn = await import('@simplewebauthn/server'), expectedOrigin = 'http://localhost:' + DEMO_PORT;
  return {...webauthn,
    verifyRegistrationResponse: o => webauthn.verifyRegistrationResponse({...o, expectedOrigin}),
    verifyAuthenticationResponse: o => webauthn.verifyAuthenticationResponse({...o, expectedOrigin})};
}

async function run(args) {
  const demo = args.includes('--demo'), check = args.includes('--check'), windowless = args.includes('--no-window');
  const autoStart = args.includes('--auto');
  const privateRoot = join(homedir(), '.market-desk-private');
  // 시험은 임시 폴더를 쓴다. 이 변수는 데모에서만 읽는다.
  const root = demo ? process.env.STOCK_DESK_DEMO_ROOT || join(privateRoot, 'desk-app-demo') : join(privateRoot, 'desk-app');
  await mkdir(root, {recursive: true, mode: 0o700});
  const instance = join(root, 'instance.json'), port = demo ? DEMO_PORT : PORT;

  if (!check) {
    const previous = await readFile(instance, 'utf8').then(JSON.parse).catch(() => null);
    if (previous?.launchKey) {
      const nonce = await reuse(previous.launchKey, port);
      if (nonce) {
        // 장중 복구 확인이 이미 열린 창이나 승인 과정을 방해하지 않게 합니다.
        if (!windowless && !args.includes('--scheduled')) await openWindow(nonce, port);
        if (process.connected) process.send({ready: true, reused: true}, () => {});
        console.log('실행 중인 Stock 앱을 사용합니다.');
        return;
      }
    }
  }

  const [{createEngine}, {approvals}] = await Promise.all([
    import('./lib/engine.js'), import('../lib/stock-desk-auth.js')]);
  let kis, universe, mask, clock = () => new Date();
  if (demo) {
    clock = demoClock();
    await resetDemo(root);
    const {createFakeKis} = await import('./lib/kis-fake.js');
    kis = createFakeKis({clock});
    universe = kis.universe;
    mask = '****0000-01';
  } else {
    const {createKisClient} = await import('./lib/kis.js');
    const config = await privateConfig(privateRoot);
    kis = createKisClient({config, route:'SOR', cacheOnly:true, tokenCache: join(root, 'token.json')});
    if(check && args.includes('--check-order')){
      const symbol=args[args.indexOf('--check-order')+1];
      if(!/^\d{6}$/.test(symbol))throw Error('symbol');
      const rows=(await kis.orders()).filter(r=>r.symbol===symbol);
      for(const row of rows.filter(r=>!r.originalNo&&!r.remaining&&r.status==='open'))
        console.log(JSON.stringify({time:row.time,cancellable:await kis.remainingFor(row.orderNo)}));
      // 조회 전용 진단. 계좌와 주문번호는 출력하지 않는다.
      console.log(JSON.stringify(rows.map(r=>({time:r.time,status:r.status,filled:r.filled,
        shares:r.shares,remaining:r.remaining,cancelled:r.cancelled,rejected:r.rejected,
        isChild:!!r.originalNo,matchedParent:rows.some(o=>o.orderNo===r.originalNo),priceGiven:r.price>0}))));
      return;
    }
    mask = '****' + config.account.slice(-4) + '-01';
  }
  const cashStocks = new Set();
  if (!universe) {
    const {fetchUniverse} = await import('../lib/krx-universe.js');
    universe = async () => {
      const {listings} = await fetchUniverse();
      const stocks = listings.filter(r => ['KOSPI', 'KOSDAQ'].includes(r.market) &&
        r.group === 'ST' && r.entryBlock === null && r.marketCapEok > 0);
      cashStocks.clear();
      for (const stock of stocks) cashStocks.add(stock.symbol);
      return stocks.sort((a, b) => b.marketCapEok - a.marketCapEok).slice(0, WATCH_LIMIT)
        .map(({symbol, name, market}) => ({symbol, name, market}));
    };
  }
  let app;
  const derivatives = demo ? null : createDerivatives(kis.request);
  const engine = await createEngine({
    derivativeRisk: derivatives?.refresh,
    watcherConnected: () => app?.watcherConnected() === true,
    root, kis, universe, mask, demo, clock,
    nasdaqChange: demo ? async()=>0 : async()=>{
      const response = await fetch('https://api.stock.naver.com/index/.IXIC/price?pageSize=3&page=1',
        {signal:AbortSignal.timeout(4000),redirect:'error'});
      if (!response.ok) return null;
      const [latest,prev] = await response.json();
      const age = Date.now()-Date.parse(latest.localTradedAt);
      const price = row=>Number(String(row.closePrice).replaceAll(',',''));
      if (!(age>=0 && age<5*86400000 && Date.parse(prev.localTradedAt)<Date.parse(latest.localTradedAt) &&
        price(prev)>0 && price(latest)>0)) return null;
      const change=(price(latest)/price(prev)-1)*100;
      return Math.abs(change-Number(latest.fluctuationsRatio))<0.02 ? change : null;
    },
    isCashStock: demo ? undefined : symbol => cashStocks.has(symbol),
    otherDesk: demo ? null : join(privateRoot, 'desktop-live.json'),
    folder: demo && process.env.STOCK_DESK_DEMO_ROOT ? join(root, 'kr') : join(project, '.market-desk', 'kr'),
    astra: demo ? async rows => rows.map(r => ({
      action: r.held ? (r.weekBps < -200 ? 'sell' : 'hold') : (r.eligible && r.weekBps > 100 ? 'buy' : 'hold'),
      reason: '데모 규칙 판단 (5일 ' + (r.weekBps / 100).toFixed(1) + '%) — Astra 호출 아님',
    })) : undefined,
    approvals: demo ? approvals(await demoWebauthn()) : approvals(),
    desktopDir: demo ? join(root, 'export') : join(homedir(), 'Desktop'),
    notify: demo || check ? null : popup,
    emit: () => app?.broadcast(),
  });
  if (demo) await mkdir(join(root, 'export'), {recursive: true});

  if (check) {
    await engine.action('refresh').catch(() => {});
    const s = engine.snapshot();
    console.log(JSON.stringify({mode: s.mode, enrolled: s.account.enrolled, market: s.market.phase,
      account: !!s.portfolio, watch: s.watch.length,
      quotes: s.watch.filter(w => w.price > 0).length, bars: s.watch.filter(w => w.bars.length >= 20).length,
      locked: !!s.lock, error: s.connection.error, ordersSent: 0}));
    await engine.close();
    return;
  }

  const launchKey = randomBytes(32).toString('base64url');
  await ensureAutoApproveConfig(root, {defaultEnabled: true});
  let readIndices;
  app = createAppServer({engine, launchKey, port, autoApproveRoot: root, benchmark:demo ? null : createBenchmark(),
    indices: async () => {
      const {createIndices} = await import('./lib/indices.js');
      readIndices ??= createIndices({demo});
      return {...await readIndices(), derivatives: derivatives?.peek() ?? null};
    }});
  await new Promise((done, fail) => {
    app.server.once('error', fail);
    app.server.listen(port, '127.0.0.1', done);
  });
  const temporary = instance + '.tmp';
  await writeFile(temporary, JSON.stringify({launchKey, pid: process.pid}), {mode: 0o600});
  await rename(temporary, instance);
  await engine.start();
  // 앱 예약 실행 자체는 당일 실전 주문 권한을 부여하지 않는다.
  if (autoStart) await engine.action('auto', {paper: true, prepare: true, intervalMin: 15}).catch(() => {});
  if (!windowless) await openWindow(app.issueNonce(), port, demo && args.includes('--preview'));
  if (process.connected) process.send({ready: true, reused: false}, () => {});
  console.log('Stock 앱 실행: http://localhost:' + port + (demo ? ' (데모)' : ''));

  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    app.closeStreams();
    await engine.close().catch(() => {});
    await unlink(instance).catch(() => {});
    app.server.close();
    setTimeout(() => process.exit(0), 500).unref();
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  // 창이 모두 닫히고 장 시간이 아니면 30분 뒤 종료.
  let idle = Date.now();
  setInterval(() => {
    // 유휴 시간 확인에는 차트·판단 내역이 필요 없다. 상태를 읽지 못하면 임의 종료하지 않는다.
    if (closing) return;
    try {
      const {market, daily} = engine.autoSnapshot();
      if (daily?.next?.reserved || app.connections() || market.phase === 'open' || market.phase === 'pre' || market.analysisActive) idle = Date.now();
      else if (Date.now() - idle > 1800000) close();
    } catch { idle = Date.now(); }
  }, 30000).unref();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch(error => {
    if (process.connected) process.send({ready: false}, () => {});
    console.error(error?.code === 'EADDRINUSE'
      ? '앱 포트를 다른 프로그램(이전 Stock 주문 앱 등)이 사용 중입니다. 먼저 종료하세요.'
      : 'Stock 앱 설정을 확인하세요. 주문은 전송되지 않았습니다.');
    process.exitCode = 1;
  });
