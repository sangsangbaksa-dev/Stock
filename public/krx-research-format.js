import {krxSymbol} from './krx-result.js';
import {krxPaperObject as object} from './krx-paper-execution.js';
import {cleanIndustryLabel} from './krx-industry.js';

export const krxResearchCompact='krx-research-compact-v1';
export const krxResearchMaxRows=1_800_000;
export const krxResearchMaxDates=1500;
export const krxResearchFileLimit=48*1024*1024;
const RESEARCH_FIELDS=['initialKrw','feeBps','slippageBps','participationBps','calendar','holdoutStart','inputKind','source'];
const common=input=>Object.fromEntries(RESEARCH_FIELDS.map(k=>[k,input[k]]));
const bad=()=>{throw Error('축약 JSON의 종목·업종 번호, 중복과 행 형식을 확인하세요.');};
const bound=(a,n)=>Array.isArray(a)&&a.length<=n;
const index=(n,dict)=>Number.isSafeInteger(n)&&n>=0&&n<dict.length;
const distinct=(a,test)=>a.every(test)&&new Set(a).size===a.length;

export function restoreKrxResearch(input) {
  if(!object(input)) return input;
  if(!Object.hasOwn(input,'format')) return input;
  if(input.format!==krxResearchCompact) throw Error('지원하지 않는 전략 연구 JSON 형식입니다.');
  const {symbols,sectors,days}=input;
  if(!bound(symbols,16000)||!distinct(symbols,krxSymbol)||!bound(sectors,8000)||
    !distinct(sectors,k=>!!cleanIndustryLabel(k))||!bound(days,krxResearchMaxDates)) bad();
  let totalRosters=0,totalBars=0;
  const sessions=days.map(entry=>{
    if(!Array.isArray(entry)||entry.length!==3) bad();
    const [date,roster,rows]=entry;
    if(!bound(roster,symbols.length)||!bound(rows,symbols.length)||
      (totalRosters+=roster.length)>krxResearchMaxRows||(totalBars+=rows.length)>krxResearchMaxRows) bad();
    const universe=Object.create(null),quotes=Object.create(null);
    for(const u of roster){
      if(!Array.isArray(u)||u.length!==4) bad();
      const [a,b,state,sellTaxBps]=u;
      if(!index(a,symbols)||!index(b,sectors)||(state!==0&&state!==1)||Object.hasOwn(universe,symbols[a])) bad();
      universe[symbols[a]]={state:state===1?'eligible':'excluded',sector:sectors[b],sellTaxBps};
    }
    for(const q of rows){
      if(!Array.isArray(q)||q.length!==6) bad();
      const [a,open,close,signalClose,openVolume,flag]=q;
      if(!index(a,symbols)||!Number.isInteger(flag)||flag<0||flag>3||Object.hasOwn(quotes,symbols[a])) bad();
      quotes[symbols[a]]={open,close,signalClose,openVolume,halted:!!(flag&1),corporateAction:!!(flag&2)};
    }
    return {date,universe,quotes};
  });
  return {...common(input),sessions};
}

// Call after standard validation. The dictionary keeps exact sector labels and symbols.
export function compactValidatedKrxResearch(input) {
  const symbols=[],sectors=[],symbolIds=new Map(),sectorIds=new Map();
  const getId=(text,map,dict)=>{
    if(!map.has(text)){map.set(text,dict.length);dict.push(text);}
    return map.get(text);
  };
  const symbolId=s=>getId(s,symbolIds,symbols);
  const days=input.sessions.map(row=>[row.date,
    Object.entries(row.universe).map(([s,x])=>[symbolId(s),getId(x.sector,sectorIds,sectors),x.state==='eligible'?1:0,x.sellTaxBps]),
    Object.entries(row.quotes).map(([s,q])=>[symbolId(s),q.open??null,q.close??null,q.signalClose??null,q.openVolume??null,
      Number(q.halted)+Number(q.corporateAction)*2]),
  ]);
  if(symbols.length>16000||sectors.length>8000) bad();
  return {format:krxResearchCompact,...common(input),symbols,sectors,days};
}
