import test from 'node:test';
import assert from 'node:assert/strict';
import {features,model,responses,validateActions} from '../lib/stock-astra-review.js';
import {newSimulation,simulate} from '../lib/stock-astra-paper.js';
const plan={version:1,state:'plan-only',liveOrdersEnabled:false,market:'KRX-cash-stocks-only',
  capitalKrw:10000000,perStockKrw:1000000,perSectorKrw:2500000,
  stopNewPurchasesKrw:{daily:100000,weekly:500000,cumulative:1000000}};
const symbols=['900001','900002','900003','900004'];
const weights=Object.fromEntries(symbols.map(s=>[s,800]));
const quotes=Object.fromEntries(symbols.map(s=>[s,{sector:'private-label',price:100000,bars:Array(20).fill({c:90000})}]));
const signal=action=>({model,decisions:Object.fromEntries(symbols.map(s=>[s,action]))});
const at=n=>new Date(Date.parse('2026-12-28T00:42:00Z')+n*1800000).toISOString();
const run=(b,n,a='buy',p=plan)=>simulate(b,p,quotes,weights,signal(a),at(n));
test('features exclude codes, sector names, absolute price and balances; invalid actions fail closed',()=>{
  const rows=features(quotes,weights,{});
  assert.doesNotMatch(JSON.stringify(rows),/900001|private-label|100000|90000/);
  for(const actions of [['buy'],['sell','buy','buy','buy'],['unknown','buy','buy','buy']])
    assert.throws(()=>validateActions(rows,{actions}));
});
test('Responses adapter verifies model, endpoint and input schema',async()=>{
  const mock=id=>async(u,o)=>{
    assert.equal(u,'https://api.openai.com/v1/responses');
    assert.equal(o.redirect,'error');assert.equal(JSON.parse(o.body).store,false);
    return Response.json({status:'completed',model:id,output:[{role:'assistant',type:'message',
      content:[{type:'output_text',text:'{"actions":["hold"]}'}]}]});
  };
  assert.deepEqual(await responses('fixture','fixture',mock(model)),{actions:['hold']});
  await assert.rejects(responses('fixture','fixture',mock('different')));
});
test('two independent decisions required; same-sector cap, cash, fees and exit',()=>{
  const a=run(newSimulation(plan),0),b=run(a,1);
  assert.equal(a.fills.length,0);
  assert.equal(b.units['900004'],1);
  assert.equal(b.equity,9997500);
  assert.equal(b.cash,7497500);
  assert.equal(run(a,1,'hold').fills.length,0);
  assert.equal(run(a,3).fills.length,0);
  assert.throws(()=>run(b,2,'buy'));
  const same=run(run(b,2,'sell'),3,'sell');
  assert.deepEqual(same.units,b.units);
  const c=run(run(b,48,'sell'),49,'sell');
  assert.deepEqual(c.units,{});assert.equal(c.cash,9995000);
  assert.equal(run(run(newSimulation(plan),0),1,'buy',{...plan,perStockKrw:200000}).units['900001'],2);
});
for(const [key,loss] of Object.entries(plan.stopNewPurchasesKrw)){
  test(key+' stop is latched and cannot be reset through price recovery',()=>{
    const b=run(newSimulation(plan),0);
    b.cash-=loss;
    const stopped=run(b,1);
    assert.equal(stopped.fills.length,0);
    assert.equal(stopped.limits[key].stopped,true);
    stopped.cash+=loss;
    assert.deepEqual(run(stopped,2).pending,{});
  });
}
test('reject real credentials mode, bad market, stale clock and substituted model',()=>{
  const a=run(newSimulation(plan),0);
  assert.throws(()=>run(a,0));
  assert.throws(()=>newSimulation({...plan,liveOrdersEnabled:true}));
  assert.throws(()=>newSimulation({...plan,market:'futures'}));
  assert.throws(()=>simulate(a,plan,quotes,weights,{...signal('buy'),model:'other'},at(1)));
});
