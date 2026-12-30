import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {writeFileSync} from 'node:fs';
import {astraReview} from '../desk-app/lib/astra.js';

const rows = [{id: 1, held: false, eligible: true, dayBps: 1, weekBps: 1, monthBps: 1, fromHighBps: 0, volumeRatioPct: 100}];
const fake = steps => {
  const calls = [];
  const spawnImpl = (exe, args) => {
    const step = steps[calls.length];
    calls.push(args);
    const child = Object.assign(new EventEmitter(), {stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() {}});
    setImmediate(() => {
      if (step.writes ?? !step.status) writeFileSync(args[args.indexOf('--output-last-message') + 1],
        JSON.stringify({decisions: [{id:1,action: 'hold', reason: '근거가 엇갈립니다.'}]}));
      child.stderr.emit('data', step.log);
      child.emit('close', step.status);
    });
    return child;
  };
  return {spawnImpl, calls};
};
const good = {status: 0, log: 'model: gpt-6.3-astra\n'};

test('사용량 경고는 추가 시도를 줄이고 일반 시세 백분율은 경고로 해석하지 않는다',async()=>{
  const seen=[];
  for(const [status,log,expected] of [[0,'10% remaining','low'],[0,'11% remaining',null],
    [0,'8% 상승',null],[1,'5% left','low'],[1,'quota exceeded','exhausted']]){
    const f=fake([{status,log:good.log+log}]);
    const result=astraReview(rows,{...f,onBudget:level=>seen.push(level)});
    if(status)await assert.rejects(result); else await result;
    assert.equal(f.calls.length,1);
    assert.equal(seen.shift()??null,expected);
  }
});

test('실패한 첫 시도의 출력이 남아도 재시도에서 새 답이 없으면 사용하지 않는다', async () => {
  const f = fake([{status: 1, log: 'disconnected', writes: true}, {...good, writes: false}]);
  await assert.rejects(astraReview(rows, f), /응답을 읽지/);
  const files = f.calls.map(args => args[args.indexOf('--output-last-message') + 1]);
  assert.equal(new Set(files).size, 2);
});

test('이미 중단된 회차에서는 모델을 시작하거나 재시도하지 않는다', async () => {
  const f = fake([good]);
  await assert.rejects(astraReview(rows, {...f, signal: AbortSignal.abort()}), /중단/);
  assert.equal(f.calls.length, 0);
});

test('일시 오류는 한 번만 다시 시도한다', async () => {
  const once = fake([{status: 1, log: 'stream disconnected'}, good]);
  assert.equal((await astraReview(rows, once))[0].action, 'hold');
  assert.equal(once.calls.length, 2);
  const twice = fake([{status: 1, log: 'x'}, {status: 1, log: 'x'}, good]);
  await assert.rejects(astraReview(rows, twice), /두 번 실패/);
  assert.equal(twice.calls.length, 2);
});

test('사용량 소진과 로그아웃은 이유를 알리고 반복하지 않는다', async () => {
  for (const [log, message] of [["You've hit your usage limit.", /사용량을 모두 써서/], ['Not logged in', /로그인이 풀렸습니다/]]) {
    const f = fake([{status: 1, log}, good]);
    await assert.rejects(astraReview(rows, f), message);
    assert.equal(f.calls.length, 1);
  }
});
