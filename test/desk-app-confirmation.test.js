import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchesApproval} from '../desk-app/web/approve.js';

test('거래별 인증 응답은 수량·지정가·계좌·유효시간이 하나라도 다르거나 누락되면 폐기한다', () => {
  const order={id:'sample',symbol:'005930',side:'buy',shares:2,limitPrice:70000,amountKrw:140000,
    feeKrw:140,createdAt:'2026-12-29T00:00:00Z',expiresAt:'2026-12-29T00:05:00Z'};
  const snap={account:{mask:'****0000-01'},market:{day:'2026-12-29'}};
  const sent={...order,account:snap.account.mask,day:snap.market.day};
  assert.equal(matchesApproval(order,sent,snap),true);
  for(const k of Object.keys(sent)){
    assert.equal(matchesApproval(order,{...sent,[k]:undefined},snap),false,k);
    assert.equal(matchesApproval(order,{...sent,[k]:'다른 값'},snap),false,k);
  }
  assert.equal(matchesApproval(order,null,snap),false);
  assert.equal(matchesApproval(order,sent,{...snap,account:{}}),false);
});
