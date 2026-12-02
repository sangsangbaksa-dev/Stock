import {teams} from './teams.js';
import {updateFlow} from './flow.js';
const get=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const result=document.createElement(tag);result.textContent=text;if(cls)result.className=cls;return result};
const display=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
const pct=n=>(n>=0?'+':'')+display(n)+'%';
const format=(date,zone,full=false)=>new Intl.DateTimeFormat('ko',{timeZone:zone,hour:'2-digit',minute:'2-digit',...(full?{month:'numeric',day:'numeric'}:{second:'2-digit'}),hourCycle:'h23'}).format(date);
const money = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const shortDate = new Intl.DateTimeFormat('ko-KR',{month:'numeric',day:'numeric',timeZone:'Asia/Seoul'});
const statusText={complete:'분석 완료',stale:'새 시세 대기',unchanged:'변경 없음',error:'시세 확인 오류'};
let state={mode:'loading'}, range=30, active=-1, chartData=[];
const canvas=get('chart'), ctx=canvas.getContext('2d');
function render() {
  const stored = state.snapshot;
  const current = Array.isArray(stored?.publication?.routing);
  const snapshot = current ? stored : null;
  const account=stored?.performance;
  const mode=get('mode');mode.dataset.mode=state.mode;
  mode.textContent=({setup:'연결 필요',live:'모의 운용',offline:'연결 오류',loading:'연결 확인'})[state.mode];
  get('heartbeat').textContent=state.check ? format(new Date(state.check.checkedAt),'Asia/Seoul',true)+' · '+(statusText[state.check.state] || '확인') : state.mode==='setup'?'분석 시작 전':'확인 기록 대기';
  const history = account?.history || [];
  const latest = history.at(-1);
  const cutoff = range && latest ? Date.parse(latest.t)-(range-1)*86400000 : 0;
  chartData = history.filter(point=>Date.parse(point.t)>=cutoff);
  const hasEquity = Number.isFinite(account?.equity);
  const pnl = hasEquity ? account.equity-10000 : 0;
  get('equity').textContent=hasEquity?money.format(account.equity):'—';
  get('pnl').textContent=hasEquity?(pnl>0?'+':'')+money.format(pnl):'—';
  get('return').textContent=hasEquity?pct(pnl/100):'—';
  get('drawdown').textContent=hasEquity?display(account.drawdown*100)+'%':'—';
  for (const id of ['pnl','return']) get(id).className=hasEquity?(pnl>=0?'up':'down'):'';
  get('source').textContent=latest?'모의 운용 기록 · '+shortDate.format(new Date(latest.t)):'모의 운용 기록 대기';
  get('decision').textContent=snapshot?.scans?.some(report=>report.id==='quality') && snapshot.decision==='watch'?'모의 거래안 확정':snapshot?.scans?.some(report=>report.id==='quality') && snapshot.decision==='hold'?'보류':'판정 대기';
  get('budget').textContent=state.mode==='live'?'$'+display(state.reservedUsd)+' / $'+display(state.capUsd):'—';
  get('budget-meter').value=state.capUsd?state.reservedUsd/state.capUsd*100:0;
  const groups=get('groups');
  const opened=[...groups.querySelectorAll('details')].map(detail=>detail.open);
  groups.replaceChildren();
  let detailIndex=0;
  for(const team of teams){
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
  renderPortfolio(snapshot?.publication, account);
  updateFlow(state.mode, snapshot);
  draw();
}
function renderPortfolio(post,account){
  const dateLabel = t => format(new Date(t),'Asia/Seoul',true);
  get('publication-time').textContent=post ? dateLabel(post.at)+' · KST' : '게시 대기';
  const allocations=get('allocations');
  allocations.replaceChildren();
  if (post?.routing) {
    const count = route=>post.routing.filter(item=>item.route===route).length;
    allocations.append(node('p',`관찰 10종목 · 토론 ${count('debate')}/5 · 긴급 직행 ${count('urgent')}`,'portfolio-meta'));
    const routeLabel = {debate:'일반 토론',urgent:'긴급 직행',skip:'토론 생략'};
    const actionLabel = {buy:'모의 매수',sell:'모의 매도',hold:'유지'};
    for (const item of post.routing) {
      const row=node('div','','portfolio-row');
      const verdict = item.verdict;
      row.append(node('strong',item.symbol),node('span',routeLabel[item.route]+' · '+(actionLabel[verdict?.action] || '유지')));
      if (item.trigger) row.append(node('p','직행 근거 · '+item.trigger));
      row.append(node('p',verdict && verdict.action!=='hold'
        ? '목표 '+display(verdict.bps/100,1)+'% · '+verdict.note : verdict?.note || item.note));
      allocations.append(row);
    }
  } else {
    allocations.append(node('p','아직 게시된 분류가 없습니다.','portfolio-empty'));
  }
  const list=get('news-posts');
  list.replaceChildren();
  const news=post?.news?.filter(item=>Date.now()-Date.parse(item.at)<=86400000) || [];
  for (const item of news) {
    const row=node('div','','portfolio-row');
    row.append(node('strong',item.symbols.join(' · ') || '시장 뉴스'),node('span',item.source+' · '+dateLabel(item.at)),node('p',item.summary));
    list.append(row);
  }
  if (!news.length) list.append(node('p','게시된 최신 뉴스가 없습니다.','portfolio-empty'));
  const holdings=get('holdings');
  holdings.replaceChildren();
  if (account) holdings.append(node('p','가상 현금 '+money.format(account.cash),'portfolio-meta'));
  const positions=Object.entries(account?.positions || {});
  for (const [symbol,position] of positions) {
    const value=position.units*position.mark;
    const row=node('div','','portfolio-row');
    row.append(node('strong',symbol),node('span',money.format(value)+' · '+display(100*value/account.equity,1)+'%'),
      node('p','평가 기준 '+(position.at ? dateLabel(position.at)+' KST' : '확인 중')));
    holdings.append(row);
  }
  if (!positions.length) holdings.append(node('p','모의 보유 종목이 없습니다.','portfolio-empty'));
  const fills=get('fills');
  fills.replaceChildren();
  for (const item of (account?.fills || []).slice(-8).reverse()) {
    const row=node('div','','portfolio-row');
    row.append(node('strong',item.symbol+' · '+(item.side==='buy'?'매수':'매도')),
      node('span',dateLabel(item.at)+' · KST'),node('p',display(item.units,4)+'주 · 수수료 '+money.format(item.fee)));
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
  const right=w-67,bottom=h-25,top=16;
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
  const right=canvas.clientWidth-67;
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
  try{const response=await fetch('/api/status',{cache:'no-store'});state=await response.json();}
  catch{state={mode:'offline'};}
  render();
}
refresh();setInterval(refresh,60000);
