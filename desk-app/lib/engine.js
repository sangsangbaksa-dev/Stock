// 실계좌 전송은 단건·회차 패스키 또는 당일 패스키로 허용된 정기 회차만 sendApproved를 거친다.
// 자동 분석·모의 모듈 자체는 주문 함수를 받지 않는다.
import {createHash, randomUUID} from 'node:crypto';
import {orderResolution} from './order-resolution.js';
import {setTimeout as pause} from 'node:timers/promises';
import {lstatSync} from 'node:fs';
import {lstat,readFile} from 'node:fs/promises';
import {breadth,simulate,investorFlow,evidence,feedback,compare} from './strategy-study.js';
import {join} from 'node:path';
import {seoulDay, fetchUniverse} from '../../lib/krx-universe.js';
import {readKrxOperatingCalendar} from '../../lib/krx-market-calendar.js';
import {submitCash} from '../../lib/kis-live-cash.js';
import {approvals as defaultApprovals} from '../../lib/stock-desk-auth.js';
import {createStore} from './store.js';
import {CANCEL_AFTER_MS, LIMITS, cashPlan, cashTarget, alignPrice, estimateFee, dayGap, exposure, maxShares, orderBlocks, updateLoss, storedLoss,
  isOpenOrder, sameDayReverse, intradaySellLimit} from './risk.js';
import {MODEL, requestAstraDraft, validateAnswer, volatilityBps} from './astra.js';
import {decisionCircuit} from './decision-circuit.js';
import {createRepair} from './repair.js';
import {createAnomalyWatch} from './anomaly-watch.js';
import {forwardSummary, updateForward} from './forward-review.js';
import {runPortfolioStudy} from './portfolio-worker.js';
import {isCalendarDay, isRecordedAt} from './trading-day.js';
import {newPaper, paperStep, paperView, validPaper} from './paper.js';
import {trackPeaks,exitReview,exitSignal,applyPeakExit,EXIT_POLICY,HOLDING_TARGET,holdingStage} from './exit-review.js';
import {buildExport, writeExport} from './export.js';
import {missingKey} from './alerts.js';
import {intradayDesk,buyConcern} from './intraday.js';
import {reviewProposal, compareHistory} from './review.js';
import {createFocusSelector, WATCH_LIMIT} from './focus.js';

const PROPOSAL_MS = 300000, TICKET_MS = 30000, OPTIONS_MS = 60000, QUIET_MS = 20000;
const STREAM_MAX = 40;
const ORDER_GAP_MS = 11_000; // 초 단위로 기록해도 10초 이내가 되지 않게 한다.
const terminal = new Set(['filled', 'cancelled', 'partial-cancelled', 'rejected']);
const stages = [['quotes', '시세 수집'], ['analysis', '분석'], ['risk', '리스크 검사'],
  ['approval', '사용자 승인'], ['order', '주문'], ['fill', '체결']];
// 거래소 공지 기준 기본값. .market-desk/kr/calendar.json 에 적은 값이 우선한다.
const specialSessions = {'2027-01-04': {open: '10:00', close: '15:30'}};

const sha = value => createHash('sha256').update(value).digest('hex');
const problem = (code, message) => Object.assign(Error(message), {code});
const fail = (code, message) => { throw problem(code, message); };
const number = x => Number.isFinite(x) ? x : null;
const hhmmss = date => new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23'}).format(date);
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const weekend = day => [0, 6].includes(new Date(day + 'T00:00:00Z').getUTCDay());

export async function topUniverse() {
  const {listings} = await fetchUniverse();
  const list = listings.filter(r => ['KOSPI','KOSDAQ'].includes(r.market) && r.group === 'ST' && r.entryBlock === null &&
    /^\d{6}$/.test(r.symbol) && r.marketCapEok > 0)
    .sort((a, b) => b.marketCapEok - a.marketCapEok).slice(0, WATCH_LIMIT)
    .map(({symbol, name, market}) => ({symbol, name, market}));
  if (!list.length) throw Error('empty universe');
  return list;
}

function savedState(data) {
  const auto = data?.auto, positive = n => Number.isSafeInteger(n) && n > 0;
  return data?.version === 1 && Array.isArray(data.orders) && Array.isArray(data.used) &&
    data.used.every(id => typeof id === 'string' && id.length) &&
    typeof data.stop?.active === 'boolean' && typeof auto?.paper === 'boolean' &&
    typeof auto.prepare === 'boolean' && positive(auto.intervalMin) && auto.intervalMin >= 10 && auto.intervalMin <= 240 &&
    (data.loss == null || typeof data.loss === 'object' && !Array.isArray(data.loss)) &&
    (data.key === null || typeof data.key?.id === 'string' && typeof data.key?.publicKey === 'string' &&
      typeof data.accountHash === 'string' && data.accountHash.length > 0) &&
    data.orders.every(o => o && typeof o.id === 'string' && o.id.length && typeof o.symbol === 'string' &&
      isCalendarDay(o.day) && typeof o.time === 'string' && ['buy','sell'].includes(o.side) &&
      (terminal.has(o.status) || ['sending','accepted','open','partial','unconfirmed'].includes(o.status)) &&
      positive(o.shares) && positive(o.price) && (o.knownBefore === undefined || Array.isArray(o.knownBefore)));
}

// 이전 버전은 사후 점검 배열이 없다. 읽지 못한 이력과 형식을 모르는 이력은 덮어쓰지 않는다.
function readableHistory(data) {
  const timed = r => isRecordedAt(r?.at);
  return data && Object.keys(data).every(k => ['events','equity','judgements','forward'].includes(k)) &&
    Array.isArray(data.events) && data.events.every(r => timed(r) && typeof r.message === 'string') &&
    Array.isArray(data.equity) && data.equity.every(r => timed(r) && Number.isSafeInteger(r.totalKrw)) &&
    Array.isArray(data.judgements) && data.judgements.every(r => timed(r) && typeof r.symbol === 'string' &&
      ['buy','sell','hold'].includes(r.action) && typeof r.reason === 'string') &&
    (data.forward === undefined || Array.isArray(data.forward) && data.forward.every(r =>
      isCalendarDay(r?.day) && typeof r.symbol === 'string' && ['passed','deferred'].includes(r.group) &&
      (['pending','missing'].includes(r.status) || r.status === 'scored' && Number.isFinite(r.netBps) &&
        isCalendarDay(r.exitDay) && r.exitDay > r.day)));
}

export const OTHER_DESK = '다른 실전 주문 앱(기존 Stock 창)에 패스키가 등록되어 있어 이 앱의 실전 주문을 잠갔습니다. 두 앱이 한 계좌로 동시에 주문하지 않게 하기 위한 조치입니다.';

