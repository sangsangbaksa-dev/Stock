import test from 'node:test';
import assert from 'node:assert/strict';
import {portfolioXray} from '../public/krx-xray.js';
import {desktopState} from '../public/desktop.js';
import {circuitRules,krxCircuit} from '../public/krx-circuit.js';

const fill=(symbol,side,units,price,extra={})=>({symbol,side,units,price,gross:units*price,fee:Math.ceil(units*price*8/10000),
  tax:side==='sell'?Math.ceil(units*price*15/10000):0,slippage:units*10,at:'2026-12-01T00:00:00.000Z',...extra});

test('X-ray computes average-cost unrealized and realized profit from paper fills',()=>{
  const fills=[
    fill('005930','buy',100,70000,{at:'2026-12-01T00:00:00.000Z'}),
    fill('005930','buy',100,74000,{at:'2026-12-02T00:00:00.000Z'}),
    fill('005930','sell',50,80000,{at:'2026-12-03T00:00:00.000Z'}),
    fill('000660','buy',10,200000,{at:'2026-12-01T00:00:00.000Z'}),
  ];
  const account={equity:50000000,cash:35000000,fills,
    positions:{'005930':{units:150,mark:76000,at:'2026-12-04T06:30:00.000Z'},'000660':{units:10,mark:180000,at:'2026-12-04T06:30:00.000Z'}}};
  const view=portfolioXray(account,{capital:50000000,now:Date.parse('2026-12-04T07:00:00.000Z')});
  const samsung=view.positions.find(p=>p.symbol==='005930');
  const basis=(7000000+fills[0].fee+7400000+fills[1].fee);
  const avg=basis/200;
  assert.ok(Math.abs(samsung.avgCost-avg)<1e-6);
  assert.ok(Math.abs(samsung.unrealized-(150*76000-avg*150))<1e-6);
  assert.ok(Math.abs(samsung.realized-(4000000-fills[2].fee-fills[2].tax-avg*50))<1e-6);
  const hynix=view.positions.find(p=>p.symbol==='000660');
  assert.ok(hynix.unrealized<0);
  assert.equal(view.positions[0].symbol,'005930','largest position first');
  assert.equal(view.cost.trades,4);
  assert.equal(view.cost.total,fills.reduce((s,f)=>s+f.fee+f.tax+f.slippage,0));
});

test('X-ray refuses an average cost when fills disagree with held units',()=>{
  const view=portfolioXray({equity:10000000,cash:5000000,fills:[fill('005930','buy',10,70000)],
    positions:{'005930':{units:12,mark:70000,at:'2026-12-04T06:30:00.000Z'}}},{now:Date.parse('2026-12-04T07:00:00.000Z')});
  assert.equal(view.positions[0].avgCost,null);
  assert.equal(view.positions[0].unrealized,null);
});

test('X-ray flags concentration, the cash floor, stale marks and costs that ate all gains',()=>{
  const now=Date.parse('2026-12-04T07:00:00.000Z');
  const account={equity:10000000,cash:1500000,fills:[fill('005930','buy',100,32000)],
    positions:{'005930':{units:100,mark:32000,at:'2026-12-01T06:30:00.000Z'}}};
  const view=portfolioXray(account,{capital:10050000,now});
  const by=Object.fromEntries(view.flags.map(f=>[f.key,f.status]));
  assert.equal(by.stock,'over');
  assert.equal(by.cash,'over');
  assert.equal(by.marks,'near');
  assert.equal(view.worst,'over');
  assert.ok(view.actions.length<=5);
  assert.equal(view.actions[0].severity,'over');
  // 비용 전 이익은 양수인데 비용을 빼면 손실: 비용이 이익을 전부 가져간 경우
  const lean=portfolioXray({equity:10000000,cash:9000000,fills:[fill('005930','buy',10,100000),fill('005930','sell',10,100000)],positions:{}},
    {capital:10000500,now});
  assert.equal(lean.cost.ateAllGains,true);
  assert.equal(Object.fromEntries(lean.flags.map(f=>[f.key,f.status])).cost,'over');
});

