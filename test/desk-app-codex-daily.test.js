import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {slot,rotate} from '../desk-app/codex-daily.mjs';

const t=Date.parse('2026-12-29T22:36:30+09:00'),day=86400000;
test('한국 시각 지정 분 밖, 24시간 미달, 발급 시각 누락 거부',()=>{
  for(const at of [t-31000,t+30000,t+3600000])assert.equal(slot(at,t-day),null);
  assert.equal(slot(t,t-day+35000),null);
  assert.equal(slot(t,undefined),null);
  assert.equal(slot(t,t-day+500).at,t+500);
});
for(const fail of [false,true])test('동시 요청과 재시도 차단 · 응답 실패 '+fail,async()=>{
  const dir=await mkdtemp(join(tmpdir(),'desk-fake-renew-'));
  const file=join(dir,'token.json'),config={appKey:'test',appSecret:'fake'};
  const id=createHash('sha256').update('test\nfake').digest('hex').slice(0,24);
  await writeFile(file,JSON.stringify({id,v:1,attemptAt:t-day,until:t-1,token:'old'}));
  let n=0;
  const opts={config,dir,now:()=>t,send:async(url,init)=>{
    n++;assert.equal(url,'https://openapi.koreainvestment.com:9443/oauth2/tokenP');
    assert.equal(init.redirect,'error');assert.equal(init.method,'POST');
    if(fail)throw Error();
    return Response.json({access_token:'fresh',token_type:'Bearer',expires_in:86400,access_token_token_expired:'2026-12-30 22:36:30'});
  }};
  await Promise.allSettled([rotate(opts),rotate(opts)]);
  await Promise.allSettled([rotate(opts)]);
  assert.equal(n,1);
  assert.equal(JSON.parse(await readFile(file)).token,fail?'old':'fresh');
});
