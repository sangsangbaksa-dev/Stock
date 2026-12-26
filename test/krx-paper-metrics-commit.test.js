import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {krxPaperJsonBytes as bytes,makeKrxPaperMetricsCommit as make,
  verifyKrxPaperMetricsCommit as verify,readCommittedKrxPaperMetrics as read} from '../lib/krx-paper-metrics-commit.js';
const days=['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'];
const calendar=Object.fromEntries(days.map(d=>[d,{open:'09:00',close:'15:30'}]));
const plan={calendar,days,weekId:'fixture-korea',expires:Date.parse('2026-12-11T23:00:00.000Z')};
const digest='a'.repeat(64),now=new Date('2026-12-11T18:00:00.000Z');
function trial(){
  const status={version:2,kind:'krx-paper-week',mode:'paper-only',state:'complete',comparisonState:'complete',
    generatedAt:'2026-12-11T09:00:00.000Z',weekId:plan.weekId,expectedDays:days,
    days:days.map(day=>({day,state:'verified',reasonCode:null})),verifiedDays:5,noLiveOrders:true};
  const m={version:1,kind:'krx-paper-week-metrics',mode:'paper-only',weekId:plan.weekId,sample:'synthetic',
    latestAligned:{at:'2026-12-11T06:30:00.000Z',strategyKrw:10000,baselineKrw:9900,differenceKrw:100,
      strategyCostKrw:5,baselineCostKrw:3},
    strategy:{markedEquityKrw:10000,maxDrawdownPct:0.45,costKrw:5,fills:2,paused:false},
    baseline:{markedEquityKrw:9900,maxDrawdownPct:0.65,costKrw:3,fills:1,paused:false},noLiveOrders:true};
  const f={digest,status};
  function derive(){const parts={finalBytes:bytes(f),metricsBytes:bytes(m)};
    return {...parts,commitBytes:bytes(make(parts)),plan,digest,now};}
  return {f,m,derive};
}
test('only an exact committed reconciled v2 synthetic weekly result can be read',()=>{
  const {derive,m}=trial(),x=derive();
  assert.deepEqual(verify(x),m);
  for(const key of ['finalBytes','metricsBytes']){
    const part=x[key];assert.throws(()=>verify({...x,[key]:Buffer.concat([part,Buffer.from(' ')])}),/commit/);
  }
  const marker=JSON.parse(x.commitBytes);marker.metricsSha256='0'.repeat(64);
  assert.throws(()=>verify({...x,commitBytes:bytes(marker)}),/commit/);
});
test('uncommitted or expired, other plan, v1, raw capture or rehashed false claims never read as synthetic metrics',()=>{
  const {derive}=trial(),a=derive();
  assert.throws(()=>verify({...a,finalBytes:undefined}));assert.throws(()=>verify({...a,metricsBytes:undefined}));
  assert.throws(()=>verify({...a,digest:'0'.repeat(64)}));assert.throws(()=>verify({...a,commitBytes:undefined}));
  const changes=[({m})=>{m.sample='authorized-local-capture';},({m})=>{m.latestAligned.differenceKrw=0;},
    ({m})=>{m.latestAligned.at='2026-12-11T06:00:00.000Z';},({m})=>{m.strategy.paused=true;},
    ({f})=>{f.status.state='expired';f.status.comparisonState='unverified';},
    ({f})=>{f.status.generatedAt='2026-12-11T23:01:00.000Z';},
    ({f})=>{f.status.version=1;delete f.status.comparisonState;f.status.days=f.status.days.map(({day,state})=>({day,state}));}];
  for(const change of changes){const x=trial();change(x);assert.throws(()=>verify(x.derive()));}
});

