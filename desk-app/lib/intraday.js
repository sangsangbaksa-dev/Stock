// 통합 분봉의 시각은 한국 시간이다. 거래가 없는 분을 임의로 채우지 않는다.
import {isCalendarDay} from './trading-day.js';

export const minuteOf = now => Math.floor((+now+32400000)/60000)%1440;
const hhmm = m => [Math.floor(m/60),m%60].map(n=>String(n).padStart(2,'0')).join(':');
const bp=(a,b)=>Math.round((a/b-1)*10000);
const edges=[540,615,690,765,840,930];
export function rollup(rows,frame,now){
  const groups=new Map();
  for(const r of [...rows].sort((a,b)=>a.minute-b.minute)){
    if(r.minute>now||r.minute<480||r.minute>=1200)continue;
    let start,end;
    if(frame==='session'){
      const i=r.minute===930?5:edges.findIndex(x=>x>r.minute);
      if(i<1)continue;
      start=edges[i-1];end=edges[i];
    }else{
      if(![1,5,15].includes(frame))throw Error('분봉 단위 오류');
      start=Math.floor(r.minute/frame)*frame;end=start+frame;
    }
    let b=groups.get(start);
    if(!b){
      b={date:r.date,time:hhmm(start),end:hhmm(end),open:r.open,high:r.high,low:r.low,
        close:r.close,volume:0,live:end>now};
      groups.set(start,b);
    }
    b.high=Math.max(b.high,r.high);b.low=Math.min(b.low,r.low);
    b.close=r.close;b.volume+=r.volume;
  }
  return [...groups.values()];
}

export function minuteStudy(rows,now){
  const end=minuteOf(now), day=new Date(+now+32400000).toISOString().slice(0,10);
  const done=rows.filter(r=>r.date===day&&r.minute<end&&r.volume>0).sort((a,b)=>a.minute-b.minute);
  const last=done.at(-1);
  // 직전 완료 구간은 이후 진행 중인 구간의 1분봉 연속 여부와 독립적으로 확인한다.
  const boundary=Math.floor(end/15)*15;
  const window15=done.filter(r=>r.minute>=boundary-15 && r.minute<boundary);
  const fallback={minuteReady:false};
  if(boundary>=495 && boundary<=1200 && window15.length===15 &&
      window15.every((r,i)=>r.minute===boundary-15+i)){
    fallback.closed15mBps=bp(window15.at(-1).close,window15[0].open);
    fallback.asOf=hhmm(boundary);
  }
  if(!last||last.minute!==end-1)return fallback;
  const tail=[];
  for(let i=done.length-1;i>=0&&tail.length<30;i--){
    if(done[i].minute!==end-1-tail.length)break;
    tail.push(done[i]);
  }
  const result={minuteReady:tail.length>=5,asOf:hhmm(last.minute),samples:tail.length};
  for(const n of [1,5,15])if(tail.length>=n)result['return'+n+'mBps']=bp(last.close,tail[n-1].open);
  if(tail.length>=5){
    const recent=tail.slice(0,15);
    const volume=list=>list.reduce((s,r)=>s+r.volume,0);
    const mean=recent.reduce((s,b)=>s+(b.high+b.low+b.close)/3*b.volume,0)/volume(recent);
    result.vwapDistanceBps=bp(last.close,mean);
    const span=last.high-last.low;
    result.closePositionPct=span?Math.round(100*(last.close-last.low)/span):null;
    result.upMinutes5=tail.slice(0,5).filter(b=>b.close>b.open).length;
    if(tail.length>=16){
      const prior=tail.slice(1,16);
      result.priorHighBps=bp(last.close,Math.max(...prior.map(b=>b.high)));
      result.priorLowBps=bp(last.close,Math.min(...prior.map(b=>b.low)));
      result.volume1mPct=Math.round(last.volume*1500/volume(prior));
    }
    result.pullbackBps=bp(last.close,Math.max(...recent.map(b=>b.high)));
    result.rangeBps=bp(Math.max(...recent.map(b=>b.high)),Math.min(...recent.map(b=>b.low)));
    if(tail.length>=10)result.volume5mPct=Math.round(volume(tail.slice(0,5))/volume(tail.slice(5,10))*100);
  }
  if(!result.minuteReady)return fallback;
  const closed=rollup(done,15,end).filter(b=>!b.live);
  const prev=closed.at(-1);
  if(prev&&prev.end===hhmm(Math.floor(end/15)*15)&&tail.length>=15+end%15)
    result.closed15mBps=bp(prev.close,prev.open);
  return result;
}

