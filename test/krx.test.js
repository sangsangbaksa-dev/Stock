import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,deflateRawSync} from 'node:zlib';
import {readMaster,selectCoverage,fetchSearchUniverse,fetchUniverse,validateKrxEntryEligibility,krxEntryPolicy,krxEntryStatus} from '../lib/krx-universe.js';
import {sessionTiming} from '../lib/krx-feed.js';
import {buildDesktopCheck} from '../lib/desktop-check.js';
import {desktopState,koreanDesktopState} from '../public/desktop.js';
import {quietDaily} from './fixtures/krx-quiet-daily.js';

function fixtureArchive({market='KONEX',group=market==='KONEX'?'KN':'ST',flags='NNN00NN',etp=' ',overheat='0',runUp='N'}={}) {
  const [length,price,halt,volume,etpOffset,heatOffset,spaceOffset,cautionOffset]={
    KOSPI:[288,41,60,81,22,32,29],KOSDAQ:[282,36,55,76,18,27,24,30],KONEX:[245,2,21,42],
  }[market];
  const row=Buffer.alloc(length,32);
  row.write('0061P0'); row.write('COMPANY',21); row.write(group,61); row.write('000001000',61+price);
  row.write(runUp,61+({KOSPI:160,KOSDAQ:155,KONEX:121}[market]));
  row.write(flags,61+halt); row.write('000000000010',61+volume);
  if(market!=='KONEX'){
    row.write('N',61+16);row.write('N',61+spaceOffset);row.write(etp,61+etpOffset);
    row.write(overheat,61+heatOffset);
    if(cautionOffset!=null)row.write('N',61+cautionOffset);
  }
  const bytes=Buffer.concat([row,Buffer.from('\r\n')]),compressed=deflateRawSync(bytes);
  const name=Buffer.from(market.toLowerCase()+'_code.mst'),header=Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50); header.writeUInt16LE(8,8); header.writeUInt16LE((46<<9)|(12<<5)|3,12);
  header.writeUInt32LE(crc32(bytes),14); header.writeUInt32LE(compressed.length,18); header.writeUInt32LE(bytes.length,22);
  header.writeUInt16LE(name.length,26);
  return Buffer.concat([header,name,compressed]);
}
test('KIS master retains alphanumeric short code and checks archive integrity',()=>{
  const zip=fixtureArchive();
  const {date,listings}=readMaster('KONEX',zip);
  assert.equal(date,'2026-12-03');
  assert.deepEqual(listings,[{market:'KONEX',symbol:'0061P0',name:'COMPANY',basePrice:1000,previousVolume:10,blocked:null,group:'KN',entryBlock:null}]);
  zip.writeUInt32LE(0,14);
  assert.throws(()=>readMaster('KONEX',zip),/손상/);
});
test('one failed listing supply keeps web search but blocks the real analysis input',async()=>{
  const get=async url=>url.endsWith('/konex_code.mst.zip')
    ?new Response(fixtureArchive())
    :new Response(null,{status:503});
  const partial=await fetchSearchUniverse(get);
  assert.deepEqual(partial.dates,{KONEX:'2026-12-03'});
  assert.deepEqual(partial.listings.map(row=>row.symbol),['0061P0']);
  await assert.rejects(fetchUniverse(get),/마스터 조회 실패/);
  await assert.rejects(fetchSearchUniverse(async()=>new Response(null,{status:503})),/목록 조회 실패/);
});
test('screening includes holdings and independent new candidates without padding',()=>{
  const stocks=['005930','0061P0','123450'].map((symbol,i)=>({market:'KONEX',symbol,basePrice:100,previousVolume:10-i,blocked:i===0?'정지':null,group:'KN',entryBlock:i===0?'정지':null}));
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
  // 수능일은 10:00~16:30이라 기본 마감 15:30을 그대로 적으라고 하면 마지막 한 시간을 놓친다.
  await assert.rejects(sessionTiming(now),/"open":"10:00","close":"15:30".*수능일.*close/);
});
const stamp='2026-12-03T09:32:00+09:00';
const base={symbol:'0061P0',route:'debate',currentBps:0,quoteAt:'2026-12-03T09:30:00+09:00',
  sector:'철강',reason:'확인',invalidate:'조건',
  tradeCase:{horizonSessions:5,basis:'사전 추정 근거',roundTripCostBps:30,grossEdgeBps:40},
  votes:['증거','위험','반론'].map(voter=>({voter,action:'buy',origins:['krx:price:0061p0']}))};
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
test('the live Korean desk accepts current and compatible local Korean files only',()=>{
  assert.equal(koreanDesktopState(result([base])).market,'KRX');
  assert.equal(koreanDesktopState({...result([base]),market:undefined}).market,'KRX');
  assert.throws(()=>koreanDesktopState({...result([base]),market:'US'}),/한국 주식/);
  assert.throws(()=>koreanDesktopState({...result([{...base,symbol:'AAPL'}]),market:undefined}),/한국 주식/);
});
test('Korean won comparison uses caller capital, integer shares and explicit costs',()=>{
  const rows=Array.from({length:10},(_,i)=>({...base,symbol:String(i).padStart(6,'0'),route:'skip'}));
  const prices=Object.fromEntries(rows.map(r=>[r.symbol,100000]));
  const comparison={symbols:rows.map(r=>r.symbol),initialKrw:10000000,feeBps:1,slippageBps:2,
    sellTaxBps:Object.fromEntries(rows.map(r=>[r.symbol,10])),
    participationBps:100,
    frames:[{at:'2026-12-03T09:00:00+09:00',quotes:Object.fromEntries(rows.map(({symbol})=>
      [symbol,{open:prices[symbol],close:prices[symbol],openVolume:100000,halted:false,corporateAction:false}]))}]};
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
  const urgent={...row,route:'urgent',trigger:'price',votes:[],
    riskReview:{role:'독립 위험',verdict:'allow',origin:'krx:price:0061p0',note:'반대 근거 점검'}};
  assert.equal(desktopState(result([urgent])).snapshot.publication.routing[0].legacyRiskTarget,true);
  const approved=targetBps=>({...urgent,riskReview:{...urgent.riskReview,targetBps}});
  assert.throws(()=>desktopState(result([approved(200)])),/승인한 목표 비중/);
  assert.equal(desktopState(result([approved(100)])).snapshot.publication.routing[0].legacyRiskTarget,false);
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
    const riskReview={targetBps:100,role:'독립 위험',verdict:'allow',origin:'krx:price:0061p0',note:'반대 근거 점검'};
    const row={...base,route:'urgent',trigger:'price',currentBps:500,votes:[],quoteAt:new Date(now-60000).toISOString()};
    delete row.targetBps;
    const draft={...result([row]),checkedAt:new Date(now).toISOString(),coverage:{listed:2700,requested:1,fresh:1}};
    const symbol=row.symbol;
    const packet={draft,mode:'urgent',reviewPolicy:4,budgetPolicy:'subscription-local-v4',review:[symbol],facts:[{symbol,fresh:true}],
      portfolioBaseline:{version:1,source:'configured',symbols:[symbol]},
      daily:[{symbol,sessions:25}],priceEvidenceIds:{[symbol]:'krx:price:0061p0'},
      roundTripCostBps:{[symbol]:30}};
    const input=join(folder,'result.json'),source=join(folder,'packet.json');
    await writeFile(source,JSON.stringify(packet));
    await mkdir(join(folder,'kr'));
    await writeFile(join(folder,'kr','positions.json'),JSON.stringify({[symbol]:500}));
    await writeFile(join(folder,'kr',seoulDay(new Date(now))+'-usage.json'),JSON.stringify({
      checkedAt:draft.checkedAt,sessionPct:10,weeklyPct:20,fableWeeklyPct:30,usedToday:0
    }));
    const validate=()=>spawnSync(process.execPath,['scripts/desktop-check.mjs','--validate',input,source],
      {env:{...process.env,MARKET_DESK_DIR:folder},encoding:'utf8'});
    await writeFile(input,JSON.stringify({...draft,rows:[{...row,targetBps:100,riskReview,tradeCase:{...row.tradeCase,roundTripCostBps:29}}]}));
    const rejected=validate();
    assert.equal(rejected.status,1);
    assert.match(rejected.stderr,/사전 설정된/);
    await writeFile(input,JSON.stringify({...draft,rows:[{...row,targetBps:100,riskReview}]}));
    const unclaimed=validate();
    assert.match(unclaimed.stderr,/검토권/);
    await writeFile(input,JSON.stringify(draft));
    assert.match(validate().stderr,/검토권/);
    const claim=spawnSync(process.execPath,['scripts/desktop-check.mjs','--claim-daily','urgent',source],
      {env:{...process.env,MARKET_DESK_DIR:folder},encoding:'utf8'});
    assert.equal(claim.status,0,claim.stderr);
    assert.equal(JSON.parse(claim.stdout).mode,'claimed');
    const begun=spawnSync(process.execPath,['scripts/desktop-check.mjs','--start-urgent',JSON.parse(claim.stdout).claimId,source],
      {env:{...process.env,MARKET_DESK_DIR:folder},encoding:'utf8'});
    assert.equal(begun.status,0,begun.stderr);
    const ledger=join(folder,'kr','decisions',draft.checkedAt.replaceAll(':','-')+'.claim-'+JSON.parse(claim.stdout).claimId+'.json');
    const {targetBps:approvedTarget,...legacyReview}=riskReview;
    for (const invalid of [
      {...draft,observationOnly:true},
      {...draft,observationOnly:true,engine:'local-rules'},
      {...draft,rows:[{...row,targetBps:0,riskReview}]},
      {...draft,rows:[{...row,targetBps:800,riskReview}]},
      {...draft,rows:[{...row,targetBps:approvedTarget,riskReview:legacyReview}]},
    ]) {
      await writeFile(input,JSON.stringify(invalid));
      const attempt=validate();
      assert.equal(attempt.status,1);
      assert.match(attempt.stderr,/관찰 전용|승인한 목표 비중/);
      await assert.rejects(access(ledger),{code:'ENOENT'});
    }
    const exit={...draft,rows:[{...row,targetBps:0,riskReview:{...riskReview,targetBps:0}}]};
    await writeFile(input,JSON.stringify(exit));
    const passed=validate();
    assert.equal(passed.status,0,passed.stderr);
    assert.equal(JSON.parse(passed.stdout).ledger,ledger);
    await access(ledger);
    // Changes to live holdings cannot alter the original acceptance, or authorize a new result.
    await writeFile(join(folder,'kr','positions.json'),'{}');
    const replay=validate();
    assert.equal(replay.status,0,replay.stderr);
    assert.equal(JSON.parse(replay.stdout).ledger,ledger);
    await writeFile(input,JSON.stringify({...draft,rows:[{...row,targetBps:approvedTarget,riskReview}]}));
    assert.match(validate().stderr,/전체 보유|이미 다른 판정/);
    await writeFile(join(folder,'kr','positions.json'),JSON.stringify({[symbol]:500}));
    assert.match(validate().stderr,/이미 다른 판정/);
  } finally { await rm(folder,{recursive:true,force:true}); }
});

