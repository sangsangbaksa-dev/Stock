import {portfolioXray} from './krx-xray.js';

// 투자 기록의 '포트폴리오 X-ray' 패널을 그린다. 계산은 krx-xray.js에 있다.
const get=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const minus=text=>String(text).replace(/-(?=\d)/g,'−');
const won=n=>(n<0?'−':n>0?'+':'')+Math.round(Math.abs(n)).toLocaleString('ko-KR')+'원';
const plain=n=>Math.round(n).toLocaleString('ko-KR')+'원';
const pct=(n,d=1)=>minus((n>0?'+':'')+(n*100).toFixed(d)+'%');
const statusWord={ok:'여유',near:'주의',over:'점검 필요',unknown:'확인 불가'};

export function renderXray(account,{capital=null,circuit=null,historical=false,names=null,now=Date.now(),routing=null,calendar}={}) {
  const panel=get('xray'), empty=get('xray-empty');
  if (!panel) return null;
  const view=portfolioXray(account,{capital,circuit,now,routing,calendar});
  panel.hidden=!view;
  if (empty) empty.hidden=!!view;
  if (!view) return null;

  const verdict=get('xray-verdict');
  const verdictLabel=view.worst==='over'?'점검 필요':view.worst==='unknown'?'미확인 항목 있음':view.worst==='near'?'주의 신호 있음':'이상 없음';
  verdict.textContent=historical?'이전 평가 기준 · '+verdictLabel:verdictLabel;
  verdict.dataset.tone=view.worst==='over'?'up':['near','unknown'].includes(view.worst)?'warn':'accent';

  const flags=get('xray-flags');
  flags.replaceChildren(...view.flags.map(f=>{
    const li=el('li',null,'xray-flag');
    li.dataset.state=f.status;
    li.append(el('span',null,'xray-lamp'),el('b',f.label),el('small',statusWord[f.status]),el('span',minus(f.detail),'xray-flag-detail'));
    return li;
  }));

  // 종목별 손익: 0을 가운데 두고 이익은 오른쪽 빨강, 손실은 왼쪽 파랑.
  const bars=get('xray-bars');
  const rows=view.positions.filter(p=>p.unrealized!==null);
  const max=Math.max(1,...rows.map(p=>Math.abs(p.unrealized)));
  bars.replaceChildren(...view.positions.map(p=>{
    const li=el('li',null,'xray-bar');
    const label=el('span',null,'xray-bar-name');
    const name=names?.get(p.symbol),share=p.weightBps===null?'평가 보류':(p.weightBps/100).toFixed(1)+'%';
    label.append(el('b',name||p.symbol),el('small',name?p.symbol+' · '+share:share));
    const track=el('span',null,'xray-track');
    if (p.unrealized!==null) {
      const fill=el('i');
      fill.dataset.side=p.unrealized>=0?'up':'down';
      fill.style.width=(Math.abs(p.unrealized)/max*50).toFixed(2)+'%';
      track.append(fill);
    }
    const value=el('span',p.unrealized===null?'단가 대조 불가':won(p.unrealized)+' · '+pct(p.unrealizedPct),'xray-bar-value');
    if (p.unrealized!==null) value.classList.add(p.unrealized>0?'up':p.unrealized<0?'down':'flat');
    li.append(label,track,value);
    li.title=p.avgCost===null?'체결 기록과 보유 수량이 맞지 않아 평균 단가를 계산하지 않았어요.':
      `평균 단가 ${plain(p.avgCost)} · 현재 ${plain(p.mark)} · 이 종목에 낸 비용 ${plain(p.costPaid)}`;
    return li;
  }));
  if (!view.positions.length) bars.append(el('li','모의 보유 종목이 없어요.','portfolio-empty'));
  const realized=get('xray-realized');
  const closedPnl=view.closed.reduce((s,c)=>s+c.realized,0);
  realized.textContent=`평가 손익 ${won(view.totals.unrealized)} · 실현 손익 ${won(view.totals.realized)}`+
    (view.closed.length?` (정리한 ${view.closed.length}종목 ${won(closedPnl)} 포함)`:'');

  const cost=get('xray-cost');
  const item=(k,v,cls)=>{const d=el('div',null,cls);d.append(el('dt',k),el('dd',v));return d};
  cost.replaceChildren(
    item('누적 거래비용',plain(view.cost.total),'xray-cost-key'),
    item('수수료 · 세금 · 슬리피지',`${plain(view.cost.fee)} · ${plain(view.cost.tax)} · ${plain(view.cost.slippage)}`),
    item('원금 대비',view.cost.ofCapitalBps===null?'원금 미입력':(view.cost.ofCapitalBps/100).toFixed(2)+'%'),
    item('판단 매매 회전율',view.cost.turnover===null?'—':(view.cost.turnover*100).toFixed(0)+'% · 체결 '+view.cost.trades+'건'),
    item('비용 전 이익 중 비용 몫',view.cost.ateAllGains?'이익 전부':view.cost.shareOfGrossPnl===null?'이익 구간 아님':(view.cost.shareOfGrossPnl*100).toFixed(0)+'%'),
  );

  const actions=get('xray-actions');
  actions.replaceChildren(...view.actions.map(a=>{
    const li=el('li',null,'xray-action');
    li.dataset.state=a.severity;
    li.append(el('b',minus(a.title)),el('p',minus(a.why)));
    return li;
  }));
  return view;
}
