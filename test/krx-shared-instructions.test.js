import test from 'node:test';
import assert from 'node:assert/strict';
import {createKrxInstructionReader,effectiveKrxInstruction} from '../lib/krx-shared-instructions.js';
import {subscriptionEnv} from '../lib/claude-subscription.js';
const now=()=>new Date('2026-12-06T09:00:00Z');
const token='md_reader_'+('a'.repeat(43));
const env={KRX_SHARED_COMMAND_ENABLED:'true',MARKET_DESK_COMMAND_READER_TOKEN:token};
const valid={role:'reader',command:{version:1,mode:'urgent-only',untilDate:'2026-12-06',note:'검토만'},
  expired:false,effectiveMode:'urgent-only',revision:'"rev-1"',updatedAt:'2026-12-06T08:57:00Z'};
const asResponse=data=>Response.json(data);

test('paired read-only transport uses fixed endpoint, never tool or child credential',async()=>{
  assert.equal(createKrxInstructionReader({env:{}}),null);
  assert.deepEqual(subscriptionEnv({...env,PATH:'native fixture'}),{PATH:'native fixture'});
  const reader=createKrxInstructionReader({env,fetcher:async(url,opt)=>{
    assert.equal(url,'https://stock-market-desk-phi.vercel.app/api/operator-command');
    assert.deepEqual(Object.keys(opt.headers).sort(),['Accept','Authorization']);
    assert.equal(opt.headers.Authorization,'Bearer '+token);
    assert.equal(opt.method,'GET');assert.equal(opt.cache,'no-store');
    assert.equal(opt.redirect,'error');assert.equal(opt.credentials,'omit');assert.equal(opt.body,undefined);
    return asResponse(valid);
  }});
  assert.deepEqual(await reader(now),{authority:'verified',revision:'"rev-1"',mode:'urgent-only',note:'검토만',expired:false});
});

test('opted-in failures do not let a stale or tampered response dispatch',async()=>{
  let transmitted=0;
  const absent=createKrxInstructionReader({env:{KRX_SHARED_COMMAND_ENABLED:'true'},fetcher:()=>{transmitted++}});
  assert.equal((await absent(now)).mode,'observe-only');
  assert.equal(transmitted,0);
  for(const value of [
    {...valid,effectiveMode:'normal'},{...valid,role:'owner'},{...valid,revision:'../safe'},
    {...valid,command:{...valid.command,untilDate:'2026-12-05'}},{...valid,command:{...valid.command,shell:'noop'}},
    {unexpected:'x'.repeat(9000)},
  ]){
    const reader=createKrxInstructionReader({env,fetcher:async()=>asResponse(value)});
    assert.equal((await reader(now)).authority,'unavailable');
  }
  const denied=createKrxInstructionReader({env,fetcher:async()=>{throw Error('secret text ignored');}});
  assert.equal((await denied(now)).mode,'observe-only');
});

test('shared policy can tighten but cannot override an installed local restriction',()=>{
  const local={mode:'observe-only',note:'로컬',reason:'로컬 규칙만'};
  const verified={authority:'verified',mode:'urgent-only',note:'웹',revision:'rev'};
  assert.equal(effectiveKrxInstruction(local,verified).mode,'observe-only');
  assert.equal(effectiveKrxInstruction({...local,mode:'normal'},verified).mode,'urgent-only');
  assert.equal(effectiveKrxInstruction(local,null),local);
});

test('a genuinely empty shared store is compatible with the local policy',async()=>{
  const data={role:'reader',command:null,updatedAt:null,revision:'empty',expired:false,effectiveMode:'normal'};
  const reader=createKrxInstructionReader({env,fetcher:async()=>asResponse(data)});
  assert.deepEqual(await reader(now),{authority:'verified',revision:'empty',mode:'normal',note:'',expired:false});
});
