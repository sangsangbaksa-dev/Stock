// Renders the tear sheet, overfitting gate and factor check produced by
// compareKrxResearch. DOM only, no network. Every number is local arithmetic
// on the research file; verdicts are filters, never return forecasts.
import {FACTORS} from './krx-factor-check.js';
import {QUANT_PERIODS} from './krx-quant-stats.js';

const NS='http://www.w3.org/2000/svg';
const labels={fixed:'첫 바스켓 보유',momentum:'모멘텀',matched:'편입 수 맞춘 모멘텀',filtered:'위험 필터 추가'};
const verdictText={survived:['탈락 조건 통과','accent'],rejected:['탈락','up'],insufficient:['판단 보류','']};
const factorVerdict={consistent:['탐색적 방향 일치','accent'],'not-confirmed':['방향 미확인',''],insufficient:['자료 부족','']};
const reasonText={'short-sample':'관측 40일 미만','missing-closes':'공통 종가 누락','unmeasured-check':'계산 불가 항목 있음','few-snapshots':'구간별 4회 미만','incomplete-frozen-cohort':'고정 종목군의 신호·수익 확인 누락으로 재현 판정 보류','constant-confirmation-ic':'확인 회차 순위 상관의 변동이 없어 유의성 계산 불가','incomplete-selection':'종목 선정 검증 미완료','execution-unverified':'기본·2배 비용 체결 또는 평가 미확인','no-observed-fills':'실제 모의 체결 없음','invalid-date-grid':'거래일 순서 또는 중복 확인 필요'};

function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function svg(tag,attrs){const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));return n;}
const minus=text=>/^-0(\.0+)?$/.test(text)?text.slice(1):text.replace('-','−');
const f=(x,d=2)=>typeof x==='number'&&Number.isFinite(x)?minus(x.toFixed(d)):'—';
const pct=(x,d=2)=>typeof x==='number'&&Number.isFinite(x)?minus((x*100).toFixed(d))+'%':'—';
const signedPct=(x,d=2)=>typeof x==='number'&&Number.isFinite(x)?(x>0?'+':'')+minus((x*100).toFixed(d))+'%':'—';
// 몇 달 치 수익률을 1년으로 늘리면 실제보다 커 보인다. 1년(252거래일)이 안 되면 연환산 수익률은 적지 않는다.
const fullYear=s=>s.observations>=QUANT_PERIODS;
export const annualized=(s,text)=>s.complete===false?'누락 · 보류':fullYear(s)?text:'1년 미만 · 보류';
const tone=x=>typeof x==='number'&&x!==0?(x>0?'ds-up':'ds-down'):'';
function chip(text,t){const c=el('span','ds-chip',text);if(t)c.dataset.tone=t;return c;}

function section(id,eyebrow,title,lead){
  const s=el('section','rq-section ds-card');s.setAttribute('aria-labelledby',id);
  s.append(el('p','ds-eyebrow',eyebrow));
  const h=el('h3',undefined,title);h.id=id;s.append(h);
  if(lead)s.append(el('p','rq-lead',lead));
  return s;
}

function renderGate(rows){
  const s=section('rq-gate-h','검사','과최적화 탈락 검사',
    '첫 바스켓 보유 대비 초과수익이 운이 아닌지 6가지 조건으로 걸러냅니다. 모두 통과해도 모의 관찰을 이어갈 후보일 뿐, 앞으로의 수익을 뜻하지 않습니다.');
  const grid=el('div','rq-gate');
  for(const row of rows){
    const card=el('article','rq-gate-card');
    const head=el('header');head.append(el('h4',undefined,labels[row.strategy]??row.strategy));
    const [text,t]=verdictText[row.verdict];head.append(chip(text,t));card.append(head);
    if(row.reasons.length)card.append(el('p','rq-note',row.reasons.map(r=>reasonText[r]??r).join(' · ')));
    const list=el('ul','rq-checks');
    for(const c of row.checks){
      const li=el('li');li.dataset.pass=c.pass===null?'na':String(c.pass);
      li.append(el('span','rq-mark',c.pass===null?'–':c.pass?'✓':'✕'),el('span','rq-check-label',c.label));
      let v='—';
      if(c.rule==='net-excess'||c.rule==='cost-stress')v=signedPct(c.value);
      else if(c.rule==='sign-flip'||c.rule==='fdr')v=c.value===null?'—':(c.rule==='fdr'?'q ':'p ')+f(c.value,3);
      else if(c.rule==='deflated-sharpe')v=pct(c.value,1);
      else if(c.rule==='walk-forward')v=row.walkForward?row.walkForward.positive+'/'+row.walkForward.windows:'—';
      li.append(el('span','rq-val ds-num',v));list.append(li);
    }
    card.append(list);
    if(row.deflated)card.append(el('p','rq-note','시도 '+row.deflated.trials+'개 기준, 운으로 나올 수 있는 최고 초과수익 연율 샤프 ≈ '+f(row.deflated.thresholdAnnual)));
    grid.append(card);
  }
  s.append(grid);
  s.append(el('p','rq-foot','블록 부호 순열검정: 5거래일 묶음의 초과수익 부호를 2,000번 무작위로 뒤집어 관측값 이상이 나오는 비율. DSR: Bailey·López de Prado의 시도 수 보정 샤프. 실험실 밖에서 더 많은 조건을 시험했다면 실제 시도 수는 더 크고 기준은 더 엄격해야 합니다.'));
  return s;
}