test('X-ray stays empty without a valued account and calm when everything has room',()=>{
  assert.equal(portfolioXray(null),null);
  assert.equal(portfolioXray({equity:0,cash:0}),null);
  const view=portfolioXray({equity:10000000,cash:8000000,fills:[],positions:{}},{capital:10000000,now:Date.parse('2026-12-24T07:00:00Z'),circuit:{state:'normal',headline:'검증 완료',at:'2026-12-24T06:30:00Z'}});
  assert.equal(view.worst,'ok');
  assert.equal(view.actions.length,1);
  assert.equal(view.actions[0].severity,'ok');
});

const day=(d,value,hour='06:30')=>({t:`2026-12-${d}T${hour}:00.000Z`,value});

test('circuit breaker stays normal, cools down, and halts only when a drawdown rule is configured',()=>{
  assert.equal(krxCircuit([day('01',100)]),null);
  const calm=krxCircuit([day('01',100),day('02',101),day('03',100.5)]);
  assert.equal(calm.state,'normal');
  // 12/1(화)~12/4(금) 3일 연속 하락, 낙폭은 작다
  const streak=krxCircuit([day('01',100),day('02',99.5),day('03',99),day('04',98.6)]);
  assert.equal(streak.state,'cooldown');
  assert.equal(streak.streak,3);
  assert.match(streak.detail,/3거래일 연속 하락/);
  const oneDay=krxCircuit([day('01',100),day('02',96.5)]);
  assert.equal(oneDay.state,'cooldown');
  const halt=krxCircuit([day('01',100),day('02',110),day('03',98)],{...circuitRules,haltDrawdownPct:10,cooldownDrawdownPct:5});
  assert.equal(halt.state,'halt');
  assert.ok(halt.drawdownPct<-10);
  assert.match(halt.detail,/축소·유지만/);
});

test('default circuit shows a deep drawdown without a lasting halt (replay: lasting halts cost return)',()=>{
  // 고점 110에서 98까지 내려간 뒤 이틀 반등: 낙폭 -9% 근처지만 하루 하락·연속 하락이 아니면 정상
  const view=krxCircuit([day('01',100),day('02',110),day('03',90),day('04',95),day('07',98)]);
  assert.ok(view.drawdownPct<-10);
  assert.equal(view.state,'normal');
  assert.equal(view.toHalt,null);
  assert.match(view.detail,/낙폭만으로는 멈추지 않고/);
  assert.equal(circuitRules.haltDrawdownPct,null);
  assert.equal(circuitRules.dayLossPct,3);
});

test('circuit breaker ignores weekend marks for the day count',()=>{
  // 12/5·12/6은 주말. 주말 기록의 하락은 연속 하락일로 세지 않는다.
  const view=krxCircuit([day('04',100),day('05',99),day('06',98),day('07',99.5)]);
  assert.equal(view.streak,1);
  assert.equal(view.state,'normal');
});

test('missing intervening exchange sessions never fabricate a daily loss or a losing streak',()=>{
  const gap=krxCircuit([day('01',100),day('03',96)]);
  assert.equal(gap.lastDayPct,null);
  assert.equal(gap.state,'unknown');
  assert.equal(gap.release,null);
  assert.match(gap.detail,/기록.*미확인/);
  const partial=krxCircuit([day('01',100),day('03',99),day('04',98),day('07',97)]);
  assert.equal(partial.streak,2);
  assert.equal(partial.state,'unknown');
  const proven=krxCircuit([day('01',100),day('03',99),day('04',98),day('07',97),day('08',96)]);
  assert.equal(proven.streak,3);
  assert.equal(proven.state,'cooldown');
  const holiday=krxCircuit([day('24',100),day('25',70),day('28',99)]);
  assert.equal(holiday.streak,1);
  assert.ok(Math.abs(holiday.lastDayPct+1)<1e-9);
  assert.equal(holiday.state,'normal');
});

test('missing valuation history cannot be summarized as no anomaly, even for an all-cash account',()=>{
  const account={equity:10000000,cash:10000000,positions:{},fills:[],history:[day('21',10000000),day('24',10000000)]};
  const circuit=krxCircuit(account.history);
  assert.equal(circuit.state,'unknown');
  for(const state of [circuit,null]){
    const safe=portfolioXray(account,{capital:10000000,circuit:state});
    assert.equal(safe.worst,'unknown');assert.equal(safe.flags.find(f=>f.key==='circuit').status,'unknown');
    assert.equal(safe.actions[0].title,'거래일 평가 기록 확인');
  }
  const over=portfolioXray({...account,cash:1000000},{capital:10000000,circuit});
  assert.equal(over.worst,'over','confirmed excessive risk still takes precedence');
});

