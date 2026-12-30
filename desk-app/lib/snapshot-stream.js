// 인증이 끝난 화면에만 전체 상태를 보낸다. 화면마다 미전송 상태를 쌓지 않는다.
const INITIAL = 'retry: 2000\n\n';
const DRAIN_MS = 15_000; // 화면의 무응답 판정(20초) 전에 멎은 연결을 정리한다.
const ended = res => res.destroyed || res.closed || res.writableEnded || res.writableFinished;

function finish(res, abort) {
  if (ended(res)) return;
  const destroy = abort && typeof res.destroy === 'function';
  try {
    if (destroy) res.destroy();
    else res.end();
  } catch {
    try {
      if (destroy) res.end();
      else res.destroy?.();
    } catch {}
  }
}

export function createSnapshotStream(screen, {setTimer = setTimeout, clearTimer = clearTimeout} = {}) {
  const clients = new Map();
  let closed = false, publishing = false;
  const active = client => clients.get(client.res) === client;

  function clearDrain(client) {
    const wait = client.wait;
    if (!wait) return;
    client.wait = null;
    client.res.off('drain', wait.drain);
    clearTimer(wait.timer);
  }

  function detach(client, reason) {
    if (!active(client)) return;
    const {res} = client, abort = reason === 'error' || !!client.wait;
    clients.delete(res);
    clearDrain(client);
    res.off('close', client.done);
    res.off('finish', client.done);
    if (reason !== 'ended') finish(res, abort);
    res.off('error', client.fail);
  }

  function waitForDrain(client) {
    // write(false)로 넘긴 내용은 이미 버퍼에 있다. 새 변경이 없으면 다시 보내지 않는다.
    const wait = {changed: false};
    client.wait = wait;
    wait.drain = () => {
      if (client.wait !== wait) return;
      clearDrain(client);
      if (wait.changed) publish([client]);
    };
    client.res.once('drain', wait.drain);
    wait.timer = setTimer(() => {
      if (client.wait === wait) detach(client, 'error');
    }, DRAIN_MS);
    wait.timer?.unref?.();
  }

  function send(client, frame) {
    if (!active(client)) return;
    if (ended(client.res)) return detach(client, 'ended');
    try {
      const writable = client.res.write(client.first ? INITIAL + frame : frame);
      client.first = false;
      if (ended(client.res)) detach(client, 'ended');
      else if (writable === false && active(client)) waitForDrain(client);
    } catch { detach(client, 'error'); }
  }

  function publish(targets) {
    if (closed || publishing || !clients.size) return;
    publishing = true;
    try {
      const ready = [];
      for (const client of targets) {
        if (ended(client.res)) detach(client, 'ended');
        else if (client.wait) client.wait.changed = true;
        else ready.push(client);
      }
      if (!ready.length) return;
      let json;
      try {
        const snapshot = screen();
        // 화면 생성은 동기식이다. 실수로 반환한 비동기 오류도 서버 밖으로 새지 않게 한다.
        if (snapshot instanceof Promise) snapshot.catch(() => {});
        else if (!(snapshot instanceof Error)) json = JSON.stringify(snapshot);
      } catch {}
      if (!json || json[0] !== '{') {
        // 모든 창이 공유하는 상태가 불명확하다. 이전 상태나 오류 본문을 보내지 않는다.
        for (const client of [...clients.values()]) detach(client, 'error');
        return;
      }
      const frame = 'data: ' + json + '\n\n';
      for (const client of ready) send(client, frame);
    } finally { publishing = false; }
  }

  function attach(res) {
    if (closed) { finish(res, false); return false; }
    if (ended(res)) return false;
    if (clients.has(res)) return true;
    const client = {res, first: true, wait: null};
    client.done = () => detach(client, 'ended');
    client.fail = () => detach(client, 'error');
    clients.set(res, client);
    res.on('close', client.done);
    res.on('finish', client.done);
    res.on('error', client.fail);
    publish([client]);
    return active(client);
  }

  function close() {
    closed = true;
    for (const client of [...clients.values()]) detach(client, 'shutdown');
  }
  return {attach, broadcast: () => publish(clients.values()), close, size: () => clients.size};
}
