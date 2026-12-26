import {seoulDay} from './krx-universe.js';
import {materialKrxMisconduct} from './krx-disclosures.js';
import {hasRecentDailySessions} from './krx-history-window.js';

const host='https://api.stock.naver.com';
const halfHour=1800000;
const compact=day=>day.replaceAll('-','');
const seoulOffset=9*3600000;
const contradictoryClose=Symbol('contradictory-completed-close');
function dateStamp(text) {
  if(typeof text!=='string'||!/^\d{8}$/.test(text)) return NaN;
  const ymd=text.slice(0,4)+'-'+text.slice(4,6)+'-'+text.slice(6,8);
  const date=Date.parse(ymd+'T00:00:00Z');
  return Number.isFinite(date)&&new Date(date).toISOString().slice(0,10)===ymd?date:NaN;
}
function stamp(text) {
  if(typeof text!=='string'||!/^\d{12}(?:\d{2})?$/.test(text)) return NaN;
  const d=dateStamp(text.slice(0,8));
  const hour=Number(text.slice(8,10)),minute=Number(text.slice(10,12)),second=Number(text.slice(12,14));
  return Number.isFinite(d)&&hour<24&&minute<60&&second<60?d-seoulOffset+((hour*60+minute)*60+second)*1000:NaN;
}
function completedBarTime(row,slot) {
  const t=stamp(row.localDateTime);
  return Number.isFinite(t)&&t%halfHour===0&&t+halfHour<=slot?t:null;
}
async function get(path) {
  const r=await fetch(host+path,{signal:AbortSignal.timeout(12000)});
  if (!r.ok) throw Error('네이버증권 응답 '+r.status);
  const data=await r.json();
  if (!Array.isArray(data)) throw Error('네이버증권 데이터 형식 오류');
  return data;
}
function chart(path,period,start,end) {
  return get('/chart/domestic/'+path+'/'+period+'?'+new URLSearchParams({startDateTime:start,endDateTime:end}));
}
function ohlcv(row) {
  const {openPrice:o,highPrice:h,lowPrice:l,accumulatedTradingVolume:v}=row;
  const c=row.currentPrice??row.closePrice;
  if (![o,h,l,c].every(n=>Number.isFinite(n)&&n>0) || h<Math.max(o,c,l) ||
      l>Math.min(o,c) || !Number.isSafeInteger(v) || v<=0) return null;
  return {o,h,l,c,v};
}
// Regular market: [09:00,11:00), [11:00,13:00), [13:00,15:00), [15:00,15:30).
// Shift with the exchange's verified open on exceptional days; do not invent a fifth window.
export function reviewWindows(start,end) {
  const twoHours=4*halfHour;
  return Array.from({length:4},(_,i)=>start+i*twoHours).filter(begin=>begin<end)
    .map((begin,i)=>({id:i+1,start:begin,end:Math.min(end,begin+twoHours),
      ordinaryAt:i===0?begin+halfHour:begin}));
}
export function ordinarySlots(start,end) {
  return reviewWindows(start,end).filter(window=>window.ordinaryAt<window.end).map(window=>window.ordinaryAt);
}
const closedTradingDay=(day,calendar)=>calendar[day]===null || [0,6].includes(new Date(day+'T12:00:00Z').getUTCDay());

export function krxSessionBounds(day,calendar={}) {
  const override=calendar[day];
  if (closedTradingDay(day,calendar)) return null;
  if(override!==undefined&&(!override||typeof override!=='object'||Array.isArray(override)||
    typeof override.open!=='string'||typeof override.close!=='string'))throw Error('거래 일정의 개폐장 시각을 확인하세요.');
  const open=override?.open??'09:00', close=override?.close??'15:30';
  const clock=t=>Date.parse(day+'T'+t+':00+09:00');
  const start=clock(open),end=clock(close);
  if (![open,close].every(t=>/^([01]\d|2[0-3]):(00|30)$/.test(t)) || end-start<halfHour) throw Error('거래 일정의 개폐장 시각을 확인하세요.');
  return {day,start,end};
}

