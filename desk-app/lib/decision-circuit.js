// Astra의 초안은 방향을 제시하고 세 검토자는 독립적으로 같은 입력을 읽는다.
// 검토자는 주문·계좌·파일에 접근하지 않는다. 결과는 초안 유지 또는 보류뿐이다.
// 추세·거래량·변동성·뉴스는 주의로만 표시하고 매수 여부는 Astra가 정한다. 보류는 일봉이 없거나 당일 반대매매일 때만 한다.
import {ROUND_TRIP_BPS} from './trading-cost.js';

const integer = Number.isSafeInteger;
const nonnegative = value => integer(value) && value >= 0;
const valueOf = value => integer(value) ? value : null;
const bp = x => integer(x) ? (x > 0 ? '+' : '') + x + 'bp' : '미확인';
const report = (state, detail) => ({state, detail});

function evidence(row, action) {
  const {trend5, trend20, newsCount} = row;
  const trend = '완료 5일 ' + bp(trend5) + ' · 20일 ' + bp(trend20);
  if (action !== 'buy') return report('skip', trend + ' · 신규 매수 아님');
  if (row.historyGap) return report('hold', '최근 20거래일 수익률에 필요한 일봉 누락 또는 거래 중단');
  if (![trend5, trend20].every(integer)) return report('hold', '5일·20일 완료 일봉 부족');
  if (!nonnegative(newsCount)) return report('warn', '뉴스·공시 제목 조회 미확인 · ' + trend);
  if (trend5 <= 0 || trend20 <= 0) return report('warn', '5일·20일 동반 상승 아님 · ' + trend);
  if (row.entryReview) {
    if (!nonnegative(row.volumeRatioPct) || row.volumeRatioPct===0)
      return report('warn','완료 거래일의 거래량 미확인');
    if (row.trend60 < 0 && row.aboveMa20Bps < 0)
      return report('warn','60일 하락 추세와 20일 이동평균 하회가 단기 반등과 충돌');
    if (Math.min(trend5,trend20)<=ROUND_TRIP_BPS && row.volumeRatioPct<100 && row.closed15mBps<=0)
      return report('warn','비용 대비 약한 상승·평균 미만 거래량·완료 15분봉 정체');
  }
  return report('pass', trend + ' · 확인한 제목 ' + newsCount + '건');
}

function cost(row, action) {
  if (action !== 'buy') return report('skip', '신규 진입에만 왕복 비용을 비교합니다');
  if (![row.trend5, row.trend20].every(integer)) return report('hold', '비용과 비교할 완료 일봉 부족');
  // 과거 상승폭은 기대수익이 아니다. 이 문턱을 강제한 장기 비교에서 낙폭이 커져 주의로만 남긴다.
  const smaller = Math.min(row.trend5, row.trend20);
  return report(smaller <= ROUND_TRIP_BPS ? 'warn' : 'pass',
    '5일·20일 중 작은 등락률 ' + bp(smaller) + ' · 추정 왕복 비용 ' + ROUND_TRIP_BPS + 'bp');
}

function risk(row, action) {
  if (row.sameDayLocked) return report('hold', '당일 체결 종목 · 같은 날 반대 방향 거래 금지');
  if (row.intradayExit && row.held && action==='sell')
    return report('pass','단타 승인 · 당일 순매수 체결 수량과 매도 가능 수량 재확인');
  if (action !== 'buy') return report('skip', '신규 매수 위험 검토 대상 아님');
  if (row.highRisk || row.conflict) return report('warn', '위험 또는 상충하는 뉴스 신호');
  const {vol5Bps: short, vol20Bps: long} = row;
  if (![short, long].every(nonnegative)) return report('warn', '완료 일봉 변동성 미확인');
  const detail = '일간 변동성 5일 ' + short + 'bp / 20일 ' + long + 'bp';
  if (short >= 300 && short >= 1.5 * long) return report('warn', '최근 변동성 급등 · ' + detail);
  return report('pass', detail + ' · 급등 기준 미해당');
}

const agents = [
  ['evidence', '근거 검증', evidence],
  ['cost', '비용 심사', cost],
  ['risk', '위험 검토', risk]
];

// 입력은 validateAnswer로 종목·방향을 확인한 초안이다. 한 검토자가 거부해도 나머지 결과를 남긴다.
export function decisionCircuit(row, draft) {
  const checks = agents.map(([key, label, run]) => ({key, label, ...run(row, draft.action)}));
  const veto = checks.find(c => c.state === 'hold');
  const reason = row.sameDayLocked ? checks.find(c => c.key === 'risk').detail :
    veto ? '매수 보류 · ' + veto.detail : draft.reason;
  return {
    modelAction: draft.action, modelReason: draft.reason,
    action: veto ? 'hold' : draft.action, reason, checks,
    costBps: ROUND_TRIP_BPS, trend5: valueOf(row.trend5), trend20: valueOf(row.trend20),
    vol20Bps: valueOf(row.vol20Bps)
  };
}

export function reviewDecision(row, draft) {
  const {action, reason} = decisionCircuit(row, draft);
  return action === draft.action && reason === draft.reason ? draft : {action, reason};
}
