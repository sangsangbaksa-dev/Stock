import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {buildRuleObservation} from '../lib/krx-fallback.js';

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
    const p=structuredClone(packet), now=Date.now(), file=join(dir,'check.json');
    p.mode='data'; p.draft.checkedAt=new Date(now).toISOString();
    p.draft.rows=p.draft.rows.map(row=>({...row,quoteAt:new Date(now-5000).toISOString()}));
    await writeFile(file,JSON.stringify(p));
    const script=new URL('../scripts/krx-auto.mjs',import.meta.url);
    const result=await run(process.execPath,[script.pathname,file],{env:{...process.env,MARKET_DESK_DIR:dir,
      KRX_AUTO_ENABLED:'true',MARKET_DESK_CLAUDE:'/this-must-not-run'}});
    const fallback=JSON.parse(result.stdout).fallback;
    assert.equal(fallback.mode,'observe');
    const saved=JSON.parse(await readFile(fallback.file,'utf8'));
    assert.equal(saved.engine,'local-rules');
    assert.equal(saved.observationOnly,true);
    assert.ok(saved.rows.every(row=>!('targetBps' in row)));
  } finally {await rm(dir,{recursive:true,force:true});}
});
