// 대시보드: 총 환산 수익, 핵심 숫자, 자산 추이, 보유 종목 표.
import {legacyLandingTarget} from './landing.js';
import {kst,pct,plain,signedWon,tone,won} from './site-data.js';
import {chartColors,mountLineChart} from './site-chart.js';
import {liveForecastBand} from './site-forecast.js';
import {el,startShell} from './site-shell.js';
import {krxCircuit,circuitAt} from './krx-circuit.js';
import {loadMarket,marketReason,marketTime,futureMarketTime,validMarketMove,marketOrderConflict,marketOrderNote,marketPollingSession} from './market-live.js';
import {nextQuoteAt,isKrxEvidenceDay} from './krx-sessions.js';
import {KRX_PAPER_LIMITS,holdingWeightStatus,bestTestedMonthly,dayChange,dayChangeMissing,drawdownNow,holdingRows,holdingSorts,kstDay,limitSummary,periodReturn,riskBoard} from './site-risk.js';

// 원금이 작거나 클 때도 이웃한 눈금이 같은 글자로 보이지 않게 자릿수를 맞춘다(101.5만, 3.025억).
const short=(n,min,max)=>n.toLocaleString('ko-KR',{minimumFractionDigits:min,maximumFractionDigits:max});
export const manwon=n=>!Number.isFinite(n)?'—':Math.abs(n)>=1e8?short(n/1e8,2,3)+'억':short(n/1e4,0,Math.abs(n)<1e7?2:0)+'만';

// 일봉 단위가 아니라 거래일 기준으로 자른다(마지막 기록일에서 n거래일).
export function lastSessions(points,days,calendar){
  if(!days)return points;
  const day=p=>kstDay(p.t);
  const keep=new Set([...new Set(points.map(day).filter(day=>isKrxEvidenceDay(day,calendar)))].slice(-days));
  return points.filter(p=>keep.has(day(p)));
}

// '2026-12-23' → '12. 23.(수)'
export function dayLabel(day,weekday=true){
  const d=new Date(day+'T00:00:00Z');
  return `${d.getUTCMonth()+1}. ${d.getUTCDate()}.`+(weekday?`(${'일월화수목금토'[d.getUTCDay()]})`:'');
}

// 기간 버튼 아래 한 줄. 버튼을 바꾸면 그 기간 수익과 단순 보유를 같이 읽어 준다.
export function periodText(p){
  if(!p)return null;
  return {head:p.whole?`${p.short?'기록이 아직 ':'전체 '}${p.sessions}거래일`:`최근 ${p.sessions}거래일`,
    value:`${signedWon(p.pnl)} (${pct(p.pct)})`,
    note:(p.baselinePct===null?'단순 보유 비교 기록 없음':'단순 보유 '+pct(p.baselinePct))+' · '+(p.whole?'원금':dayLabel(p.fromDay)+' 마지막 평가')+' 대비'+(p.gapped?' · 거래일 또는 마감 평가 누락':'')};
}

// 화면 취향(기간·정렬·종목 띠)만 이 브라우저에 남긴다. 운용 기록은 여기에 넣지 않는다.
export const prefKey='market-desk:home-view';
const rangeDays=[0,5,10];
export function readPrefs(storage){
  let p=null;try{p=JSON.parse(storage?.getItem(prefKey)??'null');}catch{}
  return {days:rangeDays.includes(p?.days)?p.days:0,sort:Object.hasOwn(holdingSorts,p?.sort??'')?p.sort:'weight',still:p?.still===true};
}
function writePrefs(storage,prefs){try{storage?.setItem(prefKey,JSON.stringify(prefs));}catch{}}

// 화면에 보일 때만 움직이게 한다. 탭이 가려지거나 스크롤로 벗어나면 on(false).
function whileSeen(node,doc,win,on){
  let near=true;const tell=()=>on(near&&!doc.hidden);
  doc.addEventListener('visibilitychange',tell);
  if(win.IntersectionObserver)new win.IntersectionObserver(rows=>{near=rows.at(-1).isIntersecting;tell();}).observe(node);
  tell();
}