export async function createEngine({root, folder, kis, nasdaqChange, derivativeRisk, astra = requestAstraDraft, approvals = defaultApprovals(),
  monotonic = () => performance.now(), waitGap = pause, watcherConnected = () => false,
  universe = topUniverse, isCashStock, clock = () => new Date(), emit = () => {}, desktopDir, notify, mask, demo = false, otherDesk = null} = {}) {
  const account = kis.account;
  const accountHash = sha(account.cano + '-' + account.product);
  const accountMask = mask ?? '****' + account.cano.slice(-4) + '-' + account.product;
  const store = await createStore(root);
  const stamp = () => clock().toISOString();
  const today = () => seoulDay(clock());
  const intraday = kis.minuteBars && kis.headlines ? intradayDesk(kis,clock,today) : null;
  let lastMinuteCheck=-1, chartBusy=false;
  const checkBuy = async (symbol, judged) => {
    if(!intraday)return '';
    const study=await intraday.read(symbol,{force:true});
    return buyConcern(study, judged);
  };
  // 오류 원문에 계좌번호·키가 섞여도 화면과 기록에 남지 않게 한다.
  const clean = error => String(error?.message ?? error ?? '알 수 없는 오류')
    .split(account.cano).join('********').replace(/\d{8,}/g, '********')
    .replace(/[A-Za-z0-9+/=_-]{24,}/g, '[가림]').slice(0, 160);

  // ---- 저장된 상태 ----
  const fresh = () => ({version: 1, accountHash: null, key: null, orders: [], used: [],
    stop: {active: false, reason: null, at: null}, loss: null, auto: {paper: false, prepare: false, intervalMin: 15}});
  let state = fresh(), damaged = false, lock = null, marked = false;
  const loaded = await store.read('state.json');
  if (loaded.status === 'ok' && savedState(loaded.data)) { state = loaded.data; marked = false; }
  else if (loaded.status !== 'missing' || (await store.read('state.marker')).status !== 'missing') damaged = true;
  const foreignAccount = Boolean(state.accountHash && state.accountHash !== accountHash);
  const readOnly = damaged || foreignAccount || !store.owner;
  if (damaged) lock = '상태 파일이 손상되었거나 사라져 주문을 잠갔습니다. 한국투자증권 주문 내역을 먼저 확인하세요.';
  else if (!store.owner) lock = '다른 Stock 프로세스가 같은 상태 폴더를 쓰고 있어 주문을 잠갔습니다.';
  else if (foreignAccount) lock = '다른 계좌로 만든 상태 파일이라 주문을 잠갔습니다.';
  if (foreignAccount) state = fresh();
  // 전송 중에 꺼졌으면 결과를 모른다.
  for (const o of state.orders) if (o.status === 'sending') o.status = 'unconfirmed';

  const history = {equity: [], judgements: [], events: [], forward: []};
  let historyError = null, historyReadOnly = readOnly, stateError = null;
  if (!foreignAccount) {
    const saved = await store.read('history.json');
    if (saved.status === 'ok' && readableHistory(saved.data)) Object.assign(history, saved.data);
    else if (saved.status !== 'missing') {
      historyReadOnly = true;
      historyError = '이전 판단 기록을 읽을 수 없습니다. 기존 파일은 보존하고 새 이력은 메모리에만 표시합니다.';
    }
  }
  let book = newPaper(), paperError = null, paperUnavailable = false;
  if (readOnly) {
    paperUnavailable = true;
    paperError = '상태 폴더를 안전하게 사용할 수 없어 모의 운용을 중단했습니다. 기존 원장은 변경하지 않습니다.';
  } else {
    const saved = await store.read('paper.json');
    if (saved.status === 'ok' && validPaper(saved.data)) book = saved.data;
    else if (saved.status !== 'missing') {
      paperUnavailable = true;
      paperError = '모의 원장을 읽을 수 없어 모의 운용을 중단했습니다. 기존 파일을 보존하고 원장을 확인하세요.';
    }
  }

  // ---- 메모리 상태 ----
  let started = false, closed = false, timer = null, stream = null, streamOpen = false, streamKey = '';
  let streamRecoverable = false;
  let universeList = [], universeDay = null, calendar = null, calendarAt = 0;
  const tradingDays = new Map(), tradingFailedAt = new Map(), quotes = new Map(), bars = new Map();
  let balance = null, brokerOrders = null, realizedToday = null, orderableKrw = null, accountAt = null;
  let accountError = null, quoteError = null, lossView = storedLoss(state.loss, today()), realizedCache = null;
  let proposals = [], approval = null, epoch = 0, sending = false, sendingDone = null, kisStop = false;
  // 당일 권한과 한 번만 소비할 수 있는 정기 회차 식별자는 파일에 쓰지 않는다.
  let dayGrant = null, reservation = null, scheduledBatch = null;
  let nextActivationCheck = 0;
  const analysis = {running: false, at: null, model: MODEL, error: null, reference: false};
  let lastCircuit = {at: null, reference: false, paper: false, rows: []};
  let forwardDay = today(), forward = forwardSummary(history.forward, forwardDay);
  let stopping = new AbortController();
  let paperRevision = 0, prepareRevision = 0;
  const repair = createRepair();
  const sentinel = createAnomalyWatch();
  let lastReview=null, diagnosticsFailed=false;
  let lastConfirmedTick = 0;
  const confirmedTrades = new Map(), quoteStops = new Map(), latestQuote = new Map();
  let quoteSequence = 0;
  let authError = null, authWaitUntil = 0, delayedTickAt = 0, universeFailedAt = 0;
  let pendingUniverse = null, universeError = null, peakDirty = false;
  let readSequence = 0, appliedSequence = 0;
  const pipeline = new Map(stages.map(([key, label]) => [key, {key, label, state: 'idle', detail: '', at: null}]));
  let nextAutoAt = 0, lastQuoteAt = 0, lastPollAt = 0, lastSyncAt = 0, lastStopAt = 0;
  let emitAt = 0, emitTimer = null, historyTimer = null, exportSignature = '', exportAt = 0;
  let lastAlert = null;
  const busyJobs = new Map();

  // ---- 알림·저장 ----
  function changed() {
    if (closed || emitTimer) return;
    const wait = 1000 - (Date.now() - emitAt);
    const send = () => {
      emitTimer = null;
      emitAt = Date.now();
      try { emit(); } catch {}
    };
    if (wait <= 0) send();
    else { emitTimer = setTimeout(send, wait); emitTimer.unref?.(); }
  }
  async function persistHistory() {
    if (historyReadOnly || !store.owner) return;
    const before = historyError;
    try {
      await store.write('history.json', history);
      historyError = null;
    } catch {
      historyError = '판단 기록을 저장하지 못했습니다. 저장 공간과 쓰기 권한을 확인하세요. 새 이력은 메모리에 있습니다.';
    }
    if (before !== historyError) changed();
  }
  function saveHistory() {
    if (historyReadOnly || historyTimer || closed || !store.owner) return;
    historyTimer = setTimeout(() => { historyTimer = null; persistHistory(); }, 500);
    historyTimer.unref?.();
  }
  async function saveState() {
    if (readOnly) throw Error('상태 폴더를 변경할 수 없습니다.');
    try {
      await store.write('state.json', state);
      if (!marked) { await store.write('state.marker', {version: 1}); marked = true; }
    } catch {
      if (!stateError) {
        stateError = '상태 저장 실패로 주문을 잠갔습니다. 재시작 전 저장 공간과 쓰기 권한을 확인하세요.';
        endDay();
        for (const p of proposals) if (!p.used) p.blocks.push('저장 실패 전 제안입니다. 다시 분석하세요.');
        log('order', 'block', stateError);
      }
      throw Error(stateError);
    }
    if (stateError) {
      stateError = null;
      log('order', 'info', '상태 저장이 복구됐습니다. 이전 승인과 제안은 다시 사용하지 않습니다.');
    }
  }
  const persist = () => readOnly ? Promise.resolve() : saveState().catch(() => {});
  function log(stage, level, message, orderId) {
    history.events.unshift({at: stamp(), stage, level, message, ...(orderId ? {orderId} : {})});
    history.events.length = Math.min(history.events.length, 100);
    saveHistory();
    changed();
  }
  function stage(key, value, detail = '') {
    const item = pipeline.get(key);
    if (item.state === value && item.detail === detail) return;
    Object.assign(item, {state: value, detail, at: stamp()});
    changed();
  }
  if (lock) { log('risk', 'block', lock); stage('risk', 'blocked', lock); }
  if (paperError) log('fill', 'warn', paperError);
  if (historyError) log('analysis', 'warn', historyError);

  // 토큰 발급이 막히면 잠시 조회를 쉬고 이유를 보여 준다.
  function noteFailure(error) {
    if (!['KIS_TOKEN_WAIT', 'KIS_AUTH'].includes(error?.code)) return false;
    authWaitUntil = +clock() + Math.min(120000, Math.max(1000, error.retryAfterMs ?? 61000));
    authError = '한국투자증권 인증 대기 중: ' + clean(error);
    changed();
    return true;
  }
  function noteSuccess() {
    authError = null;
    authWaitUntil = 0;
  }

  // ---- 장 시간 ----
  // 같은 계좌를 쓰는 다른 실전 주문 앱(scripts/stock-desk.mjs)이 등록돼 있으면 이 앱의 주문을 잠근다.
  // 두 앱은 주문 기록과 손실 한도를 공유하지 않는다. 확인하지 못해도 잠근다.
  async function refreshOtherDesk() {
    if (!otherDesk || lock && lock !== OTHER_DESK) return;
    let active = true;
    try { await lstat(otherDesk); } catch (error) { active = error.code !== 'ENOENT'; }
    if (active === (lock === OTHER_DESK)) return;
    lock = active ? OTHER_DESK : null;
    if (active) { revoke(); log('risk', 'block', OTHER_DESK); stage('risk', 'blocked', OTHER_DESK); }
    else stage('risk', 'idle');
    changed();
  }
  async function refreshKisStop() {
    await refreshOtherDesk();
    const signal = stopping.signal;
    let active;
    try { await lstat(join(folder, 'KIS.STOP')); active = true; }
    catch (error) { active = error.code !== 'ENOENT'; }
    // 정지 확인 전에 시작한 조회로 뒤늦게 정지를 해제하지 않는다.
    if (active || !signal.aborted) setFileStop(active);
  }
  function setFileStop(active) {
    const before = kisStop;
    kisStop = active;
    if (!before && active) {
      interruptDecisions();
      endDay();
    }
    if ((kisStop || lock) && (dayGrant || reservation || approval?.daily)) endDay();
    if (before !== active) changed();
  }
  // 클라이언트 큐와 인증을 모두 지난 뒤의 동기식 콜백이다. 정지 해제는 정규 조회에서만 한다.
  function checkStopAtSend() {
    if (!kisStop) {
      try { if (lstatSync(join(folder, 'KIS.STOP'), {throwIfNoEntry:false})) setFileStop(true); }
      catch { setFileStop(true); }
    }
    if (kisStop) fail('stopped', '정지 파일이 있거나 확인할 수 없어 전송하지 않았습니다.');
  }
  function interruptDecisions() {
    stopping.abort();
    if (!closed) stopping = new AbortController();
    // 정지를 해제해도 정지 전 제안의 유효 시간이 되살아나지 않게 한다.
    const message = '정지 전 제안입니다. 다시 분석하세요.';
    for (const p of proposals) if (!p.used && !p.blocks.includes(message)) p.blocks.push(message);
  }
  async function refreshCalendar(force = false) {
    const day = today(), now = +clock();
    if (force || !calendar || now - calendarAt > 60000 || now < calendarAt) {
      try { calendar = await readKrxOperatingCalendar(folder,{forOrders:true}); calendarAt = now; }
      catch { calendar = null; }
    }
    if (!weekend(day) && calendar?.[day] !== null && !tradingDays.has(day) &&
      (force || !(now - tradingFailedAt.get(day) < 60000))) {
      try {
        const open = await kis.isTradingDay(day);
        if (typeof open !== 'boolean') throw Error('bad');
        tradingDays.set(day, open);
      } catch (error) { noteFailure(error); tradingFailedAt.set(day, now); }
    }
    await refreshKisStop();
  }
  const sessionOf = day => calendar?.[day] ?? specialSessions[day] ?? {open: '09:00', close: '15:30'};
  const holiday = day => weekend(day) || calendar?.[day] === null || tradingDays.get(day) === false;
  function marketNow() {
    const now = +clock(), day = today();
    let nextOpen = null;
    for (let d = day, i = 0; i < 20 && !nextOpen; i++, d = addDays(d, 1)) {
      const at = Date.parse(d + 'T07:30:00+09:00');
      if (!holiday(d) && at > now) nextOpen = new Date(at).toISOString();
    }
    const at = time => Date.parse(day + 'T' + time + ':00+09:00');
    const analysisActive = !!calendar && !holiday(day) && tradingDays.get(day) === true &&
      now >= at('07:30') && now < at('20:01');
    const result = (phase, label) => ({day, phase, label, nextOpen, analysisActive});
    if (holiday(day)) return result('holiday', '휴장');
    const session = sessionOf(day);
    const start = Date.parse(day + 'T' + session.open + ':00+09:00'), end = Date.parse(day + 'T' + session.close + ':00+09:00');
    if (!Number.isFinite(start) || !Number.isFinite(end)) return result('closed', '거래 시간 확인 실패 — 주문 불가');
    // 특수일의 연장장은 추측하지 않는다. 두 동시호가 구간은 분석만 허용한다.
    if (analysisActive && session.open === '09:00' && session.close === '15:30' && !specialSessions[day]) {
      if (now >= at('08:00') && now < at('08:50'))
        return {...result('open','프리마켓 · SOR'), venue:'SOR', approvalUntil:new Date(at('08:50')).toISOString()};
      if (now >= at('15:40') && now < at('20:00'))
        return {...result('open','애프터마켓 · SOR'), venue:'SOR', approvalUntil:new Date(at('20:00')).toISOString()};
    }
    if (now < start) return result('pre', '장 시작 전');
    if (now >= end) return result('closed', '장 마감');
    if (now >= end - 600000) return result('closing', '동시호가 — 신규 주문 마감');
    if (!calendar || tradingDays.get(day) !== true) return result('closed', '거래일 확인 실패 — 주문 불가');
    return {...result('open', '정규장 · SOR'), approvalUntil: new Date(end - 600000).toISOString(), venue:'SOR'};
  }

  // ---- 시세 ----
  async function refreshUniverse() {
    const day = today();
    if (universeDay === day && universeList.length) return;
    if (pendingUniverse?.day === day) return pendingUniverse.job;
    if (+clock() - universeFailedAt < 60000 && +clock() >= universeFailedAt) throw Error('종목 목록 재시도 대기 중입니다.');
    const request = {day};
    pendingUniverse = request;
    request.job = Promise.resolve().then(() => universe()).then(rows => {
      if (closed || day !== today() || pendingUniverse !== request) throw Error('감시 목록 조회 날짜가 바뀌었습니다.');
      const list = rows.filter(r => /^[0-9A-Z]{6}$/.test(r?.symbol)).map(({symbol, name, market}) => ({symbol, name, market}));
      if (!list.length || new Set(list.map(r => r.symbol)).size !== list.length) throw Error('종목 목록을 확인할 수 없습니다.');
      universeList = list;
      universeDay = day;
      universeError = null;
      universeFailedAt = 0;
    }).catch(error => {
      if (day === today() && pendingUniverse === request) {
        universeFailedAt = +clock();
        universeError = '오늘 감시 종목 목록을 확인할 수 없습니다. 갱신 후 다시 시도하세요.';
      }
      throw error;
    }).finally(() => {
      if (pendingUniverse === request) pendingUniverse = null;
    });
    return request.job;
  }
  const heldSymbols = () => (balance?.holdings ?? []).filter(h => h.shares > 0).map(h => h.symbol);
  const watchSymbols = () => [...new Set([...universeList.map(r => r.symbol), ...heldSymbols(),
    ...(brokerOrders ?? []).filter(isOpenOrder).map(o => o.symbol), ...Object.keys(book.positions)])];
  let roundSymbols = new Set();
  const selectFocus = createFocusSelector(STREAM_MAX);
  function focusSymbols() {
    return selectFocus({
      symbols: watchSymbols(), universeSize: universeList.length, refreshed: roundSymbols, time: +clock(),
      priority: [...heldSymbols(), ...(brokerOrders ?? []).filter(isOpenOrder).map(o => o.symbol),
        ...Object.keys(book.positions)],
      turnover: symbol => bars.get(symbol)?.study?.turnover,
    });
  }
  const nameOf = symbol => universeList.find(r => r.symbol === symbol)?.name ??
    balance?.holdings.find(h => h.symbol === symbol)?.name ?? book.positions[symbol]?.name ??
    brokerOrders?.find(o => o.symbol === symbol)?.name ?? symbol;
  const sectorOf = symbol => quotes.get(symbol)?.sector?.trim() || null;

  const recentQuote = q => {
    if (!isRecordedAt(q?.at)) return false;
    const age = +clock() - Date.parse(q?.at);
    return age >= -2000 && age < 60000;
  };
  const hasTrades = q => Number.isSafeInteger(q?.volume) && q.volume > 0;
  const usablePrice = q => !!q && recentQuote(q) && hasTrades(q) && q.vi===false && q.halted===false;
  function observePeak(symbol,q) {
    const position=state.observedPeaks?.[symbol];
    if (!balance || accountError || !position || !(q.price>position.peak) || !usablePrice(q) ||
        !Number.isSafeInteger(q.price) || !cashStock(symbol) || marketNow().phase!=='open') return;
    // 계좌 조회 사이의 정상 통합 시세도 포함한다. 틱마다 디스크에 쓰지는 않는다.
    position.peak=q.price;
    peakDirty=true;
  }
  // 해제 뒤의 새 조회는 다음 판단에만 쓰고, 정지·VI를 거친 기존 제안은 되살리지 않는다.
  function markStop(symbol, flags) {
    quoteStops.set(symbol, (quoteStops.get(symbol) ?? 0) + 1);
    const prior = quotes.get(symbol) ?? {symbol};
    quotes.set(symbol, {...prior, ...(flags.halted !== false ? {halted:true} : {}),
      ...(flags.vi !== false ? {vi:true} : {})});
    changed();
  }
  function applyTrade(q, trade) {
    const previous = q.price - q.change;
    const change = trade.change ?? (previous > 0 ? trade.price - previous : undefined);
    return {...q, price:trade.price, change,
      changeRate:trade.changeRate ?? (previous > 0 ? change / previous * 100 : undefined),
      volume:trade.volume, at:new Date(trade.received).toISOString()};
  }
  async function fetchQuote(symbol) {
    const seq = ++quoteSequence, request = timeLimit(60000);
    const previous = confirmedTrades.get(symbol), stop = quoteStops.get(symbol);
    const q = await kis.quote(symbol);
    if (q?.symbol !== symbol || !Number.isSafeInteger(q.price) || q.price <= 0)
      throw Error('시세 응답이 올바르지 않습니다.');
    if (q.halted !== false || q.vi !== false) markStop(symbol, q);
    if (closed || !request.isCurrent() || !recentQuote(q) || seq < latestQuote.get(symbol))
      throw Error('오래되었거나 순서가 바뀐 시세 응답입니다.');
    // 조회를 기다리는 동안 도착한 정상 체결의 가격을 사용한다. 정지·VI 신호는 가격과 별개로 유지한다.
    const trade = confirmedTrades.get(symbol);
    let value = {...q};
    if (trade && trade !== previous) {
      const age = +clock() - trade.time;
      if (!(age >= -2000 && age < QUIET_MS)) throw Error('조회 중 받은 체결 시각이 지연되었습니다.');
      value = applyTrade(value, trade);
    }
    if (stop !== quoteStops.get(symbol)) {
      const latest = quotes.get(symbol);
      if (latest?.halted === true) value.halted = true;
      if (latest?.vi === true) value.vi = true;
    }
    latestQuote.set(symbol, seq);
    quotes.set(symbol, value);
    observePeak(symbol,value);
    lastQuoteAt = Math.min(+clock(), Date.parse(value.at));
    noteSuccess();
    return value;
  }
  function operatingBars(list, day) {
    if (!Array.isArray(list) || list.some((b,i)=>!isCalendarDay(b?.date) ||
        !Number.isSafeInteger(b.close) || b.close <= 0 || !Number.isSafeInteger(b.volume) || b.volume < 0 ||
        !Number.isSafeInteger(b.open) || b.open < 0 || (b.volume > 0 && !b.open) ||
        (i>0 && list[i-1].date>=b.date) || b.date>day)) return null;
    // 거래가 없는 종목의 개장일 봉은 보존한다. 주말·확인된 휴장일은 보유 일수에 넣지 않는다.
    const sessions=list.filter(b=>!holiday(b.date));
    return sessions.length?sessions:null;
  }
  async function fetchBars(symbol) {
    // 장중 오늘 봉이 포함되어도 직전 60거래일 수익률에 필요한 종가 61개를 확보한다.
    const list = operatingBars(await kis.dailyBars(symbol, 62),today());
    if (!list) throw Error('일봉 응답이 올바르지 않습니다.');
    const day=today(), past=list.filter(b=>b.date<day && b.close>0).slice(-20);
    const mean=(n,f)=>past.slice(-n).reduce((sum,b)=>sum+f(b),0)/n;
    const study=past.length===20 ? {
      ma5:Math.round(mean(5,b=>b.close)), ma20:Math.round(mean(20,b=>b.close)),
      high:Math.max(...past.map(b=>b.high||b.close)), low:Math.min(...past.map(b=>b.low||b.close)),
      turnover:mean(20,b=>b.close*(b.volume||0)),
      up:compareHistory(list,day,'buy'), down:compareHistory(list,day,'sell')
    } : null;
    bars.set(symbol, {day, bars:list, study});
    return list;
  }
  let networkGap=null;
  async function pollQuotes(symbols = watchSymbols(), {withBars = false, signal} = {}) {
    const refreshed = new Set();
    let good = 0, last = null, networkErrors=0;
    if (symbols.length && marketNow().phase === 'open' && !streamOpen) stage('quotes', 'running', '시세 조회 중');
    for (const symbol of symbols) {
      if (closed || signal?.aborted) return;
      try {
        await fetchQuote(symbol);
        if (closed || signal?.aborted) return;
        if (withBars) await fetchBars(symbol);
        refreshed.add(symbol);
        good++;
      } catch (error) {
        last = clean(error);
        if(error?.code==='KIS_NETWORK' && ++networkErrors>=3 && !good && withBars){
          networkGap={day:today(),at:+clock()};
          break;
        }
        if (noteFailure(error)) break;
      }
    }
    if(withBars && good)networkGap=null;
    lastPollAt = +clock();
    quoteError = symbols.length && !good ? '시세를 조회하지 못했습니다: ' + last : null;
    if (quoteError) stage('quotes', 'blocked', quoteError);
    else if (symbols.length) stage('quotes', 'ok', good + '/' + symbols.length + '종목 시세 확인');
    changed();
    return refreshed;
  }
  function onTick(tick) {
    if (closed || !(streamOpen || streamRecoverable) || !tick?.symbol || !streamKey.split(',').includes(tick.symbol)) return;
    const before = quotes.get(tick.symbol) ?? {symbol: tick.symbol};
    if (tick.halted === true) {
      markStop(tick.symbol, {halted:true, vi:false});
      return;
    }
    if (tick.halted !== false || !Number.isSafeInteger(tick.price) || tick.price <= 0 ||
        !Number.isSafeInteger(tick.volume) || tick.volume <= 0) return;
    const traded = Date.parse(tick.tradeDay + 'T' + tick.tradeTime + '+09:00');
    const now = +clock(), lag = now - traded;
    if (tick.tradeDay !== today() || !(lag >= -2000 && lag < QUIET_MS)) {
      delayedTickAt = now;
      changed();
      return;
    }
    // 같은 거래의 재전송과 역순 도착은 가격·연결 표시·폴링 주기·수리 판정을 모두 갱신하지 않는다.
    const prior = confirmedTrades.get(tick.symbol);
    if (prior && (traded < prior.time || traded === prior.time && tick.volume <= prior.volume)) return;
    streamOpen = true;
    streamRecoverable = false;
    const trade = {time:traded, received:now, volume:tick.volume, price:tick.price,
      change:tick.change, changeRate:tick.changeRate};
    confirmedTrades.set(tick.symbol, trade);
    quotes.set(tick.symbol, applyTrade(before, trade));
    observePeak(tick.symbol,quotes.get(tick.symbol));
    lastQuoteAt = lastConfirmedTick = now;
    changed();
  }
  const streamFresh = now => streamOpen && lastConfirmedTick > 0 &&
    now >= lastConfirmedTick && now - lastConfirmedTick < QUIET_MS;
  function quoteMode(now,open) {
    if (streamFresh(now)) return 'stream';
    if (open && (lastQuoteAt || delayedTickAt) && (!lastQuoteAt || now-lastQuoteAt>30000)) return 'stale';
    return lastQuoteAt ? 'poll' : 'off';
  }
  const delayedQuotes = '시세가 지연되어 승인할 수 없습니다. 새 시세를 확인하세요.';
  function subscribe() {
    if (!started || closed || typeof kis.stream !== 'function') return;
    // 장외에 창을 미리 열 때 실시간 구독용 접속키를 요청하지 않는다.
    if (!demo && !marketNow().analysisActive) return;
    const symbols = focusSymbols().filter(s => /^[0-9A-Z]{6}$/.test(s)).slice(0, STREAM_MAX), key = symbols.join(',');
    if (!symbols.length || key === streamKey) return;
    try {
      if (stream) stream.update(symbols);
      else stream = kis.stream(symbols, {onTick, onStatus: status => {
        // 구독 응답 한 건이 실패해도 소켓은 열려 있을 수 있다. 실제로 닫힌 연결은 새 open이 필요하다.
        streamRecoverable = status === 'error' && (streamOpen || streamRecoverable);
        streamOpen = status === 'open';
        if (!streamOpen) lastConfirmedTick = 0;
        changed();
      }});
      for (const key of confirmedTrades.keys()) if (!symbols.includes(key)) confirmedTrades.delete(key);
      streamKey = key;
    } catch { streamOpen = streamRecoverable = false; }
  }

  function checkRepair() {
    const now = +clock(), previous = repair.view();
    const step = repair.inspect({
      now, open: marketNow().phase === 'open', active: started && !closed && !!streamKey,
      streamOpen, lastStreamAt: lastConfirmedTick, stopped: state.stop.active || kisStop, locked: !!(lock || stateError),
      uncertain: !!pendingBlock(), authWait: !!authError || now < authWaitUntil,
      busy: sending || !!approval || analysis.running || busyJobs.has('initial') || busyJobs.has('auto') ||
        !!(scheduledBatch && batchView()) || state.orders.some(o => !terminal.has(o.status)) || !!brokerOrders?.some(isOpenOrder),
      accountError: !!accountError, analysisError: !!analysis.error
    });
    if (step.action === 'resubscribe') {
      let renewed = false;
      try { renewed = stream?.renew?.() === true; } catch {}
      repair.complete(step.id, renewed);
    }
    const current = repair.view();
    if (previous.code === current.code && previous.attempts === current.attempts) return;
    if (previous.state === 'recovered' && current.state === 'healthy') {
      log('quotes', 'ok', '수리기사 · 재구독 후 1분간 실시간 체결의 안정적인 수신을 확인했습니다.');
    } else if (step.action || current.state === 'manual' || current.state === 'recovered') {
      log('quotes', current.state === 'recovered' ? 'info' : 'warn', '수리기사 · ' + current.detail);
    } else changed();
  }

  // 읽기 전용 진단. 계좌·주문 원문은 진단기에 넘기지 않고 거래 경로와 별도로 실행한다.
  function inspectHealth(){
    if(closed)return;
    try{
      const now=+clock(), day=today(), open=marketNow().phase==='open';
      const positions=balance?.holdings;
      const base=state.loss?.daily?.baseKrw;
      const known=!!balance&&!accountError&&state.loss?.daily?.key===day;
      const at=Date.parse(accountAt), runningAt=Date.parse(pipeline.get('analysis')?.at);
      // 개별 조회로 가격이 갱신돼도 실시간 구독의 복구는 새 체결로만 확인한다.
      const streamDown=!started||!streamKey?null:streamFresh(now)?false:
        !streamOpen||['exhausted','unknown'].includes(repair.view().code)?true:null;
      const updates=sentinel.inspect({
        open,streamDown,
        unknownOrder:state.orders.some(o=>o.status==='unconfirmed'||o.status==='sending'&&now-Date.parse(o.createdAt)>60000),
        lateCancel:state.orders.some(o=>o.day===day&&o.source==='app'&&['open','partial','accepted'].includes(o.status)&&
          now-Date.parse(o.createdAt)>CANCEL_AFTER_MS+60000),
        inconsistent:known?(positions.some(h=>!Number.isSafeInteger(h.shares)||!Number.isSafeInteger(h.sellable)||
          h.shares<0||h.sellable<0||h.sellable>h.shares)||new Set(positions.map(h=>h.symbol)).size!==positions.length):null,
        assetJump:known&&base>0 ? balance.totalAssetKrw>base*1.5 && balance.stockValueKrw>0 &&
          balance.depositKrw+balance.stockValueKrw===balance.totalAssetKrw && hhmmss(clock()).slice(0,2)<'03':null,
        storageError:!!stateError,authError:!!authError,accountError:!!accountError,accountAgeMs:now-at,
        stale:quoteMode(now,open)==='stale'||!!quoteError,authorized:!!dayGrant,watcherMissing:!!dayGrant&&!watcherConnected(),
        analysisRunning:analysis.running,analysisAgeMs:now-runningAt,analysisFailed:!!analysis.error,
        missedHoldings:lastReview?.day===day?lastReview.checked<lastReview.held:null
      },now);
      diagnosticsFailed=false;
      for(const event of updates)log('risk',event.resolved?'ok':'warn',
        (event.resolved?'이상 감시 · 정상 확인 · ':'의사 에이전트 · ')+event.title+(event.resolved?'':' · '+event.advice));
    }catch{
      if(!diagnosticsFailed)log('risk','warn','이상 감시 점검 실패 · 최근 이벤트와 계좌 상태를 직접 확인하세요.');
      diagnosticsFailed=true;
    }
  }

  // ---- 계좌·주문 ----
  // 원장에 취소확인수량 없이 원주문과 잔량 취소 행이 따로 오는 경우.
  // 단순 잔량 0은 증거가 아니다. 앱의 취소 의도, 유일한 연결 행, 수량, 취소 가능 목록까지 대조한다.
  async function reconcileCancellationRows(rows) {
    if(!kis.remainingFor)return rows;
    const result=rows.slice();
    for(const o of state.orders){
      if(!o.cancelClaimAt||!o.orderNo||o.source!=='app'||o.day!==today())continue;
      const parents=rows.filter(r=>r.day===o.day&&r.orderNo===o.orderNo);
      const children=rows.filter(r=>r.day===o.day&&r.originalNo===o.orderNo);
      if(parents.length!==1||children.length!==1)continue;
      const a=parents[0],b=children[0];
      const delta=Date.parse(b.day+'T'+b.time+'+09:00')-Date.parse(o.cancelClaimAt);
      if(!sameTerms(o,a)||a.remaining!==0||a.rejected!==0||a.filled<o.filled||
         b.symbol!==o.symbol||b.side!==o.side||b.orderNo===a.orderNo||b.price!==0||
         b.filled!==0||b.remaining!==0||b.rejected!==0||b.shares<=0||
         a.filled+b.shares!==o.shares||!(delta>=-2000&&delta<=60000))continue;
      if(o.cancelChildNo!==b.orderNo&&await kis.remainingFor(o.orderNo)!==0)continue;
      result[rows.indexOf(a)]={...a,status:a.filled?'partial-cancelled':'cancelled',
        cancelled:b.shares,cancelChildNo:b.orderNo};
      result[rows.indexOf(b)]={...b,status:'cancelled',cancelled:b.shares};
    }
    return result;
  }
  async function readAccount({freshRealized = false} = {}) {
    const day = today(), sequence = ++readSequence;
    const pending = state.orders.filter(o => !terminal.has(o.status)).map(o => o.day).sort();
    // 주문을 먼저 읽는다. 그 사이에 체결되면 잔고와 미체결에 겹쳐 잡혀 한도가 더 보수적이 된다.
    // 주문 조회는 최근 3개월만 된다.
    const oldest = addDays(day, -80);
    const from = pending[0] && pending[0] < day ? pending[0] < oldest ? oldest : pending[0] : day;
    const orders = await reconcileCancellationRows(await kis.orders({from, to: day}));
    const next = await kis.balance();
    if (!Array.isArray(orders) || !next || !Array.isArray(next.holdings) ||
      !Number.isSafeInteger(next.totalAssetKrw) || !Number.isSafeInteger(next.depositKrw))
      throw Error('계좌 응답이 올바르지 않습니다.');
    const signature = day + orders.map(o => o.orderNo + ':' + o.filled + ':' + o.status).join();
    let realized = realizedCache;
    if (freshRealized || !realized || realized.signature !== signature || +clock() - realized.at > 60000) {
      const inception = state.loss?.inception?.day ?? day;
      const monday = addDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
      const periods = new Map();
      const one = from => {
        if(!periods.has(from)) periods.set(from,kis.realizedPnl({from, to: day}).catch(() => null));
        return periods.get(from);
      };
      realized = {signature, at: +clock(), daily: await one(day), weekly: await one(monday), cumulative: await one(inception)};
    }
    noteSuccess();
    return {day, sequence, orders, balance: next, realized};
  }
  function applyBrokerOrder(order, row) {
    const filled = Math.max(order.filled ?? 0, row.filled ?? 0);
    let status = terminal.has(row.status) || ['open', 'partial'].includes(row.status) ? row.status : order.status;
    if (status === 'open' && filled > 0) status = 'partial';
    const amount = Math.max(order.filledAmount ?? 0, row.filledAmount ?? 0);
    if (status === order.status && filled === order.filled && amount === order.filledAmount) return;
    const progress = filled !== order.filled;
    if (progress && filled>0 && order.side==='buy' && order.source==='app') order.firstFillObservedAt ??= stamp();
    if (progress && filled > 0 && order.side === 'sell' && order.source === 'app') state.reserveCash = true;
    if(row.cancelChildNo)order.cancelChildNo=row.cancelChildNo;
    Object.assign(order, {status, filled, filledAmount: amount, updatedAt: stamp()});
    if (terminal.has(status) && (order.cancelClaimAt||/^(?:5|15)분 경과/.test(order.note)))
      order.note=status==='filled'?'전량 체결 확인':status==='rejected'?'거부 확인':'미체결 잔량 취소 확인';
    const text = order.name + ' ' + (order.side === 'buy' ? '매수' : '매도') + ' ';
    if (status === 'filled') log('fill', 'ok', text + filled + '주 전량 체결');
    else if (status === 'rejected') log('fill', 'block', text + '주문 거부');
    else if (terminal.has(status)) log('fill', 'warn', text + '취소 (체결 ' + filled + '주)');
    else if (progress) log('fill', 'info', text + '부분 체결 ' + filled + '/' + order.shares + '주');
  }
  const sameTerms = (o,r) => o.symbol===r.symbol && o.day===r.day && o.side===r.side &&
    o.shares===r.shares && o.price===r.price && !(Number(r.originalNo)>0);
  function reconcileOrders(rows) {
    const day = today();
    const same = (a, b) => a.day === b.day && Number(a.orderNo) === Number(b.orderNo);
    for (const order of state.orders) {
      if (terminal.has(order.status) || order.status === 'sending') continue;
      if (order.status === 'unconfirmed' && !order.orderNo) {
        const found = rows.filter(r => r.day === order.day && r.symbol === order.symbol && r.side === order.side &&
          r.shares === order.shares && r.price === order.price && !(Number(r.originalNo) > 0) && Number(r.orderNo) > 0 &&
          !order.knownBefore?.includes(Number(r.orderNo)) && !state.orders.some(o => o !== order && o.orderNo && same(o, r)));
        if (found.length !== 1) continue;
        order.orderNo = found[0].orderNo;
        order.status = 'accepted';
        order.updatedAt = stamp();
        log('order', 'ok', order.name + ' 결과 불명 주문을 증권사 내역에서 확인했습니다.');
        applyBrokerOrder(order, found[0]);
        const recovered = order.status === 'filled' ? '전량 체결 확인' :
          order.status === 'rejected' ? '거부 확인' : '주문 내역 확인';
        stage('order', order.status === 'rejected' ? 'blocked' : 'ok', order.name + ' · 증권사 ' + recovered);
        if (pipeline.get('approval').detail === '결과 불명 · 당일 자동주문 승인 해제' &&
            !state.orders.some(o => o.status === 'unconfirmed')) {
          stage('approval','idle','증권사 내역 확인 · 자동주문 재개 시 패스키 재인증 필요');
        }
      } else {
        const matches = rows.filter(r => same(order, r));
        const row = matches.length===1 && sameTerms(order,matches[0]) ? matches[0] : null;
        if (row && row.filled>=order.filled && (row.status!=='filled' || row.filled===order.shares))
          applyBrokerOrder(order, row);
        else if (order.day < day && order.status !== 'unconfirmed') {
          order.status = 'unconfirmed';
          order.updatedAt = stamp();
          log('order', 'warn', order.name + ' 지난 주문을 내역에서 찾지 못했습니다. 증권사에서 확인하세요.');
        }
      }
      // 국내 지정가는 당일 주문이다. 지난 날의 미체결 잔량은 효력이 끝났다.
      if (order.day < day && ['accepted', 'open', 'partial'].includes(order.status)) {
        order.status = order.filled > 0 ? 'partial-cancelled' : 'cancelled';
        order.updatedAt = stamp();
      }
    }
    if (state.orders.length > 1000) state.orders = state.orders.filter((o, i) =>
      !terminal.has(o.status) || i >= state.orders.length - 1000);
  }
  function applyAccount(data) {
    // 먼저 시작한 조회가 늦게 끝나 새 결과를 덮어쓰지 않게 한다.
    if (data.sequence < appliedSequence) return Promise.resolve();
    appliedSequence = data.sequence;
    balance = data.balance;
    brokerOrders = data.orders.filter(o => !o.day || o.day === data.day);
    realizedCache = data.realized;
    accountAt = stamp();
    accountError = null;
    const pnl = data.realized.daily;
    realizedToday = pnl && Number.isSafeInteger(pnl.realizedKrw) ? pnl.realizedKrw : null;
    const before = JSON.stringify([state.orders, state.loss,state.observedPeaks]);
    reconcileOrders(data.orders);
    state.observedPeaks=trackPeaks(state.observedPeaks,balance.holdings,state.orders,accountAt);
    const result = updateLoss(state.loss, {day: data.day, balance, realized: data.realized});
    for (const [period, view] of Object.entries(result.view))
      if (view.stopped && !lossView[period]?.stopped) log('risk', 'block',
        {daily: '일일', weekly: '주간', cumulative: '누적'}[period] + ' 손실 기준 도달 — 신규 매수를 중단합니다.');
    lossView = result.view;
    state.loss = result.state;
    const last = history.equity.at(-1), age = last ? +clock() - Date.parse(last.at) : Infinity;
    if (age >= 600000 || age >= 30000 && last.totalKrw !== balance.totalAssetKrw) {
      history.equity.push({at: stamp(), totalKrw: balance.totalAssetKrw});
      history.equity = history.equity.slice(-3000);
      saveHistory();
    }
    fillStage();
    subscribe();
    changed();
    const save = stateError || peakDirty || before !== JSON.stringify([state.orders, state.loss,state.observedPeaks]);
    peakDirty=false;
    return save ? persist() : Promise.resolve();
  }
  function fillStage() {
    const mine = state.orders.filter(o => o.day === today() || !terminal.has(o.status));
    const waiting = mine.filter(o => ['accepted', 'open', 'partial'].includes(o.status));
    const unknown = mine.filter(o => o.status === 'unconfirmed');
    if (unknown.length) { stage('order', 'blocked', '결과 불명 주문 — 증권사에서 확인하세요'); stage('fill', 'waiting', '확인 필요'); }
    else if (waiting.length) stage('fill', 'waiting', waiting.map(o => o.name + ' ' + (o.filled ?? 0) + '/' + o.shares).join(', '));
    else if (mine.at(-1)?.status === 'filled') stage('fill', 'ok', mine.at(-1).name + ' 체결');
    else if (mine.length) stage('fill', 'idle', '진행 중인 주문 없음');
  }
  let syncing=null;
  async function syncAccount({orderable = true} = {}) {
    // 주문 직전 및 체결 대기는 항상 새로 읽는다. 일반 동기화만 동시 요청을 합친다.
    if(sending)return updateAccount(orderable);
    if(!syncing)syncing=updateAccount(orderable).finally(()=>{syncing=null;lastSyncAt=+clock();});
    return syncing;
  }
  async function updateAccount(orderable) {
    lastSyncAt = +clock();
    try {
      await applyAccount(await readAccount());
    } catch (error) {
      noteFailure(error);
      accountError = '계좌를 동기화하지 못했습니다: ' + clean(error);
      changed();
      throw problem('sync', accountError);
    }
    if (orderable) await refreshOrderable();
  }
  async function refreshOrderable(){
    const first = universeList.find(r => quotes.has(r.symbol));
    if (first) {
      try {
        const price = alignPrice(quotes.get(first.symbol).price, 'buy');
        orderableKrw = number((await kis.buyable(first.symbol, price)).amountKrw);
      } catch { orderableKrw = null; }
    }
  }

  // ---- 차단 사유 ----
  // 앱 기록은 대조에만 사용한다. 한도에는 증권사 주문 원장만 한 번 반영한다.
  function pendingBlock(symbol,own) {
    for (const o of state.orders) {
      if (o===own || terminal.has(o.status)) continue;
      if (o.status==='unconfirmed'||o.status==='sending'||!o.orderNo)
        return '전송 중이거나 결과가 불명한 앱 주문이 있습니다';
      const rows=(brokerOrders??[]).filter(r=>r.day===o.day&&Number(r.orderNo)===Number(o.orderNo));
      const r=rows[0];
      if (o.day!==today()||rows.length!==1||!sameTerms(o,r)||!['open','partial'].includes(r.status)||
          r.filled!==o.filled||!Number.isSafeInteger(r.remaining)||r.remaining<=0||
          r.filled+r.remaining+(r.cancelled??0)+(r.rejected??0)!==r.shares||
          !Number.isSafeInteger(r.price)||r.price<=0)
        return '앱 주문의 접수 정보 또는 잔량을 증권사 내역과 대조 중입니다';
    }
    if(symbol && brokerOrders?.some(r=>r.symbol===symbol&&isOpenOrder(r)))
      return '같은 종목에 미체결 주문이 있습니다';
    return '';
  }
  function gateBlocks(symbol,own) {
    const blocks = [];
    if (lock) blocks.push(lock);
    if (stateError) blocks.push(stateError);
    if (!state.key) blocks.push(missingKey);
    if (state.stop.active) blocks.push('긴급 정지 상태입니다');
    if (kisStop) blocks.push('KIS.STOP 파일이 있어 주문이 중지되었습니다');
    const pending=pendingBlock(symbol,own);
    if (pending) blocks.push(pending);
    if (marketNow().phase !== 'open') blocks.push('현재 연속매매 주문 시간이 아닙니다');
    else if (quoteMode(+clock(),true)==='stale') blocks.push(delayedQuotes);
    else if (!recentQuote(quotes.get(symbol)) || !hasTrades(quotes.get(symbol)))
      blocks.push('이 종목의 시세가 지연되었거나 당일 거래를 확인하지 못했습니다');
    return blocks;
  }
  // 보유 목록에는 감시 대상이 아닌 ETF 등도 섞일 수 있어 매도도 당일 종목 원장과 대조한다.
  const cashStock = symbol => universeDay === today() && /^\d{6}$/.test(symbol) &&
    (isCashStock ? isCashStock(symbol) === true : universeList.some(s => s.symbol === symbol && ['KOSPI','KOSDAQ'].includes(s.market)));
  // 단타 예외는 제안 당시 권한과 현재 권한이 같은 경우에만 유효하다.
  const exitGrants = new WeakMap();
  // 고점 조건으로 만들어진 제안은 같은 보유분과 매도 근거가 유지될 때만 전송한다.
  const peakExits = new WeakMap();
  const peakBlock = '보유분 또는 고점 대비 매도 조건이 바뀌어 새 분석이 필요합니다';
  function peakChanged(p,account=balance) {
    const proof = peakExits.get(p);
    if (!proof) return false;
    const position = state.observedPeaks?.[p.symbol];
    const held = account?.holdings.find(h=>h.symbol===p.symbol);
    return !position || !held || accountError || position.since!==proof.since || position.entry!==proof.entry ||
      position.avg!==proof.avg || held.avgPrice!==proof.avg || position.shares!==proof.shares ||
      held.shares!==proof.shares || held.sellable<p.shares ||
      exitSignal(position,quotes.get(p.symbol)?.price)?.signal!==proof.signal ||
      exitSignal(position,p.limitPrice)?.signal!==proof.signal;
  }
  const allowsExit = (p, orders = brokerOrders) => {
    const grant = exitGrants.get(p);
    return p.side === 'sell' && grant?.intraday === true && grantValid(grant) &&
      intradaySellLimit(orders,p.symbol,today()) >= p.shares;
  };
  const reverseBlocked = p => (exitGrants.has(p) ||
    sameDayReverse([...(brokerOrders??[]),...state.orders],p.symbol,p.side,today())) && !allowsExit(p);
  const blocksOf = p => [...new Set([...gateBlocks(p.symbol), ...(p.day !== today() ? ['지난 거래일의 제안입니다'] : []),
    ...(p.quoteStop !== quoteStops.get(p.symbol) ? ['판단 중 거래 정지 또는 VI 신호가 있었습니다. 다시 분석하세요'] : []),
    ...(reverseBlocked(p)?['당일 반대매매 금지']:[]),
    ...(peakChanged(p)?[peakBlock]:[]),
    ...(!cashStock(p.symbol) ? ['국내 현물 주식으로 확인되지 않았습니다'] : []),
    // 제안을 만든 뒤에 손실 기준에 걸린 매수도 막는다.
    ...(p.side === 'buy' && Object.values(lossView).some(v => v.stopped) ? ['손실 기준에 도달해 신규 매수를 중단했습니다'] : []),
    ...p.blocks])];
  // 시스템 시각과 프로세스 경과 시간 양쪽으로 상한을 제한한다.
  // 역행·만료를 한 번이라도 확인한 권한은 시간 보정 뒤에도 다시 열리지 않는다.
  function timeLimit(duration, cutoff = Infinity) {
    const start = +clock(), first = monotonic(), until = Math.min(start + duration, cutoff);
    let lastWall = start, lastTick = first, live = true;
    return {until, isCurrent() {
      const wall = +clock(), tick = monotonic();
      live = live && wall >= lastWall && tick >= lastTick && wall < until && tick - first < until - start;
      lastWall = wall;
      lastTick = tick;
      return live;
    }};
  }
  const expired = p => p.expiredSeen || !p.validity.isCurrent();
  const statusOf = p => p.used ? 'used' : expired(p) ? 'expired' :
    blocksOf(p).length ? 'blocked' : 'ready';
  const termsOf = p => ({route:'SOR', id: p.id, symbol: p.symbol, name: p.name, side: p.side, shares: p.shares,
    limitPrice: p.limitPrice, amountKrw: p.amountKrw, feeKrw: p.feeKrw, day: p.day, createdAt: p.createdAt,
    expiresAt: p.expiresAt, account: accountMask});
  const bindingOf = p => sha(JSON.stringify([accountHash, p.id, p.symbol, p.side, p.shares, p.limitPrice, p.day, p.createdAt]));
  // 이번 회차 전체의 확정 조건만 서명한다. 시세나 다음 회차의 제안은 포함하지 않는다.
  function batchView() {
    if (closed || sending || analysis.running || analysis.error || analysis.reference || !analysis.at ||
        !state.key || lock || marketNow().phase !== 'open') return null;
    const items = proposals.filter(p => statusOf(p) === 'ready').map(termsOf)
      .sort((a,b) => (a.side === b.side ? a.symbol.localeCompare(b.symbol) : a.side === 'sell' ? -1 : 1));
    if (!items.length || new Set(items.map(p => p.symbol)).size !== items.length) return null;
    return {mode: demo ? 'demo' : 'live', at: analysis.at, day: today(), account: accountMask,
      expiresAt: new Date(Math.min(Date.parse(marketNow().approvalUntil), ...items.map(p => Date.parse(p.expiresAt)))).toISOString(), items};
  }
  const batchBinding = batch => sha(JSON.stringify(['stock-batch-v1', accountHash, batch]));
  function dayTerms(day = today(), intraday = false) {
    const until = Date.parse(day + 'T20:00:00+09:00');
    const binding = sha(JSON.stringify(['stock-daily-v2', demo, accountHash, state.key?.id, day, until,
      MODEL, LIMITS, EXIT_POLICY, HOLDING_TARGET, 'KR-CASH-SOR-LIMIT', 'scheduled-only', 15, intraday]));
    return {day, until, binding, intraday};
  }
  function commonBlock() {
    if (!state.key) return missingKey;
    if (stateError) return stateError;
    if (closed || lock || state.stop.active || kisStop) return lock || '주문이 중지되어 있습니다.';
    if (!state.auto.prepare || state.auto.intervalMin !== 15) return '실전 주문서 준비를 켜고 간격을 15분으로 설정하세요.';
    return '';
  }
  function dayBlock() {
    return commonBlock() || (!marketNow().analysisActive || +clock() >= dayTerms().until ?
      '확인된 거래일 07:30부터 20:00 전까지 가능합니다.' : '');
  }
  function reserveBlock(day) {
    if (day !== addDays(today(), 1) || +clock() < dayTerms().until || holiday(day))
      return '20시 이후 내일 하루만 사전 승인할 수 있습니다. 휴장일은 제외됩니다.';
    return commonBlock() || pendingBlock() || (!watcherConnected() ? '승인 프로그램 연결이 필요합니다.' :
      sending || dayGrant || reservation ? '이미 승인했거나 주문을 처리 중입니다.' :
      !accountAt || !balance || accountError || authError || seoulDay(new Date(accountAt)) !== today()
        ? '오늘 계좌 조회가 완료돼야 합니다.' : '');
  }
  function reservationView() {
    if (!reservation && +clock() < dayTerms().until) return;
    const day = reservation?.day ?? addDays(today(), 1);
    const reason = reservation ? '' : reserveBlock(day);
    return {day, until: new Date(dayTerms(day).until).toISOString(), reserved: !!reservation, intraday: reservation?.intraday === true,
      canStart: !reservation && !reason, reason};
  }
  // 서명한 날짜의 첫 주문 구간 전에만 전환한다. 실패한 예약은 다른 날로 넘기지 않는다.
  async function activateReservation() {
    const saved = reservation;
    if (!saved) return;
    const valid = () => saved.isCurrent() && !commonBlock() && !holiday(saved.day) &&
      saved.binding === dayTerms(saved.day,saved.intraday).binding && +clock() < saved.cutoff;
    const expire = () => {
      if (reservation !== saved) return;
      reservation = null;
      log('approval', 'info', '사전 승인 종료 · 오늘 자동주문은 다시 인증해야 합니다.');
      changed();
    };
    if (!valid()) return expire();
    if (today() !== saved.day || +clock() < saved.start || +clock() < nextActivationCheck || +clock() < authWaitUntil ||
        !watcherConnected() || !marketNow().analysisActive || sending || approval || syncing) return;
    nextActivationCheck = +clock() + 30000;
    try {
      // 자정에 캐시한 거래일 정보와 07:30 이전 조회를 승인 근거로 사용하지 않는다.
      if (!saved.checkedMarket) {
        const open = await kis.isTradingDay(saved.day, {refresh:true});
        if (today() === saved.day && typeof open === 'boolean') tradingDays.set(saved.day, open);
        if (reservation !== saved) return;
        if (open !== true) return expire();
        saved.checkedMarket = true;
      }
      if (syncing || !valid()) return;
      await syncAccount({orderable:false});
      await refreshCalendar(true);
    } catch (error) { noteFailure(error); return; }
    if (reservation !== saved) return;
    if (!valid()) return expire();
    if (today() !== saved.day || +clock() < saved.start || !watcherConnected() ||
        approval || dayStartBlock() || Date.parse(accountAt) < saved.start) return;
    reservation = null;
    scheduledBatch = null;
    dayGrant = saved;
    log('approval', 'ok', '사전 승인 활성화 · 지금부터 시작하는 새 정기 회차만 자동주문 허용');
    changed();
  }
  function grantValid(grant) {
    return !!grant && dayGrant === grant && grant.isCurrent() && !dayBlock() &&
      grant.binding === dayTerms(today(),grant.intraday).binding;
  }
  function dayStartBlock() {
    return dayBlock() || pendingBlock() || (quoteMode(+clock(),marketNow().phase==='open')==='stale' ? delayedQuotes :
      sending ? '진행 중인 주문을 먼저 확인하세요.' :
      !accountAt || !balance || accountError || authError || seoulDay(new Date(accountAt)) !== today()
        ? '오늘 계좌 조회가 완료돼야 합니다.' : '');
  }
  function dailyView(batch) {
    const active = grantValid(dayGrant);
    const reason = active ? '' : dayStartBlock();
    return {active, intraday: active && dayGrant.intraday, intradayDefault:true, holdingTarget:HOLDING_TARGET,
      canStart: !active && !reservation && !reason, reason, until: new Date(dayTerms().until).toISOString(),
      ...(reservation || +clock() >= dayTerms().until ? {next:reservationView()} : {}),
      ready: !!(active && batch && !approval && scheduledBatch === batchBinding(batch))};
  }
  function endDay() {
    dayGrant = null;
    reservation = null;
    revoke();
  }
  function revoke() {
    scheduledBatch = null;
    epoch++;
    approval = null;
    approvals.revoke();
  }

  // ---- 판단 ----
  let marketCash = null, cashAnchor = null;
  function cashPercent(){
    const age = +clock() - marketCash?.at;
    return age>=0 && age<20*60000 && marketCash.day===today() ? marketCash.percent : null;
  }
  function cashEstimate() {
    if (state.reserveCash) {
      if (!balance || !brokerOrders) return 0;
      return cashPlan(balance, cashPercent(), exposure({holdings:balance.holdings, orders:brokerOrders, sectorOf})).availableKrw;
    }
    const value = Number.isSafeInteger(balance?.d2DepositKrw) ? balance.d2DepositKrw : balance?.depositKrw;
    return Math.max(0, value ?? 0);
  }
  function completedSessions(day) {
    // 이번 회차의 종목이 공유하는 달력에 이미 확인한 개장일을 더한다. 주말·확인된 휴장은 제외한다.
    const dates = new Set([...tradingDays].filter(([d, open]) => open && d < day).map(([d]) => d));
    for (const symbol of roundSymbols) {
      for (const b of bars.get(symbol)?.bars ?? []) if (b.date < day) dates.add(b.date);
    }
    return [...dates].filter(d => !holiday(d)).sort().slice(-61);
  }
  function metrics(symbol, day, sessions) {
    const q = quotes.get(symbol);
    const past = (bars.get(symbol)?.bars ?? []).filter(b => b.date < day && b.close > 0);
    const done = past.slice(-20);
    if (!q || !(q.price > 0) || done.length < 20 || dayGap(done.at(-1).date, day) > 14) return null;
    const move = base => base > 0 ? Math.round((q.price / base - 1) * 10000) : 0;
    const volume = done.reduce((sum, b) => sum + (b.volume || 0), 0) / done.length;
    const previous = Number.isFinite(q.change) && q.price - q.change > 0 ? q.price - q.change : done.at(-1).close;
    const study=bars.get(symbol).study;
    const short=intraday?.peek(symbol);
    // n일 수익률에는 실제로 거래된 연속 n+1개 종가가 필요하다. 누락 전의 더 오래된 봉으로 채우지 않는다.
    let available = 0;
    for (let i = 1; i <= Math.min(past.length, 61); i++) {
      const b = past.at(-i);
      if (b.date !== sessions.at(-i) || !b.volume || dayGap(b.date, i === 1 ? day : past.at(1-i).date) > 14) break;
      available++;
    }
    const trend = n => available > n ? Math.round((past.at(-1).close / past.at(-1-n).close - 1) * 10000) : undefined;
    return {...short, ...(available < Math.min(past.length, 21) ? {historyGap:true} : {}),
      vol5Bps:available>5 ? volatilityBps(past,5) : undefined, vol20Bps:available>20 ? volatilityBps(past,20) : undefined,
      trend5:trend(5),trend20:trend(20),trend60:trend(60),dayBps:move(previous),
      ...(q.open>0 ? {gapBps:Math.round((q.open/previous-1)*10000),sinceOpenBps:move(q.open)} : {}),
      ...(available>=5 ? {aboveMa5Bps:move(study.ma5),weekBps:move(done.at(-5).close)} : {}),
      ...(available>=20 ? {aboveMa20Bps:move(study.ma20),monthBps:move(done[0].close),
        fromHighBps:move(Math.max(q.price,...done.map(b=>b.high ?? b.close))),
        volumeRatioPct:Math.round(done.at(-1).volume/volume*100)} : {})};
  }
  function buildRows(isHeld, canBuy, symbols, paper = false) {
    const rows = [], meta = [];
    const day = today(), sessions = completedSessions(day);
    const shortAllowed=!paper && dayGrant?.intraday===true && grantValid(dayGrant);
    for (const symbol of symbols) {
      if (!roundSymbols.has(symbol)) continue;
      const values = metrics(symbol, day, sessions);
      if (!values) continue;
      const held = isHeld(symbol);
      const side = held ? 'sell' : 'buy';
      const reversal = paper
        ? book.fills.some(f => f.symbol === symbol && f.day === today() && f.side !== side)
        : sameDayReverse([...(brokerOrders ?? []), ...state.orders], symbol, side, today());
      const intradayExit = shortAllowed && reversal && held && intradaySellLimit(brokerOrders,symbol,day)>0;
      const age = !paper && held ? holdingStage(state.observedPeaks?.[symbol],clock()) : null;
      rows.push({id: rows.length, held, eligible: !held && canBuy(symbol), sameDayLocked:reversal&&!intradayExit,
        ...(shortAllowed?{shortAllowed:true}:{}), ...(age!==null?{holdingStage:age}:{}),
        ...(intradayExit?{intradayExit:true}:{}),...(intraday?{entryReview:true}:{}),...values});
      meta.push(symbol);
    }
    return {rows, meta, exitGrant:!paper && rows.some(r=>r.intradayExit)?dayGrant:null,
      stops: new Map(meta.map(symbol => [symbol, quoteStops.get(symbol)]))};
  }
  function tradable(symbol) {
    const q = quotes.get(symbol);
    return cashStock(symbol) && universeList.some(r => r.symbol === symbol) && /^\d{6}$/.test(symbol) && !!sectorOf(symbol) &&
      q.halted === false && q.vi === false;
  }
  function realRows() {
    const symbols = focusSymbols();
    const held = balance ? exposure({holdings: balance.holdings, orders: brokerOrders, sectorOf}) : null;
    return buildRows(symbol => heldSymbols().includes(symbol), symbol => !!held && tradable(symbol) &&
      !brokerOrders.some(o => o.symbol === symbol && isOpenOrder(o)) &&
      maxShares({symbol, sector: sectorOf(symbol), price: alignPrice(quotes.get(symbol).price, 'buy'), held,
        cashKrw: cashEstimate()}) > 0, symbols);
  }
  function paperRows() {
    const symbols = focusSymbols();
    const value = paperView(book, Object.fromEntries([...quotes].map(([s, q]) => [s, q.price])));
    const held = exposure({holdings: value.holdings.map(h => ({...h, value: h.price * h.shares})), orders: [],
      sectorOf: symbol => book.positions[symbol]?.sector});
    return buildRows(symbol => !!book.positions[symbol], symbol => tradable(symbol) &&
      maxShares({symbol, sector: sectorOf(symbol), price: quotes.get(symbol).price, held, cashKrw: book.cash, paper: true}) > 0,
      symbols, true);
  }
  function checkRound(signal) {
    if (signal.aborted || closed) throw Error('정지로 분석을 중단했습니다.');
  }
  let budgetUntil=0;
  function onBudget(level) {
    const minutes=level==='exhausted'?60:30;
    budgetUntil=Math.max(budgetUntil,+clock()+minutes*60000);
    log('analysis','warn','AI 사용량 제한 · '+minutes+'분 동안 추가 판단을 보류합니다. 시세와 체결 확인은 계속합니다.');
  }
  async function judge({rows}, signal) {
    checkRound(signal);
    if (+clock()<budgetUntil) throw Error('AI 사용량 보호 중 · 기존 답을 재사용하지 않습니다.');
    const request = timeLimit(PROPOSAL_MS);
    const context = derivativeRisk && marketNow().phase==='open' ? await derivativeRisk().catch(()=>({})) : {};
    checkRound(signal);
    const answer = await astra(structuredClone(rows), {signal, context, onBudget});
    checkRound(signal);
    if (!request.isCurrent()) throw Error('분석 시각이 바뀌었거나 5분이 지나 판단을 폐기했습니다.');
    return validateAnswer(rows, answer).map((draft, i) => decisionCircuit(rows[i],
      {action: draft.action, reason: clean(draft.reason)}));
  }
  async function prepareData(signal) {
    await refreshCalendar();
    checkRound(signal);
    try { await refreshUniverse(); }
    catch (error) {
      throw Error('종목 목록을 불러오지 못했습니다: ' + clean(error));
    }
    checkRound(signal);
    let accountOk = true;
    await syncAccount({orderable: false}).catch(() => { accountOk = false; });
    checkRound(signal);
    roundSymbols = await pollQuotes(watchSymbols(), {withBars: true, signal}) ?? new Set();
    checkRound(signal);
    if (nasdaqChange) {
      const nasdaq = await nasdaqChange().catch(()=>null);
      checkRound(signal);
      const changes = [...roundSymbols].map(symbol=>{
        const q=quotes.get(symbol);
        return Number.isFinite(q?.change) && q.price>0 && q.price>q.change
          ? 100*q.change/(q.price-q.change) : null;
      });
      const at=+clock(), day=today(), slot=Math.floor(at/900000);
      const previous=cashAnchor?.day===day ? cashAnchor : null;
      let percent=cashTarget(changes,watchSymbols().length,nasdaq,previous?.percent);
      if(percent!==null){
        if(previous?.slot===slot)percent=Math.max(percent,previous.percent);
        cashAnchor={slot,day,percent};
      }
      marketCash={at,day,percent};
    }
    subscribe();
    if(intraday){
      stage('analysis','running','1분봉·거래량·뉴스·공시 제목 확인 중');
      for(const symbol of focusSymbols()){
        checkRound(signal);
        if(sending)break;
        if(roundSymbols.has(symbol))await intraday.read(symbol,{force:true});
      }
    }
    checkRound(signal);
    return accountOk;
  }
  function record(meta, answers, {reference, paper = false, accountOk = false}) {
    const at = stamp();
    lastCircuit = {at, reference, paper, rows: meta.map((symbol, i) =>
      ({symbol, name: nameOf(symbol), at, reference, ...answers[i]}))};
    if (!paper) {
      const day = today();
      const series = new Map([...roundSymbols].map(symbol => [symbol, bars.get(symbol)?.bars]));
      history.forward = updateForward(history.forward, {
        today: day, series, sessions: [...tradingDays].filter(([, open]) => open).map(([date]) => date),
        rows: accountOk && !reference ? lastCircuit.rows : []
      });
      forward = forwardSummary(history.forward, day);
      forwardDay = day;
    }
    history.judgements.unshift(...meta.map((symbol, i) => ({at, symbol, name: nameOf(symbol),
      action: answers[i].action, reason: answers[i].reason, price: quotes.get(symbol)?.price ?? null, reference,
      ...(answers[i].peakExit ? {peakExit:answers[i].peakExit,baseAction:answers[i].modelAction}:{}),
      ...(paper ? {paper: true} : {})})));
    history.judgements.length = Math.min(history.judgements.length, 200);
    saveHistory();
    changed();
    return at;
  }
  async function propose(symbol, side, reason, reference, validity, quoteStop, exitGrant, judged) {
    const concern=side==='buy'&&!reference?await checkBuy(symbol,judged):'';
    const q = await fetchQuote(symbol);
    const limitPrice = alignPrice(q.price, side), sector = sectorOf(symbol);
    let buyable = null, shares = 0;
    if (side === 'buy') {
      const held = exposure({holdings: balance.holdings, orders: brokerOrders, sectorOf});
      shares = maxShares({symbol, sector, price: limitPrice, held, cashKrw: cashEstimate()});
      try {
        buyable = await kis.buyable(symbol, limitPrice);
        const cashKrw = Math.min(cashEstimate(), buyable.amountKrw);
        shares = Math.max(0, Math.min(buyable.shares, maxShares({symbol, sector, price: limitPrice, held, cashKrw})));
      } catch { buyable = null; }
    } else {
      shares = balance.holdings.find(h => h.symbol === symbol)?.sellable ?? 0;
      shares = Math.min(shares, Math.floor(LIMITS.sellOrderKrw / limitPrice));
      if (exitGrant) {
        if (!exitGrant.intraday || !grantValid(exitGrant)) return null;
        shares = Math.min(shares, intradaySellLimit(brokerOrders,symbol,today()));
      }
    }
    if (!(shares >= 1)) {
      log('risk', 'warn', nameOf(symbol) + ' ' + (side === 'buy' ? '매수' : '매도') + ' 가능한 수량이 없어 제안하지 않았습니다.');
      return null;
    }
    const blocks = orderBlocks({side, symbol, shares, price: limitPrice, sector, balance, orders: brokerOrders, intraday:!!exitGrant,
      sectorOf, buyable, loss: lossView, reserveCash:state.reserveCash, cashPercent:cashPercent(), today: today()});
    if (q.halted !== false) blocks.push('거래 정지 상태를 확인할 수 없거나 정지 종목입니다');
    if (q.vi !== false) blocks.push('VI 발동 상태이거나 확인할 수 없습니다');
    if (stateError) blocks.push('상태 저장 복구 후 다시 분석하세요');
    if (!hasTrades(q) || !recentQuote(q)) blocks.push('시세가 지연되었거나 당일 거래가 확인되지 않습니다');
    if (concern) blocks.push(concern);
    if (reference) blocks.push('장 시간 외 참고용 판단이라 주문할 수 없습니다');
    if (!validity.isCurrent()) return null;
    const now = clock(), createdAt = now.toISOString(), day = seoulDay(now);
    const amountKrw = shares * limitPrice;
    const proposal = {id: sha(JSON.stringify([symbol, side, shares, limitPrice, day, createdAt, !!exitGrant])).slice(0, 32),
      symbol, name: nameOf(symbol), side, shares, limitPrice, amountKrw, feeKrw: estimateFee(side, amountKrw),
      price: q.price, reason, createdAt, validity, expiresAt: new Date(validity.until).toISOString(), day, sector,
      blocks, quoteStop, judged, used: false};
    if(exitGrant)exitGrants.set(proposal,exitGrant);
    return proposal;
  }
  // prepared 가 참이면 모의 판단과 함께 재사용할 수 있게 입력과 답을 돌려준다.
  async function analyze({automatic = false,recovery=false} = {}) {
    if (analysis.running) fail('busy', '분석이 이미 실행 중입니다.');
    if (sending) fail('busy', '주문 전송 중에는 분석할 수 없습니다.');
    analysis.running = true;
    analysis.error = null;
    revoke();
    stage('analysis', 'running', 'Astra 판단 요청 중');
    const signal = stopping.signal;
    const revision = prepareRevision;
    const checkPreparation = () => {
      checkRound(signal);
      if (automatic && revision !== prepareRevision) throw Error('준비 설정이 바뀌어 이전 자동 회차를 중단했습니다.');
    };
    try {
      await refreshCalendar();
      const startSession = marketNow();
      const initiallyStopped = state.stop.active || kisStop;
      const accountOk = await prepareData(signal);
      checkPreparation();
      const input = realRows();
      analysis.refreshed = roundSymbols.size;
      analysis.requested = watchSymbols().length;
      analysis.judged = input.rows.length;
      if (!input.rows.length) throw Error(networkGap?'시세 통신 연속 실패 · 연결 복구 대기':
        '분석 자료 부족 · 시세와 일봉 갱신 '+analysis.refreshed+'/'+analysis.requested+'종목 · 완료 일봉 20개 필요');
      const drafts = await judge(input, signal);
      const validity = timeLimit(PROPOSAL_MS, Date.parse(startSession.approvalUntil) || Infinity);
      await refreshKisStop();
      checkPreparation();
      // 100종목 자료 수집과 모델 판단 중 시세 유효 시간이 지났다면 보유분만 다시 확인한다.
      const heldAtReview = accountOk ? new Set(heldSymbols()) : new Set();
      const missed = new Set([...heldAtReview].filter(s=>!input.rows[input.meta.indexOf(s)]?.held));
      if (accountOk && !recovery && !initiallyStopped && startSession.phase==='open') {
        for (const [i,symbol] of input.meta.entries()) {
          const row=input.rows[i];
          if (!row.held || row.sameDayLocked || drafts[i].action!=='hold' ||
              recentQuote(quotes.get(symbol))) continue;
          if (marketNow().approvalUntil!==startSession.approvalUntil || state.stop.active || kisStop) break;
          try { await fetchQuote(symbol); }
          catch { if(heldAtReview.has(symbol))missed.add(symbol); }
          checkPreparation();
        }
      }
      const reference = recovery || initiallyStopped || state.stop.active || kisStop ||
        startSession.phase !== 'open' || startSession.approvalUntil !== marketNow().approvalUntil;
      const positions = state.observedPeaks;
      const answers = !accountOk || reference ? drafts : drafts.map((answer,i)=>{
        const symbol=input.meta[i], q=quotes.get(symbol);
        if (!usablePrice(q) || !cashStock(symbol)) return answer;
        return applyPeakExit(input.rows[i],answer,positions?.[symbol],q.price,
          input.exitGrant?.intraday===true && grantValid(input.exitGrant));
      });
      const judgedAt = record(input.meta, answers, {reference, accountOk});
      const next = [];
      if (accountOk && !(automatic && reference)) for (let i = 0; i < input.meta.length; i++) {
        checkPreparation();
        if (!validity.isCurrent()) break;
        if (answers[i].action === 'hold') continue;
        try {
          const symbol = input.meta[i];
          const p = await propose(symbol, answers[i].action, answers[i].reason, reference, validity, input.stops.get(symbol),
            input.rows[i].intradayExit ? input.exitGrant : null,
            {newsCount: input.rows[i].newsCount, highRisk: input.rows[i].highRisk});
          if (p) {
            if (answers[i].peakExit) {
              peakExits.set(p,{...positions[symbol],signal:answers[i].peakExit});
              if (peakChanged(p)) p.blocks.push(peakBlock);
            }
            next.push(p);
            try { p.review = reviewProposal(input.rows[i], bars.get(p.symbol)?.bars ?? [], p.day, p.side, p); }
            catch { p.review = null; } // 참고 수치 오류는 기존 주문 조건에 영향을 주지 않는다.
            if (p.review) p.review.costWarning = answers[i].checks.find(c => c.key === 'cost' && c.state === 'warn')?.detail ?? null;
          }
        } catch (error) { log('risk', 'warn', nameOf(input.meta[i]) + ' 제안을 만들지 못했습니다: ' + clean(error)); }
      }
      await refreshKisStop();
      checkPreparation();
      // 자동 회차가 끝날 때 사용자가 승인 중이면 그 제안을 바꾸지 않는다.
      if (!(automatic && (sending || approval?.isCurrent()))) proposals = next;
      Object.assign(analysis, {at: judgedAt, reference});
      if(accountOk&&!reference){
        // 회차가 끝난 뒤에만 공개한다. 제안·접수·체결 건수는 판단 건수와 따로 센다.
        const count=action=>answers.filter(a=>a.action===action).length;
        lastReview={day:today(),at:judgedAt,held:heldAtReview.size,checked:heldAtReview.size-missed.size,
          buy:count('buy'),sell:count('sell'),hold:count('hold'),peak:answers.filter(a=>a.peakExit).length};
        if(missed.size)log('risk','warn','매도 검토 자료 부족 · '+[...missed].map(nameOf).join(', '));
      }
      const deferred = answers.filter(a => a.modelAction === 'buy' && a.action === 'hold').length;
      stage('analysis', 'ok', input.rows.length + '종목 판단 · 매수 보류 ' + deferred + '건' + (reference ? ' (장외 참고)' : ''));
      const ready = next.filter(p => statusOf(p) === 'ready').length;
      if (!accountOk) stage('risk', 'blocked', '계좌 확인 실패 — 제안 없음');
      else if (next.length && !ready) stage('risk', 'blocked', blocksOf(next[0])[0] ?? '제안이 만료되었습니다');
      else stage('risk', 'ok', next.length ? '통과 ' + ready + '건 / 제안 ' + next.length + '건' : '주문 제안 없음');
      stage('approval', ready ? 'waiting' : 'idle', ready ? '패스키 승인 대기 ' + ready + '건' : '');
      return {input, answers:drafts, validity};
    } catch (error) {
      // 분석 오류 뒤 이전 회차의 단건 제안이 다시 승인 가능한 상태로 남지 않게 한다.
      proposals = [];
      revoke();
      analysis.error = clean(error);
      stage('analysis', 'blocked', analysis.error);
      stage('risk', 'blocked', '새 분석 실패 · 이전 제안 폐기');
      stage('approval', 'idle');
      log('analysis', 'warn', '분석 실패: ' + analysis.error);
      throw problem('astra', analysis.error);
    } finally {
      analysis.running = false;
      changed();
      job('export', exportNow);
    }
  }

  // ---- 자동 운용: 판단·제안·가상계좌까지만 ----
  async function paperRun(reuse, signal, session, revision) {
    // 자료 수집·판단·가격 조회 사이의 정지와 장 전환도 같은 회차에 속한다.
    let validity = reuse?.validity;
    const current = () => {
      checkRound(signal);
      const market = marketNow();
      const active = !paperUnavailable && paperRevision === revision && state.auto.paper &&
        !state.stop.active && !kisStop && market.phase === 'open' &&
        market.day === session.day && market.approvalUntil === session.approvalUntil;
      if (active && validity && !validity.isCurrent()) throw Error('모의 판단이 만료되어 가상 체결을 생략했습니다.');
      return active;
    };
    if (!current()) return;
    const input = paperRows();
    if (!input.rows.length) throw Error('모의 판단에 필요한 시세와 완료 일봉이 없습니다.');
    let answers;
    if (reuse) {
      const byCode=new Map(reuse.input.meta.map((s,i)=>[s,reuse.answers[i]]));
      answers=input.rows.map((r,i)=>{
        const a=byCode.get(input.meta[i]);
        return a && !r.sameDayLocked && (a.action==='sell' ? r.held : a.action==='buy' ? r.eligible : true) ? a : {action:'hold'};
      });
    }
    else {
      answers = await judge(input, signal);
      validity = timeLimit(PROPOSAL_MS, Date.parse(session.approvalUntil));
      await refreshKisStop();
      if (!current()) return;
      const at = record(input.meta, answers, {reference: false, paper: true});
      Object.assign(analysis, {at, reference: false});
    }
    // 실전 회차와 공유하는 판단 객체는 변경하지 않는다.
    answers=answers.map((answer,i)=>{
      const symbol=input.meta[i], pos=book.positions[symbol];
      if(!pos || answer.action!=='hold' || input.rows[i].sameDayLocked ||
         book.fills.some(f=>f.day===today()&&f.symbol===symbol&&f.side==='buy'))return answer;
      const review=exitSignal({avg:pos.avgPrice,peak:pos.peak??pos.price},quotes.get(symbol)?.price);
      if(!review)return answer;
      return {action:'sell',peakExit:review.signal,reason:'모의 '+review.signal+' · 고점 대비 '+review.dropBps+'bp'};
    });
    // 판단에 걸린 시간 사이의 가격으로 체결한다.
    for (let i = 0; i < input.meta.length; i++) {
      if (answers[i].action === 'hold') continue;
      if (!current()) return;
      await fetchQuote(input.meta[i]);
    }
    await refreshKisStop();
    if (!current()) return;
    const nextBook = paperStep(book, {at: stamp(), day: today(),
      prices: Object.fromEntries([...quotes].map(([s, q]) => [s, q.price])),
      decisions: input.meta.map((symbol, i) => {
        const q = quotes.get(symbol);
        const position = book.positions[symbol];
        const changedExit = answers[i].peakExit && (!position ||
          exitSignal({avg:position.avgPrice,peak:position.peak??position.price},q.price)?.signal!==answers[i].peakExit);
        return {symbol, name: nameOf(symbol), sector: sectorOf(symbol), price: q.price,
          action: changedExit || !cashStock(symbol) || q.halted !== false || q.vi !== false || !hasTrades(q) || !recentQuote(q) ||
            (reuse?.input.stops ?? input.stops).get(symbol) !== quoteStops.get(symbol) ||
            (answers[i].action === 'buy' && intraday && buyConcern(intraday.peek(symbol), input.rows[i])) ? 'hold' : answers[i].action};
      })});
    // 저장을 완료한 원장만 공개한다. 실패 시 직전 잔고를 유지하고 다음 회차에서 다시 계산한다.
    try {
      if (!validPaper(nextBook)) throw Error('invalid');
      await store.write('paper.json', nextBook);
    } catch {
      paperError = '모의 원장을 저장하지 못해 이번 회차를 반영하지 않았습니다. 저장 공간과 쓰기 권한을 확인하세요.';
      throw Error(paperError);
    }
    // 목록은 최근 1,000건에서 고정된다. 모의 운용은 종목별 신규 매수 또는 전량 매도만 한다.
    const filled = input.meta.filter(s => !!book.positions[s] !== !!nextBook.positions[s]).length;
    book = nextBook;
    paperError = null;
    if (filled) log('fill', 'info', '가상계좌 모의 체결 ' + filled + '건');
    changed();
  }
  const autoEnabled = () => !readOnly && !stateError && !state.stop.active && !kisStop &&
    (state.auto.prepare || state.auto.paper && !paperUnavailable);
  async function autoRun() {
    const {paper, prepare, intervalMin} = state.auto;
    const revision = paperRevision;
    const market=marketNow();
    if (!autoEnabled() || !market.analysisActive) return;
    if (analysis.running || sending || +clock() < nextAutoAt) return;
    // 사용자가 승인하는 중에는 제안을 바꾸지 않는다.
    if (approval?.isCurrent()) return;
    const base=Date.parse(today()+'T07:30:00+09:00'), step=intervalMin*60000;
    const close=Date.parse(today()+'T20:00:00+09:00');
    nextAutoAt = +clock()>=close ? Date.parse(market.nextOpen) :
      Math.min(close,base+(Math.floor((+clock()-base)/step)+1)*step);
    const signal = stopping.signal;
    const paperOnly = !prepare && paper && market.phase === 'open';
    if (paperOnly) {
      // 자료가 모자라거나 중간에 실패해도 예전 주문 제안과 모의 회차를 섞지 않는다.
      proposals = [];
      revoke();
      lastCircuit = {at: null, reference: false, paper: true, rows: []};
      Object.assign(analysis, {running: true, at: null, reference: false, error: null});
      stage('analysis', 'running', '모의 판단 자료 확인 중');
      stage('approval', 'idle');
    }
    try {
      let real;
      if (prepare) {
        const authorized = dayGrant;
        real = await analyze({automatic: true});
        const batch = batchView();
        if (batch && !approval && grantValid(authorized)) {
          scheduledBatch = batchBinding(batch);
          stage('approval', 'waiting', '당일 패스키 승인 · 정기 회차 ' + batch.items.length + '건 재검사 대기');
        }
        const ready = proposals.filter(p => statusOf(p) === 'ready');
        if (ready.length) log('approval', 'info', (scheduledBatch ? '자동주문 검사 대기 ' : '승인 대기 ') + ready.length + '건: ' +
          ready.map(p => p.name + ' ' + (p.side === 'buy' ? '매수' : '매도') + ' ' + p.shares + '주').join(', '));
      } else if (paperOnly) await prepareData(signal);
      if (paper && !paperUnavailable && market.phase==='open' && (!prepare || !analysis.reference))
        await paperRun(real, signal, market, revision);
      if (paperOnly) stage('analysis', lastCircuit.at ? 'ok' : 'idle',
        lastCircuit.at ? '모의 운용 회차 종료' : '설정 또는 거래 시간이 바뀌어 모의 판단 생략');
    } catch (error) {
      if (paperOnly) {
        analysis.error = clean(error);
        stage('analysis', 'blocked', analysis.error);
      }
      log('analysis', 'warn', '자동 운용 회차 실패: ' + clean(error));
    } finally {
      if (paperOnly) {
        analysis.running = false;
        changed();
      }
    }
  }

  // ---- 승인·전송 ----
  const findProposal = id => proposals.find(p => p.id === id) ?? fail('proposal', '주문 제안이 없거나 바뀌었습니다. 다시 분석하세요.');
  async function ready(id) {
    await refreshCalendar(true);
    const p = findProposal(id), status = statusOf(p);
    if (status === 'used') fail('used', '이미 사용한 주문 제안입니다.');
    if (status === 'expired') fail('expired', '제안이 만료되었습니다. 다시 분석하세요.');
    if (status !== 'ready') fail('blocked', blocksOf(p).join(' · '));
    return p;
  }
  async function authenticate(work) {
    try { return await work(); }
    catch (error) {
      if (error?.code && typeof error.code === 'string' && error.message !== 'blocked') throw error;
      fail('auth', '패스키 인증에 실패했거나 인증이 만료되었습니다.');
    }
  }
  async function guard(p, own) {
    await refreshCalendar(true);
    const blocks = gateBlocks(p.symbol,own);
    if(reverseBlocked(p))blocks.push('당일 반대매매 금지');
    if (!cashStock(p.symbol)) blocks.push('국내 현물 주식으로 확인되지 않았습니다');
    if (expired(p)) blocks.push('제안이 만료되었습니다');
    if (p.day !== today()) blocks.push('지난 거래일의 제안입니다');
    if (blocks.length) fail('blocked', blocks.join(' · '));
  }
  // 전송 경로 전체가 공유한다. 서버 재시작 직후에도 이전 프로세스의 마지막 주문을 보호한다.
  let nextOrderAfter = state.orders.length ? monotonic() + ORDER_GAP_MS : 0;
  async function sendApproved(p, ticket, startEpoch) {
    const alive = () => {
      if (epoch !== startEpoch || state.stop.active) fail('stopped', '긴급 정지 또는 승인 취소로 전송하지 않았습니다.');
      if (!ticket.isCurrent()) fail('expired', '승인 시간이 만료되어 전송하지 않았습니다.');
      if (reverseBlocked(p)) fail('blocked','당일 거래 권한 또는 매도 가능 수량이 바뀌었습니다.');
      if (kisStop || lock || stateError || closed || !cashStock(p.symbol) || marketNow().phase !== 'open' || p.day !== today() ||
          expired(p)) fail('blocked', '전송 대기 중 거래 조건이 바뀌었습니다.');
      if (p.side === 'buy' && Object.values(lossView).some(v => v.stopped))
        fail('risk', '전송 대기 중 손실 기준에 도달했습니다.');
    };
    if (state.used.includes(p.id) || state.orders.some(o => o.id === p.id)) fail('used', '이미 사용한 주문 제안입니다.');
    // 대기 후에 시세·계좌·위험 검사를 새로 한다. 대기로 승인 기한을 연장하지 않는다.
    while (monotonic() < nextOrderAfter) {
      alive();
      const left = Math.ceil(nextOrderAfter - monotonic());
      if (+clock() + left >= Math.min(ticket.until, Date.parse(p.expiresAt)))
        fail('expired', '주문 간격 11초를 확보할 수 없어 남은 전송을 중단했습니다.');
      stage('order', 'waiting', '직전 주문 응답 후 11초 간격 대기');
      await waitGap(Math.max(1,Math.min(500,left)), undefined, {signal: stopping.signal});
    }
    alive();
    await guard(p);
    stage('order', 'running', p.name + ' 전송 전 확인 중');
    if(p.side==='buy'&&intraday){
      const concern=await checkBuy(p.symbol,p.judged);
      if(concern)fail('blocked',concern);
      alive();
    }
    // 전송 직전 재조회. 하나라도 실패하면 보내지 않는다.
    await fetchQuote(p.symbol).catch(error => fail('quote', '시세를 다시 확인하지 못했습니다: ' + clean(error)));
    const checkQuote = () => {
      const q = quotes.get(p.symbol);
      if (q?.halted !== false) fail('blocked', '거래 정지 상태라 전송하지 않았습니다.');
      if (q.vi !== false) fail('blocked', 'VI 상태라 전송하지 않았습니다.');
      if (p.quoteStop !== quoteStops.get(p.symbol)) fail('blocked', '거래 정지 또는 VI 신호가 있어 다시 분석해야 합니다.');
      if (!recentQuote(q) || !hasTrades(q)) fail('blocked', '시세가 지연되었거나 당일 거래가 확인되지 않습니다.');
      if (peakChanged(p)) fail('blocked',peakBlock);
      if (!(Math.abs(q.price - p.limitPrice) <= p.limitPrice * 0.01))
        fail('blocked', '현재가가 지정가에서 1% 넘게 벗어났습니다. 다시 분석하고 인증하세요.');
      if (sectorOf(p.symbol) !== p.sector) fail('blocked', '업종 정보가 바뀌었거나 확인되지 않습니다.');
    };
    checkQuote();
    const data = await readAccount({freshRealized: true})
      .catch(error => fail('sync', '계좌를 다시 확인하지 못했습니다: ' + clean(error)));
    // 다른 조회와 겹쳐도 이번에 읽은 값으로만 검사한다.
    const saving = applyAccount(data);
    const openToday = data.orders.filter(o => !o.day || o.day === data.day);
    const lossAtGo = updateLoss(state.loss, {day: data.day, balance: data.balance, realized: data.realized}).view;
    await saving;
    for (const symbol of new Set([...data.balance.holdings.filter(h => h.shares > 0).map(h => h.symbol),
      ...openToday.filter(isOpenOrder).map(o => o.symbol)]))
      if (!sectorOf(symbol)) await fetchQuote(symbol).catch(() => {});
    let buyable = null;
    if (p.side === 'buy') buyable = await kis.buyable(p.symbol, p.limitPrice)
      .catch(error => fail('blocked', '주문 가능 금액을 확인하지 못했습니다: ' + clean(error)));
    const blocks = orderBlocks({side: p.side, symbol: p.symbol, shares: p.shares, price: p.limitPrice, sector: p.sector,
      intraday: allowsExit(p, openToday),
      balance: data.balance, orders: openToday, sectorOf, buyable, loss: lossAtGo, reserveCash:state.reserveCash, cashPercent:cashPercent(), today: today()});
    if (data.day !== today()) blocks.push('조회 중 날짜가 바뀌었습니다');
    if (peakChanged(p,data.balance)) blocks.push(peakBlock);
    if (blocks.length) {
      stage('risk', 'blocked', blocks[0]);
      fail('risk', blocks.join(' · '));
    }
    alive();
    checkQuote();
    stage('risk', 'ok', p.name + ' 전송 전 검사 통과');

    const knownBefore = data.orders.map(o => Number(o.orderNo)).filter(n => n > 0);
    let order = null, posted = false, cause = null;
    // submitCash 는 확인 조회(GET) 뒤 POST 를 한 번 보낸다. 의도를 디스크에 남긴 다음에만 POST 를 통과시킨다.
    const request = async req => {
      if (req.method === 'GET') return kis.request(req);
      if (req.method !== 'POST' || order) throw Error('blocked');
      await guard(p);
      alive();
      checkQuote();
      const at = stamp();
      order = {id: p.id, day: p.day, time: hhmmss(clock()), symbol: p.symbol, name: p.name, side: p.side, route: 'SOR',
        shares: p.shares, price: p.limitPrice, orderNo: null, status: 'sending', filled: 0, filledAmount: 0,
        // 최근 판단 200건에서 빠져도 마감 복기가 가능하도록 로컬 원장에만 남긴다.
        decisionReason: clean(p.reason), source: 'app', knownBefore, createdAt: at, updatedAt: at};
      state.orders.push(order);
      state.used.push(p.id);
      state.used = state.used.slice(-500);
      p.used = true;
      await saveState();
      await guard(p, order);
      alive();
      const beforeSend = () => {
        checkStopAtSend();
        alive();
        checkQuote();
        if (monotonic() < nextOrderAfter) fail('blocked', '주문 간격 11초 미충족');
      };
      beforeSend();
      posted = true;
      try { return await kis.request({...req, beforeSend}); }
      catch (error) { cause = error; throw error; }
      finally { nextOrderAfter = monotonic() + ORDER_GAP_MS; }
    };
    let receipt;
    try {
      stage('order', 'running', p.name + ' 전송 중');
      receipt = await submitCash({request, account: kis.account, route: 'SOR', side: p.side, symbol: p.symbol,
        shares: p.shares, price: p.limitPrice});
    } catch (error) {
      // 증권사가 거절했거나 전송 전에 실패한 것이 분명할 때만 '거부'로 끝낸다.
      if (posted && (cause?.sent === false || cause?.code === 'KIS_REJECTED')) {
        const reason = cause.sent === false ? '전송하지 못했습니다' : '한국투자증권이 주문을 거부했습니다';
        Object.assign(order, {status: 'rejected', note: clean(cause), updatedAt: stamp()});
        await persist();
        stage('order', 'blocked', reason);
        log('order', 'block', p.name + ' ' + reason + ': ' + clean(cause));
        fail('rejected', reason + '. 주문은 접수되지 않았습니다. ' + clean(cause));
      }
      if (posted) {
        Object.assign(order, {status: 'unconfirmed', updatedAt: stamp()});
        await persist();
        stage('order', 'blocked', '결과 불명 — 증권사에서 확인하세요');
        const issue = (!cause ? '접수증 검증 실패' :
          ({KIS_NETWORK:'응답 수신 실패', KIS_HTTP:'HTTP 오류', KIS_INVALID:'응답 검증 실패'})[cause.code] || '전송 결과 미확인') +
          (cause?.why ? ' (' + cause.why + ')' : '');
        log('order', 'block', p.name + ' · ' + issue + ' · 증권사 내역 확인 전 재전송 금지', order.id);
        fail('unconfirmed', '주문 결과를 확인하지 못했습니다. 다시 보내지 않았습니다. 한국투자증권에서 주문 내역을 확인하세요.');
      }
      if (order) {
        Object.assign(order, {status: 'rejected', note: '전송 전에 차단 (증권사로 보내지 않음)', updatedAt: stamp()});
        await persist();
      }
      stage('order', 'blocked', '전송하지 않음');
      fail('blocked', '주문 전 확인에서 차단되어 전송하지 않았습니다.');
    }
    Object.assign(order, {status: 'accepted', orderNo: receipt.orderNo, updatedAt: stamp()});
    await persist();
    stage('order', 'ok', p.name + ' 접수');
    stage('approval', 'idle');
    stage('fill', 'waiting', p.name + ' 체결 대기');
    log('order', 'ok', p.name + ' ' + (p.side === 'buy' ? '매수' : '매도') + ' ' + p.shares + '주 ' +
      p.limitPrice.toLocaleString('ko-KR') + '원 접수');
    return {orderNo: receipt.orderNo};
  }

  // 인증한 목록의 순서와 조건을 고정한다. 매 주문마다 단건과 동일한 위험 검사를 다시 한다.
  async function sendBatch(current, response, authorizedDay = null) {
    const {id, binding, batch} = current;
    const startEpoch = epoch;
    const sameBatch = () => {
      if (epoch !== startEpoch || closed || !current.isCurrent() || +clock() >= Date.parse(batch.expiresAt) ||
          batchBinding(batchView()) !== binding) fail('changed', '승인할 목록이나 거래 조건이 바뀌었습니다. 다시 확인하세요.');
    };
    sameBatch();
    // 첫 await 전에 요청을 소모한다. 다른 탭의 중복 전송은 통과시키지 않는다.
    approval = null;
    sending = true;
    let finished;
    sendingDone = new Promise(done => { finished = done; });
    const accepted = [];
    try {
      let ticket;
      if (authorizedDay) {
        if (!grantValid(authorizedDay)) fail('auth', '당일 자동주문 승인이 만료됐습니다.');
        ticket = timeLimit(TICKET_MS, Math.min(Date.parse(batch.expiresAt), authorizedDay.until));
      } else {
        const key = await authenticate(() => approvals.verify(state.key, id, binding, response));
        if (epoch !== startEpoch || closed || !current.isCurrent()) fail('auth', '인증이 만료되거나 취소됐습니다.');
        await authenticate(() => approvals.consume(id, binding));
        ticket = timeLimit(TICKET_MS, Date.parse(batch.expiresAt));
        state.key = key;
        await saveState();
      }
      const active = () => {
        if (epoch !== startEpoch || closed || state.stop.active || kisStop || lock ||
            (authorizedDay && !grantValid(authorizedDay))) fail('stopped', '정지 또는 취소로 남은 주문을 중단했습니다.');
        if (!ticket.isCurrent()) fail('expired', '인증 유효시간이 끝나 남은 주문을 중단했습니다.');
        if (analysis.at !== batch.at || today() !== batch.day || marketNow().phase !== 'open')
          fail('changed', '거래 시간이나 회차가 바뀌었습니다.');
      };
      stage('approval', 'ok', '이번 회차 ' + batch.items.length + (authorizedDay ? '건 당일 자동주문 승인' : '건 패스키 승인 완료'));
      for (const item of batch.items) {
        active();
        if (accepted.length) {
          const previous = accepted.at(-1);
          await syncAccount({orderable:false});
          active();
          const o=state.orders.find(row=>row.id===previous.id);
          if (!o || o.orderNo!==previous.orderNo || !['filled','open','partial'].includes(o.status) || pendingBlock(item.symbol))
            fail('pending','앞선 주문 정보나 다음 종목의 미체결 상태를 확인하세요. 남은 전송을 중단했습니다.');
        }
        const p = await ready(item.id);
        active();
        if (JSON.stringify(termsOf(p)) !== JSON.stringify(item)) fail('changed', '주문 조건이 바뀌었습니다.');
        const receipt = await sendApproved(p, ticket, startEpoch);
        accepted.push({id: p.id, name: p.name, orderNo: receipt.orderNo});
      }
      return {accepted, total: batch.items.length};
    } catch (error) {
      // 당일 승인 회차에서 응답을 잃으면 전송 잠금을 유지한 채 원장만 한 번 조회한다.
      if (authorizedDay && error.code === 'unconfirmed' && grantValid(authorizedDay)) {
        const item = batch.items[accepted.length];
        const order = state.orders.find(o => o.id === item?.id && o.status === 'unconfirmed' && !o.orderNo);
        if (order) {
          const synced = await syncAccount({orderable:false}).then(()=>true,()=>false);
          const matches = (brokerOrders ?? []).filter(r => sameTerms(order,r) &&
            Number(r.orderNo)>0 && !order.knownBefore?.includes(Number(r.orderNo)));
          const row = matches[0];
          if (synced && matches.length===1 && row.orderNo===order.orderNo &&
              Math.abs(Date.parse(row.day+'T'+row.time+'+09:00')-Date.parse(order.createdAt))<=60000 &&
              ['filled','open','partial'].includes(row.status) && order.status===row.status &&
              row.filled===order.filled && row.filled+row.remaining===order.shares &&
              !pendingBlock() && grantValid(authorizedDay) && dayGrant===authorizedDay) {
            accepted.push({id:order.id,name:order.name,orderNo:order.orderNo});
            const stopped = accepted.length < batch.items.length;
            const reason = '증권사 접수 확인 · 당일 승인 유지' + (stopped?' · 남은 주문은 중단했습니다.':'');
            stage('approval','ok',reason);
            log('approval','ok',reason);
            return {accepted,total:batch.items.length,stopped,unknown:false,reason};
          }
        }
      }
      const unknown = state.orders.some(o => batch.items.some(p => p.id === o.id) &&
        ['sending','unconfirmed'].includes(o.status)) || error.code === 'unconfirmed';
      const reason = typeof error.code === 'string' && !error.syscall && !error.code.startsWith('ERR_')
        ? clean(error) : '처리 결과를 기록에서 확인하세요.';
      stage('approval','blocked', '회차 처리 중단 · 접수 확인 ' + accepted.length + '건');
      log('approval','warn','회차 처리 중단 · 접수 확인 ' + accepted.length + '/' + batch.items.length + '건 · ' + reason);
      return {accepted, total: batch.items.length, stopped: true, unknown, reason};
    } finally {
      sending = false;
      finished();
      lastSyncAt = 0;
      changed();
    }
  }

  // 매번 로컬 승인기 인증과 별도로 본인이 허용한 당일 정기 회차인지 검사한다.
  async function autoApproveBatch({batch} = {}) {
    if (closed) fail('closed', '앱이 종료 중입니다.');
    await refreshCalendar(true);
    if (sending || approval) fail('busy', '다른 승인 또는 전송이 진행 중입니다.');
    if (state.stop.active || kisStop) fail('stopped', '긴급 정지 상태입니다.');
    if (lock) fail('locked', lock);
    const grant = dayGrant;
    if (!grantValid(grant)) fail('auth', '오늘 자동주문을 허용하는 패스키 확인이 필요합니다.');
    const current = batchView();
    if (!current || scheduledBatch !== batchBinding(current) || JSON.stringify(current) !== JSON.stringify(batch))
      fail('changed', '인증 이후 생성된 새 정기 회차와 일치하지 않습니다.');
    const binding = scheduledBatch;
    revoke(); // 전송 전 회차를 소모한다. 실패·응답 유실 시에도 재시도하지 않는다.
    try {
      const result = await sendBatch({batch: current, binding, isCurrent:grant.isCurrent}, null, grant);
      if (result.unknown && dayGrant === grant) {
        endDay();
        stage('approval','blocked','결과 불명 · 당일 자동주문 승인 해제');
        log('approval','warn','당일 승인 해제 · 증권사 주문·체결 내역 확인 후 재인증 필요. 남은 목록은 재전송하지 않습니다.');
      }
      return {...result, mode: 'auto-python'};
    } finally {
      job('export', exportNow);
    }
  }

  // ---- action ----
  function releasable(id) {
    const order = state.orders.find(o => o.id === id && o.status === 'unconfirmed');
    if (!order || sending) fail('order', '잠금 해제할 결과 불명 주문이 없습니다.');
    if (lock) fail('locked', lock);
    if (!state.key) fail('enroll', '패스키가 없습니다.');
    return order;
  }
  async function secondFactor(id, binding, response) {
    const startEpoch = epoch;
    const key = await authenticate(() => approvals.verify(state.key, id, binding, response));
    await authenticate(async () => approvals.consume(id, binding));
    if (epoch !== startEpoch) fail('auth', '그 사이 상태가 바뀌었습니다. 다시 인증하세요.');
    state.key = key;
  }
  const enrollReasons = {
    NotAllowedError: 'Windows 인증 창이 취소되었거나 60초가 지났습니다',
    AbortError: 'Windows 인증 창이 취소되었습니다',
    InvalidStateError: '인증 장치가 이미 등록된 패스키라고 답했습니다',
    SecurityError: '앱 주소가 달라 패스키를 만들 수 없습니다',
    unsupported: '이 창에서는 패스키를 쓸 수 없습니다',
  };
  // 등록 실패는 이유를 남긴다. 키나 응답 내용은 기록하지 않는다.
  const enrollFailed = reason => {
    const message = '패스키 등록 실패: ' + reason;
    log('approval', 'warn', message);
    return message;
  };
  // 사용자가 요청한 연구만 별도 캐시에 둔다. 정기 분석·인증·주문에는 우선권을 준다.
  let researchDay='',researchList=null,researchBusy=false,portfolioStudyCache=null;
  const archive=new Map(),flows=new Map();
  async function research(symbol){
    const day=today(), signal=stopping.signal, list=universeList;
    const check=()=>{
      if(day!==today()||closed||signal.aborted||sending||approval||analysis.running||authWaitUntil>+clock())
        fail('busy','정기 분석이나 주문 처리가 끝난 뒤 다시 시도하세요.');
      if(universeDay!==day||list!==universeList||!list.length)
        fail('data','오늘 감시 종목 목록을 갱신한 뒤 다시 비교하세요.');
    };
    check();
    if(!universeList.some(s=>s.symbol===symbol))fail('input','감시 종목만 비교할 수 있습니다.');
    if(researchDay!==day||researchList!==list){
      archive.clear();flows.clear();portfolioStudyCache=null;researchDay=day;researchList=list;
    }
    const sample=universeList.slice(0,12).map(s=>s.symbol);
    for(const code of new Set([symbol,...sample])){
      check();
      if(!archive.has(code)){
        let rows;
        try{rows=await kis.dailyBars(code,400);}
        catch(error){noteFailure(error);fail('data','연구용 일봉을 확인하지 못했습니다.');}
        check();
        const verified=operatingBars(rows,day);
        if(!verified)fail('data','연구용 일봉의 날짜·가격·거래량을 확인할 수 없습니다.');
        archive.set(code,verified);
      }
    }
    check();
    const series=archive.get(symbol);
    const market=breadth(sample.map(code=>archive.get(code)),day);
    const study=simulate(series,day,market);
    if(kis.investors&&!flows.has(symbol)){
      let flow;
      // 수급 5행의 날짜가 감시 종목에서 확인한 최근 5거래일과 모두 일치해야 한다.
      const sessions=[...market.keys()].sort().slice(-5);
      try{flow=investorFlow(await kis.investors(symbol),study.last,sessions);}
      catch(error){noteFailure(error);}
      check();
      if(flow)flows.set(symbol,flow);
    }
    check();
    let docs=[];
    try{
      const file=join(folder,'research-texts.json'),info=await lstat(file);
      if(!info.isFile()||info.size>4000000)throw Error();
      docs=JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));
      if(!Array.isArray(docs))throw Error();
    }catch(error){if(error.code!=='ENOENT')docs=null;}
    check();
    const portfolioStudy = portfolioStudyCache ?? await runPortfolioStudy({
      archive, symbols: sample, today: day, synthetic: demo
    }, {signal});
    check();
    if (portfolioStudy.status !== 'unavailable') portfolioStudyCache = portfolioStudy;
    const report={study,portfolioStudy,flow:flows.get(symbol)??null,documents:docs?evidence(docs,symbol,clock()):null,
      fills:feedback(state.orders,symbol)};
    const action=history.judgements.find(j=>!j.paper&&j.symbol===symbol&&j.at===analysis.at)?.action;
    return {...report,comparison:compare(report,action)};
  }
  const actions = {
    async research({symbol}={}){
      if(researchBusy)fail('busy','이미 연구 자료를 읽고 있습니다.');
      researchBusy=true;
      try{return await research(symbol);}finally{researchBusy=false;}
    },
    // 브라우저에서 끝난 실패도 정해진 이유만 기록한다.
    async 'enroll.failed'({reason} = {}) {
      if (state.key) return {message: ''};
      return {message: enrollFailed(Object.hasOwn(enrollReasons, reason) ? enrollReasons[reason] : '패스키를 만들지 못했습니다')};
    },
    async intraday({symbol}={}){
      if(!intraday||!watchSymbols().includes(symbol))fail('input','이 종목은 분봉 조회 대상이 아닙니다.');
      if(chartBusy||sending||approval||closed)fail('busy','현재 분봉 조회 대기 중입니다.');
      chartBusy=true;
      try{return await intraday.read(symbol,{full:true});}finally{chartBusy=false;}
    },
    async refresh() {
      await refreshCalendar(true);
      try { await refreshUniverse(); }
      catch (error) { quoteError = '종목 목록을 불러오지 못했습니다: ' + clean(error); }
      await syncAccount().catch(() => {});
      roundSymbols = await pollQuotes(watchSymbols(), {withBars: true}) ?? new Set();
      // 첫 시세를 받은 뒤 주문 가능 금액을 채운다.
      if (orderableKrw === null && balance && !accountError) await refreshOrderable();
      subscribe();
      changed();
      return {ok: true};
    },
    async analyze() {
      await analyze();
      return {ok: true};
    },
    async sync() {
      await refreshCalendar();
      await syncAccount();
      return {ok: true};
    },
    async auto({paper, prepare, intervalMin} = {}) {
      const next = {...state.auto};
      if (typeof paper === 'boolean') next.paper = paper;
      if (typeof prepare === 'boolean') next.prepare = prepare;
      if (intervalMin !== undefined) {
        if (!Number.isFinite(intervalMin)) fail('input', '자동 운용 간격이 올바르지 않습니다.');
        next.intervalMin = Math.min(240, Math.max(10, Math.round(intervalMin)));
      }
      const turnedOn = next.paper && !state.auto.paper || next.prepare && !state.auto.prepare;
      if (next.prepare !== state.auto.prepare || next.intervalMin !== state.auto.intervalMin) prepareRevision++;
      if (next.paper !== state.auto.paper || next.prepare !== state.auto.prepare ||
          next.intervalMin !== state.auto.intervalMin) paperRevision++;
      state.auto = next;
      if ((!next.prepare || next.intervalMin !== 15 || turnedOn) && (dayGrant || reservation || approval?.daily)) endDay();
      if (turnedOn) nextAutoAt = 0;
      await persist();
      log('analysis', 'info', '자동 운용: 모의 ' + (next.paper ? '켬' : '끔') + ', 실전 주문서 준비 ' +
        (next.prepare ? '켬' : '끔') + ', ' + next.intervalMin + '분');
      return {...next};
    },
    async 'enroll.options'() {
      await refreshOtherDesk();
      if (lock) fail('locked', lock);
      if (state.key) fail('enrolled', '이미 패스키가 등록되어 있습니다.');
      revoke();
      return approvals.options(null, 'enroll', 'enroll:' + accountHash);
    },
    async 'enroll.verify'({response} = {}) {
      await refreshOtherDesk();
      if (lock) fail('locked', lock);
      if (state.key) fail('enrolled', '이미 패스키가 등록되어 있습니다.');
      let key;
      try { key = await approvals.verify(null, 'enroll', 'enroll:' + accountHash, response); }
      catch (error) {
        fail('auth', enrollFailed(error?.message === 'blocked' ? '60초가 지났거나 다른 창에서 다시 시작했습니다. 창을 하나만 열고 다시 시도하세요' : clean(error)));
      }
      await kis.balance().catch(error => fail('account', enrollFailed('실계좌 조회에 실패해 저장하지 않았습니다. ' + clean(error))));
      await refreshOtherDesk();
      if (lock) fail('locked', lock);
      if (state.key) fail('enrolled', '이미 패스키가 등록되어 있습니다.');
      state.key = key;
      state.accountHash = accountHash;
      try { await saveState(); }
      catch { state.key = null; fail('store', '패스키를 저장하지 못했습니다.'); }
      log('approval', 'ok', '실전 주문 패스키를 등록했습니다.');
      return {ok: true};
    },
    async 'daily.options'({day, intraday = false} = {}) {
      if(typeof intraday !== 'boolean')fail('input','단타 허용 여부를 확인하세요.');
      await refreshCalendar(true);
      const future = day !== undefined;
      const blocked = () => future ? reserveBlock(day) : dayStartBlock();
      const reason = blocked();
      if (reason) fail('blocked', reason);
      if (dayGrant || reservation || approval?.isCurrent()) fail('busy', '이미 승인했거나 다른 인증이 진행 중입니다.');
      revoke();
      const startEpoch = epoch, id = 'daily-' + randomUUID(), terms = dayTerms(day,intraday);
      const options = await authenticate(() => approvals.options(state.key, id, terms.binding));
      if (epoch !== startEpoch || blocked() || terms.binding !== dayTerms(day,intraday).binding)
        fail('changed', '승인 조건이 바뀌었습니다.');
      approval = {id, daily: true, day, intraday, binding: terms.binding, ...timeLimit(OPTIONS_MS, terms.until)};
      stage('approval', 'running', future ? '내일 자동주문 패스키 확인 중' : '오늘 자동주문 패스키 확인 중');
      return {id, options};
    },
    async 'daily.verify'({id, response} = {}) {
      const current = approval;
      if (!current?.daily || current.id !== id || !response || current.verifying)
        fail('auth', '인증 요청이 없거나 만료됐습니다.');
      current.verifying = true;
      const check = () => {
        if (approval !== current || !current.isCurrent() || current.binding !== dayTerms(current.day,current.intraday).binding ||
            (current.day ? reserveBlock(current.day) : dayStartBlock()))
          fail('changed', '인증이 취소되었거나 승인 조건이 바뀌었습니다.');
      };
      try {
        check();
        await secondFactor(id, current.binding, response);
        await saveState();
        await refreshCalendar(true);
        check();
        // 구 한도 잠금만 당일 본인 확인과 새 잔고·손익 조회를 모두 마친 후 재평가한다.
        if (!current.day && lossView.daily.previousLimitKrw) {
          const data = await readAccount({freshRealized:true});
          await applyAccount(data);
          check();
          if (data.day!==today() || data.sequence!==appliedSequence)
            fail('changed','계좌 조회가 바뀌었습니다. 다시 인증하세요.');
          const revised=updateLoss(state.loss,{...data,reauthorizedDay:today()});
          if (!revised.view.daily.stopped && lossView.daily.stopped) {
            state.loss=revised.state;
            lossView=revised.view;
            await saveState();
            check();
            log('risk','info','패스키 재인증 후 일일 손실 재확인 · 이전 10만 원 기준의 잠금 해제');
          }
        }
        revoke();
        const terms = dayTerms(current.day,current.intraday);
        if (current.day) {
          reservation = {...terms, ...timeLimit(Infinity, terms.until),
            start: Date.parse(current.day+'T07:30:00+09:00'), cutoff: Date.parse(current.day+'T08:00:00+09:00')};
          nextActivationCheck = 0;
          stage('approval', 'ok', current.day+' 자동주문 사전 승인 · 아침 조건 확인 대기');
          log('approval','ok',current.day+' 하루만 사전 승인 · 서버 종료 시 취소'+(terms.intraday?' · 단타 허용':''));
          return {ok:true,day:current.day};
        }
        dayGrant = {...terms, ...timeLimit(Infinity, terms.until)};
        stage('approval', 'ok', '오늘 20시까지 새 정기 회차 자동주문 승인');
        log('approval', 'ok', '패스키 확인 완료 · 인증 후 시작하는 15분 정기 회차만 자동주문 허용'+(terms.intraday?' · 단타 허용':''));
        return {ok: true};
      } finally {
        if (approval === current) revoke();
      }
    },
    async 'daily.cancel'({id} = {}) {
      if (id !== undefined && (!approval?.daily || approval.id !== id)) return {ok: true};
      if (dayGrant || reservation || approval?.daily) {
        endDay();
        stage('approval', 'idle', '당일 자동주문 중지');
        log('approval', 'info', '당일 자동주문 승인을 취소했습니다. 접수된 주문은 유지됩니다.');
      }
      return {ok: true};
    },
    async 'batch.options'({batch} = {}) {
      if (sending) fail('busy', '주문을 처리 중입니다.');
      await refreshCalendar(true);
      const current = batchView();
      if (!current || JSON.stringify(batch) !== JSON.stringify(current))
        fail('changed', '화면의 승인 목록이 바뀌었습니다. 다시 확인하세요.');
      revoke();
      const startEpoch = epoch, id = 'batch-' + randomUUID(), binding = batchBinding(current);
      const options = await authenticate(() => approvals.options(state.key, id, binding));
      if (epoch !== startEpoch || batchBinding(batchView()) !== binding) fail('changed', '승인 목록이 바뀌었습니다.');
      approval = {id, binding, batch: current, ...timeLimit(OPTIONS_MS, Date.parse(current.expiresAt))};
      stage('approval', 'running', current.items.length + '건 패스키 최종 승인 중');
      return {batchId: id, batch: current, options};
    },
    async 'batch.cancel'({batchId} = {}) {
      if (approval?.batch && approval.id === batchId) {
        revoke();
        stage('approval','idle','회차 인증 취소');
      }
      return {ok:true};
    },
    async 'approve.options'({id} = {}) {
      if (sending) fail('busy', '다른 주문을 전송 중입니다.');
      revoke();
      const startEpoch = epoch;
      const p = await ready(id);
      const binding = bindingOf(p);
      const options = await authenticate(() => approvals.options(state.key, id, binding));
      if (epoch !== startEpoch) { approvals.revoke(); fail('auth', '그 사이 상태가 바뀌었습니다. 다시 시도하세요.'); }
      approval = {id, binding, ticket: null, ...timeLimit(OPTIONS_MS, Date.parse(p.expiresAt))};
      stage('approval', 'running', p.name + ' 패스키 인증 중');
      return options;
    },
    async 'approve.verify'({id, response} = {}) {
      const current = approval, startEpoch = epoch;
      if (sending || !current || current.id !== id || !current.isCurrent()) fail('auth', '진행 중인 승인이 없습니다. 다시 시도하세요.');
      const p = findProposal(id);
      if (bindingOf(p) !== current.binding) fail('auth', '주문 조건이 바뀌었습니다. 다시 인증하세요.');
      const key = await authenticate(() => approvals.verify(state.key, id, current.binding, response));
      if (epoch !== startEpoch) { approvals.revoke(); fail('auth', '승인이 취소되었습니다.'); }
      state.key = key;
      try { await saveState(); }
      catch { revoke(); fail('store', '상태를 저장하지 못해 승인을 폐기했습니다.'); }
      await ready(id).catch(error => { revoke(); throw error; });
      if (epoch !== startEpoch || approval !== current || !current.isCurrent()) { approvals.revoke(); fail('auth', '승인이 취소되었습니다.'); }
      Object.assign(current, {ticket: randomUUID(), ...timeLimit(TICKET_MS, Date.parse(p.expiresAt))});
      stage('approval', 'ok', p.name + ' 인증 완료 · 30초 유효');
      return {ticket: current.ticket, expiresAt: new Date(current.until).toISOString(), terms: termsOf(p)};
    },
    async 'approve.cancel'() {
      revoke();
      stage('approval', proposals.some(p => statusOf(p) === 'ready') ? 'waiting' : 'idle');
      return {ok: true};
    },
    async go({id, ticket, batchId, response} = {}) {
      if (sending) fail('busy', '이미 주문을 전송 중입니다.');
      const current = approval;
      if (batchId !== undefined) {
        if (!current?.batch || current.id !== batchId || !response || id !== undefined || ticket !== undefined)
          fail('auth', '유효한 회차 승인이 없습니다.');
        return sendBatch(current, response);
      }
      if (!current?.ticket || current.id !== id || ticket !== current.ticket)
        fail('ticket', '유효한 승인이 없습니다. 패스키로 다시 인증하세요.');
      // 첫 await 전에 승인을 소모해 같은 승인으로 두 번 들어올 수 없게 한다.
      approval = null;
      sending = true;
      const startEpoch = epoch;
      let finished;
      sendingDone = new Promise(done => { finished = done; });
      try {
        if (!current.isCurrent()) fail('expired', '승인 시간이 만료되었습니다. 다시 인증하세요.');
        await authenticate(async () => approvals.consume(id, current.binding));
        const p = findProposal(id);
        if (bindingOf(p) !== current.binding) fail('auth', '주문 조건이 바뀌었습니다. 다시 인증하세요.');
        return await sendApproved(p, current, startEpoch);
      } catch (error) {
        if (pipeline.get('order').state === 'running') stage('order', 'blocked', '전송하지 않음');
        if (!['unconfirmed', 'rejected'].includes(error?.code)) log('order', 'block', '주문 차단: ' + clean(error));
        throw error?.code ? error : problem('blocked', '주문 전 확인에 실패해 전송하지 않았습니다.');
      } finally {
        sending = false;
        finished();
        lastSyncAt = 0;
        changed();
      }
    },
    async stop({reason} = {}) {
      state.stop = {active: true, reason: typeof reason === 'string' && reason.trim() ?
        reason.trim().slice(0, 100) : '사용자 긴급 정지', at: stamp()};
      interruptDecisions();
      endDay();
      stage('approval', 'blocked', '긴급 정지');
      stage('risk', 'blocked', '긴급 정지');
      log('risk', 'block', '긴급 정지: 승인을 폐기하고 신규 주문을 막습니다.');
      await persist();
      return {ok: true};
    },
    async 'resume.options'() {
      if (!state.stop.active) fail('stop', '긴급 정지 상태가 아닙니다.');
      if (lock) fail('locked', lock);
      if (!state.key) fail('enroll', '정지 해제에는 등록된 패스키가 필요합니다.');
      revoke();
      return authenticate(() => approvals.options(state.key, 'resume', 'resume:' + state.stop.at));
    },
    async 'resume.verify'({response} = {}) {
      if (!state.stop.active || !state.key || lock) fail('stop', '정지를 해제할 수 없는 상태입니다.');
      await secondFactor('resume', 'resume:' + state.stop.at, response);
      const previous = state.stop;
      state.stop = {active: false, reason: null, at: null};
      try { await saveState(); }
      catch { state.stop = previous; fail('store', '저장하지 못해 정지를 유지합니다.'); }
      stage('risk', 'idle');
      stage('approval', 'idle');
      log('risk', 'ok', '패스키 확인 후 긴급 정지를 해제했습니다.');
      return {ok: true};
    },
    async 'unlock.options'({id} = {}) {
      const order = releasable(id);
      revoke();
      return authenticate(() => approvals.options(state.key, id, 'unlock:' + id + ':' + order.createdAt));
    },
    async 'unlock.verify'({id, response} = {}) {
      const order = releasable(id);
      await secondFactor(id, 'unlock:' + id + ':' + order.createdAt, response);
      const before = {...order};
      Object.assign(order, {status: 'cancelled', released: true, updatedAt: stamp(),
        note: '사용자가 증권사에서 직접 확인하고 잠금을 해제 (재전송 없음)'});
      try { await saveState(); }
      catch { Object.assign(order, before); delete order.released; fail('store', '저장하지 못해 잠금을 유지합니다.'); }
      stage('order', 'idle');
      stage('fill', 'idle');
      log('order', 'warn', order.name + ' 결과 불명 주문의 잠금을 해제했습니다.');
      return {ok: true};
    }
  };

  // ---- snapshot ----
  function connection() {
    const now = +clock();
    const open = marketNow().phase === 'open';
    const mode = quoteMode(now,open);
    return {quotes: mode, lastTickAt: lastQuoteAt ? new Date(lastQuoteAt).toISOString() : null, accountAt,
      error: lock ?? stateError ?? authError ?? accountError ?? universeError ?? quoteError ?? historyError ??
        (open && delayedTickAt && now - delayedTickAt < QUIET_MS && mode !== 'stream' ? '실시간 체결 시각이 지연되고 있습니다' : null)};
  }
  function limits() {
    const views = balance ? lossView : storedLoss(state.loss, today());
    let plan = null, investedKrw = null, reservedBuyKrw = null, sectors = [];
    if (balance) {
      const held = exposure({holdings: balance.holdings, orders: brokerOrders ?? [], sectorOf});
      if (state.reserveCash) plan = cashPlan(balance,cashPercent(),held);
      investedKrw = held.total;
      if (!held.unknown.length && !pendingBlock()) reservedBuyKrw = held.reservedBuyKrw;
      sectors = [...held.bySector].map(([name, valueKrw]) => ({name, valueKrw})).sort((a, b) => b.valueKrw - a.valueKrw);
    }
    return {capitalKrw: LIMITS.capitalKrw, perStockKrw: LIMITS.perStockKrw, singleShareKrw: LIMITS.singleShareKrw, perSectorKrw: LIMITS.perSectorKrw,
      peakExitPolicy:EXIT_POLICY, cashPlan:plan, adaptiveCash:!!nasdaqChange, daily: views.daily, weekly: views.weekly, cumulative: views.cumulative, investedKrw, reservedBuyKrw, sectors};
  }
  function portfolio() {
    if (!balance) return null;
    const {totalAssetKrw, depositKrw, stockValueKrw, evalPnlKrw, purchaseKrw} = balance;
    return {totalAssetKrw, depositKrw, orderableKrw, stockValueKrw, evalPnlKrw,
      evalPnlRate: purchaseKrw > 0 ? Math.round(evalPnlKrw / purchaseKrw * 1e6) / 1e4 : 0,
      realizedTodayKrw: realizedToday,
      holdings: balance.holdings.filter(h => h.shares > 0).map(h => ({symbol: h.symbol, name: h.name,
        sector: sectorOf(h.symbol), shares: h.shares, sellable: h.sellable,
        holdingStage:holdingStage(state.observedPeaks?.[h.symbol],clock()),
        exitReview:exitReview(state.observedPeaks?.[h.symbol],usablePrice(quotes.get(h.symbol))?quotes.get(h.symbol).price:h.price),
        stockLimitKrw: h.shares === 1 && h.avgPrice >= LIMITS.perStockKrw && h.avgPrice <= LIMITS.singleShareKrw
          ? LIMITS.singleShareKrw : LIMITS.perStockKrw, avgPrice: h.avgPrice, price: h.price,
        valueKrw: h.value, pnlKrw: h.pnl, pnlRate: h.pnlRate}))};
  }
  function orderList() {
    const day = today();
    const mine = state.orders.map(({id, day, time, symbol, name, side, shares, price, orderNo, status, filled,
      filledAmount, updatedAt, note}) => ({id, day, time, symbol, name, side, shares, price, orderNo, status,
      filled, filledAmount, source: 'app', updatedAt, ...(note ? {note} : {})}));
    const linked = new Set(state.orders.filter(o => o.orderNo).map(o => o.day + ':' + Number(o.orderNo)));
    for(const o of state.orders)if(o.cancelChildNo)linked.add(o.day+':'+Number(o.cancelChildNo));
    const outside = (brokerOrders ?? []).filter(o => o.day === day && !linked.has(o.day + ':' + Number(o.orderNo)))
      .map(o => ({id: 'ext-' + o.day + '-' + o.orderNo, day: o.day,
        time: /^\d{6}$/.test(o.time) ? o.time.replace(/(\d\d)(\d\d)(\d\d)/, '$1:$2:$3') : o.time ?? '',
        symbol: o.symbol, name: o.name, side: o.side, shares: o.shares, price: o.price, orderNo: o.orderNo,
        status: o.status, filled: o.filled, filledAmount: o.filledAmount, source: 'external', updatedAt: accountAt}));
    return [...mine, ...outside].sort((a, b) => (b.day + ' ' + b.time).localeCompare(a.day + ' ' + a.time)).slice(0, 200);
  }
  function watch() {
    const symbols = [...new Set([...universeList.map(r => r.symbol), ...heldSymbols()])];
    return symbols.map(symbol => {
      const q = quotes.get(symbol), j = history.judgements.find(x => x.symbol === symbol && !x.paper);
      return {symbol, name: nameOf(symbol), market: universeList.find(r => r.symbol === symbol)?.market ?? null,
        sector: sectorOf(symbol), price: q?.price ?? null, change: q?.change ?? null, changeRate: q?.changeRate ?? null,
        at: q?.at ?? null, open:q?.open, high:q?.high, low:q?.low, volume:q?.volume, study:bars.get(symbol)?.study, bars: bars.get(symbol)?.bars ?? [],
        judgement: j && (!analysis.at || j.at===analysis.at) ? {action: j.action, reason: j.reason, at: j.at} : null};
    });
  }
  function snapshot() {
    const stopped = state.stop.active || kisStop;
    const batch = batchView();
    if (forwardDay !== today()) {
      forwardDay = today();
      forward = forwardSummary(history.forward, forwardDay);
    }
    return structuredClone({
      mode: demo ? 'demo' : 'live', now: stamp(),
      circuit: analysis.running || analysis.error
        ? {state: analysis.running ? 'running' : 'error', at: null, reference: false, paper: false, rows: []}
        : {...lastCircuit, state: lastCircuit.at ? 'ok' : 'idle'},
      repair: repair.view(),
      diagnostics:{...sentinel.view(),failed:diagnosticsFailed,
        review:lastReview?.day===today()?{...lastReview}:null},
      forward,
      account: {mask: accountMask, enrolled: !!state.key},
      lock,
      market: marketNow(),
      connection: connection(),
      stop: {active: stopped, reason: state.stop.active ? state.stop.reason : kisStop ? 'KIS.STOP 파일' : null,
        at: state.stop.active ? state.stop.at : null},
      limits: limits(),
      portfolio: portfolio(),
      equity: history.equity.slice(-1000),
      watch: watch(), watchDay: universeDay, watchCount: universeList.length,
      analysis: {...analysis},
      hasIntraday:!!intraday,
      batch, daily: dailyView(batch),
      proposals: proposals.map(p => {
        const status = statusOf(p);
        const blocks = status === 'blocked' ? blocksOf(p) : [];
        return {id: p.id, symbol: p.symbol, name: p.name, side: p.side, shares: p.shares, limitPrice: p.limitPrice,
          amountKrw: p.amountKrw, feeKrw: p.feeKrw, price: p.price, reason: p.reason, createdAt: p.createdAt,
          expiresAt: p.expiresAt, status, blocks, review: p.review, minuteStudy:intraday?.peek(p.symbol),
          registrationRequired: blocks.length === 1 && blocks[0] === missingKey};
      }),
      orders: orderList(),
      judgements: history.judgements,
      events: history.events.map(e => {
        const resolution = orderResolution(e, state.orders);
        const {at, stage, level, message} = e;
        return {at, stage, level, message, ...(resolution ? {resolution} : {})};
      }),
      pipeline: [...pipeline.values()],
      auto: {...state.auto, nextAt: autoEnabled() ?
        new Date(Math.max(nextAutoAt, marketNow().analysisActive ? +clock() :
          Date.parse(marketNow().nextOpen ?? stamp()))).toISOString() : null},
      paper: {...paperView(book, Object.fromEntries([...quotes].map(([s, q]) => [s, q.price]))),
        error:paperError, unavailable:paperUnavailable}
    });
  }

  // ---- 타이머 ----
  function job(name, work) {
    if (busyJobs.has(name)) return busyJobs.get(name);
    const running = Promise.resolve().then(work).catch(() => {}).finally(() => busyJobs.delete(name));
    busyJobs.set(name, running);
    return running;
  }
  async function exportNow() {
    if (!desktopDir || readOnly || !universeList.length) return;
    const data = buildExport(snapshot(), universeList.map(r => r.symbol));
    const signature = JSON.stringify([data.market.phase, data.monitor.status, data.monitor.quotes,
      data.monitor.preparation, data.monitor.intervalMin, data.analysis, data.alerts, data.judgements, data.newBuysStopped,
      data.pipeline.map(p => p.state)]);
    const age = +clock() - exportAt;
    if (signature === exportSignature && !(age > (data.market.phase === 'open' ? 30000 : 600000))) return;
    await writeExport(desktopDir, data, file => {
      if (!demo && notify && data.alerts.status === 'review' && data.alerts.decisionAt !== lastAlert &&
          +clock() < Date.parse(data.alerts.expiresAt)) {
        notify(file);
        lastAlert = data.alerts.decisionAt;
      }
    });
    exportSignature = signature;
    exportAt = +clock();
  }
  // 사용자가 지정한 앱 주문 5분 잔량 취소. 신규 주문 권한이나 재매수 권한은 부여하지 않는다.
  const cancelChecks=new Map();
  function dueCancel(o){
    return o.source==='app' && o.route==='SOR' && o.day===today() && !o.cancelClaimAt &&
      ['accepted','open','partial'].includes(o.status) && +clock()-Date.parse(o.createdAt)>CANCEL_AFTER_MS &&
      +clock()>=(cancelChecks.get(o.id)??0);
  }
  async function cancelExpired(){
    if(!kis.cancelRemainder||!state.key||state.accountHash!==accountHash||lock||stateError||kisStop||state.stop.active||
        closed||sending||approval||authWaitUntil>+clock()||monotonic()<nextOrderAfter||marketNow().phase!=='open')return;
    const o=state.orders.find(dueCancel);
    if(!o)return;
    cancelChecks.set(o.id,+clock()+30000);
    let finished,attempt=false;
    sending=true;
    sendingDone=new Promise(done=>{finished=done;});
    try{
      await syncAccount({orderable:false});
      if(terminal.has(o.status))return;
      const row=brokerOrders?.find(r=>sameTerms(o,r)&&Number(r.orderNo)===Number(o.orderNo));
      const at=Date.parse(o.day+'T'+row?.time+'+09:00');
      if(!row||!Number.isFinite(at)||Math.abs(at-Date.parse(o.createdAt))>60000||pendingBlock()||
        !['open','partial'].includes(row.status))fail('pending','원주문 대조 불가');
      if(+clock()-at<=CANCEL_AFTER_MS){cancelChecks.set(o.id,at+CANCEL_AFTER_MS+1);return;}
      const epochAtStart=epoch;
      const verify=()=>{
        checkStopAtSend();
        if(closed||lock||stateError||state.stop.active||kisStop||epoch!==epochAtStart||marketNow().phase!=='open'||
          today()!==o.day||monotonic()<nextOrderAfter||terminal.has(o.status)||row.filled!==o.filled||
          !brokerOrders.includes(row)||pendingBlock())fail('changed','취소 조건 변경');
      };
      await kis.cancelRemainder({...row,route:o.route},async()=>{
        await refreshKisStop();
        verify();
        if(o.cancelClaimAt)fail('used','이미 취소 요청한 주문');
        o.cancelClaimAt=stamp();
        o.note='5분 경과 · 잔량 취소 결과 확인 중';
        await saveState();
        attempt=true;
      },verify);
      o.note='잔량 취소 접수 · 증권사 반영 대기';
      log('order','info',o.name+' 5분 경과 · 미체결 잔량 취소 접수');
      await syncAccount({orderable:false});
    }catch(error){
      noteFailure(error);
      o.note=o.cancelClaimAt?'취소 결과 확인 필요 · 자동 재전송 없음':'5분 경과 · 취소 가능 여부 대조 실패';
      log('order','warn',o.name+' '+o.note);
      if(attempt)await syncAccount({orderable:false}).catch(()=>{});
    }finally{
      if(attempt)nextOrderAfter=monotonic()+ORDER_GAP_MS;
      if(o.cancelClaimAt)await persist();
      sending=false;finished();changed();
    }
  }
  // 한 번의 주기. 시험에서 직접 부를 수 있게 모든 작업이 끝날 때까지 기다린다.
  async function tick() {
    if (closed) return;
    const now = +clock();
    const jobs = [];
    jobs.push(job('calendar', async () => {
      const before = [kisStop, marketNow().phase].join();
      if (now - lastStopAt >= 2000 || now < lastStopAt) { lastStopAt = now; await refreshCalendar(); }
      if (before !== [kisStop, marketNow().phase].join()) changed();
    }));
    await jobs[0];
    if (reservation) await job('reservation', activateReservation);
    const phase = marketNow().phase;
    if (dayGrant && !grantValid(dayGrant)) {
      endDay();
      log('approval', 'info', '당일 자동주문 승인이 종료됐습니다.');
    }
    if (approval && !approval.isCurrent()) {
      revoke();
      stage('approval', 'idle', '승인 시간이 지났습니다');
    }
    if (proposals.some(p => !p.used && !p.expiredSeen && expired(p))) {
      for (const p of proposals) if (expired(p)) p.expiredSeen = true;
      if (!proposals.some(p => statusOf(p) === 'ready') && pipeline.get('approval').state === 'waiting')
        stage('approval', 'idle', '제안이 만료되었습니다');
      changed();
    }
    await cancelExpired();
    if (closed) return;
    checkRepair();
    inspectHealth();
    const quiet = !streamFresh(now);
    const newDay = universeDay !== today();
    const due = now - lastPollAt >= (phase === 'open' || newDay ? 10000 : 600000) && (quiet || newDay || phase !== 'open');
    // 주문 전송 중이나 인증 대기 중에는 조회를 끼워 넣지 않는다.
    const resting = sending || now < authWaitUntil || busyJobs.has('initial');
    const scheduled = marketNow().analysisActive && now >= nextAutoAt && autoEnabled();
    if (due && !resting && !analysis.running && !scheduled)
      jobs.push(job('quotes', async () => {
        await refreshUniverse().catch(error => { if (!universeList.length) quoteError = clean(error); });
        await pollQuotes(newDay ? watchSymbols() : focusSymbols(), {withBars: newDay});
        subscribe();
      }));
    const active = state.orders.some(o => !terminal.has(o.status)) || (brokerOrders ?? []).some(isOpenOrder);
    const every = ['open', 'closing'].includes(phase) ? (active ? 10000 : 30000) : 600000;
    const preparing = scheduled && !approval && !analysis.running;
    if (!resting && !preparing && now - lastSyncAt >= every)
      jobs.push(job('sync', () => syncAccount({orderable:!active})));
    if (!resting) jobs.push(job('auto', autoRun));
    if(networkGap && networkGap.day===today() && Date.parse(accountAt)>networkGap.at &&
       !accountError && !resting && !scheduled && !approval && !analysis.running &&
       autoEnabled() && state.auto.prepare && phase==='open' && now>=networkGap.at+30000 &&
       !busyJobs.has('quotes') && !busyJobs.has('autoRecovery') && now>=budgetUntil){
      networkGap=null;
      if(nextAutoAt-now>6*60000){
        log('analysis','info','통신 복구 · 새 자료로 참고 분석, 누락 주문 재실행 없음');
        jobs.push(job('autoRecovery',()=>analyze({automatic:true,recovery:true}).catch(()=>{})));
      }else log('analysis','info','통신 복구 · 다음 정기 분석 대기, 누락 주문 재실행 없음');
    }
    // 15분 전체 회차 사이에는 살아 있는 매수 후보만 분당 한 번 재검사한다.
    const minute=Math.floor(now/60000);
    if(intraday&&!resting&&!approval&&!analysis.running&&phase==='open'&&minute!==lastMinuteCheck){
      jobs.push(job('minute',async()=>{
        // 같은 주기의 폴링으로 시세 지연이 풀린 제안도 분봉 검사를 건너뛰지 않는다.
        const refreshing=busyJobs.get('quotes');
        if(refreshing)await refreshing;
        if(analysis.running||sending||approval||closed||marketNow().phase!=='open')return;
        lastMinuteCheck=Math.floor(+clock()/60000);
        for(const p of proposals){
          if(analysis.running||sending||approval||closed)break;
          if(p.side!=='buy'||statusOf(p)!=='ready')continue;
          const result=await intraday.read(p.symbol,{force:true});
          const reason=buyConcern(result,p.judged);
          if(reason&&proposals.includes(p)&&!p.used&&!sending){
            p.blocks.push(reason);stage('risk','blocked',p.name+' · '+reason);
          }
          changed();
        }
      }));
    }
    jobs.push(job('export', exportNow));
    await Promise.all(jobs);
    inspectHealth();
  }

  async function action(name, payload = {}) {
    if (closed) fail('closed', '앱이 종료 중입니다.');
    if (!Object.hasOwn(actions, name)) fail('unknown', '지원하지 않는 요청입니다.');
    try { return await actions[name](payload ?? {}); }
    catch (error) {
      if (typeof error?.code === 'string' && !error.syscall && !error.code.startsWith('ERR_')) throw error;
      throw problem('internal', '처리하지 못했습니다: ' + clean(error));
    } finally {
      changed();
      if (name !== 'go') job('export', exportNow);
    }
  }

  return {
    async start() {
      if (started || closed) return;
      started = true;
      await refreshKisStop();
      if (!lock && !state.batchSchedule) {
        // 기존의 분석 주기 설정을 최초 실행 시 한 번만 이전한다. 이후 사용자가 바꾼 간격은 유지한다.
        state.auto.intervalMin = 15;
        state.batchSchedule = true;
        await persist();
      }
      lastSyncAt = +clock();
      lastPollAt = +clock();
      job('initial', () => actions.refresh());
      timer = setInterval(() => { tick().catch(() => {}); }, 1000);
      timer.unref?.();
    },
    tick,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      clearTimeout(emitTimer);
      clearTimeout(historyTimer);
      endDay();
      stopping.abort();
      try { stream?.close(); } catch {}
      // 전송 중이면 결과를 기록한 뒤 닫는다.
      if (sending) await Promise.race([sendingDone, new Promise(done => setTimeout(done, 15000).unref())]);
      if (store.owner && peakDirty && !sending) await persist();
      if (store.owner) await persistHistory();
      await store.close();
    },
    snapshot,
    // 2초마다 확인하는 승인기에 차트·거래 내역 전체를 복제하지 않는다.
    autoSnapshot() {
      const batch = batchView();
      return {mode: demo ? 'demo' : 'live', now: stamp(), market: marketNow(), lock,
        stop: {active: state.stop.active || kisStop}, account: {enrolled: !!state.key}, daily: dailyView(batch), batch};
    },
    action,
    autoApproveBatch
  };
}
