import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runKrxPaperWeek} from '../lib/krx-paper-week.js';

const days=['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'];
const symbol='999999',now=new Date('2026-12-11T07:00:00.000Z');
const calendar=Object.fromEntries(days.map(day=>[day,{open:'09:00',close:'15:30'}]));
const openInputs={
  missing:()=>({}),
  indicative:()=>({open:1000,openVolume:null}),
  'explicit-no-match':i=>i<2?{}:{open:null,openVolume:0},
  'no-shares-needed':i=>i===2?{open:100000,openVolume:100}: {},
  'late-known-zero':i=>i<=2?{}:{open:null,openVolume:0},
};
function synthetic(day,mode){
  const at=m=>new Date(Date.parse(day+'T00:00:00Z')+m*60000).toISOString();
  return {day,kind:'krx-paper-week-day',version:1,recordedAt:at(391),source:'synthetic',
    replay:{initialKrw:1000000,feeBps:0,slippageBps:0,participationBps:100,sellTaxBps:{[symbol]:0},
      snapshots:[
        {observedAt:at(1),universeAsOf:at(1),holdings:[]},
        {observedAt:at(31),universeAsOf:at(31),holdings:[{symbol,sector:'fixture',paperBps:800}]},
      ],
      frames:Array.from({length:13},(_,i)=>({at:at(i*30),closeAt:at((i+1)*30),quotes:{
        [symbol]:{close:1050,halted:false,corporateAction:false,...openInputs[mode](i)}
      }})),
    }};
}
async function run(t,mode){
  const root=await mkdtemp(join(tmpdir(),'paper-opening-proof-gap-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'samples');await mkdir(dir);
  for(const day of days)await writeFile(join(dir,day+'.json'),JSON.stringify(synthetic(day,mode)));
  const plan={version:1,kind:'krx-paper-week-plan',weekId:mode,calendar,
    expiresAt:'2026-12-12T00:00:00.000Z',evidenceDirectory:'samples'};
  const status=await runKrxPaperWeek(root,plan,{now});
  return {status,metrics:join(root,'paper-weeks',mode,'paper-week-metrics.json')};
}
test('cash close alignment cannot turn an attempted opening with unknown supply into verified zero fills',async t=>{
  for(const mode of ['missing','indicative','late-known-zero'])await t.test(mode,async t=>{
    const {status,metrics}=await run(t,mode);
    assert.equal(status.version,2);assert.equal(status.state,'waiting');
    assert.equal(status.verifiedDays,0);assert.equal(status.comparisonState,'pending');
    assert.ok(status.days.every(x=>x.state==='rejected'&&x.reasonCode==='replay-unverified'));
    await assert.rejects(readFile(metrics),{code:'ENOENT'});
  });
});
test('explicit no-match and an evidenced zero-share target still finish without inventing fills',async t=>{
  for(const mode of ['explicit-no-match','no-shares-needed'])await t.test(mode,async t=>{
    const {status,metrics}=await run(t,mode);
    assert.equal(status.state,'complete');assert.equal(status.verifiedDays,5);
    const result=JSON.parse(await readFile(metrics,'utf8'));
    assert.equal(result.sample,'synthetic');assert.equal(result.noLiveOrders,true);
    assert.equal(result.strategy.fills,0);assert.equal(result.baseline.fills,0);
  });
});
