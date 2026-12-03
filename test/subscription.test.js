import test from 'node:test';
import assert from 'node:assert/strict';
import {assertSubscription,cliPromptArgs,parseCliReply,subscriptionEnv} from '../lib/claude-subscription.js';
import {reviewPacket,noDecision} from '../lib/subscription-review.js';
import {validateResult} from '../scripts/desktop-check.mjs';
import {desktopState} from '../public/desktop.js';
import {defaultSymbols} from '../lib/performance.js';

const checkedAt='2026-12-01T15:02:00Z', quoteAt='2026-12-01T15:00:00Z';
const symbols=defaultSymbols;
const primary=symbols[0], urgent=symbols[1];
function packet(mode='full') {
  return {mode,review:mode==='full'?[...symbols]:mode==='urgent'?[urgent]:[],
    facts:symbols.map(symbol=>({symbol,news:[]})),daily:symbols.map(symbol=>({symbol,sessions:50})),
    draft:{version:1,state:'complete',checkedAt,nextAt:null,rows:symbols.map(symbol=>({
      symbol,quoteAt,currentBps:800,route:symbol===urgent?'urgent':'skip',sources:[],
      ...(symbol===urgent?{trigger:'price'}:{})
    }))}};
}
const cli=async (model,input)=> {
  if (input.task.startsWith('Select')) return [{symbol:primary,forNote:'상승 근거',againstNote:'반대 근거'}];
  if (input.task.includes('독립 평가')) return [{symbol:primary,action:'sell',note:'위험 확대',origins:['iex:'+primary]}];
  if (input.task.startsWith('Independently')) return [{symbol:urgent,action:'hold',note:'근거 부족'}];
  return [{symbol:primary,targetBps:700,reason:'위험 확대',invalidate:'직전 고가 회복'}];
};

test('subscription auth allowlist drops API, gateway and market credentials',()=>{
  assert.deepEqual(subscriptionEnv({PATH:'/usr/bin',UserProfile:'C:/Users/demo',
    ANTHROPIC_API_KEY:'token',ANTHROPIC_AUTH_TOKEN:'token',CLAUDE_CODE_OAUTH_TOKEN:'token',
    ALPACA_KEY:'token',ANTHROPIC_BASE_URL:'url',CLAUDE_CODE_USE_BEDROCK:'1'}),{PATH:'/usr/bin',UserProfile:'C:/Users/demo'});
  assert.doesNotThrow(()=>assertSubscription({loggedIn:true,authMethod:'claude.ai',apiProvider:'firstParty'}));
  for (const authMethod of ['api_key','api_key_helper','oauth_token','third_party','none']) {
    assert.throws(()=>assertSubscription({loggedIn:true,authMethod}),/구독 계정/);
  }
  assert.throws(()=>assertSubscription({loggedIn:true,authMethod:'claude.ai',loginExpiresAt:'2020-01-01'}),/만료/);
  const flags=cliPromptArgs('claude-opus-5-5');
  assert.ok(flags.includes('-p') && flags.includes('--safe-mode') && !flags.includes('--bare'));
  assert.equal(flags[flags.indexOf('--tools')+1],'');
  assert.throws(()=>cliPromptArgs('--dangerously-skip-permissions'));
  assert.deepEqual(parseCliReply(JSON.stringify({type:'result',subtype:'success',is_error:false,result:'[]'})),[]);
  assert.throws(()=>parseCliReply(JSON.stringify({type:'result',subtype:'error',is_error:true,result:'[]'})));
});

test('quiet slot does not start Claude; urgent hold bypasses triage and jury',async()=>{
  const client={verify(){throw Error('must not start');}};
  assert.equal((await reviewPacket(packet('data'),client,validateResult)).state,'complete');
  let calls=0;
  const result=await reviewPacket(packet('urgent'),{verify(){},ask(model,input){
    calls++;
    assert.match(input.task,/Independently/);
    return cli(model,input);
  }},validateResult);
  assert.equal(calls,1);
  assert.equal(desktopState(result).snapshot.decision,'hold');
});

test('review round uses separate juries and produces dashboard-compatible result',async()=>{
  const calls=[];
  const result=await reviewPacket(packet(),{verify(){},ask(model,input){
    calls.push({model,input});
    return cli(model,input);
  }},validateResult);
  assert.equal(calls.length,6);
  assert.equal(calls.filter(({input})=>input.task.includes('독립 평가')).length,3);
  assert.equal(desktopState(result).snapshot.publication.routing[0].verdict.action,'sell');
  assert.equal(result.rows[0].targetBps,700);
});

test('invalid model changes fail; quota errors can be imported without a verdict',async()=>{
  const source=packet();
  await assert.rejects(reviewPacket(source,{verify(){},ask(model,input){
    return input.task.startsWith('Decide') ? [{symbol:primary,targetBps:900,reason:'x',invalidate:'y'}] : cli(model,input);
  }},validateResult),/허용된 방향/);
  const limit=Error('rate limit');
  await assert.rejects(reviewPacket(source,{verify(){throw limit;},ask(){throw Error('must not call');}},validateResult),limit);
  assert.equal(desktopState(noDecision(source,'한도')).snapshot.decision,'hold');
  assert.ok(!source.draft.rows.some(row=>Object.hasOwn(row,'targetBps')));
});
