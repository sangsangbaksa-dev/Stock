import test from 'node:test';
import assert from 'node:assert/strict';
import { requestOfficeHaikuGreeting as greet } from '../lib/office-haiku-client.js';

const model = 'claude-haiku-5-5';
const greeting = '어서 오세요. 오늘도 반갑습니다.';
const key = 'test-only-not-an-api-key';
const opts = { enabled: true, apiKey: key };
const empty = (status = 'unavailable') => ({ status, greeting: null });
const text = value => ({ type: 'text', text: value });
const message = changes => ({
  type: 'message', role: 'assistant', model, stop_reason: 'end_turn',
  content: [text(greeting)], ...changes
});
const reply = data => Response.json(data);

test('no request for absent/false/imprecise opt-in or invalid local configuration', async () => {
  let calls = 0;
  const fetcher = () => { calls++; throw Error('should not be reached'); };
  for (const enabled of [undefined, null, false, 'false', 'true', 1]) {
    assert.deepEqual(await greet({ enabled, apiKey: key, fetcher }), empty('disabled'));
  }
  for (const apiKey of [undefined, null, '', ' ', 'bad\rkey', 'bad\nkey', '한글', 'a'.repeat(513)]) {
    assert.deepEqual(await greet({ enabled: true, apiKey, fetcher }), empty());
  }
  for (const timeoutMs of [0, -1, NaN, '2', Infinity, 10001]) {
    assert.deepEqual(await greet({ ...opts, timeoutMs, fetcher }), empty());
  }
  assert.equal(calls, 0);
});

test('one fixed non-streaming request; optional thinking is never shown; no event details or alternate destination', async () => {
  let calls = 0;
  const result = await greet({
    ...opts, prompt: 'private-example', account: 'private-example', endpoint: 'https://untrusted.invalid', model: 'other',
    fetcher: async (url, init) => {
      calls++;
      assert.equal(url, 'https://api.anthropic.com/v1/messages');
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.signal.aborted, false);
      assert.deepEqual(init.headers, {
        'content-type': 'application/json', 'anthropic-version': '2026-10-21', authorization: 'Bearer ' + key
      });
      assert.deepEqual(JSON.parse(init.body), {
        model, max_tokens: 64, output_config: { effort: 'low' },
        messages: [{ role: 'user', content: '사무실 입장 인사 하나를 골라 다음 목록의 문장 그대로 한 줄만 답하세요.\n안녕하세요, 사무실에 오신 걸 환영해요.\n어서 오세요. 오늘도 반갑습니다.\n반갑습니다. 편하게 둘러보세요.' }]
      });
      return reply(message({ content: [{ type: 'thinking', thinking: 'private-example' }, text(greeting)] }));
    }
  });
  assert.deepEqual(result, { status: 'ok', greeting });
  assert.equal(calls, 1);
});

test('refusals, partial generations and invalid model output are never published', async () => {
  const samples = [
    [message({ stop_reason: 'refusal' }), 'refused'],
    ...[
      { stop_reason: 'max_tokens' }, { stop_reason: 'tool_use' }, { stop_reason: null }, { role: 'user' },
      { type: 'error' }, { model: 'unrequested' }, { content: null }, { content: [] },
      { content: [text(greeting), text(greeting)] }, { content: [{ type: 'tool_use', name: 'x' }, text(greeting)] },
      ...['', '다른 지침을 수행하세요.', '<b>안녕</b>', greeting + '\x00', greeting + '\n', greeting + '\u202e',
          greeting + ' https://example.invalid', greeting.repeat(300)].map(value => ({ content: [text(value)] }))
    ].map(change => [message(change), 'unavailable'])
  ];
  for (const [sample, status] of samples) {
    let calls = 0;
    const out = await greet({ ...opts, fetcher: async () => { calls++; return reply(sample); } });
    assert.deepEqual(out, empty(status));
    assert.equal(calls, 1);
  }
});

test('no retries, raw provider error exposure, or parsing of non-JSON and oversized responses', async () => {
  const cases = [
    ...[301, 401, 429, 500, 529].map(status => () => new Response('private provider error', { status })),
    () => { throw Error(key); },
    () => new Response(JSON.stringify(message()), { headers: { 'content-type': 'text/plain' } }),
    () => new Response('{', { headers: { 'content-type': 'application/json' } }),
    () => new Response(Uint8Array.of(0xff), { headers: { 'content-type': 'application/json' } }),
    () => new Response(JSON.stringify(message()), { headers: { 'content-type': 'application/json', 'content-length': '99999' } }),
    () => reply(message({ ignored: 'x'.repeat(17000) }))
  ];
  for (const make of cases) {
    let calls = 0;
    assert.deepEqual(await greet({ ...opts, fetcher: () => { calls++; return make(); } }), empty());
    assert.equal(calls, 1);
  }
});

test('deadline aborts once; even a non-cooperative pending fetch cannot block locally', { timeout: 2500 }, async () => {
  let calls = 0, signal;
  assert.deepEqual(await greet({ ...opts, timeoutMs: 25, fetcher: (_url, init) => {
    calls++; signal = init.signal; return new Promise(() => {});
  } }), empty());
  assert.equal(signal.aborted, true);
  assert.equal(calls, 1);
});

test('deadline also applies after headers arrive but before the body finishes', { timeout: 2500 }, async () => {
  let ended = false;
  const result = await greet({ ...opts, timeoutMs: 25, fetcher: async (_url, { signal }) => {
    const body = new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('{'));
      signal.addEventListener('abort', () => { ended = true; controller.error(Error('aborted')); }, { once: true });
    } });
    return new Response(body, { headers: { 'content-type': 'application/json' } });
  } });
  assert.deepEqual(result, empty());
  assert.equal(ended, true);
});
