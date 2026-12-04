import './universe.js';
import {teams} from './teams.js';
import {updateFlow} from './flow.js';
import {desktopState,sourceUrl} from './desktop.js';
const get=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const result=document.createElement(tag);result.textContent=text;if(cls)result.className=cls;return result};
const display=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
const pct=n=>(n>=0?'+':'')+display(n)+'%';
const format=(date,zone,full=false)=>new Intl.DateTimeFormat('ko',{timeZone:zone,hour:'2-digit',minute:'2-digit',...(full?{month:'numeric',day:'numeric'}:{second:'2-digit'}),hourCycle:'h23'}).format(date);
const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const won=new Intl.NumberFormat('ko-KR',{style:'currency',currency:'KRW'});
let money=won;
const shortDate = new Intl.DateTimeFormat('ko-KR',{month:'numeric',day:'numeric',timeZone:'Asia/Seoul'});
const statusText={complete:'모의 분석 기록',stale:'새 시세 대기',unchanged:'변경 없음',error:'시세 확인 오류'};
let server={mode:'loading'}, imported=null, range=30, active=-1, chartData=[];
const canvas=get('chart'), ctx=canvas.getContext('2d');
const dateLabel = t => t && Number.isFinite(Date.parse(t)) ? format(new Date(t),'Asia/Seoul',true)+' KST' : '—';
const weight = bps => Number.isFinite(bps)?display(bps/100,1)+'%':'—';
function render() {
  const state = imported || server;
  const korean=(state.market || 'KRX')==='KRX';
  money=korean?won:usd;
  const capital=state.comparison?.initialCapital ?? (korean?null:10000);
  get('capital-label').textContent=(capital?'가상 원금 '+money.format(capital):'가상 원금 미입력')+' · '+(korean?'KRW':'USD');
  get('cost-label').textContent=korean?'모의 비교 · 입력한 수수료·매도세·슬리피지 기준':'모의 운용 · 수수료 0.10% · 슬리피지 0.05%';
  const stored = state.snapshot;
  const current = Array.isArray(stored?.publication?.routing);
  const snapshot = current ? stored : null;
  const account=stored?.performance || state.comparison?.strategies.ai;
  const mode=get('mode');mode.dataset.mode=state.mode;
  mode.textContent=({desktop:korean?'한국장 터미널 기록':'미국장 가져온 기록',setup:'한국장 · 터미널',live:'모의 운용',offline:'연결 오류',loading:'연결 확인'})[state.mode];
  get('heartbeat').textContent=state.check ? format(new Date(state.check.checkedAt),'Asia/Seoul',true)+' · '+(state.observationOnly?'자동 관찰':statusText[state.check.state] || '확인') : state.mode==='setup'?'분석 시작 전':'확인 기록 대기';
  const history = account?.history || [];
  const latest = history.at(-1);
  const cutoff = range && latest ? Date.parse(latest.t)-(range-1)*86400000 : 0;
  chartData = history.filter(point=>Date.parse(point.t)>=cutoff);
  for (const button of document.querySelectorAll('[data-range]')) button.disabled=!history.length;
  const hasEquity = Number.isFinite(account?.equity);
  const pnl = hasEquity ? account.equity-capital : 0;
  get('equity').textContent=hasEquity?money.format(account.equity):'—';
  get('pnl').textContent=hasEquity?(pnl>0?'+':'')+money.format(pnl):'—';
  get('return').textContent=hasEquity?pct(pnl/capital*100):'—';
  get('drawdown').textContent=hasEquity?display(account.drawdown*100)+'%':'—';
  for (const id of ['pnl','return']) get(id).className=hasEquity?(pnl>=0?'up':'down'):'';
  get('source').textContent=latest?'모의 운용 기록 · '+shortDate.format(new Date(latest.t)):'모의 운용 기록 대기';
  const reviewed=state.mode==='desktop' ? state.check?.state==='complete' : snapshot?.scans?.some(report=>report.id==='quality');
  get('decision').textContent=state.observationOnly?'자동 관찰 · 비중 변경 없음':reviewed && snapshot?.decision==='watch'?'모의 거래안 확정':reviewed && snapshot?.decision==='hold'?'보유 유지':'판정 대기';
  get('budget').textContent=state.mode==='live'?'$'+display(state.reservedUsd)+' / $'+display(state.capUsd):korean?'Claude 구독 · 일반 최대 5회 · 긴급 최대 2회/일':'Claude Code 구독';
  get('krx-flow').hidden=!korean;
  for (const id of ['us-flow','team','team-link']) get(id).hidden=korean;
  const groups=get('groups');
  const opened=[...groups.querySelectorAll('details')].map(detail=>detail.open);
  groups.replaceChildren();
  let detailIndex=0;
  for(const team of korean?[]:teams){
    const group=node('article','','group');group.style.setProperty('--tone',team.color);
    const header=node('header','');header.append(node('h3',team.name),node('span',team.roles.length+'개 역할'));group.append(header);
    const reports=snapshot?.scans?.filter(x=>x.id && x.name===team.name) || [];
    team.roles.forEach(([name,task],i)=>{
      const report=reports.find(group=>group.rows.some(row=>row.role===name));
      const row=report?.rows.find(row=>row.role===name);const details=node('details','');details.open=opened[detailIndex++] || false;
      const summary=node('summary','');summary.append(node('span',name),node('span',row?(report.status==='skipped'?'생략':(row.available ?? report.status==='ok')?(row.status==='watch'?'관찰':'보류'):'미실행'):'대기','role-state'));
      details.append(summary,node('p',row?.note || task));group.append(details);
    });
    groups.append(group);
  }
  renderDesk(state);
  renderComparison(state.comparison);
  renderUsage(state);
  renderPortfolio(snapshot?.publication, account, state);
  if (!korean) updateFlow(state.mode, snapshot, state.market);
  draw();
}
function renderDesk(state) {
  const snapshot=state.snapshot;
  const status=state.mode==='loading'?'연결 상태 확인 중':
    state.mode==='setup'?'터미널에서 검증한 결과 JSON을 불러오세요.':
    state.mode==='offline'||state.check?.state==='error'?'데이터 연결 또는 분석 실패':
    state.observationOnly?'자동 관찰 메모':!snapshot?'첫 정상 분석 대기':state.check?.state==='stale'?'새 시세 대기':'최근 분석 기록';
  get('desk-status').textContent=status;
  const past=state.mode==='desktop' ? desktopHistory.filter(entry=>entry.kind==='decision' &&
    entry.market===state.market && entry.at<=state.check.checkedAt) : [];
  const lastOk=[past.at(-1)?.at,snapshot?.lastSuccessAt].filter(Boolean).sort().at(-1);
  get('last-ok').textContent=dateLabel(lastOk);
  get('next-scan').textContent=state.nextAt?dateLabel(state.nextAt)+(Date.parse(state.nextAt)<Date.now()?' · 확인 필요':''):'예약 미확인';
  const inferred=snapshot?.publication?.routing?.find(item=>item.verdict&&item.verdict.action!=='hold');
  const historic=[snapshot?.lastChange,past.findLast(entry=>entry.change)?.change].filter(Boolean)
    .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0];
  const change=inferred && (!historic || Date.parse(snapshot.publication.at)>Date.parse(historic.at))
    ? {...inferred,note:inferred.verdict.note} : historic;
  get('last-change').textContent=change
    ? change.symbol+' '+weight(change.currentBps)+' → '+weight(change.targetBps)+(change.count>1?' 외 '+(change.count-1)+'종목':'')
    : snapshot?.publication?'비중 변경 기록 없음':'판단 기록 대기';
  get('last-reason').textContent=change?.note || '';
  get('desktop-clear').hidden=!imported;
}

