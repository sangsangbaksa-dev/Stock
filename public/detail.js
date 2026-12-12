// 상세항목: 종목별 가격 그래프·평단·체결, 계좌 비용 내역, 손익 맞춰 보기, 전체 체결 기록.
import {krxPaperFillPriceBasis} from './krx-paper-execution.js';
import {kst,pct,plain,signedWon,tone,won} from './site-data.js';
import {chartColors,mountLineChart} from './site-chart.js';
import {forecastBand} from './site-forecast.js';
import {el,startShell} from './site-shell.js';
import {KRX_PAPER_LIMITS} from './site-risk.js';

const reasonLabel={initial:'초기 배분',decision:'AI 판단'};
const sideLabel={buy:'매수',sell:'매도'};

export function pickSymbol(view,requested){
  const all=[...view.holdings,...view.closed];
  return all.find(h=>h.symbol===requested)||all[0]||null;
}

export function startDetail(doc=document,win=window){
  const $=id=>doc.getElementById(id);
  const chart=mountLineChart($('d-chart'),{tooltip:$('d-tip'),format:v=>plain(v),label:t=>kst(t)+' KST'});
  let view=null;
  const requested=()=>new URL(win.location.href).searchParams.get('code');
  function choose(symbol,push){
    const url=new URL(win.location.href);url.searchParams.set('code',symbol);
    if(push)win.history.pushState(null,'',url);
    draw();
  }
  win.addEventListener('popstate',()=>draw());

  function draw(){
    if(!view)return;
    const h=pickSymbol(view,requested());
    const picks=$('d-picks');picks.replaceChildren();
    for(const item of [...view.holdings,...view.closed]){
      const b=el('a','d-pick');b.href='?code='+encodeURIComponent(item.symbol);
      if(item===h)b.setAttribute('aria-current','true');
      const sub=Object.hasOwn(item,'units')?pct(item.unrealizedPct):'정리 완료';
      const t=el('em',null,sub);t.dataset.tone=Object.hasOwn(item,'units')?tone(item.unrealized):'flat';
      b.append(el('b',null,item.name),t);
      b.addEventListener('click',e=>{e.preventDefault();choose(item.symbol,true);});
      picks.append(b);
    }
    if(!h){$('d-name').textContent='보유 종목이 없어요';$('d-code').textContent='—';chart.set({series:[]});$('d-stats').replaceChildren();$('d-fills').replaceChildren();}
    else drawHolding(h);
    drawAccount();
  }

  function drawHolding(h){
    const open=Object.hasOwn(h,'units');
    doc.title=h.name+' · 상세항목 · Market Desk';
    $('d-name').textContent=h.name;
    $('d-code').textContent=h.symbol+(h.sector?' · '+h.sector:'')+(open?'':' · 정리 완료');
    const last=h.series.at(-1)?.v??h.mark, first=h.series[0]?.v;
    $('d-mark').textContent=won(open?h.mark:last);
    const change=Number.isFinite(first)&&Number.isFinite(last)?last/first-1:null;
    const c=$('d-change');c.textContent='기간 '+pct(change);c.dataset.tone=tone(change);
    const markers=h.fills.map(f=>{const t=new Date(Date.parse(f.at)+30*60*1000).toISOString();return {t,v:f.referencePrice??f.price,side:f.side};});
    // 다음 정규장 한 번(30분봉 13개) 예측 범위. 중앙선은 '변화 없음'.
    const fc=open?forecastBand(h.series,{horizon:13}):null;
    chart.set({series:[{name:'종가',points:h.series,color:chartColors.INK,width:1.5,fill:'rgba(22,22,22,.06)'},
      ...(fc?[{name:'예측 중앙(변화 없음)',points:fc.center,color:chartColors.MUTE,width:1,dash:[3,3]}]:[])],
      band:fc?{points:fc.band,name:'예측 80%',color:'rgba(228,87,42,.13)'}:null,
      ref:open&&Number.isFinite(h.avgCost)?{v:h.avgCost,label:'평단 '+plain(h.avgCost)}:null,markers,
      empty:'이 파일에는 이 종목의 시세 흐름이 없어요'});
    const stats=$('d-stats');stats.replaceChildren();
    const row=(k,v,t)=>{const d=el('div');const dd=el('dd',null,v);if(t)dd.dataset.tone=t;d.append(el('dt',null,k),dd);stats.append(d);};
    if(open){
      row('보유 수량',plain(h.units)+'주');row('평단 · 비용 포함',won(h.avgCost));row('평가액',won(h.value));
      const over=h.weight!==null&&h.weight>KRX_PAPER_LIMITS.maxSymbolWeight+1e-9;
      row('계좌 비중 · 한도 '+KRX_PAPER_LIMITS.maxSymbolWeight*100+'%',h.weight===null?'—':plain(h.weight*100,1)+'%'+(over?' 한도 밖':''),over?'up':undefined);
      row('평가손익',signedWon(h.unrealized)+' ('+pct(h.unrealizedPct)+')',tone(h.unrealized));
    }
    row('실현손익',signedWon(h.realized),tone(h.realized));
    row('이 종목 비용',won(h.fee+h.tax+h.slippage));
    // 손익 기여: 이 종목 평가·실현 손익을 원금으로 나눈 값. 비용은 평단·실현에 이미 들어 있다.
    const pl=(open&&Number.isFinite(h.unrealized)?h.unrealized:0)+(h.realized||0);
    row('계좌 수익 기여',view.capital>0?pct(pl/view.capital):'—',tone(pl));
    const peak=h.series.length?Math.max(...h.series.map(p=>p.v)):null;
    const fromPeak=peak&&Number.isFinite(last)?last/peak-1:null;
    row('기간 고점 대비',fromPeak===null?'—':pct(fromPeak),fromPeak<0?'down':undefined);
    row('마지막 평가',open&&h.markAt?kst(h.markAt)+' KST':'—');
    const end=fc?.band.at(-1);
    row('다음 장 예측 범위 80%',end?plain(end.lo)+' ~ '+plain(end.hi)+' ('+pct(end.lo/last-1)+' ~ '+pct(end.hi/last-1)+')':'—');
    const body=$('d-fills');body.replaceChildren();
    for(const f of [...h.fills].reverse()){
      const tr=el('tr');const side=el('td',null,sideLabel[f.side]||f.side);side.dataset.tone=f.side==='buy'?'up':'down';
      tr.append(el('td',null,kst(f.at)),side,el('td',null,plain(f.units)+'주'),el('td',null,won(f.referencePrice)),el('td',null,won(f.price)),
        el('td',null,won(f.fee)),el('td',null,won(f.tax)),el('td',null,won(f.slippage)),el('td',null,reasonLabel[f.reason]||'—'));
      body.append(tr);
    }
    if(!h.fills.length){const tr=el('tr');const td=el('td','h-empty','체결 기록이 없어요.');td.colSpan=9;tr.append(td);body.append(tr);}
  }

  function drawAccount(){
    const costs=$('d-costs');costs.replaceChildren();
    const total=view.costs.total||0;
    for(const [k,label] of [['fee','수수료'],['tax','매도세'],['slippage','슬리피지']]){
      const d=el('div');const bar=el('span','h-bar');const i=el('i');i.style.width=(total?view.costs[k]/total*100:0)+'%';bar.append(i);
      d.append(el('dt',null,label),bar,el('dd',null,won(view.costs[k])));costs.append(d);
    }
    const sumRow=el('div','is-total');sumRow.append(el('dt',null,'합계'),el('span'),el('dd',null,won(total)));costs.append(sumRow);
    const pre=el('div','is-note');pre.append(el('dt',null,'비용 빼기 전 수익'),el('span'),el('dd',null,signedWon(view.preCostPnl)));costs.append(pre);
    const recon=$('d-recon');recon.replaceChildren();
    const line=(label,v,cls)=>{const li=el('li',cls);const b=el('b',null,signedWon(v));b.dataset.tone=tone(v);li.append(el('span',null,label),b);recon.append(li);};
    for(const h of view.holdings)line(h.name+' 평가',h.unrealized);
    const realizedAll=view.realized;
    if(Math.round(realizedAll)!==0)line('매도로 확정된 손익',realizedAll);
    line('총 환산 수익',view.pnl,'is-total');
    const all=$('d-all');all.replaceChildren();
    $('d-all-count').textContent=String(view.fills.length);
    const names=new Map([...view.holdings,...view.closed].map(h=>[h.symbol,h.name]));
    for(const f of [...view.fills].reverse()){
      const tr=el('tr');const side=el('td',null,sideLabel[f.side]||f.side);side.dataset.tone=f.side==='buy'?'up':'down';
      tr.append(el('td',null,kst(f.at)),el('td',null,(names.get(f.symbol)||f.symbol)),side,el('td',null,plain(f.units)+'주'),el('td',null,won(f.price)),
        el('td',null,won(f.gross)),el('td',null,won((f.fee||0)+(f.tax||0)+(f.slippage||0))),el('td',null,reasonLabel[f.reason]||'—'));
      all.append(tr);
    }
    if(!view.fills.length){const tr=el('tr');const td=el('td','h-empty','체결 기록이 없어요.');td.colSpan=8;tr.append(td);all.append(tr);}
  }

  $('d-export').addEventListener('click',()=>{
    if(!view)return;
    const blob=new Blob([JSON.stringify({market:'KRX',demo:view.demo,fillPriceBasis:krxPaperFillPriceBasis,fills:view.fills},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=doc.createElement('a');a.href=url;a.download='market-desk-paper-fills.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  startShell(doc,win,next=>{view=next;draw();});
}

if(typeof document!=='undefined'&&typeof window!=='undefined'&&document.getElementById('d-chart'))startDetail(document,window);
