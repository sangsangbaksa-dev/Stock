import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { measureKrxExecutionShortfall } from '../lib/krx-execution-shortfall.js';

const MAX_INPUT_BYTES = 2n * 1024n * 1024n;
const usage = '사용법: npm run kr:shortfall -- <로컬 모의 입력 JSON> (예제: --example)';
const invalid = '모의 입력 파일을 읽을 수 없거나 형식·시간·수량이 유효하지 않습니다.';
const schema = 1;
const scope = 'hypothetical-paper';
const decisionBasis = 'pre-frozen';

function shape(value, required, optional = []) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function sampleOf(input) {
  if (!shape(input, ['schema', 'scope', 'decisionBasis', 'sample']) ||
      input.schema !== schema || input.scope !== scope || input.decisionBasis !== decisionBasis) throw new Error();
  const { sample } = input;
  if (!shape(sample, ['side', 'decision', 'evaluation'], ['fills']) ||
      !shape(sample.decision, ['at', 'priceWon', 'quantity']) ||
      !shape(sample.evaluation, ['at'], ['markPriceWon']) ||
      typeof sample.decision.at !== 'string' || typeof sample.evaluation.at !== 'string' ||
      !Number.isSafeInteger(sample.decision.priceWon) || !Number.isSafeInteger(sample.decision.quantity) ||
      (sample.fills != null && (!Array.isArray(sample.fills) || sample.fills.length > 10_000 ||
        !sample.fills.every(fill => shape(fill, ['at', 'quantity', 'priceWon'], ['feeWon', 'executionId']))))) throw new Error();
  return sample;
}

function sameFile(before, after) {
  return after.isFile() && before.dev === after.dev && before.ino === after.ino &&
    before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}

async function readSample(path) {
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.size < 2n || before.size > MAX_INPUT_BYTES) throw new Error();
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const file = await open(path, flags);
  try {
    if (!sameFile(before, await file.stat({ bigint: true }))) throw new Error();
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await file.read(bytes, count, bytes.length - count, count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== bytes.length - 1 || !sameFile(before, await file.stat({ bigint: true }))) throw new Error();
    return sampleOf(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, count))));
  } finally {
    await file.close();
  }
}

const [arg, ...extras] = process.argv.slice(2);
const output = value => console.log(JSON.stringify(value, null, 2));
if (!arg || extras.length || (arg.startsWith('-') && arg !== '--example')) {
  console.error(usage);
  process.exitCode = 1;
} else if (arg === '--example') {
  // Artificial prices, quantity and dates. Not a market quote or recommendation.
  output({ schema, scope, decisionBasis, sample: {
    side: 'buy',
    decision: { at: '2024-03-04T00:00:00.000Z', priceWon: 10_000, quantity: 100 },
    evaluation: { at: '2024-03-04T05:00:00.000Z', markPriceWon: 10_500 },
    fills: [{ at: '2024-03-04T01:00:00.000Z', quantity: 40, priceWon: 10_200, feeWon: 150 }]
  } });
} else {
  try {
    const result = measureKrxExecutionShortfall(await readSample(arg));
    if (result.status === 'invalid') throw new Error();
    output(result);
    if (result.status === 'incomplete') process.exitCode = 2;
  } catch {
    // Never print sample values, path, exception, native error, or provider/ledger details.
    console.error(invalid);
    process.exitCode = 1;
  }
}