// 맨 위 지수 띠. 결과 파일의 보유 종목 값은 모의 운용 기록이라 여기서 받은 시세로 바꾸지 않는다.
export const marketEveryMs=60_000;
const indexNames=[['0001','코스피'],['1001','코스닥'],['2001','코스피200']];
export function indexRows(data){
  const all=Array.isArray(data?.indices)?data.indices:[];
  return indexNames.flatMap(([code,name])=>{
    const rows=all.filter(i=>i?.code===code),q=rows[0];
    if(!q||rows.some(r=>!validMarketMove(r)||['price','change','rate'].some(k=>r[k]!==q[k])))return [];
    const count=k=>Number.isSafeInteger(q[k])&&q[k]>=0&&rows.every(r=>r[k]===q[k])?q[k]:null;
    return [{...q,name,up:count('up'),down:count('down'),flat:count('flat')}];
  });
}
const signed2=n=>{const c=Math.round(n*100);return (c>0?'+':c<0?'−':'')+plain(Math.abs(n),2);};

export function startMarketStrip(doc,win,{load=loadMarket,clock=Date.now}={}){
  const box=doc.getElementById('h-market'),list=doc.getElementById('h-market-list'),note=doc.getElementById('h-market-note');
  let shown='',shownData=null,session='',busy=false,asked=-Infinity,timer=null,futureRetry=false;
  const evidence=d=>indexRows(d).map(q=>[q.code,q.price,q.change,q.rate,q.up,q.down,q.flat]);
  const older=d=>['ok','partial'].includes(d?.state)&&marketOrderConflict(marketTime(shownData,clock())?shownData:null,d,evidence);
  const visible=()=>doc.visibilityState==='visible';
  function draw(data,conflict){
    const now=clock(),future=futureMarketTime(data,now),fetched=marketTime(data,now);
    if(shownData&&!marketTime(shownData,now)){shown='';shownData=null;list.replaceChildren();}
    const rows=!conflict&&fetched&&['ok','partial'].includes(data?.state)?indexRows(data):[];
    if(rows.length){
      list.replaceChildren(...rows.map(q=>{
        const li=el('li'),move=[el('span',null,signed2(q.change)),el('span',null,pct(q.rate/100))];
        for(const m of move)m.dataset.tone=tone(Math.round(q.change*100));
        li.append(el('b',null,q.name),' ',el('span','m-price',plain(q.price,2)),' ',move[0],' ',move[1]);
        if(Number.isInteger(q.up)&&Number.isInteger(q.down))li.append(' ',el('span','m-count','상승 '+plain(q.up)+' 하락 '+plain(q.down)));
        return li;
      }));
      shownData=data;shown='한국투자증권 · '+fetched;
      note.textContent=[shown,marketReason(data,now)].filter(Boolean).join(' · ');
    }
    // 새로 받지 못하면 앞서 받은 값과 그 조회 시각을 그대로 둔다.
    else if(shown)note.textContent=shown+' · '+(future?marketReason(data,now)+' · ':conflict?marketOrderNote+' · ':'')+'새로 받지 못해 앞서 받은 값이에요';
    else if(data)note.textContent=future?marketReason(data,now):marketReason(data.state==='ok'||data.state==='partial'?{state:'error'}:data,now);
    else return;
    list.hidden=!shown;box.hidden=false;
  }
  // 탭이 보일 때만 다음 조회를 잡는다. 장중에는 60초마다, 장 시작 전이면 09:00 직후.
  function plan(){
    if(timer!==null){win.clearTimeout(timer);timer=null;}
    const now=clock(),rollback=asked>now;
    const next=rollback?now:nextQuoteAt(session,asked,marketEveryMs)??(!session&&futureRetry?asked+marketEveryMs:null);if(next===null||busy||!visible())return;
    const wait=Math.max(0,next-clock());
    timer=win.setTimeout(()=>{timer=null;refresh();},session==='open'?Math.min(marketEveryMs,wait):wait);
  }
  async function refresh(){
    if(busy||!visible())return;
    busy=true;asked=clock();
    try{
      const data=await load();
      const conflict=older(data);
      futureRetry=futureMarketTime(data,clock());
      if(data?.state==='off')session='';
      else if(data&&!futureRetry&&!conflict&&(!['ok','partial'].includes(data.state)||marketTime(data,clock())))session=marketPollingSession(data);
      draw(data,conflict);
    }finally{busy=false;plan();}
  }
  doc.addEventListener('visibilitychange',()=>{if(visible()&&(clock()<asked||clock()-asked>=marketEveryMs))refresh();else plan();});
  return refresh();
}

