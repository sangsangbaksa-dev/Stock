import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read=async name=>JSON.parse(await readFile(new URL('../'+name,import.meta.url),'utf8'));

test('deployed pages keep a strict CSP and anti-framing headers',async()=>{
  const headers=(await read('vercel.json')).routes[0].headers;
  const csp=headers['Content-Security-Policy'];
  assert.match(csp,/default-src 'none'/);
  assert.match(csp,/script-src 'self';/);
  assert.doesNotMatch(csp,/script-src[^;]*(unsafe-inline|unsafe-eval|https?:|\*)/);
  assert.match(csp,/frame-ancestors 'none'/);
  assert.match(csp,/base-uri 'none'/);
  assert.match(csp,/object-src 'none'/);
  assert.equal(headers['X-Frame-Options'],'DENY');
  assert.equal(headers['X-Content-Type-Options'],'nosniff');
  assert.equal(headers['Referrer-Policy'],'no-referrer');
  assert.match(headers['Strict-Transport-Security'],/max-age=\d{8,}/);
});

test('the Pro cron config ships the same security headers',async()=>{
  const main=(await read('vercel.json')).routes[0].headers;
  const cron=Object.fromEntries((await read('vercel.cron.json')).headers[0].headers.map(h=>[h.key,h.value]));
  assert.deepEqual(cron,main);
});
