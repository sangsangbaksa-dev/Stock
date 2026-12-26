import test from 'node:test';
import assert from 'node:assert/strict';
import { market } from '../lib/pipeline.js';
import { newAccount, settleAndMark } from '../lib/performance.js';

const at = minute => `2026-11-30T14:${minute}:00.000Z`;
const bar = (t, c=105) => ({t,o:100,h:Math.max(110,c),l:Math.min(95,c),c,v:100});
const end = new Date('2026-11-30T16:00:00.000Z');
test('paper valuation does not roll a holding or its history backwards on a stale partial feed', () => {
  const before={...newAccount(),cash:9000,equity:10105,peak:10105,
    positions:{AAPL:{units:10,mark:110.5,at:at('30')}},
    asOf:at('30'),history:[{t:at('30'),value:10105}]};
  const stale=settleAndMark(before,[{symbol:'AAPL',bars:[bar(at('00'),90)]}],end);
  assert.deepEqual(stale,before);
  const fresh=settleAndMark(before,[{symbol:'AAPL',bars:[bar(at('55'),111)]}],end);
  assert.equal(fresh.positions.AAPL.mark,111);
  assert.equal(fresh.positions.AAPL.at,at('55'));
  assert.equal(fresh.history.length,2);
});

test('market normalizes timestamp variants, rejects impossible dates and excludes contradictory bars', async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({bars:{AAPL:[
    bar(at('00'),105),bar('2026-11-30T14:00:00Z',105),
    bar(at('30'),106),bar('2026-11-30T14:30:00Z',109),
    bar('2026-11-31T13:00:00Z'),
    bar('2026-11-30T15:00:00Z',108),bar('2026-11-30T15:30:00Z',109),
    bar('2026-12-01T16:00:00Z',110)
  ]}}));
  const [series]=await market(['AAPL'],new Date('2026-12-01T16:00:00.000Z'));
  assert.deepEqual(series.bars.map(b=>[b.t,b.c]),[[at('00'),105],
    ['2026-11-30T15:00:00.000Z',108],['2026-11-30T15:30:00.000Z',109]]);
});
