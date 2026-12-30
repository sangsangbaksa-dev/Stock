import {isRecordedAt} from './trading-day.js';

// 경고 원문을 변경하지 않는다. 표시용 연결이며 주문·승인 판단에 쓰지 않는다.
export function orderResolution(event, orders) {
  if (event?.stage !== 'order' || typeof event.message !== 'string' ||
      !isRecordedAt(event.at) || !Array.isArray(orders)) return null;
  const local = new Date(Date.parse(event.at) + 9*3600000).toISOString();
  const day = local.slice(0,10), time = local.slice(11,19);
  const legacy = /^(.+) 주문 결과를 확인하지 못했습니다\. 재전송하지 않습니다\.$/.exec(event.message);
  let matches;
  if (Object.hasOwn(event,'orderId')) {
    if (!event.orderId || typeof event.orderId !== 'string') return null;
    matches = orders.filter(o => o?.id === event.orderId);
  } else {
    if (!legacy) return null;
    matches = orders.filter(o => o?.day === day && o.time === time && o.name === legacy[1]);
  }
  if (matches.length !== 1) return null;
  const o = matches[0];
  if (!o.name || o.day !== day || !(legacy ? legacy[1] === o.name :
      event.message.startsWith(o.name+' · ') && event.message.endsWith('증권사 내역 확인 전 재전송 금지')) ||
      !/^\d{1,10}$/.test(String(o.orderNo)) || !(Number(o.orderNo)>0) ||
      !Number.isSafeInteger(o.shares) || o.shares<=0 || !Number.isSafeInteger(o.filled) ||
      o.filled<0 || o.filled>o.shares) return null;
  if (o.status==='filled' && o.filled===o.shares)
    return '원장 확인 · '+o.filled+'주 전량 체결'+(Number.isSafeInteger(o.filledAmount)&&o.filledAmount>0?
      ' · '+o.filledAmount.toLocaleString('ko-KR')+'원':'');
  if (o.status==='cancelled' && o.filled===0) return '원장 확인 · '+o.shares+'주 전량 취소';
  if (o.status==='partial-cancelled' && o.filled>0 && o.filled<o.shares)
    return '원장 확인 · '+o.filled+'주 체결 · 잔여 '+(o.shares-o.filled)+'주 취소';
  return null;
}
