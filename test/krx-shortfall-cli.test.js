import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const cli = fileURLToPath(new URL('../scripts/krx-shortfall.mjs', import.meta.url));
async function workspace(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'krx-shortfall-test-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const run = (...args) => {
    const child = spawnSync(process.execPath, [cli, ...args], {
      cwd, encoding: 'utf8', timeout: 5_000,
      env: { ...process.env, MARKET_DESK_DIR: join(cwd, 'do-not-touch') }
    });
    assert.ifError(child.error);
    return child;
  };
  const write = (name, contents) => writeFile(join(cwd, name),
    typeof contents === 'string' || Buffer.isBuffer(contents) ? contents : JSON.stringify(contents));
  const sample = () => {
    const result = run('--example');
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
  };
  return { cwd, run, write, sample };
}

test('CLI example round-trips as hypothetical JSON and never writes the input or selected ledger directory', async t => {
  const { cwd, run, write, sample } = await workspace(t);
  const input = sample();
  assert.equal(input.scope, 'hypothetical-paper');
  assert.equal(input.decisionBasis, 'pre-frozen');
  await write('sample.json', input);
  await mkdir(join(cwd, 'do-not-touch'));
  const sentinel = join(cwd, 'do-not-touch', 'ledger.json');
  await writeFile(sentinel, 'do not read or change');
  const result = run('sample.json');
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const score = JSON.parse(result.stdout);
  assert.equal(score.hypothetical, true);
  assert.equal(score.filledShortfallWon, 8_150);
  assert.equal(score.missedQuantityPenaltyWon, 30_000);
  assert.equal(score.implementationShortfallWon, 38_150);
  assert.equal(await readFile(sentinel, 'utf8'), 'do not read or change');
  assert.equal(await readFile(join(cwd, 'sample.json'), 'utf8'), JSON.stringify(input));
  assert.deepEqual((await readdir(cwd)).sort(), ['do-not-touch', 'sample.json']);
  assert.deepEqual(await readdir(join(cwd, 'do-not-touch')), ['ledger.json']);
});

test('CLI emits incomplete JSON without confusing unavailable fill records and confirmed no fills', async t => {
  const { run, write, sample } = await workspace(t);
  const payload = sample();
  payload.sample.fills = null;
  await write('sample.json', payload);
  const missing = run('sample.json');
  assert.equal(missing.status, 2);
  assert.equal(missing.stderr, '');
  assert.equal(JSON.parse(missing.stdout).implementationShortfallWon, null);
  payload.sample.fills = [];
  await write('sample.json', payload);
  const noFill = run('sample.json');
  assert.equal(noFill.status, 0);
  const score = JSON.parse(noFill.stdout);
  assert.equal(score.filledQuantity, 0);
  assert.equal(score.implementationShortfallWon, 50_000);
  delete payload.sample.evaluation.markPriceWon;
  await write('sample.json', payload);
  const noMark = run('sample.json');
  assert.equal(noMark.status, 2);
  assert.equal(JSON.parse(noMark.stdout).missedQuantityPenaltyWon, null);
});

test('CLI rejects live/unknown wrappers, absent frozen intent, unknown nested fields and invalid clock order without echo', async t => {
  const { run, write, sample } = await workspace(t);
  const path = 'sensitive-input-name.json';
  const credential = 'never-print-this-value';
  const changes = [
    x => { x.scope = credential; },
    x => { x.decisionBasis = 'next-open-resized'; },
    x => { x.schema = '1'; },
    x => { x.apiKey = credential; },
    x => { x.sample.decision.private = credential; },
    x => { x.sample.fills[0].token = credential; },
    x => { delete x.sample.decision.quantity; },
    x => { x.sample.decision.priceWon = null; },
    x => { delete x.sample.evaluation.at; },
    x => { x.sample.evaluation.at = x.sample.decision.at; },
    x => { x.sample.fills[0].at = '2024-03-04T05:00:00.001Z'; }
  ];
  const baseline = sample();
  for (const change of changes) {
    const payload = structuredClone(baseline);
    change(payload);
    await write(path, payload);
    const rejected = run(path);
    assert.equal(rejected.status, 1);
    assert.equal(rejected.stdout, '');
    assert.ok(rejected.stderr.trim());
    assert.ok(!rejected.stderr.includes(credential) && !rejected.stderr.includes(path));
  }
});

test('CLI rejects malformed or non-UTF-8 JSON, oversize, directory, missing file and extra/unknown arguments', async t => {
  const { cwd, run, write } = await workspace(t);
  await write('bad.json', '{"private-value"');
  await write('encoding.json', Buffer.from([123, 0xff, 125]));
  await write('oversize.json', Buffer.alloc(2 * 1024 * 1024 + 1, 0x20));
  await mkdir(join(cwd, 'directory'));
  for (const args of [[], ['bad.json'], ['encoding.json'], ['oversize.json'], ['directory'],
    ['missing-file'], ['--live'], ['--example', 'extra']]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.trim());
    assert.ok(!result.stderr.includes('private-value') && !result.stderr.includes('missing-file'));
  }
});

test('CLI refuses a symlink even when its target would be a valid paper sample', async t => {
  const { cwd, run, write, sample } = await workspace(t);
  await write('sample.json', sample());
  try {
    await symlink(join(cwd, 'sample.json'), join(cwd, 'alias.json'), 'file');
  } catch (error) {
    if (process.platform === 'win32' && ['EACCES', 'EPERM'].includes(error.code)) {
      t.skip('Windows developer mode or symlink privilege required');
      return;
    }
    throw error;
  }
  const result = run('alias.json');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
});

test('CLI rejects duplicate execution IDs without exposing them and accepts distinct identical trades', async t => {
  const { run, write, sample } = await workspace(t);
  const x = sample();
  const id = 'sim:opaque-record-1';
  const named = { ...x.sample.fills[0], executionId: id };
  x.sample.fills = [named, { ...named }];
  await write('case.json', x);
  const duplicated = run('case.json');
  assert.equal(duplicated.status, 1);
  assert.equal(duplicated.stdout, '');
  assert.ok(!duplicated.stderr.includes(id));
  x.sample.fills[1].executionId = 'sim:opaque-record-2';
  await write('case.json', x);
  const distinct = run('case.json');
  assert.equal(distinct.status, 0);
  assert.equal(distinct.stderr, '');
  assert.equal(JSON.parse(distinct.stdout).filledQuantity, 80);
  assert.ok(!distinct.stdout.includes(id));
});
