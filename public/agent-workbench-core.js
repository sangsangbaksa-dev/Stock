// 에이전트 작업대의 계산 부분. DOM을 만지지 않아 Node 테스트에서도 그대로 불러온다.
import {assertFreshDecision,validateKrxTargets} from './krx-result.js';
import {edgeBufferBps,krxBarMs,krxReviewPolicy,priceOrigin,validKrxCost,validateTradeCase} from './trade-case.js';
import {tradeHurdle} from './krx-hurdle.js';
import {normalInv} from './krx-quant-stats.js';

const specLabels={name:'전략 이름',hypothesis:'가설',universe:'대상',entry:'진입 조건',horizon:'평가 기간',cost:'왕복 비용',
  edge:'예상 이점',variants:'변형 수',basis:'이점 추정 근거',kill:'폐기 조건'};
export function specVerdict(v) {
  const missing=Object.keys(specLabels).filter(k=>!String(v[k]??'').trim()),filled=k=>!missing.includes(k);
  const horizon=Number(v.horizon),cost=Number(v.cost),edge=Number(v.edge),variants=Number(v.variants);
  const problems=[];
  if (missing.length) problems.push('아직 빈 칸: '+missing.map(k=>specLabels[k]).join(', '));
  if (filled('horizon')&&(!Number.isSafeInteger(horizon)||horizon<1||horizon>20)) problems.push('평가 기간은 1~20 거래일');
  if (filled('cost')&&!validKrxCost(cost)) problems.push('왕복 비용은 1~1000bp 정수');
  if (filled('edge')&&(!Number.isSafeInteger(edge)||Math.abs(edge)>10000)) problems.push('예상 이점은 정수 bp');
  if (filled('variants')&&(!Number.isSafeInteger(variants)||variants<1||variants>500)) problems.push('변형 수는 1~500');
  if (problems.length) return {ok:false,stage:'incomplete',problems};
  const buffer=edgeBufferBps(cost),threshold=cost+buffer,margin=edge-threshold;
  // 엣지 랩과 같은 방식: 가족 유의수준 5%를 변형 수로 나눈 양측 문턱.
  const tHurdle=Math.round(normalInv(1-0.05/(2*variants))*100)/100;
  return {ok:margin>=0,stage:margin>=0?'pass':'cost',horizon,cost,buffer,threshold,edge,margin,variants,tHurdle,problems:[]};
}
// 모의 결과에 있으면 안 되는 키. 값이 아니라 키 이름만 본다(사유 문장에 "주문"이 들어가는 건 괜찮다).
function dangerous(key) {
  const k=key.toLowerCase().replace(/[^a-z0-9가-힣]/g,'');
  return /order|broker|account|^acnt|^cano$|appkey|secret|password|passwd|주문|계좌|비밀번호/.test(k)||/token$/.test(k);
}
export function dangerKeys(value,path='',out=[]) {
  if (out.length>=8||value===null||typeof value!=='object') return out;
  for (const [k,v] of Object.entries(value)) {
    const here=path?`${path}.${k}`:k;
    if (!Array.isArray(value)&&dangerous(k)) out.push(here);
    dangerKeys(v,here,out);
  }
  return out;
}