export const sheetRows=[
  ['비용 차감 누적 수익률',s=>signedPct(s.totalReturn),s=>s.totalReturn],
  ['연환산 수익률 (CAGR)',s=>annualized(s,signedPct(s.cagr)),s=>fullYear(s)?s.cagr:null],
  ['연환산 변동성',s=>pct(s.volatility)],
  ['샤프 (무위험 0%)',s=>f(s.sharpe)],
  ['소르티노',s=>f(s.sortino)],
  ['최대 낙폭',s=>pct(s.maxDrawdown)],
  ['최장 낙폭 기간',s=>s.longestDrawdownSessions==null?'—':s.longestDrawdownSessions+'거래일'],
  ['칼마',s=>annualized(s,f(s.calmar))],
  ['일간 VaR 95%',s=>pct(s.var95)],
  ['일간 CVaR 95%',s=>pct(s.cvar95)],
  ['상승일 비율',s=>pct(s.risingDayRate,1)],
  ['이익 합 ÷ 손실 합',s=>f(s.profitFactor)],
  ['왜도 / 초과첨도',s=>f(s.skew)+' / '+f(s.excessKurtosis)],
  ['첫 바스켓 대비 초과 누적',s=>signedPct(s.versus?.excessTotal),s=>s.versus?.excessTotal],
  ['베타',s=>f(s.versus?.beta)],
  ['연환산 알파',s=>annualized(s,signedPct(s.versus?.alphaAnnual)),s=>fullYear(s)?s.versus?.alphaAnnual:null],
  ['정보비율',s=>f(s.versus?.informationRatio)],
  ['상승 / 하락 포착률',s=>s.versus?f(s.versus.upCapture)+' / '+f(s.versus.downCapture):'—'],
  ['일간 수익 관측 / 계산 불가',s=>s.observations+' / '+(s.unavailableReturns??'—')],
  ['평가 누락일 / 누락 구간',s=>(s.missingMarks??'—')+' / '+s.gaps],
];
function renderSheet(sheets,cost){
  const days=sheets['fixed-'+cost]?.observations??0;
  const s=section('rq-sheet-h'+cost,'지표','성과 지표 '+(cost===1?'· 기본 비용':'· 비용 2배'),
    '평가 '+days+'거래일의 비용 차감 가격 수익률입니다(배당 제외). 종가가 빠진 날은 0%로 채우지 않습니다. 누락 구간을 이어 붙인 누적 수익·낙폭은 표시하지 않으며, 일간 통계는 확인된 연속 일간 수익만 사용합니다. 상승일 비율의 분모에는 수익률 0%인 날도 포함합니다.'+
    (days<QUANT_PERIODS?' 1년이 안 되는 기록이라 연환산 수익률은 적지 않고, 샤프·변동성도 표본이 짧아 크게 흔들릴 수 있습니다.':' 과거 기록이며 앞으로의 수익을 뜻하지 않습니다.'));
  const wrap=el('div','rq-table');wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','성과 지표 표');
  const table=el('table');const tr=el('tr');tr.append(el('th',undefined,'지표'));
  const keys=Object.keys(labels).map(k=>k+'-'+cost);
  for(const k of keys){const th=el('th',undefined,labels[k.split('-')[0]]);th.scope='col';tr.append(th);}
  const thead=el('thead');thead.append(tr);table.append(thead);
  const body=el('tbody');
  for(const [name,fmt,raw] of sheetRows){
    const row=el('tr');const th=el('th',undefined,name);th.scope='row';row.append(th);
    for(const k of keys){
      const sheet=sheets[k];
      const td=el('td','ds-num',!sheet||sheet.insufficient?'—':fmt(sheet));
      if(raw&&sheet&&!sheet.insufficient){const t=tone(raw(sheet));if(t)td.classList.add(t);}
      row.append(td);
    }
    body.append(row);
  }
  table.append(body);wrap.append(table);s.append(wrap);
  return s;
}

