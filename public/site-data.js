// 새 사이트(대시보드·상세항목)가 함께 쓰는 데이터 계층.
// 터미널 결과 파일은 기존 대시보드와 같은 검증기(parseFlowImport)를 그대로 통과해야 하고,
// 여기서는 그 결과로 보유 종목·평단·비용·가격 흐름만 다시 계산한다. 화면 코드는 DOM만 만진다.
import {parseFlowImport} from './flow-observation.js';
import {isKrxSession,krxOpenAt,lastCompletedKrxSession,missingCompletedKrxClose,isKrxValuationMark,isKrxEvidenceDay} from './krx-sessions.js';
import {krxPaperTime,krxPaperPrice,krxHalfHourSession} from './krx-paper-execution.js';
import {cleanIndustryLabel,canonicalIndustryCode} from './krx-industry.js';
import {paperPerformancePresentation,performanceAttribution} from './performance-attribution.js';

export const storageKey='market-desk:site-file';
const barMs=30*60*1000;

// ── 예시 데이터 ─────────────────────────────────────────────
// 파일이 없을 때 화면 모양을 보여 주는 가공 기록. 실제 시세가 아니고, 같은 검증기를 통과한다.
const demoBook=[
  {symbol:'005930',name:'삼성전자',sector:'전기·전자',price:61200,drift:.00018,vol:.0040,weight:1200},
  {symbol:'000660',name:'SK하이닉스',sector:'전기·전자',price:187500,drift:.0003,vol:.0062,weight:1200},
  {symbol:'035420',name:'NAVER',sector:'서비스업',price:203000,drift:-.0003,vol:.0050,weight:1200},
  {symbol:'005380',name:'현대차',sector:'운수장비',price:241500,drift:.00005,vol:.0045,weight:1200},
  {symbol:'105560',name:'KB금융',sector:'금융업',price:79800,drift:.00012,vol:.0034,weight:800},
];
function rng(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
export function krxTick(p){return p<2000?1:p<5000?5:p<20000?10:p<50000?50:p<200000?100:p<500000?500:1000;}
const toTick=p=>{const t=krxTick(p);return Math.max(t,Math.round(p/t)*t);};
const dayMs=86400000;
const kstDay=ms=>new Date(ms+9*3600000).toISOString().slice(0,10);
const shiftDay=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*dayMs).toISOString().slice(0,10);

// ── 거래일 ─────────────────────────────────────────────────
export {isKrxSession};
// 장이 끝난(15:30 이후) 가장 최근 거래일.
export const lastKrxSession=lastCompletedKrxSession;
// from 다음 날부터 to까지의 거래일 수.
export function krxSessionsAfter(from,to,calendar){
  let n=0;for(let day=shiftDay(from,1);day<=to;day=shiftDay(day,1))if(isKrxEvidenceDay(day,calendar))n++;
  return n;
}
// 기록이 며칠 전 것인지. stale: 마지막 평가 뒤로 끝난 거래일이 있다.
export function recordAge(view,now=Date.now()){
  const at=Date.parse(view?.valuationAt);if(!Number.isFinite(at))return null;
  const calendar=view?.valuationCalendar,day=kstDay(at),last=lastKrxSession(now,calendar),stale=missingCompletedKrxClose(at,now,calendar);
  return {day,days:Math.max(0,(Date.parse(kstDay(now))-Date.parse(day))/dayMs),sessions:stale?krxSessionsAfter(day,last,calendar):0,stale,...(!isKrxValuationMark(at,calendar)?{invalidMark:true}:{}),...(stale&&day===last&&at<=now&&isKrxValuationMark(at,calendar)?{missingClose:true}:{}),...(at>now?{future:true}:{})};
}

