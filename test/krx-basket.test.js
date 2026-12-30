import {basketPacket,recentBasketBars} from './fixtures/krx-basket-packet.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {paperBasket} from '../lib/krx-basket.js';

test('paper basket normalizes sector whitespace before its three-name concentration test',()=>{
  const sectors=['전기 전자','전기   전자','전기　전자',' 전기 전자 ','식품'];
  const rows=sectors.map((sector,i)=>({
    symbol:String(i+1).padStart(6,'0'),sector,quoteAt:'2026-12-04T00:30:00.000Z',
  }));
  const daily=rows.map(({symbol})=>({symbol,bars:recentBasketBars('2026-12-04',()=>({c:10000,v:50000}))}));
  const result=paperBasket(basketPacket(rows,daily));
  assert.equal(result.eligible,5);
  assert.deepEqual(result.holdings.map(({symbol,sector})=>[symbol,sector]),[
    ['000001','전기 전자'],['000002','전기 전자'],['000003','전기 전자'],['000005','식품'],
  ]);
  assert.equal(result.cashBps,6800);
});

test('missing, stale and non-equity classification leave the basket in cash',()=>{
  const rows=['122630','005930'].map(symbol=>({symbol,sector:'산업',quoteAt:'2026-12-04T00:30:00Z'}));
  const daily=rows.map(({symbol})=>({symbol,bars:recentBasketBars('2026-12-04',()=>({c:10000,v:50000}))}));
  const packet=basketPacket(rows,daily);
  assert.equal(paperBasket({...packet,entryEligibility:undefined}).cashBps,10000);
  packet.entryEligibility['122630'].group='EF';
  packet.entryEligibility['005930'].day='2026-12-03';
  assert.equal(paperBasket(packet).cashBps,10000);
});

test('scanner and paper basket refuse missing recent daily sessions even if 20 stored rows remain',async()=>{
 const {verifyStockHistory}=await import('../lib/krx-feed.js');
 const {recentHistoryDates,previousHistorySession}=await import('../lib/krx-history-window.js');
 const row={symbol:'900001',sector:'fixture',quoteAt:'2026-12-24T00:30:00Z'},last='2026-12-23';
 const bars=recentHistoryDates(last,21).map(date=>({date,c:10000,v:50000}));
 const good={symbol:row.symbol,daily:{symbol:row.symbol,sessions:21,bars},issue:null};
 assert.equal(verifyStockHistory(good,last).issue,null);
 assert.equal(paperBasket(basketPacket([row],[good.daily])).holdings.length,1);
 const bad={...good,daily:{...good.daily,bars:bars.filter(b=>b.date!=='20261207')}};
 assert.equal(bad.daily.bars.length,20);assert.equal(verifyStockHistory(bad,last).historyStale,true);
 assert.equal(paperBasket(basketPacket([row],[bad.daily])).cashBps,10000);
 const duplicate=basketPacket([row],[good.daily,good.daily]);assert.equal(paperBasket(duplicate).cashBps,10000);
 const stale=basketPacket([row],[good.daily]);stale.historyQuality={previousTradingDay:'2026-12-22'};
 assert.equal(paperBasket(stale).cashBps,10000);
 assert.equal(previousHistorySession('2026-09-28'),'2026-09-23');
 assert.equal(previousHistorySession('2027-01-04'),'2026-12-30');
 assert.equal(previousHistorySession('2025-12-04'),null);
 const override={'2026-12-07':null},dates=recentHistoryDates(last,20,override);
 const approved={...good,daily:{...good.daily,bars:dates.map(date=>({date,c:10000,v:50000}))}};
 assert.equal(verifyStockHistory(approved,last,override).issue,null);
 assert.equal(paperBasket(basketPacket([row],[approved.daily]),{calendar:override}).holdings.length,1);
});

test('paper basket and archival proof share canonical industry code and transitive alias cap',async()=>{
 const {makeKrxPaperWeekEntryProof,validateKrxPaperWeekEntryProof}=await import('../lib/krx-paper-week-entry-proof.js');
 const {krxReviewPolicy}=await import('../public/trade-case.js');
 const day='2026-12-24',quoteAt=day+'T00:30:00.000Z',checkedAt=day+'T00:32:00.000Z',notAfter=new Date(day+'T03:00:00.000Z');
 const rows=Array.from({length:5},(_,i)=>({symbol:String(900001+i),sector:'가상 업종'+i,sectorSource:'KRX KIND',sectorCode:'99',quoteAt,currentBps:0}));
 const daily=rows.map(({symbol})=>({symbol,bars:recentBasketBars(day,()=>({c:10000,v:50000}))}));
 const p=basketPacket(rows,daily);Object.assign(p.draft,{version:1,market:'KRX',state:'complete',reviewPolicy:krxReviewPolicy,checkedAt});
 Object.assign(p,{issues:[],reviewPolicy:krxReviewPolicy,universe:{dates:{KOSPI:day,KOSDAQ:day,KONEX:day}}});
 p.paperBasket=paperBasket(p);assert.equal(p.paperBasket.eligible,5);assert.equal(p.paperBasket.holdings.length,3);assert.equal(p.paperBasket.cashBps,7600);
 const snapshot=holdings=>({observedAt:day+'T00:32:30.000Z',universeAsOf:day+'T00:32:15.000Z',holdings:holdings.map(({symbol,sector,paperBps})=>({symbol,sector,paperBps}))});
 p.paperReplaySnapshot=snapshot(p.paperBasket.holdings);
 const inputs=()=>({day,snapshot:p.paperReplaySnapshot,packetBytes:Buffer.from(JSON.stringify(p)),notAfter});
 const good=inputs(),proof=makeKrxPaperWeekEntryProof(good);assert.equal(validateKrxPaperWeekEntryProof({...good,proof}).symbols.length,3);
 const forged=rows.map(r=>({symbol:r.symbol,sector:r.sector,paperBps:800,vol:0,turnover:500000000}));
 p.paperBasket.holdings=forged;p.paperBasket.cashBps=6000;p.paperReplaySnapshot=snapshot(forged);
 assert.throws(()=>makeKrxPaperWeekEntryProof(inputs()),/invalid-entry-basket/);
 // The unselected intermediary joins two otherwise different supplier codes.
 const bridge=[{...rows[0],sector:'alpha',sectorCode:'99'},{...rows[1],sector:'bridge',sectorCode:'99'},
  {...rows[2],sector:'bridge',sectorCode:'88'},{...rows[3],sector:'beta',sectorCode:'88'},{...rows[4],sector:'other',sectorCode:'88'}];
 const b=basketPacket(bridge,daily);b.issues=[{symbol:rows[2].symbol}];assert.equal(paperBasket(b).holdings.length,3);
});
