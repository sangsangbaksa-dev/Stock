// 다른 AI 가 읽는 조회 전용 결과. 허용한 항목만 옮겨 담는다.
// 계좌번호·잔고·보유수량·손익 금액·주문번호·키는 넣지 않는다.
import {join} from 'node:path';
import {writeAtomic} from './store.js';
import {buildAlerts} from './alerts.js';

const actionName = {buy: '매수', sell: '매도', hold: '관망'};

// 파일 갱신이 끊긴 뒤에도 읽는 쪽에서 오래된 판단을 구별할 수 있게 한다.
export function monitorStatus(s) {
  const now = Date.parse(s.now), analyzed = Date.parse(s.analysis.at);
  const end = Date.parse(s.market.approvalUntil);
  const quotes = ['stream', 'poll', 'stale'].includes(s.connection?.quotes) ? s.connection.quotes : 'off';
  const valid = Math.min(now + 60000, analyzed + 300000, end);
  const status = s.mode !== 'live' ? 'demo' : s.stop.active || s.lock ? 'blocked' :
    s.market.phase !== 'open' ? 'closed' : s.analysis.error || s.connection?.error ? 'error' :
    quotes !== 'stream' ? 'waiting-quotes' : s.analysis.running ? 'analyzing' :
    s.analysis.reference || !(analyzed <= now && now < valid) ? 'waiting-analysis' : 'current';
  return {status, quotes, preparation: s.auto?.prepare === true, intervalMin: s.auto?.intervalMin ?? null,
    nextAt: s.auto?.nextAt ?? null, validUntil: status === 'current' ? new Date(valid).toISOString() : null};
}

export function buildExport(snapshot, universeSymbols) {
  const allowed = new Set(universeSymbols);
  const latest = new Map();
  for (const j of snapshot.judgements) if (!j.paper && allowed.has(j.symbol) && !latest.has(j.symbol)) latest.set(j.symbol, j);
  return {
    app: 'Stock Desk', readOnly: true, mode: snapshot.mode, at: snapshot.now,
    monitor: monitorStatus(snapshot),
    alerts: buildAlerts(snapshot, allowed),
    market: {day: snapshot.market.day, phase: snapshot.market.phase, label: snapshot.market.label},
    quotes: snapshot.watch.filter(w => allowed.has(w.symbol)).map(w => ({symbol: w.symbol, name: w.name,
      market: w.market, sector: w.sector, price: w.price, changeRate: w.changeRate, at: w.at})),
    analysis: {model: snapshot.analysis.model, at: snapshot.analysis.at, reference: snapshot.analysis.reference,
      failed: !!snapshot.analysis.error},
    judgements: [...latest.values()].map(j => ({symbol: j.symbol, name: j.name, action: j.action,
      reason: j.reason, at: j.at, reference: j.reference})),
    pipeline: snapshot.pipeline.map(({key, label, state, at}) => ({key, label, state, at})),
    newBuysStopped: {emergency: snapshot.stop.active, daily: snapshot.limits.daily.stopped,
      weekly: snapshot.limits.weekly.stopped, cumulative: snapshot.limits.cumulative.stopped}
  };
}

const cell = value => String(value ?? '-').replace(/[\r\n|<>`[\]]+/g, ' ').trim() || '-';

export function toMarkdown(data) {
  const stopped = Object.entries(data.newBuysStopped).filter(([, on]) => on)
    .map(([key]) => ({emergency: '긴급 정지', daily: '일일 손실', weekly: '주간 손실', cumulative: '누적 손실'})[key]);
  return [
    '# Stock Desk 조회 결과 (읽기 전용)',
    '',
    '이 파일은 조회용입니다. 주문 지시가 아니며 이 파일로는 주문할 수 없습니다.',
    '',
    '- 생성 시각: ' + data.at + (data.mode === 'demo' ? ' (데모 데이터)' : ''),
    '- 장 상태: ' + cell(data.market.label) + ' (' + data.market.day + ')',
    data.monitor?.validUntil ? '- 최신 판단 확인 기한(UTC): ' + data.monitor.validUntil + ' · 이후에는 갱신된 파일을 확인하세요.' :
      '- 아래 판단은 참고 기록입니다. 현재 유효한 신호로 사용하지 마세요.',
    '- 판단 모델: ' + data.analysis.model + ' · 판단 시각 ' + cell(data.analysis.at) +
      (data.analysis.reference ? ' · 장외 참고용' : '') + (data.analysis.failed ? ' · 최근 분석 실패' : ''),
    '- 신규 매수 정지: ' + (stopped.length ? stopped.join(', ') : '없음'),
    '',
    '## 매매 후보 알림',
    ...(data.alerts.status === 'review' ? [
      data.alerts.registrationRequired ? '패스키 미등록 · 앱에서 등록 필요' : 'Stock 앱에서 직접 검토',
      ...data.alerts.candidates.map(p => '- ' + [cell(p.name), actionName[p.side], p.symbol,
        p.limitKrw && p.limitKrw + '원', p.expiresAt + ' 만료 (UTC)'].filter(Boolean).join(' · ')),
      '만료된 후보는 무시하세요.'
    ] : ['현재 알림 없음']),
    '',
    '## 시세',
    '| 코드 | 종목 | 업종 | 현재가 | 등락률 | 시각 |',
    '|---|---|---|---|---|---|',
    ...data.quotes.map(q => '| ' + [q.symbol, q.name, q.sector, q.price, q.changeRate, q.at].map(cell).join(' | ') + ' |'),
    '',
    '## Astra 판단',
    '| 코드 | 종목 | 판단 | 근거 | 시각 |',
    '|---|---|---|---|---|',
    ...data.judgements.map(j => '| ' + [j.symbol, j.name, actionName[j.action], j.reason, j.at].map(cell).join(' | ') + ' |'),
    '',
    '## 진행 단계',
    ...data.pipeline.map(p => '- ' + p.label + ': ' + p.state),
    ''
  ].join('\n');
}

export async function writeExport(dir, data, onAlerts) {
  // 데모 결과가 실제 결과 파일을 덮어쓰지 않게 이름을 나눈다.
  const name = data.mode === 'demo' ? 'Stock Grok Demo' : 'Stock Grok';
  const feed = join(dir, name + ' Alerts.json');
  await writeAtomic(feed, JSON.stringify(data.alerts, null, 2) + '\n');
  onAlerts?.(feed);
  await writeAtomic(join(dir, name + '.json'), JSON.stringify(data, null, 2) + '\n');
  await writeAtomic(join(dir, name + '.md'), toMarkdown(data));
}
