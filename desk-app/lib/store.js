// 앱 전용 상태 폴더의 JSON 저장. 임시 파일 → flush → rename 으로만 바꾼다.
import {mkdir, readFile, writeFile, rename, rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {createHash, randomUUID} from 'node:crypto';
import {join, resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

export async function writeAtomic(file, text) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, text, {flag: 'wx', flush: true, mode: 0o600});
    for (let attempt = 0; ; attempt++) {
      try { await rename(temporary, file); return; }
      catch (error) {
        // Windows 에서 백신·색인기가 잠깐 잡고 있을 수 있다. 파일 교체만 다시 한다.
        if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        await wait(40 * (attempt + 1));
      }
    }
  } finally {
    await rm(temporary, {force: true}).catch(() => {});
  }
}

// 같은 상태 폴더를 쓰는 프로세스는 하나뿐이어야 한다. 이름 있는 파이프는 프로세스가 죽으면 저절로 풀린다.
function acquire(root) {
  if (process.platform !== 'win32') return Promise.resolve({close() {}});
  const name = '\\\\.\\pipe\\stock-desk-' +
    createHash('sha256').update(resolve(root).toLowerCase()).digest('hex').slice(0, 24);
  return new Promise(done => {
    const server = createServer(socket => socket.destroy());
    server.once('error', () => done(null));
    server.listen(name, () => { server.unref(); done(server); });
  });
}

export async function createStore(root) {
  await mkdir(root, {recursive: true, mode: 0o700});
  let lock = await acquire(root);
  const chains = new Map();
  return {
    get owner() { return !!lock; },
    async read(name) {
      let raw;
      try { raw = await readFile(join(root, name), 'utf8'); }
      catch (error) { return {status: error.code === 'ENOENT' ? 'missing' : 'damaged'}; }
      try {
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object') return {status: 'damaged'};
        return {status: 'ok', data};
      } catch { return {status: 'damaged'}; }
    },
    write(name, data) {
      if (!lock) return Promise.reject(Error('state folder is owned by another process'));
      const text = JSON.stringify(data);
      const next = (chains.get(name) ?? Promise.resolve()).catch(() => {})
        .then(() => writeAtomic(join(root, name), text));
      chains.set(name, next);
      return next;
    },
    async flush() {
      await Promise.allSettled([...chains.values()]);
    },
    async close() {
      await this.flush();
      const held = lock;
      lock = null;
      if (held) await new Promise(done => { held.close(() => done()); if (!held.listening) done(); });
    }
  };
}
