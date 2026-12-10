import test from 'node:test';
import assert from 'node:assert/strict';
import {KRX_PAPER_LIMITS,bestTestedMonthly,dailyCloses,riskBoard} from '../public/site-risk.js';
import {demoInput,readSiteFile} from '../public/site-data.js';

const at=(day,hh)=>`${day}T${String(hh-9).padStart(2,'0')}:30:00.000Z`;
const base=extra=>({valued:true,capital:1000,equity:1100,cash:300,preCostPnl:120,costs:{total:20},
  holdings:[{symbol:'A',name:'가',sector:'전기·전자',weight:.25},{symbol:'B',name:'나',sector:'전기·전자',weight:.1},
    {symbol:'C',name:'다',sector:'금융업',weight:.2}],history:[],...extra});

test('rule limits flag a sector over 30% and cash under 20%, and never pass unknown values',()=>{
  const r=riskBoard(base({cash:180}));
  const by=Object.fromEntries(r.limits.map(l=>[l.key,l]));
  assert.equal(by.count.state,'ok');
  assert.equal(by.symbol.state,'ok');assert.match(by.symbol.note,/가/);
  assert.equal(by.sector.state,'over');assert.equal(by.sector.text,'35.0%');assert.match(by.sector.note,/전기·전자/);
  assert.equal(by.cash.state,'over');assert.equal(by.cash.text,'16.4%');
  const unknown=riskBoard(base({valued:false,holdings:[{symbol:'A',name:'가',sector:'',weight:null}]}));
  assert.deepEqual(unknown.limits.map(l=>l.state),['ok','unknown','unknown','unknown']);
  const noSector=riskBoard(base({holdings:[{symbol:'A',name:'가',sector:'',weight:.1}]}));
  assert.equal(noSector.limits[2].state,'unknown','a missing sector is not a pass');
  const over=riskBoard(base({holdings:Array.from({length:11},(_,i)=>({symbol:String(i),name:String(i),sector:'s'+i,weight:.05}))}));
  assert.equal(over.limits[0].state,'over');
  assert.equal(KRX_PAPER_LIMITS.maxSymbolWeight,.3);
});

test('monthly pace waits for 20 sessions; worst day, volatility and cost share use day-end values',()=>{
  const days=Array.from({length:22},(_,i)=>new Date(Date.UTC(2026,10,2+i)).toISOString().slice(0,10));
  const history=days.flatMap((d,i)=>[{t:at(d,10),v:1},{t:at(d,15),v:1000*(1+.001*(i+1))-(i===5?40:0)}]);
  const closes=dailyCloses(history);
  assert.equal(closes.length,22);assert.ok(Math.abs(closes[0].v-1001)<1e-9);
  const r=riskBoard(base({history,equity:closes.at(-1).v}));
  assert.equal(r.pace.sessions,22);
  assert.ok(Math.abs(r.pace.monthly-(Math.pow(closes.at(-1).v/1000,21/22)-1))<1e-12);
  assert.equal(r.pace.state,'over','below the 7% monthly goal is shown, not hidden');
  assert.equal(r.worstDay.day,days[5]);assert.ok(r.worstDay.r<-.03);
  assert.equal(r.downDays,1);assert.ok(r.dailyVol>0);
  assert.equal(r.cost.bps,200);assert.ok(Math.abs(r.cost.shareOfGain-20/120)<1e-12);
  const short=riskBoard(base({history:history.slice(0,8)}));
  assert.equal(short.pace.monthly,null);assert.match(short.pace.note,/4거래일 기록/);
  assert.equal(short.dailyVol,null);
  assert.equal(riskBoard(base({preCostPnl:-5})).cost.shareOfGain,null);
  assert.ok(bestTestedMonthly>0.008&&bestTestedMonthly<0.009);
});

test('the demo file yields a full board with no thrown values',()=>{
  const now=Date.parse('2026-12-10T02:10:00Z');
  const r=riskBoard(readSiteFile(demoInput(now),{now}));
  assert.equal(r.limits.length,4);
  assert.equal(r.pace.sessions,18);assert.equal(r.pace.monthly,null);
  assert.ok(r.worstDay&&Number.isFinite(r.dailyVol));
});
