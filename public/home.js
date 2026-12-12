// 대시보드: 총 환산 수익, 핵심 숫자, 자산 추이, 보유 종목 표.
import {legacyLandingTarget} from './landing.js';
import {kst,pct,plain,signedWon,tone,won} from './site-data.js';
import {chartColors,mountLineChart} from './site-chart.js';
import {forecastBand} from './site-forecast.js';
import {el,startShell} from './site-shell.js';
import {bestTestedMonthly,riskBoard} from './site-risk.js';

const manwon=n=>!Number.isFinite(n)?'—':Math.abs(n)>=1e8?(n/1e8).toFixed(2)+'억':Math.round(n/1e4).toLocaleString('ko-KR')+'만';

// 일봉 단위가 아니라 거래일 기준으로 자른다(마지막 기록일에서 n거래일).
export function lastSessions(points,days){
  if(!days)return points;
  const day=p=>new Date(Date.parse(p.t)+9*3600000).toISOString().slice(0,10);
  const keep=new Set([...new Set(points.map(day))].slice(-days));
  return points.filter(p=>keep.has(day(p)));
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
  let view=null,days=0;
  function drawChart(){
    if(!view)return;
    const ai=lastSessions(view.history,days),base=lastSessions(view.baselineHistory,days);
    const up=(ai.at(-1)?.v??0)>=(view.capital??0);
    // 변동성은 전체 기록으로 잡고, 다음 정규장 한 번만큼만 그린다. 중앙선은 '변화 없음'.
    const fc=ai.length>1?forecastBand(view.history,{horizon:13}):null;
    chart.set({band:fc?{points:fc.band,name:'예측 80%',color:'rgba(228,87,42,.12)'}:null,series:[
      {name:'단순 보유',points:base,color:chartColors.GREY,width:1.3,dash:[4,3]},
      {name:'내 계좌',points:ai,color:chartColors.ORANGE,width:2,fill:up?'rgba(228,87,42,.16)':'rgba(47,98,217,.12)'},
    ],ref:{v:view.capital,label:'원금 '+manwon(view.capital)},empty:view.valued?'평가 기록이 두 번 이상 쌓이면 그래프를 그려요':'평가액을 계산할 수 없는 기록이에요'});
  }
  for(const b of doc.querySelectorAll('[data-days]'))b.addEventListener('click',()=>{
    days=Number(b.dataset.days);for(const o of doc.querySelectorAll('[data-days]'))o.setAttribute('aria-pressed',String(o===b));drawChart();
  });
  function render(next){
    view=next;
    set('h-total',signedWon(view.pnl),tone(view.pnl));
    set('h-return',pct(view.returnPct),tone(view.returnPct));
    set('h-total-path','원금 '+won(view.capital)+' → 평가액 '+won(view.equity));
    set('h-asof',view.valuationAt?'평가 시각 '+kst(view.valuationAt)+' KST':'평가 시각 —');
    set('k-equity',won(view.equity));set('k-equity-sub','원금 '+won(view.capital));
    set('k-cash',won(view.cash));set('k-cash-sub','비중 '+(view.valued&&view.equity>0?plain(view.cash/view.equity*100,1)+'%':'—'));
    set('k-edge',signedWon(view.aiDelta),tone(view.aiDelta));
    set('k-edge-sub',Number.isFinite(view.aiDelta)?'단순 보유 '+signedWon(view.baseline.pnl)+' · AI 판단 '+view.appliedRounds+'회':'같은 조건 비교 기록 없음');
    set('k-cost','−'+won(view.costs.total).replace(/^−/,''));
    set('k-cost-sub','수수료 '+won(view.costs.fee)+' · 세금 '+won(view.costs.tax)+' · 슬리피지 '+won(view.costs.slippage));
    set('k-split',signedWon(view.unrealized),tone(view.unrealized));
    set('k-split-sub','매도 실현 '+signedWon(view.realized));
    set('k-dd',view.drawdown===null?'—':(view.drawdown>0?'−':'')+plain(view.drawdown*100,2)+'%',view.drawdown>0?'-1':undefined);
    drawRisk(view);
    drawChart();
    const rows=$('h-rows');rows.replaceChildren();
    $('h-holdings-count').textContent=String(view.holdings.length);
    for(const h of view.holdings){
      const tr=el('tr');tr.dataset.symbol=h.symbol;
      const href='/detail.html?code='+encodeURIComponent(h.symbol);
      const name=el('th');name.scope='row';const a=el('a','h-name');a.href=href;a.append(el('b',null,h.name),el('small',null,h.symbol+(h.sector?' · '+h.sector:'')));name.append(a);
      const color=h.unrealized>0?chartColors.UP:h.unrealized<0?chartColors.DOWN:chartColors.INK;
      const spark=el('td','c-spark');spark.append(sparkline(lastSessions(h.series,5),color));
      const weight=el('td','c-weight');const bar=el('span','h-bar');const fill=el('i');fill.style.width=Math.min(100,(h.weight??0)*100/.3)+'%';bar.append(fill);
      weight.append(bar,el('span',null,h.weight===null?'—':plain(h.weight*100,1)+'%'));
      const pl=el('td','c-pl');pl.dataset.tone=tone(h.unrealized);pl.append(el('b',null,signedWon(h.unrealized)),el('small',null,pct(h.unrealizedPct)));
      tr.append(name,spark,el('td',null,plain(h.units)+'주'),el('td',null,won(h.avgCost)),el('td',null,won(h.mark)),el('td',null,won(h.value)),weight,pl);
      tr.addEventListener('click',e=>{if(!e.target.closest('a'))win.location.href=href;});
      rows.append(tr);
    }
    if(!view.holdings.length){const tr=el('tr');const td=el('td','h-empty','보유 종목이 없어요.');td.colSpan=8;tr.append(td);rows.append(tr);}
    set('h-cash-value',won(view.cash));
    set('h-cash-weight',view.valued&&view.equity>0?plain(view.cash/view.equity*100,1)+'%':'—');
    const tick=$('h-ticker');tick.replaceChildren();
    for(let k=0;k<2;k++)for(const h of view.holdings){const s=el('span');s.append(el('b',null,h.name),' '+won(h.mark)+' ');const p=el('em',null,pct(h.unrealizedPct));p.dataset.tone=tone(h.unrealized);s.append(p);tick.append(s);}
  }
  function drawRisk(v){
    const r=riskBoard(v),box=$('h-risk');box.replaceChildren();
    const cell=(label,value,note,state,t)=>{
      const d=el('div');d.dataset.state=state;
      const dd=el('dd',null,value);if(t)dd.dataset.tone=t;
      const dt=el('dt',null,label);if(state==='over')dt.append(el('em',null,'한도 밖'));else if(state==='unknown')dt.append(el('em',null,'미확인'));
      d.append(dt,dd,el('small',null,note));box.append(d);
    };
    for(const l of r.limits)cell(l.label,l.text,l.note,l.state);
    const p=r.pace;
    cell('월 환산 수익',p.monthly===null?'—':pct(p.monthly),p.note,p.monthly===null?'unknown':p.state==='ok'?'ok':'warn',p.monthly===null?undefined:tone(p.monthly));
    cell('가장 나빴던 하루',r.worstDay?pct(r.worstDay.r):'—',r.worstDay?r.worstDay.day+' · 하락한 날 '+r.downDays+'일':'평가 기록 부족','info',r.worstDay?tone(r.worstDay.r):undefined);
    cell('하루 변동성',r.dailyVol===null?'—':plain(r.dailyVol*100,2)+'%',r.dailyVol===null?'거래일 5일 이상부터 계산':'일간 수익률 표준편차','info');
    cell('비용 부담',r.cost.bps===null?'—':plain(r.cost.bps,0)+'bp',r.cost.shareOfGain!==null?'원금 대비 · 비용 전 수익의 '+plain(r.cost.shareOfGain*100,0)+'%'
      :Number.isFinite(r.cost.preCostPnl)?'원금 대비 · 비용 전에도 수익 없음':'원금 대비','info');
    $('h-risk-foot').textContent='참고: 레버리지 없이 13년(2013~2026) KRX 전 종목으로 검증한 규칙 중 가장 좋은 것이 연 11%, 월로 약 '
      +plain(bestTestedMonthly*100,1)+'%였어요. 월 7~10%는 시장이 아주 좋은 몇 달에나 나오는 숫자라, 이 칸은 목표에 못 미쳐도 위험을 늘리라는 뜻이 아니에요.';
  }
  startShell(doc,win,render);
  spinEngine($('h-engine'),win);
}

// 엔진 화면과 같은 Blender 렌더(6×4 스프라이트)를 총 환산 수익 옆에서 돌린다.
function spinEngine(canvas,win){
  const g=canvas?.getContext('2d');if(!g)return;
  const img=new Image(),still=win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  img.onload=()=>{const fw=img.naturalWidth/6;let last=-1;
    const tick=now=>{const n=still?0:Math.floor(now/1000*.55/(Math.PI*2)*24)%24;
      if(n!==last){last=n;g.clearRect(0,0,canvas.width,canvas.height);g.drawImage(img,(n%6)*fw,Math.floor(n/6)*fw,fw,fw,0,0,canvas.width,canvas.height);}
      if(!still)win.requestAnimationFrame(tick);};
    win.requestAnimationFrame(tick);};
  img.src='/assets/engine-sprite.webp';
}

if(typeof document!=='undefined'&&typeof window!=='undefined'&&document.getElementById('h-equity-chart'))startHome(document,window);