test('artifact crash ordering and post-commit corruption cannot produce usable results',async t=>{
  const root=await mkdtemp(join(tmpdir(),'krx-commit-only-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const folder=join(root,'paper-weeks',plan.weekId);await mkdir(folder,{recursive:true});
  const f=join(folder,'final.json'),k=join(folder,'paper-week-metrics-commit.json'),m=join(folder,'paper-week-metrics.json');
  const x=trial().derive(),options={now,plan,digest};
  await writeFile(m,x.metricsBytes);
  await assert.rejects(read(root,options),{code:'ENOENT'});
  await writeFile(k,x.commitBytes);
  await assert.rejects(read(root,options),{code:'ENOENT'});
  await writeFile(f,x.finalBytes);
  assert.equal((await read(root,options)).sample,'synthetic');
  await writeFile(m,Buffer.concat([x.metricsBytes,Buffer.from(' ')]));
  await assert.rejects(read(root,options),/commit/);
});

test('rehashed no-fill paper cash claims obey cost, drawdown and shared initial capital',()=>{
  function cash(x,side,value=10000){
    Object.assign(x.m[side],{fills:0,costKrw:0,maxDrawdownPct:0,markedEquityKrw:value});
    x.m.latestAligned[side+'Krw']=value;x.m.latestAligned[side+'CostKrw']=0;
    x.m.latestAligned.differenceKrw=x.m.latestAligned.strategyKrw-x.m.latestAligned.baselineKrw;
  }
  const good=trial();cash(good,'strategy');cash(good,'baseline');
  assert.deepEqual(verify(good.derive()),good.m);
  const mixed=trial();cash(mixed,'baseline');assert.deepEqual(verify(mixed.derive()),mixed.m);
  const free=trial();free.m.strategy.costKrw=0;free.m.latestAligned.strategyCostKrw=0;free.m.baseline.costKrw=0;free.m.latestAligned.baselineCostKrw=0;
  assert.deepEqual(verify(free.derive()),free.m);
  for(const side of ['strategy','baseline']){
    const cost=trial();cash(cost,side);cost.m[side].costKrw=1;cost.m.latestAligned[side+'CostKrw']=1;
    assert.throws(()=>verify(cost.derive()),/commit/);
    const loss=trial();cash(loss,side);loss.m[side].maxDrawdownPct=.01;
    assert.throws(()=>verify(loss.derive()),/commit/);
    const low=trial();cash(low,side,9999);assert.throws(()=>verify(low.derive()),/commit/);
    const high=trial();cash(high,side,1e12+1);assert.throws(()=>verify(high.derive()),/commit/);
  }
  const diverge=trial();cash(diverge,'strategy',10001);cash(diverge,'baseline');
  assert.throws(()=>verify(diverge.derive()),/commit/);
});

test('an untouched baseline anchors minimum strategy drawdown to common starting cash',()=>{
 const x=trial();
 Object.assign(x.m.baseline,{fills:0,costKrw:0,maxDrawdownPct:0,markedEquityKrw:1_000_000});
 Object.assign(x.m.strategy,{fills:1,costKrw:100,maxDrawdownPct:0,markedEquityKrw:500_000});
 Object.assign(x.m.latestAligned,{strategyKrw:500_000,baselineKrw:1_000_000,differenceKrw:-500_000,strategyCostKrw:100,baselineCostKrw:0});
 assert.throws(()=>verify(x.derive()),/commit/);
 x.m.strategy.maxDrawdownPct=49.999;assert.throws(()=>verify(x.derive()),/commit/);
 x.m.strategy.maxDrawdownPct=50-1e-12;assert.deepEqual(verify(x.derive()),x.m);
 x.m.strategy.maxDrawdownPct=75;assert.deepEqual(verify(x.derive()),x.m);
 const fewer=trial();fewer.m.baseline.fills=3;assert.throws(()=>verify(fewer.derive()),/commit/);
 const lessCost=trial();lessCost.m.baseline.costKrw=6;lessCost.m.latestAligned.baselineCostKrw=6;assert.throws(()=>verify(lessCost.derive()),/commit/);
});

test('same nonzero fills preserve common equity, cost and aligned risk',()=>{
 const fixture=()=>{const x=trial();Object.assign(x.m.strategy,x.m.baseline);Object.assign(x.m.latestAligned,{strategyKrw:x.m.baseline.markedEquityKrw,differenceKrw:0,strategyCostKrw:x.m.baseline.costKrw});return x;};
 const good=fixture();assert.deepEqual(verify(good.derive()),good.m);
 const equity=fixture();equity.m.strategy.markedEquityKrw=19900;equity.m.latestAligned.strategyKrw=19900;equity.m.latestAligned.differenceKrw=10000;assert.throws(()=>verify(equity.derive()),/commit/);
 const cost=fixture();cost.m.strategy.costKrw=4;cost.m.latestAligned.strategyCostKrw=4;assert.throws(()=>verify(cost.derive()),/commit/);
 const risk=fixture();risk.m.strategy.maxDrawdownPct=0.45;assert.throws(()=>verify(risk.derive()),/commit/);
});

test('weekly local commit cannot claim more fill legs than the replay engine could generate',()=>{
 const fixture=(baseline,strategy)=>{
  const x=trial();for(const [side,fills] of Object.entries({baseline,strategy}))Object.assign(x.m[side],{fills,markedEquityKrw:10000,costKrw:0,maxDrawdownPct:0});
  Object.assign(x.m.latestAligned,{strategyKrw:10000,baselineKrw:10000,differenceKrw:0,strategyCostKrw:0,baselineCostKrw:0});return x;
 };
 const frameCount=5*13,ceiling=10*(2*frameCount-1);
 assert.deepEqual(verify(fixture(10,10).derive()),fixture(10,10).m);
 assert.deepEqual(verify(fixture(10,ceiling).derive()),fixture(10,ceiling).m);
 for(const [b,s] of [[11,11],[1,1000000],[10,ceiling+1]])assert.throws(()=>verify(fixture(b,s).derive()),/commit/);
 const altered=fixture(1,ceiling).derive(),shorter={...plan,calendar:{...calendar,[days[0]]:{open:'10:00',close:'15:30'}}};
 assert.throws(()=>verify({...altered,plan:shorter}),/commit/);
});
