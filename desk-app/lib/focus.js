// 감시 목록은 넓히되 실시간 구독과 한 번의 모델 판단에는 같은 목록을 사용한다.
export const WATCH_LIMIT = 150;
const ROTATING = 12;

function quarter(time) {
  const seoul = new Date(time + 9 * 3600000);
  const minutes = seoul.getUTCHours() * 60 + seoul.getUTCMinutes();
  return Math.max(0, Math.floor((minutes - 450) / 15));
}

export function createFocusSelector(limit) {
  let round, ranked, slot;
  return ({symbols, universeSize, priority, refreshed, turnover, time}) => {
    if (symbols.length <= limit) return symbols.slice();
    // 새 시세 수집이 완료될 때만 순서와 회차를 확정한다. 분석 도중 15분 경계를
    // 지나거나 부분 시세를 재조회해도 분봉·실시간 구독·모델 입력이 따로 바뀌지 않는다.
    if (round !== refreshed) {
      round = refreshed;
      slot = quarter(time);
      const scores = new Map();
      for (const symbol of symbols) {
        if (!refreshed.has(symbol)) continue;
        const value = turnover(symbol);
        // 20거래일이 없어 판단할 수 없는 일반 종목이 순환 자리를 차지하지 않게 한다.
        if (Number.isFinite(value) && value >= 0) scores.set(symbol, value);
        else if (universeSize <= 100) scores.set(symbol, 0);
      }
      ranked = [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a));
    }
    // 조회 실패 중에도 보유·미체결 종목 구독은 유지한다. 실제 판단은 엔진이
    // 이번 회차 수집 성공과 일봉 조건을 다시 확인한 종목에 한한다.
    const pinned = new Set(priority);
    const required = [...pinned].slice(0, limit);
    const room = limit - required.length;
    const available = ranked.filter(symbol => !pinned.has(symbol));
    if (universeSize <= 100 || available.length <= room || !room)
      return required.concat(available.slice(0, room));

    // 최대 12종목만 순환한다. 나머지는 보유·미체결과 20일 거래대금 상위다.
    const count = Math.min(ROTATING, room);
    const fixed = room - count;
    const pool = available.slice(fixed);
    const result = required.concat(available.slice(0, fixed));
    for (let i = 0; i < count; i++) result.push(pool[(slot * count + i) % pool.length]);
    return result;
  };
}