test('circuit includes known capital in observed peak without fabricating an extra daily return',()=>{
  const history=[day('23',8500000),day('24',8500000)];
  const c=krxCircuit(history,undefined,{initialCapital:10000000});
  assert.ok(Math.abs(c.drawdownPct+15)<1e-9);assert.equal(c.peakAt,null);assert.equal(c.streak,0);assert.equal(c.lastDayPct,0);
  assert.equal(c.state,'normal');assert.equal(c.peakBasis,'initial-capital-and-marks');
  assert.equal(krxCircuit(history,{...circuitRules,haltDrawdownPct:10},{initialCapital:10000000}).state,'halt');
  const unknown=krxCircuit(history);assert.equal(unknown.drawdownPct,0);assert.match(unknown.detail,/기록 내 고점/);
  const holiday=krxCircuit([...history,day('25',20000000),day('28',8500000)],undefined,{initialCapital:10000000});
  assert.ok(Math.abs(holiday.drawdownPct+15)<1e-9);
});

test('X-ray compares raw exposure and cash floor before display rounding',()=>{
  const at='2026-12-24T00:30:00.000Z',now=Date.parse('2026-12-24T00:33:00Z');
  for(const [value,cash,stockExpected,cashExpected] of [[300000,200000,'near','near'],[300001,199999,'over','over'],[299999,200001,'near','near']]){
    const v=portfolioXray({equity:1000000,cash,positions:{'900001':{units:1,mark:value,at}},fills:[]},{now});
    assert.equal(v.flags.find(f=>f.key==='stock').status,stockExpected);assert.equal(v.flags.find(f=>f.key==='cash').status,cashExpected);
    if(stockExpected==='over')assert.match(v.flags.find(f=>f.key==='stock').detail,/초과|30\.000[1-9]|30\.001/);
    if(cashExpected==='over')assert.match(v.flags.find(f=>f.key==='cash').detail,/미만|19\.99/);
    assert.equal(v.actions.find(a=>a.title==='900001 비중 확인').severity,stockExpected);
    assert.equal(v.actions.find(a=>a.title==='현금 여유 확인').severity,cashExpected);
  }
  const missing=portfolioXray({equity:1000000,cash:200000,positions:{'900001':{units:10,mark:null,at}}},{now});
  assert.equal(missing.flags.find(f=>f.key==='stock').status,'unknown');
  const future=portfolioXray({equity:1000000,cash:200000,positions:{'900001':{units:10,mark:10000,at:'2027-01-04T03:00:00Z'}}},{now});
  assert.equal(future.flags.find(f=>f.key==='marks').status,'unknown');
});

test('validated paper replay with 30.002997% weight agrees with the X-ray limit',()=>{
 const s='900001',at='2026-12-24T00:00:00Z',checkedAt='2026-12-24T00:30:00Z',capital=10006000;
 const raw={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol:s,route:'skip',currentBps:3000,quoteAt:checkedAt,reason:'합성',invalidate:'기록'}],
   comparison:{symbols:[s],initialWeights:{[s]:3000},initialKrw:capital,feeBps:0,slippageBps:0,sellTaxBps:{[s]:0},participationBps:100,
   frames:[{at,quotes:{[s]:{open:10000,close:10010,openVolume:100000,halted:false,corporateAction:false}}}]}};
 const book=desktopState(raw).comparison.strategies.ai,v=portfolioXray(book,{capital,now:Date.parse(checkedAt)});
 assert.ok(v.positions[0].value/book.equity>.3);assert.equal(v.positions[0].weightBps,3000);
 const f=v.flags.find(x=>x.key==='stock');assert.equal(f.status,'over');assert.match(f.detail,/30\.003%/);
});

