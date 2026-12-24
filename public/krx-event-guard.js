// 급등락·거래량 급증 직후의 모의 확대 차단.
//
// 근거: 2013-03~2026-12 KRX 전 종목 일봉(상장폐지 포함)으로 다시 계산한 사건연구.
// 하루 ±4% 이상이면서 거래량이 직전 20거래일 평균의 1.5배 이상이거나 ±8% 이상 움직인 종목은
// 방향과 관계없이 다음 거래일 시가 진입 기준 5·20거래일 동안 같은 날 적격 종목 평균보다 뒤졌다.
// 두 구간(2013~2019, 2020~2026) 모두 t ≤ -3이었고 사건 뒤 10거래일이 지나도 음수가 남았다.
// 시총 상위 200개에서는 차이가 0 근처였지만 왕복 비용을 빼면 확대가 이긴 칸이 없었다.
// 자세한 수치는 docs/krx-event-guard.md에 있다. 이 규칙은 매매 신호가 아니며 확대만 막는다.
export const KRX_EVENT_GUARD=Object.freeze({
  lookbackSessions:5,
  volumeWindow:20,
  moveBps:400,
  volumeRatio:1.5,
  largeMoveBps:800
});

const positive=n=>Number.isFinite(n)&&n>0;

// bars: 완료 일봉 [{date:'YYYYMMDD',c,v,...}] 오름차순. 오늘 진행 중인 봉은 넣지 않는다.
// 판단할 만큼 자료가 없으면 unknown을 돌려준다. 확인하지 못한 상태는 확대 근거가 될 수 없다.
export function krxPostEventStatus(bars,guard=KRX_EVENT_GUARD) {
  const {lookbackSessions:look,volumeWindow:win,moveBps,volumeRatio,largeMoveBps}=guard;
  if (!Array.isArray(bars)) return {status:'unknown',reason:'일봉 없음'};
  const need=look+win+1;
  const history=bars.slice(-need);
  if (history.length<need||history.some(b=>!positive(b?.c)||!positive(b?.v)||!/^\d{8}$/.test(b?.date??''))||
      history.some((b,i)=>i>0&&b.date<=history[i-1].date)) {
    return {status:'unknown',reason:'완료 일봉 '+need+'개 미만 또는 형식 오류'};
  }
  for (let i=history.length-1;i>=history.length-look;i--) {
    const bar=history[i],prior=history[i-1];
    const move=Math.round((bar.c/prior.c-1)*10000);
    const window=history.slice(i-win,i);
    const avg=window.reduce((sum,b)=>sum+b.v,0)/window.length;
    const ratio=Math.round(bar.v/avg*100)/100;
    if (Math.abs(move)>=largeMoveBps||(Math.abs(move)>=moveBps&&ratio>=volumeRatio)) {
      return {status:'event',date:bar.date,moveBps:move,volumeRatio:ratio,sessionsAgo:history.length-1-i};
    }
  }
  return {status:'clear'};
}

// 화면에 쓰는 날짜. '20261223'과 '2026-12-23' 모두 '12월 23일'로. 기준 연도와 다르면 연도를 붙인다.
export function koDay(day,baseYear=null) {
  const m=/^(\d{4})-?(\d{2})-?(\d{2})$/.exec(day??'');
  if (!m) return '';
  return (baseYear&&+m[1]!==+baseYear?m[1]+'년 ':'')+(+m[2])+'월 '+(+m[3])+'일';
}

export function krxPostEventLabel(state) {
  if (state?.status==='event') {
    const pct=(Math.abs(state.moveBps)/100).toFixed(1);
    return koDay(state.date)+' '+(state.moveBps>0?'+':state.moveBps<0?'−':'')+pct+'%, 거래량 '+state.volumeRatio+'배';
  }
  return state?.status==='clear'?'최근 '+KRX_EVENT_GUARD.lookbackSessions+'거래일 급변 없음':'급변 여부 미확인';
}

// 휴장일을 확인해 둔 기간. 이 밖의 날짜는 계산하지 않고 null을 돌려준다(설 연휴 등은 확인 뒤에 넓힌다).
// 운영 달력 lib/krx-market-calendar.js의 휴장일과 같아야 한다.
const calendar=Object.freeze({from:'2026-12-01',to:'2027-01-31',closed:['2026-12-25','2026-12-31','2027-01-01']});
export function krxSessionAfter(day,n) {
  const m=/^(\d{4})-?(\d{2})-?(\d{2})$/.exec(day??'');
  if (!m||!Number.isSafeInteger(n)||n<1) return null;
  let at=m.slice(1).join('-'),left=n;
  if (at<calendar.from) return null;
  while (left>0) {
    at=new Date(Date.parse(at+'T00:00:00Z')+864e5).toISOString().slice(0,10);
    if (at>calendar.to) return null;
    const weekday=new Date(at+'T00:00:00Z').getUTCDay();
    if (weekday!==0&&weekday!==6&&!calendar.closed.includes(at)) left--;
  }
  return at;
}
// 급변이 더 없다고 할 때 차단이 풀리는 첫 점검일. 급변일 뒤 완료 일봉이 lookbackSessions개 쌓인 다음 거래일이다.
export const krxPostEventRelease=(state,guard=KRX_EVENT_GUARD)=>
  state?.status==='event'?krxSessionAfter(state.date,guard.lookbackSessions+1):null;
