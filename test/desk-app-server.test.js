import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAppServer} from '../desk-app/server.mjs';

// 가짜 engine 만 사용. 외부 접속·계좌 파일 없음.
async function setup(t, indices) {
  const web = await mkdtemp(join(tmpdir(), 'stock-web-'));
  await writeFile(join(web, 'index.html'), '<!doctype html><title>x</title>');
  const calls = [];
  const engine = {
    snapshot: () => ({mode: 'demo'}),
    action: async (name, payload) => {
      calls.push([name, payload]);
      if (name === 'boom') throw Error('secret-token-12345678');
      if (name === 'refused') throw Object.assign(Error('장중이 아닙니다.'), {code: 'MARKET_CLOSED'});
      return {done: name};
    },
  };
  const port = 39000 + Math.floor(Math.random() * 900);
  const app = createAppServer({engine, web, launchKey: 'k'.repeat(43), port, indices});
  await new Promise(done => app.server.listen(port, '127.0.0.1', done));
  t.after(async () => {
    app.server.closeAllConnections();
    app.server.close();
    await rm(web, {recursive: true, force: true});
  });
  const call = (path, {method = 'GET', headers = {}, body} = {}) => new Promise((done, fail) => {
    const req = request({host: '127.0.0.1', port, path, method, headers: {host: 'localhost:' + port, ...headers}}, res => {
      let text = '';
      res.on('data', c => {
        text += c;
        if (path === '/api/events' && text.includes('data:')) req.destroy(), done({status: res.statusCode, text, headers: res.headers});
      });
      res.on('end', () => done({status: res.statusCode, text, headers: res.headers}));
    });
    req.on('error', error => req.destroyed ? null : fail(error));
    req.end(body);
  });
  const post = (path, data, extra = {}) => call(path, {method: 'POST', body: JSON.stringify(data),
    headers: {origin: 'http://localhost:' + port, 'content-type': 'application/json', 'x-desk': '1', ...extra}});
  return {app, call, post, calls, port, engine};
}

test('지수는 연결된 화면에서만 읽고 조회 장애가 거래 엔진을 호출하지 않는다', async t => {
  let reads=0;
  const {app, call, post, calls} = await setup(t, async () => {
    if (++reads>1) throw Error('private-detail');
    return {indices:[{id:'kospi'},{id:'nasdaq'}]};
  });
  assert.equal((await call('/api/indices')).status,401);
  assert.equal(reads,0);
  const cookie = (await post('/api/session', {nonce: app.issueNonce()})).headers['set-cookie'][0].split(';')[0];
  const read = () => call('/api/indices',{headers:{cookie}});
  assert.deepEqual(JSON.parse((await read()).text).indices.map(s=>s.id),['kospi','nasdaq']);
  const failed=await read();
  assert.equal(failed.status,503);
  assert.doesNotMatch(failed.text,/private-detail/);
  assert.equal((await call('/api/health')).status,200);
  assert.deepEqual(calls,[]);
});

test('화면 자료 생성 실패가 서버로 번지지 않고 다음 연결은 새 자료만 받는다', {timeout: 10000}, async t => {
  const {app, call, post, port, engine, calls} = await setup(t);
  const cookie = (await post('/api/session', {nonce: app.issueNonce()})).headers['set-cookie'][0].split(';')[0];
  const seen = [];
  await new Promise((resolve, reject) => {
    const req = request({host: '127.0.0.1', port, path: '/api/events', headers: {host: 'localhost:' + port, cookie}}, res => {
      res.on('error', e => { if (e.code !== 'ECONNRESET') reject(e); });
      res.on('close', resolve);
      res.on('data', chunk => {
        seen.push(chunk.toString());
        if (seen.length !== 1) return;
        assert.equal(app.connections(), 1);
        engine.snapshot = () => { throw Error('내부 진단 원문'); };
        assert.doesNotThrow(app.broadcast);
        assert.equal(app.connections(), 0);
      });
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(seen.length, 1);
  assert.doesNotMatch(seen.join(''), /내부 진단/);
  assert.equal((await call('/api/health')).status, 200);
  engine.snapshot = () => ({mode: 'demo', revision: 2});
  assert.match((await call('/api/events', {headers: {cookie}})).text, /"revision":2/);
  assert.equal(calls.length, 0);
  app.closeStreams();
  assert.equal(app.connections(), 0);
});

test('API needs a one-time nonce session; foreign host and origin are refused', async t => {
  const {app, call, post, calls} = await setup(t);
  assert.equal((await post('/api', {action: 'go'})).status, 401);
  assert.equal((await call('/api/events')).status, 401);
  const nonce = app.issueNonce();
  assert.equal((await post('/api/session', {nonce}, {origin: 'https://evil.example'})).status, 403);
  assert.equal((await post('/api/session', {nonce}, {host: 'evil.example'})).status, 403);
  const first = await post('/api/session', {nonce});
  assert.equal(first.status, 200);
  assert.match(first.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  assert.equal((await post('/api/session', {nonce})).status, 401, 'nonce is single use');
  const cookie = first.headers['set-cookie'][0].split(';')[0];
  assert.equal((await post('/api', {action: 'refresh'}, {cookie, origin: 'http://127.0.0.1'})).status, 403);
  assert.equal((await post('/api', {action: 'refresh'}, {cookie, 'x-desk': ''})).status, 403);
  assert.equal(calls.length, 0);
  assert.deepEqual(JSON.parse((await post('/api', {action: 'refresh'}, {cookie})).text), {ok: true, result: {done: 'refresh'}});
  assert.match((await call('/api/events', {headers: {cookie}})).text, /"mode":"demo"/);
});

test('refusals keep their explanation, unexpected errors never leak their text', async t => {
  const {app, post} = await setup(t);
  const cookie = (await post('/api/session', {nonce: app.issueNonce()})).headers['set-cookie'][0].split(';')[0];
  const refused = await post('/api', {action: 'refused'}, {cookie});
  assert.equal(refused.status, 409);
  assert.equal(JSON.parse(refused.text).error.code, 'MARKET_CLOSED');
  const boom = await post('/api', {action: 'boom'}, {cookie});
  assert.equal(boom.status, 409);
  assert.doesNotMatch(boom.text, /secret|12345678/);
});

test('launch key gates new windows; static files stay inside the web folder', async t => {
  const {call, post, port} = await setup(t);
  assert.equal((await call('/launch', {method: 'POST'})).status, 403);
  assert.equal((await call('/launch', {method: 'POST', headers: {'x-launch-key': 'k'.repeat(43), origin: 'http://localhost:' + port}})).status, 403);
  const launched = JSON.parse((await call('/launch', {method: 'POST', headers: {'x-launch-key': 'k'.repeat(43)}})).text);
  assert.equal((await post('/api/session', {nonce: launched.nonce})).status, 200);
  const page = await call('/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /script-src 'self'/);
  for (const path of ['/..%2Fserver.mjs', '/%2e%2e/server.mjs', '/.env', '/instance.json', '/sub/index.html'])
    assert.equal((await call(path)).status, 404, path);
});
