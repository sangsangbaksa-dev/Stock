import {krxCaps} from './krx-headroom.js';
import {cleanIndustryLabel,groupKrxSectors} from './krx-industry.js';
import {missingCompletedKrxClose,isKrxValuationMark} from './krx-sessions.js';
import {circuitAt} from './krx-circuit.js';
import {ratioCompare,riskPct} from './krx-risk-ratio.js';

// 투자 기록 맨 위 '포트폴리오 X-ray'.
// X에서 많이 돌던 "Claude로 계좌 X-ray" 프롬프트(보유별 손익, 집중 위험 신호등, 오늘 할 일 카드)를
// 이 데스크의 모의 장부에 맞게 다시 짰다. 입력은 이미 화면에 있는 모의 계좌(평가액·현금·보유·체결)뿐이다.
// 화면용 집계라 비중 변경이나 주문을 만들지 않는다. 비중 판단은 kr:validate가 맡는다.

const finite=Number.isFinite;
const positive=n=>finite(n)&&n>0;

// 평균 단가법. 매수 단가에는 슬리피지가 이미 들어가 있으니 수수료만 더한다.
// 매도는 그 평균 단가로 원가를 빼고, 수수료·매도세를 뺀 실현 손익을 남긴다.
function ledger(fills) {
  const books=new Map();
  const totals={fee:0,tax:0,slippage:0,gross:0,buys:0,sells:0};
  let skipped=0;
  const sorted=[...fills].filter(Boolean).sort((a,b)=>(Date.parse(a.at)||0)-(Date.parse(b.at)||0));
  for (const fill of sorted) {
    const units=fill.units, price=fill.price;
    if (typeof fill.symbol!=='string'||!positive(units)||!positive(price)||!['buy','sell'].includes(fill.side)) {skipped++;continue;}
    const gross=positive(fill.gross)?fill.gross:units*price;
    const fee=finite(fill.fee)?fill.fee:0, tax=finite(fill.tax)?fill.tax:0, slip=finite(fill.slippage)?fill.slippage:0;
    totals.fee+=fee; totals.tax+=tax; totals.slippage+=slip;
    // 초기 배분은 회전율에서 뺀다. 회전율은 판단으로 사고판 거래대금만 센다.
    if (fill.reason!=='initial') totals.gross+=gross;
    if (!books.has(fill.symbol)) books.set(fill.symbol,{units:0,basis:0,realized:0,cost:0,trades:0});
    const book=books.get(fill.symbol);
    book.cost+=fee+tax+slip; book.trades++;
    if (fill.side==='buy') {
      totals.buys++;
      book.units+=units; book.basis+=gross+fee;
    } else {
      totals.sells++;
      const sold=Math.min(units,book.units);
      const avg=book.units>0?book.basis/book.units:0;
      book.realized+=gross-fee-tax-avg*sold;
      book.basis-=avg*sold; book.units-=sold;
      if (book.units<=1e-9) {book.units=0;book.basis=0;}
    }
  }
  return {books,totals,skipped};
}

function flag(key,label,status,detail) {return {key,label,status,detail};}

function bandStatus(value,equity,cap) {
  if (ratioCompare(value,equity,cap)>0) return 'over';
  if (ratioCompare(value,equity,cap-krxCaps.nearBps)>=0) return 'near';
  return 'ok';
}


