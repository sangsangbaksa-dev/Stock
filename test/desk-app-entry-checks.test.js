import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPrompt} from '../desk-app/lib/astra.js';
import {decisionCircuit} from '../desk-app/lib/decision-circuit.js';
import {buyConcern} from '../desk-app/lib/intraday.js';

test('단타 매도 범위는 승인된 보유 종목만 모델에 전달한다',()=>{
  const r={id:0,held:true,eligible:false,sameDayLocked:false};
  assert.match(buildPrompt([r]),/No day trading/);
  const prompt=buildPrompt([{...r,intradayExit:true}]);
  assert.match(prompt,/same-day exit/);
  assert.doesNotMatch(prompt,/No day trading/);
  assert.match(buildPrompt([{...r,intradayExit:true,sameDayLocked:true}]),/No day trading/);
});
test('장기 반대 증거와 비용·거래량·분봉 약세는 주의로 남기고 매수 여부는 Astra가 정한다',()=>{
  const row={entryReview:true,newsCount:0,trend5:220,trend20:380,vol5Bps:100,vol20Bps:100,volumeRatioPct:120};
  const review=extra=>decisionCircuit({...row,...extra},{action:'buy',reason:'상승'});
  assert.equal(review({}).action,'buy');
  for(const changes of [{volumeRatioPct:0},{trend60:-40,aboveMa20Bps:-50},
    {trend5:1,volumeRatioPct:80,closed15mBps:0},{conflict:true}]){
    const r=review(changes);
    assert.equal(r.action,'buy');
    assert.ok(r.checks.some(c=>c.state==='warn'&&c.key!=='cost'));
  }
  assert.equal(review({historyGap:true}).action,'hold');
  const prompt=buildPrompt([{id:0,held:false,eligible:true,...row,closed15mBps:-15,return5mBps:-10,vwapDistanceBps:-3,highRisk:1}]);
  for(const text of ['"closed15mBps":-15','"return5mBps":-10','"vwapDistanceBps":-3','"highRisk":1','You decide whether to buy'])
    assert.ok(prompt.includes(text),text);
  assert.match(prompt,/Korean listed cash shares, long only/);
  assert.match(prompt,/No day trading, leverage, inverse products, ETFs, ETNs, funds, futures, options/);
  assert.equal(buyConcern({minuteReady:true,newsCount:0,return1mBps:-2,return5mBps:-10,
    closed15mBps:-15,vwapDistanceBps:-3}),'');
});
