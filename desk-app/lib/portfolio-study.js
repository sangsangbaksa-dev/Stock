// 종목 연구 화면에 표시할 요약만 만든다. 받은 일봉 이외의 자료를 조회하거나 저장하지 않는다.
import {studyEdge} from './edge-study.js';
import {isCalendarDay as dateOK} from './trading-day.js';

const warmup = 61, sessions = 252, needed = warmup + sessions;
const labels = [
  ['cash', '현금'], ['passive', '초기 보유'], ['trend', '기본 추세'],
  ['prior', '충격 제외'], ['guarded', '60bp 강제 실험'], ['patient', '보유 연장']
];
const unavailable = () => ({status: 'unavailable', reason: '일봉 형식과 순서를 확인하지 못해 비교할 수 없습니다.'});
const insufficient = () => ({status: 'insufficient', reason: '모든 표본에 준비 61일과 비교 252일의 공통 일봉이 필요합니다.'});

function limitations({quality, strategies, sensitivity, symbols}) {
  const notes = [
    '현재 감시 종목을 과거에 적용해 표본 편향이 있습니다.',
    '별도 거래일 달력이 없어 모든 종목에서 함께 빠진 날짜는 확인할 수 없습니다.'
  ];
  if (quality.unknownOpenVolume) notes.push('시가 체결량이 미확인인 날은 해당 수량 제한 없이 체결을 가정합니다.');
  if (quality.unknownEligibility || quality.unknownSector) notes.push('당시 매수 적격 여부 또는 업종 한도를 모두 확인하지 못했습니다.');
  if (quality.noOpen) notes.push('시가가 없거나 시가 체결량이 0인 날에는 해당 종목을 체결하지 않았습니다.');
  if (quality.largeMoves) notes.push('35% 초과 가격 변화가 있어 기업행사와 수정주가를 확인해야 합니다.');
  if (quality.weekendDates) notes.push('일봉에 주말 날짜가 있어 거래일을 확인해야 합니다.');
  if (quality.longGaps) notes.push('연속한 두 일봉 사이에 14일이 넘는 공백이 있어 날짜를 확인해야 합니다.');
  if (quality.endGapDays > 14) notes.push('마지막 관측일에서 14일 넘게 지났습니다.');
  const {entries, meanExposureBps} = strategies.passive;
  if (entries > 0 && entries < symbols) {
    const share = meanExposureBps < 1 ? '0.01% 미만' : (meanExposureBps / 100).toFixed(2) + '%';
    notes.push('초기 보유는 ' + symbols + '종목 중 ' + entries + '종목만 편입했습니다. 기간 평균 주식 비중은 ' + share + '입니다.');
  }
  const noncash = [strategies.passive, strategies.trend, sensitivity.prior, strategies.guarded, strategies.patient];
  if (noncash.some(s => !s.entries))
    notes.push('매수 체결이 0건인 규칙의 수익률 0%는 전액 현금으로 남은 결과입니다.');
  if (noncash.some(s => s.pendingExits || s.staleFinalNames))
    notes.push('마지막 날 청산이 지연되거나 거래가 없었던 보유분을 종가로 평가했습니다.');
  if (!sensitivity.comparison.meanInterval95Bps) notes.push('두 규칙의 일별 차이에 변동이 없어 재표집 구간을 계산할 수 없습니다.');
  else if (Math.min(strategies.guarded.entryDays, sensitivity.prior.entryDays) < 20)
    notes.push('비용 문턱을 비교하는 표본 중 진입한 날짜가 20일 미만인 규칙이 있습니다.');
  return notes;
}

function summarize({series, today, synthetic = false}) {
  if (!dateOK(today) || typeof synthetic !== 'boolean' || !series || typeof series !== 'object' ||
      Array.isArray(series)) return unavailable();
  const symbols = Object.keys(series);
  if (!symbols.length) return insufficient();
  if (symbols.length > 12) return unavailable();
  let days;
  const panel = {};
  for (const symbol of symbols) {
    const source = series[symbol];
    if (!/^\d{6}$/.test(symbol) || !Array.isArray(source)) return unavailable();
    const past = [];
    for (const bar of source) {
      if (!dateOK(bar?.date)) return unavailable();
      if (bar.date >= today) continue;
      if (past.length === 400 || (past.length && past.at(-1).date >= bar.date)) return unavailable();
      past.push(bar);
    }
    if (past.length < needed) return insufficient();
    const tail = past.slice(-needed);
    // 기간을 맞추기 위해 중간 결측일 전체를 지우거나 짧은 종목만 빼지 않는다.
    days ??= tail.map(b => b.date);
    if (tail.some((b, i) => b.date !== days[i])) return insufficient();
    // 직접 호출해도 별도 스레드와 마찬가지로 앱이 확인한 일봉 네 필드만 사용한다.
    panel[symbol] = tail.map(({date, open, close, volume}) => ({date, open, close, volume}));
  }
  const result = studyEdge(panel, {start: days[warmup], before: today, sensitivity: true, synthetic});
  const {netGapBps, savedCostKrw, meanInterval95Bps} = result.sensitivity.comparison;
  const rows = labels.map(([key, label]) => {
    const s = key === 'prior' ? result.sensitivity.prior : result.strategies[key];
    return {key, label, netBps: s.base.netBps, stressBps: s.stress.netBps,
      drawdownBps: s.base.maxDrawdownBps, entries: s.entries};
  });
  const notes = limitations(result);
  const sensitive = rows.filter(r => r.netBps > 0 && r.stressBps <= 0).map(r => r.label);
  if (sensitive.length) notes.push('비용을 두 배로 적용하자 이익이 사라진 규칙은 ' + sensitive.join('·') + '입니다.');
  return {
    status: 'ok', first: result.first, last: result.last, sessions: result.sessions, symbols: result.symbols,
    synthetic, capitalKrw: result.assumptions.capitalKrw, costBps: result.assumptions.roundTripBps, rows,
    effect: {netGapBps, savedCostKrw, meanInterval95Bps},
    limitations: notes
  };
}

export function portfolioStudy(input) {
  try { return summarize(input); }
  catch { return unavailable(); }
}
