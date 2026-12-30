import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter, once} from 'node:events';
import {Writable} from 'node:stream';
import {createSnapshotStream} from '../desk-app/lib/snapshot-stream.js';

class ScreenResponse extends EventEmitter {
  frames = [];
  blocked = false;
  ended = 0;
  destroyed = false;
  write(text) {
    this.frames.push(text);
    return !this.blocked;
  }
  end() {
    this.ended++;
    this.writableEnded = true;
    this.emit('finish');
  }
  destroy() {
    this.destroyed = true;
    this.emit('close');
  }
}

function setup(t, screen) {
  const timers = new Set();
  const stream = createSnapshotStream(screen, {
    setTimer(fn, ms) {
      const timer = {fn, ms, unref() { this.unreferenced = true; }};
      timers.add(timer);
      return timer;
    },
    clearTimer(timer) { timers.delete(timer); }
  });
  t.after(() => {
    stream.close();
    assert.equal(stream.size(), 0);
    assert.equal(timers.size, 0);
  });
  return {...stream, timers};
}

test('연결마다 첫 응답에만 재접속 간격을 넣고 전송할 창들이 한 상태를 공유한다', t => {
  let reads = 0;
  const stream = setup(t, () => ({label: '첫 줄\n둘째 줄', n: ++reads}));
  const a = new ScreenResponse(), b = new ScreenResponse();
  stream.broadcast();
  assert.equal(reads, 0);
  assert.equal(stream.attach(a), true);
  assert.equal(stream.attach(a), true);
  assert.equal(stream.attach(b), true);
  assert.equal(stream.size(), 2);
  assert.deepEqual(a.frames, ['retry: 2000\n\ndata: {"label":"첫 줄\\n둘째 줄","n":1}\n\n']);
  assert.equal(b.frames.length, 1);
  stream.broadcast();
  assert.equal(reads, 3);
  assert.equal(a.frames[1], 'data: {"label":"첫 줄\\n둘째 줄","n":3}\n\n');
  assert.equal(a.frames[1], b.frames[1]);
  assert.equal(stream.timers.size, 0);
  a.emit('close');
  b.emit('finish');
  assert.equal(stream.size(), 0);
  assert.deepEqual(a.eventNames(), []);
  assert.deepEqual(b.eventNames(), []);
});

test('역압력이 걸리면 중간 상태 1만 건을 보관하지 않으며 drain에서 최신 상태만 한 번 만든다', t => {
  let reads = 0, value = 0;
  const stream = setup(t, () => { reads++; return {value}; });
  const res = new ScreenResponse();
  res.blocked = true;
  assert.equal(stream.attach(res), true);
  for (value = 1; value <= 10_000; value++) stream.broadcast();
  assert.equal(reads, 1);
  assert.equal(res.frames.length, 1);
  assert.equal(stream.timers.size, 1);
  assert.equal(res.listenerCount('drain'), 1);
  value = 17_893;
  res.emit('drain');
  assert.equal(reads, 2);
  assert.equal(res.frames[1], 'data: {"value":17893}\n\n');
  assert.equal(stream.timers.size, 1);
  res.emit('drain');
  assert.equal(reads, 2, '마지막 전송이 크더라도 변경 없이 재전송하지 않는다');
  assert.equal(stream.timers.size, 0);
  assert.equal(res.listenerCount('drain'), 0);
});

test('느린 창의 이전 제한 시간은 무시하고 15초간 멎은 연결만 종료한다', t => {
  let reads = 0;
  const stream = setup(t, () => ({n: ++reads}));
  const slow = new ScreenResponse(), fast = new ScreenResponse();
  slow.blocked = true;
  stream.attach(slow);
  stream.attach(fast);
  const [old] = stream.timers;
  stream.broadcast();
  slow.emit('drain');
  const [current] = stream.timers;
  assert.notEqual(old, current);
  assert.equal(current.ms, 15_000);
  assert.equal(current.unreferenced, true);
  old.fn();
  assert.equal(stream.size(), 2);
  stream.broadcast();
  const staleDrain = slow.listeners('drain')[0];
  current.fn();
  staleDrain();
  assert.equal(stream.size(), 1);
  assert.equal(slow.destroyed, true);
  assert.equal(slow.frames.length, 2);
  assert.deepEqual(slow.eventNames(), []);
  assert.equal(stream.timers.size, 0);
  stream.broadcast();
  assert.equal(fast.frames.length, 4);
  assert.equal(fast.destroyed, false);
});

