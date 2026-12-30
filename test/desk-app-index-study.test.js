import test from 'node:test';
import assert from 'node:assert/strict';
import {compareIndices} from '../tools/desk-index-study.mjs';

const series = () => {
  const rows = [];
  for (let day = Date.UTC(2019,0,1); rows.length < 320; day += 86400000) {
    const d = new Date(day), n = rows.length;
    if (![0,6].includes(d.getUTCDay()))
      rows.push({date:d.toISOString().slice(0,10), open:1000 + n, close:1000 + n, volume:100000});
  }
  return rows;
};
const compare = (rows, n = 11) => compareIndices({KOSPI:rows,KOSDAQ:rows}, [
  [rows[201].date,rows[201 + n].date]
]).KOSPI[0];

test('지수 보조 실험은 최초 종가가 아니라 시가로 배분하고 매도 비용까지 뺀다', () => {
  const rows = series();
  rows[201].close = 1500;
  const {rules:r} = compare(rows,1);
  const net = 100 * .8 * (1500 * .996 / (1201 * 1.002) - 1);
  assert.ok(Math.abs(r.hold80.netPct - net) < .000051);
  assert.ok(Math.abs(r.hold40.netPct - net/2) < .000051);
  assert.equal(r.hold80.entries, 1);
  assert.equal(r.monthly.entries, 0);
  assert.equal(r.prior.entries, 1);
  assert.equal(r.guarded.entries, 0);
});

test('5거래일 뒤 시가 청산과 재진입을 구분하고 없는 시가를 종가로 채우지 않는다', () => {
  const rows = series();
  assert.deepEqual([5,6,7].map(n => compare(rows,n).rules.prior.entries), [1,1,2]);
  assert.deepEqual([5,6,7].map(n => compare(rows,n).rules.prior.sales), [0,1,1]);
  rows[206].open = 0;
  const check = compare(rows,9);
  assert.deepEqual(check.rules.prior, {status:'unavailable',date:rows[206].date});
  assert.equal(check.rules.hold80.status,'ok');
  assert.equal(check.rules.guarded.status,'ok');
  assert.deepEqual(check.missingOpens,[rows[206].date]);
});

test('월말 확인 후 다음 달 시가로 거래한다. 시작 이전 월말과 미래 종가는 사용하지 않는다', () => {
  const rows = series();
  const offset = rows.slice(202).findIndex(r => r.date.slice(0,7) !== rows[201].date.slice(0,7)) + 1;
  assert.equal(compare(rows, offset).rules.monthly.entries, 0);
  const a = compare(rows, offset + 1);
  assert.equal(a.rules.monthly.entries, 1);
  rows[201 + offset].close = 400;
  const b = compare(rows, offset + 1);
  assert.equal(b.rules.monthly.entries, 1);
  assert.ok(b.rules.monthly.netPct < a.rules.monthly.netPct);
  rows[201 + offset].open = 0;
  assert.equal(compare(rows, offset + 1).rules.monthly.status, 'unavailable');
});

test('중복 거래일·서로 다른 달력·잘못된 지수는 보류한다', () => {
  const rows = series();
  assert.throws(() => compareIndices({KOSPI:rows,KOSDAQ:rows.slice(1)}), /거래일/);
  for (const error of [{date:rows[198].date},{open:-1},{volume:0},{close:NaN},{close:1314.005}]) {
    const bad = structuredClone(rows);
    Object.assign(bad[199], error);
    assert.throws(() => compare(bad), /시가/);
  }
});