// 오늘(한국 시간) 이전 거래일 days일 치 30분봉. 개장 09:00~15:00 시작 봉 13개.
export function demoInput(now=Date.now(),days=18){
  const dates=[];
  for(let day=shiftDay(kstDay(now),-1);dates.length<days;day=shiftDay(day,-1))if(isKrxSession(day))dates.unshift(day);
  const r=rng(20261209), gauss=()=>{let u=0,v=0;while(!u)u=r();while(!v)v=r();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);};
  const last=Object.fromEntries(demoBook.map(s=>[s.symbol,s.price]));
  const frames=[],calendar={};
  const weights=Object.fromEntries(demoBook.map(s=>[s.symbol,s.weight]));
  // 두 번의 AI 판단: 7일째 NAVER 축소·하이닉스 확대, 13일째 현대차 일부 축소.
  // 운영 규칙(종목·업종 30%, 현금 20% 이상) 안에 들도록 잡았다.
  const plans={6:{...weights,'035420':600,'000660':1400},12:{...weights,'035420':600,'000660':1400,'005380':800,'105560':1200}};
  dates.forEach((date,di)=>{
    const open=krxOpenAt(date); calendar[date]={open,close:'15:30'};
    const first=Date.parse(date+'T'+open+':00+09:00'),end=Date.parse(date+'T15:30:00+09:00');
    for(let b=0;first+(b+1)*barMs<=end;b++){
      const at=first+b*barMs;
      const quotes={};
      for(const s of demoBook){
        const gap=b===0?gauss()*s.vol*1.6:0;
        const open=toTick(last[s.symbol]*(1+gap));
        const close=toTick(open*(1+s.drift+gauss()*s.vol));
        last[s.symbol]=close;
        quotes[s.symbol]={open,close,openVolume:200000+Math.floor(r()*400000),halted:false,corporateAction:false};
      }
      const frame={at:new Date(at).toISOString(),quotes};
      if(plans[di]&&b===2)Object.assign(frame,{ai:plans[di],decidedAt:new Date(at+barMs+60000).toISOString()});
      frames.push(frame);
    }
  });
  const checkedAt=new Date(Date.parse(frames.at(-1).at)+barMs).toISOString();
  const finalWeights=plans[12];
  return {
    version:1,market:'KRX',state:'complete',checkedAt,demo:true,
    rows:demoBook.map(s=>({symbol:s.symbol,name:s.name,sector:s.sector,route:'skip',currentBps:finalWeights[s.symbol],
      quoteAt:checkedAt,reason:'예시 데이터 · 유지',invalidate:'예시 데이터'})),
    comparison:{symbols:demoBook.map(s=>s.symbol),initialWeights:weights,initialKrw:50000000,
      feeBps:2,slippageBps:10,sellTaxBps:Object.fromEntries(demoBook.map(s=>[s.symbol,20])),participationBps:100,frames,calendar},
  };
}

// ── 파일 읽기 ───────────────────────────────────────────────
export function readSiteFile(raw,{now=Date.now()}={}){
  const parsed=parseFlowImport(raw,{now});
  if(!parsed.state) throw Error('이 파일에는 보유 기록이 없어요. 결과 파일(market-desk-result.json)을 골라 주세요.');
  const body=raw&&Object.hasOwn(raw,'recordedAt')&&Object.hasOwn(raw,'result')?raw.result:raw;
  return portfolioView(parsed.state,body,{now,demo:raw?.demo===true||body?.demo===true});
}

export function priceSeries(frames,symbol,calendar,{markAt=null,fillAt=null,observedThrough=Infinity}={}){
  if(!Array.isArray(frames))return [];
  const segments=[{from:-Infinity,to:Infinity,points:[]}];
  let segment=segments[0];
  for(const f of frames){
    const t=krxPaperTime(f?.at);
    if(!Number.isFinite(t)||t+barMs>observedThrough)continue;
    const day=kstDay(t);
    const sessions=calendar??(isKrxSession(day)?{[day]:{open:krxOpenAt(day),close:'15:30'}}:{});
    const session=krxHalfHourSession(t,sessions);
    if(!session)continue;
    const q=f.quotes?.[symbol]??(f.quotes===undefined?{close:f.close?.[symbol],halted:f.halted?.[symbol],corporateAction:f.corporateAction?.[symbol]}:null);
    // No independently adjusted prices: the replay halts on a held corporate action.
    // Do not join the pre-action and post-action price bases.
    if(q?.corporateAction===true||(q&&q.corporateAction==null&&(f.quotes!==undefined||q.close!=null||q.halted!=null))){
      segment.to=t;segment={from:t+barMs,to:Infinity,points:[]};segments.push(segment);continue;
    }
    if(q?.halted!==false||q?.corporateAction!==false||!krxPaperPrice(q?.close))continue;
    segment.points.push({t:new Date(t+barMs).toISOString(),v:q.close});
  }
  // The holding chart must use the independently marked price basis, not
  // necessarily the first segment in the file (action may predate ownership).
  const mark=Date.parse(markAt),fill=Date.parse(fillAt);
  if(Number.isFinite(mark))return segments.find(s=>s.points.some(p=>Date.parse(p.t)===mark))?.points??[];
  if(Number.isFinite(fill))return segments.find(s=>fill>=s.from&&fill<s.to)?.points??[];
  return segments.at(-1)?.points??[];
}

