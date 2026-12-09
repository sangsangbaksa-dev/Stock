import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scan,parseReview,latest} from '../lib/pipeline.js';
import {stages,teams} from '../lib/teams.js';
import scanRoute from '../api/scan.js';

const now = new Date('2026-11-30T16:00:00Z');
const universe = ['AAPL','MSFT','NVDA','GOOGL','JPM','UNH','XOM','PG','CAT','AMZN'];
const urgent = 'AMZN';

test('role budget and model assignments',()=>{
  assert.deepEqual(teams.map(team=>[team.name,team.roles.length]),[['Sonnet',4],['Opus',10],['Fable',6]]);
  assert.equal(stages.find(stage=>stage.id==='triage').name,'Opus');
  assert.equal(stages.find(stage=>stage.id==='judge').name,'Fable');
  assert.equal(stages.find(stage=>stage.id==='strategy').name,'Fable');
  assert.equal(stages.find(stage=>stage.id==='jury').name,'Opus');
  const triageAgent = readFileSync(new URL('../.claude/agents/debate-triage.md', import.meta.url),'utf8');
  assert.match(triageAgent,/검토권의 maxDebates와 5종목 중 작은 값/);
  assert.match(triageAgent,/^model: opus$/m);
  assert.match(triageAgent,/^effort: high$/m);
  assert.equal(stages.find(stage=>stage.id==='audit').name,'Opus');
  assert.throws(()=>parseReview('[{"id":1,"status":"buy","note":"bad"}]',stages.at(-1)));
  const judge = stages.find(stage=>stage.id==='judge');
  const contradictory = [{id:1,status:'hold',note:'보류',orders:[{symbol:'AAPL',action:'buy',bps:500,note:'매수'}]}];
  assert.throws(()=>parseReview(JSON.stringify(contradictory),judge,{allowed:{AAPL:'buy'},portfolio:{holdings:[]}}),/최종 상태/);
});

function mockServices(t) {
  Object.assign(process.env,{ANTHROPIC_API_KEY:'test',ALPACA_KEY:'test',ALPACA_SECRET:'test',
    UPSTASH_REDIS_REST_URL:'https://redis.test',UPSTASH_REDIS_REST_TOKEN:'test',
    MONTHLY_MODEL_BUDGET_USD:'70',WATCH_SYMBOLS:universe.join(',')});
  const cache = new Map(), chats = [];
  const settings={skip:false,rejectUrgent:false,newsFailed:false,caps:0};
  let scanTime = now;
  t.mock.method(globalThis,'fetch',async (input,options)=>{
    const url = new URL(input);
    if (url.hostname==='redis.test'){
      const [command,key,value,...args] = JSON.parse(options.body);
      if (command==='GET') return Response.json({result:cache.get(key) || null});
      if (command==='SET') {
        if (args.includes('NX') && cache.has(key)) return Response.json({result:null});
        cache.set(key,value);
        if (key.endsWith(':heartbeat')) scanTime = new Date(JSON.parse(value).checkedAt);
        return Response.json({result:'OK'});
      }
      const [redisKey,first,second] = args;
      if (redisKey.endsWith(':portfolio:latest')) {
        if ((cache.get(redisKey)||'')!==first) return Response.json({result:0});
        cache.set(redisKey,second);
        return Response.json({result:1});
      }
      const next = (cache.get(redisKey)||0)+first;
      if (next>second) return Response.json({result:0});
      cache.set(redisKey,next);
      settings.caps++;
      return Response.json({result:1});
    }
    if (url.pathname==='/v1beta1/news'){
      if (settings.newsFailed) return Response.json({error:'unavailable'},{status:403});
      return Response.json({news:[
        {headline:'Release update',source:'Test News',updated_at:'2026-11-30T15:29:00Z',symbols:[urgent]},
        {headline:'Future article',source:'Test News',updated_at:'2026-12-01T09:00:00Z',symbols:[urgent]}
      ]});
    }
    if (url.hostname==='data.alpaca.markets') {
      const requested = url.searchParams.get('symbols').split(',');
      const daily = url.searchParams.get('timeframe')==='1Day';
      const stop = daily?scanTime: new Date(url.searchParams.get('end'));
      const count = daily?60:12, interval = daily?86400000:1800000;
      const bars = Array.from({length:count},(_,i)=>({
        t:new Date(stop.getTime()-(count-i)*interval).toISOString(),o:101,h:103,l:100,c:102,v:1000
      }));
      return Response.json({bars:Object.fromEntries(requested.map(symbol=>[symbol,bars]))});
    }
    if (url.pathname.endsWith('/count_tokens')) return Response.json({input_tokens:500});
    const payload = JSON.parse(options.body);
    const call = JSON.parse(payload.messages[0].content);
    const {roles,facts,panel} = call;
    chats.push({model:payload.model,role:roles[0].role,facts,panel});
    if (settings.failRole===roles[0].role) return Response.json({error:'unavailable'},{status:503});
    const result = roles.map(({id,role})=>{
      const row = {id,status:panel?.decision || 'watch',note:'관측 자료에 근거'};
      if (role==='뉴스 분석') row.briefs=[{id:1,summary:'발표 관련 보도를 확인했습니다.'}];
      if (role==='토론 선별') row.routes=facts.symbols.map(({symbol},index)=>({
        symbol,route:settings.skip?'skip':symbol===urgent?'urgent':'debate',
        priority:index,newsId:symbol===urgent?1:null,note:'종목별 근거'
      }));
      if (['찬성 토론','반대 토론','토론 진행','대안 시나리오','위험 재검토'].includes(role) || role.endsWith('배심원')) {
        row.items=facts.symbols.map(({symbol})=>({symbol,action:'buy',note:'종목별 평가',origins:['iex:'+symbol]}));
      }
      if (role==='판단 전용') row.orders=Object.keys(facts.allowed).map(symbol=>({
        symbol,action:settings.rejectUrgent && symbol===urgent?'sell':'buy',bps:500,note:'최종 모의 판단'
      }));
      return row;
    });
    return Response.json({content:[{type:'text',text:JSON.stringify(result)}]});
  });
  return {settings,chats};
}