test('allow only KIS direct-equity with known no-warning evidence for Korean paper increases',()=>{
  for(const [flags,reason] of [['NNN02NN','시장경보 지정'],['NNN00YN','시장경보 예고'],
      ['NNN00NY','불성실공시'],['NNN  NN','당일 상품 또는 위험 상태 미확인']]){
    const [row]=readMaster('KONEX',fixtureArchive({flags})).listings;
    assert.equal(row.entryBlock,reason);
    assert.deepEqual(selectCoverage([row],{}),[]);
    assert.deepEqual(selectCoverage([row],{[row.symbol]:100}),[row]);
  }
  const [fund]=readMaster('KONEX',fixtureArchive({group:'MF'})).listings;
  assert.equal(fund.entryBlock,'직접 주권 대상 아님');
  const dates={KONEX:'2026-12-03'},symbol='0061P0',row={symbol,currentBps:800,listingMarket:'KONEX'};
  const original={draft:{checkedAt:stamp,rows:[row]},universe:{dates},daily:[quietDaily(symbol,26,dates.KONEX)]};
  const entry={policy:krxEntryPolicy,market:'KONEX',group:'KN',day:dates.KONEX,block:null};
  const growth={rows:[{...row,targetBps:900}]};
  const check=(e,r=growth)=>validateKrxEntryEligibility({...original,entryEligibility:{[symbol]:e}},r);
  assert.doesNotThrow(()=>check(entry));
  for(const e of [undefined,{...entry,policy:1},{...entry,policy:2},{...entry,group:'EF'},{...entry,market:'KOSPI'},
      {...entry,day:'2026-12-02'},{...entry,block:undefined},{...entry,block:'시장경보 지정'}])
    assert.throws(()=>check(e),/위험 상태 확인/);
  assert.doesNotThrow(()=>check(undefined,{rows:[{...row,targetBps:400}]}));
});

