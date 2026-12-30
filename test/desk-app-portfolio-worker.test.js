import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {runPortfolioStudy} from '../desk-app/lib/portfolio-worker.js';

const dates = ['2026-12-28','2026-12-29','2026-12-30'];
const fixture = {
  archive: new Map([['123456', dates.map(date => ({date, open: 1000, close: 1002, volume: 100, extra: '삭제 대상'}))]]),
  symbols: ['123456'], today: '2026-12-29', synthetic: true
};

test('연구 스레드는 선택한 표본의 완료 일봉 필드만 받고 부모의 실행 옵션·환경을 상속하지 않는다', async () => {
  let sent, stopped = 0;
  class Task extends EventEmitter {
    constructor(url, options) {
      super();
      sent = options;
      queueMicrotask(() => this.emit('message', {status:'ok', rows:[]}));
    }
    async terminate() { stopped++; }
  }
  const result = await runPortfolioStudy(fixture, {WorkerImpl: Task});
  assert.equal(result.status, 'ok');
  assert.deepEqual(sent.env, {});
  assert.deepEqual(sent.execArgv, []);
  assert.deepEqual(sent.workerData.input, {
    today: '2026-12-29', synthetic: true,
    series: {'123456': [{date: '2026-12-28', open: 1000, close: 1002, volume: 100}]}
  });
  assert.equal(stopped, 1);
});

test('손상·중단·시간 초과 시 종목 비교만 비활성화하고 실패 원문과 뒤늦은 답을 무시한다', async () => {
  for (const fault of ['timeout', 'abort', 'error', 'bad', 'exit', 'pre', 'spawn']) {
    const cancel = new AbortController();
    let started = 0, stopped = 0;
    if (fault === 'pre') cancel.abort();
    class Task extends EventEmitter {
      constructor() {
        super();
        started++;
        if (fault === 'spawn') throw Error('비공개 진단');
        queueMicrotask(() => {
          if (fault === 'abort') cancel.abort();
          if (fault === 'error') this.emit('error', Error('비공개 진단'));
          if (fault === 'bad') this.emit('message', {data:'비공개 진단'});
          if (fault === 'exit') this.emit('exit', 1);
          if (fault !== 'timeout') this.emit('message', {status: 'ok'});
        });
      }
      async terminate() { stopped++; }
    }
    const result = await runPortfolioStudy(fixture, {signal: cancel.signal, WorkerImpl: Task, timeoutMs: 10});
    assert.equal(result.status, 'unavailable', fault);
    assert.doesNotMatch(JSON.stringify(result), /비공개/);
    assert.equal(started, fault === 'pre' ? 0 : 1);
    assert.equal(stopped, ['pre','spawn'].includes(fault) ? 0 : 1);
  }
});

test('감시 표본·입력 길이 범위를 벗어나면 작업을 생성하지 않는다', async () => {
  let started = false;
  class Task { constructor() { started = true; } }
  for (const options of [
    {symbols: Array(13).fill('123456')}, {symbols: []}, {symbols: ['잘못된 코드']},
    {symbols: ['123456','123456']}, {symbols: [123456]},
    {archive: new Map([['123456', Array(401).fill({})]])}, {archive: new Map()}
  ]) {
    const result = await runPortfolioStudy({...fixture, ...options}, {WorkerImpl: Task});
    assert.equal(result.status, 'unavailable');
  }
  assert.equal(started, false);
});

test('정상·중단 시 스레드를 먼저 회수하고 종료 응답이 끊기면 대기 상한을 지킨다', async () => {
  for (const mode of ['complete','abort','stuck']) {
    const cancel = new AbortController();
    let finished = false;
    class Task extends EventEmitter {
      constructor() {
        super();
        queueMicrotask(() => mode === 'complete' ? this.emit('message', {status:'ok'}) : cancel.abort());
      }
      async terminate() {
        if (mode === 'stuck') return new Promise(() => {});
        await new Promise(done => setImmediate(done));
        finished = true;
      }
    }
    const result = await runPortfolioStudy(fixture, {signal: cancel.signal, WorkerImpl: Task});
    assert.equal(result.status, mode === 'complete' ? 'ok' : 'unavailable');
    assert.equal(finished, mode !== 'stuck');
  }
});
