import assert from 'node:assert/strict';
import test from 'node:test';
import {planSyntheticKisWithLossCheck} from '../lib/krx-kis-loss.js';
import {kisPreviewLimits,kisPreviewWindow,planKisPreview} from '../lib/krx-kis-plan.js';

const day='2026-12-04',at=hms=>new Date(day+'T'+hms+'+09:00'),stamp=hms=>at(hms).toISOString();
const symbol='005930',price=70000,sector='반도체';
function totals(equity,invested=0){
  const cash=equity-invested;
  return {depositKrw:cash,nextDayDepositKrw:cash,settlementDepositKrw:cash,
    securitiesKrw:invested,accountValuationKrw:equity};
}
function fixture(side='buy'){
  const buy=side==='buy',equity=buy?4_000_000:3_500_000,currentBps=buy?0:800;
  const holding={symbol,shares:4,sellableShares:4,closingRefKrw:price};
  return {source:'synthetic',stopped:false,calendar:{[day]:{open:'09:00',close:'15:30'}},now:at('11:04:00'),
    decision:{checkedAt:stamp('11:02:00'),recordedAt:stamp('11:03:00'),quoteAt:stamp('11:00:00'),
      expiresAt:stamp('11:30:00'),symbol,listingMarket:'KOSPI',side,currentBps,targetBps:buy?800:0,referenceKrw:price,
      portfolio:[{symbol,currentBps,sector}],roundTripCostBps:20,grossEdgeBps:40,synthetic:true},
    snapshot:{mode:'paper',readOnly:true,submission:false,day,startedAt:stamp('11:03:51'),queriedAt:stamp('11:04:00'),
      holdings:buy?[]:[holding],totals:totals(equity,buy?0:280000),
      quote:{symbol,venue:'KRX',lastKrw:price,upperKrw:91000,lowerKrw:49000,tickKrw:100,regularSession:true,
        halted:false,riskFlagged:false,businessDay:day,receivedAt:stamp('11:03:55'),minuteAt:stamp('11:03:00'),
        bookAt:stamp('11:03:50')},
      buyingPower:{cashKrw:equity,shares:50,limitKrw:price},
      orders:{totalCount:0,openCount:0,symbolCount:0,symbolOpenCount:0}}};
}
function deny(input,reason){
  const result=planKisPreview(input);
  assert.deepEqual(result,{state:'blocked',reason,submission:false});
}

test('KIS preview requires a confirmed ordinary session in Seoul and an explicitly clear stop switch',()=>{
  const {calendar}=fixture();
  for(const [time,reason] of [['09:04:59','outside-window'],['09:05:00',null],['15:09:59',null],['15:10:00','outside-window']])
    assert.equal(kisPreviewWindow(calendar,at(time)),reason);
  assert.equal(kisPreviewWindow({},at('11:00:00')),'calendar-unconfirmed');
  assert.equal(kisPreviewWindow({[day]:undefined},at('11:00:00')),'calendar-invalid');
  assert.equal(kisPreviewWindow({[day]:null},at('11:00:00')),'market-closed');
  assert.equal(kisPreviewWindow({[day]:{open:'10:00',close:'15:30'}},at('11:00:00')),'special-session');
  assert.equal(kisPreviewWindow({[day]:{open:'09:01',close:'15:30'}},at('11:00:00')),'calendar-invalid');
  assert.equal(kisPreviewWindow({'2026-12-05':calendar[day]},new Date('2026-12-05T02:00:00Z')),'market-closed');
  deny({...fixture(),stopped:undefined},'stop-switch');
  deny({...fixture(),stopped:true},'stop-switch');
  deny({...fixture(),now:new Date('invalid')},'invalid-clock');
});

test('cash preview sizes whole shares, reserves the full fee estimate and never returns account fields',()=>{
  for(const side of ['buy','sell']){
    const i=fixture(side);
    i.snapshot.unexpected='MUST-NOT-LEAK';
    const original=structuredClone(i);
    assert.deepEqual(planKisPreview(i),{state:'preview',source:'synthetic',submission:false,
      notionalKrw:280000,costReserveKrw:560,capped:false,
      intent:{checkedAt:i.decision.checkedAt,symbol,side,shares:4,limitKrw:price}});
    assert.deepEqual(i,original);
    i.source='vts-readonly';
    deny(i,'source-mismatch');
    i.decision.synthetic=false;
    assert.equal(planKisPreview(i).source,'vts-readonly');
    assert.equal(planKisPreview(i).submission,false);
    i.snapshot.mode='real';
    deny(i,'snapshot-mismatch');
  }
});

