// Isolated rehearsal only. Nothing here is an observed price, a real approval or a market signal.
import {lstat,mkdir,readdir,realpath,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {buildDesktopCheck} from './desktop-check.js';
import {recordDecision} from './decision-audit.js';
import {claimKrxBudget,checkKrxBudgetClaim} from './krx-budget-store.js';
import {krxCoverage} from './krx-coverage.js';
import {checkKrxScaleApprovals,pinKrxIndependentEvidence,prepareKrxScaleApproval,
  saveKrxScaleApproval,validateKrxIndependentBasis} from './krx-manual-proof.js';
import {krxEntryPolicy,validateKrxEntryEligibility} from './krx-universe.js';
import {desktopState} from '../public/desktop.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {krxPortfolioBaseline,planKrxPortfolio} from '../public/krx-sweep.js';
import {krxBarMs,krxReviewPolicy,priceOrigin} from '../public/trade-case.js';

const symbol='005930',market='KOSPI',cost=20;
export const syntheticKisWeek=Object.freeze(['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11']);
const put=(file,value)=>writeFile(file,JSON.stringify(value)+'\n',{mode:0o600,flag:'wx'});
const bar=c=>({o:c,h:c+100,l:c-100,c,v:100000});

function syntheticPacket(positions,side,day,at){
  const now=at('02:02:00'),slot=+at('02:00:00'),checkedAt=now.toISOString();
  const bars=[];
  for(let d=new Date(+at('00:00:00')-86_400_000);bars.length<26;d.setUTCDate(d.getUTCDate()-1)){
    if(![0,6].includes(d.getUTCDay()))bars.unshift({...bar(70000),date:d.toISOString().slice(0,10).replaceAll('-','')});
  }
  const daily={symbol,sessions:bars.length,bars};
  const closes=side==='buy'?[68600,68700,68600,70000]:[71400,71300,71400,70000];
  const series=[{symbol,daily,bars:closes.map((c,i)=>({...bar(c),t:new Date(slot-(4-i)*krxBarMs).toISOString()}))}];
  const prior=bars.at(-1).date;
  const timing={slot,previousTradingDay:prior.slice(0,4)+'-'+prior.slice(4,6)+'-'+prior.slice(6),
    full:true,session:{start:+at('00:00:00'),end:+at('06:30:00')}};
  const packet=buildDesktopCheck({now,timing,series,positions:{[symbol]:positions[symbol]??0},feed:{items:[]},korean:true});
  const {draft}=packet;
  Object.assign(draft,{market:'KRX',reviewPolicy:krxReviewPolicy,synthetic:true});
  Object.assign(draft.rows[0],{listingMarket:market,name:'합성 예시',sector:'합성 반도체',sectorSource:'KRX KIND',sectorCode:'C26'});
  draft.coverage=krxCoverage([{market,symbol}],draft.rows,series,draft.checkedAt);
  const filingId=day.replaceAll('-','')+'999999';
  const disclosure={version:1,source:'OpenDART',day,complete:true,checkedAt:at('01:55:00').toISOString(),
    currentMaterial:[{symbol,filingId,corpCode:'99999999',publishedDate:day,title:'예비 실행용 합성 공시',
      url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId}]};
  Object.assign(packet,{synthetic:true,reviewPolicy:krxReviewPolicy,budgetPolicy:krxBudgetId,
    portfolioBaseline:krxPortfolioBaseline(positions,null),daily:[daily],issues:[],historyQuality:{previousTradingDay:timing.previousTradingDay,stale:0},
    universe:{dates:{KOSPI:day,KOSDAQ:day,KONEX:day},counts:{KOSPI:1,KOSDAQ:0,KONEX:0},total:1},
    entryEligibility:{[symbol]:{policy:krxEntryPolicy,market,group:'ST',day,block:null}},
    dilution:{[symbol]:{status:'clear',sessions:120}},roundTripCostBps:{[symbol]:cost},
    priceEvidenceIds:{[symbol]:priceOrigin(symbol)},independentEvidence:pinKrxIndependentEvidence(draft.rows,[disclosure],checkedAt)});
  packet.routePlan=planKrxPortfolio(packet,now);
  return packet;
}

// The caller owns a freshly created mkdtemp directory. Never accept the installed book as a destination.
export async function writeSyntheticKisDecision(folder,side='buy',{day='2026-12-04',currentBps=side==='buy'?0:800}={}){
  if(!['2026-12-04',...syntheticKisWeek].includes(day)||!['buy','sell'].includes(side)||
      !Number.isSafeInteger(currentBps)||(side==='buy'?currentBps!==0:currentBps<1||currentBps>3000))
    throw Error('합성 판정의 점검일, 매매 방향과 보유 비중을 확인하세요.');
  const at=time=>new Date(day+'T'+time+'.000Z');
  const root=await realpath(folder),sub=relative(await realpath(tmpdir()),root);
  const installed=path=>path.split(sep).some(part=>['.market-desk','.market-desk-private'].includes(part.toLowerCase()));
  if(!sub||isAbsolute(sub)||sub.split(sep).includes('..')||installed(root)||installed(resolve(folder))||
      !(await lstat(folder)).isDirectory()||(await readdir(root)).length){
    throw Error('비어 있는 별도 임시 폴더에만 합성 판정을 기록할 수 있습니다.');
  }
  const positions=side==='buy'?{}:{[symbol]:currentBps},packet=syntheticPacket(positions,side,day,at);
  const raw=JSON.stringify(packet)+'\n';
  await put(join(root,'calendar.json'),{[day]:{open:'09:00',close:'15:30'}});
  await mkdir(join(root,day),{mode:0o700});
  await put(join(root,'positions.json'),positions);
  await put(join(root,'costs.json'),{default:cost});
  await put(join(root,day+'-usage.json'),{synthetic:true,checkedAt:packet.draft.checkedAt,sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0});
  await writeFile(join(root,day,'0200Z.json'),raw,{mode:0o600,flag:'wx'});
  const claim=await claimKrxBudget(root,raw,'full',at('02:02:20'));
  if(claim.mode!=='claimed')throw Error('합성 검토권을 준비하지 못했습니다.');
  const {claimId}=claim,targetBps=side==='buy'?800:0;
  if(side==='buy'){
    const spec={claimId,symbol,minTargetBps:targetBps,maxTargetBps:targetBps,reviewNote:'예비 실행용 합성 승인'};
    await saveKrxScaleApproval(root,prepareKrxScaleApproval(raw,spec,{...claim,claimedSymbols:claim.symbols},at('02:02:30')));
  }
  const priceId=priceOrigin(symbol);
  const result={...packet.draft,claimId,rows:[{...packet.draft.rows[0],route:'debate',targetBps,
    reason:'예비 실행용 합성 판단',invalidate:'모의 시세 변경',tradeCase:{horizonSessions:5,roundTripCostBps:cost,grossEdgeBps:40,basis:'합성 비용 비교'},
    evidenceBasis:{priceId,independentId:packet.independentEvidence[symbol][0].id,support:'합성 근거'},
    votes:['증거','위험','반론'].map(voter=>({voter,action:side,origins:[priceId]}))}]};
  const recorded=at('02:03:00');
  desktopState(result);
  const ledger=await recordDecision(join(root,'decisions'),result,recorded,{claimScoped:true,freshOnly:true,beforeRecord:async()=>{
    const receipt=await checkKrxBudgetClaim(root,raw,result,recorded);
    validateKrxEntryEligibility(packet,result);
    validateKrxIndependentBasis(packet,result);
    await checkKrxScaleApprovals(root,result,receipt,recorded);
    return receipt;
  }});
  return {decisionName:basename(ledger),now:at('02:04:00')};
}