export function krxSessionWindow(now,calendar={}) {
  const window=krxSessionBounds(seoulDay(now),calendar);
  if(!window)return null;
  const {start,end}=window,slot=Math.floor(+now/halfHour)*halfHour;
  if (slot<start+halfHour || slot>end || now.getTime()>=end+10*60000) return null;
  return {...window,slot};
}

export async function sessionTiming(now,calendar={}) {
  const window=krxSessionWindow(now,calendar);
  if(!window)return null;
  const {day,slot,start,end}=window,date=compact(day);
  const lookbackDays=14,from=compact(seoulDay(new Date(+now-lookbackDays*86400000)));
  const index=await chart('index/KOSPI','minute30',from+'0000',date+'2359');
  const partition=new Map();
  for(const row of index) {
    if(!row||typeof row!=='object') continue;
    const t=completedBarTime(row,slot);
    if(t===null) continue;
    const key=seoulDay(new Date(t));
    if(!partition.has(key)) partition.set(key,[]);
    partition.get(key).push(row);
  }
  const benchmark=key=>uniqueSamples(partition.get(key)??[],row=>completedBarTime(row,slot),t=>t);
  const times=benchmark(day);
  if(times===contradictoryClose)throw Error('거래일 확인용 기준 지수 시세 종가 필드 불일치');
  if(times===null) throw Error('해당 날짜의 거래일 확인용 기준 지수 시세가 같은 시각에 서로 다릅니다.');
  if(!times.includes(slot-halfHour))
    throw Error('해당 슬롯의 거래일 확인용 기준 지수 완결 봉 미확인 (휴장·시세 지연 확인)');
  if(times[0]!==start) {
    const clock=t=>new Date(t+seoulOffset).toISOString().slice(11,16);
    throw Error('지수 첫 봉은 '+clock(times[0])+'인데 예정 개장은 '+clock(start)+'이에요. KRX 공지가 '+clock(times[0])+
      ' 개장이면 .market-desk/kr/calendar.json에 '+JSON.stringify({[day]:{open:clock(times[0]),close:clock(end)}})+
      ' 를 적으세요. 수능일처럼 마감도 늦춘 날은 close를 공지의 마감 시각으로 바꾸세요.');
  }
  // Select the expected prior session from the calendar, not from surviving
  // deliveries. An unrecorded weekday closure must stay unknown until verified.
  let previousTradingDay=null;
  for(let back=1;back<=lookbackDays;back++){
    const key=seoulDay(new Date(slot-back*86400000)),prior=krxSessionBounds(key,calendar);
    if(!prior)continue;
    const previous=benchmark(key);
    if(Array.isArray(previous)&&previous.some(t=>t>=prior.start&&t+halfHour<=prior.end))
      previousTradingDay=key;
    break; // No fallback to an older day on missing or contradictory evidence.
  }
  return {day,slot,session:{start,end},full:ordinarySlots(start,end).includes(slot),previousTradingDay,
    reviewWindow:reviewWindows(start,end).find(window=>slot>=window.start&&slot<window.end)??null,nextAt:null};
}

// Compare normalized prices/volume, not delivery metadata or provider aliases.
function uniqueSamples(rows,keyFor,decorate) {
  const seen=new Map();
  for (const row of rows) {
    if (!row || typeof row!=='object') continue;
    const key=keyFor(row);
    if (key==null) continue;
    // Only rows already classified as completed use these two fields as the
    // same close. Ignore absent aliases, but never silently prefer a populated
    // value over a contradictory second close, even in identical deliveries.
    if(row.currentPrice!=null&&row.closePrice!=null&&row.currentPrice!==row.closePrice)return contradictoryClose;
    const sample=ohlcv(row);
    if (seen.has(key)) {
      const prior=seen.get(key);
      if (sample===null ? prior!==null :
        prior===null || Object.keys(sample).some(field=>sample[field]!==prior[field])) return null;
    } else seen.set(key,sample);
  }
  return [...seen.entries()].filter(([,sample])=>sample!==null)
    .sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,sample])=>decorate(key,sample));
}

