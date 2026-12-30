// 감시 일봉 비교는 별도의 JS 실행 스레드에서만 진행한다.
// 화면용 숫자를 계산하는 동안 서버의 정지·인증·시세 처리 루프를 점유하지 않는다.
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';

const unavailable = () => ({status: 'unavailable', reason: '감시 종목 비교를 완료하지 못했습니다.'});

if (!isMainThread && workerData?.kind === 'portfolio-study') {
  try {
    const {portfolioStudy} = await import('./portfolio-study.js');
    parentPort.postMessage(portfolioStudy(workerData.input));
  } catch {
    parentPort.postMessage(unavailable());
  }
}

export function runPortfolioStudy({archive, symbols, today, synthetic}, {
  signal, WorkerImpl = Worker, timeoutMs = 15000
} = {}) {
  if (signal?.aborted || !Array.isArray(symbols) || !symbols.length || symbols.length > 12 ||
      new Set(symbols).size !== symbols.length)
    return Promise.resolve(unavailable());
  return new Promise(resolve => {
    let task, timer, done = false;
    const abort = () => finish(unavailable());
    function finish(result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      // 다음 연구가 곧바로 시작돼도 정상 종료 중인 스레드가 불필요하게 겹치지 않게 한다.
      if (!task) return resolve(result);
      const grace = setTimeout(() => resolve(result), 250);
      const stopped = () => { clearTimeout(grace); resolve(result); };
      try { Promise.resolve(task.terminate()).then(stopped, stopped); } catch { stopped(); }
    }
    try {
      const series = {};
      for (const code of symbols) {
        const bars = archive.get(code);
        if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !Array.isArray(bars) || bars.length > 400) return abort();
        series[code] = bars.filter(b => b.date < today).map(({date, open, close, volume}) => ({date, open, close, volume}));
      }
      task = new WorkerImpl(new URL(import.meta.url), {
        workerData: {kind: 'portfolio-study', input: {series, today, synthetic: synthetic === true}},
        env: {}, execArgv: [], resourceLimits: {maxOldGenerationSizeMb: 128}
      });
      task.once('message', result => finish(['ok', 'insufficient', 'unavailable'].includes(result?.status)
        ? result : unavailable()));
      task.once('error', abort);
      task.once('exit', abort);
      signal?.addEventListener('abort', abort, {once: true});
      timer = setTimeout(abort, timeoutMs);
      if (signal?.aborted) abort();
    } catch { abort(); }
  });
}
