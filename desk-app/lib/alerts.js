// 주문 정보와 분리된 조회용 요약. 파일에서 입력을 읽거나 주문을 실행하지 않는다.
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const missingKey = '실전 주문 패스키가 등록되지 않았습니다';

export function buildAlerts(snap, allowed) {
  const idle = {kind: 'stock-candidate-alert-v1', readOnly: true, status: 'idle',
    decisionAt: null, expiresAt: null, registrationRequired: false, candidates: []};
  const now = Date.parse(snap.now);
  const cutoff = Date.parse(snap.market.approvalUntil);
  if (snap.mode !== 'live' || snap.market.phase !== 'open' || snap.stop.active || snap.lock ||
      snap.analysis.reference || snap.analysis.error || !Number.isFinite(Date.parse(snap.analysis.at)) ||
      !(now < cutoff)) return idle;
  const registrationRequired = snap.account.enrolled === false;
  const candidates = [];
  let until = cutoff;
  for (const p of snap.proposals) {
    const eligible = registrationRequired ?
      p.status === 'blocked' && p.blocks.length === 1 && p.blocks[0] === missingKey :
      snap.account.enrolled && p.status === 'ready' && !p.blocks.length;
    const created = Date.parse(p.createdAt);
    const expires = Math.min(cutoff, Date.parse(p.expiresAt), created + 300000);
    if (!eligible || !['buy', 'sell'].includes(p.side) || !(created <= now && now < expires)) continue;
    const expiresAt = new Date(expires).toISOString();
    // 감시 목록 밖의 보유 종목은 코드와 이름까지 내보내지 않는다.
    candidates.push(allowed.has(p.symbol) ?
      {symbol: p.symbol, name: p.name, side: p.side, limitKrw: p.limitPrice, expiresAt} :
      {name: '비공개 후보', expiresAt});
    until = Math.min(until, expires);
  }
  if (!candidates.length) return idle;
  return {...idle, status: 'review', decisionAt: snap.analysis.at, registrationRequired,
    expiresAt: new Date(until).toISOString(), candidates};
}

export function popup(feed) {
  if (process.platform !== 'win32') return;
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = fileURLToPath(new URL('../../scripts/stock-alert.ps1', import.meta.url));
  const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-STA', '-File', script, '-Feed', feed],
    {windowsHide: true, stdio: 'ignore'});
  child.on('error', () => {}); // 앱 내부 알림과 로컬 파일은 독립적으로 유지
  child.unref();
}