function sparkline(points,color){
  const c=el('canvas','h-spark');c.width=120;c.height=34;c.setAttribute('aria-hidden','true');
  const g=c.getContext('2d');if(points.length<2||!g)return c;
  const dpr=2;c.width=120*dpr;c.height=34*dpr;g.scale(dpr,dpr);
  const vs=points.map(p=>p.v),lo=Math.min(...vs),hi=Math.max(...vs);
  const x=i=>2+i/(points.length-1)*116,y=v=>3+(1-(v-lo)/(hi-lo||1))*28;
  g.strokeStyle=color;g.lineWidth=1.3;g.lineJoin='round';g.beginPath();
  points.forEach((p,i)=>i?g.lineTo(x(i),y(p.v)):g.moveTo(x(i),y(p.v)));g.stroke();
  g.fillStyle=color;g.beginPath();g.arc(x(points.length-1),y(vs.at(-1)),2.2,0,Math.PI*2);g.fill();
  return c;
}

export function startHome(doc=document,win=window){
  const target=legacyLandingTarget(win.location.href);
  if(target){win.location.replace(target);return;}
  const $=id=>doc.getElementById(id);
  const set=(id,text,t)=>{const n=$(id);n.textContent=text;if(t!==undefined)n.dataset.tone=t;};
  const chart=mountLineChart($('h-equity-chart'),{tooltip:$('h-equity-tip'),format:v=>manwon(v),label:t=>kst(t)+' KST'});
  const local=(()=>{try{return win.localStorage;}catch{return null;}})();
  const prefs=readPrefs(local);
  let view=null;
  function drawChart(){
    if(!view)return;
    const ai=lastSessions(view.history,prefs.days,view.valuationCalendar),base=lastSessions(view.baselineHistory,prefs.days,view.valuationCalendar);
    const up=(ai.at(-1)?.v??0)>=(view.capital??0);
    // 변동성은 전체 기록으로 잡고, 향후 관측 구간 13개만 그린다. 중앙선은 '변화 없음'.
    const fc=view.valued&&ai.length>1&&!view.valuationGap?liveForecastBand(view.history,{horizon:13,cadence:'30min',calendar:view.valuationCalendar}):null;
    const bandKey=$('h-key-band');if(bandKey)bandKey.hidden=!fc;
    chart.set({band:fc?{points:fc.band,name:'예측 80%',color:'rgba(228,87,42,.12)'}:null,series:[
      {name:'단순 보유',points:base,color:chartColors.GREY,width:1.3,dash:[4,3]},
      {name:'내 계좌',points:ai,color:chartColors.ORANGE,width:2,fill:up?'rgba(228,87,42,.16)':'rgba(47,98,217,.12)'},
    ],ref:{v:view.capital,label:'원금 '+manwon(view.capital)},empty:view.valued?'평가 기록이 두 번 이상 쌓이면 그래프를 그려요':'평가액을 계산할 수 없는 기록이에요'});
    const p=periodReturn(view,prefs.days),text=periodText(p),line=$('h-period');line.replaceChildren();
    if(text){const b=el('b',null,text.value);b.dataset.tone=tone(p.pnl);line.append(el('span',null,text.head),b,el('small',null,text.note));}
    else line.append(el('span',null,'기간 수익 —'));
    $('h-equity-chart').setAttribute('aria-label',text?`모의 계좌 평가액 추이. ${text.head} ${text.value}, ${text.note}. 마지막 평가액 ${won(view.equity)}.`:'모의 계좌 평가액 추이. 평가 기록 없음');
  }
  // 버튼 묶음: 고른 값을 저장해 두고 다음에 열 때 그대로 쓴다.
  function choice(attr,key,redraw){
    const all=[...doc.querySelectorAll('[data-'+attr+']')];
    const paint=()=>{for(const o of all)o.setAttribute('aria-pressed',String(o.dataset[attr]===String(prefs[key])));};
    for(const b of all)b.addEventListener('click',()=>{
      prefs[key]=key==='days'?Number(b.dataset[attr]):b.dataset[attr];writePrefs(local,prefs);paint();redraw();
    });
    paint();
  }
  choice('days','days',drawChart);choice('sort','sort',()=>{if(view)drawHoldings();});

  function render(next){
    view=next;
    set('h-total',signedWon(view.pnl),tone(view.pnl));
    set('h-return',pct(view.returnPct),tone(view.returnPct));
    set('h-total-path','원금 '+won(view.capital)+' → 평가액 '+won(view.equity));
    set('h-asof',view.valuationAt?'평가 시각 '+kst(view.valuationAt)+' KST':'평가 시각 —');
    const day=dayChange(view);
    set('h-day-label',!day?'하루 변화':day.day===kstDay(Date.now())?'오늘 하루':dayLabel(day.day)+' 하루');
    set('h-day',day?signedWon(day.pnl)+' ('+pct(day.pct)+')':'—',tone(day?.pnl));
    set('h-day-note',!day?(dayChangeMissing(view)?'직전 거래일 마감 평가 기록 없음':'평가 기록 없음'):(day.prevDay?dayLabel(day.prevDay)+' 마감 평가':'원금')+' 대비 · '+kst(day.at,{date:false})+'까지');
    set('k-equity',won(view.equity));
    set('k-equity-sub',view.valued&&Number.isFinite(view.valuationCash)?(view.valuationGap?'평가 당시 ':'')+'주식 '+won(view.equity-view.valuationCash)+' + 현금 '+won(view.valuationCash):'평가 시점이 맞지 않아 비워 뒀어요');
    set('k-cash',won(view.cash));set('k-cash-sub',view.fileFuture?'파일 원장 · 미래 시각, 평가 비중 보류':view.valuationGap?'현재 체결 원장 · 평가 비중 보류':'비중 '+cashWeight(view));
    set('k-edge',signedWon(view.aiDelta),tone(view.aiDelta));
    set('k-edge-sub',Number.isFinite(view.aiDelta)?'단순 보유 '+signedWon(view.baseline.pnl)+' · AI 판단 '+view.appliedRounds+'회':'같은 조건 비교 기록 없음');
    set('k-cost',signedWon(view.costs.total===null?null:-view.costs.total));
    set('k-cost-sub','수수료 '+won(view.costs.fee)+' · 세금 '+won(view.costs.tax)+' · 슬리피지 '+won(view.costs.slippage));
    // 큰 숫자는 제목 그대로 보유 중 손익만. 확정 손익과 더하면 맨 위 총 환산 수익이 된다.
    const open=view.valued?view.unrealized:null;
    set('k-split',signedWon(open),tone(open));
    set('k-split-sub',(view.fileFuture?'파일 원장 실현손익 ':'팔아서 확정 ')+signedWon(view.realized)+(view.valuationGap?' · 마지막 평가와 합산 보류':Number.isFinite(open)?' · 더하면 '+signedWon(view.pnl):''));
    set('k-dd',view.drawdown===null?'—':pct(-view.drawdown),view.drawdown>0?'down':'flat');
    const off=drawdownNow(view);
    set('k-dd-sub',off===null?'평가 기록 없음':off>0?(view.historical?'마지막 평가는':'지금은')+' 고점 대비 '+pct(-off):view.historical?'마지막 평가가 가장 높은 평가액이에요':'지금이 가장 높은 평가액이에요');
    const ib=view.intrabarEvidence,ibValue=view.intrabarDrawdown;
    set('k-dd-intrabar',Number.isFinite(ibValue)&&ib?.status==='observed'?
      (view.historical?'과거 평가 · ':'')+'장중 공통 관측 낙폭 '+pct(-ibValue)+' · '+ib.intervalMinutes+'분 표본'+
      (ib.openingUnverified?' · 시가 미확인 '+ib.openingUnverified+'회':'')+
      (ib.postFillOpeningUnverified?' · 체결 직후 시가 미확인 '+ib.postFillOpeningUnverified+'회':''):
      '장중 공통 관측 미확인');
    drawRisk(view);
    drawChart();
    drawHoldings();
  }

  function drawHoldings(){
    const list=holdingRows(view,prefs.sort),rows=$('h-rows');rows.replaceChildren();
    for(const th of doc.querySelectorAll('[data-col]')){if(th.dataset.col===prefs.sort)th.setAttribute('aria-sort','descending');else th.removeAttribute('aria-sort');}
    $('h-holdings-count').textContent=String(list.length);
    const cell=(cls,text,label)=>{const td=el('td',cls,text);td.setAttribute('role','cell');if(label)td.dataset.label=label;return td;};
    for(const {h,day} of list){
      const tr=el('tr');tr.dataset.symbol=h.symbol;tr.setAttribute('role','row');
      const href='/detail.html?code='+encodeURIComponent(h.symbol);
      const name=el('th');name.scope='row';name.setAttribute('role','rowheader');
      const a=el('a','h-name');a.href=href;a.append(el('b',null,h.name),el('small',null,h.symbol+(h.sector?' · '+h.sector:'')));name.append(a);
      // 흐름 선의 색은 그 5일의 방향이다(평가손익 색과 섞지 않는다).
      const pts=lastSessions(h.series,5,view.valuationCalendar),move=pts.length>1?pts.at(-1).v-pts[0].v:0;
      const spark=cell('c-spark');spark.append(sparkline(pts,move>0?chartColors.UP:move<0?chartColors.DOWN:chartColors.INK));
      const change=cell('c-day',null,'하루');const won1=el('small',null,signedWon(day?.pnl)),rate=el('b',null,pct(day?.pct));
      rate.dataset.tone=tone(day?.pct);won1.dataset.tone=tone(day?.pnl);change.append(rate,won1);
      const mark=cell('c-mark',won(h.mark),'평가 기준가');if(h.markAt)mark.title='평가 시각 '+kst(h.markAt)+' KST';
      const weight=cell('c-weight',null,'비중'),bar=el('span','h-bar'),fill=el('i'),limit=KRX_PAPER_LIMITS.maxSymbolWeight;
      const measure=holdingWeightStatus(view,h,limit);
      fill.style.width=Math.min(100,(h.weight??0)/limit*100)+'%';if(measure.state==='over')bar.dataset.over='true';bar.append(fill);
      weight.append(bar,el('span',null,measure.text+(measure.state==='over'?' · 한도 밖':'')));
      const pl=cell('c-pl');pl.dataset.tone=tone(h.unrealized);pl.append(el('b',null,signedWon(h.unrealized)),el('small',null,pct(h.unrealizedPct)));
      tr.append(name,spark,cell('c-units',plain(h.units)+'주'),cell('c-avg',won(h.avgCost)),mark,change,cell('c-value',won(h.value),'평가액'),weight,pl);
      // 글자를 끌어 고르거나 새 탭으로 여는 중이면 화면을 옮기지 않는다.
      tr.addEventListener('click',e=>{if(!e.target.closest('a')&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!String(win.getSelection?.()??''))win.location.href=href;});
      rows.append(tr);
    }
    if(!list.length){const tr=el('tr'),td=cell('h-empty','보유 종목이 없어요.');tr.setAttribute('role','row');td.colSpan=9;tr.append(td);rows.append(tr);}
    set('h-cash-value',won(view.cash));
    set('h-cash-weight',cashWeight(view));
    drawTicker(list);
  }

  // 종목 띠: 표에 있는 하루 변화를 한 번 더 흘려 보여 주는 장식이라 읽어 주지 않는다.
  // 한 바퀴가 화면 폭보다 짧으면 이음매가 비므로 12칸 이상으로 채우고, 똑같은 한 벌을 뒤에 붙인다.
  function drawTicker(list){
    const run=$('h-ticker'),bar=$('h-ticker-bar');run.replaceChildren();bar.hidden=!list.length;
    if(!list.length)return;
    const reps=Math.ceil(12/list.length);
    for(let k=0;k<reps*2;k++)for(const {h,day} of list){
      const s=el('span');if(k)s.dataset.copy='true';
      const p=el('em',null,pct(day?.pct));p.dataset.tone=tone(day?.pct);
      s.append(el('b',null,h.name),' '+won(h.mark)+' ',p);run.append(s);
    }
    run.style.setProperty('--run',reps*list.length*7+'s');
  }
  const stop=$('h-ticker-stop'),band=$('h-ticker-bar');let seen=true;
  const paintTicker=()=>{
    band.dataset.paused=String(prefs.still||!seen);
    stop.textContent=prefs.still?'흐르기':'멈춤';stop.setAttribute('aria-label',prefs.still?'종목 띠 다시 흐르게 하기':'흐르는 종목 띠 멈추기');
  };
  stop.addEventListener('click',()=>{prefs.still=!prefs.still;writePrefs(local,prefs);paintTicker();});
  whileSeen(band,doc,win,on=>{seen=on;paintTicker();});

  function drawRisk(v){
    const r=riskBoard(v),box=$('h-risk');box.replaceChildren();
    const cell=(label,value,note,state,t)=>{
      const d=el('div');d.dataset.state=state;
      const dd=el('dd',null,value);if(t)dd.dataset.tone=t;
      const dt=el('dt',null,label);if(state==='over')dt.append(el('em',null,'한도 밖'));else if(state==='unknown')dt.append(el('em',null,'미확인'));
      d.append(dt,dd,el('small',null,note));box.append(d);
    };
    // 한도 상태는 맨 위에서 먼저 알리고, 항목별 숫자는 아래 카드에 둔다.
    const sum=limitSummary(r.limits);set('h-limit',v.historical?'마지막 평가 기준 · '+sum.text.replace('지키고 있어요','지켰어요'):sum.text);$('h-status').dataset.state=sum.state;
    for(const l of r.limits)cell(l.label,l.text,l.note,l.state);
    const p=r.pace,w=r.worstDay;
    cell('한 달로 바꾼 수익',p.monthly===null?'—':pct(p.monthly),p.note,p.monthly===null?'unknown':'info',p.monthly===null?undefined:tone(p.monthly));
    cell('가장 나빴던 하루',w?pct(w.r):'—',w?dayLabel(w.day)+' · 내린 날 '+r.downDays+'일'+(r.missingDays?' · 누락 비교 제외':''):r.missingDays?'직전 마감 평가 누락으로 일별 수익 확인 불가':'평가 기록 부족','info',w?tone(w.r):undefined);
    cell('하루 흔들림',r.dailyVol===null?'—':'±'+plain(r.dailyVol*100,2)+'%',r.dailyVol===null?'확인된 일별 수익 5개부터 계산해요':'보통 하루에 이만큼 오르내려요(표준편차)'+(r.missingDays?' · 누락 비교 제외':''),'info');
    cell('비용 부담',r.cost.bps===null?'—':plain(r.cost.bps/100,2)+'%','원금 대비'+(r.cost.bps===null?'':' · '+plain(r.cost.bps,0)+'bp')+(r.cost.shareOfGain!==null?' · 비용 전 수익의 '+plain(r.cost.shareOfGain*100,0)+'%'
      :v.valuationGap?' · 마지막 평가와 비용 비율 비교 보류':Number.isFinite(r.cost.preCostPnl)?' · 비용 전에도 수익 없음':''),'info');
    // 하루 −3%나 3거래일 연속 하락이면 확대를 쉬는 규칙(krx-circuit.js)을 여기서도 알린다.
    const c=v.valued?circuitAt(krxCircuit(v.history.map(q=>({t:q.t,value:q.v})),undefined,{initialCapital:v.capital,calendar:v.valuationCalendar,startedAt:v.startedAt}),Date.now(),v.valuationCalendar):null,alert=$('h-risk-alert');
    alert.hidden=!c||c.state==='normal';alert.textContent=alert.hidden?'':(c.headline+' · '+c.detail).replace(/-(?=\d)/g,'−');
    $('h-risk-foot').textContent='참고: 레버리지 없이 13년(2013~2026) KRX 전 종목으로 검증한 규칙 중 가장 좋은 것이 연 11%, 월로 약 '
      +plain(bestTestedMonthly*100,1)+'%였어요. 월 7~10%는 시장이 아주 좋은 몇 달에나 나오는 숫자라, 이 칸은 목표에 못 미쳐도 위험을 늘리라는 뜻이 아니에요.';
  }
  startShell(doc,win,render,{forecastRefresh:true});
  startMarketStrip(doc,win);
  spinEngine($('h-engine'),doc,win);
}