test('account checks prohibit margin, shorts, order conflicts, stale holdings and unsupported markets',()=>{
  const cases=[
    ['cash-only',i=>i.snapshot.holdings[0].shares=200],
    ['invalid-balance',i=>i.snapshot.holdings[0].sellableShares=5],
    ['invalid-balance',i=>i.snapshot.totals.depositKrw=-1],
    ['invalid-balance',i=>i.snapshot.totals.accountValuationKrw=0],
    ['invalid-balance',i=>i.snapshot.holdings.push(i.snapshot.holdings[0])],
    ['balance-price-mismatch',i=>i.snapshot.holdings[0].closingRefKrw=price+100],
    ['not-sellable',i=>i.snapshot.holdings[0].sellableShares=0],
    ['portfolio-mismatch',i=>i.snapshot.holdings[0].symbol='000660'],
    ['balance-total-mismatch',i=>i.snapshot.totals.accountValuationKrw=5_000_000],
    ['balance-total-mismatch',i=>i.snapshot.totals.securitiesKrw=0],
    ['invalid-balance',i=>i.snapshot.totals.settlementDepositKrw=-1],
    ['invalid-balance',i=>i.snapshot.totals.nextDayDepositKrw=null],
    ['weight-drift',i=>i.snapshot.totals=totals(5_000_000,280000)],
    ['orders-unverified',i=>i.snapshot.orders=null],
    ['open-orders',i=>Object.assign(i.snapshot.orders,{totalCount:1,openCount:1})],
    ['already-traded',i=>Object.assign(i.snapshot.orders,{totalCount:1,symbolCount:1})],
    ['daily-exposure-unverified',i=>i.snapshot.orders.totalCount=1],
    ['invalid-decision',i=>i.decision.listingMarket='KONEX'],
    ['invalid-decision',i=>i.decision.side='buy'],
    ['invalid-portfolio',i=>i.decision.portfolio.push(i.decision.portfolio[0])],
    ['snapshot-mismatch',i=>i.snapshot.quote.venue='NXT'],
    ['snapshot-mismatch',i=>i.snapshot.readOnly=false],
    ['snapshot-mismatch',i=>i.snapshot.submission=undefined],
    ['snapshot-mismatch',i=>i.snapshot.quote.symbol='000660'],
    ['snapshot-mismatch',i=>i.snapshot.quote.businessDay='2026-12-03']
  ];
  for(const [expected,mutate] of cases){
    const input=fixture('sell');mutate(input);deny(input,expected);
  }
});

test('stale, future, ineligible, missing and internally contradictory observations fail closed',()=>{
  for(const [reason,mutate] of [
    ['expired-decision',i=>i.decision.quoteAt=stamp('10:34:00')],
    ['expired-decision',i=>i.decision.recordedAt=stamp('11:04:01')],
    ['expired-decision',i=>i.decision.expiresAt=stamp('11:04:00')],
    ['stale-snapshot',i=>i.snapshot.startedAt=stamp('11:03:29')],
    ['stale-snapshot',i=>i.snapshot.startedAt=stamp('11:03:30')],
    ['stale-snapshot',i=>i.snapshot.queriedAt=stamp('11:04:01')],
    ['stale-snapshot',i=>i.snapshot.quote.receivedAt=stamp('11:03:44')],
    ['stale-snapshot',i=>i.snapshot.quote.minuteAt=stamp('11:02:00')],
    ['stale-snapshot',i=>i.snapshot.quote.bookAt=stamp('11:01:59')],
    ['stale-snapshot',i=>i.snapshot.quote.bookAt=stamp('11:04:01')],
    ['stale-snapshot',i=>i.snapshot.quote.bookAt=undefined],
    ['market-risk',i=>i.snapshot.quote.halted=true],
    ['market-risk',i=>i.snapshot.quote.riskFlagged=undefined],
    ['market-risk',i=>i.snapshot.quote.regularSession=false],
    ['invalid-price',i=>i.snapshot.quote.lastKrw=70001],
    ['invalid-price',i=>i.snapshot.quote.tickKrw=1],
    ['invalid-price',i=>i.snapshot.quote.lowerKrw=price],
    ['price-moved',i=>i.snapshot.quote.lastKrw=69000],
    ['edge-consumed',i=>i.snapshot.quote.lastKrw=70100],
    ['buying-power-unverified',i=>i.snapshot.buyingPower.limitKrw=70100],
    ['buying-power-unverified',i=>i.snapshot.buyingPower.cashKrw=null],
    ['insufficient-cash',i=>i.snapshot.buyingPower.shares=0],
    ['cash-or-exposure-limit',i=>i.snapshot.buyingPower.cashKrw=price],
    ['cash-or-exposure-limit',i=>i.snapshot.totals.depositKrw=800000],
    ['cash-or-exposure-limit',i=>i.snapshot.totals.nextDayDepositKrw=800000],
    ['below-one-share',i=>i.decision.targetBps=10],
    ['invalid-decision',i=>i.decision.grossEdgeBps=Infinity]
  ]){
    const input=fixture();mutate(input);deny(input,reason);
  }
});