const labels=[
  ['highRisk',/상장\s*폐지|거래\s*정지|매매\s*정지|횡령|배임|감사\s*의견\s*거절|부도|회생\s*절차|자본\s*잠식|유상\s*증자|불성실\s*공시/],
  ['negative',/적자전환|적자폭 확대|실적\s*쇼크|실적\s*악화|계약\s*해지|하향|리콜|과징금/],
  ['positive',/흑자전환|신규\s*수주|계약\s*체결|자사주\s*소각|사상\s*최대|어닝\s*서프라이즈/],
  ['uncertain',/미확정|부인|조회공시|사실무근|정정|검토|풍문|루머|해명/]
];
export function headlineStudy(rows,symbol,now){
  const seen=new Set(),sources=new Set(),items=[];
  const signals={newsCount:0,newsSources:0,highRisk:0,positive:0,negative:0,uncertain:0};
  for(const r of rows){
    if(![1,2,3,4,5].some(i=>String(r['iscd'+i]??'').trim()===symbol))continue;
    const d=r.data_dt,t=r.data_tm;
    if(typeof d!=='string'||!/^\d{8}$/.test(d)||typeof t!=='string'||!/^(?:[01]\d|2[0-3])[0-5]\d[0-5]\d$/.test(t))
      throw Error('뉴스 시각 오류');
    const date=d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6);
    if(!isCalendarDay(date))throw Error('뉴스 시각 오류');
    const at=Date.parse(date+'T'+t.slice(0,2)+':'+t.slice(2,4)+':'+t.slice(4)+'+09:00');
    if(!(at<=+now&&+now-at<=86400000))continue;
    const title=typeof r.hts_pbnt_titl_cntt==='string'?r.hts_pbnt_titl_cntt.replace(/[\x00-\x1f]+/g,' ').trim():'';
    const source=String(r.dorg??'').trim().slice(0,35);
    if(!title)throw Error('뉴스 제목 누락');
    items.push({title,source,at:new Date(at).toISOString()});
  }
  const unique=[];
  for(const item of items.sort((a,b)=>b.at.localeCompare(a.at))){
    // [속보]는 중복 제거하되 [정정]·[거래정지] 등 본문 의미를 바꾸는 말머리는 남긴다.
    const key=item.title.replace(/^\[[^\]]+\]/,p=>labels.some(([,re])=>re.test(p))?p:'').replace(/\s+/g,'');
    if(!key||seen.has(key))continue;
    seen.add(key);if(item.source)sources.add(item.source);
    item.tags=labels.filter(([,re])=>re.test(item.title)).map(([name])=>name);
    if(item.tags.includes('uncertain')||item.tags.includes('negative'))item.tags=item.tags.filter(x=>x!=='positive');
    for(const tag of item.tags)signals[tag]++;
    // 위험 단어를 먼저 확인한 다음에만 화면용 제목을 줄인다.
    unique.push({...item,title:item.title.slice(0,180)});
  }
  signals.newsCount=unique.length;signals.newsSources=sources.size;
  signals.recentNews=unique.filter(item=>+now-Date.parse(item.at)<3600000).length;
  signals.conflict=signals.positive>0&&(signals.negative>0||signals.uncertain>0);
  return {signals,items:unique.slice(0,6)};
}

// judged는 Astra가 판단할 때 본 제목 집계다. 그 뒤에 나온 중대 위험은 Astra가 보지 못했으므로 다시 판단하게 한다.
export function buyConcern(study,judged){
  if(!study?.minuteReady && !Number.isFinite(study?.closed15mBps))
    return '최근 1분봉과 직전 완료 15분봉을 확인하지 못했습니다';
  // 분봉 하락과 뉴스 태그는 Astra 입력으로만 쓴다. 여기서는 확인할 시세가 없을 때와 판단 뒤 달라진 위험만 막는다.
  if(Number.isSafeInteger(judged?.newsCount)){
    if(!Number.isSafeInteger(study.newsCount))return '판단 뒤 뉴스·공시 제목을 다시 확인하지 못했습니다';
    if((study.highRisk||0)>(judged.highRisk||0))return '판단 뒤 새 중대 위험 제목이 나와 Astra가 다시 판단해야 합니다';
  }
  return '';
}