test('상태 생성이나 직렬화에 실패하면 오류와 과거 상태를 보내지 않고 새 연결에서 다시 생성한다', t => {
  const cycle = {};
  cycle.self = cycle;
  for (const broken of [
    () => { throw Error('private'); }, () => Object.assign(Error('private'), {detail:'private'}),
    () => ({toJSON() { throw Error('private'); }}), () => ({n: 1n}), () => cycle,
    () => null, () => undefined, () => ['private'], () => 'private', async () => { throw Error('private'); }
  ]) {
    let screen = () => ({status:'before'});
    const stream = setup(t, () => screen());
    const a = new ScreenResponse(), b = new ScreenResponse();
    a.blocked = true;
    stream.attach(a);
    stream.attach(b);
    screen = broken;
    assert.doesNotThrow(stream.broadcast);
    assert.equal(stream.size(), 0);
    assert.equal(stream.timers.size, 0);
    for (const res of [a, b]) {
      assert.equal(res.destroyed, true);
      assert.equal(res.frames.length, 1);
      assert.doesNotMatch(res.frames[0], /private/);
      assert.deepEqual(res.eventNames(), []);
    }
    const failed = new ScreenResponse();
    assert.equal(stream.attach(failed), false);
    assert.deepEqual(failed.frames, []);
    screen = () => ({status:'after'});
    const fresh = new ScreenResponse();
    assert.equal(stream.attach(fresh), true);
    assert.deepEqual(fresh.frames, ['retry: 2000\n\ndata: {"status":"after"}\n\n']);
    stream.close();
  }
});

test('버퍼 해소 시 최신 상태를 만들 수 없어도 모든 스트림을 정리한다', t => {
  let ok = true;
  const stream = setup(t, () => ok ? {active: true} : null);
  const a = new ScreenResponse(), b = new ScreenResponse();
  a.blocked = true;
  stream.attach(a);
  stream.attach(b);
  stream.broadcast();
  ok = false;
  a.emit('drain');
  assert.equal(stream.size(), 0);
  assert.equal(stream.timers.size, 0);
  assert.equal(a.frames.length, 1);
  assert.equal(b.frames.length, 2);
  assert.ok(a.destroyed && b.destroyed);
});

test('개별 쓰기 예외와 비동기 응답 오류가 다른 창의 전송을 끊지 않는다', t => {
  const stream = setup(t, () => ({status:'ok'}));
  const broken = new ScreenResponse(), other = new ScreenResponse(), good = new ScreenResponse();
  stream.attach(broken);
  other.blocked = true;
  stream.attach(other);
  stream.attach(good);
  broken.write = () => { throw Error('private'); };
  stream.broadcast();
  assert.equal(broken.destroyed, true);
  assert.equal(stream.size(), 2);
  other.emit('error', Error('private'));
  assert.equal(other.destroyed, true);
  assert.equal(stream.timers.size, 0);
  assert.equal(stream.size(), 1);
  stream.broadcast();
  assert.equal(good.frames.length, 3);
  assert.doesNotMatch(JSON.stringify(good.frames), /private/);
});

test('쓰는 중 닫히거나 이미 종료된 응답에 타이머와 이벤트 리스너를 남기지 않는다', t => {
  const stream = setup(t, () => ({ready:true}));
  const gone = new ScreenResponse();
  gone.write = () => { gone.emit('close'); return false; };
  assert.equal(stream.attach(gone), false);
  assert.equal(stream.timers.size, 0);
  assert.deepEqual(gone.eventNames(), []);
  for (const flag of ['destroyed','closed','writableEnded','writableFinished']) {
    const res = new ScreenResponse();
    res.blocked = true;
    stream.attach(res);
    res[flag] = true;
    stream.broadcast();
    assert.equal(stream.size(), 0);
    assert.equal(stream.timers.size, 0);
    assert.deepEqual(res.eventNames(), []);
    assert.equal(stream.attach(res), false);
  }
});

