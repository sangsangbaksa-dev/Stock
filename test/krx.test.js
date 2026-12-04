import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateRawSync} from 'node:zlib';
import {readMaster,selectCoverage} from '../lib/krx-universe.js';
import {sessionTiming} from '../lib/krx-feed.js';
import {buildDesktopCheck} from '../lib/desktop-check.js';
import {desktopState} from '../public/desktop.js';

function fixtureArchive() {
  const row=Buffer.alloc(245,32);
  row.write('0061P0'); row.write('COMPANY',21); row.write('ST000001000',61);
  row.write('NNN',82); row.write('000000000010',103);
  const bytes=Buffer.concat([row,Buffer.from('\r\n')]),compressed=deflateRawSync(bytes);
  const name=Buffer.from('konex_code.mst'),header=Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50); header.writeUInt16LE(8,8); header.writeUInt16LE((46<<9)|(12<<5)|3,12);
  header.writeUInt32LE(crc32(bytes),14); header.writeUInt32LE(compressed.length,18); header.writeUInt32LE(bytes.length,22);
  header.writeUInt16LE(name.length,26);
  return Buffer.concat([header,name,compressed]);
}
test('KIS master retains alphanumeric short code and checks archive integrity',()=>{
  const zip=fixtureArchive();
  const {date,listings}=readMaster('KONEX',zip);
  assert.equal(date,'2026-12-03');
  assert.deepEqual(listings,[{market:'KONEX',symbol:'0061P0',name:'COMPANY',basePrice:1000,previousVolume:10,blocked:null}]);
  zip.writeUInt32LE(0,14);
  assert.throws(()=>readMaster('KONEX',zip),/손상/);
});
test('screening includes holdings and independent new candidates without padding',()=>{
  const stocks=['005930','0061P0','123450'].map((symbol,i)=>({symbol,basePrice:100,previousVolume:10-i,blocked:i===0?'정지':null}));
  assert.deepEqual(selectCoverage(stocks,{'005930':800}).map(s=>s.symbol),stocks.map(s=>s.symbol));
  assert.deepEqual(selectCoverage(stocks,{}).map(s=>s.symbol),['0061P0','123450']);
});
test('closed calendar and shifted opening require actual benchmark bar',async t=>{
  const now=new Date('2026-12-03T10:32:00+09:00');
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json([{localDateTime:'20261203100000',
    openPrice:42,closePrice:44,highPrice:44,lowPrice:41,accumulatedTradingVolume:1200}]));
  assert.equal(await sessionTiming(now,{'2026-12-03':null}),null);
  assert.equal(mock.mock.calls.length,0);
  assert.equal((await sessionTiming(now,{'2026-12-03':{open:'10:00',close:'16:30'}})).full,true);
  await assert.rejects(sessionTiming(now),/예정 개장/);
});
const stamp='2026-12-03T09:32:00+09:00';
const base={symbol:'0061P0',route:'debate',currentBps:0,quoteAt:'2026-12-03T09:30:00+09:00',
  sector:'철강',reason:'확인',invalidate:'조건',
  tradeCase:{horizonSessions:5,basis:'사전 추정 근거',roundTripCostBps:30,grossEdgeBps:40},
  votes:['증거','위험'].map(voter=>({voter,action:'buy',origins:['krx:price:0061p0']}))};
