// 설치된 Edge 를 headless 로 띄워 CDP 로 조작하는 최소 도우미. 새 패키지·다운로드 없음.
// 임시 프로필만 쓰며 사용자의 Edge 프로필과 패스키를 건드리지 않는다.
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

export async function edge({width = 1440, height = 900} = {}) {
  const exe = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)
    .map(base => join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(existsSync);
  if (!exe) throw Error('Edge not found');
  const profile = await mkdtemp(join(tmpdir(), 'stock-e2e-'));
  const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', `--window-size=${width},${height}`, 'about:blank'], {stdio: 'ignore'});
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await wait(150);
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(s => s.split('\n')[0]).catch(() => null);
  }
  if (!port) throw Error('Edge did not start');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
  let id = 0;
  const pending = new Map(), problems = [];
  socket.onmessage = ({data}) => {
    const message = JSON.parse(data);
    if (message.id) {
      const {done, fail} = pending.get(message.id);
      pending.delete(message.id);
      message.error ? fail(Error(message.error.message)) : done(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      problems.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      problems.push(message.params.entry.text);
    }
  };
  const send = (method, params = {}) => new Promise((done, fail) => {
    pending.set(++id, {done, fail});
    socket.send(JSON.stringify({id, method, params}));
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  const page = {
    send,
    problems,
    async size(w, h) {
      await send('Emulation.setDeviceMetricsOverride', {width: w, height: h, deviceScaleFactor: 1, mobile: w < 600});
    },
    async goto(url) {
      await send('Page.navigate', {url});
      await wait(600);
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true});
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    async until(expression, timeout = 10000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        if (await page.eval(expression).catch(() => false)) return;
        await wait(150);
      }
      throw Error('timeout waiting for ' + expression);
    },
    // 실제 마우스 클릭(사용자 동작으로 인정되어 WebAuthn 이 허용된다).
    async click(selector) {
      // 버튼이 멈춰 있고, 켜져 있고, 다른 요소에 가려지지 않았을 때만 누른다.
      const find = () => page.eval(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;
        e.scrollIntoView({block:'center',behavior:'instant'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
        const top=document.elementFromPoint(x,y);return {x,y,ok:!e.disabled&&!!top&&(e===top||e.contains(top)),by:top?.id||top?.className||''}})()`);
      let box = null, last = null;
      for (let i = 0; i < 60; i++) {
        box = await find();
        if (box?.ok && last?.ok && box.x === last.x && box.y === last.y) break;
        last = box;
        await wait(100);
      }
      if (box && !box.ok) throw Error('cannot click ' + selector + ' (covered or disabled: ' + box.by + ')');
      if (!box) throw Error('no element ' + selector);
      for (const type of ['mousePressed', 'mouseReleased'])
        await send('Input.dispatchMouseEvent', {type, x: box.x, y: box.y, button: 'left', clickCount: 1});
    },
    async virtualAuthenticator() {
      await send('WebAuthn.enable');
      await send('WebAuthn.addVirtualAuthenticator', {options: {protocol: 'ctap2', transport: 'internal',
        hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true}});
    },
    async shot(file) {
      const {data} = await send('Page.captureScreenshot', {format: 'png'});
      await writeFile(file, Buffer.from(data, 'base64'));
    },
    async close() {
      await send('Browser.close').catch(() => {});
      socket.close();
      child.kill();
      await wait(500);
      await rm(profile, {recursive: true, force: true}).catch(() => {});
    },
  };
  return page;
}
