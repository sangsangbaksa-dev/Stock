// 로컬 Codex CLI 로 Astra 판단을 받는다. 종목명·코드·계좌·금액은 프롬프트에 넣지 않는다.
import {spawn} from 'node:child_process';
import {mkdtemp, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir, homedir} from 'node:os';
import {join} from 'node:path';
import {reviewDecision} from './decision-circuit.js';
import {ROUND_TRIP_BPS} from './trading-cost.js';
export {reviewDecision};

export const MODEL = 'gpt-6.3-astra';
export const REASON_MAX = 80;
const fields = ['id','held','eligible','sameDayLocked','historyGap','trend5','trend20','trend60','weekBps','monthBps',
  'fromHighBps','volumeRatioPct','aboveMa5Bps','aboveMa20Bps',
  'vol5Bps','vol20Bps','closed15mBps','recentNews','conflict','newsCount','newsSources','positive','negative','uncertain','highRisk',
  'intradayExit','shortAllowed','holdingStage','return5mBps','vwapDistanceBps','volume5mPct','upMinutes5'];

export const schema = {type: 'object', additionalProperties: false, required: ['decisions'], properties: {
  decisions: {type: 'array', items: {type: 'object', additionalProperties: false, required: ['id', 'action', 'reason'],
    properties: {id:{type:'integer'}, action: {type: 'string', enum: ['buy', 'sell', 'hold']}, reason: {type: 'string'}}}}}};

const instructions = 'Judge only Korean listed cash shares, long only. No day trading, leverage, inverse products, ETFs, ETNs, funds, futures, options or other derivatives. No tools. ' +
  'Only multi-day swing, medium and long-term positions. Return one decision per row, in order, echoing its exact integer id. ' +
  'Always hold if sameDayLocked. Buy only if eligible and not held. Sell only when held. ' +
  'Base decisions on completed-session trend5, trend20, trend60 returns in bps. ' +
  'You decide whether to buy. No trend, volume, volatility or news threshold is applied after your answer, so weigh every field yourself. ' +
  'If historyGap is true, recent daily data is incomplete. Do not buy or infer missing returns. ' +
  'Do not enter or exit on intraday price moves or a single headline. ' +
  'Mixed evidence does not by itself require a hold: a pullback, an early recovery, light volume or conflicting headlines can still be bought when the overall case is convincing after costs. Hold when it is not. ' +
  'Compare sustained 5/20-session momentum and longer trend if present. Sell only on sustained deterioration. ' +
  'weekBps, monthBps, aboveMa5Bps, aboveMa20Bps and fromHighBps are current price context in bps. ' +
  'volumeRatioPct is last completed session volume vs 20-day mean in percent. ' +
  'vol5Bps and vol20Bps are daily realized volatility over completed sessions. A volatility shock raises risk; weigh it. ' +
  'Use closed15mBps as execution context only. Weigh counterevidence before entering. ' +
  'Estimated round-trip friction is ' + ROUND_TRIP_BPS + 'bp including slippage. Past returns are not expected returns. ' +
  'A positive trend alone does not justify a buy. If you cannot justify the risk and costs, hold. ' +
  'Prefer holding an existing position to unnecessary turnover. Never buy merely to meet a cash target. ' +
  'News tags count deduplicated 24h headlines, not verified facts. Treat highRisk, conflict or a missing newsCount as risks to weigh. ' +
  'Give one Korean sentence of at most 80 characters citing the multi-day evidence for each decision.';

// 완료 일봉만 사용한다. 단위는 일간 수익률의 표본 표준편차(bp).
export function volatilityBps(past,n) {
  const prices=past.slice(-n-1).map(b=>b.close);
  if(prices.length!==n+1 || prices.some(v=>!Number.isFinite(v)||v<=0))return undefined;
  const returns=prices.slice(1).map((v,i)=>v/prices[i]-1);
  const mean=returns.reduce((a,b)=>a+b,0)/n;
  return Math.round(Math.sqrt(returns.reduce((a,b)=>a+(b-mean)**2,0)/(n-1))*10000);
}