const result=rows=>({version:1,market:'KRX',reviewPolicy:4,state:'complete',checkedAt:stamp,rows});
test('Korean result honours market, evidence, whole portfolio and 30% caps',()=>{
  assert.equal(desktopState(result([{...base,targetBps:3000}])).market,'KRX');
  assert.throws(()=>desktopState(result([{...base,targetBps:3001}])),/30%/);
  assert.throws(()=>desktopState(result([{...base,targetBps:500},{...base,symbol:'005930',currentBps:2900}])),/30%/);
  assert.throws(()=>desktopState(result([{...base,targetBps:100,quoteAt:null}])),/최신 시세/);
  assert.throws(()=>desktopState(result([{...base,targetBps:100,route:'skip'}])),/최신 시세/);
  assert.throws(()=>desktopState(result([{...base,symbol:5930}])),/종목 코드/);
  assert.throws(()=>desktopState(result([{...base},{...base}])),/중복/);
});
test('Korean won comparison uses caller capital, integer shares and explicit costs',()=>{
  const rows=Array.from({length:10},(_,i)=>({...base,symbol:String(i).padStart(6,'0'),route:'skip'}));
  const prices=Object.fromEntries(rows.map(r=>[r.symbol,100000]));
  const comparison={symbols:rows.map(r=>r.symbol),initialKrw:10000000,feeBps:1,slippageBps:2,
    sellTaxBps:Object.fromEntries(rows.map(r=>[r.symbol,10])),
    frames:[{at:'2026-12-03T09:00:00+09:00',open:prices,close:prices}]};
  const {strategies}=desktopState({...result(rows),comparison}).comparison;
  assert.ok(strategies.ai.cash>=2000000);
  assert.ok(strategies.ai.cost>0);
  assert.ok(Object.values(strategies.ai.positions).every(p=>Number.isInteger(p.units)));
  assert.equal(strategies.noDebate,undefined);
  assert.throws(()=>desktopState({...result(rows),comparison:{...comparison,sellTaxBps:{}}}),/매도세율/);
});
test('Korean material headlines have distinct event identities and wait for a later bar',()=>{
  const now=new Date(stamp), start=Date.parse('2026-12-03T09:00:00+09:00');
  const article={at:'2026-12-03T08:55:00+09:00',headline:'에이치스틸 공급계약',source:'공시',url:'https://example.org/1',symbols:['0061P0'],material:true};
  const data={now,timing:{slot:start+1800000,session:{start},full:false},korean:true,
    series:[{symbol:'0061P0',bars:[{t:new Date(start).toISOString(),c:100,v:10}]}],feed:{items:[article]}};
  const packet=buildDesktopCheck(data);
  assert.equal(packet.mode,'urgent');
  assert.equal(buildDesktopCheck({...data,seen:new Set(packet.eventKeys)}).mode,'data');
  assert.equal(buildDesktopCheck({...data,feed:{items:[{...article,at:stamp}]}}).mode,'data');
});

test('ordinary trade must clear estimated round-trip costs over a recorded horizon',async()=>{
  const {validateTradeCase}=await import('../lib/trade-case.js');
  const plan={horizonSessions:5,basis:'테스트 가정',roundTripCostBps:30,grossEdgeBps:40};
  assert.doesNotThrow(()=>validateTradeCase({tradeCase:plan}));
  for (const delta of [{grossEdgeBps:39},{grossEdgeBps:30},{grossEdgeBps:29},{roundTripCostBps:null},{horizonSessions:0},{horizonSessions:21},{basis:''}]) {
    assert.throws(()=>validateTradeCase({tradeCase:{...plan,...delta}}));
  }
});

test('forward audit tracks reductions, missing entry and immature horizons',async()=>{
  const {scoreDecision}=await import('../lib/decision-audit.js');
  const row={currentBps:1000,targetBps:500,tradeCase:{horizonSessions:2,roundTripCostBps:20}};
  const quotes=[{localDate:'a',openPrice:100,accumulatedTradingVolume:1},{localDate:'b',closePrice:90,accumulatedTradingVolume:2}];
  assert.equal(scoreDecision(row,['a'],quotes).state,'pending');
  assert.equal(scoreDecision(row,['a','b'],quotes.slice(1)).state,'missing');
  assert.equal(scoreDecision(row,['a','b'],[...quotes,quotes[0]]).state,'missing');
  assert.ok(Math.abs(scoreDecision(row,['a','b'],quotes).portfolioBps-49)<1e-8);
});

test('KRX urgent does not bypass costs; empty or fabricated votes cannot approve an ordinary trade',()=>{
  const row={...base,targetBps:100};
  const urgent={...row,route:'urgent',trigger:'price'};
  assert.doesNotThrow(()=>desktopState(result([urgent])));
  assert.throws(()=>desktopState(result([{...urgent,tradeCase:null}])),/평가 기간/);
  assert.throws(()=>desktopState({...result([row]),reviewPolicy:3}),/최신 한국장/);
  for (const origins of [[],['fake:005930']]) {
    assert.throws(()=>desktopState(result([{...row,votes:row.votes.map(v=>({...v,origins}))}])),/배심 2표/);
  }
  assert.throws(()=>desktopState(result([{...row,votes:[row.votes[0],row.votes[0]]}])),/배심 2표/);
});
test('freeze rejects future or stale decisions and old quotes, while accepted records replay unchanged',async()=>{
  const {assertFreshDecision,recordDecision}=await import('../lib/decision-audit.js');
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {tmpdir}=await import('node:os');
  const input=result([{...base,targetBps:100}]);
  const folder=await mkdtemp(join(tmpdir(),'stock-ledger-'));
  try {
    assert.throws(()=>assertFreshDecision(input,new Date('2026-12-03T09:31:59+09:00')),/미래/);
    assert.throws(()=>assertFreshDecision(input,new Date('2026-12-03T10:00:00+09:00')),/시세/);
    await assert.rejects(recordDecision(folder,input,new Date('2026-12-03T10:02:00+09:00'),{freshOnly:true}),/지난 회차/);
    const file=await recordDecision(folder,input,new Date('2026-12-03T09:40:00+09:00'),{freshOnly:true});
    assert.equal(await recordDecision(folder,input,new Date('2026-12-03T10:00:00+09:00'),{freshOnly:true}),file);
    const different=result([{...input.rows[0],targetBps:200}]);
    await assert.rejects(recordDecision(folder,different,new Date('2026-12-03T09:41:00+09:00'),{freshOnly:true}),/이미 다른/);
  } finally { await rm(folder,{recursive:true,force:true}); }
});
test('import shows universe population separately from fresh observations',()=>{
  const input={...result([{...base,route:'skip'}]),coverage:{listed:2700,requested:1,fresh:1}};
  assert.deepEqual(desktopState(input).snapshot.publication.coverage,input.coverage);
  assert.equal(desktopState({...input,coverage:{...input.coverage,fresh:2700}}).snapshot.publication.coverage,null);
});

