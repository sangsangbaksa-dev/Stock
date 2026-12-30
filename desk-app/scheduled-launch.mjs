// Windows 예약 작업은 서버가 시작됐다는 응답까지만 기다린다.
// 예약 작업의 IPC에는 키, 인증 URL, 계좌, 주문 정보가 오가지 않는다.
import {fork, spawn} from 'node:child_process';
import {appendFile, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';

export function startDesk(modulePath, args, timeout = 45000) {
  return new Promise(resolve => {
    const worker = fork(modulePath, args, {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, detached: true, execArgv: []
    });
    let done = false;
    const timer = setTimeout(() => finish('timeout'), timeout);
    function finish(status) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (worker.connected) worker.disconnect();
      worker.unref();
      resolve(status);
    }
    worker.once('message', msg => finish(msg?.ready === true ? (msg.reused ? 'reused' : 'started') : 'failed'));
    worker.once('error', () => finish('failed'));
    worker.once('exit', () => finish('failed'));
  });
}

function notice() {
  return new Promise(resolve => {
    const exe = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const script = fileURLToPath(new URL('../scripts/stock-alert.ps1', import.meta.url));
    const ps = spawn(exe, ['-NoProfile', '-NonInteractive', '-STA', '-File', script, '-Feed', 'startup', '-Startup'],
      {windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']});
    let out = '';
    const timer = setTimeout(() => { ps.stdout.destroy(); ps.unref(); resolve(false); }, 20000);
    ps.stdout.on('data', data => { out = (out + data).slice(-256); });
    ps.once('error', () => { clearTimeout(timer); resolve(false); });
    ps.once('close', code => { clearTimeout(timer); resolve(code === 0 && out.includes('Visible=True')); });
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.includes('--auto') || args.some(a => !['--auto','--scheduled','--no-window','--demo'].includes(a)))
    throw Error('invalid launcher options');
  const status = await startDesk(new URL('./server.mjs', import.meta.url), args);
  const ok = status === 'started' || status === 'reused';
  const recovery = args.includes('--scheduled');
  const demo = args.includes('--demo');
  const visible = ok && !args.includes('--no-window') && !demo && (!recovery || status === 'started')
    ? await notice() : null;
  if (!demo) {
    const dir = join(homedir(), '.market-desk-private', 'desk-app');
    await mkdir(dir, {recursive: true});
    await appendFile(join(dir, 'launch.jsonl'), JSON.stringify({
      at: new Date().toISOString(), recovery, status, visible
    }) + '\n', {mode: 0o600});
  }
  process.exitCode = !ok ? 1 : visible === false ? 2 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { process.exitCode = 1; });
