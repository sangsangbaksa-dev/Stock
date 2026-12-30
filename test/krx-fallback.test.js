import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {buildRuleObservation} from '../lib/krx-fallback.js';
import {planKrxPortfolio} from '../public/krx-sweep.js';

const run=promisify(execFile);
const now=new Date('2026-12-04T10:35:00+09:00');
const packet={
  draft:{version:1,market:'KRX',reviewPolicy:4,state:'complete',checkedAt:'2026-12-04T10:33:00+09:00',rows:[
    {symbol:'000001',sector:' 업종Ａ ',route:'urgent',trigger:'price',quoteAt:'2026-12-04T10:30:00+09:00',
      currentBps:3500,targetBps:999,votes:[{action:'buy'}],tradeCase:{hidden:'not copied'}},
    {symbol:'000002',sector:'업종a',route:'debate',quoteAt:'2026-12-04T10:00:00+09:00',currentBps:3000},
    {symbol:'000003',route:'urgent',trigger:'news',newsAt:'2026-12-04T10:31:00+09:00',
      quoteAt:'2026-12-04T10:30:00+09:00',currentBps:2000}
  ]},daily:[{symbol:'000001',sessions:25}],issues:[{symbol:'000002',issue:'private verbose error'}],
  roundTripCostBps:{'000001':22}
};
function heldFixture(){
  const p=structuredClone(packet);
  p.mode='urgent';
  p.portfolioBaseline={version:1,source:'configured',symbols:['000001','000002','000004']};
  p.facts=[{symbol:'000001',fresh:true},{symbol:'000002',fresh:true},{symbol:'000003',fresh:true}];
  p.draft.rows[1].quoteAt=p.draft.rows[0].quoteAt;
  p.issues=[];
  return p;
}
test('incomplete roster preserves verified urgent holding alerts but keeps model review closed',()=>{
  const p=heldFixture();
  const plan=planKrxPortfolio(p,now);
  assert.equal(plan.sweep.complete,false);
  assert.deepEqual(plan.urgent,[]);
  const r=buildRuleObservation(p,{now});
  assert.deepEqual(r.ruleReport.holdingAlerts,{
    source:'configured',
    verifiedUrgent:[{symbol:'000001',trigger:'price'}],
    unverified:[
      {symbol:'000002',reason:'완료 일봉 또는 자료 미확인'},
      {symbol:'000004',reason:'목록에서 누락'},
    ],
  });
  assert.equal(r.observationOnly,true);
  assert.ok(r.rows.every(row=>!('targetBps' in row)));
});

