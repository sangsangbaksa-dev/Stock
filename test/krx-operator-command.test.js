import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getOperatorCommand,parseOperatorCommand,installOperatorCommand} from '../lib/krx-operator-command.js';
import {runKrxAutomatic} from '../lib/krx-auto.js';
import {readKrxBudgetStatus} from '../lib/krx-budget-store.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {krxReviewPolicy} from '../public/trade-case.js';

const date='2026-12-04', symbol='005930', start=Date.parse(date+'T09:32:00+09:00'), m=60000;
const json=(mode,untilDate,note='')=>JSON.stringify({version:1,mode,untilDate,note});
const packet=(now,urgent)=>({mode:urgent?'urgent':'full',reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
  portfolioBaseline:{version:1,source:'paper',symbols:[symbol]},paperBasket:{holdings:[{symbol}]},
  review:[symbol],roundTripCostBps:{[symbol]:30},facts:[{symbol,fresh:true}],daily:[{symbol,sessions:22}],
  draft:{market:'KRX',version:1,reviewPolicy:krxReviewPolicy,state:'complete',checkedAt:now.toISOString(),
    rows:[{symbol,currentBps:0,route:urgent?'urgent':'skip',quoteAt:new Date(+now-2*m).toISOString(),...(urgent?{trigger:'price'}:{})}]}});
async function setup(folder,i,urgent=false){
  const now=new Date(start+i*30*m), file=join(folder,i+'.json');
  await writeFile(file,JSON.stringify(packet(now,urgent)));
  await writeFile(join(folder,date+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),sessionPct:10,
    weeklyPct:10,fableWeeklyPct:10,observedBps:0}));
  return {now,file};
}
test('expires after the inclusive KST date and rejects invalid dates, keys, and control text',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-command-'));
  try {
    await installOperatorCommand(folder,json('urgent-only','2026-12-10','주의 사항'));
    assert.equal((await getOperatorCommand(folder,new Date('2026-12-10T14:59:59.000Z'))).mode,'urgent-only');
    const expired=await getOperatorCommand(folder,new Date('2026-12-10T15:00:00.000Z'));
    assert.equal(expired.mode,'normal');
    assert.equal(expired.note,'');
    for(const raw of [json('urgent-only','2026-02-30'),json('observe-only',null),json('normal',null,'x'.repeat(601)),
      json('normal',null,'\0'),'{'+json('normal',null).slice(1,-1)+',"override":true}']) assert.throws(()=>parseOperatorCommand(raw),/형식/);
  } finally {await rm(folder,{recursive:true,force:true});}
});
test('urgent-only blocks ordinary work, genuine urgent reads memo but does not store or expose it',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-command-flow-'));
  try {
    const memo='공급 계약 위험만 간단히 확인';
    await installOperatorCommand(folder,json('urgent-only','2026-12-10',memo));
    const calls=[];
    const clientFactory=()=>({verify(){},ask(model,payload){
      calls.push({model,memo:payload.operatorMemo});
      return [{symbol,thesis:'관측',risk:'반례',invalidation:'조건'}];
    }});
    const n=await setup(folder,0,false);
    assert.equal((await runKrxAutomatic(folder,n.file,{now:n.now,clientFactory})).mode,'observe');
    assert.equal((await readKrxBudgetStatus(folder,n.now)).tier,'urgent');
    assert.ok(!JSON.stringify(await readKrxBudgetStatus(folder,n.now)).includes(memo));
    const u=await setup(folder,1,true), result=await runKrxAutomatic(folder,u.file,{now:u.now,clientFactory});
    assert.equal(result.mode,'watched');
    assert.deepEqual(calls,[{model:'claude-opus-5-5',memo}]);
    assert.ok(!(await readFile(result.file,'utf8')).includes(memo));
  } finally {await rm(folder,{recursive:true,force:true});}
});
test('command tightened before prompt prevents a call and invalid local commands fail closed',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'krx-command-change-'));
  try {
    const n=await setup(folder,0);
    let asked=0;
    const clientFactory=()=>({async verify(){await installOperatorCommand(folder,json('observe-only','2026-12-10'));},
      ask(){asked++;return [];}});
    assert.equal((await runKrxAutomatic(folder,n.file,{now:n.now,clientFactory})).mode,'observe');
    assert.equal(asked,0);
    await writeFile(join(folder,'operator-command.json'),'{broken');
    const u=await setup(folder,1,true);
    const stopped=await runKrxAutomatic(folder,u.file,{now:u.now,clientFactory});
    assert.equal(stopped.mode,'observe');
    assert.match(stopped.reason,/읽을 수 없어/);
    assert.equal(asked,0);
  } finally {await rm(folder,{recursive:true,force:true});}
});
