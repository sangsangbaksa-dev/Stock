import {validateKrxEntryEligibility} from '../lib/krx-universe.js';
import {mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {basename,join,resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {checkKrxScaleApprovals,prepareKrxScaleApproval,saveKrxScaleApproval,validateKrxIndependentBasis} from '../lib/krx-manual-proof.js';
import {buildDesktopCheck,calendarWindow,desktopSlot,validateDesktopAllocation} from '../lib/desktop-check.js';
import {candidateSymbols,dailyFacts,market,marketCalendar,newsFacts} from '../lib/pipeline.js';
import {desktopState} from '../public/desktop.js';
import {recordDecision} from '../lib/decision-audit.js';
import {krxReviewPolicy,priceOrigin} from '../public/trade-case.js';
import {jurySummary} from '../public/comparison.js';
import {claimKrxBudget,checkKrxBudgetClaim,startKrxManualUrgent} from '../lib/krx-budget-store.js';
import {krxBudgetId} from '../public/krx-budget.js';
import {matchingKrxCoverage} from '../public/krx-coverage.js';
import {krxCliMessage,parseKrxJson,readKrxJson} from '../lib/krx-cli-message.js';

const root=resolve(process.env.MARKET_DESK_DIR || '.market-desk');
const readJson=readKrxJson;
// 결과 파일과 점검 파일의 순서를 바꿔 넣는 실수를 먼저 알려 준다.
function parsePacket(raw,file) {
  const packet=parseKrxJson(raw,file);
  if (!packet?.draft || !Array.isArray(packet.draft.rows)) {
    throw Error('점검 파일이 아니에요: '+basename(file)+'. npm run kr:check가 알려 준 파일을 맨 뒤에 적으세요.');
  }
  return packet;
}
const output=value=>console.log(JSON.stringify(value));

async function readPositions(symbols) {
  const positions=await readJson(join(root,'positions.json')).catch(error=>{
    if (error.code==='ENOENT') return null;
    throw error;
  });
  if (positions===null) return {};
  if (!positions || typeof positions!=='object' || Array.isArray(positions)
    || Object.entries(positions).some(([symbol,bps])=>!symbols.includes(symbol) || !Number.isInteger(bps) || bps<0 || bps>10000)
    || Object.values(positions).reduce((sum,bps)=>sum+bps,0)>10000) throw Error('positions.json에 종목별 현재 모의 비중(bp)을 기록하세요.');
  return Object.fromEntries(symbols.map(symbol=>[symbol,positions[symbol] ?? 0]));
}

async function check() {
  const now=new Date();
  const {start,end}=calendarWindow(now);
  const timing=desktopSlot(now,await marketCalendar(start,end));
  const {day,slot,session,nextAt}=timing;
  if (!session) return {mode:'closed',nextAt};
  const dayDir=join(root,day);
  await mkdir(dayDir,{recursive:true,mode:0o700});
  const lock=join(dayDir,'.checking');
  try {
    await mkdir(lock,{mode:0o700});
  } catch(error) {
    if (error.code==='EEXIST') return {mode:'busy',nextAt};
    throw error;
  }
  try {
    const file=join(dayDir,new Date(slot).toISOString().slice(11,16).replace(':','')+'Z.json');
    const entries=(await readdir(dayDir)).filter(name=>/^\d{4}Z\.json$/.test(name));
    if (entries.includes(basename(file))) return {mode:'duplicate',file,nextAt};
    const packets=await Promise.all(entries.map(name=>readJson(join(dayDir,name))));
    const seen=new Set(packets.flatMap(packet=>packet.eventKeys));
    const symbols=candidateSymbols();
    const positions=await readPositions(symbols);
    const [series,feed]=await Promise.all([
      market(symbols,now),
      newsFacts(symbols,now,{includeMetadata:true}).catch(error=>{
        console.warn(error.message);
        return null;
      })
    ]);
    const scheduled=process.env.DESKTOP_CHECK_SCHEDULED==='true';
    const packet=buildDesktopCheck({now,timing,series,feed,positions,seen,scheduled});
    if (packet.review.length) {
      try {
        packet.daily=await dailyFacts(packet.review,now);
      } catch(error) {
        packet.daily=null;
        console.warn(error.message);
      }
    }
    const temporary=join(lock,'packet.json');
    await writeFile(temporary,JSON.stringify(packet,null,2)+'\n',{mode:0o600});
    await rename(temporary,file);
    return {mode:packet.mode,symbols:packet.review,file,nextAt};
  } finally {
    await rm(lock,{recursive:true,force:true});
  }
}

async function validate(file,packetFile,symbolCap) {
  const result=await readJson(file);
  const packetRaw=await readFile(packetFile,'utf8');
  const packet=parsePacket(packetRaw,packetFile);
  const draft=packet.draft;
  const korean=draft.market==='KRX';
  if (korean && symbolCap!==undefined) throw Error('국내 결과는 Alpaca 실행기에 사용할 수 없습니다.');
  if (result.market!==draft.market || result.rows?.length!==draft.rows.length) throw Error('점검 시장과 전체 종목 목록을 유지하세요.');
  if (korean && (packet.reviewPolicy!==krxReviewPolicy || draft.reviewPolicy!==krxReviewPolicy || result.reviewPolicy!==krxReviewPolicy)) {
    throw Error('최신 한국장 점검 파일의 reviewPolicy를 유지하세요.');
  }
  if (korean && !matchingKrxCoverage(draft,result)) {
    throw Error('점검 원본의 모집단·조회·최신 시세 집계를 유지하세요.');
  }
  const state=desktopState(result);
  if ((state.market==='KRX')!==korean) throw Error('점검 파일과 결과의 시장이 다릅니다.');
  if (korean && !['full','urgent'].includes(packet.mode)) throw Error('모델 분석 대상 회차가 아닙니다.');
  if (result.checkedAt!==draft.checkedAt || result.nextAt!==draft.nextAt || result.state!==draft.state) {
    throw Error('점검 기록의 상태와 시각을 유지하세요.');
  }
  for (const row of result.rows) {
    const evidence=draft.rows.find(item=>item.symbol===row.symbol);
    if (!evidence || ['quoteAt','newsAt','trigger','currentBps',...(korean?['sector','sectorCode','name','listingMarket','sectorSource']:[])].some(key=>row[key]!==evidence[key])) {
      throw Error('점검 기록의 종목·시각·긴급 조건·현재 비중을 유지하세요.');
    }
    if ((!korean || row.route==='debate') && !packet.review.includes(row.symbol) && row.route!=='skip' ||
      evidence.route==='urgent' && row.route!=='urgent' ||
      row.route==='urgent' && evidence.route!=='urgent' || row.route==='debate' && !evidence.quoteAt) {
      throw Error('점검에서 허용된 종목으로 토론과 긴급 검토를 제한하세요.');
    }
    if (Object.hasOwn(row,'targetBps') && row.targetBps!==row.currentBps) {
      if (!packet.daily?.some(item=>item.symbol===row.symbol && item.sessions>=20)
        || (korean && packet.issues?.some(issue=>issue.symbol===row.symbol))
        || result.state!=='complete' || row.route==='skip' || row.currentBps==null || !evidence.quoteAt
        || typeof row.reason!=='string' || !row.reason.trim()
        || typeof row.invalidate!=='string' || !row.invalidate.trim()) {
        throw Error('비중 변경에는 해당 종목의 시세·일봉·현재 비중·판정 근거·무효화 조건이 필요합니다.');
      }
      if (korean && row.tradeCase.roundTripCostBps!==packet.roundTripCostBps?.[row.symbol]) {
        throw Error('사전 설정된 종목별 왕복 비용과 일치해야 합니다.');
      }
      if (korean && (packet.priceEvidenceIds?.[row.symbol]!==priceOrigin(row.symbol)
          || !packet.facts?.some(item=>item.symbol===row.symbol && item.fresh))) {
        throw Error('해당 종목의 점검 시세 근거 ID와 최신 봉을 확인하세요.');
      }
      const action=row.targetBps>row.currentBps?'buy':'sell';
      if (row.route==='debate' && !jurySummary(row.votes)?.results.some(item=>item.action===action && item.votes>=2)) {
        throw Error('일반 토론의 비중 변경에는 같은 방향의 배심 의견 2개 이상이 필요합니다.');
      }
    }
    for (const source of row.sources || []) {
      const fact=packet.facts.find(item=>item.symbol===row.symbol);
      const allowed=[...evidence.sources,...(fact?.news || []).map(item=>({label:item.source,url:item.url,at:item.at}))];
      if (!allowed.some(item=>source?.label===item.label && source?.url===item.url && source?.at===item.at)) {
        throw Error('출처는 해당 종목의 입력 자료와 일치해야 합니다.');
      }
    }
  }
  if (!korean) validateDesktopAllocation(result.rows,symbolCap);
  let ledger;
  if (korean) {
    if (packet.budgetPolicy!==krxBudgetId) throw Error('새 한국장 점검으로 구독 검토권을 확보하세요.');
    const now=new Date();
    ledger=await recordDecision(join(root,'kr','decisions'),result,now,{
      freshOnly:true,claimScoped:true,
      beforeRecord:async()=>{
        const folder=join(root,'kr');
        const receipt=await checkKrxBudgetClaim(folder,packetRaw,result,now);
        validateKrxEntryEligibility(packet,result);
        validateKrxIndependentBasis(packet,result);
        await checkKrxScaleApprovals(folder,result,receipt,now);
        return receipt;
      }
    });
  }
  if (symbolCap!==undefined) {
    // The executor consumes only the rows from this exact validation pass.
    return {mode:'valid',file,packetMode:packet.mode,checkedAt:result.checkedAt,state:result.state,
      rows:result.rows.map(({symbol,currentBps,targetBps})=>({symbol,currentBps,targetBps}))};
  }
  return {mode:'valid',file,...(ledger?{ledger}:{})};
}

async function claimDailyRole(role,packetFile,requireFable=false) {
  const packetRaw=await readFile(packetFile,'utf8');
  const packet=parsePacket(packetRaw,packetFile);
  const korean=packet.draft?.market==='KRX';
  if (korean) return claimKrxBudget(join(root,'kr'),packetRaw,role,new Date(),{requireFable});
  if(requireFable) throw Error('한국장 심층 검토에만 사용할 수 있습니다.');
  const localDay=date=>calendarWindow(date).start;
  const day=localDay(new Date());
  if (!['strategy','sentiment'].includes(role) || !['full','urgent'].includes(packet.mode)
    || !packet.review?.length || localDay(new Date(packet.draft.checkedAt))!==day) {
    throw Error('오늘의 유효한 검토 점검 파일과 역할이 필요합니다.');
  }
  const folder=join(root,korean?'kr':'',day);
  await mkdir(folder,{recursive:true,mode:0o700});
  try {
    await mkdir(join(folder,'.ran-'+role),{mode:0o700});
    return {mode:'claimed',role,day};
  } catch(error) {
    if (error.code==='EEXIST') return {mode:'already-run',role,day};
    throw error;
  }
}

async function startUrgent(claimId,packetFile) {
  const raw=await readFile(packetFile,'utf8');
  parsePacket(raw,packetFile);
  return startKrxManualUrgent(join(root,'kr'),raw,claimId);
}

async function confirmScale(packetFile,proofFile) {
  if (!process.stdin.isTTY||!process.stdout.isTTY) throw Error('위험 승인 범위는 본인이 대화형 터미널에서 확인해야 합니다.');
  const raw=await readFile(packetFile,'utf8'), packet=parsePacket(raw,packetFile), spec=await readJson(proofFile);
  const row=packet.draft?.rows?.find(item=>item.symbol===spec?.symbol&&item.route==='skip');
  if (!row) throw Error('일반 수동 검토권으로 승인한 종목만 확대할 수 있습니다.');
  const proposed={...packet.draft,claimId:spec.claimId,rows:[{...row,route:'debate'}]};
  const folder=join(root,'kr');
  const verify=async(now)=>prepareKrxScaleApproval(raw,spec,await checkKrxBudgetClaim(folder,raw,proposed,now),now);
  const preview=await verify(new Date());
  const readline=createInterface({input:process.stdin,output:process.stdout});
  try {
    const answer=await readline.question('모의 '+preview.symbol+' 비중 범위 '+preview.minTargetBps+'–'+preview.maxTargetBps+
      'bp를 본인이 확인했으면 “승인 '+preview.symbol+'”을 입력하세요: ');
    if(answer.trim()!=='승인 '+preview.symbol) throw Error('위험 승인 범위를 저장하지 않았습니다.');
  } finally {readline.close();}
  const approval=await verify(new Date());
  return {mode:'approved',symbol:approval.symbol,claimId:approval.claimId,file:await saveKrxScaleApproval(folder,approval)};
}

try {
  const args=process.argv.slice(2);
  if (!args.length) output(await check());
  else if (args.length===3 && args[0]==='--validate') output(await validate(args[1],args[2]));
  else if (args.length===3 && args[0]==='--validate-execution') output(await validate(args[1],args[2],3000));
  else if (args.length===3 && args[0]==='--claim-daily') output(await claimDailyRole(args[1],args[2]));
  else if (args.length===3 && args[0]==='--claim-fable') output(await claimDailyRole(args[1],args[2],true));
  else if (args.length===3 && args[0]==='--start-urgent') output(await startUrgent(args[1],args[2]));
  else if (args.length===3 && args[0]==='--approve-scale') output(await confirmScale(args[1],args[2]));
  else throw Error('사용법: node scripts/desktop-check.mjs [--validate 결과.json 점검.json | --claim-daily 역할 점검.json | --claim-fable 역할 점검.json | --start-urgent 검토권ID 점검.json | --approve-scale 점검.json 승인정보.json]');
} catch(error) {
  console.error(krxCliMessage(error));
  process.exitCode=1;
}
