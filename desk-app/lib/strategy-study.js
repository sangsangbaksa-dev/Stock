// 실전 엔진과 독립된 비교 연구. 이 모듈에는 계좌나 전송 함수가 없다.
import {estimateFee, simulatedCost as cost} from './trading-cost.js';
import {isCalendarDay as dateOK, isRecordedAt} from './trading-day.js';

const bp=x=>Math.round(x*10000);
const good=n=>Number.isSafeInteger(n)&&n>0;
function completed(rows,day){
  if(!Array.isArray(rows)||!dateOK(day)||rows.some(b=>!dateOK(b?.date)))throw Error('일봉 형식 오류');
  const past=rows.filter(b=>b.date<day);
  // 거래정지 일봉은 시가와 거래량이 모두 0일 수 있다. 날짜는 유지하고 체결만 제외한다.
  if(past.some((b,i)=>!good(b.close)||(!good(b.open)&&!(b.open===0&&b.volume===0))||
      (b.volume!==0&&!good(b.volume))||(i&&past[i-1].date>=b.date)))throw Error('일봉 형식 오류');
  return past;
}

// 시장 전체 지수가 아닌 감시 종목의 20거래일 상승 비율이다.
export function breadth(series,day){
  const counts=new Map();
  for(const bars of series){
    const list=completed(bars,day);
    for(let i=20;i<list.length;i++){
      if (!list[i].volume) continue;
      const c=counts.get(list[i].date)??{n:0,up:0};
      c.n++;
      if(list[i].close>list[i-20].close)c.up++;
      counts.set(list[i].date,c);
    }
  }
  return new Map([...counts].map(([d,{n,up}])=>[d,{n,pct:Math.round(100*up/n),
    regime:n<10?'자료 부족':up/n>=.6?'강세':up/n<=.4?'약세':'혼조'}]));
}

export function investorFlow(rows,last,sessions){
  if(!Array.isArray(rows)||!dateOK(last))return null;
  const list=rows.map(r=>({date:String(r?.stck_bsop_date).replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3'),
    f:r?.frgn_ntby_qty,o:r?.orgn_ntby_qty})).filter(r=>dateOK(r.date)&&r.date<=last)
    .sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);
  if(list.length!==5||list[0].date!==last||new Set(list.map(r=>r.date)).size!==5||
     (sessions&&list.some((r,i)=>r.date!==sessions.at(-1-i)))||
     list.some(r=>[r.f,r.o].some(n=>!/^[-+]?\d+$/.test(String(n))||!Number.isSafeInteger(+n))))return null;
  const sum=k=>list.reduce((s,r)=>s+Number(r[k]),0);
  const foreign=sum('f'),institution=sum('o');
  return [foreign,institution].every(Number.isSafeInteger)?{date:last,foreign,institution}:null;
}

// 원문은 로컬에서만 문장별로 검사하고 본문·링크를 반환하지 않는다.
export function evidence(docs,symbol,now){
  const seen=new Set(),out={news:0,filing:0,risk:0,positive:0,uncertain:0,correction:0};
  for(const d of docs){
    if(d?.symbol!==symbol||!['news','filing'].includes(d.kind)||!isRecordedAt(d.publishedAt)||
       !/(Z|[+-]\d\d:\d\d)$/.test(d.publishedAt)||typeof d.body!=='string')continue;
    const age=+now-Date.parse(d.publishedAt);
    if(!(age>=0&&age<86400000))continue;
    const body=d.body.replace(/<[^<>]*>/g,' ').replace(/[ \t]+/g,' ').trim();
    if(body.length<20||seen.has(body))continue;
    seen.add(body);out[d.kind]++;
    for(const line of body.split(/[!?。\n]|\.(?:\s|$)/)){
      if(/정정|철회|취소|번복/.test(line))out.correction++;
      if(/검토 중|미확정|사실무근|확정된 바 없|예정|추정|부인|해소|해제|아니|없음/.test(line)){out.uncertain++;continue;}
      if(/횡령|배임|상장폐지|거래정지|영업손실|적자전환|계약 해지|감사의견 거절|유상증자/.test(line))out.risk++;
      else if(/흑자전환|공급계약 체결|영업이익 증가|자사주 소각/.test(line))out.positive++;
    }
  }
  return out;
}