// 체결 기록으로 종목별 평단(수수료·슬리피지 포함)과 실현 손익을 다시 계산한다.
// 매수: 원가 += 체결금액 + 수수료. 매도: 실현 = (체결금액 − 수수료 − 세금) − 평단×수량.
export function costBasis(fills){
  const by=new Map();
  for(const f of fills||[]){
    if(!f||!Number.isFinite(f.units)||!(f.units>0))continue;
    const row=by.get(f.symbol)||{symbol:f.symbol,units:0,basis:0,realized:0,fee:0,tax:0,slippage:0,bought:0,sold:0,fills:[]};
    const gross=Number.isFinite(f.gross)?f.gross:f.units*f.price;
    const fee=f.fee||0,tax=f.tax||0;
    if(f.side==='buy'){row.units+=f.units;row.basis+=gross+fee;row.bought+=gross;}
    else{
      const avg=row.units>0?row.basis/row.units:0, n=Math.min(f.units,row.units);
      row.realized+=gross-fee-tax-avg*n;row.basis-=avg*n;row.units-=n;row.sold+=gross;
      if(row.units===0)row.basis=0;
    }
    row.fee+=fee;row.tax+=tax;row.slippage+=f.slippage||0;row.fills.push(f);
    by.set(f.symbol,row);
  }
  return by;
}