export function portfolioXray(account,{capital=null,now=Date.now(),staleMs=null,circuit=null,routing=null,calendar}={}) {
  if (!account||typeof account!=='object'||account.valuationCurrent===false) return null;
  const equity=account.equity, cash=account.cash;
  if (!positive(equity)||!finite(cash)) return null;
  const fills=Array.isArray(account.fills)?account.fills:[];
  const {books,totals,skipped}=ledger(fills);
  const raw=account.positions&&typeof account.positions==='object'?Object.entries(account.positions):[];
  const positions=[];
  let unpriced=0, stale=0,unconfirmedMarkTime=0;
  for (const [symbol,position] of raw) {
    if (!position||!positive(position.units)) continue;
    const book=books.get(symbol);
    const value=positive(position.mark)?position.units*position.mark:null;
    if (value===null) unpriced++;
    const markAt=Date.parse(position.at);
    if(value!==null&&(!isKrxValuationMark(markAt,calendar)||markAt>now))unconfirmedMarkTime++;
    else if(value!==null&&(missingCompletedKrxClose(markAt,now,calendar)||positive(staleMs)&&now-markAt>staleMs))stale++;
    // 체결 기록과 보유 수량이 어긋나면 평균 단가를 믿을 수 없으니 손익을 비워 둔다.
    const matched=book&&Math.abs(book.units-position.units)<1e-6&&book.units>0;
    const avgCost=matched?book.basis/book.units:null;
    const unrealized=matched&&value!==null?value-book.basis:null;
    positions.push({
      symbol,units:position.units,mark:positive(position.mark)?position.mark:null,value,
      weightBps:value===null?null:Math.round(value/equity*10000),
      avgCost,unrealized,unrealizedPct:unrealized===null?null:unrealized/book.basis,
      realized:book?book.realized:0,costPaid:book?book.cost:0,trades:book?book.trades:0,
    });
  }
  // 이미 다 판 종목도 실현 손익과 비용은 남긴다.
  const closed=[...books].filter(([symbol,book])=>book.units===0&&!positions.some(p=>p.symbol===symbol))
    .map(([symbol,book])=>({symbol,realized:book.realized,costPaid:book.cost,trades:book.trades}));
  positions.sort((a,b)=>(b.value??-1)-(a.value??-1)||a.symbol.localeCompare(b.symbol));

  const costTotal=totals.fee+totals.tax+totals.slippage;
  const unrealizedSum=positions.reduce((s,p)=>s+(p.unrealized??0),0);
  const realizedSum=[...books.values()].reduce((s,b)=>s+b.realized,0);
  const pnl=positive(capital)?equity-capital:null;
  // 비용을 빼기 전 손익 = 지금 손익 + 이미 낸 비용. 비용이 그중 몇 %를 가져갔는지가 '비용 누수'다.
  const beforeCost=pnl===null?null:pnl+costTotal;
  const history=Array.isArray(account.history)?account.history.filter(p=>positive(p?.value)):[];
  const avgEquity=history.length?history.reduce((s,p)=>s+p.value,0)/history.length:equity;
  const cost={
    total:costTotal,fee:totals.fee,tax:totals.tax,slippage:totals.slippage,trades:totals.buys+totals.sells,
    turnover:avgEquity>0?totals.gross/avgEquity:null,
    ofCapitalBps:positive(capital)?costTotal/capital*10000:null,
    shareOfGrossPnl:beforeCost!==null&&beforeCost>0?costTotal/beforeCost:null,
    ateAllGains:beforeCost!==null&&beforeCost>0&&pnl<=0,
  };

  const cashBps=Math.round(cash/equity*10000);
  const priced=positions.filter(p=>p.weightBps!==null);
  const top=priced[0]??null;
  const flags=[];
  const measuredStock=top?bandStatus(top.value,equity,krxCaps.stockBps):null;
  const stockStatus=measuredStock==='over'?'over':unpriced?'unknown':measuredStock??(positions.length?'unknown':'ok');
  const cashStatus=ratioCompare(cash,equity,krxCaps.cashBps)<0?'over':ratioCompare(cash,equity,krxCaps.cashBps+krxCaps.nearBps)<0?'near':'ok';
  const stockText=top?riskPct(top.value,equity,krxCaps.stockBps,stockStatus,'max'):'';
  const cashText=riskPct(cash,equity,krxCaps.cashBps,cashStatus,'min');
  flags.push(top?flag('stock','단일 종목',stockStatus,`${top.symbol} ${stockText} · 한도 ${krxCaps.stockBps/100}%${unpriced?' · 다른 보유 시세 미확인':''}`):
    flag('stock','단일 종목',stockStatus,positions.length?'보유 시세 미확인':'보유 없음'));
  // Use actual mark-to-market holdings, not the requested allocation or
  // rounded display bps. A verified breach takes precedence over unknown names.
  const metadata=new Map();
  for(const row of Array.isArray(routing)?routing:[]){
    if(row&&typeof row.symbol==='string')metadata.set(row.symbol,metadata.has(row.symbol)?null:row);
  }
  const roster=[...metadata.values()].filter(Boolean),groups=groupKrxSectors(roster),
    groupBySymbol=new Map(roster.map((r,i)=>[r.symbol,groups[i]])),sectorTotals=new Map();
  let sectorUnknown=0;
  positions.forEach(p=>{
    const key=groupBySymbol.get(p.symbol),row=metadata.get(p.symbol);
    if(!key||!finite(p.value)||p.value===null){sectorUnknown++;return;}
    const name=cleanIndustryLabel(row.sector),g=sectorTotals.get(key)??{label:name||'업종 코드 '+row.sectorCode,value:0};
    if(name&&g.label.startsWith('업종 코드 '))g.label=name;
    if(!finite(g.value+p.value)){sectorUnknown++;return;}
    g.value+=p.value;sectorTotals.set(key,g);
  });
  const largestSector=[...sectorTotals.values()].sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label,'ko'))[0]??null;
  const measuredSector=largestSector?bandStatus(largestSector.value,equity,krxCaps.groupBps):null;
  const sectorStatus=measuredSector==='over'?'over':sectorUnknown?'unknown':measuredSector??(positions.length?'unknown':'ok');
  const sectorText=largestSector?riskPct(largestSector.value,equity,krxCaps.groupBps,sectorStatus,'max'):'';
  flags.push(flag('sector','업종 집중',sectorStatus,largestSector?
    `${largestSector.label} ${sectorText} · 한도 ${krxCaps.groupBps/100}%${sectorUnknown?' · '+sectorUnknown+'종목 업종 또는 시세 미확인':''}`:
    positions.length?'보유 종목 업종 또는 평가 시세 미확인':'보유 없음'));
  flags.push(flag('cash','현금 하한',cashStatus,`현금 ${cashText} · 하한 ${krxCaps.cashBps/100}%`));
  const count=positions.length;
  flags.push(flag('count','보유 종목 수',count>krxCaps.holdings?'over':count===krxCaps.holdings?'near':'ok',
    `${count}종목 · 상한 ${krxCaps.holdings}종목`));
  flags.push(flag('marks','평가 시세',unpriced?'over':unconfirmedMarkTime?'unknown':stale?'near':'ok',
    unpriced?`${unpriced}종목 시세 없음`:unconfirmedMarkTime?`${unconfirmedMarkTime}종목 평가 시각 미확인 또는 미래`:stale?`${stale}종목 최근 마감 평가 또는 시세 갱신 미확인`:'모든 보유 시세 확인'));
  circuit=circuitAt(circuit,now,calendar);
  const circuitStatus=circuit?.state==='halt'?'over':circuit?.state==='cooldown'?'near':circuit?.state==='normal'?'ok':'unknown';
  flags.push(flag('circuit','낙폭 차단기',circuitStatus,circuit?.headline||'거래일 평가 기록 부족'));
  flags.push(flag('cost','비용 누수',cost.ateAllGains?'over':cost.shareOfGrossPnl!==null&&cost.shareOfGrossPnl>=0.3?'near':'ok',
    cost.shareOfGrossPnl===null?(costTotal>0?`누적 비용 ${Math.round(costTotal).toLocaleString('ko-KR')}원`:'아직 낸 비용 없음'):
      `비용 전 이익의 ${(cost.shareOfGrossPnl*100).toFixed(0)}%를 비용이 가져감`));

  const actions=[];
  const losers=positions.filter(p=>p.unrealizedPct!==null&&p.unrealizedPct<=-0.08).sort((a,b)=>a.unrealizedPct-b.unrealizedPct);
  if (circuit?.state==='halt') actions.push({severity:'over',title:'신규 편입·확대는 쉬기',
    why:circuit.detail});
  else if (circuit?.state==='cooldown') actions.push({severity:'near',title:'확대는 다음 거래일 이후로',why:circuit.detail});
  else if (circuitStatus==='unknown') actions.push({severity:'near',title:'거래일 평가 기록 확인',why:circuit?.detail||'낙폭을 확인할 수 있는 평가 기록이 부족합니다.'});
  if(top&&['near','over'].includes(stockStatus))actions.push({severity:stockStatus,title:`${top.symbol} 비중 확인`,why:`한 종목이 ${stockText}예요. ${stockStatus==='over'?'30% 한도를 넘었습니다.':'30% 한도 근처라 더 늘릴 자리가 거의 없어요.'}`});
  if(largestSector&&['near','over'].includes(sectorStatus))actions.push({severity:sectorStatus,title:`${largestSector.label} 업종 비중 확인`,
    why:`같은 업종의 평가 비중이 ${sectorText}예요. ${sectorStatus==='over'?'30% 한도를 넘었습니다.':'30% 한도에 가까워요.'}${sectorUnknown?' 다른 보유 업종 또는 시세는 아직 확인하지 못했습니다.':''}`});
  if(sectorStatus==='unknown')actions.push({severity:'near',title:'보유 업종 분류 확인',why:'업종 또는 평가 시세가 빠져 집중 한도를 확인할 수 없습니다. 확인 전에는 모든 한도가 여유 있다고 볼 수 없어요.'});
  if(cashStatus!=='ok')actions.push({severity:cashStatus,title:'현금 여유 확인',why:`현금이 ${cashText}라 ${cashStatus==='over'?'20% 하한 아래입니다.':'20% 하한에 가까워요.'} 새 편입보다 기존 축소 검토가 먼저예요.`});
  for (const p of losers.slice(0,2)) actions.push({severity:p.unrealizedPct<=-0.15?'over':'near',
    title:`${p.symbol} 손실 −${(-p.unrealizedPct*100).toFixed(1)}%`,
    why:'평균 단가보다 많이 내려왔어요. 처음 편입 이유가 아직 유효한지, 무효 조건(invalidate)에 닿았는지 다시 보세요.'});
  if (cost.ateAllGains) actions.push({severity:'over',title:'거래를 줄이는 편이 낫습니다',
    why:'비용을 빼기 전엔 이익이었는데 비용 때문에 손익이 0 이하가 됐어요. 변경안 문턱을 높이는 게 수익에 직접 도움 돼요.'});
  else if (cost.shareOfGrossPnl!==null&&cost.shareOfGrossPnl>=0.3) actions.push({severity:'near',title:'회전율 점검',
    why:`비용이 비용 전 이익의 ${(cost.shareOfGrossPnl*100).toFixed(0)}%예요. 근거가 약한 변경은 유지로 두는 편이 남아요.`});
  if(unpriced||stale||unconfirmedMarkTime) actions.push({severity:unpriced?'over':'near',title:'시세부터 새로 받기',
    why:'오래되거나 빠진 시세, 확인할 수 없는 평가 시각이 있습니다. 새 점검 전에는 판단에 쓰지 마세요.'});
  if (!actions.length) actions.push({severity:'ok',title:'지금은 유지로 충분해요',
    why:'한도·낙폭·비용 모두 여유가 있어요. 새 근거가 없으면 거래하지 않는 것도 수익 관리예요.'});
  const rank={over:0,near:1,ok:2};
  actions.sort((a,b)=>rank[a.severity]-rank[b.severity]);

  return {
    equity,cash,cashBps,positions,closed,
    totals:{unrealized:unrealizedSum,realized:realizedSum,pnl},
    cost,flags,actions:actions.slice(0,5),skippedFills:skipped,
    worst:flags.some(f=>f.status==='over')?'over':flags.some(f=>f.status==='unknown')?'unknown':flags.some(f=>f.status==='near')?'near':'ok',
  };
}