test('Opus triages 10; only five enter debate, urgent bypasses jury and still reaches Fable',async t=>{
  const {settings,chats} = mockServices(t);
  assert.deepEqual(await scan(now),{state:'complete',decision:'watch'});
  const {snapshot} = await latest();
  assert.equal(snapshot.publication.routing.length,10);
  assert.deepEqual(snapshot.panel,{debate:5,urgent:1,skip:4});
  assert.equal(snapshot.publication.orders.length,6);
  assert.equal(snapshot.publication.news[0].source,'Test News');
  assert.equal(snapshot.publication.news[0].headline,undefined);
  assert.equal(snapshot.performance.pending.orders.length,6);
  assert.ok(Date.parse(snapshot.performance.pending.at)>now.getTime());
  assert.equal(chats.find(call=>call.role==='토론 선별').model,'claude-opus-5-5');
  for (const call of chats.filter(call=>call.role.endsWith('토론') || call.role.endsWith('배심원'))) {
    assert.equal(call.facts.symbols.length,5);
    assert.ok(!call.facts.symbols.some(item=>item.symbol===urgent));
  }
  assert.deepEqual(chats.find(call=>call.role==='대안 시나리오').panel.argumentsForReview.map(row=>row.items.length),[5,5]);
  assert.equal(chats.find(call=>call.role==='판단 전용').facts.allowed[urgent],'buy');
  assert.equal(settings.caps,chats.length);
  assert.deepEqual(await scan(now),{state:'duplicate'});
});

test('skip-only scans publish ten routings without debate, jury or final trade calls',async t=>{
  const {settings,chats} = mockServices(t);
  settings.skip=true;
  assert.deepEqual(await scan(now),{state:'complete',decision:'hold'});
  const {snapshot} = await latest();
  assert.deepEqual(snapshot.panel,{debate:0,urgent:0,skip:10});
  assert.equal(snapshot.scans.find(stage=>stage.id==='debate').status,'skipped');
  assert.equal(snapshot.performance.pending,null);
  assert.equal(chats.length,5);
});

test('unverified news and inconsistent final actions cannot create orders',async t=>{
  const {settings} = mockServices(t);
  settings.rejectUrgent=true;
  assert.deepEqual(await scan(now),{state:'complete',decision:'watch'});
  const first = (await latest()).snapshot;
  assert.ok(!first.publication.orders.some(order=>order.symbol===urgent));
  settings.newsFailed=true;
  const next = new Date(now.getTime()+1800000);
  assert.deepEqual(await scan(next),{state:'complete',decision:'hold'});
  const last = (await latest()).snapshot;
  assert.deepEqual(last.panel,{debate:0,urgent:0,skip:10});
  assert.deepEqual(last.publication.orders,[]);
});

test('cron route rejects unsigned calls',async()=>{
  let status;
  const res={status(code){status=code;return this},json(payload){return payload}};
  assert.deepEqual(await scanRoute({method:'GET',headers:{}},res),{error:'Unauthorized'});
  assert.equal(status,401);
});

test('on a flat bar the selector can skip all follow-up calls',async t=>{
  const {chats,settings} = mockServices(t);
  await scan(now);
  assert.equal(chats.filter(call=>call.role==='전략 분석·복기').length,1);
  settings.skip=true;
  await scan(new Date(now.getTime()+30*60000));
  assert.equal(chats.filter(call=>call.role==='전략 분석·복기').length,1);
  const {snapshot}=await latest();
  assert.equal(snapshot.scans.find(stage=>stage.id==='strategy').status,'skipped');
});


test('strategy and sentiment each run once per New York day even with actionable scans',async t=>{
  const {chats} = mockServices(t);
  await scan(now);
  await scan(new Date(now.getTime()+30*60000));
  for (const role of ['전략 분석·복기','시장 심리 분석']) {
    assert.equal(chats.filter(call=>call.role===role).length,1);
  }
});


test('a failed opening debate stops the rebuttal and jury without blocking a separate urgent symbol',async t=>{
  const {settings,chats}=mockServices(t);
  settings.failRole='반대 토론';
  await scan(now);
  const {snapshot}=await latest();
  assert.equal(snapshot.scans.find(stage=>stage.id==='jury').status,'skipped');
  assert.deepEqual(snapshot.publication.orders.map(order=>order.symbol),[urgent]);
  assert.ok(!chats.some(call=>call.role==='대안 시나리오' || call.role.endsWith('배심원')));
});

test('missing required input stops triage before it consumes a model call',async t=>{
  const {settings,chats}=mockServices(t);
  settings.newsFailed=true;
  await scan(now);
  const {snapshot}=await latest();
  assert.equal(snapshot.scans.find(stage=>stage.id==='triage').status,'skipped');
  assert.ok(!chats.some(call=>call.role==='토론 선별'));
  assert.deepEqual(snapshot.publication.orders,[]);
});