test('unverified or outdated holdings are never promoted into local verified alerts',()=>{
  const p=heldFixture();
  p.facts[0].fresh=false;
  const r=buildRuleObservation(p,{now});
  assert.deepEqual(r.ruleReport.holdingAlerts.verifiedUrgent,[]);
  assert.deepEqual(r.ruleReport.holdingAlerts.unverified[0],{symbol:'000001',reason:'최신 완료 시세 미확인'});
  p.facts[0].fresh=true;
  const old=buildRuleObservation(p,{now:new Date('2026-12-04T11:05:00+09:00')});
  assert.deepEqual(old.ruleReport.holdingAlerts.verifiedUrgent,[]);
});
test('offline observation never produces allocations or fake jury and checks actual portfolio exposures',()=>{
  const r=buildRuleObservation(packet,{now});
  assert.equal(r.engine,'local-rules');
  const [one,two,three]=r.rows;
  assert.equal(one.route,'urgent');
  assert.equal(two.route,'skip');
  assert.equal(two.quoteAt,null);
  assert.equal(three.route,'skip');
  for(const row of r.rows) for(const field of ['targetBps','votes','tradeCase']) assert.ok(!(field in row));
  assert.deepEqual(r.ruleReport.counts,{fresh:2,urgent:1,missingQuote:1,missingIndustry:1,missingCost:2,missingHistory:2,feedIssue:1});
  assert.equal(r.ruleReport.cashBps,1500);
  assert.equal(r.ruleReport.sectors[0].bps,6500);
  assert.deepEqual(r.ruleReport.alerts.map(x=>x.code),['symbol-cap','held-without-fresh-quote','held-without-sector','cash-floor','industry-cap']);
  assert.ok(!JSON.stringify(r).includes('private verbose error'));
});
test('stale packet cannot turn a past signal into a current one; missing portfolio stays unknown',()=>{
  const p=structuredClone(packet);
  p.draft.rows[0].currentBps=null;
  const r=buildRuleObservation(p,{now:new Date('2026-12-04T11:05:00+09:00')});
  assert.equal(r.state,'error');
  assert.ok(r.rows.every(row=>row.quoteAt===null&&row.route==='skip'));
  assert.equal(r.ruleReport.counts.urgent,0);
  assert.equal(r.ruleReport.cashBps,null);
  assert.ok(r.ruleReport.alerts.some(x=>x.code==='holdings-unverified'));
});
test('actual automatic CLI with missing usage falls back locally even when auto is enabled',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'stock-fallback-'));
  try {
    const p=heldFixture(), now=Date.now(), file=join(dir,'check.json');
    p.mode='data'; p.draft.checkedAt=new Date(now).toISOString();
    p.draft.rows=p.draft.rows.map(row=>({...row,quoteAt:new Date(now-5000).toISOString()}));
    await writeFile(file,JSON.stringify(p));
    const script=new URL('../scripts/krx-auto.mjs',import.meta.url);
    const result=await run(process.execPath,[fileURLToPath(script),file],{env:{...process.env,MARKET_DESK_DIR:dir,
      KRX_AUTO_ENABLED:'true',MARKET_DESK_CLAUDE:'/this-must-not-run'}});
    const fallback=JSON.parse(result.stdout).fallback;
    assert.equal(fallback.mode,'observe');
    const saved=JSON.parse(await readFile(fallback.file,'utf8'));
    assert.equal(saved.engine,'local-rules');
    assert.equal(saved.observationOnly,true);
    assert.deepEqual(fallback.holdingAlerts,saved.ruleReport.holdingAlerts);
    assert.deepEqual(fallback.holdingAlerts.verifiedUrgent,[{symbol:'000001',trigger:'price'}]);
    assert.deepEqual(fallback.holdingAlerts.unverified.map(row=>row.symbol),['000002','000004']);
    assert.ok(saved.rows.every(row=>!('targetBps' in row)));
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('rule producer does not turn nonexistent dates into fresh quotes',()=>{
 const p=structuredClone(packet);
 const current=new Date('2026-12-01T00:05:00Z');
 p.draft.checkedAt='2026-12-01T00:04:00Z';
 p.draft.rows[0].quoteAt='2026-11-31T00:03:00Z';
 const result=buildRuleObservation(p,{now:current});
 assert.equal(result.ruleReport.counts.fresh,0);
 assert.equal(result.rows[0].quoteAt,null);assert.equal(result.rows[0].route,'skip');
 p.draft.checkedAt='2026-11-31T00:04:00Z';
 assert.throws(()=>buildRuleObservation(p,{now:current}),/원본 점검/);
});

test('local observation preserves official industry aliases, code-only evidence and concentration on import',async()=>{
 const {desktopState}=await import('../public/desktop.js'),{exposureHeadroom}=await import('../public/krx-headroom.js');
 const p=structuredClone(packet), base={route:'skip',quoteAt:p.draft.checkedAt};
 p.draft.rows=[
  {...base,symbol:'900001',sector:'반도체',sectorCode:'261',sectorSource:'KRX KIND',currentBps:1600},
  {...base,symbol:'900002',sector:'반도체 제조업',sectorCode:'261',sectorSource:'KRX KIND',currentBps:1600},
  {...base,symbol:'900003',sector:'반도체 제조업',currentBps:0},
  {...base,symbol:'900004',sector:'-',sectorCode:'261',sectorSource:'KRX KIND',currentBps:100},
  {...base,symbol:'900005',sector:'다른 업종',sectorCode:'261',sectorSource:'unverified',currentBps:200}
 ];
 p.daily=p.draft.rows.map(row=>({symbol:row.symbol,sessions:25}));
 p.facts=p.draft.rows.map(row=>({symbol:row.symbol,fresh:true}));p.issues=[];
 p.roundTripCostBps=Object.fromEntries(p.draft.rows.map(row=>[row.symbol,20]));
 p.portfolioBaseline={version:1,source:'configured',symbols:['900001','900002','900004','900005']};
 const r=buildRuleObservation(p,{now});assert.equal(r.ruleReport.counts.missingIndustry,0);
 assert.deepEqual(r.ruleReport.sectors.map(g=>g.bps),[3300,200]);
 assert.equal(r.ruleReport.alerts.filter(x=>x.code==='industry-cap').length,1);
 assert.equal(r.rows[0].sectorCode,'261');assert.equal(r.rows[3].sectorCode,'261');assert.equal(r.rows[4].sectorCode,null);
 const groups=exposureHeadroom(desktopState(r).snapshot.publication.routing).groups;
 assert.deepEqual(groups.map(g=>[g.currentBps,g.status]),[[3300,'over'],[200,'ok']]);
 assert.equal(groups[0].members.length,3);
 // Unheld code/label bridge joins otherwise separate held names.
 p.draft.rows[0].sector='코드 없는 별칭';delete p.draft.rows[0].sectorCode;delete p.draft.rows[0].sectorSource;
 p.draft.rows[2].sector='코드 없는 별칭';p.draft.rows[2].sectorCode='261';p.draft.rows[2].sectorSource='KRX KIND';
 const bridge=buildRuleObservation(p,{now});
 assert.equal(bridge.ruleReport.sectors[0].bps,3300);
 assert.equal(exposureHeadroom(desktopState(bridge).snapshot.publication.routing).groups[0].status,'over');
});