export function portfolioView(state,body,{now=Date.now(),demo=false}={}){
  const comparison=state.comparison;
  const ai=comparison?.strategies?.ai||null, base=comparison?.strategies?.equal||null;
  const paper=paperPerformancePresentation(comparison,ai,{now});
  const attribution=performanceAttribution(paper.canShowValuation?comparison:null,ai,{throughLastMark:paper.valuationGap});
  const capital=comparison?.initialCapital??null;
  const valued=paper.canShowValuation&&Number.isFinite(capital)&&capital>0;
  const evidenceTimes=[state.check?.checkedAt,comparison?.asOf,comparison?.replayThrough].map(Date.parse).filter(Number.isFinite);
  const laterEvidence=evidenceTimes.filter(at=>at>now),fileFuture=laterEvidence.length>0;
  const identity=r=>({name:typeof r.name==='string'?r.name.trim().slice(0,60):'',
    sector:cleanIndustryLabel(r.sector)||'',sectorCode:canonicalIndustryCode(r.sectorCode),
    sectorSource:r.sectorSource==='KRX KIND'?'KRX KIND':null});
  const names=new Map((body?.rows||[]).map(r=>[r.symbol,identity(r)]));
  for(const row of state.snapshot?.publication?.routing||[]){
    const old=names.get(row.symbol)||{},next=identity(row);
    // Keep the canonical supplier code/source pair together; display names are independent.
    names.set(row.symbol,{name:old.name||next.name,sector:old.sector||next.sector,
      sectorCode:next.sectorSource&&next.sectorCode?next.sectorCode:old.sectorCode??null,
      sectorSource:next.sectorSource&&next.sectorCode?next.sectorSource:old.sectorSource??null});
  }
  const frames=body?.comparison?.frames,calendar=body?.comparison?.calendar;
  const basis=costBasis(ai?.fills);
  const equity=valued?ai.equity:null;
  // Cash at the common mark is distinct from the current simulated ledger cash.
  const markCash=ai?.markedCash??(!paper.valuationGap?ai?.cash:null);
  const valuationCash=valued&&Number.isFinite(markCash)&&markCash>=0&&markCash<=equity?markCash:null;
  const holdings=Object.entries(ai?.positions||{}).map(([symbol,p])=>{
    const b=basis.get(symbol)||{units:p.units,basis:null,realized:0,fee:0,tax:0,slippage:0,fills:[]};
    const mark=valued&&Number.isFinite(p.mark)&&Number.isFinite(Date.parse(p.at))&&Date.parse(p.at)<=now?p.mark:null;
    const markAt=mark!==null?p.at:null;
    const value=mark!==null?p.units*mark:null;
    const avg=b.units>0&&Number.isFinite(b.basis)?b.basis/b.units:null;
    const unrealized=value!==null&&avg!==null?value-b.basis:null;
    return {symbol,name:names.get(symbol)?.name||symbol,sector:names.get(symbol)?.sector||'',sectorCode:names.get(symbol)?.sectorCode??null,sectorSource:names.get(symbol)?.sectorSource??null,units:p.units,mark,markAt,
      value,weight:!paper.valuationGap&&value!==null&&equity>0?value/equity:null,avgCost:avg,basis:avg===null?null:b.basis,
      unrealized,unrealizedPct:unrealized!==null&&b.basis>0?unrealized/b.basis:null,realized:b.realized,
      fee:b.fee,tax:b.tax,slippage:b.slippage,fills:b.fills,series:priceSeries(frames,symbol,calendar,{markAt,observedThrough:now})};
  }).sort((a,b)=>(b.value??-1)-(a.value??-1));
  const held=new Set(holdings.map(h=>h.symbol));
  const closed=[...basis.values()].filter(b=>!held.has(b.symbol)).map(b=>({symbol:b.symbol,name:names.get(b.symbol)?.name||b.symbol,
    sector:names.get(b.symbol)?.sector||'',realized:b.realized,fee:b.fee,tax:b.tax,slippage:b.slippage,fills:b.fills,series:priceSeries(frames,b.symbol,calendar,{fillAt:b.fills.at(-1)?.at,observedThrough:now})}));
  const fills=ai?.fills||[];
  // 모의 계좌가 없는 파일은 비용도 0원이 아니라 빈칸이다.
  const sum=k=>!ai?null:fills.reduce((n,f)=>n+(Number.isFinite(f[k])?f[k]:0),0);
  const costs={fee:sum('fee'),tax:sum('tax'),slippage:sum('slippage')};costs.total=ai?costs.fee+costs.tax+costs.slippage:null;
  const pnl=valued?equity-capital:null;
  // 마지막 공통 평가 뒤의 체결은 평가액에 아직 없다. 그 비용까지 더하면 '비용 빼기 전 수익'이 부풀려진다.
  const after=valued?fills.filter(f=>Date.parse(f.at)>=Date.parse(paper.at)):[];
  const costAfter=after.reduce((n,f)=>n+(f.fee||0)+(f.tax||0)+(f.slippage||0),0);
  return {
    demo,startedAt:comparison?.startedAt??null,valuationCalendar:state.comparison?.valuationCalendar,calendarBasis:state.comparison?.calendarBasis,checkedAt:state.check?.checkedAt||null,valuationAt:paper.at,historical:paper.historical,
    openingUnverified:paper.openingUnverified,valuationGap:paper.valuationGap,actionBasisGap:comparison?.actionBasisGap===true,actionBasisHalted:comparison?.halted===true,valued,fileFuture,nextEvidenceAt:laterEvidence.length?Math.min(...laterEvidence):null,capital,equity,valuationCash,cash:ai?.cash??null,
    pnl,returnPct:pnl===null?null:pnl/capital,preCostPnl:pnl===null?null:pnl+costs.total-costAfter,fillsAfterMark:after.length,
    drawdown:valued&&Number.isFinite(ai.drawdown)?ai.drawdown:null,
    intrabarDrawdown:valued&&comparison?.market==='KRX'&&comparison.intrabar?.status==='observed'&&Number.isFinite(ai.intrabarDrawdown)?ai.intrabarDrawdown:null,
    intrabarEvidence:comparison?.market==='KRX'&&comparison.intrabar?{...comparison.intrabar}:null,
    // Retain the validated identity roster even for unheld rows: a zero
    // weight supplier code can connect aliases used by held names.
    sectorRoster:[...names].map(([symbol,r])=>({symbol,sector:r.sector,sectorCode:r.sectorCode,sectorSource:r.sectorSource})),
    costs,fills,holdings,closed,
    // 모의 계좌가 없는 파일은 0원이 아니라 빈칸이다.
    realized:ai?[...basis.values()].reduce((n,b)=>n+b.realized,0):null,
    unrealized:valued&&ai&&!paper.valuationGap&&holdings.every(h=>h.unrealized!==null)?holdings.reduce((n,h)=>n+h.unrealized,0):null,
    baseline:{pnl:attribution.baselinePnl,returnPct:attribution.baselineReturn},
    aiDelta:attribution.aiDeltaPnl,aiDeltaPct:attribution.aiDelta,appliedRounds:attribution.appliedRounds,
    history:valued?ai.history.map(p=>({t:p.t,v:p.value})):[],
    baselineHistory:valued&&base?base.history.map(p=>({t:p.t,v:p.value})):[],
  };
}

