import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {buildDesktopCheck} from '../lib/desktop-check.js';
import {runKrxAutomatic} from '../lib/krx-auto.js';
import {runKrxAutoCycle} from '../lib/krx-auto-cycle.js';
import {saveRuleObservation} from '../lib/krx-fallback.js';
import {desktopState} from '../public/desktop.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {krxReviewPolicy} from '../public/trade-case.js';

const symbol='005930',half=1800000,day='2026-12-04';
const start=Date.parse(day+'T09:00:00+09:00');
const now=new Date(start+2*half+120000);
const bar=t=>({t:new Date(t).toISOString(),o:100,h:100,l:100,c:100,v:1000});
const story=(providerId,minutes,headline,material=true)=>({providerId,at:new Date(start+minutes*60000).toISOString(),
  headline,source:'공시 원문',url:'https://n.news.naver.com/'+providerId,symbols:[symbol],material});
const irrelevant=story('unrelated',11,'투자 뉴스 일반 정보',false);
const waiting=story('waiting',34,'장중 새로운 공급계약 공시');
const trigger=story('trigger',15,'확인된 공급계약 공시');
const alternative=story('different-id',15,trigger.headline);

async function fixture(t,{edit=()=>{},items=[irrelevant,waiting,trigger,alternative]}={}){
  const folder=await mkdtemp(join(tmpdir(),'stock-news-binding-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const packet=buildDesktopCheck({now,timing:{slot:start+half*2,session:{start,end:start+13*half},full:false},
    series:[{symbol,bars:[bar(start),bar(start+half)]}],feed:{items},korean:true,positions:{[symbol]:0}});
  Object.assign(packet,{reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    portfolioBaseline:{version:1,source:'paper',symbols:[symbol]},paperBasket:{holdings:[{symbol}]},
    daily:[{symbol,sessions:22}],roundTripCostBps:{[symbol]:30}});
  Object.assign(packet.draft,{market:'KRX',reviewPolicy:krxReviewPolicy});
  edit(packet);
  const file=join(folder,'input.json');
  await Promise.all([writeFile(file,JSON.stringify(packet)),
    writeFile(join(folder,day+'-usage.json'),JSON.stringify({checkedAt:now.toISOString(),
      sessionPct:10,weeklyPct:10,fableWeeklyPct:10,usedToday:0}))]);
  return {folder,file,packet};
}

test('the exact ready material story survives unrelated first news and another with identical text',async t=>{
  const {folder,file,packet}=await fixture(t,{items:[irrelevant,waiting,trigger,alternative,{...trigger}]});
  const binder=packet.draft.rows[0].newsTrigger;
  assert.deepEqual(binder,{key:symbol+':article:trigger',at:trigger.at,url:trigger.url});
  assert.deepEqual(packet.facts[0].news.map(item=>item.providerId),['unrelated','waiting','trigger','different-id','trigger']);
  const asks=[];
  const {result,health}=await runKrxAutoCycle({file,now:()=>now,runClaude:()=>runKrxAutomatic(folder,file,{
    now,clientFactory:()=>({verify(){},ask(_model,prompt){
      asks.push(prompt.rows[0]);
      return [{symbol,thesis:'관측',risk:'반대',invalidation:'조건'}];
    }})
  }),rulesOnly:()=>assert.fail('resolved evidence must not become a rule observation')});
  assert.equal(result.mode,'watched');
  assert.equal(asks.length,1);
  assert.equal(asks[0].trigger,'news');
  const evidenceId='article-'+createHash('sha256')
    .update(JSON.stringify([binder.key,binder.url,binder.at])).digest('hex');
  assert.deepEqual(asks[0].news,[{evidenceId,headline:trigger.headline,at:trigger.at,source:trigger.source}]);
  assert.ok(!JSON.stringify(asks[0]).includes(trigger.url));
  assert.ok(!JSON.stringify(health).includes(evidenceId));
  const stored=JSON.parse(await readFile(result.file,'utf8'));
  assert.deepEqual(stored.rows[0].newsTrigger,{...binder,evidenceId});
  assert.deepEqual(stored.rows[0].sources,[{label:trigger.source,url:trigger.url,at:trigger.at}]);
  assert.equal(desktopState(stored).snapshot.publication.routing[0].sources[0].url,trigger.url);
});

test('unresolvable news evidence is rules-only before authentication without consuming a claim',async t=>{
  const edits=[
    ['legacy without explicit key',p=>delete p.draft.rows[0].newsTrigger],
    ['wrong provider identity',p=>p.draft.rows[0].newsTrigger.key=symbol+':article:different-id'],
    ['another ready item at the same time cannot substitute',p=>{
      Object.assign(p.draft.rows[0].newsTrigger,{key:symbol+':article:different-id',url:alternative.url});
    }],
    ['missing chosen event key',p=>p.eventKeys=p.eventKeys.filter(value=>value!==symbol+':article:trigger')],
    ['source mismatch',p=>p.draft.rows[0].sources=p.draft.rows[0].sources.filter(source=>source.url!==trigger.url)],
    ['conflicting copy',p=>p.facts[0].news.push({...trigger,headline:'불일치'})],
    ['one provider ID with two URLs',p=>p.facts[0].news.push({...trigger,url:alternative.url})],
    ['one provider ID with two timestamps',p=>p.facts[0].news.push({...trigger,at:waiting.at})],
    ['one provider ID with conflicting material classification',p=>p.facts[0].news.push({...trigger,material:false})],
    ['price bar not the one completed after publication',p=>p.facts[0].bars=[bar(start)]],
  ];
  for(const [label,edit] of edits) await t.test(label,async t=>{
    const {folder,file}=await fixture(t,{edit});
    const cycle=await runKrxAutoCycle({file,now:()=>now,runClaude:()=>runKrxAutomatic(folder,file,{
      now,clientFactory:()=>assert.fail('unresolved evidence must not initialize Claude')
    }),rulesOnly:(file,opts)=>saveRuleObservation(file,{...opts,now})});
    assert.equal(cycle.failed,false);
    assert.equal(cycle.result.mode,'observe');
    assert.match(cycle.result.reason,/긴급 신호를 만든 뉴스/);
    assert.equal(cycle.health.state,'rules');
    assert.deepEqual(await readdir(join(folder,day,'claims')),[]);
    await assert.rejects(readFile(join(folder,day+'-auto-stop.json')),{code:'ENOENT'});
  });
});

test('missing provider ID can bind its HTTPS source URL without affecting a valid empty reply',async t=>{
  const urlBound={...trigger,providerId:undefined};
  const {folder,file,packet}=await fixture(t,{items:[irrelevant,urlBound]});
  assert.equal(packet.draft.rows[0].newsTrigger.key,symbol+':article:'+trigger.url);
  const result=await runKrxAutomatic(folder,file,{now,clientFactory:()=>({verify(){},ask(_model,prompt){
    assert.deepEqual(prompt.rows[0].news.map(item=>item.headline),[trigger.headline]);
    return [];
  }})});
  assert.equal(result.mode,'no-opinion');
  assert.equal((await readdir(folder)).filter(name=>name.endsWith('.watch.json')).length,0);
});