test('kr:validate binds an urgent trade to the packet cost and records only a successful result',async()=>{
  const {mkdir,mkdtemp,rm,writeFile,access}=await import('node:fs/promises');
  const {seoulDay}=await import('../lib/krx-universe.js');
  const {join}=await import('node:path');
  const {tmpdir}=await import('node:os');
  const {spawnSync}=await import('node:child_process');
  const folder=await mkdtemp(join(tmpdir(),'stock-validation-'));
  try {
    const now=Date.now();
    const row={...base,route:'urgent',trigger:'price',quoteAt:new Date(now-60000).toISOString()};
    delete row.targetBps;
    const draft={...result([row]),checkedAt:new Date(now).toISOString(),coverage:{listed:2700,requested:1,fresh:1}};
    const symbol=row.symbol;
    const packet={draft,mode:'urgent',reviewPolicy:4,budgetPolicy:'subscription-local-v2',review:[symbol],facts:[{symbol,fresh:true}],
      daily:[{symbol,sessions:25}],priceEvidenceIds:{[symbol]:'krx:price:0061p0'},
      roundTripCostBps:{[symbol]:30}};
    const input=join(folder,'result.json'),source=join(folder,'packet.json');
    await writeFile(source,JSON.stringify(packet));
    await mkdir(join(folder,'kr'));
    await writeFile(join(folder,'kr',seoulDay(new Date(now))+'-usage.json'),JSON.stringify({
      checkedAt:draft.checkedAt,sessionPct:10,weeklyPct:20,fableWeeklyPct:30,usedToday:0
    }));
    const validate=()=>spawnSync(process.execPath,['scripts/desktop-check.mjs','--validate',input,source],
      {env:{...process.env,MARKET_DESK_DIR:folder},encoding:'utf8'});
    await writeFile(input,JSON.stringify({...draft,rows:[{...row,targetBps:100,tradeCase:{...row.tradeCase,roundTripCostBps:29}}]}));
    const rejected=validate();
    assert.equal(rejected.status,1);
    assert.match(rejected.stderr,/사전 설정된/);
    await writeFile(input,JSON.stringify({...draft,rows:[{...row,targetBps:100}]}));
    const unclaimed=validate();
    assert.match(unclaimed.stderr,/검토권/);
    const claim=spawnSync(process.execPath,['scripts/desktop-check.mjs','--claim-daily','urgent',source],
      {env:{...process.env,MARKET_DESK_DIR:folder},encoding:'utf8'});
    assert.equal(claim.status,0,claim.stderr);
    assert.equal(JSON.parse(claim.stdout).mode,'claimed');
    await writeFile(input,JSON.stringify({...draft,rows:[{...row,targetBps:100,votes:[]}]}));
    const withoutRisk=validate();
    assert.equal(withoutRisk.status,1);
    assert.match(withoutRisk.stderr,/위험 검토/);
    await writeFile(input,JSON.stringify({...draft,rows:[{...row,targetBps:100}]}));
    const passed=validate();
    assert.equal(passed.status,0,passed.stderr);
    await access(JSON.parse(passed.stdout).ledger);
  } finally { await rm(folder,{recursive:true,force:true}); }
});

test('equivalent sector labels share the portfolio cap',()=>{
  const other={...base,symbol:'005930',route:'skip',currentBps:2900,sector:' IT '};
  assert.throws(()=>desktopState(result([{...base,sector:'ＩＴ',targetBps:200},other])),/업종/);
});