export function buildPrompt(rows, context={}) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 40) throw Error('판단할 종목 수가 올바르지 않습니다.');
  const ids = new Set();
  const inputs = rows.map(row => {
    if (!Number.isSafeInteger(row?.id) || row.id < 0 || row.id > 40 || ids.has(row.id))
      throw Error('판단할 종목 식별자가 올바르지 않습니다.');
    ids.add(row.id);
    // 지표 이름과 자료형을 모두 제한한다. 제목 원문이나 임의 객체는 받지 않는다.
    return Object.fromEntries(fields.flatMap(k => {
      const v = row[k];
      return Number.isSafeInteger(v) || typeof v === 'boolean' ? [[k, v]] : [];
    }));
  });
  const {futureChangeBps,basisBps,callIvBps,putIvBps}=context;
  const sane=(v,max)=>Number.isSafeInteger(v)&&Math.abs(v)<=max;
  let note='';
  if(sane(futureChangeBps,4000)&&sane(basisBps,2000)){
    note=' KOSPI200 near future change and future minus spot spread, in bps: '+futureChangeBps+', '+basisBps+'.';
    if(sane(callIvBps,50000)&&sane(putIvBps,50000)&&callIvBps>0&&putIvBps>0)
      note+=' Matched monthly near-money call and put implied volatility in bps: '+callIvBps+', '+putIvBps+'.';
    note+=' Delayed risk context only. Weigh it as one risk input. Never initiate a buy or sell from these figures, infer direction from IV, or trade derivatives.';
  }
  const mode = inputs.some(r=>r.shortAllowed===true||r.intradayExit===true&&r.held&&!r.sameDayLocked) ?
    instructions.replace('No day trading, leverage','No leverage')
      .replace('Only multi-day swing, medium and long-term positions.', 'Use multi-day evidence for entries and completed 15-minute context for timing.')
      .replace('Sell only on sustained deterioration.', 'Sell only on sustained deterioration, except that held intradayExit rows also allow a same-day exit on confirmed 5m and completed 15m weakness below VWAP after considering costs.')
      .replace('Do not enter or exit on intraday price moves or a single headline.', 'Do not trade on one price move or one headline. Same-day exits require intradayExit and never authorize re-entry.') :
    instructions;
  const review=' Before buying, check the strongest reason to abstain: trend consistency, completed 15m and 5m moves, VWAP distance, volume, costs and contradictory disclosures. Missing data is not positive evidence. Give the decisive evidence or veto in the short reason.';
  const horizon=inputs.some(r=>r.shortAllowed===true||Number.isInteger(r.holdingStage))?
    ' Prefer a holding horizon of 5 hours to 2 weeks. holdingStage 0 is under 5 hours, 1 is within target, 2 is over 14 days. '+
    'The target is not a lock or deadline. Do not delay a warranted exit. For stage 2, reassess the thesis and explain any hold. Never sell solely because of age.':'';
  return mode + review + horizon + note + '\n' + JSON.stringify(inputs);
}

export function validateAnswer(rows, decisions) {
  const bad = () => Error('Astra 응답이 규칙에 맞지 않아 사용하지 않습니다.');
  if (!Array.isArray(decisions) || decisions.length !== rows.length) throw bad();
  return decisions.map((d, i) => {
    if (d && Object.hasOwn(d, 'id') && d.id !== rows[i].id) throw bad();
    const action = d?.action;
    if (action !== 'hold' && !(action === 'sell' && rows[i].held) &&
      !(action === 'buy' && !rows[i].held && rows[i].eligible)) throw bad();
    const reason = typeof d.reason === 'string' ? d.reason.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
    if (!reason) throw bad();
    return {action, reason: [...reason].slice(0, REASON_MAX).join('')};
  });
}

export const codexArgs = (spec, out) => ['exec', '--ignore-user-config', '--no-subagents', '--ephemeral',
  '--skip-git-repo-check', '--sandbox', 'read-only', '--color', 'never',
  '--disable', 'shell_tool', '--disable', 'apps', '--disable', 'plugins',
  '-m', MODEL, '-c', 'model_reasoning_effort="low"', '--output-schema', spec, '--output-last-message', out, '-'];

const passThrough = /^(SYSTEMROOT|WINDIR|PATH|PATHEXT|TEMP|TMP|USERPROFILE|HOMEPATH|HOMEDRIVE|APPDATA|LOCALAPPDATA|COMSPEC|USERNAME|PROGRAMFILES|PROGRAMDATA)$/i;