// 이미 체결된 앱 주문끼리만 FIFO 매칭. 매입 기록이 없는 매도는 손익에서 제외한다.
export function feedback(orders,symbol){
  const lots=[];let shares=0,net=0,unmatched=0,basis=0;
  for(const o of orders){
    if(o.symbol!==symbol||!good(o.filled)||!good(o.filledAmount)||o.source==='external')continue;
    if(o.side==='buy')lots.push({qty:o.filled,unit:(o.filledAmount+estimateFee('buy',o.filledAmount))/o.filled});
    if(o.side!=='sell')continue;
    let left=o.filled;
    const price=(o.filledAmount-estimateFee('sell',o.filledAmount))/o.filled;
    while(left&&lots.length){
      const l=lots[0],n=Math.min(left,l.qty);
      shares+=n;basis+=n*l.unit;net+=n*(price-l.unit);left-=n;l.qty-=n;
      if(!l.qty)lots.shift();
    }
    unmatched+=left;
  }
  return {shares,unmatched,net:shares?Math.round(net):null,bps:basis?bp(net/basis):null};
}

// t 종가로 분류하고 t+1 시가 매수, t+6 시가 매도. 보유 기간 중 신호는 중복 집계하지 않는다.
export function simulate(rows,day,market){
  const bars=completed(rows,day);
  const last=bars.at(-1)?.date;
  const results=[];
  function signal(i,adaptive){
    if(i<60||!bars[i].volume)return false;
    const b=bars[i],phase=market.get(b.date)?.regime;
    const up=n=>b.close>bars[i-n].close;
    const baseline=up(5)&&up(20);
    return !adaptive?baseline:phase==='강세'?baseline&&up(60):
      phase==='혼조'?up(20)&&up(60)&&!up(5)&&b.close>bars[i-1].close:false;
  }
  for(const adaptive of [false,true]){
    let equity=1,peak=1,drawdown=0,open=null,wins=0,trades=0,late=1,lateTrades=0;
    for(let i=60;i<bars.length;i++){
      const b=bars[i];
      if(open&&i>=open.exit&&b.open>0&&b.volume>0){
        const ratio=(b.open-cost('sell',b.open))/open.entry;
        equity*=ratio;trades++;if(ratio>1)wins++;
        if(open.test){late*=ratio;lateTrades++;}
        open=null;
      }
      const marked=open?equity*(b.close-cost('sell',b.close))/open.entry:equity;
      peak=Math.max(peak,marked);drawdown=Math.min(drawdown,marked/peak-1);
      if(open||i+6>=bars.length)continue;
      const allow=signal(i,adaptive);
      if(!allow||!(bars[i+1].open>0&&bars[i+1].volume>0))continue;
      const p=bars[i+1].open;
      open={entry:p+cost('buy',p),exit:i+6,test:i>=Math.floor(bars.length*.7)};
    }
    results.push({open:!!open,trades,wins,net:trades?bp(equity-1):null,drawdown:trades?bp(drawdown):null,
      lateTrades,late:lateTrades?bp(late-1):null});
  }
  return {last,signal:signal(bars.length-1,true),count:bars.length,market:market.get(last)??null,results};
}

export function compare({study,flow,documents,fills},action){
  const reasons=[];
  const mode=study.market?.regime;
  const label=mode==='강세'?'추세 지속':mode==='혼조'?'중기 상승 중 반등':'관망';
  if(!study.signal)reasons.push('장세별 진입 조건 미충족');
  if(!flow)reasons.push('수급 미확인');
  else if(flow.foreign<0&&flow.institution<0)reasons.push('외국인·기관 동반 순매도');
  if(!documents||!documents.news&&!documents.filing)reasons.push('본문 미확인');
  else if(documents.risk||documents.correction||documents.uncertain)reasons.push('위험·정정·불확실 문장 검토');
  const [base,alt]=study.results;
  if(alt.lateTrades<5||base.lateTrades<5)reasons.push('최근 비교 표본 부족');
  else if(alt.late<=0||alt.late<=base.late)reasons.push('최근 구간에서 전환 전략 우위 없음');
  if(fills.net<0)reasons.push('앱 매칭 체결 손실 · 진입 기준 재검토');
  if(fills.unmatched)reasons.push('매입 기록 누락');
  return {action:({buy:'매수',sell:'매도',hold:'관망'})[action]??'미확인',label,reasons};
}
