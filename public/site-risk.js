// 대시보드 '한도와 위험' 칸: 운영 규칙 한도(종목 수·종목 비중·업종 비중·현금)와
// 목표 대비 속도, 가장 나빴던 하루, 하루 변동성, 비용 부담을 결과 파일에서 다시 계산한다.
// 숫자는 portfolioView(site-data.js)가 만든 값만 쓴다. 확인할 수 없는 값은 통과로 치지 않는다.

// CLAUDE.md 6단계: 원화 모의 비중은 보유 최대 10개, 종목·업종별 30%, 현금 20% 이상.
export const KRX_PAPER_LIMITS=Object.freeze({maxHoldings:10,maxSymbolWeight:.30,maxSectorWeight:.30,minCash:.20});
// 사용자 목표(월 7~10%)와 docs/krx-claude-edge.md 13년 검증의 최고치(연 11%).
export const KRX_GOAL=Object.freeze({monthLow:.07,monthHigh:.10,bestTestedYear:.11});
const monthSessions=21,minPaceSessions=20;

const kstDay=t=>new Date(Date.parse(t)+9*3600000).toISOString().slice(0,10);
// 30분 평가 기록에서 거래일마다 마지막 평가액만 남긴다.
export function dailyCloses(history){
  const by=new Map();
  for(const p of history||[])if(Number.isFinite(p?.v)&&Number.isFinite(Date.parse(p?.t)))by.set(kstDay(p.t),p.v);
  return [...by].map(([day,v])=>({day,v}));
}

function limitRows(view,L){
  const H=view.holdings||[],eq=view.valued?view.equity:null;
  const weighted=H.every(h=>Number.isFinite(h.weight));
  const top=weighted&&H.length?[...H].sort((a,b)=>b.weight-a.weight)[0]:null;
  const sectors=new Map();let unknownSector=false;
  for(const h of H){if(!h.sector)unknownSector=true;sectors.set(h.sector||'업종 미상',(sectors.get(h.sector||'업종 미상')??0)+(h.weight??0));}
  const topSector=[...sectors].sort((a,b)=>b[1]-a[1])[0]??null;
  const cash=eq>0&&Number.isFinite(view.cash)?view.cash/eq:null;
  return [
    {key:'count',label:'보유 종목 수',value:H.length,limit:L.maxHoldings,state:H.length<=L.maxHoldings?'ok':'over',
      text:`${H.length} / ${L.maxHoldings}`,note:`최대 ${L.maxHoldings}종목`},
    {key:'symbol',label:'가장 큰 종목',value:top?.weight??null,limit:L.maxSymbolWeight,
      state:!H.length?'ok':!top?'unknown':top.weight<=L.maxSymbolWeight+1e-9?'ok':'over',
      text:!H.length?'보유 없음':top?(top.weight*100).toFixed(1)+'%':'—',note:top?`${top.name} · 한도 ${L.maxSymbolWeight*100}%`:`한도 ${L.maxSymbolWeight*100}%`},
    {key:'sector',label:'가장 큰 업종',value:topSector?.[1]??null,limit:L.maxSectorWeight,
      state:!H.length?'ok':!weighted?'unknown':topSector[1]>L.maxSectorWeight+1e-9?'over':unknownSector?'unknown':'ok',
      text:!H.length?'보유 없음':weighted?(topSector[1]*100).toFixed(1)+'%':'—',
      note:topSector?`${topSector[0]} · 한도 ${L.maxSectorWeight*100}%`+(unknownSector?' · 업종 미상 종목 있음':''):`한도 ${L.maxSectorWeight*100}%`},
    {key:'cash',label:'현금 비중',value:cash,limit:L.minCash,state:cash===null?'unknown':cash>=L.minCash-1e-9?'ok':'over',
      text:cash===null?'—':(cash*100).toFixed(1)+'%',note:`최소 ${L.minCash*100}%`},
  ];
}

export function riskBoard(view,{limits=KRX_PAPER_LIMITS,goal=KRX_GOAL}={}){
  const closes=view?.valued?dailyCloses(view.history):[];
  const rets=closes.map((c,i)=>c.v/(i?closes[i-1].v:view.capital)-1).filter(Number.isFinite);
  const sessions=closes.length;
  // 목표 대비 속도: 거래일이 짧으면 환산하지 않는다(며칠 결과를 월로 늘리면 운이 그대로 커진다).
  const monthly=view?.valued&&sessions>=minPaceSessions&&view.equity>0?Math.pow(view.equity/view.capital,monthSessions/sessions)-1:null;
  const pace={sessions,monthly,goal,
    state:monthly===null?'unknown':monthly>=goal.monthLow?'ok':'over',
    note:monthly===null?(view?.valued?`${sessions}거래일 기록 · ${minPaceSessions}거래일부터 월로 환산해요`:'평가 불가')
      :`${sessions}거래일 기준 · 목표 월 ${goal.monthLow*100}~${goal.monthHigh*100}%`};
  let worst=null;
  rets.forEach((r,i)=>{if(worst===null||r<worst.r)worst={r,day:closes[i].day};});
  const mean=rets.length?rets.reduce((a,b)=>a+b,0)/rets.length:null;
  const vol=rets.length>=5?Math.sqrt(rets.reduce((a,b)=>a+(b-mean)**2,0)/(rets.length-1)):null;
  const total=view?.costs?.total??0;
  const cost={bps:view?.capital>0?total/view.capital*1e4:null,
    // 비용 빼기 전에 번 돈 중 비용으로 나간 몫. 비용 전 수익이 0 이하이면 '전부'라 비율이 의미 없다.
    shareOfGain:Number.isFinite(view?.preCostPnl)&&view.preCostPnl>0?total/view.preCostPnl:null,
    preCostPnl:view?.preCostPnl??null,total};
  return {limits:limitRows(view||{},limits),pace,worstDay:worst,downDays:rets.filter(r=>r<0).length,dailyVol:vol,cost};
}

// 13년 검증 결과를 월로 바꾼 값. 목표와의 차이를 숨기지 않으려고 같이 보여 준다.
export const bestTestedMonthly=Math.pow(1+KRX_GOAL.bestTestedYear,1/12)-1;