// ── 기록 보관 ───────────────────────────────────────────────
// 대시보드 ↔ 상세항목 ↔ 엔진 화면을 오가도 같은 탭에서는 기록을 유지한다(탭 보관소).
// 기본은 탭을 닫으면 사라지고, 직접 켰을 때만 이 기기에 남긴다. 서버로는 아무것도 보내지 않는다.
export function loadSaved(storage){
  try{const text=storage?.getItem(storageKey);return text?JSON.parse(text):null;}catch{return null;}
}
export function save(storage,raw){
  if(!storage)return false;
  try{const text=JSON.stringify(raw);storage.setItem(storageKey,text);return storage.getItem(storageKey)===text;}catch{return false;}
}
export function forget(storage){try{return !!storage&&storage.removeItem(storageKey)!==false&&storage.getItem(storageKey)===null;}catch{return false;}}

// 결과 기록을 한 곳에만 둔다: 이 탭(tab), 사용자가 켠 이 기기(device), 둘 다 막히면 이 화면(memory).
// 저장소와 같은 모양(getItem·setItem·removeItem)이라 화면 코드는 그대로 쓴다. 다른 키(계획·감사)는 늘 탭에만 둔다.
export function recordStore(tab,device=null){
  const scopeKey=storageKey+':local-override';
  let memory=null,failedCleanup=false,scopePersisted=true;
  const read=(s,key=storageKey)=>{try{return s?.getItem(key)??null;}catch{return null;}};
  const drop=(s,key=storageKey)=>{if(!s)return true;try{s.removeItem(key);return s.getItem(key)===null;}catch{return false;}};
  const put=(s,text,key=storageKey)=>{if(!s)return false;try{s.setItem(key,text);return s.getItem(key)===text;}catch{return false;}};
  let mode=read(tab,scopeKey);if(!['private','tab','hidden','device'].includes(mode))mode=null;
  // Failed replacement/deletion must never make the older device copy
  // silently outrank the new local record. Remember the exception in this tab
  // only so navigation/new store instances cannot resurrect that old file.
  const select=value=>{mode=value;scopePersisted=value?put(tab,value,scopeKey):drop(tab,scopeKey);};
  // An explicitly tab-local record owns this tab even if another tab
  // later elects to keep a different record on the shared device.
  const place=()=>memory!==null?'memory':mode==='hidden'?null:mode==='private'||mode==='tab'?(read(tab)!==null?'tab':null):mode==='device'?(read(device)!==null?'device':null):read(tab)!==null?'tab':read(device)!==null?'device':null;
  const inTab=(text,hideDevice=false)=>{
    if(put(tab,text)){memory=null;select(hideDevice?'tab':'private');}
    else{const removed=drop(tab);failedCleanup||=!removed;memory=text;select(hideDevice||!removed?'hidden':'private');}
  };
  const store={
    place,
    canKeep:!!device,
    warning(){
      if(['tab','hidden','device'].includes(mode)||failedCleanup||!scopePersisted)return '이전 보관 기록을 완전히 지우거나 보관 위치를 확인하지 못했을 수 있어요. 이 화면에서는 옛 기록을 숨겼습니다. 브라우저 설정에서 사이트 데이터를 확인하고 지워 주세요.'+(!scopePersisted?' 새로고침하면 이전 파일이 다시 나타날 수 있습니다.':'');
      if(mode===null&&read(tab)!==null&&read(device)!==null)return '이전 보관 기록과 탭 기록이 함께 있어 이 탭 파일을 우선 표시하고 기기 파일은 숨겼습니다.';
      return '';
    },
    getItem:key=>key===storageKey?memory??(place()==='tab'?read(tab):place()==='device'?read(device):null):tab?tab.getItem(key):null,
    setItem(key,value){
      if(key!==storageKey){if(!tab)throw Error('탭 보관소를 쓸 수 없어요.');tab.setItem(key,value);return;}
      const text=String(value),prior=place(),wasDevice=prior==='device';failedCleanup=false;
      if(wasDevice&&put(device,text)){memory=null;const removed=drop(tab);failedCleanup=!removed;select(removed?null:'device');return;}
      if(wasDevice){
        const removed=drop(device);failedCleanup=!removed;inTab(text,!removed);return;
      }
      // A different tab may have kept its own file since ours was opened.
      // Do not delete or overwrite that device record from private mode.
      const warn=read(device)!==null&&(['tab','hidden'].includes(mode)||prior==='memory');
      failedCleanup=warn;inTab(text,warn);
    },
    removeItem(key){
      if(key!==storageKey){tab?.removeItem(key);return;}
      const at=place(),oldFailed=['tab','hidden'].includes(mode)&&read(device)!==null;
      memory=null;
      const removedDevice=at==='device'?drop(device):!oldFailed,removedTab=drop(tab);
      failedCleanup=!removedDevice||!removedTab;
      // Clearing a private tab does not revoke another tab's opt-in. Keep
      // the shared file hidden here until an explicit new selection.
      select(failedCleanup?'hidden':read(device)!==null?'private':null);
      return !failedCleanup;
    },
    // Discard a damaged selected copy without accepting an inaccessible old
    // one; a valid tab copy is still usable if the damaged device won't clear.
    discard(){
      const at=place();
      if(at==='memory'){memory=null;select(['tab','hidden'].includes(mode)?'hidden':read(device)!==null?'private':null);return;}
      const removed=drop(at==='device'?device:tab);failedCleanup||=!removed;
      if(!removed)select(at==='device'&&read(tab)!==null?'tab':'hidden');
      else if(at==='tab')select(['tab','hidden'].includes(mode)?'hidden':read(device)!==null?'private':null);
      else select(null);
    },
    keep(on){
      const text=store.getItem(storageKey);if(text===null)return false;
      if(on){
        if(place()==='device')return true;
        if(!put(device,text)){if(read(device)!==null){failedCleanup=true;if(place()!=='memory')select('tab');else select('hidden');}return false;}
        memory=null;const removed=drop(tab);failedCleanup=!removed;select(removed?null:'device');return true;
      }
      if(place()!=='device')return true;
      const removed=drop(device);failedCleanup=!removed;
      inTab(text,!removed);return removed;
    },
  };
  return store;
}

