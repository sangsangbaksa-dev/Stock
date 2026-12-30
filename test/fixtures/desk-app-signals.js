// 승인·전송 시험용. 가짜 모델이 지목하는 종목은 비용을 넘는 완만한 상승 일봉으로 고정한다.
// 실제 회로는 우회하지 않으며, 무작위·약세 일봉은 회로 시험에서 별도로 검증한다.
export const risingBars = dailyBars => async (symbol, n) => {
  const rows = await dailyBars(symbol, n);
  if (n > 62 || !['000660', '373220', '207940'].includes(symbol)) return rows;
  const last = rows.at(-1).close;
  return rows.map((row, i) => {
    const close = Math.round(last * (1 - (rows.length - 1 - i) * 0.003));
    return {...row, close, open: close, high: close, low: close};
  });
};

export async function flatMinutes(symbol, date, end) {
  return Array.from({length: 30}, (_, i) => ({
    date, minute: end - 29 + i, open: 10000, close: 10000, high: 10000, low: 10000, volume: 100
  })).filter(r => r.minute >= 480);
}
