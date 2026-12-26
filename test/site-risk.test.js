import test from 'node:test';
import assert from 'node:assert/strict';
import {KRX_PAPER_LIMITS,bestTestedMonthly,dailyCloses,dayChange,drawdownNow,holdingDayChange,holdingRows,limitSummary,periodReturn,riskBoard} from '../public/site-risk.js';
import {isKrxSession} from '../public/krx-sessions.js';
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
  const days=Array.from({length:40},(_,i)=>new Date(Date.UTC(2026,10,2+i)).toISOString().slice(0,10)).filter(isKrxSession).slice(0,22);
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

// 예시 기록을 앞에서 n거래일만 남겨 장중·체결일·첫날을 모두 만든다.
const demoCut=(frames,extra)=>{
  const now=Date.parse('2026-12-10T02:10:00Z'),raw=demoInput(now),cut={...raw.comparison,frames:raw.comparison.frames.slice(0,frames)};
  const checkedAt=new Date(Date.parse(cut.frames.at(-1).at)+30*60*1000).toISOString();
  return readSiteFile({...raw,checkedAt,rows:raw.rows.map(r=>({...r,quoteAt:checkedAt})),comparison:cut,...extra},{now});
};

test('day change is last session against the previous record day, and holdings add up to it on every day including trade days',()=>{
  for(let n=1;n<=18;n++)for(const bars of [13,6]){
    const view=demoCut((n-1)*13+bars),day=dayChange(view),closes=dailyCloses(view.history);
    assert.equal(day.day,closes.at(-1).day);
    assert.equal(day.pnl,view.equity-(n>1?closes.at(-2).v:view.capital),'day '+n);
    assert.equal(day.prevDay,n>1?closes.at(-2).day:null);
    const parts=[...view.holdings,...view.closed].map(h=>holdingDayChange(view,h,day));
    assert.ok(parts.every(p=>p&&Number.isFinite(p.pnl)),'day '+n);
    assert.ok(Math.abs(parts.reduce((s,p)=>s+p.pnl,0)-day.pnl)<1,'holdings = account on day '+n+' bar '+bars);
    if(n===1)assert.ok(parts.every(p=>p.pct===null),'the first day has no previous close');
  }
});

test('a holding day change is worked out by hand and stays blank when a price or a time does not line up',()=>{
  const view=base({equity:1110,history:[{t:at('2026-12-22',15),v:1000},{t:at('2026-12-23',15),v:1110}]});
  const h={symbol:'A',units:12,mark:110,series:[{t:at('2026-12-22',15),v:100},{t:at('2026-12-23',10),v:105},{t:at('2026-12-23',15),v:110}],
    fills:[{at:at('2026-12-21',10),side:'buy',units:10,price:99,gross:990,fee:1},
      {at:at('2026-12-23',10),side:'buy',units:4,price:106,gross:424,fee:2},
      {at:at('2026-12-23',11),side:'sell',units:2,price:108,gross:216,fee:1,tax:3}]};
  // 12×110 − 10×100 − (424+2) + (216−1−3) = 106
  const d=holdingDayChange(view,h);
  assert.equal(d.pnl,106);assert.ok(Math.abs(d.pct-.1)<1e-12);
  assert.equal(holdingDayChange(view,{...h,mark:111}),null,'last close must be the valuation mark');
  assert.equal(holdingDayChange(view,{...h,series:h.series.slice(1)}),null,'no previous close');
  assert.equal(holdingDayChange(view,{...h,series:h.series.slice(0,1)}),null,'no close on the valuation day');
  assert.equal(holdingDayChange(view,{...h,fills:[...h.fills,{at:at('2026-12-24',10),side:'buy',units:1,price:1,gross:1}]}),null,'a fill after the mark');
  assert.equal(dayChange(base({valued:false})),null);
  assert.equal(dayChange(base({history:[]})),null);
});