const cashWeight=v=>v.valued&&!v.valuationGap&&v.equity>0&&Number.isFinite(v.cash)?plain(v.cash/v.equity*100,1)+'%':'—';

// 엔진 화면과 같은 Blender 렌더(6×4 스프라이트, 24칸)를 총 환산 수익 옆에서 돌린다.
// 한 칸이 약 0.48초라 매 프레임 깨우지 않고 그 간격으로만 그리고, 안 보이면 멈춘다.
const engineStepMs=476;
function spinEngine(canvas,doc,win){
  const g=canvas?.getContext('2d');if(!g||!win.Image)return;
  const img=new win.Image(),reduce=win.matchMedia?.('(prefers-reduced-motion: reduce)');
  let n=0,timer=null,seen=true,ready=false;
  const draw=()=>{const w=img.naturalWidth/6;g.clearRect(0,0,canvas.width,canvas.height);g.drawImage(img,(n%6)*w,Math.floor(n/6)*w,w,w,0,0,canvas.width,canvas.height);};
  const sync=()=>{const go=ready&&seen&&!reduce?.matches;
    if(go&&timer===null)timer=win.setInterval(()=>{n=(n+1)%24;draw();},engineStepMs);
    else if(!go&&timer!==null){win.clearInterval(timer);timer=null;}};
  img.onload=()=>{ready=true;draw();sync();};
  reduce?.addEventListener?.('change',sync);
  whileSeen(canvas,doc,win,on=>{seen=on;sync();});
  img.decoding='async';img.src='/assets/engine-sprite.webp';
}

if(typeof document!=='undefined'&&typeof window!=='undefined'&&document.getElementById('h-equity-chart'))startHome(document,window);