export async function loadStock(listing,timing) {
  const {symbol,name,blocked}=listing;
  const {day,slot}=timing, date=compact(day);
  if (blocked) return {symbol,bars:[],news:[],daily:null,issue:blocked};
  const dayBefore=n=>compact(seoulDay(new Date(slot-n*86400000)));
  const path='item/'+symbol;
  const [barsResult,dailyResult,newsResult]=await Promise.allSettled([
    chart(path,'minute30',dayBefore(12)+'0000',date+'2359'),
    chart(path,'day',dayBefore(65)+'0000',date+'0000'),
    get('/news/stock/'+symbol+'?page=1&pageSize=20')
  ]);
  const bars=uniqueSamples(barsResult.value||[],row=>completedBarTime(row,slot),
    (t,sample)=>({t:new Date(t).toISOString(),...sample}));
  const daily=uniqueSamples(dailyResult.value||[],row=>
    Number.isFinite(dateStamp(row.localDate))&&row.localDate<date?row.localDate:null,
  (date,sample)=>({date,...sample}));
  const news=[];
  let invalidNews=false;
  for (const group of newsResult.value || []) {
    if (!group || typeof group!=='object' || !Array.isArray(group.items)) { invalidNews=true; continue; }
    for (const item of group.items) {
      if (!item || typeof item!=='object') { invalidNews=true; continue; }
      const t=stamp(item.datetime),headline=item.titleFull || item.title;
      if (!(t<=slot && slot-t<=86400000) || !item.officeName || typeof headline!=='string' ||
          !/^https:\/\/n\.news\.naver\.com\//.test(item.mobileNewsUrl)) continue;
      const mentions=name.length>=2 && headline.includes(name);
      news.push({at:new Date(t).toISOString(),headline,source:item.officeName,url:item.mobileNewsUrl,
        symbols:[symbol],providerId:item.id,material:mentions && (/공시|잠정실적|영업이익|유상증자|합병|인수 결정|거래정지|공급계약|회생절차/.test(headline) || materialKrxMisconduct(headline))});
    }
  }
  const issues=[barsResult,dailyResult,newsResult]
    .map((r,i)=>r.status==='rejected'?['장중 시세','일봉','뉴스'][i]+' 조회 실패':null).filter(Boolean);
  if (bars===null) issues.push('장중 시세 동일 시각 데이터 불일치');
  if (bars===contradictoryClose) issues.push('장중 시세 종가 필드 불일치');
  if (daily===null) issues.push('일봉 동일 날짜 데이터 불일치');
  if (daily===contradictoryClose) issues.push('일봉 종가 필드 불일치');
  if (invalidNews) issues.push('뉴스 데이터 형식 불일치');
  return {symbol,bars:Array.isArray(bars)?bars:[],news:invalidNews?[]:news,
    daily:Array.isArray(daily)?{symbol,sessions:daily.length,bars:daily.slice(-30)}:null,
    issue:issues.join(', ')||null};
}

// Fresh intraday prices may still come with a stale history snapshot.
export function verifyStockHistory(stock,previousTradingDay,calendar={}) {
  const newest=stock.daily?.bars?.at(-1)?.date;
  const expected=previousTradingDay?compact(previousTradingDay):null;
  if (expected && newest===expected) {
    if(stock.daily.bars.length>=20&&!hasRecentDailySessions(stock.daily.bars,previousTradingDay,calendar))
      return {...stock,historyStale:true,issue:[stock.issue,'최근 20거래일 일봉 누락 또는 거래일 미확인'].filter(Boolean).join(', ')};
    return stock; // A single verified previous close can still support an opening comparison.
  }
  const reason=expected?'최근 거래일 완료 일봉 미확인':'최근 거래일 지수 자료 미확인';
  return {...stock,historyStale:true,issue:[stock.issue,reason].filter(Boolean).join(', ')};
}

export const dailyChart=(instrument,from,to)=>chart(instrument,'day',from+'0000',to+'2359');