test('period return starts from the close before the window, and the whole range equals the total return',()=>{
  const view=demoCut(18*13),closes=dailyCloses(view.history),base5=dailyCloses(view.baselineHistory);
  const five=periodReturn(view,5);
  assert.equal(five.sessions,5);assert.equal(five.whole,false);assert.equal(five.fromDay,closes.at(-6).day);
  assert.equal(five.pct,closes.at(-1).v/closes.at(-6).v-1);
  assert.equal(five.baselinePct,base5.at(-1).v/base5.at(-6).v-1);
  const all=periodReturn(view,0);
  assert.equal(all.whole,true);assert.equal(all.fromDay,null);
  assert.ok(Math.abs(all.pct-view.returnPct)<1e-12);assert.ok(Math.abs(all.baselinePct-view.baseline.returnPct)<1e-12);
  const short=periodReturn(demoCut(3*13),10);
  assert.equal(short.sessions,3);assert.equal(short.whole,true);assert.equal(short.short,true);
  assert.equal(periodReturn({...view,baselineHistory:[]},5).baselinePct,null);
  assert.equal(periodReturn(base({valued:false}),5),null);
});

test('current drawdown never exceeds the recorded maximum and counts the starting capital as a peak',()=>{
  const view=demoCut(18*13),now=drawdownNow(view);
  assert.ok(now>=0&&now<=view.drawdown+1e-12);
  const vs=view.history.map(p=>p.v);let peak=view.capital,max=0;for(const v of vs){peak=Math.max(peak,v);max=Math.max(max,1-v/peak);}
  assert.ok(Math.abs(max-view.drawdown)<1e-9);
  assert.ok(Math.abs(drawdownNow(base({history:[{t:at('2026-12-22',15),v:950}]}))-.05)<1e-12);
  assert.equal(drawdownNow(base({valued:false})),null);
});

test('holding order follows weight, profit or day change, with unknown values last',()=>{
  const view=demoCut(18*13),names=k=>holdingRows(view,k).map(r=>r.h.symbol);
  const by=f=>[...view.holdings].sort((a,b)=>f(b)-f(a)).map(h=>h.symbol);
  assert.deepEqual(names('weight'),by(h=>h.value));
  assert.deepEqual(names('pl'),by(h=>h.unrealized));
  assert.deepEqual(names('day'),by(h=>holdingDayChange(view,h).pct));
  assert.deepEqual(names('nope'),names('weight'));
  const gap={...view,holdings:view.holdings.map((h,i)=>i?h:{...h,unrealized:null})};
  assert.equal(holdingRows(gap,'pl').at(-1).h.symbol,view.holdings[0].symbol);
});

test('goal text shows round percentages',()=>{
  const days=Array.from({length:40},(_,i)=>new Date(Date.UTC(2026,10,2+i)).toISOString().slice(0,10)).filter(isKrxSession).slice(0,22);
  const r=riskBoard(base({history:days.map(d=>({t:at(d,15),v:1001})),equity:1001}));
  assert.equal(r.pace.note,'22거래일 기준 · 목표 월 7~10%보다 낮음');
});

test('the one-line limit summary names every breach and never says all clear with an unknown limit',()=>{
  const sum=extra=>limitSummary(riskBoard(base(extra)).limits);
  const fine={holdings:[{symbol:'A',name:'가',sector:'금융업',weight:.2}]};
  assert.deepEqual(sum(fine),{state:'ok',text:'한도 4개를 모두 지키고 있어요'});
  assert.deepEqual(sum({cash:180}),{state:'over',text:'한도 밖 2개: 가장 큰 업종 35.0%, 현금 비중 16.4% · 지키는 한도 2개'});
  const unknown=sum({valued:false,holdings:[{symbol:'A',name:'가',sector:'',weight:null}]});
  assert.equal(unknown.state,'unknown');assert.match(unknown.text,/^확인 못 한 한도 3개: .*지키는 한도 1개$/);assert.doesNotMatch(unknown.text,/모두/);
  assert.equal(sum({cash:180,holdings:[{symbol:'A',name:'가',sector:'',weight:.1}]}).state,'over','a breach outranks an unknown');
});

test('daily dashboard excludes holidays, sorts timestamps, and never presents a gap as one-day loss',()=>{
  const v=base({equity:99,capital:100,history:[
    {t:at('2026-12-24',15),v:90},{t:at('2026-12-21',15),v:100},
    {t:at('2026-12-24',10),v:95},{t:at('2026-12-25',15),v:50},
    {t:at('2026-12-28',15),v:99}]});
  assert.deepEqual(dailyCloses(v.history).map(x=>[x.day,x.v]),[['2026-12-21',100],['2026-12-24',90],['2026-12-28',99]]);
  assert.equal(dayChange({...v,history:v.history.slice(0,3)}),null);
  const r=riskBoard(v);
  assert.equal(r.downDays,0);assert.equal(r.missingDays,1);
  assert.notEqual(r.worstDay?.day,'2026-12-24');
  assert.equal(periodReturn(v,0).gapped,true);
});