// 저장본이 있으면 그것, 없거나 깨졌으면 예시 데이터. dropped: 읽을 수 없는 저장본을 지웠다.
export function currentView(storage,{now=Date.now()}={}){
  let dropped=false;
  for(let i=0;i<3;i++){
    let text=null;try{text=storage?.getItem(storageKey)??null;}catch{}
    if(!text)break;
    try{return {view:readSiteFile(JSON.parse(text),{now}),source:'file',dropped};}
    catch{dropped=true;if(storage.discard)storage.discard();else forget(storage);}
  }
  return {view:readSiteFile(demoInput(now),{now}),source:'demo',dropped};
}

// ── 표시 형식 ───────────────────────────────────────────────
const wonFmt=new Intl.NumberFormat('ko-KR');
// 음수 부호는 −(U+2212) 하나로 쓰고, 반올림해서 0이 되면 부호를 떼어 "−0"이 나오지 않게 한다.
const minus=text=>/[1-9]/.test(text)?text.replace('-','−'):text.replace('-','');
export const won=n=>Number.isFinite(n)?minus(wonFmt.format(Math.round(n)))+'원':'—';
export const signedWon=n=>!Number.isFinite(n)?'—':(Math.round(n)>0?'+':Math.round(n)<0?'−':'')+wonFmt.format(Math.abs(Math.round(n)))+'원';
export const pct=(n,d=2)=>{
  if(!Number.isFinite(n))return '—';
  const text=Math.abs(n*100).toFixed(d);
  return (Number(text)===0?'':n>0?'+':'−')+text+'%';
};
export const plain=(n,d=0)=>Number.isFinite(n)?minus(n.toLocaleString('ko-KR',{maximumFractionDigits:d,minimumFractionDigits:d})):'—';
export const tone=n=>!Number.isFinite(n)||Math.round(n*1e6)===0?'flat':n>0?'up':'down';
const clocks=new Map();
// 올해(한국 시간)가 아닌 날짜에는 연도를 붙인다.
export const kst=(iso,{date=true,time=true,now=Date.now()}={})=>{
  const t=Date.parse(iso);if(!Number.isFinite(t))return '—';
  const year=date&&kstDay(t).slice(0,4)!==kstDay(now).slice(0,4),key=[date,time,year].join();
  if(!clocks.has(key))clocks.set(key,new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',...(year?{year:'numeric'}:{}),
    ...(date?{month:'numeric',day:'numeric'}:{}),...(time?{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}:{})}));
  return clocks.get(key).format(new Date(t));
};