test('종료 표시가 close 이벤트보다 먼저 도착해도 전송과 정리를 반복하지 않는다', t => {
  for (const endDuringWrite of [false, true]) {
    const a = new ScreenResponse(), b = new ScreenResponse();
    const stream = setup(t, () => ({ready: true}));
    stream.attach(a);
    stream.attach(b);
    const delayed = b.listeners('close')[0];
    const finish = () => { b.writableEnded = true; return false; };
    if (endDuringWrite) b.write = finish;
    else a.write = () => { finish(); return true; };
    stream.broadcast();
    delayed();
    assert.equal(stream.size(), 1);
    assert.deepEqual(b.eventNames(), []);
    assert.equal(b.frames.length, 1);
    assert.equal(stream.timers.size, 0);
    stream.close();
    assert.equal(stream.attach(b), false);
    assert.equal(b.ended, 0);
    assert.equal(a.ended, 1);
  }
});

test('앱 종료는 한 번만 수행하고 전송이 막힌 응답·늦은 이벤트·종료 예외를 격리한다', t => {
  const stream = setup(t, () => ({ready:true}));
  const waiting = new ScreenResponse(), normal = new ScreenResponse(), broken = new ScreenResponse();
  waiting.blocked = true;
  waiting.destroy = () => { throw Error('private'); };
  broken.end = () => { throw Error('private'); };
  stream.attach(waiting);
  stream.attach(normal);
  stream.attach(broken);
  const [timer] = stream.timers;
  const drain = waiting.listeners('drain')[0];
  stream.close();
  stream.close();
  stream.broadcast();
  timer.fn();
  drain();
  assert.equal(stream.size(), 0);
  assert.equal(waiting.ended, 1);
  assert.equal(normal.ended, 1);
  assert.equal(broken.destroyed, true);
  const late = new ScreenResponse();
  assert.equal(stream.attach(late), false);
  assert.equal(late.ended, 1);
  assert.deepEqual(late.frames, []);
});

test('상태 생성 중 중첩 송신 요청과 다른 창의 종료가 있어도 같은 상태를 중복 전송하지 않는다', t => {
  let reads = 0;
  const stream = setup(t, () => { stream.broadcast(); return {n: ++reads}; });
  const a = new ScreenResponse(), b = new ScreenResponse();
  stream.attach(a);
  stream.attach(b);
  a.write = () => { b.emit('close'); return true; };
  stream.broadcast();
  assert.equal(reads, 3);
  assert.equal(b.frames.length, 1);
  assert.equal(stream.size(), 1);
});

test('실제 Node Writable의 작은 버퍼에서도 최신 상태만 전송하며 drain 반복이 없다', {timeout: 3000}, async t => {
  let revision = 0, release;
  const stream = createSnapshotStream(() => ({revision}));
  const chunks = [];
  const response = new Writable({
    highWaterMark: 1,
    write(chunk, encoding, done) { chunks.push(chunk.toString()); release = done; }
  });
  t.after(() => stream.close());
  stream.attach(response);
  assert.equal(response.writableNeedDrain, true);
  for (revision = 1; revision <= 10; revision++) stream.broadcast();
  assert.equal(chunks.length, 1);
  const flush = async () => {
    const done = once(response, 'drain');
    release();
    await done;
  };
  await flush();
  assert.equal(chunks[1], 'data: {"revision":11}\n\n');
  await flush();
  assert.equal(chunks.length, 2);
  assert.equal(response.writableLength, 0);
  assert.equal(response.listenerCount('drain'), 0);
  stream.close();
  assert.equal(response.writableEnded, true);
});