test('monthly annualization is not inferred from a selectively missing set of trading days',()=>{
  const days=Array.from({length:45},(_,i)=>new Date(Date.UTC(2026,10,2+i)).toISOString().slice(0,10)).filter(isKrxSession).slice(0,22);
  days.splice(8,1);
  const history=days.map((d,i)=>({t:at(d,15),v:1000+i}));
  const risk=riskBoard(base({history,equity:history.at(-1).v}));
  assert.equal(risk.pace.sessions,21);assert.equal(risk.pace.monthly,null);assert.match(risk.pace.note,/누락된 거래일/);
});

test('holding day P&L uses the exact common account marks, not later individual closes or calendar-only fills',()=>{
  const a='2026-12-23T06:30:00.000Z', b='2026-12-24T00:30:00.000Z', later='2026-12-23T07:00:00.000Z';
  const view=base({capital:10000000,equity:10800000,history:[{t:a,v:10000000},{t:b,v:10800000}]});
  const holding={units:80,mark:20000,series:[{t:a,v:10000},{t:later,v:20000},{t:b,v:20000}],fills:[{at:'2026-12-23T00:00:00.000Z',side:'buy',units:80,gross:800000}]};
  const other={units:80,mark:10000,series:[{t:a,v:10000},{t:b,v:10000}],fills:[]};
  const day=dayChange(view);assert.equal(day.prevAt,a);
  assert.equal(holdingDayChange(view,holding,day).pnl,800000);
  assert.equal(holdingDayChange(view,holding,day).pct,1);
  assert.equal(holdingDayChange(view,other,day).pnl,0);
  assert.equal(holdingDayChange(view,{...holding,series:holding.series.slice(1)},day),null);
  const lateBuy={...holding,units:90,fills:[...holding.fills,{at:a,side:'buy',units:10,gross:200000,fee:100}]};
  assert.equal(holdingDayChange(view,lateBuy,day).pnl,799900);
  const closed={units:0,series:[{t:a,v:10000}],fills:[...holding.fills,{at:later,side:'sell',units:80,gross:1600000,fee:100,tax:200}]};
  assert.deepEqual(holdingDayChange(view,closed,day),{day:'2026-12-24',pct:null,pnl:799700});
  assert.equal(holdingDayChange(view,{...holding,series:[...holding.series,{t:b,v:19999}]},day),null,'conflicting endpoint');
});

test('imported replay with a missing second-symbol mark reconciles the holding P&L to the common account valuation',()=>{
  const A='900001',B='900002',now=Date.parse('2026-12-24T01:00:00Z');
  const q=close=>({open:10000,close,openVolume:100000,halted:false,corporateAction:false});
  const checkedAt='2026-12-24T00:30:00.000Z';
  const raw={version:1,market:'KRX',state:'complete',checkedAt,rows:[A,B].map(s=>({symbol:s,name:s,route:'skip',currentBps:800,quoteAt:checkedAt,reason:'합성',invalidate:'기록'})),
    comparison:{symbols:[A,B],initialWeights:{[A]:800,[B]:800},initialKrw:10000000,feeBps:0,slippageBps:0,sellTaxBps:{[A]:0,[B]:0},participationBps:100,frames:[
      {at:'2026-12-23T00:00:00.000Z',quotes:{[A]:q(10000),[B]:q(10000)}},
      {at:'2026-12-23T00:30:00.000Z',quotes:{[A]:q(20000),[B]:q(null)}},
      {at:'2026-12-23T06:00:00.000Z',quotes:{[A]:q(10000),[B]:q(10000)}},
      {at:'2026-12-24T00:00:00.000Z',quotes:{[A]:q(20000),[B]:q(10000)}}]}};
  const view=readSiteFile(raw,{now}),day=dayChange(view);
  assert.equal(view.valuationGap,false);
  assert.equal(day.pnl,800000);
  const parts=[...view.holdings,...view.closed].map(h=>holdingDayChange(view,h,day));
  assert.ok(parts.every(Boolean));assert.equal(parts.reduce((sum,p)=>sum+p.pnl,0),day.pnl);
});

