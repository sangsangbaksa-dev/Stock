// 상세항목: 종목별 가격 그래프·평단·체결, 시장 시세, 계좌 비용 내역, 손익 맞춰 보기, 전체 체결 기록.
import {krxPaperFillPriceBasis} from './krx-paper-execution.js';
import {krxTick,kst,pct,plain,signedWon,tone,won} from './site-data.js';
import {loadMarket,marketTime,marketReason,futureMarketTime,quoteOf,marketOrderConflict,marketOrderNote,quoteEvidence,expectedMarketSession,marketPollingSession,sameDayMarketCloseVerified} from './market-live.js';
import {chartColors,mountLineChart,seriesStats,summaryText} from './site-chart.js';
import {liveForecastBand,tickRange} from './site-forecast.js';
import {el,startShell} from './site-shell.js';
import {KRX_PAPER_LIMITS,holdingWeightStatus} from './site-risk.js';
import {nextQuoteAt,isKrxSession} from './krx-sessions.js';

const reasonLabel={initial:'초기 배분',decision:'AI 판단'};
const sideLabel={buy:'매수',sell:'매도'};
const firstFills=50;
const kstIso=iso=>{const t=Date.parse(iso)+9*3600000;return Number.isFinite(t)&&Math.abs(t)<=8640000000000000?new Date(t).toISOString():'';};
const monthDay=iso=>kstIso(iso).slice(5,10).replace('-','.');

export const symbolsOf=view=>[...view.holdings,...view.closed];
export function pickSymbol(view,requested){
  const all=symbolsOf(view);
  return all.find(h=>h.symbol===requested)||all[0]||null;
}
// 이전·다음 종목. 끝에서는 반대쪽으로 돈다.
export function neighbor(view,symbol,step){
  const all=symbolsOf(view),i=all.findIndex(h=>h.symbol===symbol);
  return all.length<2||i<0?null:all[(i+step+all.length)%all.length];
}
// 마지막 기록일부터 days거래일. 0이면 전체.
export function trimSessions(points,days){
  if(!days)return points;
  const day=p=>kstIso(p.t).slice(0,10),keep=new Set([...new Set(points.map(day))].slice(-days));
  return points.filter(p=>keep.has(day(p)));
}