const elapsed=ms=>{
  const m=Math.max(0,Math.floor(ms/60000)),h=Math.floor(m/60);
  return m<60?m+'분':h<48?`${h}시간 ${m%60}분`:Math.floor(h/24)+'일';
};
// Keep the display's green state from surviving the earliest record-time
// evidence boundary even if there is no saved plan or comparison history.
export function preflightNextBoundary(result,now=Date.now()){
  if(!result||result.market!=='KRX'||!Array.isArray(result.rows)||!Number.isFinite(now))return null;
  const stamps=[result.checkedAt,...result.rows.filter(row=>row&&typeof row==='object'&&Object.hasOwn(row,'targetBps')&&row.targetBps!==row.currentBps).map(row=>row.quoteAt)];
  const future=stamps.flatMap(value=>{const t=Date.parse(value);return Number.isFinite(t)?[t,t+krxBarMs]:[];}).filter(t=>t>now);
  return future.length?Math.min(...future):null;
}
export function preflight(result,now=Date.now()) {
  const checks=[],add=(name,ok,detail)=>checks.push({name,ok,detail});
  const shape=result&&typeof result==='object'&&result.market==='KRX'&&Array.isArray(result.rows)&&result.rows.length>0;
  add('형식',shape,shape?`한국장 결과, ${result.rows.length}종목`:'market=KRX와 rows 배열이 필요합니다.');
  if (!shape) return {ok:false,checks,hurdles:[]};
  const danger=dangerKeys(result);
  add('위험 필드 차단',!danger.length,danger.length?`실주문·계좌로 보이는 필드: ${danger.join(', ')}`:'주문·계좌·키 필드 없음');
  add('검토 정책',result.reviewPolicy===krxReviewPolicy,result.reviewPolicy===krxReviewPolicy?`검토 규칙 버전 ${krxReviewPolicy}`:`검토 규칙 버전 ${result.reviewPolicy??'없음'} (reviewPolicy ${krxReviewPolicy} 필요)`);
  const checked=Date.parse(result.checkedAt);
  const age=Number.isFinite(checked)?now-checked:NaN;
  add('점검 신선도',age>=0&&age<krxBarMs,Number.isFinite(age)?age<0?'점검 시각이 현재보다 뒤입니다.':`점검 후 ${elapsed(age)} (새 판정 기록은 30분 미만)`:'checkedAt 시각이 없습니다.');
  try {
    validateKrxTargets(result.rows,result.checkedAt,result.state,result.reviewPolicy);
    assertFreshDecision(result,new Date(now));
    add('운용 규칙 검산',true,'비중 한도·배심·근거·기록 시점 시세 규칙 통과 (터미널과 같은 함수, 검토권 확인은 별도)');
  } catch (error) {add('운용 규칙 검산',false,error.message);}
  const hurdles=[];
  for (const row of result.rows) {
    if (!row||typeof row!=='object'||!Object.hasOwn(row,'targetBps')||row.targetBps===row.currentBps) continue;
    let reason='';
    try {validateTradeCase(row);} catch (error) {reason=error.message;}
    hurdles.push({symbol:row.symbol,name:row.name||'',from:row.currentBps,to:row.targetBps,route:row.route,
      hurdle:tradeHurdle(row.tradeCase),reason});
  }
  const changes=hurdles.length,cleared=hurdles.filter(h=>h.hurdle?.clears&&!h.reason).length;
  add('비용 문턱',cleared===changes,changes?`변경안 ${changes}건 중 ${cleared}건이 비용+여유를 넘음`:'변경안 없음 (전부 유지)');
  return {ok:checks.every(c=>c.ok),checks,hurdles};
}

export function demoResult(kind,now=Date.now()) {
  const checkedAt=new Date(now-4*60000).toISOString(),quoteAt=new Date(now-6*60000).toISOString();
  const base={symbol:'',name:'',sector:'',currentBps:0,route:'skip',quoteAt};
  const vote=(symbol,action)=>['증거','위험'].map(voter=>({voter,action,origins:[priceOrigin(symbol)]}));
  const rows=[
    {...base,symbol:'A00001',name:'가상 반도체',sector:'반도체',currentBps:1800},
    {...base,symbol:'A00002',name:'가상 2차전지',sector:'전기장비',currentBps:1500,route:'debate',targetBps:900,
      reason:'가상 예시: 수주 공시 이후 거래량 감소',invalidate:'다음 완료 봉에서 거래량 회복',
      tradeCase:{horizonSessions:5,roundTripCostBps:35,grossEdgeBps:kind==='pass'?70:40,basis:'가상 예시. 같은 기간 보유 시 손실 회피분 추정.'},
      votes:vote('A00002','sell')},
    {...base,symbol:'A00003',name:'가상 은행',sector:'은행',currentBps:1200},
  ];
  const result={market:'KRX',reviewPolicy:krxReviewPolicy,state:'complete',coverage:'demo',checkedAt,
    nextAt:new Date(now+26*60000).toISOString(),rows};
  if (kind==='fail') rows[1].orderQty=120;
  return result;
}

export function demoAudit() {
  const day=i=>new Date(Date.UTC(2026,9,1+i)).toISOString().slice(0,10);
  const plan=[['A00001','change',42],['A00002','hold',-8],['A00003','change',-31],['A00001','change',18],['A00004','hold',6],
    ['A00003','change',-22],['A00005','change',35],['A00002','change',-15],['A00003','hold',-4],['A00006','change',-27]];
  const rows=plan.map(([symbol,decision,netBps],i)=>({symbol,decision,route:decision==='change'?'debate':'skip',
    nextSessionOpen:{state:'scored',entryDay:day(i*3),exitDay:day(i*3+5),netBps}}));
  return {version:2,market:'KRX',rounds:rows.map((row,i)=>({checkedAt:day(i*3-1)+'T00:30:00Z',rows:[row]}))};
}