// Diverging cell fill: red (up) for positive IC, blue (down) for negative, gray midpoint.
function icFill(ic){
  if(typeof ic!=='number')return 'rq-ic-na';
  const step=Math.min(4,Math.round(Math.abs(ic)/0.15));
  return step===0?'rq-ic-0':(ic>0?'rq-ic-p':'rq-ic-n')+step;
}
function quantileBars(means){
  const w=260,h=120,pad=18,valid=means.filter(x=>typeof x==='number');
  const box=svg('svg',{viewBox:`0 0 ${w} ${h}`,class:'rq-qbars',role:'img','aria-label':'동일 회차 기준 분위별 평균 수익률'});
  if(!valid.length)return box;
  const max=Math.max(1e-9,...valid.map(Math.abs)),mid=h/2,bw=(w-pad*2)/means.length;
  box.append(svg('line',{x1:pad,x2:w-pad,y1:mid,y2:mid,class:'rq-axis'}));
  means.forEach((m,i)=>{
    if(typeof m!=='number')return;
    const len=Math.abs(m)/max*(mid-14),x=pad+i*bw+4;
    const r=svg('rect',{x,y:m>=0?mid-len:mid,width:bw-8,height:Math.max(1,len),rx:3,class:m>=0?'rq-bar-up':'rq-bar-down'});
    const t=svg('title',{});t.textContent=`Q${i+1}: ${signedPct(m)}`;r.append(t);box.append(r);
    const label=svg('text',{x:x+(bw-8)/2,y:h-2,class:'rq-qlabel','text-anchor':'middle'});label.textContent='Q'+(i+1);box.append(label);
  });
  return box;
}
const formatCoverage=({observed,expected})=>expected?observed+' / '+expected+'건':'—';
function renderFactors(fc){
  const s=section('rq-factor-h','신호','팩터 검증 (Alphalens 방식)',
    '신호일 종가로 매긴 점수 순위와 다음 거래일 시가부터의 1·5·20거래일 수익률 순위가 얼마나 맞는지(순위 IC) 봅니다. 탐색과 확인이 같은 가격을 보지 않도록 경계의 겹친 기간을 제외합니다.');
  const layout=el('div','rq-factor');
  const grid=el('div','rq-heat');grid.setAttribute('role','grid');grid.setAttribute('aria-label','팩터별 순위 IC');
  const corner=el('div','rq-heat-h','팩터 \\ 기간');grid.append(corner);
  for(const h of fc.horizons)grid.append(el('div','rq-heat-h',h+'일'));
  const detail=el('div','rq-factor-detail');
  const cells=[];
  const select=(factor,h,cell)=>{
    cells.forEach(c=>c.setAttribute('aria-pressed','false'));cell.setAttribute('aria-pressed','true');
    const e=fc.factors[factor][h];detail.replaceChildren();
    const head=el('header');head.append(el('h4',undefined,FACTORS[factor].label+' · '+h+'거래일'));
    const [vt,vtone]=factorVerdict[e.verdict];head.append(chip(vt,vtone));detail.append(head);
    detail.append(el('p','rq-note',FACTORS[factor].note));
    const dl=el('dl','rq-dl');
    for(const [k,v] of [
      ['IC 평균 (전체)',f(e.all.icMean,3)],['IC 표준편차',f(e.all.icStd,3)],['ICIR',f(e.all.icir)],
      ['적중률 (IC>0)',pct(e.all.hitRate,0)],['탐색 구간 IC',f(e.discovery.icMean,3)],['확인 구간 IC · t',f(e.confirmation.icMean,3)+' · '+f(e.confirmation.tStat)],
      ['첫 확인 신호일',e.split.firstConfirmationSignal??'—'],
      ['마지막 탐색 수익일',e.split.lastDiscoveryExit??'—'],
      ['경계에서 제외한 회차',String(e.split.excludedOverlapping)],
      ['상위 분위 수익 확인',formatCoverage(e.all.quantileCoverage.at(-1))],
      ['하위 분위 수익 확인',formatCoverage(e.all.quantileCoverage[0])],
      ['상·하위 모두 확인한 회차',String(e.all.completeSpreadSnapshots)],
      ['다섯 분위 모두 확인한 회차',String(e.all.completeQuantileSnapshots)],
      ['동점이 분위 경계를 가른 회차',String(e.all.tiedQuantileSnapshots??0)],
      ['분위 순서와 수익률의 순위 상관',f(e.all.monotonic,3)],
      ['BH 보정 q (탐색용)',f(e.qValue,3)],['Q5−Q1 평균 (전체 · 비용 전)',signedPct(e.all.spreadMean)],['Q5−Q1 (확인 · 단순 비용 차감)',signedPct(e.netSpreadAfterCosts)],
      ['상위 분위 교체율',pct(e.all.topTurnover,0)],['관측 / 예정 / 대기',e.all.observed+' / '+e.all.scheduled+' / '+e.all.pending],
    ]){const d=el('div');d.append(el('dt',undefined,k),el('dd','ds-num',v));dl.append(d);}
    detail.append(e.all.completeQuantileSnapshots?quantileBars(e.all.quantileMeans):
      el('p','rq-note','다섯 분위가 모두 확인된 회차가 없어 같은 날짜의 평균 수익률은 비교하지 않습니다.'+(e.all.tiedQuantileSnapshots?' 동점인 점수를 종목코드 순서로 나누어 수익을 만들지 않습니다.':'')),dl);
    if(e.reasons.length)detail.append(el('p','rq-note',e.reasons.map(r=>reasonText[r]??r).join(' · ')));
  };
  let first=null;
  for(const factor of Object.keys(fc.factors)){
    grid.append(el('div','rq-heat-row',FACTORS[factor]?.label??factor));
    for(const h of fc.horizons){
      const e=fc.factors[factor][h];
      const cell=el('button','rq-heat-cell '+icFill(e.all.icMean));cell.type='button';cell.setAttribute('aria-pressed','false');
      cell.append(el('strong','ds-num',f(e.all.icMean,2)),el('small',undefined,e.verdict==='consistent'?'방향 일치':e.verdict==='insufficient'?'부족':'t '+f(e.confirmation.tStat,1)));
      cell.title=`${FACTORS[factor]?.label} ${h}일 · IC ${f(e.all.icMean,3)} · q ${f(e.qValue,3)}`;
      cell.addEventListener('click',()=>select(factor,h,cell));
      cells.push(cell);grid.append(cell);
      if(!first)first=[factor,h,cell];
    }
  }
  layout.append(grid,detail);s.append(layout);
  const legend=el('p','rq-legend');
  legend.append(el('span','rq-swatch rq-ic-n4'),' 역방향 ',el('span','rq-swatch rq-ic-0'),' 0 ',el('span','rq-swatch rq-ic-p4'),' 정방향 (셀 숫자 = 전체 IC 평균)');
  s.append(legend);
  const notes=el('ul','rq-foot-list');for(const n of fc.notes)notes.append(el('li',undefined,n));s.append(notes);
  const evidence=el('details','rq-source');
  evidence.append(el('summary',undefined,'검증 근거와 한계'),
    el('p','rq-note','논문은 방법의 근거, X는 실험 아이디어입니다. 같은 확인 구간을 보고 규칙을 고쳤다면 그 기간은 새 검증에 쓰지 않습니다. 이 화면은 재사용 여부를 인증하지 않으며 자동 채택하지 않습니다.'));
  const sources=el('ul','rq-foot-list');
  for(const [label,href] of [
    ['국내 고유변동성 연구의 설계 민감도 · 옥영경 외 (2018)','https://www.e-kjfs.org/upload/pdf/kjfs-2018-47-4-635.pdf'],
    ['상장폐지 수익 누락 편향 · Shumway (1997)','https://doi.org/10.1111/j.1540-6261.1997.tb03818.x'],
    ['백테스트 과최적화 · Bailey 외','https://doi.org/10.21314/jcf.2016.322'],
    ['독립 비평과 전략 반복 탐색 아이디어 · Argona0x (X)','https://x.com/Argona0x/status/2129222602782601277'],
  ]){
    const li=el('li');const a=el('a',undefined,label);a.href=href;li.append(a);sources.append(li);
  }
  evidence.append(sources,el('p','rq-note',
    'Q5−Q1은 두 그룹의 가격 수익률 차이입니다. 단순 비용 차감 값은 두 그룹의 왕복 수수료·슬리피지만 뺐고, 매도세·공매도 비용·시장 충격은 빠져 있어 실행 가능한 매매 수익이 아닙니다.'));s.append(evidence);
  if(first)select(...first);
  return s;
}

// The stylesheet is attached here so research.html stays untouched by this feature.
function ensureStyles(){
  if(document.querySelector('link[data-research-quant]'))return;
  const link=document.createElement('link');link.rel='stylesheet';link.dataset.researchQuant='';
  link.href=new URL('./research-quant.css',import.meta.url).href;document.head.append(link);
}
export function renderResearchQuant(result,host){
  ensureStyles();
  let root=host.querySelector('#research-quant');
  if(!root){root=el('div','rq-root');root.id='research-quant';host.append(root);}
  root.replaceChildren();
  if(!result?.tearSheets||!result.robustness||!result.factorCheck)return;
  if(result.status==='synthetic-only')root.append(el('p','rq-banner','가상 자료 결과입니다. 아래 수치는 기능 확인용이며 실제 시장 성과가 아닙니다.'));
  root.append(renderGate(result.robustness),renderSheet(result.tearSheets,1),renderSheet(result.tearSheets,2),renderFactors(result.factorCheck));
}