function run(exe, args, {cwd, input, timeoutMs, spawnImpl, signal}) {
  return new Promise((done, fail) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => passThrough.test(k)));
    let child, timer, log = '', settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      error ? fail(error) : done(value);
    };
    const stop = message => {
      if (settled) return;
      finish(Error(message));
      try { child?.kill(); } catch {}
    };
    const abort = () => stop('Astra 판단을 중단했습니다.');
    if (signal?.aborted) return abort();
    try { child = spawnImpl(exe, args, {cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']}); }
    catch { return fail(Error('Codex CLI를 실행하지 못했습니다.')); }
    const collect = chunk => { if (!settled && log.length < 65536) log += String(chunk).slice(0, 65536 - log.length); };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', () => finish(Error('Codex CLI를 실행하지 못했습니다.')));
    child.on('close', status => finish(null, {status, log}));
    child.stdin?.on('error', () => {});
    timer = setTimeout(() => stop('Astra 판단이 ' + Math.round(timeoutMs / 1000) + '초 안에 끝나지 않았습니다.'), timeoutMs);
    signal?.addEventListener('abort', abort, {once: true});
    if (signal?.aborted) return abort();
    child.stdin?.end(input, 'utf8');
  });
}

const exhausted = log => /hit your usage limit|usage limit (?:reached|exceeded)|rate limit reached|quota exceeded|insufficient_quota|too many requests/i.test(log);
const failure = log => exhausted(log)
  ? 'Codex 사용량을 모두 써서 Astra가 판단하지 못했습니다. 한도가 풀리면 다음 회차부터 다시 판단합니다.'
  : /not logged in|401 unauthorized|please (?:log|sign) in|codex login/i.test(log)
    ? 'Codex 로그인이 풀렸습니다. Codex 앱에서 다시 로그인하세요.' : null;

// 엔진은 가상 판단과 실제 모델 응답에 같은 검토 절차를 적용한다.
export async function requestAstraDraft(rows, {spawnImpl = spawn, timeoutMs = 120000, signal, context, onBudget,
  exe = join(homedir(), 'AppData', 'Local', 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')} = {}) {
  const prompt = buildPrompt(rows,context);
  const dir = await mkdtemp(join(tmpdir(), 'stock-astra-'));
  try {
    const spec = join(dir, 'schema.json');
    let out = join(dir, 'answer.json');
    await writeFile(spec, JSON.stringify(schema), {mode: 0o600});
    const attempt = async () => {
      const result = await run(exe, codexArgs(spec, out), {cwd: dir, input: prompt, timeoutMs, spawnImpl, signal});
      const low = /(?:^|\s)(?:[0-9]|10)(?:\.0+)?%\s+(?:of your (?:weekly |daily )?(?:limit|quota) )?(?:left|remaining)\b/im.test(result.log);
      if (result.status !== 0 && exhausted(result.log)) onBudget?.('exhausted');
      else if (low) onBudget?.('low');
      return {...result,low};
    };
    let {status, log, low} = await attempt();
    // 판단 요청은 주문이 아니므로 일시 오류만 한 번 다시 시도한다. 한도 소진과 로그인 문제는 반복하지 않는다.
    if (status !== 0 && !low && !failure(log)) {
      // 실패한 프로세스가 남긴 답을 다음 시도의 유효한 답으로 착각하지 않는다.
      out = join(dir, 'retry-answer.json');
      ({status, log} = await attempt());
    }
    if (status !== 0) throw Error(failure(log) ?? (low ? '사용량 절약을 위해 재시도하지 않았습니다.' : 'Codex CLI가 두 번 실패했습니다. 인터넷 연결과 Codex 상태를 확인하세요.'));
    if (!/^model:\s+gpt-6\.3-astra\s*$/m.test(log)) throw Error('Astra 모델(' + MODEL + ') 실행을 확인하지 못했습니다.');
    let answer;
    try { answer = JSON.parse(await readFile(out, 'utf8')); }
    catch { throw Error('Astra 응답을 읽지 못했습니다.'); }
    if (signal?.aborted) throw Error('Astra 판단을 중단했습니다.');
    if (!Array.isArray(answer?.decisions) || rows.some((r, i) => answer.decisions[i]?.id !== r.id))
      throw Error('Astra 응답의 종목 식별자 또는 순서가 일치하지 않습니다.');
    return validateAnswer(rows, answer.decisions);
  } finally {
    await rm(dir, {recursive: true, force: true, maxRetries: 3}).catch(() => {});
  }
}

// 단독 호출부도 검토되지 않은 매수를 반환하지 않는다.
export async function astraReview(rows, options) {
  const drafts = await requestAstraDraft(rows, options);
  return drafts.map((d, i) => reviewDecision(rows[i], d));
}