// ── 엑셀용 CSV ──────────────────────────────────────────────
// 숫자는 숫자 그대로, 글자가 수식 기호로 시작하면 앞에 '를 붙여 엑셀이 계산하지 않게 한다.
export function csvCell(v){
  if(typeof v==='number')return Number.isFinite(v)?String(v):'';
  let s=v==null?'':String(v);
  if(/^[\s\u0000-\u001f]*[=+\-@\uff1d\uff0b\uff0d\uff20]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;
  return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
}
export function fillsCsv(view){
  const names=new Map(symbolsOf(view).map(h=>[h.symbol,h.name]));
  // 코드 앞의 A는 증권사 표기. 0으로 시작하는 코드를 엑셀이 숫자로 바꾸지 못하게 한다.
  const rows=[['시각(KST)','종목코드','종목','구분','수량','입력 시가','비용환산 단가','체결 금액','수수료','세금','슬리피지','비용 합계','사유','판단 시각(KST)','자료']];
  const stamp=iso=>kstIso(iso).slice(0,16).replace('T',' ');
  for(const f of view.fills)rows.push([stamp(f.at),'A'+f.symbol,names.get(f.symbol)||f.symbol,sideLabel[f.side]||f.side,f.units,f.referencePrice,f.price,f.gross,
    f.fee||0,f.tax||0,f.slippage||0,(f.fee||0)+(f.tax||0)+(f.slippage||0),reasonLabel[f.reason]||'',stamp(f.decisionAt),view.demo?'예시':'모의 기록']);
  return '\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

// ── 시장 시세 ──────────────────────────────────────────────
// 한국투자증권에서 따로 받은 값. 기록 속 가격·손익·예측 범위에는 쓰지 않는다.
const quoteEvery=60000,dailyEvery=10*60000,turnWait=400,dailyMax=100;
const above0=n=>Number.isFinite(n)&&n>0;

const calendarDay=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
export function dailyCloses(data,expectedSymbol=null,now=Date.now()){
  const by=new Map(),conflicts=new Set();
  if(expectedSymbol!==null&&(data?.code!==expectedSymbol||!marketTime(data,now)))return [];
  const through=kstIso(data?.fetchedAt).slice(0,10),phase=expectedMarketSession(data),today=kstIso(new Date(now).toISOString()).slice(0,10);
  if(futureMarketTime(data,now))return [];
  if(data?.state==='ok'||data?.state==='partial')for(const d of Array.isArray(data.days)?data.days:[]){
    if(!calendarDay(d?.day)||!isKrxSession(d.day)||d.day===through&&phase==='before'||(through&&d.day>through)||(today&&d.day>today)||!above0(d.close)||conflicts.has(d.day))continue;
    if(by.has(d.day)&&by.get(d.day)!==d.close){by.delete(d.day);conflicts.add(d.day);continue;}
    by.set(d.day,d.close);
  }
  return [...by].sort(([a],[b])=>a<b?-1:1).slice(-dailyMax).map(([day,v])=>({t:day===through&&!sameDayMarketCloseVerified(data)?new Date(Date.parse(data.fetchedAt)).toISOString():day+'T06:30:00.000Z',v}));
}
// 마지막 점이 오늘이고 정규장이 끝났다고 확인되지 않았으면 확정 종가가 아니다.
export function unsettledNote(data,points){
  const last=points.at(-1),got=kstIso(data?.fetchedAt);
  if(!last||!got||kstIso(last.t).slice(0,10)!==got.slice(0,10)||sameDayMarketCloseVerified(data))return '';
  return '마지막 점('+monthDay(last.t)+')은 '+got.slice(11,16)+'에 받은 값이라 확정 종가가 아니에요.';
}
export function recordGap(price,mark){
  if(!above0(price)||!above0(mark))return null;
  const gap=price/mark-1,text=pct(gap,1);
  return {gap,text:gap===0?'기록과 같아요':/[1-9]/.test(text)?'기록보다 '+text:'기록과 0.1% 안쪽 차이'};
}

function mountMarket(doc,win){
  const $=id=>doc.getElementById(id);
  const chart=mountLineChart($('d-daily'),{tooltip:$('d-daily-tip'),format:v=>plain(v),label:t=>kst(t,{time:false}),whole:true});
  const quotes=new Map(),dailies=new Map(),busy=new Set();
  let target=null,timer=null,want=false,works=false,off=false,away=false,drawn;
  const quote=symbol=>{const d=quotes.get(symbol)?.data,q=d&&(d.state==='ok'||d.state==='partial')&&marketTime(d)?quoteOf(d,symbol):null;return q&&q.price>0?q:null;};

  // 다음 조회는 하나만 걸어 둔다. 같은 종목은 60초 안에 다시 부르지 않고, 장중에 화면이 보일 때만 되풀이한다.
  // 장 시작 전에 연 화면은 09:00 직후부터 이어 받는다.
  function plan(wait=0){
    clearTimeout(timer);timer=null;
    if(!target||off||away||doc.hidden||busy.has(target.symbol))return;
    const e=quotes.get(target.symbol),now=Date.now(),rollback=e&&e.at>now,left=e&&!rollback?e.at+quoteEvery-now:0,next=e?nextQuoteAt(e.session,e.at,quoteEvery)??(!e.session&&e.future?e.at+quoteEvery:null):null;
    if(rollback)want=true; // A negative receipt age cannot throttle the corrected clock.
    if(left>0)want=false;
    if(e&&next===null&&!want)return;
    timer=setTimeout(ask,Math.max(wait,!e||want?left:next-Date.now(),0));
  }
  async function ask(){
    timer=null;want=false;
    const symbol=target.symbol;busy.add(symbol);
    const data=await loadMarket({codes:[symbol]}),at=Date.now(),future=futureMarketTime(data,at),prev=quotes.get(symbol);
    const accepted=marketTime(prev?.accepted,at)?prev.accepted:null,conflict=['ok','partial'].includes(data?.state)&&marketOrderConflict(accepted,data,d=>quoteEvidence(d,symbol));
    const rejected=future||conflict,valid=!rejected&&['ok','partial'].includes(data?.state)&&marketTime(data,at)&&quoteOf(data,symbol);
    const session=rejected?prev?.session:data?marketPollingSession(data):prev?.session;
    quotes.set(symbol,{at,data:rejected?accepted:data,accepted:valid?data:accepted,session,future,conflict});
    const found=!!quote(symbol);
    // 늦은 이전 종목 응답은 캐시에만 남긴다. 현재 종목의 연결 상태나
    // 새 종목의 시세 조회를 그 응답 하나로 꺼 버리지 않는다.
    if(target?.symbol===symbol){off=!rejected&&data?.state==='off';works=found||works&&!!data&&!off;}
    const day=dailies.get(symbol);
    const old=!day||day.at>at||futureMarketTime(day.data,at)||futureMarketTime(day.accepted,at)||day.session!==marketPollingSession(data)||at-day.at>=(dailyCloses(day.data,symbol).length>1?dailyEvery:quoteEvery);
    render();
    if(found&&old&&!rejected){
      const received=await loadMarket({chart:symbol}),chartAt=Date.now(),bad=futureMarketTime(received,chartAt);
      const accepted=marketTime(day?.accepted,chartAt)?day.accepted:null;
      const conflict=['ok','partial'].includes(received?.state)&&marketOrderConflict(accepted,received,d=>dailyCloses(d,symbol,chartAt));
      const valid=!bad&&!conflict&&dailyCloses(received,symbol,chartAt).length>0;
      dailies.set(symbol,{at:chartAt,session:marketPollingSession(data),data:bad||conflict?accepted:received,accepted:valid?received:accepted,future:bad,conflict});render();
    }
    busy.delete(symbol);
    if(target?.symbol===symbol)plan();
  }

  // 늘 지금 종목의 값만 그린다. 늦게 온 다른 종목의 답은 담아 두기만 한다.
  function render(){
    const symbol=target?.symbol,entry=quotes.get(symbol),q=quote(symbol),loading=!!target&&!entry&&works;
    $('d-market').hidden=!(q||loading||entry?.future);
    if(!q&&!loading&&!entry?.future)return;
    $('d-market-note').textContent=target.demo?'예시 기록의 가격과는 상관없는 실제 시세예요.':'위 기록과 따로 받은 값이라 기록 속 가격과 손익은 바뀌지 않아요.';
    $('d-market-price').textContent=won(q?.price);
    const c=$('d-market-change');c.textContent=q?'전일 대비 '+signedWon(q.change)+' ('+pct(q.rate/100)+')':'—';c.dataset.tone=tone(q?.change);
    const list=$('d-quote');list.replaceChildren();
    const row=(k,v,t,sub)=>{const d=el('div'),dd=el('dd',null,v);if(t)dd.dataset.tone=t;if(sub)dd.append(el('small',null,sub));d.append(el('dt',null,k),dd);list.append(d);};
    // 장 시작 전에는 시가·고가·저가가 0으로 온다. 0원으로 적지 않는다.
    for(const [k,label] of [['open','시가'],['high','고가'],['low','저가']])row(label,above0(q?.[k])?won(q[k]):'—');
    row('거래량',Number.isSafeInteger(q?.volume)&&q.volume>=0?plain(q.volume)+'주':'—');
    const gap=target.demo||target.actionBasisUnavailable?null:recordGap(q?.price,target.mark);
    if(q&&!target.demo&&target.actionBasisUnavailable)row('기록 속 가격과 차이','비교 보류',undefined,'기업행사 전후 가격 기준의 연속성을 확인하지 못했습니다.');
    if(gap)row('기록 속 가격과 차이',gap.text,tone(gap.gap),'기록 '+won(target.mark)+' · '+kst(target.markAt));
    const got=dailies.get(symbol),points=dailyCloses(got?.data,symbol),ready=points.length>1;
    $('d-market-source').textContent='한국투자증권 · '+(q?marketTime(entry.data)||'조회 시각 미확인':entry?.future?'현재 시세 미확인':'시세를 받는 중이에요')+
      (entry?.future?' · 조회 시각이 현재보다 뒤예요.'+(q?' 앞서 받은 값이에요.':''):'')+
      (entry?.conflict?' · '+marketOrderNote+(q?' 앞서 받은 값이에요.':''):'')+
      (got?.future?' · 일봉 조회 시각이 현재보다 뒤예요.'+(ready?' 앞서 받은 일봉이에요.':''):'')+
      (got?.conflict?' · 일봉 조회 시각 또는 값이 이전 기록과 충돌해 이전 일봉을 표시해요.':'');
    $('d-daily-box').hidden=!!got&&!ready;
    if(got&&!ready)return;
    $('d-daily-count').textContent=ready?'최근 '+points.length+'거래일':'';
    const note=ready?unsettledNote(got.data,points):'';
    $('d-daily-sum').textContent=ready?(note?'종가와 마지막 잠정값 · ':'종가 기준 · ')+summaryText(points,v=>plain(v),t=>kst(t,{time:false})):'';
    $('d-daily-open').textContent=note;$('d-daily-open').hidden=!note;
    // 값이 그대로면 다시 그리지 않아 짚어 보던 자리가 남는다.
    if(drawn!==(got?.data??null)){
      drawn=got?.data??null;
      chart.set({series:ready?[{name:note?'종가·잠정값':'종가',points,color:chartColors.INK,width:1.5,fill:'rgba(22,22,22,.06)'}]:[],empty:'일봉을 받는 중이에요'});
    }
  }
  doc.addEventListener?.('visibilitychange',()=>plan());
  win.addEventListener('pagehide',()=>{away=true;plan();});
  win.addEventListener('pageshow',()=>{away=false;plan();});
  return {
    // next: {symbol,mark,markAt,demo} 또는 null(보유 종목 없음)
    watch(next){
      const before=target?.symbol;target=next;render();
      if(next?.symbol===before)return;
      want=!!next;plan(before===undefined?0:turnWait);
    },
  };
}

export function startDetail(doc=document,win=window){
  const $=id=>doc.getElementById(id);
  const chart=mountLineChart($('d-chart'),{tooltip:$('d-tip'),format:v=>plain(v),label:t=>kst(t),whole:true});
  const market=mountMarket(doc,win);
  let view=null,days=0,current=null,shown=firstFills;
  const requested=()=>(new URL(win.location.href).searchParams.get('code')||'').trim().toUpperCase().slice(0,20);
  // 목록에서 고르면 뒤로 가기에 남기고, 이전·다음으로 넘길 때는 쌓지 않는다.
  function choose(symbol,{push=false,focus=null}={}){
    if(symbol!==requested()){
      const url=new URL(win.location.href);url.searchParams.set('code',symbol);
      win.history[push?'pushState':'replaceState'](null,'',url);
    }
    draw();
    if(focus==='pick')$('d-picks').querySelector('[aria-current=true]')?.focus({preventScroll:true});
    if(focus==='title')$('d-name').focus();
  }
  const step=(n,focus)=>{const next=view&&current&&neighbor(view,current.symbol,n);if(next)choose(next.symbol,{focus});};
  function symbolLink(cls,item){
    const a=el('a',cls);a.href='?code='+encodeURIComponent(item.symbol);
    // 새 탭·새 창으로 여는 누르기는 브라우저에 맡긴다.
    a.addEventListener('click',e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button)return;
      e.preventDefault();choose(item.symbol,{push:true,focus:cls==='d-pick'?'pick':'title'});});
    return a;
  }

  function draw(){
    if(!view)return;
    const asked=requested(),h=current=pickSymbol(view,asked);
    const picks=$('d-picks');picks.replaceChildren();
    let here=null;
    for(const item of symbolsOf(view)){
      const b=symbolLink('d-pick',item);
      if(item===h){here=b;b.setAttribute('aria-current','true');}
      const open=Object.hasOwn(item,'units');
      const t=el('em',null,open?pct(item.unrealizedPct):'정리 완료');t.dataset.tone=open?tone(item.unrealized):'flat';
      b.append(el('b',null,item.name),t);picks.append(b);
    }
    // 가로로 넘치는 휴대폰에서도 지금 종목이 가운데 보이게(페이지는 움직이지 않는다).
    if(here)picks.scrollLeft=Math.max(0,here.offsetLeft-(picks.clientWidth-here.offsetWidth)/2)||0;
    const lost=asked&&h&&h.symbol!==asked;
    $('d-missing').textContent=lost?asked+' 종목은 지금 기록에 없어요. 대신 '+h.name+' 종목을 보여 드려요.':'';
    $('d-missing').hidden=!lost;
    for(const [id,n,word] of [['d-prev',-1,'이전'],['d-next',1,'다음']]){
      const to=h&&neighbor(view,h.symbol,n);$(id).hidden=!to;
      if(to)$(id).setAttribute('aria-label',word+' 종목 '+to.name);
    }
    const end=h&&seriesStats(h.series)?.last,open=h&&Object.hasOwn(h,'units');
    market.watch(h?{symbol:h.symbol,mark:open?h.mark:end?.v,markAt:open?h.markAt:end?.t,demo:view.demo,actionBasisUnavailable:view.actionBasisGap||view.actionBasisHalted}:null);
    if(h)return drawHolding(h);
    doc.title='상세항목 · Market Desk';
    $('d-name').textContent='보유 종목이 없어요';$('d-code').textContent='—';
    $('d-mark').textContent='—';$('d-change').textContent='—';$('d-change').dataset.tone='flat';
    $('d-range').textContent='';for(const id of ['d-key-avg','d-key-buy','d-key-sell','d-key-band'])$(id).hidden=true;
    chart.set({series:[],empty:'체결 기록이 생기면 여기에 그려요'});$('d-stats').replaceChildren();
    emptyRow($('d-fills'),9);
  }
  function emptyRow(body,span){body.replaceChildren();const tr=el('tr'),td=el('td','h-empty','체결 기록이 없어요.');td.colSpan=span;tr.append(td);body.append(tr);}
  // 휴대폰에서는 표를 접어 보여 주므로 칸마다 이름표를 달아 둔다.
  function cell(cls,text,label){const td=el('td',cls,text);if(label)td.dataset.label=label;return td;}
  function sideCell(f){const td=cell('is-text c-side',sideLabel[f.side]||f.side);td.dataset.tone=f.side==='buy'?'up':'down';return td;}

  function drawHolding(h){
    const open=Object.hasOwn(h,'units');
    doc.title=h.name+' · 상세항목 · Market Desk';
    $('d-name').textContent=h.name;
    $('d-code').textContent=h.symbol+(h.sector?' · '+h.sector:'')+(open?'':' · 정리 완료');
    const series=trimSessions(h.series,days),seen=seriesStats(series);
    const last=seen?.last.v??h.mark;
    $('d-mark').textContent=won(open?h.mark:last);
    const change=seen&&seen.count>1?seen.last.v/seen.first.v-1:null;
    const c=$('d-change');c.textContent=(days?days+'일 ':'기간 ')+pct(change);c.dataset.tone=tone(change);
    $('d-range').textContent=seen?monthDay(seen.first.t)+' ~ '+monthDay(seen.last.t)+' 종가 · 최고 '+plain(seen.high.v)+' ('+kst(seen.high.t)+') · 최저 '+plain(seen.low.v)+' ('+kst(seen.low.t)+')':'';
    const markers=h.fills.filter(f=>!view.fileFuture||Date.parse(f.at)+30*60000<=Date.now()).map(f=>{const t=new Date(Date.parse(f.at)+30*60*1000).toISOString();return {t,v:f.referencePrice??f.price,side:f.side};});
    // 향후 30분봉 13개 예측 범위. 변동성은 보이는 기간과 상관없이 전체 기록으로 잡고, 중앙선은 '변화 없음'.
    const fc=open&&view.valued&&!view.valuationGap&&h.series.at(-1)?.t===h.markAt?liveForecastBand(h.series,{horizon:13,cadence:'30min',calendar:view.valuationCalendar}):null;
    const day=fc?monthDay(fc.band.at(-1).t):'';
    const range=(lo,hi)=>{const r=tickRange(lo,hi,krxTick);return r?plain(r.lo)+' ~ '+plain(r.hi):'—';};
    chart.set({series:[{name:'종가',points:series,color:chartColors.INK,width:1.5,fill:'rgba(22,22,22,.06)'},
      ...(fc?[{name:'변화 없음',points:fc.center,color:chartColors.MUTE,width:1,dash:[3,3]}]:[])],
      band:fc?{points:fc.band,name:'예측 80%',color:'rgba(228,87,42,.13)',axis:day+' 예측',format:range}:null,
      ref:open&&Number.isFinite(h.avgCost)?{v:h.avgCost,label:'평단 '+plain(h.avgCost)}:null,markers,
      empty:'이 파일에는 이 종목의 시세 흐름이 없어요'});
    $('d-key-avg').hidden=!(open&&Number.isFinite(h.avgCost));
    $('d-key-buy').hidden=!h.fills.some(f=>f.side==='buy');$('d-key-sell').hidden=!h.fills.some(f=>f.side==='sell');
    $('d-key-band').hidden=!fc;$('d-key-day').textContent=day?'('+day+')':'';
    const stats=$('d-stats');stats.replaceChildren();
    const row=(k,v,t,sub)=>{const d=el('div'),dd=el('dd',null,v);if(t)dd.dataset.tone=t;if(sub)dd.append(el('small',null,sub));d.append(el('dt',null,k),dd);stats.append(d);};
    if(open){
      row(view.fileFuture?'파일 원장 수량':'보유 수량',plain(h.units)+'주');row(view.fileFuture?'파일 원장 평단 · 비용 포함':'평단 · 비용 포함',won(h.avgCost));row('평가액',won(h.value));
      const measure=holdingWeightStatus(view,h),over=measure.state==='over';
      row('계좌 비중 · 한도 '+KRX_PAPER_LIMITS.maxSymbolWeight*100+'%',measure.text+(over?' · 한도 밖':''),over?'up':undefined);
      row('평가손익',signedWon(h.unrealized),tone(h.unrealized),pct(h.unrealizedPct));
    }
    row(view.fileFuture?'파일 원장 실현손익':'실현손익',signedWon(h.realized),tone(h.realized));
    row('이 종목 비용',won(h.fee+h.tax+h.slippage));
    // 손익 기여: 이 종목 평가·실현 손익을 원금으로 나눈 값. 비용은 평단·실현에 이미 들어 있다.
    // 평가를 못 한 종목은 실현손익만으로 채우지 않고 비워 둔다.
    const pl=open?(Number.isFinite(h.unrealized)?h.unrealized+(h.realized||0):null):h.realized||0;
    row('계좌 수익 기여',view.valued&&!view.valuationGap&&view.capital>0&&pl!==null?pct(pl/view.capital):'—',!view.valued||view.valuationGap?'flat':tone(pl));
    const fromPeak=seen?last/seen.high.v-1:null;
    row((days?days+'일':'기간')+' 고점 대비',fromPeak===null?'—':pct(fromPeak),fromPeak<0?'down':undefined);
    if(open)row('마지막 평가',h.markAt?kst(h.markAt)+' KST':'—');
    const end=fc&&tickRange(fc.band.at(-1).lo,fc.band.at(-1).hi,krxTick),base=fc?.center[0].v;
    if(open)row(fc?'향후 13봉('+day+') 예측 범위 80%':'예측 범위',end?plain(end.lo)+' ~ '+plain(end.hi):'—',undefined,end?pct(end.lo/base-1)+' ~ '+pct(end.hi/base-1):'현재 이후의 확인 가능한 예측 구간 없음');
    const body=$('d-fills');body.replaceChildren();
    for(const f of [...h.fills].reverse()){
      const tr=el('tr');
      tr.append(cell('is-text c-time',kst(f.at)),sideCell(f),cell('c-units',plain(f.units)+'주'),cell('c-ref',won(f.referencePrice),'입력 시가'),cell('c-price',won(f.price),'비용환산 단가'),
        cell('c-fee',won(f.fee),'수수료'),cell('c-tax',won(f.tax),'세금'),cell('c-slip',won(f.slippage),'슬리피지'),cell('is-text c-why',reasonLabel[f.reason]||'—'));
      body.append(tr);
    }
    if(!h.fills.length)emptyRow(body,9);
  }

  function drawAccount(){
    const costs=$('d-costs');costs.replaceChildren();
    const total=view.costs.total||0;
    for(const [k,label] of [['fee','수수료'],['tax','매도세'],['slippage','슬리피지']]){
      const d=el('div');const bar=el('span','h-bar');const i=el('i');i.style.width=(total?view.costs[k]/total*100:0)+'%';bar.append(i);
      d.append(el('dt',null,label),bar,el('dd',null,won(view.costs[k])));costs.append(d);
    }
    const sumRow=el('div','is-total');sumRow.append(el('dt',null,'합계'),el('span'),el('dd',null,won(view.costs.total)));costs.append(sumRow);
    const pre=el('div','is-note');pre.append(el('dt',null,'비용 빼기 전 수익'),el('span'),el('dd',null,signedWon(view.preCostPnl)));costs.append(pre);
    const recon=$('d-recon');recon.replaceChildren();
    const line=(label,v,cls)=>{const li=el('li',cls);const b=el('b',null,signedWon(v));b.dataset.tone=tone(v);li.append(el('span',null,label),b);recon.append(li);};
    for(const h of view.holdings)line(h.name+' 평가',h.unrealized);
    if(Math.round(view.realized)!==0)line('매도로 확정된 손익',view.realized);
    // 더한 값이 총 환산 수익과 1원 넘게 다르면 숨기지 않고 차이를 적는다.
    const gap=Number.isFinite(view.pnl)&&Number.isFinite(view.unrealized)?view.pnl-view.unrealized-view.realized:0;
    const late=view.fills.some(f=>Date.parse(f.at)>=Date.parse(view.valuationAt));
    if(view.valuationGap)line('마지막 공통 평가와 현재 원장 합산 보류',null,'is-gap');
    else if(Math.abs(gap)>1)line(late?'마지막 평가 뒤 체결분':'맞지 않는 금액 · 확인 필요',gap,'is-gap');
    line(view.valuationGap?'마지막 공통 평가 수익':'총 환산 수익',view.pnl,'is-total');
    drawFills();
  }

  function drawFills(){
    const all=$('d-all');all.replaceChildren();
    $('d-all-count').textContent=String(view.fills.length);
    const known=new Map(symbolsOf(view).map(h=>[h.symbol,h]));
    for(const f of [...view.fills].reverse().slice(0,shown)){
      const tr=el('tr'),name=cell('is-text c-name'),h=known.get(f.symbol);
      if(h){const a=symbolLink('d-link',h);a.textContent=h.name;name.append(a);}else name.textContent=f.symbol;
      tr.append(cell('is-text c-time',kst(f.at)),name,sideCell(f),cell('c-units',plain(f.units)+'주'),cell('c-price',won(f.price),'비용환산 단가'),
        cell('c-gross',won(f.gross),'체결 금액'),cell('c-cost',won((f.fee||0)+(f.tax||0)+(f.slippage||0)),'비용 합계'),cell('is-text c-why',reasonLabel[f.reason]||'—'));
      all.append(tr);
    }
    if(!view.fills.length)emptyRow(all,8);
    $('d-csv').disabled=$('d-export').disabled=!view.fills.length;
    const rest=view.fills.length-shown;
    $('d-more').hidden=rest<=0;$('d-more').textContent=rest>0?'나머지 '+rest+'건 더 보기':'';
  }

  function download(text,type,name){
    const url=URL.createObjectURL(new Blob([text],{type})),a=doc.createElement('a');a.href=url;a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const fileName=ext=>'market-desk-paper-fills'+(view.demo?'-demo':'')+(kstIso(view.checkedAt)&&'-'+kstIso(view.checkedAt).slice(0,10).replaceAll('-',''))+'.'+ext;
  $('d-csv').addEventListener('click',()=>{if(view?.fills.length)download(fillsCsv(view),'text/csv;charset=utf-8',fileName('csv'));});
  $('d-export').addEventListener('click',()=>{
    if(view?.fills.length)download(JSON.stringify({market:'KRX',demo:view.demo,fillPriceBasis:krxPaperFillPriceBasis,fills:view.fills},null,2),'application/json',fileName('json'));
  });
  $('d-more').addEventListener('click',()=>{
    const at=shown;shown=Infinity;drawFills();
    // 버튼이 사라지므로 새로 나온 첫 줄로 초점을 옮긴다.
    $('d-all').children[at]?.querySelector('a')?.focus();
  });
  $('d-prev').addEventListener('click',()=>step(-1));
  $('d-next').addEventListener('click',()=>step(1));
  $('d-picks').addEventListener('keydown',e=>{
    if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||!view||!current)return;
    const all=symbolsOf(view);
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1,'pick');}
    else if(e.key==='Home'||e.key==='End'){e.preventDefault();choose(all.at(e.key==='Home'?0:-1).symbol,{focus:'pick'});}
  });
  const ranges=[...doc.querySelectorAll('[data-days]')];
  for(const b of ranges)b.addEventListener('click',()=>{
    days=Number(b.dataset.days);for(const o of ranges)o.setAttribute('aria-pressed',String(o===b));
    if(current)drawHolding(current);
  });
  win.addEventListener('popstate',draw);
  startShell(doc,win,next=>{view=next;shown=firstFills;draw();drawAccount();},{forecastRefresh:true});
}

if(typeof document!=='undefined'&&typeof window!=='undefined'&&document.getElementById('d-chart'))startDetail(document,window);
