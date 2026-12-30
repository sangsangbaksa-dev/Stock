// 날짜 모양만 검사하면 JavaScript가 2월 30일을 3월로 이월한다. 휴장·거래 시간 확인은 별도다.
export function isCalendarDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day)) return false;
  const ms = Date.parse(day);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === day;
}

// 기록 시각은 Z와 현지 시차 표기를 모두 허용한다. 원문 날짜가 이월되는 경우는 거부한다.
export function isRecordedAt(at) {
  return typeof at === 'string' && isCalendarDay(at.slice(0,10)) &&
    /^[0-9-]{10}T(?:[01]\d|2[0-3]):[0-5]\d/.test(at) && Number.isFinite(Date.parse(at));
}