test('legacy X-ray refuses a historical valuation mixed with later ledger cash and executions',()=>{
 const s='900001',day='2026-12-24',at=day+'T00:00:00Z',checkedAt=day+'T01:30:00Z',capital=50000000;
 const raw={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol:s,route:'skip',currentBps:0,quoteAt:checkedAt,reason:'합성',invalidate:'기록'}],
  comparison:{symbols:[s],initialWeights:{[s]:2000},initialKrw:capital,feeBps:8,slippageBps:15,sellTaxBps:{[s]:15},participationBps:100,
  frames:[
   {at,decidedAt:day+'T00:31:00Z',ai:{[s]:0},quotes:{[s]:{open:50000,close:50000,openVolume:100000,halted:false,corporateAction:false}}},
   {at:day+'T00:30:00Z',quotes:{[s]:{halted:false,corporateAction:false}}},
   {at:day+'T01:00:00Z',quotes:{[s]:{open:60000,close:null,openVolume:100000,halted:false,corporateAction:false}}}
  ]}};
 const book=desktopState(raw).comparison.strategies.ai;
 assert.equal(book.valuationCurrent,false);
 assert.ok(book.cash>book.equity,'later sale cash is larger than the earlier mark');
 assert.equal(portfolioXray(book,{capital,now:Date.parse(checkedAt)}),null);
 assert.equal(portfolioXray({...book,valuationCurrent:false,equity:49979990,cash:51938020},{capital}),null);
});

test('legacy X-ray flags aggregate official sector drift after a valid initial allocation',async()=>{
 const {readSiteFile}=await import('../public/site-data.js'),{riskBoard}=await import('../public/site-risk.js');
 const symbols=['000001','000002'],capital=1000000,checkedAt='2026-12-24T06:30:00Z';
 const rows=symbols.map((symbol,i)=>({symbol,route:'skip',currentBps:1500,quoteAt:checkedAt,sector:i?'반도체 제조업':'반도체',sectorCode:'261',sectorSource:'KRX KIND'}));
 const raw={version:1,market:'KRX',state:'complete',checkedAt,rows,
  comparison:{symbols,initialKrw:capital,initialWeights:Object.fromEntries(symbols.map(s=>[s,1500])),
   feeBps:0,slippageBps:0,sellTaxBps:Object.fromEntries(symbols.map(s=>[s,0])),participationBps:100,
   frames:['2026-12-23','2026-12-24'].map((d,i)=>({at:d+'T06:00:00Z',quotes:Object.fromEntries(symbols.map(s=>[s,{open:i?14000:10000,close:i?14000:10000,openVolume:100000,halted:false,corporateAction:false}]))}))}};
 const state=desktopState(raw),book=state.comparison.strategies.ai,now=Date.parse(checkedAt);
 assert.equal(book.equity,1120000);assert.equal(book.cash,700000);
 const modern=riskBoard(readSiteFile(raw,{now})).limits.find(l=>l.key==='sector');assert.equal(modern.state,'over');assert.equal(modern.value,.375);
 const opts={capital,now,circuit:krxCircuit(book.history),routing:state.snapshot.publication.routing};
 const legacy=portfolioXray(book,opts),flags=Object.fromEntries(legacy.flags.map(f=>[f.key,f]));
 assert.equal(flags.stock.status,'ok');assert.equal(flags.sector.status,'over');assert.match(flags.sector.detail,/37\.5%/);assert.equal(legacy.worst,'over');
 assert.ok(legacy.actions.some(a=>a.title.includes('업종')&&a.severity==='over'));
 const unknown=portfolioXray(book,{...opts,routing:[]});assert.equal(unknown.flags.find(f=>f.key==='sector').status,'unknown');assert.notEqual(unknown.worst,'ok');
 assert.ok(!unknown.actions.some(a=>a.title.includes('지금은 유지로 충분')));
 const extra={...book,positions:{...book.positions,'000003':{units:1,mark:1000,at:checkedAt}}};
 const mixed=portfolioXray(extra,opts);assert.equal(mixed.flags.find(f=>f.key==='sector').status,'over');assert.match(mixed.flags.find(f=>f.key==='sector').detail,/1종목.*미확인/);
 const exact=portfolioXray({equity:1000000,cash:700000,positions:{'000001':{units:1,mark:150000,at:checkedAt},'000002':{units:1,mark:150000,at:checkedAt}},fills:[]},opts);
 assert.equal(exact.flags.find(f=>f.key==='sector').status,'near');
 const rounded=portfolioXray({equity:1000000,cash:699999,positions:{'000001':{units:1,mark:150001,at:checkedAt},'000002':{units:1,mark:150000,at:checkedAt}},fills:[]},opts);
 assert.equal(rounded.flags.find(f=>f.key==='sector').status,'over');assert.match(rounded.flags.find(f=>f.key==='sector').detail,/초과|30\.000[1-9]|30\.001/);

});