// 종목당 최신 120분은 한 번에 조회한다. 차트를 직접 열 때만 앞 구간을 추가로 읽는다.
export function intradayDesk(kis,clock,today){
  const cache=new Map();
  function entry(symbol){
    let e=cache.get(symbol);
    if(e?.day!==today()){
      e={day:today(),rows:new Map(),last:-1,newsAt:0,earliest:1200};
      cache.set(symbol,e);
    }
    return e;
  }
  async function page(s,e,end){
    const rows=await kis.minuteBars(s,e.day,end);
    // 진행 중인 분은 다음 분에 재수신한 확정값으로만 분석한다.
    if(end>=minuteOf(clock())-1){
      for(const key of e.rows.keys())if(key>=end-29&&key<=end)e.rows.delete(key);
    }
    if(e.day!==today())throw Error('날짜 변경');
    for(const r of rows)if(r.date===e.day&&r.minute<=end)e.rows.set(r.minute,r);
    const oldest=Math.min(...rows.map(r=>r.minute));
    return rows.length<120?480:oldest;
  }
  function discarded(s,e,full){
    if(cache.get(s)===e)cache.delete(s);
    if(full)throw Error('조회 도중 날짜나 시각이 바뀌었습니다. 다시 조회하세요.');
    return {minuteReady:false};
  }
  async function collect(s,e,{full=false,force=false,news=true}){
    const now=clock(),m=minuteOf(now),end=Math.min(m,1199);
    if(cache.get(s)!==e||e.day!==today()||+now<e.newsAt)return discarded(s,e,full);
    if(m>=480&&(force||e.last!==m)){
      try{
        const oldest=await page(s,e,end);
        e.earliest=Math.min(e.earliest,oldest);
        e.failed=false;e.last=m;
      }catch{e.failed=true;e.last=m;}
    }
    if(news&&(force||+now-e.newsAt>=60000)){
      try{e.news=headlineStudy(await kis.headlines(s),s,clock());}
      catch{e.news=null;}
      e.newsAt=+now;
    }
    if(full&&!e.failed){
      for(let i=0;i<7&&e.earliest>480&&e.earliest<=end;i++){
        const oldest=await page(s,e,e.earliest-1);
        if(oldest>=e.earliest)break;
        e.earliest=oldest;
      }
    }
    if(cache.get(s)!==e||e.day!==today()||+clock()<+now)return discarded(s,e,full);
    const rows=[...e.rows.values()].sort((a,b)=>a.minute-b.minute);
    const study={...(e.failed||minuteOf(clock())!==m?{minuteReady:false}:minuteStudy(rows,now)),...e.news?.signals};
    // 이미 확정된 직전 봉은 후속 응답에서 빠져도 같은 15분 구간 동안만 재사용한다.
    const boundary=Math.floor(m/15)*15;
    if(Number.isFinite(study.closed15mBps))e.closed15={boundary,bps:study.closed15mBps};
    else if(!study.minuteReady && e.closed15?.boundary===boundary && e.day===today() &&
            minuteOf(clock())===m && !e.failed){
      study.closed15mBps=e.closed15.bps;
      study.asOf=hhmm(boundary);
    }
    e.study=study;
    if(!full)return study;
    const frames={};
    for(const unit of ['session',1,5,15])frames[unit]=rollup(rows,unit,m).slice(unit===1?-60:-100);
    return {frames,study,day:e.day,at:clock().toISOString(),failed:!!e.failed,items:e.news?.items??[]};
  }
  async function read(s,options={}){
    // 같은 종목·거래일의 차트와 위험 재검사만 직렬화한다. 이전 실패 뒤에도 강제 조회를 새로 한다.
    const e=entry(s),run=()=>collect(s,e,options);
    const job=e.pending?e.pending.then(run,run):run();
    e.pending=job;
    try{return await job;}
    finally{if(e.pending===job)delete e.pending;}
  }
  return {read,peek:s=>entry(s).study};
}
