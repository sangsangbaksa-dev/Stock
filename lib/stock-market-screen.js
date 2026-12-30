const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const time=d=>new Date(d).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
const date=s=>esc(s).replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
const won=n=>n.toLocaleString('ko-KR')+'원';
const rate=n=>(n>0?'+':'')+n.toFixed(2)+'%';
const tone=n=>n>0?'up':n<0?'down':'flat';
const styles=`
:root{--s-mute:#66625d;--s-up:#c3281f;--s-down:#2a59c9;--s-orange-ink:#ad3c14}
html{scroll-padding-top:68px}
.site-nav a[aria-current=page]{color:var(--s-orange-ink)}
.site-tools .site-btn{min-height:36px}
main>*{min-width:0}
#ticker .h-total{display:grid;align-content:center}
#ticker h1{font-weight:600;color:var(--s-ink-2);font-size:14px}
#ticker .h-total-value{font-size:clamp(36px,4vw,52px)}
#ticker .h-total-asof{font-size:12px}
#ticker .h-total-sub{font-weight:600}
#ticker .h-keys div{align-content:center}
#ticker small{display:block;margin-top:5px;font:400 12px/1.4 var(--s-sans)}
.market-flow{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:1px;background:var(--s-line-2)}
.market-flow span{background:var(--s-card);padding:12px 16px;font-size:13px;font-weight:600;border-top:3px solid var(--s-line)}
.market-flow span:nth-child(-n+2){border-color:var(--s-orange)}
#astra-step{background:#fbefe9;color:#893412}
.h-risk-foot{font-size:12px}
#period-control label{position:relative;display:grid;place-items:center;padding:0 13px;min-height:36px;font-weight:600;cursor:pointer}
#period-control label+label{border-left:1px solid var(--s-line)}
#period-control input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}
#period-control label:has(:checked){background:var(--s-ink);color:var(--s-card)}
#period-control label:focus-within{outline:2px solid var(--s-orange)}
#trend-control{background:var(--s-card);color:var(--s-ink);border:1px solid var(--s-line);font:600 14px var(--s-sans);min-height:38px;padding:0 12px;max-width:100%}
#trend>div,#trend figure{display:none}
#trend figure{margin:0;padding:12px 16px}
#trend figcaption,.plot-axis,#quotes article>div,#order-panel header,#order-panel .line{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
#trend figcaption{margin-bottom:10px;font-size:15px}
#trend figcaption b{font:700 20px var(--s-mono)}
.plot-area{display:grid;grid-template-columns:auto 1fr;gap:10px}
.plot-labels{display:flex;flex-direction:column;justify-content:space-between;text-align:right}
.plot-labels,.plot-axis{font:12px/1.4 var(--s-mono);color:var(--s-mute)}
.plot-area svg{width:100%;height:clamp(164px,22vh,250px)}
.plot-axis{margin-top:6px}
#quotes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(275px,100%),1fr));gap:1px;background:var(--s-line-2)}
#quotes article{padding:16px;background:var(--s-card);min-width:0}
#quotes strong{font-size:15px}
#quotes small{font-size:12px;color:var(--s-mute)}
#quotes b{font:700 22px var(--s-mono)}
#quotes em{font:700 15px var(--s-mono)}
#quotes article div+div{margin:12px 0}
#quotes svg{width:100%;height:60px}
#order-panel{padding:16px;border-left:3px solid var(--s-orange)}
#order-panel section,#list article{border:1px solid var(--s-line-2);padding:14px;margin:10px 0}
#order-panel h1,#order-panel h2{font-size:17px;margin:4px 0}
#order-panel b,#message{color:#a33715;font-weight:700}
#order-panel button{background:var(--s-ink);color:#fff;border:0;padding:12px 16px;font:600 14px var(--s-sans);cursor:pointer}
#order-panel button:disabled{opacity:.5;cursor:default}
#order-panel #candidate-alert{position:fixed;right:16px;bottom:16px;z-index:45;max-width:min(400px,calc(100vw - 32px));padding:16px;background:#231f1b;color:white;border:1px solid #d65b2e;box-shadow:0 6px 22px #0003;border-radius:12px}
#candidate-alert strong,#candidate-alert span,#candidate-alert a{display:block;margin:4px 0;line-height:1.5}
#candidate-alert span{font-variant-numeric:tabular-nums;color:#ffb794}
#candidate-alert a{color:white;text-decoration:underline}
#order-panel #stage{background:#fff2e9;border:1px solid #d05a31}
#order-panel #go{background:#ad3c14;font-size:18px;min-height:52px;width:100%}
#order-panel footer{padding-top:12px;font-size:13px;color:var(--s-ink-2)}
@media(max-width:880px){
.site-head{flex-wrap:wrap;gap:6px 12px;padding-top:8px}
.site-nav{order:3;width:100%;margin:0;padding:0;min-height:40px}
.site-nav a{padding:0 10px}
.site-tools{width:auto;margin:0 0 0 auto}
.site-tools .site-btn{padding:0 9px;font-size:12px}
.market-flow{grid-template-columns:repeat(2,minmax(0,1fr))}
.market-flow #astra-step{grid-column:1/-1}
html{scroll-padding-top:125px}
}
@media(max-width:480px){
.site-head{position:static}
.site-brand{font-size:11px;letter-spacing:.09em}
.site-tools .site-chip{display:none}
.site-nav a{padding:0 6px;font-size:12px}
#ticker .h-keys div{grid-column:auto}
#trend figcaption{font-size:13px}
#trend figcaption b{font-size:17px}
html{scroll-padding-top:8px}
}
`;
const periods=[5,10,20];
function line(bars,width,height,color,large=false){
  const low=Math.min(...bars),high=Math.max(...bars);
  const points=bars.map((n,i)=>[Math.round(i*width/Math.max(1,bars.length-1)),
    high===low?height/2:4+Math.round((high-n)*(height-8)/(high-low))].join(',')).join(' ');
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
    ${large?[1,50,99].map(y=>`<line x2="100%" y1="${y}%" y2="${y}%" stroke="#dcd8d1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>`).join(''):''}
    <polygon points="0,${height} ${points} ${width},${height}" fill="${color}" opacity=".07"/>
    <polyline points="${points}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
function charts(row){
  return '<div>'+periods.map(days=>{
    const bars=row.bars.slice(-days),low=Math.min(...bars),high=Math.max(...bars);
    return `<figure class="p${days}"><figcaption><strong>${esc(row.name)} · ${esc(row.symbol)}</strong>
      <span>현재가　<b>${won(row.price)}</b>　<strong data-tone="${tone(row.rate)}">${rate(row.rate)}</strong></span></figcaption>
      <div class="plot-area"><div class="plot-labels">${[high,Math.round((high+low)/2),low].map(y=>'<span>'+won(y)+'</span>').join('')}</div>
      ${line(bars,920,180,'#e4572a',true)}</div>
      <div class="plot-axis"><span>${bars.length}거래일 · 시작 ${won(bars[0])}</span><span>${date(row.day)} · ${won(bars.at(-1))}</span></div></figure>`;
  }).join('')+'</div>';
}

export function screen({at,rows},view,css,delayed=false,livePanel='',draftState){
  const progress=new Map([['ready','주문안 준비'],['blocked','준비 보류'],['empty','후보 없음'],['preparing','검증 중']]);
  const stage=view&&Date.now()-Date.parse(view.at)>=300000?'기한 만료':progress.get(draftState)??'대기';
  const kst=new Date(Date.parse(at)+32400000),hhmm=kst.toISOString().slice(11,16);
  const active=kst.getUTCDay()%6!==0&&hhmm>='09:00'&&hhmm<'15:30';
  const label=delayed&&active?'갱신 지연 · 이전 시세':active?'장중 조회 · 약 15초 간격':'장외 · 마지막 조회가';
  const up=rows.filter(r=>r.rate>0).length,down=rows.filter(r=>r.rate<0).length,flat=rows.length-up-down;
  const average=rows.reduce((sum,r)=>sum+r.rate,0)/rows.length;
  const rules=rows.map((_,i)=>`#market-trend:has(option:nth-child(${i+1}):checked) #trend>div:nth-child(${i+1}){display:block}`).join('')+
    periods.map(n=>`#market-trend:has(#range-${n}:checked) #trend .p${n}{display:block}`).join('');
  const cards=rows.map(r=>{
    const color=r.rate>0?'#c3281f':r.rate<0?'#2a59c9':'#66625d';
    const action=view?.rows.find(v=>v.symbol===r.symbol)?.side;
    return `<article><div><strong>${esc(r.name)}</strong><small>${esc(r.market)} · ${esc(r.symbol)}</small></div>
    <div><b>${won(r.price)}</b><em data-tone="${tone(r.rate)}">${rate(r.rate)}</em></div>
    ${line(r.bars,270,63,color)}
    <div><small>최근 ${r.bars.length}거래일</small><small>Astra · ${({buy:'매수',sell:'매도',hold:'관망'})[action]??'판단 대기'}</small></div></article>`;
  }).join('');
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  ${livePanel?'':'<meta http-equiv="refresh" content="15"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'">'}
  <title>Stock · Market Desk</title><style>${css}\n${styles}\n${rules}</style>
  <header class="site-head">
    <a class="site-brand" href="#ticker"><span class="site-orb" aria-hidden="true"></span>MARKET DESK</a>
    <nav class="site-nav" aria-label="화면 이동"><a href="#ticker" aria-current="page">대시보드</a><a href="#flow">운용 과정</a><a href="#market-trend">주가 추이</a><a href="#breadth">종목별 시세</a></nav>
    <div class="site-tools">${livePanel?'<a class="site-btn" href="#order-panel">한국투자증권 · 실전 주문</a>':'<span class="site-chip">조회 전용</span><a class="site-btn open-desk" href="http://localhost:31847/" rel="noreferrer">실전 주문 화면 열기 ↗</a>'}</div>
  </header>
  <main><section id="ticker" class="h-hero">
    <div class="h-total"><h1 class="h-eyebrow">국내 주식 시세 · 관심 종목 평균 등락률</h1>
    <p class="h-total-value" data-tone="${tone(average)}">${rate(average)}</p>
    <p class="h-total-sub">전일 대비 ${rows.length}종목 단순 평균</p>
    <p class="h-total-asof">한국투자증권 · ${label}<br>수집 완료 ${time(at)} KST</p></div>
    <dl class="h-keys">
      <div class="is-key"><dt>상승</dt><dd data-tone="up">${up}종목</dd></div>
      <div><dt>보합</dt><dd>${flat}종목</dd></div>
      <div><dt>하락</dt><dd data-tone="down">${down}종목</dd></div>
      <div><dt>모의 원금</dt><dd>1,000만 원</dd></div>
      <div><dt>주간 손실 기준</dt><dd>50만 원</dd></div>
      <div><dt>누적 손실 기준</dt><dd>100만 원</dd></div>
    </dl>
  </section>
  <section class="h-card" id="flow"><header class="h-card-head"><div><h2>운용 프로세스</h2></div><span>평일 09:42 – 15:12 · 30분 간격</span></header>
  <div class="market-flow"><span>01　KRX 종목 선별</span><span>02　KIS 시세 ${rows.length}건</span><span id="astra-step">03　Astra ${view?time(view.at):'판단 대기'}</span><span id="claude-step">04　Claude ${stage}</span><span id="auth-step">05　패스키 승인 대기</span><span id="send-step">06　실전 전송 전</span></div>
  <p class="h-risk-foot">장중 수집 시각이 1분 이상 지나면 지연된 시세입니다. 표시 가격은 체결가와 다를 수 있습니다.${livePanel?'':' 조회 전용 파일입니다. 실전 주문은 이 PC에서 Stock 주문 앱을 실행한 뒤 위 버튼으로 연결하세요.'}</p></section>
  <section class="h-card" id="market-trend"><header class="h-card-head"><div><h2>주가 추이</h2><p>한국투자증권 일봉 종가 · 장중 마지막 값은 잠정치입니다.</p></div>
    <select id="trend-control" aria-label="차트 종목">${rows.map(r=>`<option>${esc(r.name)} · ${esc(r.symbol)}</option>`).join('')}</select>
    <div class="h-range" id="period-control" role="group" aria-label="기간">${periods.map(n=>`<label><input type="radio" id="range-${n}" name="range" value="${n}" ${n===20?'checked':''}>${n===20?'전체':n+'일'}</label>`).join('')}</div>
  </header><div id="trend">${rows.map(charts).join('')}</div></section>
  ${livePanel?'<section class="h-card" id="order-panel">'+livePanel+'</section>':''}
  <section class="h-card"><header class="h-card-head" id="breadth"><div><h2>관심 종목 <b>${rows.length}</b></h2><p>일봉 기준일 ${date(rows[0].day)} · Astra 모의 판단 ${view?time(view.at)+' KST':'대기 중'}</p></div>
  <strong><span data-tone="up">상승 ${up}</span>　보합 ${flat}　<span data-tone="down">하락 ${down}</span></strong></header>
  <aside id="quotes">${cards}</aside></section></main></html>`;
}