test('watch imports keep previous decisions distinct and expose only dated article links',()=>{
  const at='2026-12-03T08:30:00+09:00';
  const source={url:'https://example.org/release',at,label:'공시'};
  const row={...base,route:'skip',votes:[],sources:[source,{...source,at:'2026-12-04T08:30:00+09:00',url:'https://example.org/later'}]};
  const lastChange={symbol:'000660',currentBps:700,targetBps:0,at,note:'이전 회차 청산'};
  const data={...result([row,{...row,symbol:'005930'}]),observationOnly:true,lastSuccessAt:at,lastChange};
  const {snapshot}=desktopState(data);
  assert.equal(snapshot.decision,null);
  assert.equal(snapshot.lastSuccessAt,new Date(at).toISOString());
  assert.equal(snapshot.lastChange.symbol,'000660');
  assert.deepEqual(snapshot.publication.news.map(n=>[n.url,n.symbols]),[[source.url,['0061P0','005930']]]);
  assert.equal(desktopState({...data,lastSuccessAt:'2026-12-04T00:00:00Z'}).snapshot.lastSuccessAt,null);
});

test('duplicate provider bars affect only that security and identify the data issue',async t=>{
  const {loadStock}=await import('../lib/krx-feed.js');
  const quote={localDateTime:'20261203090000',openPrice:20,lowPrice:19,highPrice:21,currentPrice:20,accumulatedTradingVolume:10};
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('/minute30')?
    url.includes('/005930/')?[quote,quote]:[quote]:[]));
  const timing={day:'2026-12-03',slot:Date.parse(stamp)-120000};
  const [invalid,valid]=await Promise.all(['005930','0061P0'].map(symbol=>loadStock({symbol,name:'테스트'},timing)));
  assert.deepEqual(invalid.bars,[]);
  assert.match(invalid.issue,/중복/);
  assert.equal(valid.bars.length,1);
});

test('a market with no eligible rotation candidate leaves the slot unused',()=>{
  const stocks=Array.from({length:20},(_,i)=>({market:'KOSPI',symbol:String(100000+i),basePrice:100,previousVolume:100-i}));
  assert.equal(selectCoverage(stocks,{},0).length,8);
});

test('KRW comparison reports actual integer fills and omits zero-share purchases',()=>{
  const rows=Array.from({length:10},(_,i)=>({...base,symbol:String(100000+i),route:'skip'}));
  const symbols=rows.map(row=>row.symbol);
  const map=fn=>Object.fromEntries(symbols.map((s,i)=>[s,fn(i)]));
  const prices=map(i=>i===0?1_000_000:5_000);
  const frame={at:'2026-12-03T09:00:00+09:00',open:prices,close:prices};
  const comparison={symbols,frames:[frame],initialKrw:500_000,feeBps:1,slippageBps:1,sellTaxBps:map(()=>10)};
  const {ai}=desktopState({...result(rows),comparison}).comparison.strategies;
  assert.equal(ai.fills.length,8);
  assert.equal(ai.positions[symbols[0]].units,0);
  for (const fill of ai.fills) {
    assert.equal(fill.side,'buy');
    assert.equal(fill.units,ai.positions[fill.symbol].units);
    assert.ok(fill.units>0 && Number.isInteger(fill.units) && fill.fee>0);
    assert.equal(fill.at,new Date(frame.at).toISOString());
  }
});

test('current KRX imports bind debate limits, fresh coverage and urgent risk evidence',()=>{
  const rows=['0061P0','005930','000660','005380','035420','051910'].map(symbol=>({...base,symbol}));
  const input={...result(rows),budgetPolicy:'subscription-local-v2',coverage:{listed:2882,requested:6,fresh:6}};
  assert.throws(()=>desktopState(input),/최대 5종목/);
  const allowed={...input,rows:[...rows.slice(0,5),{...rows[5],route:'skip'}]};
  assert.doesNotThrow(()=>desktopState(allowed));
  assert.throws(()=>desktopState({...allowed,rows:[...allowed.rows.slice(0,5),{...allowed.rows[5],quoteAt:'2026-12-02T00:00:00Z'}]}),/최신 봉/);
  const changed={...rows[0],targetBps:100,route:'urgent',trigger:'price'};
  assert.doesNotThrow(()=>desktopState({...allowed,rows:[changed,...allowed.rows.slice(1)]}));
  assert.throws(()=>desktopState({...allowed,rows:[{...changed,votes:[]},...allowed.rows.slice(1)]}),/위험 검토/);
});