test('paper exposure compliance uses exact won cross-products even at one-won boundaries',async()=>{
 const {readSiteFile}=await import('../public/site-data.js'),{desktopState}=await import('../public/desktop.js'),{portfolioXray}=await import('../public/krx-xray.js');
 const a='900001',b='900002',at='2026-12-24T00:00:00Z',checkedAt='2026-12-24T00:30:00Z',capital=1e12;
 const raw={version:1,market:'KRX',state:'complete',checkedAt,rows:[a,b].map((symbol,i)=>({symbol,route:'skip',currentBps:i?1:3000,quoteAt:checkedAt,reason:'합성',invalidate:'기록',sector:'가상'+i})),
 comparison:{symbols:[a,b],initialWeights:{[a]:3000,[b]:1},initialKrw:capital,feeBps:0,slippageBps:0,sellTaxBps:{[a]:0,[b]:0},participationBps:100,frames:[{at,quotes:{
 [a]:{open:100000000,close:100000000,openVolume:1000000,halted:false,corporateAction:false},
 [b]:{open:100000000,close:99999999,openVolume:100000,halted:false,corporateAction:false}}}]}};
 const v=readSiteFile(raw,{now:Date.parse(checkedAt)+1000}),book=desktopState(raw).comparison.strategies.ai;
 assert.equal(v.equity,capital-1);
 const risk=riskBoard(v);assert.equal(risk.limits.find(r=>r.key==='symbol').state,'over');assert.match(risk.limits.find(r=>r.key==='symbol').text,/초과/);
 assert.equal(risk.limits.find(r=>r.key==='sector').state,'over');assert.equal(portfolioXray(book,{capital}).flags.find(f=>f.key==='stock').status,'over');
 const boundary={...v,equity:capital,cash:capital/5,holdings:[{symbol:a,name:a,sector:'가상',value:3e11,weight:.3}]};
 const equal=riskBoard(boundary);assert.equal(equal.limits.find(r=>r.key==='symbol').state,'ok');assert.equal(equal.limits.find(r=>r.key==='cash').state,'ok');
 const below=riskBoard({...boundary,cash:capital/5-1});assert.equal(below.limits.find(r=>r.key==='cash').state,'over');assert.match(below.limits.find(r=>r.key==='cash').text,/미만/);
});

test('first observation after a missing opening-day close is inception return, never a daily return or monthly pace',()=>{
 const symbol='005930',now=Date.parse('2026-12-22T07:00:00Z'),checkedAt='2026-12-22T06:30:00.000Z';
 const frame=(at,close,open=10000)=>({at,quotes:{[symbol]:{open,close,openVolume:100000,halted:false,corporateAction:false}}});
 const raw={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,route:'skip',currentBps:3000,quoteAt:checkedAt}],comparison:{market:'KRX',symbols:[symbol],initialKrw:1000000,initialWeights:{[symbol]:3000},feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:[frame('2026-12-21T00:00:00.000Z',null),frame('2026-12-22T06:00:00.000Z',15000,15000)]}};
 const v=readSiteFile(raw,{now});assert.equal(v.startedAt,'2026-12-21T00:00:00.000Z');assert.equal(v.pnl,150000);assert.equal(v.holdings[0].units,30);
 assert.equal(dayChange(v),null);assert.equal(holdingDayChange(v,v.holdings[0]),null);assert.equal(riskBoard(v).worstDay,null);assert.equal(riskBoard(v).missingDays,1);assert.equal(periodReturn(v).gapped,true);assert.equal(periodReturn(v).pnl,150000);
 const same=readSiteFile({...raw,comparison:{...raw.comparison,frames:[frame('2026-12-22T06:00:00.000Z',15000,10000)]}},{now});assert.equal(dayChange(same).pnl,150000);assert.equal(riskBoard(same).missingDays,0);
 const days=Array.from({length:40},(_,i)=>new Date(Date.UTC(2026,10,2+i)).toISOString().slice(0,10)).filter(isKrxSession).slice(0,22);
 const many=base({startedAt:'2026-10-30T00:00:00Z',history:days.map((d,i)=>({t:at(d,15),v:1000+i})),equity:1021});assert.equal(riskBoard(many).pace.monthly,null);assert.equal(riskBoard(many).missingDays,1);assert.notEqual(riskBoard(many).worstDay.day,days[0]);assert.equal(periodReturn(many,5).gapped,false);
});