test('both KIS board formats exclude overlapping ETP and overheat codes without rejecting normal blank ETP',()=>{
  for(const market of ['KOSPI','KOSDAQ']){
    const read=(fields={})=>readMaster(market,fixtureArchive({market,...fields})).listings[0];
    assert.equal(read({etp:' '}).entryBlock,null);
    assert.equal(read({etp:'0'}).entryBlock,null);
    for(const etp of ['1','2','3','4'])assert.match(read({etp}).entryBlock,/상장지수상품/);
    for(const overheat of ['1','2','3'])assert.match(read({overheat}).entryBlock,/단기과열/);
    for(const fields of [{etp:'?'},{overheat:' '},{overheat:'4'}])assert.match(read(fields).entryBlock,/미확인/);
    assert.throws(()=>read({group:'EF'}),/목록 없음/);
  }
});

test('all three master formats block abnormal-run-up flags or unknowns for fresh entries but keep already-held risk visible and reducible',()=>{
  for(const market of ['KOSPI','KOSDAQ','KONEX'])for(const runUp of ['Y','N',' ','?','0']){
    const {date,listings}=readMaster(market,fixtureArchive({market,runUp}));
    const item=listings[0],code=item.symbol,checkedAt=date+'T01:00:00.000Z';
    assert.equal(item.blocked,null); // Not the halt flag: holdings must remain visible.
    if(runUp==='N')assert.equal(item.entryBlock,null);
    else if(runUp==='Y')assert.match(item.entryBlock,/이상급등/);
    else assert.match(item.entryBlock,/미확인/);
    assert.equal(selectCoverage(listings,{}).length,runUp==='N'?1:0);
    assert.deepEqual(selectCoverage(listings,{[code]:800}),listings);
    const row={symbol:code,currentBps:800,listingMarket:market};
    const p={draft:{checkedAt,rows:[row]},universe:{dates:{[market]:date}},daily:[quietDaily(code,26,date)],
      entryEligibility:{[code]:{policy:krxEntryPolicy,day:date,group:item.group,market,block:item.entryBlock}}};
    const change=targetBps=>validateKrxEntryEligibility(p,{rows:[{...row,targetBps}]});
    assert.doesNotThrow(()=>change(600));
    if(runUp==='N')assert.doesNotThrow(()=>change(900));else assert.throws(()=>change(900));
    p.entryEligibility[code].policy=2;
    assert.equal(krxEntryStatus(p,row).status,'unknown');
    assert.throws(()=>change(900));assert.doesNotThrow(()=>change(600));
  }
});