function renderComparison(comparison) {
  const container=get('comparison-results');
  container.replaceChildren();
  for (const [key,label] of [['ai','AI 토론 전략'],['equal','10종목 동일비중 보유'],['noDebate','토론 생략 전략']]) {
    const result=comparison?.strategies[key];
    const card=node('article','','comparison-card');
    card.append(node('h3',label),node('small','순수익률'),
      node('strong',result?pct(result.netReturn*100):'—',result?(result.netReturn>=0?'up':'down'):null),
      node('p','최대 낙폭 '+(result?display(result.drawdown*100)+'%':'—')),
      node('p','누적 거래비용 '+(result?money.format(result.cost):'—')));
    container.append(card);
  }
  get('comparison-period').textContent=comparison
    ? dateLabel(comparison.startedAt)+' ~ '+dateLabel(comparison.asOf)+' · 공통 봉 '+comparison.observations+'개'
    : '동일한 10종목과 시작일, 거래비용으로 비교합니다.';
  const unfilled=comparison && (comparison.pendingRounds || comparison.supersededRounds)
    ? ' · 다음 공통 봉 대기 '+comparison.pendingRounds+'회 · 체결 전 대체 '+comparison.supersededRounds+'회' : '';
  if (comparison?.appliedRounds) {
    const {ai,equal,noDebate}=comparison.strategies;
    get('comparison-note').textContent='모의 판단 '+comparison.appliedRounds+'회 반영 · 동일비중 보유 대비 순수익률 '+
      display((ai.netReturn-equal.netReturn)*100)+'%p'+
      (noDebate?' · 토론 생략 대비 '+display((ai.netReturn-noDebate.netReturn)*100)+'%p':' · 독립 비교 기록 부족')+unfilled;
  } else {
    get('comparison-note').textContent=comparison
      ? '공통 초기 배분만 반영했습니다'+unfilled+'.'
      : '공통 10종목의 시세와 원금·거래비용을 불러오면 비교를 시작합니다. 토론 생략 전략에는 별도 판단 기록이 필요합니다.';
  }
}
const expanded = new Set();
function renderUsage(state) {
  const usage=state.usage;
  const percent=value=>Number.isFinite(value)?value.toLocaleString('ko-KR',{maximumFractionDigits:2})+'%':'—';
  get('usage-session').textContent=percent(usage?.sessionPct);
  get('usage-week').textContent=percent(usage?.weeklyPct);
  get('usage-fable').textContent=percent(usage?.fableWeeklyPct);
  get('usage-time').textContent=dateLabel(usage?.checkedAt);
  const log=(state.mode==='desktop'?desktopHistory.filter(e=>(e.market||'US')===state.market):state.snapshot?.debateLog || []).slice(-5);
  const history=get('debate-history');
  history.replaceChildren();
  if (!log.length) history.append(node('p','회차별 토론 기록이 아직 없습니다.','portfolio-empty'));
  for (const entry of log.reverse()) {
    const row=node('div','','usage-row');
    row.append(node('time',dateLabel(entry.at)),node('strong',(state.mode==='desktop' && !entry.kind?'이전 파일 분류 · ':'')+'일반 토론 '+entry.debate+'종목 · 긴급 신호 '+entry.urgent+'종목'));
    history.append(row);
  }
}
function renderPortfolio(post,account,state){
  get('publication-time').textContent=post ? dateLabel(post.at) : '게시 대기';
  const allocations=get('allocations');
  allocations.replaceChildren();
  if (post?.routing) {
    const count = route=>post.routing.filter(item=>item.route===route).length;
    allocations.append(node('p',`관찰 ${post.routing.length}종목 · 토론 ${count('debate')}종목 · 긴급 신호 ${count('urgent')}`,'portfolio-meta'));
    if (post.coverage) allocations.append(node('p','상장주 목록 '+post.coverage.listed.toLocaleString('ko-KR')+
      '종목 · 장중 조회 '+post.coverage.requested+'종목 · 최신 봉 확인 '+post.coverage.fresh+'종목','portfolio-meta'));
    if (post.coverage?.markets) {
      const coverageDetail=node('details','','portfolio-meta');
      coverageDetail.append(node('summary','시장별 조회와 자료 누락'));
      for (const [market,stats] of Object.entries(post.coverage.markets)) {
        coverageDetail.append(node('p',market+' · 상장 '+stats.listed+' · 조회 '+stats.requested+
          ' · 최신 봉 '+stats.fresh+' · 분석 자료 '+stats.ready+' · 업종 확인 '+stats.industryKnown));
      }
      allocations.append(coverageDetail);
    }
    const routeLabel = {debate:'일반 토론',urgent:'긴급 직행',skip:'토론 생략'};
    const actionLabel = {buy:'모의 매수',sell:'모의 매도',hold:'유지'};
    for (const item of post.routing) {
      const row=node('div','','portfolio-row');
      const verdict = item.verdict;
      row.append(node('strong',item.name?item.name+' ('+item.symbol+')':item.symbol),node('span',routeLabel[item.route]+' · '+(item.waiting?'가격 반응 대기':state.observationOnly?'관찰':state.check?.state==='error'?'판정 보류':actionLabel[verdict?.action] || '유지')));
      row.append(node('p',weight(item.currentBps)+' → '+weight(item.targetBps)+' / '+(item.waiting?item.note:verdict?.note || item.note)));
      if (item.invalidate || verdict?.invalidate) row.append(node('p','판단을 뒤집을 조건 · '+(verdict?.invalidate || item.invalidate)));
      if (item.jury) {
        const voteLabel={buy:'매수',sell:'축소',hold:'유지'};
        for (const score of item.jury.results.filter(score=>score.votes)) {
          row.append(node('p',voteLabel[score.action]+' '+score.votes+'표 · 독립 근거 '+score.independentSources+'개'));
        }
      }
      if (item.volume) {
        row.append(node('p',item.volume.scope+' 기준 거래량 '+pct(item.volume.percent)+
          ' · 과거 같은 '+item.volume.slot+(money===won?' KST (':' ET (')+item.volume.samples+'일 중앙값)'));
      }
      if (item.route==='urgent') row.append(node('p',(item.trigger==='price'?'가격 급변':'뉴스 발표 '+dateLabel(item.newsAt))+' / 마지막 시세 '+dateLabel(item.quoteAt)));
      if (item.sources?.length || item.arguments?.length) {
        const details=node('details','','row-evidence');
        details.open=expanded.has(item.symbol);
        details.ontoggle=()=>details.open?expanded.add(item.symbol):expanded.delete(item.symbol);
        details.append(node('summary','뉴스 출처와 토론 근거'));
        for (const entry of item.sources || []) {
          const r=node('p','');
          const url=sourceUrl(entry.url);
          const link=node(url?'a':'span',entry.source || '기사 출처');
          if(url){link.href=url;link.target='_blank';link.rel='noopener noreferrer';}
          r.append(link,document.createTextNode(' · '+dateLabel(entry.at)));
          details.append(r);
        }
        for (const argument of item.arguments || []) details.append(node('p',argument.role+' · '+argument.note));
        row.append(details);
      }
      allocations.append(row);
    }
  } else {
    allocations.append(node('p','아직 게시된 분류가 없습니다.','portfolio-empty'));
  }
  const list=get('news-posts');
  list.replaceChildren();
  const news=post?.news?.filter(item=>Date.parse(item.at)<=Date.now() && Date.now()-Date.parse(item.at)<=86400000) || [];
  for (const item of news) {
    const row=node('div','','portfolio-row');
    row.append(node('strong',item.symbols.join(' · ') || '시장 뉴스'),node('span',(item.source || '기사 출처')+' · '+dateLabel(item.at)));
    if (item.summary) row.append(node('p',item.summary));
    const url=sourceUrl(item.url);
    if (url) {
      const link=node('a','기사 원문');
      link.href=url; link.target='_blank'; link.rel='noopener noreferrer';
      row.append(link);
    }
    list.append(row);
  }
  if (!news.length) list.append(node('p','게시된 최신 뉴스가 없습니다.','portfolio-empty'));
  const holdings=get('holdings');
  holdings.replaceChildren();
  if (account) holdings.append(node('p',(state.comparison?'AI 비교 장부 · ':'')+'가상 현금 '+money.format(account.cash),'portfolio-meta'));
  const positions=Object.entries(account?.positions || {}).filter(([,position])=>position.units>0);
  for (const [symbol,position] of positions) {
    const value=position.units*position.mark;
    const row=node('div','','portfolio-row');
    row.append(node('strong',symbol),node('span',money.format(value)+' · '+display(100*value/account.equity,1)+'%'),
      node('p','평가 기준 '+(position.at ? dateLabel(position.at) : '확인 중')));
    holdings.append(row);
  }
  if (!account && post?.routing?.some(row=>row.currentBps>0)) {
    holdings.append(node('p','불러온 점검의 현재 비중','portfolio-meta'));
    for (const row of post.routing.filter(row=>row.currentBps>0)) {
      const holding=node('div','','portfolio-row');
      holding.append(node('strong',row.name || row.symbol),node('span',weight(row.currentBps)));
      holdings.append(holding);
    }
  } else if (!positions.length) {
    const known=account || post?.routing?.every(row=>Number.isInteger(row.currentBps));
    holdings.append(node('p',known?'모의 보유 종목이 없습니다.':'현재 보유 자료가 없습니다.','portfolio-empty'));
  }
  const fills=get('fills');
  fills.replaceChildren();
  if (account?.fills?.length && state.comparison) fills.append(node('p','AI 비교 장부 · 공통 봉 시가 체결','portfolio-meta'));
  for (const item of (account?.fills || []).slice(-8).reverse()) {
    const row=node('div','','portfolio-row');
    row.append(node('strong',item.symbol+' · '+(item.side==='buy'?'매수':'매도')),
      node('span',dateLabel(item.at)),node('p',display(item.units,money===won?0:4)+(money===won?'주 · 수수료·세금 ':'주 · 수수료 ')+money.format(item.fee)));
    fills.append(row);
  }
  if (!account?.fills?.length) fills.append(node('p','아직 모의 체결이 없습니다.','portfolio-empty'));
}
function draw(){
  const w=canvas.clientWidth,h=canvas.clientHeight,dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.scale(dpr,dpr);
  const tooltip=get('tooltip');tooltip.hidden=true;
  ctx.font='11px IBM Plex Mono,monospace';
  if(!chartData.length){
    ctx.fillStyle='#a7ad9d';ctx.textAlign='center';ctx.fillText('기록이 쌓이면 자산 추이가 표시됩니다.',w/2,h/2);return;
  }
  const right=w-(money===won?102:67),bottom=h-25,top=16;
  const values=chartData.map(point=>point.value);
  const min=Math.min(...values),max=Math.max(...values);
  const pad=Math.max((max-min)*.18,10), lo=min-pad, span=max-min+2*pad;
  const timestamps=chartData.map(point=>Date.parse(point.t));
  const start=timestamps[0], duration=Math.max(1,timestamps.at(-1)-start);
  const x=i=>chartData.length===1 ? right/2 : (timestamps[i]-start)/duration*right;
  const y=value=>bottom-(value-lo)/span*(bottom-top);
  for(let i=0;i<5;i++){
    const value=lo+span*i/4,py=y(value);
    ctx.strokeStyle='#3a4034';ctx.beginPath();ctx.moveTo(0,py);ctx.lineTo(right,py);ctx.stroke();
    ctx.fillStyle='#a7ad9d';ctx.fillText(money.format(Math.round(value)).split('.')[0],right+7,py+4);
  }
  const trace = ()=>{
    ctx.beginPath();
    chartData.forEach((point,i)=>i===0?ctx.moveTo(x(i),y(point.value)):ctx.lineTo(x(i),y(point.value)));
  };
  trace();
  ctx.lineTo(x(values.length-1),bottom);ctx.lineTo(x(0),bottom);ctx.closePath();
  ctx.fillStyle='#293a22';ctx.fill();
  trace();ctx.strokeStyle='#ceff82';ctx.lineWidth=2;ctx.stroke();
  const last=values.length-1;
  ctx.beginPath();ctx.arc(x(last),y(values[last]),4,0,Math.PI*2);ctx.fillStyle='#ceff82';ctx.fill();
  for(const i of new Set([0,Math.floor(last/2),last])){
    ctx.fillStyle='#a7ad9d';ctx.fillText(shortDate.format(new Date(chartData[i].t)),Math.max(0,Math.min(x(i)-12,right-32)),h-7);
  }
  const point=chartData[active];
  if(point){
    const position=x(active);
    ctx.strokeStyle='#a7ad9d';ctx.setLineDash([4,5]);ctx.beginPath();ctx.moveTo(position,top);ctx.lineTo(position,bottom);ctx.stroke();ctx.setLineDash([]);
    tooltip.textContent=shortDate.format(new Date(point.t))+' · '+money.format(point.value);
    tooltip.hidden=false;tooltip.style.left=Math.max(0,Math.min(position+9,w-tooltip.offsetWidth))+'px';
  }
}
canvas.addEventListener('pointermove',event=>{
  const right=canvas.clientWidth-(money===won?102:67);
  if(!chartData.length || event.offsetX>right){active=-1;draw();return;}
  const first=Date.parse(chartData[0].t),last=Date.parse(chartData.at(-1).t);
  const target=first+(last-first)*event.offsetX/right;
  active=chartData.reduce((nearest,point,i)=>Math.abs(Date.parse(point.t)-target)<Math.abs(Date.parse(chartData[nearest].t)-target)?i:nearest,0);
  draw();
});
canvas.addEventListener('pointerleave',()=>{active=-1;draw()});
new ResizeObserver(draw).observe(canvas);
for(const button of document.querySelectorAll('[data-range]'))button.onclick=()=>{
  range=Number(button.dataset.range);for(const sibling of document.querySelectorAll('[data-range]'))sibling.setAttribute('aria-pressed',String(sibling===button));active=-1;render();
};
const clock=()=>{get('clock').textContent=format(new Date(),'Asia/Seoul')};clock();setInterval(clock,1000);
async function refresh(){
  try {
    const response=await fetch('/api/status',{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if (!response.ok) throw Error();
    const data=await response.json();
    if (!['setup','live','offline'].includes(data?.mode)) throw Error();
    server=data;
  } catch { server={...server,mode:'offline'}; }
  if (!imported) render();
}
const importKey='market-desk.desktop.v1';
const logKey='market-desk.desktop.debates.v1';
let desktopHistory=[];
function feedback(message) {
  const element=get('import-feedback');
  element.textContent=message;
  element.hidden=!message;
}
try {
  desktopHistory=JSON.parse(localStorage.getItem(logKey)||'[]') || [];
  desktopHistory=Array.isArray(desktopHistory)?desktopHistory.filter(entry=>entry && typeof entry.at==='string' &&
    Number.isFinite(Date.parse(entry.at)) && Number.isInteger(entry.debate) && Number.isInteger(entry.urgent)):[];
  const saved=localStorage.getItem(importKey);
  if(saved) imported=desktopState(JSON.parse(saved));
} catch { /* The dashboard can still load its server view. */ }
get('desktop-file').addEventListener('change',async event=>{
  const file=event.target.files[0];
  if(!file) return;
  try {
    if(file.size>4*1024*1024) throw Error('4MB 이하의 결과 파일을 선택하세요.');
    const content=await file.text();
    imported=desktopState(JSON.parse(content));
    const {publication}=imported.snapshot;
    if (!imported.observationOnly && imported.check.state==='complete') {
      const changed=publication.routing.filter(row=>row.verdict);
      const first=changed[0];
      const change=first?{at:publication.at,symbol:first.symbol,currentBps:first.currentBps,
        targetBps:first.targetBps,note:first.verdict.note,count:changed.length}:imported.snapshot.lastChange;
      const entry={at:publication.at,market:imported.market,kind:'decision',change,
        debate:publication.routing.filter(row=>row.route==='debate').length,
        urgent:publication.routing.filter(row=>row.route==='urgent' && !row.waiting).length};
      desktopHistory=desktopHistory.filter(prior=>prior.at!==entry.at || (prior.market||'US')!==entry.market)
        .concat(entry).sort((a,b)=>a.at.localeCompare(b.at)).slice(-20);
    }
    try{localStorage.setItem(importKey,content);localStorage.setItem(logKey,JSON.stringify(desktopHistory));feedback('이 브라우저에 Claude 결과를 불러왔습니다.');}
    catch{feedback('Claude 결과를 불러왔습니다. 브라우저 저장 공간 부족으로 새로고침하면 사라질 수 있습니다.');}
    render();
  } catch(error){feedback('결과를 불러오지 못했습니다. '+error.message);}
  event.target.value='';
});
get('desktop-clear').onclick=()=>{
  imported=null;
  try{localStorage.removeItem(importKey);}catch{}
  feedback('');
  render();
};
render();refresh();setInterval(refresh,60000);