test('rounds down at cash, cost, target, sellability and per-order boundaries',()=>{
  const i=fixture();
  i.snapshot.buyingPower.cashKrw=2*price+279;
  assert.equal(planKisPreview(i).intent.shares,1);
  i.snapshot.buyingPower.cashKrw+=1;
  assert.equal(planKisPreview(i).intent.shares,2);
  i.snapshot.buyingPower.shares=1;
  assert.equal(planKisPreview(i).intent.shares,1);
  const sell=fixture('sell');sell.snapshot.holdings[0].sellableShares=2;
  assert.equal(planKisPreview(sell).intent.shares,2);
  assert.equal(planKisPreview(sell).capped,true);
  const buy=fixture();
  buy.decision.targetBps=3000;
  const capped=planKisPreview(buy);
  assert.equal(capped.intent.shares,7);
  assert.ok(capped.notionalKrw<=kisPreviewLimits.maxOrderKrw);
  const exact=fixture();exact.snapshot.totals=totals(3_500_000);
  assert.equal(planKisPreview(exact).intent.shares,3,'four would breach the target after reserving costs');
});

test('grouped sector, post-cost equity and real holdings limit purchases independently of the paper decision',()=>{
  const i=fixture(),other={symbol:'000660',sector:' 반도체 ',currentBps:2300};
  i.decision.portfolio.push(other);
  i.snapshot.holdings.push({symbol:other.symbol,shares:23,sellableShares:23,closingRefKrw:40000});
  deny(i,'allocation-limit');
  other.currentBps=2200;
  i.snapshot.holdings[0].shares=i.snapshot.holdings[0].sellableShares=22;
  i.snapshot.totals=totals(4_000_000,22*40000);
  assert.equal(planKisPreview(i).intent.shares,4);
  i.snapshot.totals=totals(Number.MAX_SAFE_INTEGER,22*40000);
  deny(i,'weight-drift');
});

test('an unheld KIND alias still joins the held industry for the post-cost 30% limit',()=>{
  const i=fixture();
  i.decision.portfolio.push({symbol:'000660',sector:'IT',sectorSource:'KRX KIND',sectorCode:'X',currentBps:2200},
    {symbol:'000123',sector:'반도체',sectorSource:'KRX KIND',sectorCode:'X',currentBps:0},
    {symbol:'000125',currentBps:0});
  i.snapshot.holdings.push({symbol:'000660',shares:25,sellableShares:25,closingRefKrw:35500});
  i.snapshot.totals=totals(4_000_000,25*35500);
  i.decision.referenceKrw=i.snapshot.quote.lastKrw=i.snapshot.buyingPower.limitKrw=79900;
  const result=planKisPreview(i);
  assert.equal(result.intent.shares,3);
  assert.equal(result.capped,true);
});

test('whole-won cost rounding cannot consume the safety margin on a tiny order',()=>{
  const i=fixture();
  i.snapshot.totals=totals(1_000_000);
  Object.assign(i.decision,{referenceKrw:150,grossEdgeBps:30,targetBps:2});
  Object.assign(i.snapshot.quote,{lastKrw:150,lowerKrw:105,upperKrw:195,tickKrw:1});
  i.snapshot.buyingPower.limitKrw=150;
  deny(i,'fee-rounding');
  i.decision.grossEdgeBps=77;
  assert.equal(planKisPreview(i).costReserveKrw,1);
});

test('simulated loss stops count external flows and projected costs down to one won, and remain latched',()=>{
  const input=fixture();
  const dot=(sequence,time,equityKrw,netTransferKrw=0)=>({sequence,at:stamp(time),equityKrw,netTransferKrw});
  const preview=(points,source=input)=>planSyntheticKisWithLossCheck(source,points);
  const opening=dot(1,'09:00:00',4_000_000);
  const now=(sequence,net)=>dot(sequence,'11:04:00',4_000_000,net);
  assert.equal(preview([opening,now(2,119_439)]).state,'preview');
  assert.equal(preview([opening,now(2,119_440)]).reason,'daily-loss-stop');
  assert.equal(preview([opening,dot(2,'10:00:00',3_880_000),now(3,0)]).reason,'daily-loss-stop');
  assert.equal(preview([opening,dot(2,'10:00:00',4_300_000),now(3,0)]).reason,'drawdown-stop');
  assert.equal(preview([opening,dot(2,'10:00:00',4_200_000),now(3,9_440)]).reason,'drawdown-stop');
  assert.equal(preview([opening,dot(2,'10:00:00',4_200_000),now(3,9_439)]).state,'preview');
  assert.equal(preview([dot(1,'09:00:00',4_200_000),now(2,-200_000)]).state,'preview');
  assert.equal(preview([opening,dot(2,'10:00:00',6_000_000,2_000_000),now(3,-2_000_000)]).state,'preview');
  for(const points of [undefined,[],[opening],[null,now(2,0)],[opening,now(3,0)],
    [{...opening,at:stamp('09:00:01')},now(2,0)],[opening,dot(2,'11:04:01',4000000),now(3,0)],
    [opening,now(2,NaN)],[opening,now(2,0.5)],[opening,{...now(2,0),at:stamp('11:03:59')}],
    [opening,{...now(2,0),equityKrw:4000001}],[opening,{...now(2,0),equityKrw:0}]]){
    assert.deepEqual(preview(points),{state:'blocked',reason:'loss-history-unverified',submission:false});
  }
  assert.equal(preview([opening,now(2,0)],{...input,source:'vts-readonly'}).reason,'synthetic-required');
  assert.equal(preview([opening,now(2,0)],{...input,stopped:true}).reason,'stop-switch');
});
